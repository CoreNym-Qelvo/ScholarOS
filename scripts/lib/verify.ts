import { randomUUID } from "node:crypto";
import {
  FORCED_RLS_TABLES,
  LOCAL_APP_USER,
  LOCAL_RLS_ROLE,
  REQUIRED_AUTH_TABLES,
  REQUIRED_INDEXES,
  REQUIRED_TABLES,
  RLS_ENABLED_TABLES,
  TABLE_POLICIES,
} from "./constants";
import { SetupError, errorMessage } from "./errors";
import { inspectMigrations, readMigrationFiles, type MigrationStatus } from "../migrate-database";
import { closeSql, createSqlClient, quoteLiteral, type SqlClient } from "./sql";

export type VerificationCheck = {
  name: string;
  ok: boolean;
  detail: string;
};

export type VerificationReport = {
  ok: boolean;
  checks: VerificationCheck[];
  issues: string[];
  migrations?: MigrationStatus;
};

type TableRow = {
  relname: string;
  relrowsecurity: boolean;
  relforcerowsecurity: boolean;
};

type CatalogOptions = {
  local: boolean;
  checkMigrations?: boolean;
  migrationFiles?: ReturnType<typeof readMigrationFiles>;
  /** Set when the connection may be a restricted read-only role. */
  readOnly?: boolean;
};

function addIssue(issues: string[], message: string) {
  if (!issues.includes(message)) issues.push(message);
}

function sqlIn(values: readonly string[]) {
  return values.map(value => quoteLiteral(value)).join(", ");
}

async function inspectTables(client: SqlClient): Promise<TableRow[]> {
  return await client.unsafe(`
    select c.relname, c.relrowsecurity, c.relforcerowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r','p') and c.relname in (${sqlIn(REQUIRED_TABLES)})
  `) as unknown as TableRow[];
}

