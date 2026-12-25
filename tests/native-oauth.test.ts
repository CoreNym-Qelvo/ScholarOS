import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

test("native Google OAuth state is encrypted, account-bound and single-provider", async t => {
  for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY",
    "DATABASE_URL", "OSSD_LOCAL_POSTGRES", "VERCEL"]) delete process.env[key];
  const dir = mkdtempSync(join(tmpdir(), "scholar-native-oauth-"));
  process.env.OSSD_DATA_DIR = dir;
  process.env.IOS_APP_URL_SCHEME = "app.example.test";

  const {sqlite} = await import("../src/server/db");
  const {ensureUserAccess} = await import("../src/server/user-access");
  const {nativeOAuthState, readNativeOAuthState, nativeOAuthUser, nativeOAuthCallback, nativeOAuthCallbackScheme} =
    await import("../src/server/native-oauth");
  const db = sqlite();
  t.after(() => { db.close(); rmSync(dir, {recursive: true, force: true}); });

  const user = {id: randomUUID(), email: "student@example.test", name: "Student", guest: false};
  db.prepare("INSERT INTO accounts(id, email, name, created_at) VALUES (?, ?, ?, ?)")
    .run(user.id, user.email, user.name, Date.now());
  await ensureUserAccess(user);

  const verifier = randomBytes(32).toString("base64url");
  const state = nativeOAuthState(user.id, verifier, "calendar");
  assert.equal(state.startsWith("native."), true);
  assert.deepEqual(readNativeOAuthState(state, "calendar"), {userId: user.id, verifier});
  assert.equal(readNativeOAuthState(state, "classroom"), null);
  const marker = Math.floor(state.length / 2);
  assert.equal(readNativeOAuthState(`${state.slice(0, marker)}${state[marker] === "A" ? "B" : "A"}${state.slice(marker + 1)}`, "calendar"), null);

  assert.equal((await nativeOAuthUser(user.id))?.email, user.email);
  assert.equal(await nativeOAuthUser(randomUUID()), null);

  db.prepare("UPDATE user_access SET status = 'disabled' WHERE user_id = ?").run(user.id);
  assert.equal(await nativeOAuthUser(user.id), null);

  assert.equal(nativeOAuthCallbackScheme(), "app.example.test");
  const callback = nativeOAuthCallback("calendar", "connected");
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get("location"), "app.example.test://oauth/callback?provider=calendar&status=connected");
});
