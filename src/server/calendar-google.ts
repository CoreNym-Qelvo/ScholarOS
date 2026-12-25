import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { appName } from "@/lib/brand";
import { decryptSecret, encryptSecret } from "./ai-secrets";
import { localMode, sqliteMode, type User } from "./config";
import type { DatabaseSync } from "node:sqlite";
import { atomic, pg, sqlite, withOwner, type Transaction } from "./db";
import { HttpError } from "./http";
import { getState, writeState } from "./store";
import { reconcileGoogle, type GoogleSyncState } from "./calendar-google-events";
import { nativeOAuthState, type NativeOAuthProvider } from "./native-oauth";
import { googleIdentityForUser } from "./local-auth";
import {
  assertPersonalCalendarAccount, clearGoogleServiceAccount, getGoogleServiceAccount,
  GoogleAccountError, googleAccountProfile, saveGoogleServiceAccount, type GoogleAccountProfile,
} from "./google-accounts";

const scope = "https://www.googleapis.com/auth/calendar.app.created";
const calendarScopes = `openid email ${scope}`;
const callbackPath = "/api/calendar-tools/google-callback";
const oauthCookie = "ossd_calendar_oauth";
const api = "https://www.googleapis.com/calendar/v3";
const authContext = (user: User) => `calendar-google-refresh:${user.id}`;
const oauthContext = (user: User) => `calendar-google-oauth:${user.id}`;

export function googleOAuthClient() {
  const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID?.trim() || process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET?.trim() || process.env.GOOGLE_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}
export function googleConfig(path = callbackPath) {
  const client = googleOAuthClient();
  const clientId = client?.clientId;
  const clientSecret = client?.clientSecret;
  const app = URL.parse(process.env.APP_URL || "");
  if (!clientId || !clientSecret || !app || (!process.env.AI_CONFIG_ENCRYPTION_KEY?.trim() && !localMode)) return null;
  const loopback = app.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(app.hostname);
  if (app.protocol !== "https:" && !loopback) return null;
  return { clientId, clientSecret, redirect: new URL(path, app).href };
}
export type GoogleOAuthConfig = NonNullable<ReturnType<typeof googleConfig>>;
function requiredConfig() {
  const config = googleConfig();
  if (!config) throw new HttpError(503, "Google Calendar is not configured.");
  return config;
}

type Connection = {
  refresh_token: string | null; calendar_id: string | null; synced_at: string | null;
  event_state: GoogleSyncState | string; sync_error: string | null; last_attempt_at: string | null;
};
const fields = sql.raw("refresh_token, calendar_id, synced_at::text, event_state, sync_error, last_attempt_at::text");
const sqliteFields = "refresh_token, calendar_id, synced_at, event_state, sync_error, last_attempt_at";

async function connectionFor(user: User) {
  if (sqliteMode) {
    return sqlite().prepare(`select ${sqliteFields} from calendar_google_connections where user_id = ?`)
      .get(user.id) as Connection | undefined;
  }
  const rows = await withOwner(user, tx => tx.execute(sql`
    select ${fields} from calendar_google_connections where user_id = ${user.id}`));
  return rows[0] as Connection | undefined;
}

async function leased<T>(user: User, run: (connection: Connection, lease: string) => Promise<T>, attempt = false): Promise<T> {
  const lease = randomUUID();
  const now = new Date().toISOString();
  const expiry = new Date(Date.now() + 90_000).toISOString();
  const row = sqliteMode ? atomic(db => {
    db.prepare("insert or ignore into calendar_google_connections(user_id) values(?)").run(user.id);
    return db.prepare(`update calendar_google_connections set lease_id = ?, lease_until = ?, last_attempt_at = coalesce(?, last_attempt_at)
      where user_id = ? and (lease_until is null or lease_until < ?)
      returning ${sqliteFields}`).get(lease, expiry, attempt ? now : null, user.id, now);
  }) : await withOwner(user, async tx => {
    await tx.execute(sql`insert into calendar_google_connections(user_id) values(${user.id}) on conflict do nothing`);
    const rows = await tx.execute(sql`update calendar_google_connections set lease_id = ${lease}, lease_until = ${expiry},
      last_attempt_at = coalesce(${attempt ? now : null}::timestamptz, last_attempt_at)
      where user_id = ${user.id} and (lease_until is null or lease_until < ${now})
      returning ${fields}`);
    return rows[0];
  });
  if (!row) throw new HttpError(409, "Google Calendar is already syncing. Try again shortly.");
  try {
    return await run(row as Connection, lease);
  } finally {
    if (sqliteMode) {
      sqlite().prepare("update calendar_google_connections set lease_id = null, lease_until = null where user_id = ? and lease_id = ?")
        .run(user.id, lease);
    } else {
      await withOwner(user, tx => tx.execute(sql`update calendar_google_connections set lease_id = null, lease_until = null
        where user_id = ${user.id} and lease_id = ${lease}`));
    }
  }
}

