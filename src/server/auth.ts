import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createServerClient } from "@supabase/ssr";
import { createClient, type User as SupabaseUser } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import { fullName, registrationSchema, type RegistrationDetails } from "@/lib/registration";
import { anonKey, dataRoot, localMode, serviceKey, supabaseUrl, type User } from "./config";
import { HttpError, secureCookies } from "./http";
import {
  accountByEmail, accountRecordByEmail, changePassword, createLocalAccount, deleteLocalAccount, endLocalSession, invalidLogin,
  invalidReset, issueReset, limitAttempts, sessionUser, startLocalSession, validReset, type LocalSession,
} from "./local-auth";
import { createCloudProfile, signInProfile } from "./store";
import { ensureUserAccess } from "./user-access";

const SESSION = "ossd-session";
const RESET = "ossd-recovery";
const resetAge = 30 * 60;
async function cookieOptions() {
  return { httpOnly: true, sameSite: "lax" as const, path: "/", secure: secureCookies(await headers()) };
}
const passwordSchema = z.string().min(8).max(256);
const localeSchema = z.enum(["en", "zh"]).optional();
type Locale = z.infer<typeof localeSchema>;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const random = () => randomBytes(32).toString("hex");

async function authClient() {
  if (!supabaseUrl || !anonKey) throw new HttpError(503, "Supabase Auth is not configured.");
  const jar = await cookies();
  return createServerClient(supabaseUrl, anonKey, {
    cookieOptions: await cookieOptions(),
    cookies: {
      getAll: () => jar.getAll(),
      setAll(values) {
        // Server components can only read. Route handlers persist refreshed cookies.
        try {
          for (const { name, value, options } of values) jar.set(name, value, options);
        } catch { /* read-only cookie store */ }
      },
    },
  });
}

export function adminClient() {
  if (!supabaseUrl || !serviceKey) throw new HttpError(503, "The private storage service is not configured.");
  return createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
}

function cloudUser(user: SupabaseUser): User {
  const name = String(user.user_metadata?.name || user.email?.split("@")[0] || "").trim();
  const signupLocale = localeSchema.safeParse(user.user_metadata?.ossdSignupLocale).data;
  return {
    id: user.id, email: user.email || "", name: name.slice(0, 180) || "Student", guest: false, signupLocale,
  };
}

async function destination(user: User, locale?: Locale) {
  const profile = await signInProfile(user, locale);
  return profile.academicSetupPending ? "/academic-setup" : "/dashboard";
}

async function activeUser(user: User | null): Promise<User | null> {
  if (!user) return null;
  const access = await ensureUserAccess(user);
  if (access.status !== "active") return null;
  return { ...user, role: access.role };
}

export async function currentUser(): Promise<User | null> {
  if (localMode) {
    const raw = (await cookies()).get(SESSION)?.value;
    return raw ? activeUser(await sessionUser(digest(raw))) : null;
  }
  const { data, error } = await (await authClient()).auth.getUser();
  if (error && (error.status ?? 0) >= 500) throw new HttpError(503, "Sign-in service unavailable.");
  return activeUser(data.user ? cloudUser(data.user) : null);
}

export async function requireUser(request: Request) {
  const user = await currentUser();
  // The session is authoritative. A stale tab may still have a draft for another workspace.
  const expected = request.headers.get("x-ossd-workspace");
  if (!user || (expected && expected !== user.id)) throw new HttpError(401, "Sign in to continue.");
  return user;
}

/**
 * Server-side boundary for every /api/admin route and admin page. Access is
 * read from user_access on each call; the role in the session is never trusted.
 */
export async function requireAdmin(request: Request) {
  const user = await currentUser();
  const expected = request.headers.get("x-ossd-workspace");
  if (!user || (expected && expected !== user.id)) throw new HttpError(401, "Sign in to continue.");
  if (user.role !== "admin") throw new HttpError(403, "Administrator access is required.");
  return user;
}

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, result) => error ? reject(error) : resolve(result));
  });
}

