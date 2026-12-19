import { createHash } from "node:crypto";
import { z } from "zod";
import { toUTC } from "@/lib/dates";
import type { State } from "@/lib/model";
import { HttpError } from "./http";
import { createId, deleteRecord, saveRecord } from "./mutations";

type Kind = "assignment" | "calendar" | "plan";
type Entry = { summary: string; start: string; end: string; description?: string };
type Local = { value: Entry; updatedAt: string };
type Link = { id: string; local: string | null; remote: string | null; etag?: string };
export type GoogleSyncState = { cursor?: string; links?: Record<string, Link> };
type RequestGoogle = (path: string, method?: string, body?: object, etag?: string) => Promise<Response>;

const googleDate = z.object({ date: z.iso.date().nullish(), dateTime: z.iso.datetime({ offset: true }).nullish() });
const googleEvent = z.object({
  id: z.string().min(1),
  etag: z.string().optional(),
  status: z.string().optional(),
  updated: z.string().optional(),
  summary: z.string().optional(),
  start: googleDate.optional(),
  end: googleDate.optional(),
  description: z.string().optional(),
  eventType: z.string().optional(),
  recurrence: z.array(z.string()).optional(),
  recurringEventId: z.string().optional(),
  extendedProperties: z.object({ private: z.object({
    scholarOSOwner: z.string().optional(), scholarOSKey: z.string().optional(),
  }).optional() }).optional(),
});
type Remote = z.infer<typeof googleEvent>;

function hash(text: string) {
  return createHash("sha256").update(text).digest("hex");
}
function kindOf(key: string) {
  return key.slice(0, key.indexOf(":")) as Kind;
}
function legacyKey(event: Remote, owner: string) {
  const props = event.extendedProperties?.private;
  return props?.scholarOSOwner === owner && /^(assignment|calendar|plan):[0-9a-f-]{36}$/.test(props.scholarOSKey ?? "") &&
    z.uuid().safeParse(props.scholarOSKey!.split(":")[1]).success ? props.scholarOSKey : undefined;
}
function eventId(owner: string, key: string, previous?: string) {
  return hash(previous ? `${owner}:${key}:${previous}` : `${owner}:${key}`);
}
function instant(value: string) {
  return new Date(value).toISOString();
}
function fingerprint(value: Entry, kind: Kind) {
  return hash(JSON.stringify([value.summary, value.start, kind === "assignment" ? null : value.end, value.description ?? ""]));
}
function unsupported(event: Remote) {
  return !!(event.recurringEventId || event.recurrence?.length || (event.eventType && event.eventType !== "default"));
}
function projection(event: Remote, kind: Kind): Entry | undefined {
  if (unsupported(event) || event.status === "cancelled") return;
  const date = event.start?.date;
  const start = date ?? (event.start?.dateTime && instant(event.start.dateTime));
  const end = date ? event.end?.date : (event.end?.dateTime && instant(event.end.dateTime));
  if (!start || !end || end <= start) return;
  return {
    summary: event.summary ?? "", start, end,
    ...(kind === "calendar" ? { description:event.description ?? "" } : {}),
  };
}

function titlePrefix(courseId: string, codes: ReadonlyMap<string, string>) {
  const code = codes.get(courseId);
  return code ? `${code} · ` : "";
}

function localCalendar(state: State) {
  const codes = new Map(state.courses.map(course => [course.id, course.code]));
  const items = new Map<string, Local>();
  for (const a of state.assignments) {
    if (a.calendarHidden) continue;
    items.set(`assignment:${a.id}`, { updatedAt:a.updatedAt, value: {
      summary: titlePrefix(a.courseId, codes) + a.title, start:instant(a.dueDate),
      end:new Date(Date.parse(a.dueDate) + 60_000).toISOString(),
    } });
  }
  for (const e of state.calendar) {
    items.set(`calendar:${e.id}`, { updatedAt:e.updatedAt, value: {
      summary:titlePrefix(e.courseId, codes) + e.title, start:e.allDay?.start ?? instant(e.startAt),
      end:e.allDay?.end ?? instant(e.endAt), description:e.description,
    } });
  }
  for (const p of state.plans) {
    if (p.type === "Weekly Goal") continue;
    items.set(`plan:${p.id}`, { updatedAt:p.updatedAt, value: {
      summary:titlePrefix(p.courseId, codes) + p.title, start:instant(p.startAt), end:instant(p.endAt),
    } });
  }
  return items;
}

