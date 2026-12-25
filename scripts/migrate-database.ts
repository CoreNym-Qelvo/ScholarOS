import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MIGRATION_LOCK_ID, MIGRATION_TRACKER } from "./lib/constants";
import { drizzleDir } from "./lib/paths";
import { SetupError, errorMessage } from "./lib/errors";
import { closeSql, createSqlClient, type SqlClient } from "./lib/sql";

export type MigrationFile = {
  idx: number;
  tag: string;
  when: number;
  file: string;
  sql: string;
  checksum: string;
};

export type MigrationIssue = { tag?: string; message: string };

export type MigrationStatus = {
  files: MigrationFile[];
  trackerExists: boolean;
  inferred: boolean;
  tracked: Array<{ tag: string; checksum: string }>;
  applied: string[];
  pending: string[];
  /** Applied migrations inferred from the schema but not yet present in the tracker. */
  untrackedApplied: string[];
  issues: MigrationIssue[];
};

type Journal = {
  entries: Array<{ idx: number; tag: string; when: number }>;
};

export function readMigrationFiles(directory = drizzleDir()): MigrationFile[] {
  const journalFile = path.join(directory, "meta", "_journal.json");
  if (!existsSync(journalFile)) {
    throw new SetupError(`Drizzle migration journal not found: ${journalFile}`, {
      hints: ["Restore drizzle/meta/_journal.json from the repository before running migrations."],
    });
  }
  let journal: Journal;
  try {
    journal = JSON.parse(readFileSync(journalFile, "utf8")) as Journal;
  } catch (error) {
    throw new SetupError(`Could not parse the Drizzle migration journal: ${journalFile}`, { detail: errorMessage(error) });
  }
  if (!Array.isArray(journal.entries)) throw new SetupError("The Drizzle migration journal has no entries array.");
  const entries = [...journal.entries].sort((a, b) => a.idx - b.idx);
  const seen = new Set<string>();
  const files: MigrationFile[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry.tag !== "string" || !/^[A-Za-z0-9_.-]+$/.test(entry.tag)) {
      throw new SetupError("The Drizzle migration journal contains an invalid tag.");
    }
    if (seen.has(entry.tag)) throw new SetupError(`Duplicate migration tag in journal: ${entry.tag}`);
    seen.add(entry.tag);
    const file = path.join(directory, `${entry.tag}.sql`);
    if (!existsSync(file)) throw new SetupError(`Migration file listed in the journal is missing: ${file}`);
    const sql = readFileSync(file, "utf8");
    files.push({
      idx: entry.idx,
      tag: entry.tag,
      when: entry.when,
      file,
      sql,
      checksum: createHash("sha256").update(sql).digest("hex"),
    });
  }
  return files;
}

function baseMigrationSql() {
  const tables = [
    "profiles", "courses", "assignments", "grade_items", "study_sessions", "study_plans", "resources", "notes",
    "calendar_events", "graduation_records", "ai_conversations", "ai_messages", "reviews", "writing_samples",
    "vocabulary", "file_cleanup", "graduation_rules", "document_chunks", "study_activities", "audit_log",
  ];
  return `select (${tables.map(table => `to_regclass('public.${table}') is not null`).join(" and ")}
    and exists(select 1 from pg_roles where rolname = 'ossd_app')) as applied`;
}