async function encode(password: string) {
  const salt = random();
  return `${salt}:${(await derive(password, salt)).toString("hex")}`;
}

export async function signIn(commit: (session: LocalSession) => Promise<void>) {
  const jar = await cookies();
  const previous = jar.get(SESSION)?.value;
  const raw = random();
  const maxAge = 30 * 86400;
  const options = { ...await cookieOptions(), maxAge };
  await commit({ hash: digest(raw), expires: Date.now() + maxAge * 1000, previous: previous && digest(previous) });
  jar.set(SESSION, raw, options);
}

async function guest(requestedLocale?: unknown) {
  if (!localMode) throw new HttpError(404, "Local accounts are disabled.");
  const locale = localeSchema.parse(requestedLocale);
  const existing = await currentUser();
  if (existing) {
    if (existing.guest && locale) await signInProfile(existing, locale);
    return;
  }
  const user = { id: randomUUID(), name: "Student", email: "", guest: true };
  await signIn(session => createLocalAccount(user, null, false, session, locale));
}

export async function logout() {
  if (localMode) {
    const jar = await cookies();
    const raw = jar.get(SESSION)?.value;
    if (raw) await endLocalSession(digest(raw));
    jar.delete(SESSION);
    jar.delete(RESET);
  } else {
    await (await authClient()).auth.signOut({ scope: "local" });
  }
}

export async function deleteIdentity(user: User) {
  if (localMode) await deleteLocalAccount(user.id);
  else {
    const { error } = await adminClient().auth.admin.deleteUser(user.id);
    if (error) throw new HttpError(503, "Account deletion failed. Please retry.");
  }
  await logout();
}

async function resetLocal(email: string, callback: URL) {
  const token = random();
  const id = await issueReset(email, digest(token), Date.now() + resetAge * 1000);
  if (!id) return;
  callback.searchParams.set("token", token);
  const directory = join(dataRoot, "mailbox");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(join(directory, `${id}.txt`), callback.toString(), { mode: 0o600 });
}

async function setPassword(password: string) {
  if (localMode) {
    const jar = await cookies();
    const token = jar.get(RESET)?.value;
    if (!token) throw invalidReset();
    const encoded = await encode(password);
    await signIn(session => changePassword(digest(token), encoded, session));
    jar.delete(RESET);
  } else {
    const { error } = await (await authClient()).auth.updateUser({ password });
    if (error) throw new HttpError(400, error.message);
  }
}

export async function callback(url: URL) {
  const params = url.searchParams;
  let reset = params.get("reset") === "1" || params.get("type") === "recovery";
  const expired = reset ? "/login?forgot=1&expired=1" : "/login?expired=1";
  if (params.has("error") || params.has("error_code")) return expired;
  if (localMode) {
    const token = params.get("token");
    if (!reset || !token || !(await validReset(digest(token)))) return expired;
    (await cookies()).set(RESET, token, { ...await cookieOptions(), maxAge: resetAge });
  } else {
    const { auth } = await authClient();
    const code = params.get("code");
    const tokenHash = params.get("token_hash");
    if (!code && !tokenHash) return expired;
    const { data, error } = code
      ? await auth.exchangeCodeForSession(code, { flowId: params.get("sb_flow_id") ?? undefined })
      : await auth.verifyOtp({ token_hash: tokenHash!, type: reset ? "recovery" : "email" });
    if (error || !data.session) return expired;
    if ("redirectType" in data && data.redirectType === "recovery") reset = true;
    if (!reset) {
      const candidate = cloudUser(data.session.user);
      const access = await ensureUserAccess(candidate);
      if (access.status !== "active") {
        await (await authClient()).auth.signOut({ scope: "local" });
        return "/login?disabled=1";
      }
      return destination(candidate);
    }
  }
  return "/login?reset=1";
}

