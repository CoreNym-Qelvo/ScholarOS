import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile, copyFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import postgres from "postgres";
import { PG0_VERSION } from "../scripts/lib/constants";
import { pickFreePort } from "../scripts/lib/process";

/**
 * End-to-end integration check for the zero-config PostgreSQL setup.
 *
 * It is opt-in because it starts a real PostgreSQL server and may download the
 * ~55 MB pg0 runtime. Set OSSD_SETUP_INTEGRATION=1 (and optionally
 * OSSD_TEST_PG0_BINARY=/path/to/pg0 to avoid a download), then run:
 *   npx tsx --test tests/dev-setup.integration.test.ts
 *
 * The fixture project is a copy of scripts/, drizzle/ and docker-compose.yml
 * under .cache, so the developer's real .env.local and database are never used
 * or modified.
 */
const enabled = process.env.OSSD_SETUP_INTEGRATION === "1";
const supported = process.platform === "win32"
  ? process.arch === "x64"
  : (process.platform === "darwin" && (process.arch === "x64" || process.arch === "arm64")) ||
    (process.platform === "linux" && (process.arch === "x64" || process.arch === "arm64"));

const repoRoot = path.resolve(import.meta.dirname, "..");

function sanitizedEnv(extra: Record<string, string> = {}) {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (/^(OSSD_|DATABASE_URL$|NEXT_PUBLIC_SUPABASE_|SUPABASE_|VERCEL$|PORT$|NODE_ENV$)/.test(key)) continue;
    env[key] = value;
  }
  return { ...env, ...extra };
}

function run(command: string, args: string[], options: { cwd: string; env: Record<string, string>; timeoutMs?: number }) {
  return new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>(resolve => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env as NodeJS.ProcessEnv, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] as const });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
      setTimeout(() => finish(null), 2_000).unref();
    }, options.timeoutMs ?? 300_000);
    timer.unref();
    child.stdout.on("data", (chunk: Buffer | string) => { stdout = (stdout + String(chunk)).slice(-80_000); });
    child.stderr.on("data", (chunk: Buffer | string) => { stderr = (stderr + String(chunk)).slice(-80_000); });
    child.on("error", () => finish(null));
    child.on("close", code => finish(code));
  });
}

async function stopPg0(binary: string, home: string, env: Record<string, string>, cwd: string) {
  if (!existsSync(binary)) return;
  await run(binary, ["stop", "--name", "ossd-hub"], { cwd, env: { ...env, PG0_HOME: path.join(home, "pg0", "home") }, timeoutMs: 60_000 });
  await new Promise(resolve => setTimeout(resolve, 700));
}