const FINGERPRINTS: Record<string, string> = {
  "0000_ossd": baseMigrationSql(),
  "0001_course_templates": "select to_regclass('public.course_templates') is not null as applied",
  "0002_ai_learning": `select (to_regclass('public.learning_materials') is not null
    and to_regclass('public.learning_courses') is not null
    and to_regprocedure('public.invalidate_learning_material()') is not null) as applied`,
  "0003_gradepilot": `select (to_regclass('public.grade_assessments') is not null
    and to_regclass('public.grade_targets') is not null
    and to_regclass('public.grade_history') is not null
    and to_regclass('public.grade_analysis_reports') is not null
    and to_regprocedure('public.cleanup_gradepilot_target_courses()') is not null) as applied`,
  "0004_admin_ai": `select (to_regclass('public.user_access') is not null
    and to_regclass('public.ai_providers') is not null
    and to_regclass('public.ai_model_configs') is not null
    and to_regclass('public.ai_task_routes') is not null
    and to_regclass('public.ai_usage_logs') is not null
    and to_regclass('public.admin_audit_logs') is not null
    and to_regclass('public.system_settings') is not null
    and to_regclass('public.document_embeddings') is not null
    and to_regprocedure('public.ossd_is_admin()') is not null
    and to_regprocedure('public.ossd_ai_runtime_state()') is not null) as applied`,
  "0005_smart_calendar": `select (to_regclass('public.calendar_google_connections') is not null
    and to_regclass('public.calendar_reminder_receipts') is not null
    and to_regprocedure('public.ossd_calendar_reminder_candidates(timestamptz,text[])') is not null) as applied`,
  "0006_google_calendar_sync": `select to_regprocedure('public.ossd_google_calendar_due()') is not null as applied`,
  "0009_mobile_sync": `select to_regclass('public.mobile_private') is not null as applied`,
  "0008_web_push": `select to_regclass('public.student_push') is not null as applied`,
  "0007_google_login": `select to_regclass('public.google_identities') is not null as applied`,
  "0011_dual_google_accounts": `select to_regclass('public.google_service_accounts') is not null as applied`,
};

async function fingerprintApplied(client: SqlClient, tag: string): Promise<boolean> {
  const sql = FINGERPRINTS[tag];
  if (!sql) return false;
  const rows = await client.unsafe(sql) as Array<{ applied?: boolean }>;
  return rows[0]?.applied === true;
}

async function trackerExists(client: SqlClient) {
  const rows = await client<{ present: boolean }[]>`select to_regclass(${`public.${MIGRATION_TRACKER}`}) is not null as present`;
  return rows[0]?.present === true;
}

async function trackedRows(client: SqlClient) {
  const rows = await client.unsafe(`select tag, checksum from public.${MIGRATION_TRACKER} order by applied_at, tag`);
  return rows as unknown as Array<{ tag: string; checksum: string }>;
}

/**
 * Read-only migration inspection. When the tracker is absent (or empty), the
 * existing schema is compared with known migration fingerprints so an older
 * database created by drizzle/local.sql is adopted without re-running SQL.
 */
export async function inspectMigrations(client: SqlClient, files = readMigrationFiles(), options: { allowTrackerReadFailure?: boolean } = {}): Promise<MigrationStatus> {
  let hasTracker = await trackerExists(client);
  let tracked: Array<{ tag: string; checksum: string }> = [];
  if (hasTracker) {
    try {
      tracked = await trackedRows(client);
    } catch (error) {
      // A read-only verifier may connect as the restricted application role,
      // which has no SELECT on the internal tracker table. The schema
      // fingerprints below are sufficient for inspection; write paths keep
      // strict behavior.
      if (options.allowTrackerReadFailure && (error as { code?: string }).code === "42501") {
        hasTracker = false;
        tracked = [];
      } else {
        throw error;
      }
    }
  }
  const issues: MigrationIssue[] = [];
  const fileByTag = new Map(files.map(file => [file.tag, file]));

  for (const row of tracked) {
    const file = fileByTag.get(row.tag);
    if (!file) issues.push({ tag: row.tag, message: `The migration tracker lists ${row.tag}, but its SQL file is no longer in drizzle/.` });
    else if (row.checksum !== file.checksum) issues.push({ tag: row.tag, message: `The SQL file for ${row.tag} was modified after it was applied.` });
  }

  const infer = tracked.length === 0;
  let applied: string[];
  let pending: string[];
  let untrackedApplied: string[] = [];
  if (infer) {
    applied = [];
    let gap: string | undefined;
    for (const file of files) {
      const present = await fingerprintApplied(client, file.tag);
      if (gap) {
        if (present) issues.push({ tag: file.tag, message: `Existing objects from ${file.tag} were found, but the earlier migration ${gap} is not present. The schema is inconsistent.` });
      } else if (present) {
        applied.push(file.tag);
      } else {
        gap = file.tag;
      }
    }
    const appliedSet = new Set(applied);
    pending = files.filter(file => !appliedSet.has(file.tag)).map(file => file.tag);
    untrackedApplied = [...applied];
  } else {
    const trackedSet = new Set(tracked.map(row => row.tag));
    applied = files.filter(file => trackedSet.has(file.tag)).map(file => file.tag);
    pending = files.filter(file => !trackedSet.has(file.tag)).map(file => file.tag);
    for (const file of files) {
      if (!trackedSet.has(file.tag)) continue;
      if (FINGERPRINTS[file.tag] && !(await fingerprintApplied(client, file.tag))) {
        issues.push({ tag: file.tag, message: `The migration tracker marks ${file.tag} as applied, but its schema objects are missing.` });
      }
    }
  }

  return { files, trackerExists: hasTracker, inferred: infer, tracked, applied, pending, untrackedApplied, issues };
}

