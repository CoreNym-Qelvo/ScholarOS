import {
  LOCAL_ADMIN_DATABASE,
  LOCAL_APP_USER,
  LOCAL_RLS_ROLE,
} from "./lib/constants";
import type { ManagedEngine } from "./lib/engines";
import { SetupError, errorMessage } from "./lib/errors";
import {
  closeSql,
  createSqlClient,
  quoteIdent,
  quoteLiteral,
  type SqlClient,
} from "./lib/sql";

export type ConfigureResult = {
  databaseExisted: boolean;
  databaseCreated: boolean;
  rolesCreated: string[];
  rolesAdjusted: string[];
  membershipGranted: boolean;
  appPasswordReset: boolean;
};

type RoleRow = {
  rolname: string;
  rolsuper: boolean;
  rolinherit: boolean;
  rolcanlogin: boolean;
  rolbypassrls: boolean;
  rolcreatedb: boolean;
  rolcreaterole: boolean;
  rolreplication: boolean;
};

const SAFE_ROLE_EXPECTATIONS: Record<string, { login: boolean; inherit: boolean; bypassrls: boolean; superuser: boolean; createdb: boolean; createrole: boolean; replication: boolean }> = {
  [LOCAL_RLS_ROLE]: { login: false, inherit: false, bypassrls: false, superuser: false, createdb: false, createrole: false, replication: false },
  [LOCAL_APP_USER]: { login: true, inherit: false, bypassrls: false, superuser: false, createdb: false, createrole: false, replication: false },
};

function roleNeedsAdjustment(role: RoleRow) {
  const expected = SAFE_ROLE_EXPECTATIONS[role.rolname];
  if (!expected) return false;
  return role.rolsuper !== expected.superuser ||
    role.rolinherit !== expected.inherit ||
    role.rolcanlogin !== expected.login ||
    role.rolbypassrls !== expected.bypassrls ||
    role.rolcreatedb !== expected.createdb ||
    role.rolcreaterole !== expected.createrole ||
    role.rolreplication !== expected.replication;
}

function roleAttributesSql(role: string) {
  const expected = SAFE_ROLE_EXPECTATIONS[role];
  return [
    expected.login ? "LOGIN" : "NOLOGIN",
    expected.inherit ? "INHERIT" : "NOINHERIT",
    expected.superuser ? "SUPERUSER" : "NOSUPERUSER",
    expected.createdb ? "CREATEDB" : "NOCREATEDB",
    expected.createrole ? "CREATEROLE" : "NOCREATEROLE",
    expected.replication ? "REPLICATION" : "NOREPLICATION",
    expected.bypassrls ? "BYPASSRLS" : "NOBYPASSRLS",
  ].join(" ");
}

async function setRolePassword(client: SqlClient, role: string, password: string) {
  await client.unsafe(`ALTER ROLE ${quoteIdent(role)} WITH LOGIN PASSWORD ${quoteLiteral(password)}`);
}

/**
 * Configure the project database/user inside a managed local PostgreSQL
 * cluster. This never drops or truncates anything: missing objects are created,
 * existing data and existing database settings are left in place. The only
 * in-place change to an existing object is tightening role attributes and
 * (when the stored application login cannot connect) restoring the password of
 * the project's own ossd_server role.
 */
