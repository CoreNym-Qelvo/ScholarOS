import { z } from "zod";
import { decryptSecret, encryptSecret } from "./ai-secrets";
import { localMode, type User } from "./config";
import { accountRecordById } from "./local-auth";
import { ensureUserAccess } from "./user-access";

export type NativeOAuthProvider = "calendar" | "classroom";

type NativeOAuthState = {
  userId: string;
  verifier: string;
};

const prefix = "native.";
const stateSchema = z.object({
  userId: z.string().uuid(),
  verifier: z.string().min(20).max(256),
  expires: z.number(),
  provider: z.enum(["calendar", "classroom"]),
});

const context = (provider: NativeOAuthProvider) => `native-oauth:${provider}`;

/**
 * The native apps finish server-side OAuth in a browser sheet, then need the
 * browser to return to the app. The server owns the callback but has no session
 * cookie in that sheet, so the consent state carries the encrypted account id
 * and PKCE verifier. AEAD prevents tampering; the short expiry and Google's
 * single-use authorization code bound the replay window.
 */
export function nativeOAuthState(userId: string, verifier: string, provider: NativeOAuthProvider) {
  return prefix + encryptSecret(JSON.stringify({
    userId, verifier, provider, expires: Date.now() + 600_000,
  }), context(provider));
}

export function readNativeOAuthState(state: string | null | undefined, provider: NativeOAuthProvider): NativeOAuthState | null {
  if (!state?.startsWith(prefix)) return null;
  try {
    const payload = stateSchema.parse(JSON.parse(decryptSecret(state.slice(prefix.length), context(provider))));
    if (payload.provider !== provider || payload.expires < Date.now()) return null;
    return { userId: payload.userId, verifier: payload.verifier };
  } catch {
    return null;
  }
}

export function nativeOAuthCallbackScheme() {
  const configured = process.env.IOS_APP_URL_SCHEME?.trim() || "";
  return /^[A-Za-z][A-Za-z0-9+.-]*$/.test(configured) ? configured : "me.thisiswang.scholaros";
}

export function nativeOAuthCallback(provider: NativeOAuthProvider, status: "connected" | "failed") {
  const target = new URL(`${nativeOAuthCallbackScheme()}://oauth/callback`);
  target.searchParams.set("provider", provider);
  target.searchParams.set("status", status);
  return new Response(null, {
    status: 303,
    headers: {
      location: target.href,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
}

/**
 * The callback runs without a browser session, so it resolves the account from
 * the authenticated state. Only local-auth deployments support the native
 * OAuth handoff, matching native Google sign-in.
 */
export async function nativeOAuthUser(userId: string): Promise<User | null> {
  if (!localMode) return null;
  const account = await accountRecordById(userId);
  if (!account || !account.email) return null;
  const user: User = {
    id: account.id,
    email: account.email,
    name: account.name || "Student",
    guest: false,
  };
  const access = await ensureUserAccess(user);
  if (access.status !== "active") return null;
  return { ...user, role: access.role };
}