async function localLogin(email: string, password: string) {
  const record = await accountRecordByEmail(email);
  if (record && !record.password_hash) throw new HttpError(401, "This account uses Google sign-in.");
  const row = await accountByEmail(email);
  const [salt, hash] = String(row?.password_hash || `${random()}:${"0".repeat(128)}`).split(":");
  const actual = await derive(password, salt);
  if (!row || !/^[a-f0-9]{128}$/.test(hash) || !timingSafeEqual(actual, Buffer.from(hash, "hex"))) throw invalidLogin();
  const candidate: User = { id: row.id, name: row.name, email, guest: false };
  const access = await ensureUserAccess(candidate);
  if (access.status !== "active") throw new HttpError(403, "This account has been disabled. Contact an administrator.");
  await signIn(session => startLocalSession(row, digest(`login:${email}`), session));
  return candidate;
}

async function localRegister(email: string, password: string, details: RegistrationDetails, locale?: Locale) {
  const user = await currentUser();
  const id = user?.guest ? user.id : randomUUID();
  const hash = await encode(password);
  const account = { id, name: fullName(details), email, guest: false };
  await signIn(session => createLocalAccount(account, hash, !!user?.guest, session, locale, details));
  await ensureUserAccess(account);
}

export async function authenticate(action: string, input: Record<string, unknown>, url: URL) {
  const success = { redirect: "/dashboard" };
  if (action === "guest") {
    await guest(input.locale);
    return success;
  }
  if (action === "logout") {
    await logout();
    return { redirect: "/login" };
  }
  if (action === "password") {
    await setPassword(passwordSchema.parse(input.password));
    return success;
  }
  if (!["login", "register", "reset"].includes(action)) throw new HttpError(404, "Unknown action.");
  const email = z.string().trim().toLowerCase().email().max(254).parse(input.email);
  if (localMode) await limitAttempts(digest(`${action}:${email}`));
  const callback = new URL("/api/auth/callback", process.env.APP_URL || url.origin);
  if (action === "reset") {
    callback.searchParams.set("reset", "1");
    if (localMode) {
      await resetLocal(email, callback);
      return { message: "For registered local accounts, open the link in .cache/ossd/mailbox on this computer." };
    }
    const { error } = await (await authClient()).auth.resetPasswordForEmail(email, { redirectTo: callback.toString() });
    if (error) throw new HttpError(400, error.message);
    return { message: "If this account exists, check your email for a reset link." };
  }
  const password = passwordSchema.parse(input.password);
  const locale = localeSchema.parse(input.locale);
  if (action === "login") {
    if (localMode) return { redirect: await destination(await localLogin(email, password), locale) };
    const { data, error } = await (await authClient()).auth.signInWithPassword({ email, password });
    if (error || !data.session) throw invalidLogin();
    const candidate = cloudUser(data.session.user);
    const access = await ensureUserAccess(candidate);
    if (access.status !== "active") {
      await (await authClient()).auth.signOut({ scope: "local" });
      throw new HttpError(403, "This account has been disabled. Contact an administrator.");
    }
    return { redirect: await destination(candidate, locale) };
  }
  const { age, ...details } = registrationSchema(locale).parse(input);
  if (localMode) {
    await localRegister(email, password, details, locale);
    return { redirect: "/academic-setup" };
  }
  const signupLocale = locale ?? "en";
  const name = fullName(details);
  const { data, error } = await (await authClient()).auth.signUp({
    email, password, options: {
      emailRedirectTo: callback.toString(), data: { name, ossdSignupLocale: signupLocale },
    },
  });
  if (error) throw new HttpError(400, error.message);
  // Save private fields before email confirmation without putting them in session metadata.
  // A masked duplicate signup can return a placeholder user with no identities.
  const created = data.session?.user ?? data.user;
  if (created && (data.session || created.identities?.length)) {
    await createCloudProfile({ ...cloudUser(created), name, signupLocale }, details);
  }
  if (!data.session) return { message: "Check your email to confirm your account, then sign in." };
  const registered = { ...cloudUser(data.session.user), signupLocale };
  await ensureUserAccess(registered);
  return { redirect: await destination(registered) };
}