function saveSqlite(db: DatabaseSync, user: User, lease: string, value: Connection) {
  const result = db.prepare(`update calendar_google_connections set refresh_token = ?, calendar_id = ?, synced_at = ?,
    event_state = ?, sync_error = ? where user_id = ? and lease_id = ?`)
    .run(value.refresh_token,value.calendar_id,value.synced_at, JSON.stringify(eventState(value)),value.sync_error,user.id,lease);
  if (!result.changes) throw new HttpError(409, "Google Calendar sync lease expired.");
}
async function savePostgres(tx: Transaction, user: User, lease: string, value: Connection) {
  const rows = await tx.execute(sql`update calendar_google_connections set refresh_token = ${value.refresh_token},
    calendar_id = ${value.calendar_id}, synced_at = ${value.synced_at}, event_state = ${JSON.stringify(eventState(value))}::jsonb,
    sync_error = ${value.sync_error} where user_id = ${user.id} and lease_id = ${lease} returning user_id`);
  if (!rows.length) throw new HttpError(409, "Google Calendar sync lease expired.");
}
function eventState(value: Connection): GoogleSyncState {
  return typeof value.event_state === "string" ? JSON.parse(value.event_state) as GoogleSyncState : value.event_state;
}
async function saveConnection(user: User, lease: string, value: Connection) {
  if (sqliteMode) saveSqlite(sqlite(),user,lease,value);
  else await withOwner(user, tx => savePostgres(tx,user,lease,value));
}

function googleClient(accessToken: string, signal: AbortSignal) {
  return (path: string, method = "GET", body?: object, etag?: string) => fetch(api + path, {
    method, signal, cache: "no-store", redirect: "error", body: body ? JSON.stringify(body) : undefined,
    headers: {
      authorization:`Bearer ${accessToken}`, "content-type":"application/json",
      ...(etag ? { "if-match":etag } : {}),
    },
  });
}

export async function googleStatus(user: User) {
  const configured = !!googleConfig();
  const connection = user.guest ? undefined : await connectionFor(user);
  const account = user.guest ? null : await getGoogleServiceAccount(user, "calendar");
  const identity = user.guest ? null : await googleIdentityForUser(user.id);
  return {
    configured, connected: !!connection?.refresh_token, syncedAt: connection?.synced_at ?? null,
    syncError: connection?.sync_error ?? null,
    accountEmail: account?.email ?? identity?.email ?? null,
  };
}

export async function startGoogle(user: User) {
  if (user.guest) throw new HttpError(403, "Sign in to connect Google Calendar.");
  return beginGoogleConsent(user, requiredConfig(), calendarScopes, oauthCookie, callbackPath, "select_account consent");
}

export async function startGoogleNative(user: User) {
  if (user.guest) throw new HttpError(403, "Sign in to connect Google Calendar.");
  return beginNativeGoogleConsent(user, requiredConfig(), calendarScopes, "calendar", "select_account consent");
}

export function beginNativeGoogleConsent(user: User, config: GoogleOAuthConfig, scope: string, provider: NativeOAuthProvider, prompt = "consent") {
  if (!localMode) throw new HttpError(503, "Native Google authorization is unavailable.");
  if (user.guest) throw new HttpError(403, "Sign in to connect Google.");
  const verifier = randomBytes(32).toString("base64url");
  const state = nativeOAuthState(user.id, verifier, provider);
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirect, response_type: "code", scope,
    state, code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256", access_type: "offline", prompt,
  }).toString();
  return { url: url.href };
}

export async function beginGoogleConsent(user:User,config:ReturnType<typeof requiredConfig>,scope:string,oauthCookie:string,callbackPath:string,prompt="consent"){
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const envelope = encryptSecret(JSON.stringify({ state, verifier, expires: Date.now() + 600_000 }), oauthContext(user));
  (await cookies()).set(oauthCookie, envelope, {
    httpOnly: true, secure: config.redirect.startsWith("https:"), sameSite: "lax", path: callbackPath, maxAge: 600,
  });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirect, response_type: "code", scope,
    state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
    access_type: "offline", prompt,
  }).toString();
  return { url: url.href };
}

