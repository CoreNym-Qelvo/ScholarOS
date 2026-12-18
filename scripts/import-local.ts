import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { emptyState, profileSchema, type Collection, type State } from "../src/lib/model";
import type { User } from "../src/server/config";
import type { Transaction } from "../src/server/db";
import { syncActivities } from "../src/server/store";
import { profiles, tableNames, tables } from "../src/server/tables";

class ImportError extends Error {}

function destination() {
  const url = URL.parse(process.env.DATABASE_URL ?? "");
  if (process.env.OSSD_LOCAL_POSTGRES !== "1" || !url ||
      !["postgres:", "postgresql:"].includes(url.protocol) || url.username !== "ossd_server" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
      !["/ossd_hub", "/ossd_hub_test"].includes(url.pathname) || url.port === "0" || url.search || url.hash) {
    throw new ImportError("Set OSSD_LOCAL_POSTGRES=1 and an ossd_server loopback DATABASE_URL for ossd_hub or ossd_hub_test.");
  }
  // postgres.js splits scalar hosts at ":"; its array form preserves IPv6 but is missing from Options.
  const address = {
    host: [url.hostname === "[::1]" ? "::1" : "127.0.0.1"], port: [Number(url.port || 5432)],
  } as unknown as Pick<postgres.Options<{}>, "host" | "port">;
  return postgres({
    ...address,
    database: url.pathname.slice(1), user: url.username, password: () => decodeURIComponent(url.password),
    max: 1, prepare: false, connect_timeout: 8, debug: false, onnotice: () => {},
  });
}

function vector(blob: SQLOutputValue) {
  if (!(blob instanceof Uint8Array) || blob.byteLength !== 1536 * Float32Array.BYTES_PER_ELEMENT) {
    throw new ImportError("Invalid document vector size.");
  }
  const values = new Float32Array(Uint8Array.from(blob).buffer);
  if (!values.every(Number.isFinite)) throw new ImportError("Invalid document vector value.");
  return `[${values.join(",")}]`;
}

async function workspace(tx: Transaction, source: DatabaseSync, user: User) {
  const row = source.prepare("SELECT data FROM workspaces WHERE user_id = ?").get(user.id);
  const stored: State = row ? JSON.parse(String(row.data)) : emptyState(user.name);
  if (!stored?.profile || Object.keys(stored).some(key => key !== "profile" && !Object.hasOwn(tableNames, key))) {
    throw new ImportError("Unsupported workspace format.");
  }
  const state = { ...emptyState(user.name), ...stored, profile: profileSchema.parse(stored.profile) };
  await tx.execute(sql`set local role ossd_app`);
  await tx.execute(sql`select set_config('request.jwt.claim.sub', ${user.id}, true)`);
  await tx.insert(profiles).values({ userId: user.id, data: state.profile });
  for (const key of Object.keys(tableNames) as Collection[]) {
    const records = state[key];
    if (!Array.isArray(records)) throw new ImportError("Invalid workspace collection.");
    for (let start = 0; start < records.length; start += 200) {
      const batch = records.slice(start, start + 200).map(item => ({ userId: user.id, id: item.id, data: item }));
      await tx.insert(tables[key]).values(batch);
    }
  }
  await syncActivities(tx, user, state);
  for (const entry of source.prepare("SELECT action, created_at FROM audit_log WHERE user_id = ?").iterate(user.id)) {
    await tx.execute(sql`insert into public.audit_log(user_id, action, created_at)
      values (${user.id}, ${entry.action}, to_timestamp(${entry.created_at}::double precision / 1000))`);
  }
  for (const chunk of source.prepare("SELECT * FROM document_chunks WHERE user_id = ?").iterate(user.id)) {
    await tx.execute(sql`insert into public.document_chunks(user_id, resource_id, chunk_index, source, content, embedding)
      values (${user.id}, ${chunk.resource_id}, ${chunk.chunk_index}, ${chunk.source}, ${chunk.content},
        ${vector(chunk.embedding)}::extensions.vector)`);
  }
  await tx.execute(sql`reset role`);
}

async function importSnapshot(tx: Transaction, source: DatabaseSync) {
  // All workspace rows reference auth.users directly or via resources. Seeded graduation rules are shared.
  await tx.execute(sql`set local search_path = pg_catalog, public`);
  await tx.execute(sql`lock table auth.users, auth.tokens, auth.attempts, public.file_cleanup
    in share row exclusive mode nowait`);
  const [result] = await tx.execute(sql`select exists(select 1 from auth.users)
    or exists(select 1 from auth.tokens) or exists(select 1 from auth.attempts)
    or exists(select 1 from public.file_cleanup) as occupied`);
  if (result.occupied !== false) throw new ImportError("The destination already contains local data.");

  for (const account of source.prepare("SELECT * FROM accounts").iterate()) {
    await tx.execute(sql`insert into auth.users(id, email, name, password_hash, created_at)
      values (${account.id}, ${account.email}, ${account.name}, ${account.password_hash}, ${account.created_at})`);
    await workspace(tx, source, {
      id: String(account.id), email: String(account.email ?? ""), name: String(account.name), guest: !account.email,
    });
  }
  for (const token of source.prepare("SELECT * FROM tokens").iterate()) {
    await tx.execute(sql`insert into auth.tokens(hash, user_id, purpose, expires)
      values (${token.hash}, ${token.user_id}, ${token.purpose}, ${token.expires})`);
  }
  for (const attempt of source.prepare("SELECT * FROM attempts").iterate()) {
    await tx.execute(sql`insert into auth.attempts(key, attempts, expires)
      values (${attempt.key}, ${attempt.attempts}, ${attempt.expires})`);
  }
  for (const file of source.prepare("SELECT file_path FROM file_cleanup ORDER BY rowid").iterate()) {
    await tx.execute(sql`insert into public.file_cleanup(file_path) values (${file.file_path})`);
  }
}

async function main() {
  if (process.argv.length !== 3) throw new ImportError("Usage: tsx scripts/import-local.ts <SQLite snapshot>");
  const client = destination();
  try {
    const source = new DatabaseSync(process.argv[2], { readOnly: true });
    try {
      source.exec("PRAGMA trusted_schema = OFF; BEGIN");
      if (source.prepare("PRAGMA quick_check").get()?.quick_check !== "ok" || source.prepare("PRAGMA foreign_key_check").get()) {
        throw new ImportError("SQLite snapshot failed integrity checks.");
      }
      await drizzle(client).transaction(tx => importSnapshot(tx, source));
    } finally {
      source.close();
    }
  } finally {
    await client.end({ timeout: 2 });
  }
}

main().then(() => console.log("Local snapshot imported.")).catch(error => {
  // Drizzle errors may include SQL parameters, including authentication data.
  console.error(error instanceof ImportError ? error.message : "Local import failed. Check the snapshot and destination schema.");
  process.exitCode = 1;
});
