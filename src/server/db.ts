import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { dataRoot, databaseUrl, sqliteMode, type User } from "./config";
import { HttpError } from "./http";

const cache = globalThis as typeof globalThis & {
  ossdLocal?: DatabaseSync;
  ossdPostgres?: PostgresJsDatabase & { $client: postgres.Sql };
};

export function sqlite() {
  if (!sqliteMode) throw new HttpError(503, "SQLite is disabled.");
  if (cache.ossdLocal) return cache.ossdLocal;
  mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dataRoot, "hub.sqlite"));
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS accounts(
      id TEXT PRIMARY KEY, email TEXT UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
      password_hash TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tokens(
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS tokens_by_user ON tokens(user_id);
    CREATE TABLE IF NOT EXISTS attempts(key TEXT PRIMARY KEY, attempts INTEGER, expires INTEGER);
    CREATE TABLE IF NOT EXISTS workspaces(
      user_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_log(
      id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      action TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS document_chunks(
      user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      resource_id TEXT NOT NULL, chunk_index INTEGER NOT NULL, source TEXT NOT NULL,
      content TEXT NOT NULL, embedding BLOB NOT NULL,
      PRIMARY KEY(user_id, resource_id, chunk_index)
    );
    CREATE TABLE IF NOT EXISTS file_cleanup(file_path TEXT PRIMARY KEY);
    CREATE TRIGGER IF NOT EXISTS cleanup_workspace AFTER DELETE ON workspaces BEGIN
      INSERT OR IGNORE INTO file_cleanup
        SELECT value ->> 'filePath' FROM json_each(old.data,'$.resources');
    END;
    CREATE TRIGGER IF NOT EXISTS cleanup_mailbox AFTER DELETE ON accounts BEGIN
      INSERT OR IGNORE INTO file_cleanup VALUES ('mailbox/' || old.id || '.txt');
    END;
  `);
  cache.ossdLocal = db;
  return db;
}

// Keep SQLite transactions synchronous: a promise here would interleave writers.
export function atomic<T>(op: (db: DatabaseSync) => T): T {
  const db = sqlite();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = op(db);
    if (result instanceof Promise) throw new Error("Async SQLite transaction");
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function pg() {
  if (!databaseUrl) throw new HttpError(503, "Database connection is not configured.");
  return cache.ossdPostgres ??= drizzle(postgres(databaseUrl, {
    max: 4, prepare: false, idle_timeout: 15, connect_timeout: 8,
  }));
}

// This server-only outbox outlives accounts. It contains random storage paths, never file contents.
export async function pendingFiles() {
  const rows = sqliteMode
    ? sqlite().prepare("SELECT file_path FROM file_cleanup ORDER BY rowid LIMIT 100").all()
    : await pg().execute(sql`select file_path from file_cleanup order by created_at limit 100`);
  return rows.map(row => String(row.file_path));
}

export async function acknowledgeFiles(paths: string[]) {
  if (sqliteMode) {
    atomic(db => {
      const done = db.prepare("DELETE FROM file_cleanup WHERE file_path = ?");
      for (const path of paths) done.run(path);
    });
  } else {
    await pg().execute(sql`delete from file_cleanup where file_path in (${sql.join(paths.map(path => sql`${path}`), sql`, `)})`);
  }
}

export type Transaction = Parameters<Parameters<PostgresJsDatabase["transaction"]>[0]>[0];

// Role and identity are always scoped to a transaction, including local registration.
export async function setOwner(tx: Transaction, user: User, write = false) {
  await tx.execute(sql`set local role ossd_app`);
  await tx.execute(sql`select set_config('request.jwt.claim.sub', ${user.id}, true)`);
  if (write) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${user.id}, 0))`);
}

export function withOwner<T>(user: User, op: (tx: Transaction) => Promise<T>, write = false) {
  return pg().transaction(async (tx) => {
    await setOwner(tx, user, write);
    return op(tx);
  });
}
