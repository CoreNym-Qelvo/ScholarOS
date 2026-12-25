import { randomUUID } from "node:crypto";
import { z } from "zod";
import { localMode, type User } from "./config";
import { HttpError } from "./http";
import { fullName, registrationSchema } from "@/lib/registration";
import {
  accountByGoogleSub, accountRecordByEmail, createLocalAccount, linkGoogleIdentity, startLocalSessionById,
} from "./local-auth";
import { ensureUserAccess } from "./user-access";
import { signIn } from "./auth";
import { signInProfile } from "./store";

/**
 * The iOS app authenticates with Google's OAuth client natively and sends the
 * resulting ID token here. The token is verified by Google, checked for the
 * exact iOS client audience, and then exchanged for a normal local session.
 * No client secret or Google access token is ever accepted from the app.
 */
export function googleNativeClientId() {
  return process.env.GOOGLE_IOS_CLIENT_ID?.trim() || "";
}

export function googleNativeAvailable() {
  return localMode && !!googleNativeClientId();
}

type NativeGoogleIdentity = {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  givenName?: string;
  familyName?: string;
  picture?: string;
  hostedDomain?: string;
};

async function verifyIdToken(idToken: string): Promise<NativeGoogleIdentity> {
  const clientId = googleNativeClientId();
  if (!localMode || !clientId) throw new HttpError(503, "Google sign-in is not configured.");
  const endpoint = new URL("https://oauth2.googleapis.com/tokeninfo");
  endpoint.searchParams.set("id_token", idToken);
  let response: Response;
  try {
    response = await fetch(endpoint, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new HttpError(503, "Google sign-in is temporarily unavailable.");
  }
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new HttpError(401, "Google sign-in could not be verified. Try again.");
  const aud = typeof payload.aud === "string" ? payload.aud : "";
  const sub = typeof payload.sub === "string" ? payload.sub : "";
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const issuer = typeof payload.iss === "string" ? payload.iss : "";
  const exp = Number(payload.exp || 0);
  const emailVerified = payload.email_verified === true || payload.email_verified === "true";
  const hostedDomain = typeof payload.hd === "string" && payload.hd.trim() ? payload.hd.trim().toLowerCase() : undefined;
  if (aud !== clientId) throw new HttpError(401, "Google sign-in was issued for a different application.");
  if (!sub) throw new HttpError(401, "Google sign-in did not include an account identity.");
  if (!email || !emailVerified) throw new HttpError(401, "Use a verified Google email address.");
  if (!["accounts.google.com", "https://accounts.google.com"].includes(issuer)) {
    throw new HttpError(401, "Google sign-in issuer could not be verified.");
  }
  if (!Number.isFinite(exp) || exp * 1000 <= Date.now()) throw new HttpError(401, "Google sign-in expired. Try again.");
  return {
    sub, email, emailVerified,
    name: typeof payload.name === "string" ? payload.name : undefined,
    givenName: typeof payload.given_name === "string" ? payload.given_name : undefined,
    familyName: typeof payload.family_name === "string" ? payload.family_name : undefined,
    picture: typeof payload.picture === "string" ? payload.picture : undefined,
    hostedDomain,
  };
}

async function signInExisting(user: User, locale?: "en" | "zh") {
  const access = await ensureUserAccess(user);
  if (access.status !== "active") throw new HttpError(403, "This account has been disabled. Contact an administrator.");
  await signIn(session => startLocalSessionById(user.id, session));
  return signInProfile(user, locale);
}

export async function googleNativeLogin(input: Record<string, unknown>) {
  if (!googleNativeAvailable()) throw new HttpError(503, "Google sign-in is not configured.");
  const idToken = z.string().min(20).max(10_000).parse(input.idToken);
  const locale = input.locale === "zh" ? "zh" : input.locale === "en" ? "en" : undefined;
  const identity = await verifyIdToken(idToken);

  const linked = await accountByGoogleSub(identity.sub);
  if (linked) {
    const profile = await signInExisting({ id: linked.id, email: linked.email, name: linked.name, guest: false }, locale);
    return {
      redirect: profile.academicSetupPending ? "/academic-setup" : "/dashboard",
      userId: linked.id,
      email: linked.email,
    };
  }

  const existing = await accountRecordByEmail(identity.email);
  if (existing) {
    await linkGoogleIdentity(existing.id, identity.sub, identity.email);
    const profile = await signInExisting({ id: existing.id, email: existing.email, name: existing.name, guest: false }, locale);
    return {
      redirect: profile.academicSetupPending ? "/academic-setup" : "/dashboard",
      userId: existing.id,
      email: existing.email,
    };
  }

  // The web registration flow deliberately ignores the Google name as account
  // data. Ask the new student to confirm their own name before creating a profile.
  const hasProfileFields = typeof input.firstName === "string" && typeof input.lastName === "string" &&
    typeof input.birthDate === "string" && typeof input.enrollmentDate === "string" && input.age !== undefined;
  if (!hasProfileFields) {
    return {
      needsProfile: true,
      email: identity.email,
      name: identity.name || [identity.givenName, identity.familyName].filter(Boolean).join(" "),
      givenName: identity.givenName || "",
      familyName: identity.familyName || "",
      picture: identity.picture || "",
    };
  }

  const { age: _age, ...details } = registrationSchema(locale).parse(input);
  if (await accountByGoogleSub(identity.sub) || await accountRecordByEmail(identity.email)) {
    throw new HttpError(409, "This email is already registered.");
  }
  const id = randomUUID();
  const account: User = { id, name: fullName(details), email: identity.email, guest: false };
  await signIn(session => createLocalAccount(account, null, false, session, locale, details));
  await linkGoogleIdentity(id, identity.sub, identity.email);
  await ensureUserAccess(account);
  return { redirect: "/academic-setup", userId: id, email: identity.email };
}

export { verifyIdToken };
