import { sql } from "drizzle-orm";
import { z } from "zod";
import type { User } from "./config";
import { sqliteMode } from "./config";
import { pg, sqlite, withOwner } from "./db";
import { HttpError } from "./http";
import { googleIdentityForUser } from "./local-auth";

export const googleAccountSchema = z.object({
  sub: z.string().min(1).max(255),
  email: z.string().trim().email().transform(value => value.toLowerCase()),
  hostedDomain: z.string().trim().toLowerCase().min(1).max(255).optional(),
});

export type GoogleAccountProfile = z.infer<typeof googleAccountSchema>;
export type GoogleService = "calendar" | "classroom";

export type GoogleAccountErrorCode =
  | "account-mismatch"
  | "admin-restricted"
  | "access-denied"
  | "reauth"
  | "failed";

export class GoogleAccountError extends HttpError {
  constructor(public code: GoogleAccountErrorCode, message: string, status = 403) {
    super(status, message);
  }
}

export function googleAccountErrorCode(error: unknown) {
  return error instanceof GoogleAccountError ? error.code : undefined;
}

/**
 * A hosted domain is Google's signal that the account belongs to a school or
 * organization's Google Workspace. Personal Gmail accounts do not have an hd.
 */
export function isWorkspaceAccount(account: GoogleAccountProfile) {
  return !!account.hostedDomain;
}

export async function googleAccountProfile(accessToken: string): Promise<GoogleAccountProfile> {
  let response: Response;
  try {
    response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new HttpError(503, "Google account verification is temporarily unavailable. Try again.");
  }
  if (!response.ok) throw new HttpError(502, "Google could not verify the connected account. Try again.");
  let raw: unknown;
  try { raw = await response.json(); } catch { throw new HttpError(502, "Google could not verify the connected account. Try again."); }
  const parsed = z.object({
    sub: z.string().min(1),
    email: z.string().email(),
    email_verified: z.boolean(),
    hd: z.string().trim().min(1).optional(),
  }).parse(raw);
  if (!parsed.email_verified) {
    throw new HttpError(403, "Verify the email on your Google account, then try again.");
  }
  return googleAccountSchema.parse({
    sub: parsed.sub,
    email: parsed.email,
    ...(parsed.hd ? { hostedDomain: parsed.hd } : {}),
  });
}

export type GoogleServiceAccount = GoogleAccountProfile & {
  connectedAt: string;
  lastSyncedAt: string | null;
  syncError: string | null;
};

type ServiceAccountRow = {
  google_sub: string;
  email: string;
  hosted_domain: string | null;
  connected_at: string;
  last_synced_at: string | null;
  sync_error: string | null;
};

function serviceAccount(row: ServiceAccountRow): GoogleServiceAccount {
  return {
    sub: String(row.google_sub),
    email: String(row.email).toLowerCase(),
    ...(row.hosted_domain ? { hostedDomain: String(row.hosted_domain).toLowerCase() } : {}),
    connectedAt: String(row.connected_at),
    lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
    syncError: row.sync_error ? String(row.sync_error) : null,
  };
}

export async function getGoogleServiceAccount(
  user: User, service: GoogleService,
): Promise<GoogleServiceAccount | null> {
  if (sqliteMode) {
    const row = sqlite().prepare(`select google_sub, email, hosted_domain, connected_at, last_synced_at, sync_error
      from google_service_accounts where user_id = ? and service = ?`).get(user.id, service) as ServiceAccountRow | undefined;
    return row ? serviceAccount(row) : null;
  }
  const rows = await withOwner(user, tx => tx.execute(sql`
    select google_sub, email, hosted_domain, connected_at::text, last_synced_at::text, sync_error
    from google_service_accounts where user_id = ${user.id} and service = ${service}`));
  return rows.length ? serviceAccount(rows[0] as unknown as ServiceAccountRow) : null;
}