test("zero-config flow provisions pg0, preserves data, starts a stopped database and applies a pending migration", {
  skip: !enabled ? "Set OSSD_SETUP_INTEGRATION=1 to run the real PostgreSQL integration test." : !supported ? "No pg0 runtime for this OS/architecture." : false,
  timeout: 900_000,
}, async t => {
  const cacheRoot = path.join(repoRoot, ".cache");
  await mkdir(cacheRoot, { recursive: true });
  const root = await mkdtemp(path.join(cacheRoot, "dev-setup-int-"));
  const project = path.join(root, "project");
  const home = path.join(root, "home");
  const port = await pickFreePort({ preferred: 55460, env: {} as NodeJS.ProcessEnv });
  const env = sanitizedEnv({
    OSSD_HOME: home,
    OSSD_PG_ENGINE: "pg0",
    OSSD_PG_PORT: String(port),
    // Keep setup output deterministic and avoid starting a GUI/Next.js process.
    OSSD_DEV_SETUP_ONLY: "1",
  });
  const tsx = path.join(repoRoot, "node_modules", "tsx", "dist", "cli.mjs");
  const binary = path.join(home, "pg0", "bin", `v${PG0_VERSION}`, process.platform === "win32" ? "pg0.exe" : "pg0");

  await mkdir(project, { recursive: true });
  await cp(path.join(repoRoot, "scripts"), path.join(project, "scripts"), { recursive: true });
  await cp(path.join(repoRoot, "drizzle"), path.join(project, "drizzle"), { recursive: true });
  await cp(path.join(repoRoot, "docker-compose.yml"), path.join(project, "docker-compose.yml"));
  await cp(path.join(repoRoot, ".gitignore"), path.join(project, ".gitignore"));
  const prebuilt = process.env.OSSD_TEST_PG0_BINARY;
  if (prebuilt && existsSync(prebuilt)) {
    await mkdir(path.dirname(binary), { recursive: true });
    await copyFile(prebuilt, binary);
  }

  t.after(async () => {
    await stopPg0(binary, home, env, project);
    await rm(root, { recursive: true, force: true });
  });

  const runSetup = () => run(process.execPath, [tsx, path.join(project, "scripts", "dev-setup.ts"), "--setup-only"], {
    cwd: project,
    env,
    timeoutMs: 420_000,
  });

  // 1. Fresh environment: download/prepare pg0, initialize, configure, migrate, verify.
  const first = await runSetup();
  assert.equal(first.code, 0, `first setup failed\nSTDOUT:\n${first.stdout}\nSTDERR:\n${first.stderr}`);
  assert.match(first.stdout, /\[4\/8\] Installing local database\.\.\.[^\n]*✓ Completed/);
  assert.match(first.stdout, /\[7\/8\] Running database migrations\.\.\.[^\n]*✓ Completed/);
  const envText = await readFile(path.join(project, ".env.local"), "utf8");
  assert.match(envText, /OSSD_LOCAL_POSTGRES=1/);
  assert.match(envText, /OSSD_PG_ENGINE=pg0/);
  assert.match(envText, new RegExp(`DATABASE_URL=postgresql://ossd_server:[a-f0-9]{64}@127\\.0\\.0\\.1:${port}/ossd_hub`));
  assert.equal(envText.split(">>> OSSD Hub local development").length - 1, 1);
  if (process.platform !== "win32") {
    assert.equal((await stat(path.join(project, ".env.local"))).mode & 0o777, 0o600, "generated .env.local must be private");
  }

  const state = JSON.parse(await readFile(path.join(home, "pg0", "state.json"), "utf8")) as {
    adminUser: string; adminPassword: string; port: number;
  };
  const admin = postgres(`postgresql://${encodeURIComponent(state.adminUser)}:${encodeURIComponent(state.adminPassword)}@127.0.0.1:${port}/ossd_hub`, {
    max: 1, prepare: false, onnotice: () => {},
  });
  try {
    await admin`insert into storage.buckets(id, name, public, file_size_limit) values ('integration-preservation-marker', 'keep me', false, 1024)
      on conflict (id) do update set name = excluded.name`;
  } finally {
    await admin.end();
  }

  // 2. Repeated run: no reinstall, no duplicate env blocks, data untouched.
  const second = await runSetup();
  assert.equal(second.code, 0, `second setup failed\nSTDOUT:\n${second.stdout}\nSTDERR:\n${second.stderr}`);
  assert.match(second.stdout, /\[4\/8\] Installing local database\.\.\.[^\n]*✓ Skipped \(existing database is running; data preserved\)/);
  assert.match(second.stdout, /\[7\/8\] Running database migrations\.\.\.[^\n]*✓ Completed \(up to date/);
  const envTextAgain = await readFile(path.join(project, ".env.local"), "utf8");
  assert.equal(envTextAgain, envText, ".env.local must be unchanged by an idempotent rerun");
  const checkMarker = postgres(`postgresql://${encodeURIComponent(state.adminUser)}:${encodeURIComponent(state.adminPassword)}@127.0.0.1:${port}/ossd_hub`, {
    max: 1, prepare: false, onnotice: () => {},
  });
  try {
    const marker = await checkMarker`select name from storage.buckets where id = 'integration-preservation-marker'`;
    assert.equal(marker[0]?.name, "keep me");
  } finally {
    await checkMarker.end();
  }

  // 3. Stop the PostgreSQL instance, then verify `npm run dev` starts it again.
  await stopPg0(binary, home, env, project);
  const third = await runSetup();
  assert.equal(third.code, 0, `start-after-stop failed\nSTDOUT:\n${third.stdout}\nSTDERR:\n${third.stderr}`);
  assert.match(third.stdout, /\[3\/8\] Checking PostgreSQL\.\.\.[^\n]*Found \(stopped\)/);
  assert.match(third.stdout, /\[4\/8\] Starting local database\.\.\.[^\n]*✓ Started existing/);

  // 4. Simulate a pending Drizzle migration (0004), rerun, and check data + migration history.
  const pending = postgres(`postgresql://${encodeURIComponent(state.adminUser)}:${encodeURIComponent(state.adminPassword)}@127.0.0.1:${port}/ossd_hub`, {
    max: 1, prepare: false, onnotice: () => {},
  });
  try {
    await pending.unsafe(`
      drop table if exists document_embeddings, user_access, system_settings, admin_audit_logs,
        ai_usage_logs, ai_task_routes, ai_model_configs, ai_providers cascade;
      drop policy if exists admin_read_profiles on profiles;
      drop policy if exists admin_read_courses on courses;
      drop policy if exists admin_read_assignments on assignments;
      drop policy if exists admin_read_activities on study_activities;
      drop function if exists ossd_ai_runtime_state() cascade;
      drop function if exists ossd_touch_activity() cascade;
      drop function if exists ossd_bootstrap_admin() cascade;
      drop function if exists ossd_is_admin() cascade;
      delete from ossd_schema_migrations where tag = '0004_admin_ai';
    `);
  } finally {
    await pending.end();
  }
  const fourth = await runSetup();
  assert.equal(fourth.code, 0, `pending-migration setup failed\nSTDOUT:\n${fourth.stdout}\nSTDERR:\n${fourth.stderr}`);
  assert.match(fourth.stdout, /\[7\/8\] Running database migrations\.\.\.[^\n]*✓ Completed \(1 migration\(s\) applied/);
  const afterMigration = postgres(`postgresql://${encodeURIComponent(state.adminUser)}:${encodeURIComponent(state.adminPassword)}@127.0.0.1:${port}/ossd_hub`, {
    max: 1, prepare: false, onnotice: () => {},
  });
  try {
    const marker = await afterMigration`select name from storage.buckets where id = 'integration-preservation-marker'`;
    const tracked = await afterMigration`select tag from ossd_schema_migrations order by tag`;
    assert.equal(marker[0]?.name, "keep me");
    assert.deepEqual(tracked.map(row => row.tag), [
      "0000_ossd", "0001_course_templates", "0002_ai_learning", "0003_gradepilot", "0004_admin_ai",
    ]);
  } finally {
    await afterMigration.end();
  }
});