export async function verifyCatalog(client: SqlClient, options: CatalogOptions): Promise<VerificationReport> {
  const checks: VerificationCheck[] = [];
  const issues: string[] = [];
  const migrationFiles = options.migrationFiles ?? readMigrationFiles();

  // Tables and auth/storage compatibility objects.
  const tables = await inspectTables(client);
  const tableMap = new Map(tables.map(table => [table.relname, table]));
  const missingTables = REQUIRED_TABLES.filter(table => !tableMap.has(table));
  // Query the catalogs instead of to_regclass() here: a restricted
  // application role intentionally has no USAGE on the storage schema, and
  // to_regclass('storage.buckets') would raise a permission error.
  const authRows = await client.unsafe(`
    select required.name as name, exists (
      select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = split_part(required.name, '.', 1) and c.relname = split_part(required.name, '.', 2)
        and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
    ) as present
    from unnest(array[${REQUIRED_AUTH_TABLES.map(quoteLiteral).join(",")}]::text[]) as required(name)
  `) as unknown as Array<{ name: string; present: boolean }>;
  const missingAuth = authRows.filter(row => !row.present).map(row => row.name);
  if (missingTables.length > 0) for (const table of missingTables) addIssue(issues, `Missing table: public.${table}`);
  if (missingAuth.length > 0) for (const table of missingAuth) addIssue(issues, `Missing table: ${table}`);
  checks.push({
    name: "Database tables",
    ok: missingTables.length === 0 && missingAuth.length === 0,
    detail: missingTables.length + missingAuth.length === 0
      ? `${REQUIRED_TABLES.length} project tables and the local auth/storage compatibility tables are present`
      : `missing ${[...missingTables.map(table => `public.${table}`), ...missingAuth].join(", ")}`,
  });

  // Indexes.
  const indexRows = await client.unsafe(`
    select indexname from pg_indexes where schemaname = 'public' and indexname in (${sqlIn(REQUIRED_INDEXES)})
  `) as unknown as Array<{ indexname: string }>;
  const indexes = new Set(indexRows.map(row => row.indexname));
  const missingIndexes = REQUIRED_INDEXES.filter(index => !indexes.has(index));
  if (missingIndexes.length > 0) for (const index of missingIndexes) addIssue(issues, `Missing index: public.${index}`);
  checks.push({
    name: "Indexes",
    ok: missingIndexes.length === 0,
    detail: missingIndexes.length === 0
      ? `${REQUIRED_INDEXES.length} required indexes are present`
      : `missing ${missingIndexes.join(", ")}`,
  });

  // RLS flags and policies.
  const rlsProblems: string[] = [];
  for (const table of RLS_ENABLED_TABLES) {
    const row = tableMap.get(table);
    if (!row) continue;
    if (!row.relrowsecurity) rlsProblems.push(`public.${table} does not have row level security enabled`);
    if ((FORCED_RLS_TABLES as readonly string[]).includes(table) && !row.relforcerowsecurity) {
      rlsProblems.push(`public.${table} does not force row level security`);
    }
  }
  const policyRows = await client.unsafe(`
    select tablename, policyname from pg_policies where schemaname = 'public' and tablename in (${sqlIn(RLS_ENABLED_TABLES)})
  `) as unknown as Array<{ tablename: string; policyname: string }>;
  for (const table of RLS_ENABLED_TABLES) {
    const expected = TABLE_POLICIES[table];
    if (!policyRows.some(row => row.tablename === table && row.policyname === expected)) {
      rlsProblems.push(`policy ${expected} is missing on public.${table}`);
    }
  }
  for (const problem of rlsProblems) addIssue(issues, problem);
  checks.push({
    name: "Row-level security",
    ok: rlsProblems.length === 0,
    detail: rlsProblems.length === 0
      ? `${RLS_ENABLED_TABLES.length} tables have RLS-enabled policies (${FORCED_RLS_TABLES.length} forced)`
      : rlsProblems.slice(0, 3).join("; ") + (rlsProblems.length > 3 ? `; and ${rlsProblems.length - 3} more` : ""),
  });

  // pgvector extension, schema and vector column.
  const extension = await client.unsafe(`
    select e.extversion, n.nspname as schema
    from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'vector'
  `) as unknown as Array<{ extversion: string; schema: string }>;
  const vectorColumn = await client.unsafe(`
    select t.typname, tn.nspname as type_schema, a.atttypmod
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_type t on t.oid = a.atttypid
    left join pg_namespace tn on tn.oid = t.typnamespace
    where n.nspname = 'public' and c.relname = 'document_chunks' and a.attname = 'embedding' and not a.attisdropped
  `) as unknown as Array<{ typname: string | null; type_schema: string | null; atttypmod: number }>;
  const ext = extension[0];
  const column = vectorColumn[0];
  const vectorProblems: string[] = [];
  if (!ext) vectorProblems.push("the vector extension is not enabled");
  else if (ext.schema !== "extensions") vectorProblems.push(`the vector extension is installed in schema ${ext.schema} instead of extensions`);
  if (!column) vectorProblems.push("public.document_chunks.embedding is missing");
  else if (column.typname !== "vector" || column.type_schema !== "extensions" || column.atttypmod !== 1536) {
    vectorProblems.push(`public.document_chunks.embedding is ${column.type_schema ?? "?"}.${column.typname ?? "?"}(${column.atttypmod}), expected extensions.vector(1536)`);
  }
  for (const problem of vectorProblems) addIssue(issues, `pgvector: ${problem}`);
  checks.push({
    name: "pgvector",
    ok: vectorProblems.length === 0,
    detail: vectorProblems.length === 0
      ? `vector ${ext!.extversion} in schema extensions; document_chunks.embedding is vector(1536)`
      : vectorProblems.join("; "),
  });

  // Project roles and grants (only meaningful for the local compatibility mode).
  if (options.local) {
    const roleProblems: string[] = [];
    const roles = await client.unsafe(`
      select rolname, rolsuper, rolinherit, rolcanlogin, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication
      from pg_roles where rolname in (${sqlIn([LOCAL_RLS_ROLE, LOCAL_APP_USER])})
    `) as unknown as Array<Record<string, boolean | string>>;
    const app = roles.find(role => role.rolname === LOCAL_RLS_ROLE);
    const login = roles.find(role => role.rolname === LOCAL_APP_USER);
    if (!app) roleProblems.push(`role ${LOCAL_RLS_ROLE} is missing`);
    else if (app.rolsuper || app.rolinherit || app.rolcanlogin || app.rolbypassrls) roleProblems.push(`${LOCAL_RLS_ROLE} has unexpected privileges`);
    if (!login) roleProblems.push(`role ${LOCAL_APP_USER} is missing`);
    else if (login.rolsuper || login.rolinherit || !login.rolcanlogin || login.rolbypassrls || login.rolcreatedb || login.rolcreaterole) {
      roleProblems.push(`${LOCAL_APP_USER} attributes are not the restricted login role`);
    }
    if (app && login) {
      const membership = await client.unsafe(`
        select m.inherit_option from pg_auth_members m
        join pg_roles granted on granted.oid = m.roleid join pg_roles member on member.oid = m.member
        where granted.rolname = ${quoteLiteral(LOCAL_RLS_ROLE)} and member.rolname = ${quoteLiteral(LOCAL_APP_USER)}
      `) as unknown as Array<{ inherit_option: boolean }>;
      if (membership.length === 0) roleProblems.push(`${LOCAL_APP_USER} is not a member of ${LOCAL_RLS_ROLE}`);
      else if (membership[0].inherit_option) roleProblems.push(`${LOCAL_RLS_ROLE} membership must use INHERIT FALSE`);
      try {
        const grants = await client.unsafe(`
          select has_schema_privilege('${LOCAL_RLS_ROLE}', 'public', 'USAGE') as public_usage,
                 has_schema_privilege('${LOCAL_RLS_ROLE}', 'auth', 'USAGE') as auth_usage,
                 has_table_privilege('${LOCAL_RLS_ROLE}', 'public.courses', 'SELECT,INSERT,UPDATE,DELETE') as courses_rw,
                 has_table_privilege('${LOCAL_RLS_ROLE}', 'public.audit_log', 'UPDATE') as audit_update,
                 has_table_privilege('${LOCAL_RLS_ROLE}', 'public.audit_log', 'DELETE') as audit_delete,
                 has_table_privilege('${LOCAL_RLS_ROLE}', 'public.file_cleanup', 'SELECT') as cleanup_select,
                 has_table_privilege('${LOCAL_APP_USER}', 'auth.users', 'SELECT') as auth_users_select
        `) as unknown as Array<Record<string, boolean>>;
        const row = grants[0];
        if (!row?.public_usage || !row?.auth_usage) roleProblems.push(`${LOCAL_RLS_ROLE} is missing schema usage grants`);
        if (!row?.courses_rw) roleProblems.push(`${LOCAL_RLS_ROLE} is missing project table grants`);
        if (row?.audit_update || row?.audit_delete) roleProblems.push(`${LOCAL_RLS_ROLE} can modify or delete audit_log`);
        if (row?.cleanup_select) roleProblems.push(`${LOCAL_RLS_ROLE} must not read file_cleanup directly`);
        if (!row?.auth_users_select) roleProblems.push(`${LOCAL_APP_USER} is missing its local auth table grants`);
      } catch (error) {
        roleProblems.push(`privilege checks failed: ${errorMessage(error)}`);
      }
    }
    for (const problem of roleProblems) addIssue(issues, problem);
    checks.push({
      name: "Application roles",
      ok: roleProblems.length === 0,
      detail: roleProblems.length === 0
        ? `${LOCAL_APP_USER} logs in, assumes ${LOCAL_RLS_ROLE} without inheriting it, and has the expected grants`
        : roleProblems.slice(0, 3).join("; "),
    });
  }

  // Migration history.
  let migrations: MigrationStatus | undefined;
  if (options.checkMigrations !== false) {
    try {
      migrations = await inspectMigrations(client, migrationFiles, { allowTrackerReadFailure: options.readOnly === true });
      for (const issue of migrations.issues) addIssue(issues, `${issue.tag ? `[${issue.tag}] ` : ""}${issue.message}`);
      for (const tag of migrations.pending) addIssue(issues, `Migration pending: ${tag}`);
      checks.push({
        name: "Migration history",
        ok: migrations.issues.length === 0 && migrations.pending.length === 0,
        detail: migrations.issues.length > 0 || migrations.pending.length > 0
          ? `${migrations.issues.length} history issue(s), ${migrations.pending.length} pending migration(s)`
          : `${migrations.applied.length} migrations tracked${migrations.inferred ? " (inferred from the existing schema)" : ""}`,
      });
    } catch (error) {
      addIssue(issues, `Could not inspect migration history: ${errorMessage(error)}`);
      checks.push({ name: "Migration history", ok: false, detail: "could not inspect migration history" });
    }
  }

  return { ok: issues.length === 0, checks, issues, migrations };
}

