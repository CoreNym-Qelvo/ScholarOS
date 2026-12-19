import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";

const url = URL.parse(process.env.DATABASE_URL || "");
const enabled = process.env.OSSD_LOCAL_POSTGRES === "1" && url &&
  ["postgres:", "postgresql:"].includes(url.protocol) && url.hostname === "127.0.0.1" &&
  url.pathname === "/ossd_hub_test" && !url.search && !url.hash && url.href === process.env.DATABASE_URL;

test("admin roles and provider configuration are protected by PostgreSQL RLS", { skip: !enabled }, async t => {
  const adminEmail = `admin-${randomUUID()}@example.test`;
  const adminId = randomUUID();
  const normalId = randomUUID();
  const token = randomBytes(16).toString("hex");
  const previous = new Map([
    ["OSSD_ADMIN_EMAILS", process.env.OSSD_ADMIN_EMAILS],
    ["AI_CONFIG_ENCRYPTION_KEY", process.env.AI_CONFIG_ENCRYPTION_KEY],
    ["AI_MODEL", process.env.AI_MODEL],
    ["AI_API_KEY", process.env.AI_API_KEY],
    ["AI_EMBEDDING_MODEL", process.env.AI_EMBEDDING_MODEL],
  ]);
  const restore = () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  try {
    process.env.OSSD_ADMIN_EMAILS = adminEmail;
    process.env.AI_CONFIG_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    process.env.AI_MODEL = "";
    process.env.AI_API_KEY = "";
    process.env.AI_EMBEDDING_MODEL = "";
    const { pg, withOwner } = await import("../src/server/db");
    const { ensureUserAccess } = await import("../src/server/user-access");
    const { saveAdminProvider, deleteAdminProvider, getAdminProvider } = await import("../src/server/ai-config-store");
    const { updateAdminUser, listAdminUsers } = await import("../src/server/admin-users");

    const admin = { id: adminId, email: adminEmail, name: "PG Admin", guest: false };
    const normal = { id: normalId, email: `normal-${randomUUID()}@example.test`, name: "PG Normal", guest: false };
    for (const user of [admin, normal]) {
      await pg().execute(sql`insert into auth.users(id,email,name,password_hash,created_at)
        values (${user.id}, ${user.email}, ${user.name}, 'hash', ${Date.now()})`);
    }
    const adminAccess = await ensureUserAccess(admin);
    await ensureUserAccess(normal);
    if (adminAccess.role !== "admin") {
      t.skip("test database already has an active administrator");
      return;
    }

    await assert.rejects(listAdminUsers(normal, {}), /Administrator access is required/);
    await assert.rejects(updateAdminUser(admin, adminId, { status: "disabled" }), /active administrator/);

    await pg().execute(sql`insert into auth.tokens(hash,user_id,purpose,expires) values (${token}, ${normalId}, 'session', ${Date.now() + 60000})`);
    await updateAdminUser(admin, normalId, { status: "disabled" });
    const tokens = await pg().execute(sql`select count(*)::int as count from auth.tokens where user_id = ${normalId}`);
    assert.equal(Number(tokens[0]?.count), 0);
    await updateAdminUser(admin, normalId, { status: "active" });
    await updateAdminUser(admin, normalId, { role: "admin" });
    await assert.rejects(updateAdminUser(admin, adminId, { role: "user" }), /own administrator role/);
    await updateAdminUser(admin, normalId, { role: "user" });

    const provider = await saveAdminProvider(admin, "main_ai", {
      providerName: "RLS Main", displayName: "RLS Main", baseUrl: "https://api.example.invalid/v1",
      apiFormat: "openai_compatible", modelName: "rls-model",
      endpointConfig: { chat: "/chat/completions", vision: "/chat/completions" },
      additionalConfig: { authMethod: "bearer" }, timeoutMs: 5000, enabled: false, apiKey: "sk-rls-secret",
    });
    assert.ok(provider.id);
    assert.equal((await getAdminProvider(admin, "main_ai")).source, "admin");

    const normalOwnAccess = await withOwner(normal, tx =>
      tx.execute(sql`select user_id from user_access`));
    assert.deepEqual(normalOwnAccess.map(row => String(row.user_id)), [normalId]);
    const normalProviders = await withOwner(normal, tx => tx.execute(sql`select id from ai_providers`));
    assert.equal(normalProviders.length, 0);
    const normalSettings = await withOwner(normal, tx => tx.execute(sql`select key from system_settings`));
    assert.equal(normalSettings.length, 0);
    const normalAudit = await withOwner(normal, tx => tx.execute(sql`select id from admin_audit_logs`));
    assert.equal(normalAudit.length, 0);

    const adminProviders = await withOwner(admin, tx => tx.execute(sql`select id from ai_providers`));
    assert.ok(adminProviders.some(row => String(row.id) === provider.id));
    const adminUsers = await withOwner(admin, tx => tx.execute(sql`select user_id from user_access`));
    assert.ok(adminUsers.some(row => String(row.user_id) === adminId));
    const adminAudit = await withOwner(admin, tx => tx.execute(sql`select id from admin_audit_logs`));
    assert.ok(adminAudit.length > 0);
    const runtime = await withOwner(normal, tx => tx.execute(sql`select ossd_ai_runtime_state() as state`));
    const state = runtime[0]?.state as { providers?: { id: string }[] } | string;
    const parsed = (typeof state === "string" ? JSON.parse(state) : state) as { providers?: { id: string }[] };
    assert.ok(parsed.providers?.some(item => item.id === provider.id));

    await assert.rejects(updateAdminUser(normal, normalId, { role: "admin" }), /Administrator access is required/);
    await deleteAdminProvider(admin, "main_ai");
    const remaining = await withOwner(admin, tx => tx.execute(sql`select count(*)::int as count from ai_providers`));
    assert.equal(Number(remaining[0]?.count), 0);
  } finally {
    try {
      const { pg } = await import("../src/server/db");
      await pg().execute(sql`delete from auth.users where id in (${adminId}, ${normalId})`);
    } catch { /* best-effort isolation cleanup */ }
    restore();
  }
});
