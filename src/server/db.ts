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
    CREATE TABLE IF NOT EXISTS google_identities(
      user_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      google_sub TEXT NOT NULL UNIQUE, email TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS google_service_accounts(
      user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      service TEXT NOT NULL CHECK (service IN ('calendar','classroom')),
      google_sub TEXT NOT NULL CHECK (google_sub <> ''),
      email TEXT NOT NULL, hosted_domain TEXT,
      connected_at TEXT NOT NULL, last_synced_at TEXT, sync_error TEXT,
      PRIMARY KEY(user_id,service)
    );
    CREATE INDEX IF NOT EXISTS tokens_by_user ON tokens(user_id);
    CREATE TABLE IF NOT EXISTS attempts(key TEXT PRIMARY KEY, attempts INTEGER, expires INTEGER);
    CREATE TABLE IF NOT EXISTS mobile_private(
      user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      slot TEXT NOT NULL, payload TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(user_id,slot)
    );
    CREATE INDEX IF NOT EXISTS mobile_expiry ON mobile_private(expires);
    CREATE TABLE IF NOT EXISTS student_push(
      user_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, subscription TEXT NOT NULL,last_slot TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS workspaces(
      user_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_log(
      id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      action TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS calendar_google_connections(
      user_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      refresh_token TEXT, calendar_id TEXT, synced_at TEXT, lease_id TEXT, lease_until TEXT
    );
    CREATE TABLE IF NOT EXISTS calendar_reminder_receipts(
      user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      source_kind TEXT NOT NULL, source_id TEXT NOT NULL, starts_at TEXT NOT NULL, lead_minutes INTEGER NOT NULL,
      PRIMARY KEY(user_id, source_kind, source_id, starts_at, lead_minutes)
    );
    CREATE INDEX IF NOT EXISTS calendar_reminder_receipts_expiry ON calendar_reminder_receipts(starts_at);
    CREATE TABLE IF NOT EXISTS document_chunks(
      user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      resource_id TEXT NOT NULL, chunk_index INTEGER NOT NULL, source TEXT NOT NULL,
      content TEXT NOT NULL, embedding BLOB NOT NULL,
      PRIMARY KEY(user_id, resource_id, chunk_index)
    );
    CREATE TABLE IF NOT EXISTS learning_materials(
      user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL, resource_id TEXT NOT NULL, job_id TEXT NOT NULL,
      info TEXT NOT NULL, passages TEXT NOT NULL DEFAULT '[]', concepts TEXT NOT NULL DEFAULT '[]',
      PRIMARY KEY(user_id,resource_id)
    );
    CREATE TABLE IF NOT EXISTS learning_courses(
      user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL, revision TEXT NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY(user_id,course_id)
    );
    CREATE TRIGGER IF NOT EXISTS learning_cleanup AFTER UPDATE ON workspaces
    WHEN old.data -> 'resources' IS NOT new.data -> 'resources' OR old.data -> 'courses' IS NOT new.data -> 'courses'
    BEGIN
      DELETE FROM learning_courses WHERE user_id = old.user_id AND course_id NOT IN
        (SELECT value ->> 'id' FROM json_each(new.data,'$.courses'));
      DELETE FROM learning_materials WHERE user_id = old.user_id AND NOT EXISTS (
        SELECT 1 FROM json_each(new.data,'$.resources') r WHERE r.value ->> 'id' = resource_id
        AND r.value ->> 'courseId' = course_id);
      DELETE FROM document_chunks WHERE user_id = old.user_id AND resource_id IN (
        SELECT o.value ->> 'id' FROM json_each(old.data,'$.resources') o
        WHERE NOT EXISTS (SELECT 1 FROM json_each(new.data,'$.resources') n
          WHERE n.value ->> 'id' = o.value ->> 'id' AND n.value ->> 'courseId' = o.value ->> 'courseId'));
    END;
    CREATE TABLE IF NOT EXISTS file_cleanup(file_path TEXT PRIMARY KEY);
    CREATE TRIGGER IF NOT EXISTS cleanup_workspace AFTER DELETE ON workspaces BEGIN
      INSERT OR IGNORE INTO file_cleanup
        SELECT value ->> 'filePath' FROM json_each(old.data,'$.resources');
    END;
    CREATE TRIGGER IF NOT EXISTS cleanup_mailbox AFTER DELETE ON accounts BEGIN
      INSERT OR IGNORE INTO file_cleanup VALUES ('mailbox/' || old.id || '.txt');
    END;
    CREATE TABLE IF NOT EXISTS grade_assessments(
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      score REAL,
      max_score REAL NOT NULL,
      weight REAL NOT NULL DEFAULT 0,
      assessment_date TEXT,
      notes TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      source_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (max_score > 0),
      CHECK (weight >= 0 AND weight <= 100),
      CHECK ((status = 'graded' AND score IS NOT NULL AND score >= 0 AND score <= max_score)
        OR (status <> 'graded' AND score IS NULL)),
      CHECK ((source = 'manual' AND source_id IS NULL) OR (source <> 'manual' AND source_id IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS grade_assessments_by_course ON grade_assessments(user_id, course_id, assessment_date);
    CREATE UNIQUE INDEX IF NOT EXISTS grade_assessments_source_unique
      ON grade_assessments(user_id, source, source_id) WHERE source_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS grade_targets(
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      university_name TEXT NOT NULL,
      program TEXT NOT NULL,
      target_average REAL NOT NULL,
      target_course_ids TEXT NOT NULL DEFAULT '[]',
      application_year INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS grade_targets_by_user ON grade_targets(user_id, created_at);
    CREATE TABLE IF NOT EXISTS grade_history(
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL,
      assessment_id TEXT NOT NULL,
      event TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS grade_history_by_course ON grade_history(user_id, course_id, created_at);
    CREATE INDEX IF NOT EXISTS grade_history_by_user ON grade_history(user_id, created_at);
    CREATE TABLE IF NOT EXISTS grade_analysis_reports(
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      scope_course_id TEXT,
      title TEXT NOT NULL,
      model TEXT NOT NULL,
      locale TEXT NOT NULL,
      prompt_version TEXT NOT NULL DEFAULT 'gradepilot-v1',
      content TEXT NOT NULL,
      snapshot TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS grade_analysis_reports_by_user ON grade_analysis_reports(user_id, created_at);
    CREATE TRIGGER IF NOT EXISTS gradepilot_course_cleanup AFTER UPDATE OF data ON workspaces
    WHEN old.data -> 'courses' IS NOT new.data -> 'courses'
    BEGIN
      DELETE FROM grade_assessments WHERE user_id = old.user_id AND course_id NOT IN
        (SELECT value ->> 'id' FROM json_each(new.data, '$.courses'));
      DELETE FROM grade_history WHERE user_id = old.user_id AND course_id NOT IN
        (SELECT value ->> 'id' FROM json_each(new.data, '$.courses'));
      DELETE FROM grade_analysis_reports WHERE user_id = old.user_id AND scope_course_id IS NOT NULL AND scope_course_id NOT IN
        (SELECT value ->> 'id' FROM json_each(new.data, '$.courses'));
    END;
    CREATE TRIGGER IF NOT EXISTS gradepilot_target_cleanup AFTER UPDATE OF data ON workspaces
    WHEN old.data -> 'courses' IS NOT new.data -> 'courses'
    BEGIN
      UPDATE grade_targets
      SET target_course_ids = (
        SELECT COALESCE(json_group_array(tid.value), '[]')
        FROM json_each(grade_targets.target_course_ids) tid
        WHERE tid.value NOT IN (
          SELECT removed.value ->> 'id' FROM json_each(old.data, '$.courses') removed
          WHERE NOT EXISTS (
            SELECT 1 FROM json_each(new.data, '$.courses') kept
            WHERE kept.value ->> 'id' = removed.value ->> 'id'
          )
        )
      )
      WHERE user_id = old.user_id AND EXISTS (
        SELECT 1 FROM json_each(grade_targets.target_course_ids) tid
        WHERE tid.value NOT IN (SELECT kept.value ->> 'id' FROM json_each(new.data, '$.courses') kept)
      );
    END;
    CREATE TABLE IF NOT EXISTS user_access(
      user_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
      last_active_at TEXT,
      disabled_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS user_access_role_status ON user_access(role, status);
    CREATE INDEX IF NOT EXISTS user_access_last_active ON user_access(last_active_at DESC);
    CREATE TABLE IF NOT EXISTS ai_providers(
      id TEXT PRIMARY KEY,
      provider_type TEXT NOT NULL UNIQUE CHECK (provider_type IN ('main_ai','embedding','image_generation')),
      provider_name TEXT NOT NULL,
      display_name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      api_format TEXT NOT NULL CHECK (api_format IN ('openai_compatible','custom_openai_compatible','custom_adapter')),
      model_name TEXT NOT NULL,
      encrypted_api_key TEXT,
      api_key_last4 TEXT,
      endpoint_config TEXT NOT NULL DEFAULT '{}',
      additional_config TEXT NOT NULL DEFAULT '{}',
      capabilities TEXT NOT NULL DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
      timeout_ms INTEGER NOT NULL DEFAULT 60000,
      last_test TEXT,
      last_test_at TEXT,
      last_test_ok INTEGER,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ai_model_configs(
      id TEXT PRIMARY KEY,
      provider_id TEXT NOT NULL REFERENCES ai_providers(id) ON DELETE CASCADE,
      model_name TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      capabilities TEXT NOT NULL DEFAULT '[]',
      is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0,1)),
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(provider_id, model_name),
      UNIQUE(provider_id, id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ai_model_configs_one_default ON ai_model_configs(provider_id) WHERE is_default = 1;
    CREATE INDEX IF NOT EXISTS ai_model_configs_by_provider ON ai_model_configs(provider_id, model_name);
    CREATE TABLE IF NOT EXISTS ai_task_routes(
      task TEXT PRIMARY KEY,
      provider_id TEXT NOT NULL,
      model_config_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(provider_id, model_config_id) REFERENCES ai_model_configs(provider_id, id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS ai_usage_logs(
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      provider_id TEXT REFERENCES ai_providers(id) ON DELETE SET NULL,
      provider_type TEXT NOT NULL CHECK (provider_type IN ('main_ai','embedding','image_generation')),
      model_name TEXT NOT NULL,
      task TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('success','failed')),
      http_status INTEGER,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER,
      prompt_tokens INTEGER,
      completion_tokens INTEGER,
      error_code TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ai_usage_by_time ON ai_usage_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS ai_usage_by_user ON ai_usage_logs(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS ai_usage_by_provider ON ai_usage_logs(provider_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS ai_usage_by_model ON ai_usage_logs(model_name, created_at DESC);
    CREATE INDEX IF NOT EXISTS ai_usage_by_task ON ai_usage_logs(task, created_at DESC);
    CREATE INDEX IF NOT EXISTS ai_usage_by_status ON ai_usage_logs(status, created_at DESC);
    CREATE TABLE IF NOT EXISTS admin_audit_logs(
      id TEXT PRIMARY KEY,
      admin_user_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
      admin_email TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS admin_audit_by_time ON admin_audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS admin_audit_by_actor ON admin_audit_logs(admin_user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS admin_audit_by_action ON admin_audit_logs(action, created_at DESC);
    CREATE TABLE IF NOT EXISTS system_settings(
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_by TEXT REFERENCES accounts(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL
    );
    INSERT OR IGNORE INTO system_settings(key, value, updated_at) VALUES
      ('ai_features_enabled', 'true', datetime('now')),
      ('ai_provider_tests_enabled', 'true', datetime('now')),
      ('ai_test_rate_limit_per_minute', '10', datetime('now'));
    CREATE TABLE IF NOT EXISTS document_embeddings(
      user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      resource_id TEXT NOT NULL,
      model TEXT NOT NULL,
      dimensions INTEGER NOT NULL,
      chunk_index INTEGER NOT NULL,
      source TEXT NOT NULL,
      content TEXT NOT NULL,
      embedding TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(user_id, resource_id, model, dimensions, chunk_index)
    );
    CREATE INDEX IF NOT EXISTS document_embeddings_by_resource ON document_embeddings(user_id, resource_id, model, dimensions);
    CREATE TRIGGER IF NOT EXISTS document_embeddings_cleanup AFTER UPDATE ON workspaces
    WHEN old.data -> 'resources' IS NOT new.data -> 'resources'
    BEGIN
      DELETE FROM document_embeddings WHERE user_id = old.user_id AND resource_id IN (
        SELECT o.value ->> 'id' FROM json_each(old.data,'$.resources') o
        WHERE NOT EXISTS (
          SELECT 1 FROM json_each(new.data,'$.resources') n
          WHERE n.value ->> 'id' = o.value ->> 'id' AND n.value ->> 'courseId' = o.value ->> 'courseId'
        )
      );
    END;
  `);
  db.exec("BEGIN IMMEDIATE");
  try {
    const columns = new Set(db.prepare("pragma table_info(calendar_google_connections)").all().map(row => row.name));
    if (!columns.has("event_state")) db.exec("alter table calendar_google_connections add column event_state TEXT NOT NULL DEFAULT '{}'");
    if (!columns.has("last_attempt_at")) db.exec("alter table calendar_google_connections add column last_attempt_at TEXT");
    if (!columns.has("sync_error")) db.exec("alter table calendar_google_connections add column sync_error TEXT");
    db.exec(`create index if not exists calendar_google_due on calendar_google_connections(last_attempt_at)
      where refresh_token is not null; COMMIT`);
  } catch (error) {
    db.exec("ROLLBACK");
    db.close();
    throw error;
  }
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