export async function tokenRequest(
  config: ReturnType<typeof requiredConfig>, parameters: Record<string, string>, signal?: AbortSignal, label = "Google Calendar",
) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", redirect: "error", cache: "no-store", signal: signal ?? AbortSignal.timeout(10_000),
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...parameters }),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => null) as { error?: string } | null;
    if (failure?.error === "admin_policy_enforced") {
      throw new GoogleAccountError("admin-restricted",
        "Your Google Workspace administrator has restricted access to this app. Ask your school administrator to allow it, then reconnect your Google account.", 403);
    }
    if (parameters.grant_type === "refresh_token" && response.status === 400) {
      throw new GoogleAccountError("reauth", `Google authorization expired. Reconnect ${label} and retry.`, 409);
    }
    throw new HttpError(502, `${label} authorization failed.`);
  }
  return z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1).optional(), scope: z.string().optional() })
    .parse(await response.json());
}

export async function googleConsentCode(user: User, url: URL,config:ReturnType<typeof requiredConfig>,oauthCookie:string,callbackPath:string) {
  const jar = await cookies();
  const envelope = jar.get(oauthCookie)?.value;
  jar.set(oauthCookie, "", { path: callbackPath, maxAge: 0, httpOnly: true, secure: config.redirect.startsWith("https:") });
  if (!envelope || user.guest) throw new HttpError(403, "Start Google authorization from your calendar.");
  const { state, verifier, expires } = z.object({ state: z.string(), verifier: z.string(), expires: z.number() })
    .parse(JSON.parse(decryptSecret(envelope, oauthContext(user))));
  const code = url.searchParams.get("code");
  if (!code || expires < Date.now() || url.searchParams.get("state") !== state) {
    throw new HttpError(403, "Google Calendar authorization expired or was cancelled.");
  }
  return {code,verifier};
}

export async function finishGoogle(user: User, url: URL) {
  const config=requiredConfig();
  const {code,verifier}=await googleConsentCode(user,url,config,oauthCookie,callbackPath);
  await finishGoogleAuthorization(user, config, code, verifier);
}

export async function finishGoogleNative(user: User, code: string, verifier: string) {
  await finishGoogleAuthorization(user, requiredConfig(), code, verifier);
}

async function finishGoogleAuthorization(user: User, config: GoogleOAuthConfig, code: string, verifier: string) {
  const token = await tokenRequest(config, {
    code, code_verifier: verifier, grant_type: "authorization_code", redirect_uri: config.redirect,
  });
  const refreshToken = token.refresh_token;
  if (!refreshToken || !token.scope?.split(" ").includes(scope)) {
    throw new HttpError(403, "Allow Calendar access when connecting your Google account.");
  }
  const account = await googleAccountProfile(token.access_token);
  await assertPersonalCalendarAccount(user, account);
  const previous = await getGoogleServiceAccount(user, "calendar");
  await leased(user, async (connection, lease) => {
    if (previous && previous.sub !== account.sub) {
      connection.calendar_id = null;
      connection.event_state = {};
      connection.synced_at = null;
    }
    if (connection.calendar_id) {
      const google = googleClient(token.access_token,AbortSignal.timeout(10_000));
      const available = await google(`/calendars/${encodeURIComponent(connection.calendar_id)}`);
      if (available.status === 404 || available.status === 410) {
        connection.calendar_id = null;
        connection.event_state = {};
        connection.synced_at = null;
      } else if (!available.ok) throw new HttpError(502, "Google Calendar could not verify the connected calendar.");
    }
    await saveConnection(user, lease, {
      ...connection, refresh_token: encryptSecret(refreshToken, authContext(user)), sync_error:null,
    });
  });
  await saveGoogleServiceAccount(user, "calendar", account);
}

export async function saveGoogleRefreshToken(
  user: User, refreshToken: string, account?: GoogleAccountProfile,
) {
  if (user.guest || !googleConfig() || !refreshToken) return;
  const previous = await getGoogleServiceAccount(user, "calendar");
  await leased(user, async (connection, lease) => {
    const switched = !!account && !!previous && previous.sub !== account.sub;
    await saveConnection(user, lease, {
      ...connection, ...(switched ? { calendar_id: null, event_state: {}, synced_at: null } : {}),
      refresh_token: encryptSecret(refreshToken, authContext(user)), sync_error: null,
    });
  });
  if (account) await saveGoogleServiceAccount(user, "calendar", account);
}

export async function disconnectGoogle(user: User) {
  const result = await leased(user, async (connection, lease) => {
    if (connection.refresh_token) {
      const token = decryptSecret(connection.refresh_token, authContext(user));
      const response = await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST", body: new URLSearchParams({ token }), redirect: "error", signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok && response.status !== 400) throw new HttpError(502, "Google Calendar could not be disconnected. Try again.");
    }
    await saveConnection(user, lease, { ...connection, refresh_token: null, sync_error:null });
    return { connected: false };
  });
  await clearGoogleServiceAccount(user, "calendar");
  return result;
}