async function ensureTracker(client: SqlClient) {
  await client.unsafe(`create table if not exists public.${MIGRATION_TRACKER} (
    tag text primary key,
    checksum text not null,
    applied_at timestamptz not null default now()
  )`);
}

async function recordMigration(client: SqlClient, file: MigrationFile) {
  await client.unsafe(
    `insert into public.${MIGRATION_TRACKER} (tag, checksum)
     values ($1, $2)
     on conflict (tag) do update set checksum = excluded.checksum, applied_at = now()`,
    [file.tag, file.checksum],
  );
}

function wrapsOwnTransaction(sql: string) {
  return /^\s*begin\s*;/im.test(sql) && /(^|\n)\s*commit\s*;/im.test(sql);
}

async function executeSqlFile(client: SqlClient, file: MigrationFile) {
  // The existing numbered migrations have their own BEGIN/COMMIT. Future
  // Drizzle-generated files may not, so wrap those in a transaction here.
  const sql = wrapsOwnTransaction(file.sql) ? file.sql : `begin;\n${file.sql}\ncommit;`;
  await client.unsafe(sql);
}

async function databaseLooksEmptyForBootstrap(client: SqlClient) {
  const rows = await client<{ count: number }[]>`
    select count(*)::int as count
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
      and c.relname <> ${MIGRATION_TRACKER}
      and not exists (
        select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e'
      )
  `;
  return (rows[0]?.count ?? 0) === 0;
}

export type MigrationApplyResult = {
  appliedNow: string[];
  alreadyApplied: string[];
  inferredBaseline: string[];
  pending: string[];
  bootstrapApplied: boolean;
  localGrantsApplied: boolean;
  total: number;
};

/**
 * Apply pending migrations to a project-managed local database. The optional
 * auth/storage bootstrap and final grants are idempotent and only touch empty
 * or already project-shaped local databases. Remote databases are never passed
 * to this function.
 */