/**
 * Exercise the application's RLS mechanism with a read-only query: assume
 * ossd_app and a random JWT subject, then count courses. No rows are changed.
 */
export async function verifyRlsBehavior(appClient: SqlClient): Promise<VerificationCheck> {
  const subject = randomUUID();
  try {
    const count = await appClient.begin(async tx => {
      await tx.unsafe(`set local role ${LOCAL_RLS_ROLE}`);
      await tx`select set_config('request.jwt.claim.sub', ${subject}, true)`;
      const rows = await tx<{ count: number }[]>`select count(*)::int as count from public.courses`;
      return rows[0]?.count ?? -1;
    });
    if (count !== 0) {
      return { name: "RLS behavior", ok: false, detail: `a random JWT subject could read ${count} course row(s)` };
    }
    return { name: "RLS behavior", ok: true, detail: `read-only query as ${LOCAL_RLS_ROLE} with a random subject returned no rows` };
  } catch (error) {
    return { name: "RLS behavior", ok: false, detail: errorMessage(error) };
  }
}

export type LocalVerificationOptions = {
  adminUrl: string;
  appUrl: string;
  migrationFiles?: ReturnType<typeof readMigrationFiles>;
};

export async function verifyLocalDatabase(options: LocalVerificationOptions): Promise<VerificationReport> {
  let admin: SqlClient | undefined;
  let app: SqlClient | undefined;
  try {
    admin = createSqlClient(options.adminUrl, { max: 1, connectTimeoutSeconds: 6 });
    const report = await verifyCatalog(admin, { local: true, checkMigrations: true, migrationFiles: options.migrationFiles });
    app = createSqlClient(options.appUrl, { max: 1, connectTimeoutSeconds: 6 });
    const rls = await verifyRlsBehavior(app);
    report.checks.push(rls);
    if (!rls.ok) {
      report.issues.push(`RLS behavior: ${rls.detail}`);
      report.ok = false;
    }
    return report;
  } finally {
    if (app) await closeSql(app);
    if (admin) await closeSql(admin);
  }
}