export async function configureManagedDatabase(engine: ManagedEngine): Promise<ConfigureResult> {
  const result: ConfigureResult = {
    databaseExisted: false,
    databaseCreated: false,
    rolesCreated: [],
    rolesAdjusted: [],
    membershipGranted: false,
    appPasswordReset: false,
  };
  let maintenance: SqlClient | undefined;
  let target: SqlClient | undefined;
  try {
    maintenance = createSqlClient(engine.adminUrl, { max: 1, connectTimeoutSeconds: 8 });
    if (engine.kind !== "docker") {
      // Docker publishes the port only on loopback (checked by its engine).
      // Native/legacy/pg0 servers must explicitly listen on loopback only.
      const listenRows = await maintenance<{ listen_addresses: string }[]>`show listen_addresses`;
      const addresses = String(listenRows[0]?.listen_addresses ?? "")
        .split(",").map(address => address.trim()).filter(Boolean);
      const unsafe = addresses.filter(address => !["127.0.0.1", "localhost", "::1"].includes(address));
      if (unsafe.length > 0) {
        throw new SetupError("The project PostgreSQL server is configured to listen on a non-loopback address.", {
          detail: `listen_addresses=${addresses.join(",")}`,
          hints: [
            "Set listen_addresses = '127.0.0.1' in the project server's postgresql.conf and restart it.",
            "No database objects were changed. Local development databases must never be exposed to the network.",
          ],
        });
      }
    }
    const roles = await maintenance<RoleRow[]>`
      select rolname, rolsuper, rolinherit, rolcanlogin, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication
      from pg_roles where rolname in (${LOCAL_RLS_ROLE}, ${LOCAL_APP_USER})
    `;
    let appRole = roles.find(role => role.rolname === LOCAL_RLS_ROLE);
    let serverRole = roles.find(role => role.rolname === LOCAL_APP_USER);

    if (!appRole) {
      await maintenance.unsafe(`CREATE ROLE ${quoteIdent(LOCAL_RLS_ROLE)} ${roleAttributesSql(LOCAL_RLS_ROLE)}`);
      result.rolesCreated.push(LOCAL_RLS_ROLE);
    } else if (roleNeedsAdjustment(appRole)) {
      await maintenance.unsafe(`ALTER ROLE ${quoteIdent(LOCAL_RLS_ROLE)} WITH ${roleAttributesSql(LOCAL_RLS_ROLE)}`);
      result.rolesAdjusted.push(LOCAL_RLS_ROLE);
    }

    if (!serverRole) {
      await maintenance.unsafe(`CREATE ROLE ${quoteIdent(LOCAL_APP_USER)} ${roleAttributesSql(LOCAL_APP_USER)} PASSWORD ${quoteLiteral(engine.appPassword)}`);
      result.rolesCreated.push(LOCAL_APP_USER);
    } else if (roleNeedsAdjustment(serverRole)) {
      await maintenance.unsafe(`ALTER ROLE ${quoteIdent(LOCAL_APP_USER)} WITH ${roleAttributesSql(LOCAL_APP_USER)}`);
      result.rolesAdjusted.push(LOCAL_APP_USER);
    }

    const membership = await maintenance`
      select 1 from pg_auth_members m
      join pg_roles granted on granted.oid = m.roleid
      join pg_roles member on member.oid = m.member
      where granted.rolname = ${LOCAL_RLS_ROLE} and member.rolname = ${LOCAL_APP_USER}
      limit 1
    `;
    if (membership.length === 0 || appRole || serverRole) {
      // Re-granting is idempotent and also normalizes INHERIT FALSE on an
      // existing membership. PG16+ supports the INHERIT option.
      await maintenance.unsafe(`GRANT ${quoteIdent(LOCAL_RLS_ROLE)} TO ${quoteIdent(LOCAL_APP_USER)} WITH INHERIT FALSE`);
      result.membershipGranted = true;
    }

    const existingDatabase = await maintenance`select 1 from pg_database where datname = ${engine.database}`;
    result.databaseExisted = existingDatabase.length > 0;
    if (!result.databaseExisted) {
      // Database names are validated state values; quoteIdent adds a second layer.
      await maintenance.unsafe(`CREATE DATABASE ${quoteIdent(engine.database)}`);
      result.databaseCreated = true;
    }
    await closeSql(maintenance);
    maintenance = undefined;

    target = createSqlClient(engine.adminTargetUrl, { max: 1, connectTimeoutSeconds: 8 });
    // Make sure the login database connection works. The first check may fail
    // with 28P01 when env state was restored from a different source; in that
    // case rotate only the project's ossd_server role to the configured password.
    let appCheck = await checkAppLogin(engine);
    if (!appCheck.ok && (appCheck.code === "28P01" || appCheck.code === "28000")) {
      await setRolePassword(target, LOCAL_APP_USER, engine.appPassword);
      result.appPasswordReset = true;
      appCheck = await checkAppLogin(engine);
    }
    if (!appCheck.ok) {
      throw new SetupError("The project database user could not connect after configuration.", {
        detail: appCheck.error,
        hints: [
          "Check PostgreSQL's pg_hba.conf for the local loopback connection and confirm the OSSD Hub managed instance is the one listening on this port.",
          "Do not change credentials of unrelated databases. Managed project database files live under the OSSD Hub data directory.",
        ],
      });
    }
    engine.markConfigured();
  } catch (error) {
    if (error instanceof SetupError) throw error;
    throw new SetupError("Could not configure the local project database.", {
      detail: errorMessage(error),
      hints: [
        "Check that the PostgreSQL service is still running and that the OSSD Hub data directory is readable and writable.",
        "The setup never drops or overwrites a database. Run `npm run db:status` for a read-only diagnosis.",
      ],
    });
  } finally {
    if (maintenance) await closeSql(maintenance);
    if (target) await closeSql(target);
  }
  return result;
}