function applyLocal(state: State, key: string, value: Entry | null, codes: ReadonlyMap<string, string>) {
  const kind = kindOf(key);
  const id = key.split(":")[1];
  const collection = kind === "assignment" ? "assignments" : kind === "plan" ? "plans" : "calendar";
  const existing = state[collection].find(row => row.id === id);
  if (!value) {
    if (kind === "assignment" && existing) saveRecord(state, "assignments", id, { calendarHidden:true }, false);
    else if (existing) deleteRecord(state, collection, id);
    return;
  }
  if (kind === "assignment" && !existing) return;
  const prefix = titlePrefix(existing?.courseId ?? "", codes);
  const stripped = value.summary.startsWith(prefix) ? value.summary.slice(prefix.length) : value.summary;
  const title = stripped.trim().slice(0,180).toWellFormed().replaceAll("\0","") ||
    (state.profile.locale === "zh" ? "未命名日程" : "Untitled event");
  const dates = value.start.length === 10 ? { start:value.start, end:value.end } : null;
  const tz = state.profile.timezone;
  const startAt = dates ? toUTC(`${dates.start}T00:00`,tz) : value.start;
  const endAt = dates ? toUTC(`${dates.end}T00:00`,tz) : value.end;
  if (kind === "assignment") saveRecord(state, collection, id, { title, dueDate:startAt, calendarHidden:false }, false);
  else if (kind === "plan") saveRecord(state, collection, id, { title, startAt, endAt }, !existing);
  else saveRecord(state, collection, id, {
    title, startAt, endAt, allDay:dates, description:(value.description ?? "").slice(0,16000).toWellFormed().replaceAll("\0",""),
  }, !existing);
}

async function listChanges(google: RequestGoogle, path: string, cursor?: string) {
  const events = new Map<string, Remote>();
  let page: string | undefined;
  do {
    const params = new URLSearchParams({ showDeleted:"true", maxResults:"2500" });
    if (cursor) params.set("syncToken", cursor);
    if (page) params.set("pageToken", page);
    const response = await google(`${path}?${params}`);
    if (response.status === 410 && cursor) return null;
    if (response.status === 404 || response.status === 410) throw new HttpError(404, "Google calendar is unavailable.");
    if (!response.ok) throw new HttpError(502, "Google Calendar could not list changes.");
    const result = z.object({
      items:z.array(googleEvent).default([]), nextPageToken:z.string().optional(), nextSyncToken:z.string().optional(),
    }).parse(await response.json());
    for (const event of result.items) events.set(event.id, event);
    page = result.nextPageToken;
    if (!page) return { events, cursor:result.nextSyncToken };
  } while (page);
  throw new Error("Unreachable Google Calendar pagination");
}

type Inbound = { key: string; expected: string | null; remote: Entry | null; id: string; etag?: string };

