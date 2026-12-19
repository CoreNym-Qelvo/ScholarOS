import { createHash, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { formatDate } from "@/lib/dates";
import { appName } from "@/lib/brand";
import { localMode, sqliteMode, type User } from "./config";
import { pg, sqlite } from "./db";
import { HttpError } from "./http";

type Reminder = {
  user_id: string; source_kind: string; source_id: string; starts_at: string; lead_minutes: number;
  title: string; timezone: string | null; locale: string | null; email: string;
};

function emailConfig() {
  const apiKey = process.env.CALENDAR_RESEND_API_KEY?.trim();
  const from = process.env.CALENDAR_EMAIL_FROM?.trim();
  const secret = process.env.CALENDAR_JOB_SECRET?.trim();
  const recipients = (process.env.CALENDAR_LOCAL_RECIPIENTS ?? "").split(",").map(email => email.trim().toLowerCase()).filter(Boolean);
  return apiKey && from && secret && secret.length >= 32 && (!localMode || recipients.length)
    ? { apiKey, from, secret, recipients } : null;
}

export function emailReminderAvailable(user: User) {
  const config = emailConfig();
  return !!(config && !user.guest && user.email &&
    (!localMode || config.recipients.includes(user.email.toLowerCase())));
}

function sqliteCandidates(now: string, recipients: string[]) {
  return sqlite().prepare(`
    with upcoming as (
      select w.user_id, 'assignment' as source_kind, a.value->>'id' as source_id, a.value->>'title' as title,
        strftime('%Y-%m-%dT%H:%M:%fZ', a.value->>'dueDate') as starts_at
      from workspaces w, json_each(w.data,'$.assignments') a
      where w.data->'$.profile.emailReminders' = 'true' and a.value->>'status' in ('Not Started','In Progress')
      union all
      select w.user_id, 'calendar', e.value->>'id', e.value->>'title', strftime('%Y-%m-%dT%H:%M:%fZ', e.value->>'startAt')
      from workspaces w, json_each(w.data,'$.calendar') e
      where w.data->'$.profile.emailReminders' = 'true'
      union all
      select w.user_id, 'plan', p.value->>'id', p.value->>'title', strftime('%Y-%m-%dT%H:%M:%fZ', p.value->>'startAt')
      from workspaces w, json_each(w.data,'$.plans') p
      where w.data->'$.profile.emailReminders' = 'true' and p.value->>'status' = 'Not Started' and p.value->>'type' <> 'Weekly Goal'
    ), matching as (
      select e.*, a.email, w.data->>'$.profile.timezone' as timezone, w.data->>'$.profile.locale' as locale,
        case w.data->>'$.profile.emailReminderMinutes' when 15 then 15 when 60 then 60 else 1440 end as lead_minutes
      from upcoming e join accounts a on a.id = e.user_id join workspaces w using(user_id)
      join user_access access using(user_id)
      where access.status = 'active' and lower(a.email) in (select value from json_each(?))
    )
    select m.* from matching m where m.starts_at > ?
      and m.starts_at <= strftime('%Y-%m-%dT%H:%M:%fZ', ?, '+' || m.lead_minutes || ' minutes')
      and not exists (select 1 from calendar_reminder_receipts r
        where (r.user_id, r.source_kind, r.source_id, r.starts_at, r.lead_minutes) =
              (m.user_id, m.source_kind, m.source_id, m.starts_at, m.lead_minutes))
    order by m.starts_at, m.user_id, m.source_kind, m.source_id limit 30
  `).all(JSON.stringify(recipients), now, now) as Reminder[];
}

async function candidates(now: string, recipients: string[]) {
  if (sqliteMode) return sqliteCandidates(now, recipients);
  const recipientArray = sql`array[${sql.join(recipients.map(email => sql`${email}`), sql`, `)}]::text[]`;
  return await pg().execute(sql`select * from ossd_calendar_reminder_candidates(${now}::timestamptz, ${recipientArray})`) as Reminder[];
}

async function acknowledge(row: Reminder) {
  const { user_id, source_kind, source_id, starts_at, lead_minutes } = row;
  if (sqliteMode) {
    sqlite().prepare("insert or ignore into calendar_reminder_receipts values(?,?,?,?,?)")
      .run(user_id, source_kind, source_id, starts_at, lead_minutes);
  } else {
    await pg().execute(sql`insert into calendar_reminder_receipts(user_id, source_kind, source_id, starts_at, lead_minutes)
      values(${user_id},${source_kind},${source_id},${starts_at},${lead_minutes}) on conflict do nothing`);
  }
}

export async function sendCalendarReminders(request: Request) {
  const config = emailConfig();
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${config?.secret ?? ""}`);
  if (!config || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new HttpError(401, "Calendar job authorization failed.");
  }
  const now = new Date();
  const expiry = new Date(now.getTime() - 2 * 86_400_000).toISOString();
  if (sqliteMode) sqlite().prepare("delete from calendar_reminder_receipts where starts_at < ?").run(expiry);
  else await pg().execute(sql`delete from calendar_reminder_receipts where starts_at < ${expiry}`);

  const rows = await candidates(now.toISOString(), config.recipients);
  let sent = 0, failed = 0;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(45_000)]);
  for (const row of rows) {
    if (signal.aborted) { failed += rows.length - sent - failed; break; }
    if (Date.parse(row.starts_at) <= Date.now()) continue;
    const chinese = row.locale === "zh";
    const at = formatDate(row.starts_at, row.timezone || "UTC", chinese ? "zh" : "en", { dateStyle: "full", timeStyle: "short" });
    const title = row.title.replace(/[\r\n]/g, " ");
    const key = createHash("sha256").update(JSON.stringify([
      row.user_id, row.source_kind, row.source_id, new Date(row.starts_at).toISOString(), row.lead_minutes,
    ])).digest("hex");
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]),
        headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json", "idempotency-key": `calendar/${key}` },
        body: JSON.stringify({
          from: config.from, to: [row.email],
          subject: chinese ? `${appName} 日程提醒 · ${title}` : `${appName} calendar reminder · ${title}`,
          text: `${row.title}\n${at} (${row.timezone || "UTC"})`,
        }),
      });
      if (response.ok) {
        await acknowledge(row);
        sent++;
      } else if (response.status === 429) {
        failed += rows.length - sent - failed;
        break;
      } else {
        failed++;
      }
    } catch {
      failed++;
    }
  }
  return { sent, failed };
}