async function checkAppLogin(engine: ManagedEngine) {
  const client = createSqlClient(engine.appUrl, { max: 1, connectTimeoutSeconds: 5 });
  try {
    await client`select 1`;
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, error: errorMessage(error), code: (error as { code?: string }).code };
  } finally {
    await closeSql(client);
  }
}

/** Read-only pgvector inspection for databases this tool must not modify. */
export async function inspectPgvector(databaseUrl: string) {
  const client = createSqlClient(databaseUrl, { max: 1, connectTimeoutSeconds: 8 });
  try {
    const rows = await client<{ extversion: string; schema: string }[]>`
      select e.extversion, n.nspname as schema
      from pg_extension e join pg_namespace n on n.oid = e.extnamespace
      where e.extname = 'vector'
    `;
    return rows[0] ?? null;
  } finally {
    await closeSql(client);
  }
}

export type PgvectorResult = {
  version: string;
  schema: string;
  created: boolean;
  createdSchema: boolean;
};

export async function installedPgvector(engine: ManagedEngine) {
  const client = createSqlClient(engine.adminTargetUrl, { max: 1, connectTimeoutSeconds: 6 });
  try {
    const rows = await client<{ extversion: string; schema: string }[]>`
      select e.extversion, n.nspname as schema
      from pg_extension e join pg_namespace n on n.oid = e.extnamespace
      where e.extname = 'vector'
    `;
    return rows[0] ?? null;
  } finally {
    await closeSql(client);
  }
}

/**
 * Enable pgvector in the project's local database. The extension is always
 * placed in the `extensions` schema, as the numbered migrations expect.
 */
export async function ensurePgvector(engine: ManagedEngine): Promise<PgvectorResult> {
  let client: SqlClient | undefined;
  try {
    client = createSqlClient(engine.adminTargetUrl, { max: 1, connectTimeoutSeconds: 8 });
    const current = await client<{ extversion: string; schema: string }[]>`
      select e.extversion, n.nspname as schema
      from pg_extension e join pg_namespace n on n.oid = e.extnamespace
      where e.extname = 'vector'
    `;
    if (current[0]) {
      if (current[0].schema !== "extensions") {
        throw new SetupError(`The vector extension is installed in schema "${current[0].schema}" instead of "extensions".`, {
          hints: [
            "The OSSD Hub schema expects extensions.vector(1536). Moving or reinstalling an extension can affect other objects in this database.",
            "No change was made. Use a fresh project-managed database, or carefully relocate the extension manually after making a backup.",
          ],
        });
      }
      return { version: current[0].extversion, schema: current[0].schema, created: false, createdSchema: false };
    }

    const available = await client<{ default_version: string }[]>`
      select default_version from pg_available_extensions where name = 'vector'
    `;
    if (!available[0]) {
      throw new SetupError("pgvector is not available in this PostgreSQL server.", {
        hints: [
          "Docker and pg0 runs include pgvector automatically; if one of those engines is active, its installation may be incomplete.",
          "For a system PostgreSQL installation, install pgvector for the same major version and rerun `npm run dev`.",
          "Alternatively use an engine that bundles pgvector: Docker Compose (pgvector/pgvector:0.8.7-pg18) or the per-user pg0 runtime.",
        ],
      });
    }

    const schema = await client`select 1 from pg_namespace where nspname = 'extensions'`;
    const createdSchema = schema.length === 0;
    if (createdSchema) await client.unsafe("CREATE SCHEMA IF NOT EXISTS extensions");
    await client.unsafe("CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions");
    const installed = await client<{ extversion: string; schema: string }[]>`
      select e.extversion, n.nspname as schema
      from pg_extension e join pg_namespace n on n.oid = e.extnamespace
      where e.extname = 'vector'
    `;
    if (!installed[0] || installed[0].schema !== "extensions") {
      throw new SetupError("pgvector was reported as available but could not be enabled in the extensions schema.", {
        hints: ["Check the PostgreSQL log for the CREATE EXTENSION error and the permissions of the managed admin user."],
      });
    }
    return { version: installed[0].extversion, schema: installed[0].schema, created: true, createdSchema };
  } catch (error) {
    if (error instanceof SetupError) throw error;
    throw new SetupError("Could not enable the pgvector extension.", {
      detail: errorMessage(error),
      hints: [
        "Check the PostgreSQL log for the exact CREATE EXTENSION error.",
        "No application tables were modified by this step.",
      ],
    });
  } finally {
    if (client) await closeSql(client);
  }
}