export async function reconcileGoogle(input: {
  google: RequestGoogle; userId: string; calendarId: string; state: State; previous: GoogleSyncState;
  syncedAt: string | null; signal: AbortSignal;
}) {
  const { userId, google, calendarId, state, previous, syncedAt, signal } = input;
  const path = `/calendars/${encodeURIComponent(calendarId)}/events`;
  const owner = hash(userId);
  let full = !previous.cursor;
  let changes = await listChanges(google, path, previous.cursor);
  if (!changes) {
    full = true;
    changes = await listChanges(google, path);
  }
  if (!changes) throw new HttpError(502, "Google Calendar could not refresh its sync cursor.");
  const links = new Map(Object.entries(previous.links ?? {}));
  const local = localCalendar(state);
  const assigned = new Map([...links].map(([key, link]) => [link.id, key]));
  const byKey = new Map<string, Remote>();
  const address = (id: string) => `${path}/${encodeURIComponent(id)}?sendUpdates=none`;
  const legacyIds = new Map([...local.keys()].map(key => [eventId(owner,key), key]));
  // Match saved IDs before private fields. Cancelled Google events may contain only their ID.
  for (const event of changes.events.values()) {
    const key = assigned.get(event.id);
    if (key) byKey.set(key, event);
  }
  const unmatched = [...changes.events.values()].filter(event => !assigned.has(event.id));
  unmatched.sort((a,b) => Number(a.status === "cancelled") - Number(b.status === "cancelled"));
  for (const event of unmatched) {
    const tagged = legacyKey(event,owner) ?? legacyIds.get(event.id);
    if (event.status === "cancelled" && (!tagged || !syncedAt)) continue;
    if (tagged && !links.has(tagged) && !byKey.has(tagged)) {
      byKey.set(tagged,event);
      continue;
    }
    if (event.status !== "cancelled" && !unsupported(event)) {
      // A native Google event (or an intentional copy) has an identity of its own.
      const key = `calendar:${createId(userId,"google-event",hash(`${calendarId}:${event.id}`))}`;
      byKey.set(key,event);
    }
  }

  const inbound: Inbound[] = [];
  const outbound: (() => Promise<void>)[] = [];
  let failures = 0;
  let pushed = 0;

  function push(key: string, value: Entry, sig: string, id: string | undefined, etag?: string, previousId?: string) {
    const timezone = state.profile.timezone;
    const date = (time: string) => time.length === 10
      ? { date:time, dateTime:null, timeZone:null }
      : { date:null, dateTime:time, timeZone:timezone };
    const payload = {
      summary:value.summary, start:date(value.start), end:date(value.end), description:value.description,
      extendedProperties:{ private:{ scholarOSOwner:owner, scholarOSKey:key } },
    };
    outbound.push(async () => {
      let response: Response;
      if (id) {
        response = await google(address(id),"PATCH",payload,etag);
      } else {
        id = eventId(owner,key,previousId);
        for (;;) {
          response = await google(`${path}?sendUpdates=none`,"POST",{ ...payload,id,reminders:{ useDefault:false } });
          if (response.status !== 409) break;
          const current = await google(`${path}/${encodeURIComponent(id)}`);
          if (current.status === 410 || (current.ok && googleEvent.parse(await current.json()).status === "cancelled")) {
            id = eventId(owner,key,id);
            continue;
          }
          // A prior attempt may have created the event. Read its current version next time.
          failures++;
          return;
        }
      }
      if (!response.ok) { failures++; return; }
      const saved = googleEvent.parse(await response.json());
      const savedValue = projection(saved,kindOf(key)) ?? value;
      links.set(key,{ id:saved.id, etag:saved.etag, local:sig, remote:fingerprint(savedValue,kindOf(key)) });
      pushed++;
    });
  }

  for (const key of new Set([...local.keys(), ...links.keys(), ...byKey.keys()])) {
    const kind = kindOf(key);
    const current = local.get(key);
    const link = links.get(key);
    const event = byKey.get(key);
    const value = event && projection(event,kind);
    const localSig = current ? fingerprint(current.value,kind) : null;
    const seenRemote = !!event || full;
    const remoteSig = value ? fingerprint(value,kind) : seenRemote ? null : link?.remote ?? null;
    const id = event?.id ?? link?.id;
    const etag = event?.etag ?? link?.etag;
    // Preserve linked data if Google gives it a type this calendar cannot represent.
    if (event && event.status !== "cancelled" && !value) continue;

    if (!link) {
      if (!id) {
        if (current && localSig) push(key,current.value,localSig,undefined);
      } else if (value && !current && legacyKey(event!,owner) !== key) {
        inbound.push({ key, expected:null, remote:value, id, etag });
      } else if (value && current && localSig) {
        const changedInGoogle = !syncedAt || Date.parse(event?.updated ?? "") > Date.parse(syncedAt);
        if (localSig === remoteSig) links.set(key,{ id, local:localSig, remote:remoteSig, etag });
        else if (changedInGoogle && Date.parse(event!.updated!) > Date.parse(current.updatedAt)) {
          inbound.push({ key, expected:localSig, remote:value, id, etag });
        } else push(key,current.value,localSig,id,etag);
      } else if (current && localSig) {
        inbound.push({ key, expected:localSig, remote:null, id, etag });
      } else if (value) {
        remove(key,id,etag);
      }
      continue;
    }

    const localChanged = link.local !== localSig;
    const remoteChanged = link.remote !== remoteSig;
    if (localSig === null && remoteSig === null) {
      // Keep tombstones to recognise a later restore or re-enabled assignment.
      if (link.local !== null || link.remote !== null) links.set(key,{ ...link, local:null, remote:null, etag });
    } else if (localSig !== null && remoteSig !== null && localSig === remoteSig) {
      links.set(key,{ ...link, local:localSig, remote:remoteSig, etag });
    } else if (!localChanged && !remoteChanged) {
      if (etag !== link.etag) links.set(key,{ ...link, etag });
    } else if (localChanged && localSig === null) {
      if (remoteSig !== null) remove(key,link.id,etag);
    } else if (remoteChanged && remoteSig === null) {
      inbound.push({ key, expected:localSig, remote:null, id:link.id, etag });
    } else if (value && kind === "assignment" && !state.assignments.some(a => `assignment:${a.id}` === key)) {
      remove(key,link.id,etag);
    } else if (value && (link.local === null || !localChanged || Date.parse(event?.updated ?? "") > Date.parse(current?.updatedAt ?? ""))) {
      inbound.push({ key, expected:localSig, remote:value, id:link.id, etag });
    } else if (current && localSig) {
      push(key,current.value,localSig,remoteSig === null ? undefined : link.id,etag,link.id);
    }
  }

  function remove(key: string, id: string, etag?: string) {
    outbound.push(async () => {
      const response = await google(address(id),"DELETE",undefined,etag);
      if (!response.ok && response.status !== 404 && response.status !== 410) { failures++; return; }
      links.set(key,{ id, local:null, remote:null });
      pushed++;
    });
  }

  for (let offset = 0; offset < outbound.length; offset += 4) {
    if (signal.aborted) { failures += outbound.length - offset; break; }
    const results = await Promise.allSettled(outbound.slice(offset,offset+4).map(run => run()));
    failures += results.filter(result => result.status === "rejected").length;
  }

  return {
    inbound:inbound.length > 0,
    commit(current: State) {
      const currentCalendar = inbound.length ? localCalendar(current) : local;
      const codes = new Map(current.courses.map(course => [course.id,course.code]));
      const applied: Inbound[] = [];
      for (const change of inbound) {
        const value = currentCalendar.get(change.key)?.value;
        const kind = kindOf(change.key);
        if ((value ? fingerprint(value,kind) : null) !== change.expected) { failures++; continue; }
        applyLocal(current,change.key,change.remote,codes);
        applied.push(change);
      }
      const updated = applied.length ? localCalendar(current) : currentCalendar;
      for (const change of applied) {
        const kind = kindOf(change.key);
        const saved = updated.get(change.key)?.value;
        links.set(change.key,{
          id:change.id, etag:change.etag, local:saved ? fingerprint(saved,kind) : null,
          remote:change.remote ? fingerprint(change.remote,kind) : null,
        });
      }
      const sync: GoogleSyncState = {
        cursor:failures ? previous.cursor : changes.cursor,
        links:Object.fromEntries(links),
      };
      return { sync, failures, pushed, pulled:applied.length, count:updated.size };
    },
  };
}