export async function saveGoogleServiceAccount(
  user: User, service: GoogleService, profile: GoogleAccountProfile,
): Promise<void> {
  const parsed = googleAccountSchema.parse(profile);
  const now = new Date().toISOString();
  if (sqliteMode) {
    sqlite().prepare(`insert into google_service_accounts
      (user_id, service, google_sub, email, hosted_domain, connected_at, last_synced_at, sync_error)
      values (?, ?, ?, ?, ?, ?, null, null)
      on conflict(user_id, service) do update set
        google_sub = excluded.google_sub, email = excluded.email, hosted_domain = excluded.hosted_domain,
        connected_at = excluded.connected_at,
        last_synced_at = case when google_service_accounts.google_sub = excluded.google_sub
          then google_service_accounts.last_synced_at else null end,
        sync_error = null`)
      .run(user.id, service, parsed.sub, parsed.email, parsed.hostedDomain ?? null, now);
    return;
  }
  await withOwner(user, tx => tx.execute(sql`insert into google_service_accounts
    (user_id, service, google_sub, email, hosted_domain, connected_at, last_synced_at, sync_error)
    values (${user.id}, ${service}, ${parsed.sub}, ${parsed.email}, ${parsed.hostedDomain ?? null}, ${now}::timestamptz, null, null)
    on conflict (user_id, service) do update set
      google_sub = excluded.google_sub, email = excluded.email, hosted_domain = excluded.hosted_domain,
      connected_at = excluded.connected_at,
      last_synced_at = case when google_service_accounts.google_sub = excluded.google_sub
        then google_service_accounts.last_synced_at else null end,
      sync_error = null`));
}

export async function clearGoogleServiceAccount(user: User, service: GoogleService): Promise<void> {
  if (sqliteMode) {
    sqlite().prepare("delete from google_service_accounts where user_id = ? and service = ?").run(user.id, service);
    return;
  }
  await withOwner(user, tx => tx.execute(sql`
    delete from google_service_accounts where user_id = ${user.id} and service = ${service}`));
}

export async function recordGoogleSync(
  user: User, service: GoogleService, error: string | null,
): Promise<void> {
  if (sqliteMode) {
    if (error) {
      sqlite().prepare("update google_service_accounts set sync_error = ? where user_id = ? and service = ?")
        .run(error, user.id, service);
    } else {
      sqlite().prepare(`update google_service_accounts set sync_error = null, last_synced_at = ?
        where user_id = ? and service = ?`).run(new Date().toISOString(), user.id, service);
    }
    return;
  }
  if (error) {
    await withOwner(user, tx => tx.execute(sql`update google_service_accounts set sync_error = ${error}
      where user_id = ${user.id} and service = ${service}`));
  } else {
    await withOwner(user, tx => tx.execute(sql`update google_service_accounts set sync_error = null,
      last_synced_at = now() where user_id = ${user.id} and service = ${service}`));
  }
}

export async function clearGoogleSyncError(user: User, service: GoogleService): Promise<void> {
  if (sqliteMode) {
    sqlite().prepare("update google_service_accounts set sync_error = null where user_id = ? and service = ?")
      .run(user.id, service);
    return;
  }
  await withOwner(user, tx => tx.execute(sql`update google_service_accounts set sync_error = null
    where user_id = ${user.id} and service = ${service}`));
}

const calendarMismatchMessage =
  "Use the same Google account you signed up with to connect Google Calendar.";

export async function assertPersonalCalendarAccount(user: User, profile: GoogleAccountProfile) {
  const linked = await googleIdentityForUser(user.id);
  if (linked && linked.googleSub !== profile.sub) {
    throw new GoogleAccountError("account-mismatch", calendarMismatchMessage);
  }
  const previous = await getGoogleServiceAccount(user, "calendar");
  if (previous && previous.sub !== profile.sub) {
    throw new GoogleAccountError("account-mismatch", calendarMismatchMessage);
  }
}

export function assertStudentClassroomAccount(_user: User, _profile: GoogleAccountProfile) {
  // Google Classroom may use any Google account, including the personal account
  // used for sign-in and Calendar. The classroom OAuth grant is still separate
  // and never creates a ScholarOS session.
}