const interrupted = "Google Calendar sync will retry.";
const authorizationExpired = "Google authorization expired. Reconnect Google Calendar and retry.";

export async function syncGoogle(user: User, requestSignal: AbortSignal) {
  const config = requiredConfig();
  if (user.guest) throw new HttpError(403, "Sign in to connect Google Calendar.");
  return leased(user, async (connection, lease) => {
    if (!connection.refresh_token) throw new HttpError(409, "Connect Google Calendar first.");
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(45_000)]);
    try {
      const token = await tokenRequest(config, {
        refresh_token: decryptSecret(connection.refresh_token, authContext(user)), grant_type: "refresh_token",
      }, signal);
      const google = googleClient(token.access_token,signal);
      const state = await getState(user);
      if (!connection.calendar_id) {
        const created = await google("/calendars", "POST", { summary:appName, timeZone:state.profile.timezone });
        if (!created.ok) throw new HttpError(502, interrupted);
        connection.calendar_id = z.object({ id:z.string().min(1) }).parse(await created.json()).id;
        await saveConnection(user,lease,connection);
      }
      const work = await reconcileGoogle({
        google, userId:user.id, calendarId:connection.calendar_id, state, previous:eventState(connection),
        syncedAt:connection.synced_at, signal,
      });
      const status = (result: ReturnType<typeof work.commit>) => ({
        ...connection, event_state:result.sync,
        synced_at:result.failures ? connection.synced_at : new Date().toISOString(),
        sync_error:result.failures ? "retry" : null,
      });
      const result = work.inbound ? await writeState(user, "calendar.google.sync", work.commit, {
        sqlite:(db, result) => saveSqlite(db,user,lease,status(result)),
        postgres:(tx, result) => savePostgres(tx,user,lease,status(result)),
      }) : work.commit(state);
      if (!work.inbound) await saveConnection(user,lease,status(result));
      return {
        syncedAt:status(result).synced_at, count:result.count, pulled:result.pulled, pushed:result.pushed, pending:result.failures > 0,
      };
    } catch (error) {
      const reauth = error instanceof HttpError && error.message === authorizationExpired;
      const gone = error instanceof HttpError && error.status === 404;
      await saveConnection(user,lease,{ ...connection, sync_error:reauth ? "reauth" : gone ? "calendar-missing" : "retry" });
      if (reauth) throw new HttpError(409,authorizationExpired);
      if (gone) throw new HttpError(409,"Reconnect to restore access to the ScholarOS Google calendar.");
      throw new HttpError(502,interrupted);
    }
  }, true);
}

export function calendarJobSecret() {
  const secret = process.env.CALENDAR_JOB_SECRET?.trim();
  return secret && secret.length >= 32 ? secret : undefined;
}

export async function syncConnectedGoogle(user: User, signal: AbortSignal) {
  if (user.guest || !googleConfig()) return { syncedAt:null };
  const connection = await connectionFor(user);
  if (!connection?.refresh_token || connection.sync_error === "reauth" || connection.sync_error === "calendar-missing" ||
      Date.parse(connection.last_attempt_at ?? "") > Date.now() - 55_000) {
    return { syncedAt:connection?.synced_at ?? null };
  }
  try {
    return await syncGoogle(user,signal);
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) return { syncedAt:connection.synced_at };
    throw error;
  }
}

export async function syncDueGoogle(signal: AbortSignal) {
  const config = googleConfig();
  if (!config) throw new HttpError(503, "Google Calendar is not configured.");
  const cutoff = new Date(Date.now() - 55_000).toISOString();
  const now = new Date().toISOString();
  const due = sqliteMode ? sqlite().prepare(`
    select g.user_id from calendar_google_connections g join user_access a using(user_id)
    where a.status = 'active' and g.refresh_token is not null
      and coalesce(g.sync_error, '') not in ('reauth','calendar-missing')
      and (g.last_attempt_at is null or g.last_attempt_at <= ?)
      and (g.lease_until is null or g.lease_until < ?)
    order by g.last_attempt_at nulls first, g.user_id limit 12`).all(cutoff,now)
    : await pg().execute(sql`select user_id from ossd_google_calendar_due()`);
  const deadline = AbortSignal.any([signal,AbortSignal.timeout(48_000)]);
  const results = await Promise.allSettled(due.map(row => syncGoogle({
    id:String(row.user_id), email:"", name:"Student", guest:false,
  },deadline)));
  let synced = 0, pending = 0, failed = 0;
  for (const result of results) {
    if (result.status === "rejected") failed++;
    else if (result.value.pending) pending++;
    else synced++;
  }
  return { synced, pending, failed };
}
