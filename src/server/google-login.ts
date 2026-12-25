import {binding,handoff,type Binding} from "./mobile-auth";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import { decryptSecret, encryptSecret } from "./ai-secrets";
import { googleOAuthClient, saveGoogleRefreshToken } from "./calendar-google";
import { localMode, type User } from "./config";
import { HttpError } from "./http";
import {
  accountByGoogleSub, accountRecordByEmail, createLocalAccount, linkGoogleIdentity, startLocalSessionById,
  type LocalSession,
} from "./local-auth";
import { ensureUserAccess } from "./user-access";
import { signInProfile } from "./store";
import { fullName, registrationSchema, type RegistrationDetails } from "@/lib/registration";
import { randomUUID } from "node:crypto";

const oauthCookie = "ossd_google_login";
const pendingCookie = "ossd_google_pending";
const callbackPath = "/api/auth/google-callback";
const calendarScope = "https://www.googleapis.com/auth/calendar.app.created";
const loginScope = `openid email ${calendarScope}`;
const pendingAge = 30 * 60;
const oauthAge = 10 * 60;

type PendingGoogle = { mobile?:Binding;
  sub: string; email: string; hostedDomain?: string; refreshToken?: string; locale?: "en" | "zh"; expires: number;
};

function googleLoginConfig() {
  if (!localMode) return null;
  const client = googleOAuthClient();
  const app = URL.parse(process.env.APP_URL || "");
  if (!client || !app) return null;
  const loopback = app.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(app.hostname);
  if (app.protocol !== "https:" && !loopback) return null;
  return { ...client, redirect: new URL(callbackPath, app).href, origin: app.origin };
}

export function googleLoginAvailable() {
  return !!googleLoginConfig();
}

async function cookieBase() {
  return { httpOnly: true, sameSite: "lax" as const, secure: await secureCookiesFromApp() };
}
async function secureCookiesFromApp() {
  return process.env.APP_URL?.startsWith("https:") === true;
}

function digest(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

export async function startGoogleLogin(locale?: string,mobile?:Binding) {
  const config = googleLoginConfig();
  if (!config) throw new HttpError(503, "Google sign-in is not configured.");
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const chosen = locale === "zh" || locale === "en" ? locale : undefined;
  const envelope = encryptSecret(JSON.stringify({ state, verifier, mobile, locale: chosen, expires: Date.now() + oauthAge * 1000 }), "google-login-oauth");
  (await cookies()).set(oauthCookie, envelope, {
    ...await cookieBase(), path: callbackPath, maxAge: oauthAge,
  });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirect, response_type: "code", scope: loginScope,
    state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
    access_type: "offline", prompt: "select_account consent", include_granted_scopes: "true",
  }).toString();
  return url.href;
}

async function readPending(): Promise<PendingGoogle | null> {
  const raw = (await cookies()).get(pendingCookie)?.value;
  if (!raw) return null;
  try {
    const pending = z.object({
      sub: z.string().min(1), email: z.string().email(), hostedDomain: z.string().trim().min(1).optional(),
      refreshToken: z.string().min(1).optional(), mobile:binding.optional(),locale: z.enum(["en", "zh"]).optional(), expires: z.number(),
    }).parse(JSON.parse(decryptSecret(raw, "google-login-pending")));
    return pending.expires > Date.now() ? pending : null;
  } catch {
    return null;
  }
}

export async function pendingGoogleEmail() {
  return (await readPending())?.email ?? null;
}

async function clearPending() {
  (await cookies()).set(pendingCookie, "", { ...await cookieBase(), path: "/", maxAge: 0 });
}

async function writePending(pending: PendingGoogle) {
  (await cookies()).set(pendingCookie, encryptSecret(JSON.stringify(pending), "google-login-pending"), {
    ...await cookieBase(), path: "/", maxAge: pendingAge,
  });
}

async function signInLocal(user: User, commit: (session: LocalSession) => Promise<void>) {
  const jar = await cookies();
  const previous = jar.get("ossd-session")?.value;
  const raw = randomBytes(32).toString("hex");
  const maxAge = 30 * 86400;
  await commit({ hash: digest(raw), expires: Date.now() + maxAge * 1000, previous: previous && digest(previous) });
  jar.set("ossd-session", raw, {
    httpOnly: true, sameSite: "lax", path: "/", secure: await secureCookiesFromApp(), maxAge,
  });
}