export type ReadOnlyVerificationOptions = {
  databaseUrl: string;
  localRoleChecks?: boolean;
  checkMigrations?: boolean;
  checkRlsBehavior?: boolean;
};

/** Read-only verification used for custom local connections and hosted databases. */
export async function verifyReadOnlyDatabase(options: ReadOnlyVerificationOptions): Promise<VerificationReport> {
  let client: SqlClient | undefined;
  try {
    client = createSqlClient(options.databaseUrl, { max: 1, connectTimeoutSeconds: 8 });
    const report = await verifyCatalog(client, {
      local: options.localRoleChecks === true,
      checkMigrations: options.checkMigrations !== false,
      readOnly: true,
    });
    if (options.checkRlsBehavior) {
      const rls = await verifyRlsBehavior(client);
      report.checks.push(rls);
      if (!rls.ok) {
        report.issues.push(`RLS behavior: ${rls.detail}`);
        report.ok = false;
      }
    }
    return report;
  } finally {
    if (client) await closeSql(client);
  }
}

export function verificationSummary(report: VerificationReport) {
  if (report.ok) return "all database, pgvector, migration and RLS checks passed";
  return `${report.issues.length} issue(s): ${report.issues.slice(0, 2).join("; ")}${report.issues.length > 2 ? "; …" : ""}`;
}

export function requireVerification(report: VerificationReport, context = "database") {
  if (report.ok) return;
  throw new SetupError(`The ${context} did not pass verification.`, {
    detail: report.issues.map(issue => `- ${issue}`).join("\n"),
    hints: [
      "No application server was started because the database is not ready for use.",
      "Run `npm run db:status` for a read-only report and follow the hints for the failed check.",
      "Existing data was not deleted. If the schema belongs to an incompatible database, use a fresh project-managed database or migrate it manually after a backup.",
    ],
  });
}
