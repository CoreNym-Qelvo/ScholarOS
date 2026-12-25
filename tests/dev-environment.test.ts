import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  classifyValues,
  isAppLocalHost,
  isLoopbackHost,
  parsePostgresUrl,
  validateLocalAppUrl,
} from "../scripts/detect-database";
import { compareVersions, parseOsRelease, pg0AssetKey } from "../scripts/detect-platform";
import { PG0_ASSETS, PG0_VERSION } from "../scripts/lib/constants";
import { persistLocalEnvironment } from "../scripts/lib/local-env";
import { downloadVerified } from "../scripts/lib/download";
import { SetupError } from "../scripts/lib/errors";
import {
  applyEnvToProcess,
  ensureLocalEnvIgnored,
  loadProjectEnv,
  managedBlockValues,
  parseEnvText,
  upsertEnvBlock,
} from "../scripts/lib/env-file";
import { quoteIdent, quoteLiteral, redactDatabaseUrl } from "../scripts/lib/sql";
import { readMigrationFiles } from "../scripts/migrate-database";
import { waitForDatabase } from "../scripts/wait-for-database";

const LOCAL_URL = "postgresql://ossd_server:secret@127.0.0.1:5432/ossd_hub";

async function withTempDir<T>(fn: (directory: string) => Promise<T>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ossd-setup-test-"));
  try {
    return await fn(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("dotenv parser handles comments, quotes, exports, multiline values and last value wins", () => {
  const entries = parseEnvText([
    "# comment",
    "PLAIN=value",
    "SPACED = hello world ",
    "export EXPORTED=yes",
    "QUOTED=\"line1\\nline2\"",
    "SINGLE='literal # hash and \\n'",
    "INLINE=foo # trailing comment",
    "HASH=foo#bar",
    "MULTI=\"first",
    "second\"",
    "EMPTY=",
    "PLAIN=last",
  ].join("\n"));
  const map = new Map(entries.map(entry => [entry.key, entry.value]));
  assert.equal(map.get("PLAIN"), "last");
  assert.equal(map.get("SPACED"), "hello world");
  assert.equal(map.get("EXPORTED"), "yes");
  assert.equal(map.get("QUOTED"), "line1\nline2");
  assert.equal(map.get("SINGLE"), "literal # hash and \\n");
  assert.equal(map.get("INLINE"), "foo");
  assert.equal(map.get("HASH"), "foo#bar");
  assert.equal(map.get("MULTI"), "first\nsecond");
  assert.equal(map.get("EMPTY"), "");
});

test("project env loading follows Next.js development precedence and ignores production files", async () => {
  await withTempDir(async directory => {
    await writeFile(path.join(directory, ".env"), "SHARED=from-env\nONLY_ENV=1\nPROD=no\n");
    await writeFile(path.join(directory, ".env.development"), "SHARED=from-development\nDEV=1\n");
    await writeFile(path.join(directory, ".env.local"), "SHARED=from-local\nLOCAL_ONLY=1\n");
    await writeFile(path.join(directory, ".env.development.local"), "SHARED=from-development-local\nDEV_LOCAL=1\n");
    await writeFile(path.join(directory, ".env.production"), "SHOULD_NOT_LOAD=1\n");
    const loaded = loadProjectEnv({ root: directory, env: { NODE_ENV: "test", ONLY_ENV: "from-shell" } });
    assert.equal(loaded.values.SHARED, "from-development-local");
    assert.equal(loaded.values.DEV, "1");
    assert.equal(loaded.values.LOCAL_ONLY, "1");
    assert.equal(loaded.values.DEV_LOCAL, "1");
    assert.equal(loaded.values.ONLY_ENV, "from-shell");
    assert.equal(loaded.values.SHOULD_NOT_LOAD, undefined);
    assert.equal(loaded.sources.SHARED, ".env.development.local");
    assert.equal(loaded.sources.ONLY_ENV, "process.env");
    assert.deepEqual(loaded.files.map(file => path.basename(file)), [".env", ".env.development", ".env.local", ".env.development.local"]);

    const target: NodeJS.ProcessEnv = { NODE_ENV: "test", ONLY_ENV: "keep" };
    applyEnvToProcess(loaded, target);
    assert.equal(target.ONLY_ENV, "keep");
    assert.equal(target.SHARED, "from-development-local");
    assert.equal(target.SHOULD_NOT_LOAD, undefined);
  });
});

test("managed .env.local block preserves user lines, fills empty placeholders, and is idempotent", () => {
  const original = "# user values\nAI_API_KEY=keep-me\n\nDATABASE_URL=\nAPP_URL=http://localhost:3000\n";
  const first = upsertEnvBlock(original, {
    OSSD_LOCAL_POSTGRES: "1",
    OSSD_PG_AUTOSTART: "1",
    OSSD_PG_ENGINE: "pg0",
    DATABASE_URL: "postgresql://ossd_server:one@127.0.0.1:5432/ossd_hub",
  });
  assert.equal(first.changed, true);
  assert.ok(first.text.startsWith(original));
  assert.equal(first.text.split("DATABASE_URL=").length - 1, 2, "the empty placeholder and the managed value both remain");
  assert.deepEqual(managedBlockValues(first.text), {
    OSSD_LOCAL_POSTGRES: "1",
    OSSD_PG_AUTOSTART: "1",
    OSSD_PG_ENGINE: "pg0",
    DATABASE_URL: "postgresql://ossd_server:one@127.0.0.1:5432/ossd_hub",
  });

  const second = upsertEnvBlock(first.text, {
    OSSD_LOCAL_POSTGRES: "1",
    OSSD_PG_AUTOSTART: "1",
    OSSD_PG_ENGINE: "pg0",
    DATABASE_URL: "postgresql://ossd_server:two@127.0.0.1:5432/ossd_hub",
  });
  assert.equal(second.changed, true);
  assert.equal(second.text.split(">>> OSSD Hub local development").length - 1, 1, "only one managed block exists");
  assert.equal(managedBlockValues(second.text).DATABASE_URL, "postgresql://ossd_server:two@127.0.0.1:5432/ossd_hub");
  assert.ok(second.text.includes("AI_API_KEY=keep-me"));
  assert.ok(second.text.includes("APP_URL=http://localhost:3000"));

  const third = upsertEnvBlock(second.text, {
    OSSD_LOCAL_POSTGRES: "1",
    OSSD_PG_AUTOSTART: "1",
    OSSD_PG_ENGINE: "pg0",
    DATABASE_URL: "postgresql://ossd_server:two@127.0.0.1:5432/ossd_hub",
  });
  assert.equal(third.changed, false);
  assert.equal(third.text, second.text);
});

test("non-empty unmanaged env values are never overwritten", () => {
  assert.throws(() => upsertEnvBlock("DATABASE_URL=postgresql://production.example/db\n", {
    DATABASE_URL: "postgresql://ossd_server:x@127.0.0.1:5432/ossd_hub",
  }), SetupError);
  const skipped = upsertEnvBlock("FOO=user\nBAR=\n", { FOO: "managed", BAR: "managed", BAZ: "new" }, { skipConflicts: true });
  assert.deepEqual(skipped.skippedKeys, ["FOO"]);
  assert.deepEqual(skipped.writtenKeys, ["BAR", "BAZ"]);
  assert.ok(skipped.text.includes("FOO=user"));
  assert.equal(managedBlockValues(skipped.text).FOO, undefined);
  assert.equal(managedBlockValues(skipped.text).BAR, "managed");
  assert.equal(managedBlockValues(skipped.text).BAZ, "new");
});

test("malformed or CRLF files are handled without corrupting unrelated content", () => {
  assert.throws(() => upsertEnvBlock(">>> OSSD Hub local development (managed automatically; do not commit) >>>\nA=1\n", { A: "2" }), SetupError);
  const crlf = "USER=one\r\nOTHER=two\r\n";
  const result = upsertEnvBlock(crlf, { OSSD_LOCAL_POSTGRES: "1" });
  assert.equal(result.changed, true);
  assert.ok(result.text.startsWith("USER=one\r\nOTHER=two\r\n"));
  assert.ok(result.text.includes("\r\n"));
  assert.ok(!/[^\r]\n/.test(result.text), "all line endings stay CRLF");
  assert.equal(managedBlockValues(result.text).OSSD_LOCAL_POSTGRES, "1");
});

test("gitignore protection is added idempotently for local env files", async () => {
  await withTempDir(async directory => {
    await writeFile(path.join(directory, ".gitignore"), "# user ignores\nnode_modules\n");
    const first = await ensureLocalEnvIgnored(directory);
    assert.equal(first.tracked, false);
    assert.equal(first.ignored, true);
    const content = await readFile(path.join(directory, ".gitignore"), "utf8");
    assert.ok(content.includes(".env.local"));
    assert.ok(content.includes(".env*.local"));
    assert.ok(content.startsWith("# user ignores\nnode_modules\n"));
    const second = await ensureLocalEnvIgnored(directory);
    assert.equal(second.changed, false);
    assert.equal(await readFile(path.join(directory, ".gitignore"), "utf8"), content);
  });
});

test("configuration classification chooses the right mode and never mixes local and hosted databases", () => {
  assert.equal(classifyValues({}).mode, "local");
  assert.equal(classifyValues({}).mode === "local" && (classifyValues({}) as { source: string }).source, "auto");
  assert.equal(classifyValues({ OSSD_LOCAL_POSTGRES: "1" }).mode, "local");
  assert.equal(classifyValues({ OSSD_LOCAL_POSTGRES: "0" }).mode, "sqlite");
  assert.equal(classifyValues({ OSSD_DEV_DATABASE: "sqlite" }).mode, "sqlite");
  assert.equal(classifyValues({ OSSD_LOCAL_POSTGRES: "0", OSSD_DEV_DATABASE: "postgres" }).mode, "local");

  const inferred = classifyValues({ DATABASE_URL: LOCAL_URL });
  assert.equal(inferred.mode, "local");
  assert.equal(inferred.mode === "local" && inferred.source, "inferred");
  assert.equal(classifyValues({ DATABASE_URL: LOCAL_URL, OSSD_LOCAL_POSTGRES: "1" }).mode === "local" &&
    (classifyValues({ DATABASE_URL: LOCAL_URL, OSSD_LOCAL_POSTGRES: "1" }) as { source: string }).source, "explicit");
  assert.equal(classifyValues({ DATABASE_URL: LOCAL_URL, OSSD_LOCAL_POSTGRES: "0" }).mode, "invalid");
  assert.equal(classifyValues({ DATABASE_URL: LOCAL_URL, OSSD_LOCAL_POSTGRES: "0", OSSD_DEV_DATABASE: "postgres" }).mode, "local");

  assert.equal(classifyValues({ DATABASE_URL: "postgresql://user:pass@db.example.com:5432/app" }).mode, "invalid");
  assert.equal(classifyValues({ DATABASE_URL: "postgresql://ossd_server:secret@127.0.0.1:5432/ossd_hub?sslmode=require", OSSD_LOCAL_POSTGRES: "1" }).mode, "invalid");
  assert.equal(classifyValues({ DATABASE_URL: "postgresql://ossd_server:secret@127.0.0.2:5432/ossd_hub" }).mode, "invalid");
  assert.equal(classifyValues({ DATABASE_URL: "postgresql://other:secret@127.0.0.1:5432/ossd_hub" }).mode, "invalid");
  assert.equal(classifyValues({ OSSD_PG_ENGINE: "not-an-engine" }).mode, "invalid");
  assert.equal(classifyValues({ OSSD_DEV_DATABASE: "mysql" }).mode, "invalid");

  const hosted = classifyValues({
    NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: "service",
    DATABASE_URL: "postgresql://postgres:pw@db.project.supabase.co:5432/postgres",
  });
  assert.equal(hosted.mode, "cloud");
  assert.equal(hosted.mode === "cloud" && hosted.providerLabel, "Supabase");
  assert.equal(hosted.mode === "cloud" && hosted.isLocalSupabaseStack, false);

  const localStack = classifyValues({
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: "service",
    DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
  });
  assert.equal(localStack.mode, "cloud");
  assert.equal(localStack.mode === "cloud" && localStack.providerLabel, "Supabase local stack");

  assert.equal(classifyValues({
    NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
  }).mode, "invalid");
  assert.equal(classifyValues({
    NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: "service",
  }).mode, "invalid");
  assert.equal(classifyValues({
    NEXT_PUBLIC_SUPABASE_URL: "not a url",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: "service",
    DATABASE_URL: "postgresql://postgres:pw@db.example.com/postgres",
  }).mode, "invalid");
  assert.equal(classifyValues({
    VERCEL: "1",
    NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: "service",
    DATABASE_URL: "postgresql://postgres:pw@db.example.com/postgres",
  }).mode, "cloud");
  assert.equal(classifyValues({ VERCEL: "1" }).mode, "invalid");
  assert.equal(classifyValues({
    NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: "service",
    DATABASE_URL: "postgresql://postgres:pw@db.example.com/postgres",
    OSSD_LOCAL_POSTGRES: "1",
  }).mode, "invalid");
});

test("PostgreSQL URL parsing validates local loopback connections and redacts credentials", () => {
  const parsed = parsePostgresUrl("postgresql://ossd_server:p%40ss@127.0.0.1:55432/ossd_hub");
  assert.ok(parsed);
  assert.equal(parsed!.password, "p@ss");
  assert.equal(parsed!.database, "ossd_hub");
  assert.equal(parsed!.port, 55432);
  assert.equal(isLoopbackHost("127.0.0.1"), true);
  assert.equal(isLoopbackHost("127.12.0.1"), true);
  assert.equal(isLoopbackHost("localhost"), true);
  assert.equal(isLoopbackHost("10.0.0.1"), false);
  assert.equal(isAppLocalHost("127.0.0.1"), true);
  assert.equal(isAppLocalHost("127.0.0.2"), false);
  assert.equal(isLoopbackHost("0.0.0.0"), false);
  const local = parsePostgresUrl(LOCAL_URL)!;
  assert.deepEqual(validateLocalAppUrl(local), []);
  const bad = parsePostgresUrl("postgresql://ossd_server@127.0.0.1:5432/ossd_hub?sslmode=disable")!;
  assert.ok(validateLocalAppUrl(bad).some(problem => problem.includes("password")));
  assert.ok(validateLocalAppUrl(bad).some(problem => problem.includes("query")));
  assert.equal(redactDatabaseUrl(LOCAL_URL).includes("secret"), false);
  assert.ok(redactDatabaseUrl(LOCAL_URL).includes("ossd_server"));
  assert.equal(parsePostgresUrl("mysql://user:pass@127.0.0.1/db"), null);
  assert.throws(() => quoteIdent("x\"; drop table users; --"));
  assert.equal(quoteLiteral("a'b"), "'a''b'");
});

test("pg0 runtime selection follows OS, CPU architecture and C library", () => {
  assert.equal(pg0AssetKey({ os: "windows", arch: "x64", libc: { kind: "unknown" } }).key, "win32-x64");
  assert.equal(pg0AssetKey({ os: "macos", arch: "arm64", libc: { kind: "unknown" } }).key, "darwin-arm64");
  assert.equal(pg0AssetKey({ os: "macos", arch: "x64", libc: { kind: "unknown" } }).key, "darwin-x64");
  assert.equal(pg0AssetKey({ os: "linux", arch: "x64", libc: { kind: "glibc", version: "2.39" } }).key, "linux-x64-gnu");
  assert.equal(pg0AssetKey({ os: "linux", arch: "arm64", libc: { kind: "musl" } }).key, "linux-arm64-musl");
  assert.ok(pg0AssetKey({ os: "linux", arch: "x64", libc: { kind: "glibc", version: "2.31" } }).reason);
  assert.ok(pg0AssetKey({ os: "windows", arch: "arm64", libc: { kind: "unknown" } }).reason);
  assert.ok(pg0AssetKey({ os: "linux", arch: "x64", libc: { kind: "unknown" } }).reason);
  for (const [key, asset] of Object.entries(PG0_ASSETS)) {
    assert.match(asset.sha256, /^[a-f0-9]{64}$/, key);
    assert.ok(asset.size > 10_000_000, key);
    assert.ok(asset.url.startsWith("https://github.com/"), key);
    assert.ok(asset.url.includes(PG0_VERSION), key);
  }
  assert.equal(PG0_VERSION, "0.18.1");
});

test("os-release parsing and version comparison are deterministic", () => {
  const release = parseOsRelease('NAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\nID_LIKE=debian\nPRETTY_NAME="Ubuntu 24.04.1 LTS"\n# comment\n');
  assert.equal(release.NAME, "Ubuntu");
  assert.equal(release.VERSION_ID, "24.04");
  assert.equal(release.ID_LIKE, "debian");
  assert.equal(compareVersions("22.16.0", "22.16.0"), 0);
  assert.equal(compareVersions("v22.17.0", "22.16.9"), 1);
  assert.equal(compareVersions("22.15.9", "22.16.0"), -1);
  assert.equal(compareVersions("26.13.1", "22.16.0"), 1);
});

test("Drizzle migration manifest lists only numbered SQL migrations", () => {
  const files = readMigrationFiles();
  assert.deepEqual(files.map(file => file.tag), [
    "0000_ossd", "0001_course_templates", "0002_ai_learning", "0003_gradepilot", "0004_admin_ai", "0005_smart_calendar",
    "0006_google_calendar_sync", "0007_google_login", "0008_web_push", "0009_mobile_sync", "0010_assessment_sources",
    "0011_dual_google_accounts",
  ]);
  for (const file of files) {
    assert.match(file.checksum, /^[a-f0-9]{64}$/);
    assert.ok(file.sql.length > 100);
    assert.ok(!file.tag.startsWith("local-"));
  }
});

test("verified downloads enforce size and SHA-256 and install only complete artifacts", async () => {
  const payload = Buffer.alloc(300_000 + 17, 0x5a);
  const digest = createHash("sha256").update(payload).digest("hex");
  const server = createServer((request, response) => {
    if (request.url === "/asset") {
      response.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(payload.length) });
      response.end(payload);
    } else if (request.url === "/short") {
      response.writeHead(200, { "content-type": "application/octet-stream" });
      response.end(payload.subarray(0, 1000));
    } else {
      response.writeHead(404);
      response.end("not found");
    }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind TCP");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await withTempDir(async directory => {
      const destination = path.join(directory, "asset.bin");
      const downloaded = await downloadVerified(`${baseUrl}/asset`, destination, { sha256: digest, size: payload.length });
      assert.equal(downloaded.downloaded, true);
      assert.equal(downloaded.bytes, payload.length);
      assert.deepEqual(await readFile(destination), payload);
      const cached = await downloadVerified(`${baseUrl}/asset`, destination, { sha256: digest, size: payload.length });
      assert.equal(cached.downloaded, false);

      const badHashDestination = path.join(directory, "bad-hash.bin");
      await assert.rejects(downloadVerified(`${baseUrl}/asset`, badHashDestination, { sha256: "0".repeat(64), size: payload.length }), /SHA-256 verification/);
      assert.equal(existsSync(badHashDestination), false);

      const shortDestination = path.join(directory, "short.bin");
      await assert.rejects(downloadVerified(`${baseUrl}/short`, shortDestination, { sha256: digest, size: payload.length }), /incomplete/);
      assert.equal(existsSync(shortDestination), false);

      const missingDestination = path.join(directory, "missing.bin");
      await assert.rejects(downloadVerified(`${baseUrl}/missing`, missingDestination, { sha256: digest }), /HTTP 404/);
      assert.equal(existsSync(missingDestination), false);
      const leftovers = (await import("node:fs/promises")).readdir(directory);
      assert.ok((await leftovers).every(name => !name.endsWith(".part")));
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("database readiness waits are bounded and report a concrete failure", async () => {
  const started = Date.now();
  await assert.rejects(
    waitForDatabase("postgresql://ossd_server:secret@127.0.0.1:1/ossd_hub", { timeoutMs: 900, intervalMs: 150, label: "Test PostgreSQL" }),
    (error: unknown) => {
      assert.ok(error instanceof SetupError);
      assert.match((error as SetupError).message, /Test PostgreSQL did not become ready within 1s/);
      assert.ok((error as SetupError).hints.length > 0);
      return true;
    },
  );
  assert.ok(Date.now() - started < 5_000, "readiness wait must not hang");
});

test("inferred local DATABASE_URL only supplements flags and never replaces the user's URL", async () => {
  await withTempDir(async directory => {
    const originalEnv = `DATABASE_URL=${LOCAL_URL}\nAI_API_KEY=keep-me\n`;
    await writeFile(path.join(directory, ".env"), originalEnv);
    const loaded = loadProjectEnv({ root: directory, env: { NODE_ENV: "test" } });
    const plan = classifyValues(loaded.values, loaded.sources);
    assert.equal(plan.mode, "local");
    assert.equal(plan.mode === "local" && plan.source, "inferred");
    const fakeEngine = { kind: "pg0", appUrl: "postgresql://ossd_server:secret@127.0.0.1:55432/ossd_hub" } as never;
    const first = await persistLocalEnvironment({ root: directory, projectEnv: loaded, plan: plan as never, engine: fakeEngine });
    assert.equal(first.changed, true);
    assert.deepEqual(first.writtenKeys.sort(), ["OSSD_LOCAL_POSTGRES", "OSSD_PG_AUTOSTART", "OSSD_PG_ENGINE"].sort());
    assert.equal(await readFile(path.join(directory, ".env"), "utf8"), originalEnv, ".env must remain untouched");
    const localEnv = await readFile(path.join(directory, ".env.local"), "utf8");
    const block = managedBlockValues(localEnv);
    assert.equal(block.OSSD_LOCAL_POSTGRES, "1");
    assert.equal(block.OSSD_PG_ENGINE, "pg0");
    assert.equal(block.DATABASE_URL, undefined, "the user's DATABASE_URL is not duplicated in the managed block");
    assert.equal(localEnv.includes("AI_API_KEY"), false);
    const second = await persistLocalEnvironment({ root: directory, projectEnv: loaded, plan: plan as never, engine: fakeEngine });
    assert.equal(second.changed, false);
  });

  await withTempDir(async directory => {
    const loaded = loadProjectEnv({ root: directory, env: { NODE_ENV: "test", DATABASE_URL: LOCAL_URL } });
    const plan = classifyValues(loaded.values, loaded.sources);
    assert.equal(plan.mode === "local" && plan.source, "inferred");
    const result = await persistLocalEnvironment({ root: directory, projectEnv: loaded, plan: plan as never });
    assert.equal(result.changed, false);
    assert.equal(existsSync(path.join(directory, ".env.local")), false, "shell-only configuration must not be written to disk");
  });
});