async function finishExisting(user: User, refreshToken: string | undefined, locale?: "en" | "zh",mobile?:Binding,account?:{sub:string;email:string;hostedDomain?:string}) {
  const access = await ensureUserAccess(user);
  if (access.status !== "active") throw new HttpError(403, "This account has been disabled. Contact an administrator.");
  await signInLocal(user, session => startLocalSessionById(user.id, session));
  const profile = await signInProfile(user, locale);
  if (refreshToken) await saveGoogleRefreshToken({ ...user, role: access.role }, refreshToken, account).catch(() => {});
  await clearPending();
  if(mobile)return handoff(user.id,mobile);
  return profile.academicSetupPending ? "/academic-setup" : "/dashboard";
}

export async function finishGoogleLogin(url: URL) {
  const config = googleLoginConfig();
  if (!config) return "/login?google=unavailable";
  const jar = await cookies();
  const envelope = jar.get(oauthCookie)?.value;
  jar.set(oauthCookie, "", { ...await cookieBase(), path: callbackPath, maxAge: 0 });
  if (url.searchParams.get("error") || !envelope) return "/login?google=cancelled";
  let oauth: { mobile?:Binding; state: string; verifier: string; locale?: "en" | "zh"; expires: number };
  try {
    oauth = z.object({
      state: z.string(), verifier: z.string(), mobile:binding.optional(),locale: z.enum(["en", "zh"]).optional(), expires: z.number(),
    }).parse(JSON.parse(decryptSecret(envelope, "google-login-oauth")));
  } catch {
    return "/login?google=cancelled";
  }
  const code = url.searchParams.get("code");
  if (!code || oauth.expires < Date.now() || url.searchParams.get("state") !== oauth.state) {
    return "/login?google=cancelled";
  }
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({
      client_id: config.clientId, client_secret: config.clientSecret, code,
      code_verifier: oauth.verifier, grant_type: "authorization_code", redirect_uri: config.redirect,
    }),
  });
  if (!tokenResponse.ok) return "/login?google=failed";
  const token = z.object({
    access_token: z.string().min(1), refresh_token: z.string().min(1).optional(), scope: z.string().optional(),
  }).parse(await tokenResponse.json());
  const profileResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { authorization: `Bearer ${token.access_token}` }, cache: "no-store", signal: AbortSignal.timeout(10_000),
  });
  if (!profileResponse.ok) return "/login?google=failed";
  const identity = z.object({
    sub: z.string().min(1), email: z.string().email(), email_verified: z.boolean(), hd: z.string().trim().min(1).optional(),
  }).parse(await profileResponse.json());
  if (identity.email_verified === false) return "/login?google=unverified";
  const email = identity.email.trim().toLowerCase();
  const hostedDomain = identity.hd?.trim().toLowerCase();
  const account = { sub: identity.sub, email, ...(hostedDomain ? { hostedDomain } : {}) };
  const refreshToken = token.scope?.split(/\s+/).includes(calendarScope) ? token.refresh_token : undefined;
  const linked = await accountByGoogleSub(identity.sub);
  if (linked) {
    return finishExisting({ id: linked.id, email: linked.email, name: linked.name, guest: false }, refreshToken, oauth.locale,oauth.mobile,account);
  }
  const existing = await accountRecordByEmail(email);
  if (existing) {
    await linkGoogleIdentity(existing.id, identity.sub, email);
    return finishExisting({ id: existing.id, email, name: existing.name, guest: false }, refreshToken, oauth.locale,oauth.mobile,account);
  }
  await writePending({
    sub: identity.sub, email, hostedDomain, refreshToken, mobile:oauth.mobile,locale: oauth.locale, expires: Date.now() + pendingAge * 1000,
  });
  return `/register?google=1${oauth.locale ? `&lang=${oauth.locale}` : ""}`;
}

export async function registerGoogleAccount(input: Record<string, unknown>, guest: User | null) {
  const pending = await readPending();
  if (!pending) throw new HttpError(400, "Google sign-in expired. Start again.");
  const locale = pending.locale ?? (input.locale === "zh" || input.locale === "en" ? input.locale : undefined);
  const { age, ...details } = registrationSchema(locale).parse(input);
  if (await accountByGoogleSub(pending.sub) || await accountRecordByEmail(pending.email)) {
    throw new HttpError(409, "This email is already registered.");
  }
  const id = guest?.guest ? guest.id : randomUUID();
  const account = { id, name: fullName(details), email: pending.email, guest: false };
  await signInLocal(account, session => createLocalAccount(account, null, !!guest?.guest, session, locale, details));
  await linkGoogleIdentity(id, pending.sub, pending.email);
  await ensureUserAccess(account);
  if (pending.refreshToken) await saveGoogleRefreshToken(account, pending.refreshToken, { sub: pending.sub, email: pending.email, ...(pending.hostedDomain ? { hostedDomain: pending.hostedDomain } : {}) }).catch(() => {});
  await clearPending();
  return { redirect: pending.mobile?await handoff(id,pending.mobile):"/academic-setup" };
}