export async function applyLocalMigrations(options: {
  adminUrl: string;
  migrationsDir?: string;
  localGrants?: boolean;
  bootstrap?: boolean;
}): Promise<MigrationApplyResult> {
  const directory = options.migrationsDir ?? drizzleDir();
  const files = readMigrationFiles(directory);
  const client = createSqlClient(options.adminUrl, { max: 1, connectTimeoutSeconds: 8 });
  let locked = false;
  try {
    await client`select pg_advisory_lock(${MIGRATION_LOCK_ID}::bigint)`;
    locked = true;

    let bootstrapApplied = false;
    const authReady = await client`select to_regclass('auth.users') is not null as present`;
    if (!authReady[0]?.present) {
      if (!(await databaseLooksEmptyForBootstrap(client))) {
        throw new SetupError("This local database contains tables but is missing the local auth/storage bootstrap.", {
          hints: [
            "No tables were changed. The setup will not run compatibility SQL against an unrecognized database.",
            "Use a fresh project database, or inspect and migrate the database manually after taking a backup.",
          ],
        });
      }
      if (options.bootstrap !== false) {
        const bootstrapFile = path.join(directory, "local-bootstrap.sql");
        if (!existsSync(bootstrapFile)) throw new SetupError(`Local bootstrap SQL is missing: ${bootstrapFile}`);
        await client.unsafe(readFileSync(bootstrapFile, "utf8"));
        bootstrapApplied = true;
      }
    }

    await ensureTracker(client);
    let status = await inspectMigrations(client, files);
    if (status.issues.length > 0) {
      throw new SetupError("The local database schema is inconsistent with the Drizzle migration history.", {
        detail: status.issues.map(issue => `${issue.tag ? `[${issue.tag}] ` : ""}${issue.message}`).join("\n"),
        hints: [
          "No migration was applied. Take a backup and resolve the tracker/schema mismatch manually.",
          "Never delete migration files that have already been applied to a database you need to keep.",
        ],
      });
    }

    const inferredBaseline = [...status.untrackedApplied];
    for (const tag of status.untrackedApplied) {
      const file = files.find(candidate => candidate.tag === tag);
      if (file) await recordMigration(client, file);
    }

    const appliedNow: string[] = [];
    for (const tag of status.pending) {
      const file = files.find(candidate => candidate.tag === tag);
      if (!file) throw new SetupError(`Migration ${tag} disappeared from drizzle/ while migrations were running.`);
      try {
        await executeSqlFile(client, file);
        await recordMigration(client, file);
        appliedNow.push(tag);
      } catch (error) {
        if (error instanceof SetupError) throw error;
        throw new SetupError(`Database migration ${file.tag} failed.`, {
          detail: errorMessage(error),
          hints: [
            "No later migration was attempted. Fix the cause and rerun `npm run dev`.",
            "Existing data was not dropped. Restore from a backup if the migration partially changed objects, then retry.",
            "Do not edit an applied migration file; add a new migration instead.",
          ],
        });
      }
    }

    let localGrantsApplied = false;
    if (options.localGrants !== false) {
      const grantsFile = path.join(directory, "local-grants.sql");
      if (!existsSync(grantsFile)) throw new SetupError(`Local grants SQL is missing: ${grantsFile}`);
      try {
        await client.unsafe(readFileSync(grantsFile, "utf8"));
        localGrantsApplied = true;
      } catch (error) {
        throw new SetupError("Local database grants and triggers could not be applied.", {
          detail: errorMessage(error),
          hints: [
            "Confirm the project roles ossd_app and ossd_server exist in this managed cluster.",
            "No application tables or data were dropped by this step.",
          ],
        });
      }
    }

    status = await inspectMigrations(client, files);
    if (status.issues.length > 0 || status.pending.length > 0) {
      throw new SetupError("Migrations finished, but the database schema still does not match the migration history.", {
        detail: [
          ...status.issues.map(issue => `${issue.tag ? `[${issue.tag}] ` : ""}${issue.message}`),
          ...status.pending.map(tag => `Still pending: ${tag}`),
        ].join("\n"),
      });
    }
    return {
      appliedNow,
      alreadyApplied: status.applied.filter(tag => !appliedNow.includes(tag) && !inferredBaseline.includes(tag)),
      inferredBaseline,
      pending: status.pending,
      bootstrapApplied,
      localGrantsApplied,
      total: files.length,
    };
  } catch (error) {
    if (locked) {
      try { await client.unsafe("rollback"); } catch { /* no open transaction */ }
    }
    if (error instanceof SetupError) throw error;
    throw new SetupError("Could not apply database migrations.", {
      detail: errorMessage(error),
      hints: ["Check that PostgreSQL is running and that the managed database credentials are current."],
    });
  } finally {
    await closeSql(client);
  }
}

export function migrationSummary(result: MigrationApplyResult) {
  if (result.appliedNow.length > 0) {
    const extras: string[] = [];
    if (result.bootstrapApplied) extras.push("local compatibility bootstrap applied");
    if (result.inferredBaseline.length > 0) extras.push(`${result.inferredBaseline.length} existing migration(s) adopted`);
    return `${result.appliedNow.length} migration(s) applied${extras.length ? `; ${extras.join("; ")}` : ""}`;
  }
  if (result.inferredBaseline.length > 0) return `migrations verified (${result.total} total; existing schema adopted)`;
  return `up to date (${result.total} migrations)`;
}

// Cached so both migration inspection and schema verification describe the same files.
export function currentMigrationFiles() {
  return readMigrationFiles();
}

async function main() {
  // The full CLI lives in scripts/migrate-database.ts's main below; this guard
  // is kept close to the migration implementation so `tsx scripts/migrate-database.ts`
  // works directly as well as through npm run db:migrate.
  const { runMigrateCli } = await import("./lib/migrate-cli");
  await runMigrateCli(process.argv.slice(2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    process.stderr.write(`\n✗ ${errorMessage(error)}\n`);
    if (error instanceof SetupError) {
      for (const hint of error.hints) process.stderr.write(`  • ${hint}\n`);
    }
    process.exitCode = 1;
  });
}
