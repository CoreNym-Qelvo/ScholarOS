# Zero-configuration development environment

`npm run dev` checks the machine, reuses or provisions a project-local PostgreSQL + pgvector database, writes only the settings it owns, runs pending migrations, verifies schema/RLS, and finally starts Next.js. No prior PostgreSQL, Docker, Homebrew, database user, database, password or migration step is required.

## Quick reference

```bash
npm run dev                    # full setup, then Next.js on http://localhost:3000
npm run dev -- --setup-only    # setup + verification, no Next.js
npm run dev -- --port 3001     # Next.js on another port
npm run dev -- --debug         # include stack traces in errors
npm run db:status              # read-only report; never starts or changes services
npm run db:migrate             # apply/verify local migrations
npm run db:start               # start the managed database only
npm run db:stop                # stop the managed database; data is retained
```

The launcher (`scripts/dev.mjs`) checks Node.js, runs `npm install --include=dev` when `node_modules` is missing and then starts `scripts/dev-setup.ts` through `tsx`. `npm run dev:next` skips the database setup and only starts Next.js.

Node.js **>= 22.16** is required. The setup refuses to continue if the process cannot bind the selected Next.js port, so it never reports readiness for a server that is not actually listening.

## Supported systems

| OS | Detection | Provisioning paths |
| --- | --- | --- |
| Windows 10/11 | Version/build, x64/ARM64 | Docker Compose, installed PostgreSQL 16+, pg0 (x64) |
| macOS | Version, Intel/Apple Silicon | Docker Compose, installed PostgreSQL 16+, pg0 (x64/ARM64) |
| Linux | `/etc/os-release`, glibc/musl, WSL marker, x64/ARM64 | Docker Compose, installed PostgreSQL 16+, pg0 (glibc 2.35+ or Alpine/musl) |

The setup also reports available package managers (`winget`, `choco`, `scoop`, `brew`, `apt-get`, `dnf`, `yum`, `pacman`, `zypper`, `apk`), whether the session is elevated/root, and whether Docker and Docker Compose are ready. Package managers are never invoked silently: the native path uses a pinned pg0 release, so it works without administrator rights and does not modify system packages. If no path is usable, the error includes OS-specific Docker/Homebrew/apt/dnf guidance.

PostgreSQL refuses to run as root on Linux. Use a regular user for the native/pg0 paths, or use Docker. pg0 has no published build for Windows ARM64.

### Engine order

1. **Reuse an existing configured or managed database first.** A managed database with data is never replaced by a newly installed engine.
2. **Docker Compose** (`docker-compose.yml`, image `pgvector/pgvector:0.8.7-pg18`). Data lives in the Compose project's named volume and the published port is always bound to `127.0.0.1`. The image is pulled on first use.
3. **Installed PostgreSQL 16+** whose `pg_config` reports `vector.control`. OSSD Hub creates its own cluster under its managed directory and its own port; it does not change the system service or system databases.
4. **pg0** (`hindsightai/pg0`, MIT, pinned release `0.18.1`). The single binary bundles PostgreSQL 18.7 and pgvector into a user-level directory. Downloads use the GitHub release URL and the SHA-256 digest published with that release; a download is only made usable after its size and SHA-256 match. It is installed under the user profile, requires no admin rights and is not put on the system PATH.
5. Otherwise the command fails with explicit alternatives (install/start Docker Desktop or Docker Engine + Compose, install PostgreSQL 16+ with pgvector, or run as a non-root user).

Engine preference for provisioning a new database can be set with `OSSD_PG_ENGINE=docker|native|pg0|legacy`. If the preferred engine has no state yet, an existing active/managed database is still reused rather than abandoned. `legacy` never installs anything: it only reuses an existing legacy managed directory.

The legacy Windows layout `%LOCALAPPDATA%\OSSDHub\PostgreSQL` (created by earlier OSSD Hub versions) is detected and reused as the `legacy` engine. Its data directory, `admin.pw` and `app.env` are read, never overwritten by the setup.

## Modes and precedence

| Effective configuration | Mode | Database output |
| --- | --- | --- |
| Any of `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or `VERCEL` is non-empty | Hosted/Supabase | Requires all three Supabase keys plus `DATABASE_URL`. Never installs/configures/migrates automatically; database and pgvector are checked read-only. |
| No Supabase/Vercel keys, no `DATABASE_URL`, no local opt-out | Zero-config local | Reuses a managed database or provisions one of the engines above. |
| Loopback `DATABASE_URL` with `OSSD_LOCAL_POSTGRES=1` | Local (explicit) | Managed if it matches a managed engine (started/configured/migrated); otherwise verified read-only. |
| Loopback `DATABASE_URL` with no local flag | Local (inferred) | Same as above. Missing local-mode flags are added for the run and, when the URL came from a development env file, appended to the managed block. |
| `DATABASE_URL` on a non-loopback host without Supabase keys | Invalid | Refused. Automatic setup never provisions or migrates remote databases. |
| `OSSD_LOCAL_POSTGRES=0` with no `DATABASE_URL` (or `OSSD_DEV_DATABASE=sqlite`) | SQLite | No PostgreSQL work. The app stores data under `.cache/ossd/`. |
| `OSSD_DEV_DATABASE=postgres` | Local | Forces local PostgreSQL even if `OSSD_LOCAL_POSTGRES=0` is present; the user's env line is not rewritten. |

Partial or conflicting configuration (for example a Supabase URL without keys, `OSSD_LOCAL_POSTGRES=1` together with Supabase keys, a local URL with a query string, a non-`ossd_server` user, or `DATABASE_URL` plus `OSSD_DEV_DATABASE=sqlite`) is reported as a configuration error before anything is installed or changed.

The runtime requirements mirror `src/server/config.ts`: local PostgreSQL mode requires a loopback host (`127.0.0.1` or `localhost`), the `ossd_server` login, a password, a database name and no query string/fragment. Everything else is left to Supabase/cloud mode.

### Environment files

Development setup reads the same files as Next.js in development, with shell variables taking precedence over files:

1. `.env.development.local` (highest)
2. `.env.local`
3. `.env.development`
4. `.env` (lowest)

`.env.production*` files are never read by the development setup. Unrelated variables are passed through unchanged.

Only these variables are written by the setup, inside a marked block in `.env.local`:

```dotenv
# >>> OSSD Hub local development (managed automatically; do not commit) >>>
OSSD_LOCAL_POSTGRES=1
OSSD_PG_AUTOSTART=1
OSSD_PG_ENGINE=pg0
DATABASE_URL=postgresql://ossd_server:<random>@127.0.0.1:5432/ossd_hub
# <<< OSSD Hub local development <<<
```

Guarantees:

- Existing non-empty variables outside the block are never overwritten. A managed block is only written when the setup owns the local configuration (automatic provisioning or a loopback URL that came from a development env file).
- Existing empty placeholders such as `DATABASE_URL=` may be filled by the managed block; the placeholder line is preserved.
- Explicitly configured local databases (already containing `DATABASE_URL` and local flags) are not rewritten.
- Generated passwords are 32 random bytes rendered as 64 hex characters. They are never printed in logs or error messages.
- Before writing `.env.local`, the setup verifies that Git ignores it. If it is tracked, setup fails and explains how to untrack it rather than writing new credentials. If it is not ignored, explicit patterns are appended to `.gitignore`. The repository also contains `.env.local` in `.gitignore` already.
- `.env.local` is written with mode `0600` where the OS supports it and with atomic replacement. Database metadata is stored outside the repository with mode `0600`.

`OSSD_PG_AUTOSTART=0` means a stopped managed database is not started automatically; if it is already running, it can still be reused. `npm run dev` fails clearly rather than hanging. Use `npm run db:start` or remove the setting to allow starting.

### Lifecycle and data locations

`OSSD_HOME` overrides the user-level directory (useful for tests or separate installations). Defaults:

| OS | Managed directory (`OSSD_HOME`) |
| --- | --- |
| Windows | `%LOCALAPPDATA%\OSSDHub` |
| macOS | `~/Library/Application Support/OSSDHub` |
| Linux | `$XDG_DATA_HOME/ossd-hub`, or `~/.local/share/ossd-hub` |

Under it:

- `active-engine.json` records the engine selected for this project.
- `PostgreSQL/` is the legacy Windows installation (`pgsql/`, `data/`, `admin.pw`, `app.env`, `server.log`).
- `native/` holds `state.json`, `data/`, `postgres.log` for a cluster built from installed PostgreSQL binaries.
- `pg0/` holds the downloaded `pg0` executable, `state.json`, `home/` (`PG0_HOME`) and redacted startup logs. The project instance is named `ossd-hub`.
- `docker/` holds Docker state and Compose environment metadata; actual data is in the Docker volume `ossd-hub-local_ossd_pgdata`.

The setup never creates a replacement database when existing metadata is corrupt or data is missing. It reports the inconsistency and stops; existing directories are left in place. Data is never removed by `npm run dev`, `npm run db:stop`, `db:migrate` or when Next.js exits. Docker volumes use `docker compose stop`, never `down -v`.

On `Ctrl+C`, only the Next.js child is stopped. Closing the terminal can leave the managed database running by design. Use `npm run db:stop` for an explicit stop.

## What initialization does

For a project-managed local database, the steps are:

1. Reuse or install/start the engine and wait until a real SQL query succeeds (process existence or an open TCP port is not considered ready). Start commands have bounded timeouts and the database wait defaults to 45 seconds (`OSSD_DB_WAIT_SECONDS`, `OSSD_DB_START_TIMEOUT_SECONDS`, `OSSD_DOCKER_TIMEOUT_SECONDS` can tune this).
2. Verify the server is bound to loopback (`listen_addresses=127.0.0.1`; Docker port mapping is checked with `docker compose port` and rejected if it is not loopback).
3. Create the project database only if missing. Create or tighten roles:
   - `ossd_app`: `NOLOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`
   - `ossd_server`: login, no inherit/bypass/superuser/createdb/createrole; member of `ossd_app` with `INHERIT FALSE`
   - Passwords are generated once and stored in protected state. If the managed login cannot authenticate, only that project role's password is restored to the configured value. Databases and rows are never dropped or truncated. Role attributes are tightened only in project-managed clusters.
4. Enable pgvector in the `extensions` schema and check `document_chunks.embedding` is `extensions.vector(1536)`. If pgvector is unavailable, the setup stops with instructions; it does not rewrite extension files in system installations.
5. Apply pending SQL migrations listed in `drizzle/meta/_journal.json` using Drizzle's migration files, with an advisory lock and a row in `public.ossd_schema_migrations` per applied file. The manifest currently includes `0000_ossd`, `0001_course_templates`, `0002_ai_learning`, `0003_gradepilot` and `0004_admin_ai`; the last adds administrator access, AI provider/model/routing/usage/audit/settings tables, versioned document embeddings, admin RLS policies and runtime helper functions (while keeping the existing learning and GradePilot tables intact):
   - On a new database, `drizzle/local-bootstrap.sql` creates the Supabase-compatible `auth`/`storage` objects first.
   - Existing databases created by `drizzle/local.sql` without a tracker are adopted from schema fingerprints instead of re-running SQL. Unknown or inconsistent partial schemas are refused.
   - `drizzle/local-grants.sql` applies the local Supabase-compatible grants, cleanup policy and mailbox cleanup trigger idempotently after migration.
   - Modified applied migration files are detected by checksum and rejected.
6. Verify required tables, indexes, RLS enabled/forced flags, policies (`own_records`, `cleanup_worker`, `read_rules`, plus admin-only policies and `user_access` own-row access), role attributes/grants, migration history, vector column, and a read-only RLS behavior probe (`SET LOCAL ROLE ossd_app` with a random JWT subject must see zero courses).
7. Only then start Next.js, wait for an HTTP response on the selected port, print the URL and database summary, and keep the database independent of Next.js's lifetime.

Unmanaged/explicit local databases are verified read-only (connectivity, pgvector, catalog, migration state inferred from schema, role checks and RLS probe). Automatic setup does not create tables or migrate them without management state. A rollback, missing backup or other destructive operation is never attempted automatically.

## Supabase compatibility

The code in this repository uses:

- **Supabase Auth / SSR** in `src/server/auth.ts` and `src/proxy.ts` for the hosted login flow.
- **Supabase Storage** via the service-role client in `src/server/auth.ts` and private file storage code.
- **No Supabase Realtime** client usage.

When Supabase variables are present, the app runs in cloud mode: local authentication and local storage are disabled and the Supabase services are used. The dev setup requires a complete configuration, checks the database and pgvector read-only, leaves local services untouched, and never bootstraps `auth`/`storage` objects into a hosted project. Use Supabase's own migration tooling for hosted SQL.

In local mode (PostgreSQL/SQLite), the app uses its built-in local accounts and local private file storage, while PostgreSQL enforces the same RLS policies through the `ossd_app` role. This is a compatible local development mode, **not** a full Supabase stack. A reachable PostgreSQL database is therefore never reported as "Supabase ready." If you need a real Supabase stack for Auth/Storage/Realtime, use Supabase CLI + `supabase start` and configure the standard Supabase variables; OSSD Hub recognizes a localhost Supabase URL and leaves that stack alone.

## Admin panel in local development

- Add the email of an existing local account to `OSSD_ADMIN_EMAILS` (comma-separated) and restart Next.js to bootstrap the first administrator. When no active administrator exists, the first matching active account is promoted exactly once; disabled accounts are never auto-promoted, and later administrators are promoted from the Admin Panel. This variable never overrides an existing administrator.
- Without `AI_CONFIG_ENCRYPTION_KEY`, local mode creates `ai-config.key` in the project data root and uses it to encrypt provider API keys. The file is generated with user-only permissions and is excluded from Git. Set a base64 32-byte key explicitly when you want stable encryption across data roots or deployments.
- `OSSD_AI_ALLOW_PRIVATE_ENDPOINTS=1` permits provider URLs on loopback/private hosts for the admin Playwright tests and local fake providers. It is a test/development escape hatch and must not be set on a public deployment. The default blocks private hosts and cloud metadata endpoints.
- Do not paste provider keys, `AI_CONFIG_ENCRYPTION_KEY`, `.env.local` or the generated key file into logs, issues or documentation. Provider keys are masked in every admin API response.

## Safety rules enforced

- Remote, hosted, Vercel or non-loopback databases are never created, started, migrated, stopped or reconfigured.
- Existing project data directories, database volumes, databases and roles are never deleted or truncated. No reset/drop command exists in the setup.
- Managed data and credentials live outside the Git working tree; `.env.local` is checked for Git tracking/ignoring before writes.
- Software downloads use pinned HTTPS release URLs and SHA-256 verification. Docker uses the official `pgvector/pgvector` image. The pinned pg0 release is documented in `scripts/lib/constants.ts`.
- System package managers and privilege escalation (`sudo`, UAC) are not called silently. The per-user path requires no elevation; if a path is impossible, errors say what to install/authorize.
- Ports/commands have bounded waits; startup failures show logs (with credentials redacted), concrete hints and alternatives instead of hanging or starting an unusable app.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| `Port 3000 is already in use` | Stop the process using it or run `npm run dev -- --port 3001`. The database was not changed. |
| Docker installed but daemon unavailable | Start Docker Desktop / the Docker service. The setup falls back to native/pg0 for a fresh install; an existing Docker-managed database is not silently replaced. |
| pg0 download fails | Check proxy/network access to GitHub releases. Use Docker, or install PostgreSQL 16+ with pgvector and set `OSSD_PG_ENGINE=native`. The download is verified before use and no partial file is installed. |
| pg0 start fails after extraction | The setup retries once using pg0's bundled `initdb` to initialize an empty project data directory. If it still fails, read `<OSSD_HOME>/pg0/logs/pg0-start.log` (credentials redacted) and use Docker or native PostgreSQL. |
| `Existing ... metadata is incomplete/invalid` | Setup found existing managed data and refused to create a second database or guess credentials. Restore the metadata file from backup or move the managed directory aside manually after confirming it is not needed. |
| pgvector not available | Use Docker or pg0, which bundle it, or install pgvector for the installed PostgreSQL major version. Hosted/custom databases are never modified automatically. |
| Migration failed | The failing migration tag and PostgreSQL error are printed. Fix the cause and rerun; later migrations are not attempted, and existing data is not dropped. Do not edit an applied migration; add a new one. |
| `OSSD_PG_AUTOSTART=0` | The managed database is stopped and automatic start is disabled. Run `npm run db:start` or remove the setting. |
| Cloud mode rejects configuration | Set all three Supabase keys and `DATABASE_URL`, and remove local flags (`OSSD_LOCAL_POSTGRES=1`). Alternatively remove all Supabase variables to use the automatic local environment. |
| `npm run db:status` says not provisioned | It is read-only and never starts or installs anything. Run `npm run dev` (or `npm run dev -- --setup-only`). |

For deeper diagnostics, run `npm run db:status -- --json`, inspect the relevant log path printed by the failed engine, or run `npm run dev -- --debug`. Never paste `.env.local`, `admin.pw`, state JSON files or `compose.env` contents into an issue.

## Verification scenarios

The setup was designed against these cases:

1. Fresh machine with no PostgreSQL — automatic engine selection/download/install.
2. PostgreSQL installed but stopped — bounded start with a real readiness query.
3. PostgreSQL running without the project database — creates the database/roles without touching other databases.
4. Database with existing data — detected from state, reused, verified; marker rows survive repeated runs.
5. pgvector missing — checked before migrations, with a clear failure and alternatives.
6. Pending Drizzle migration — applied, tracked and verified; unrelated data retained.
7. Docker unavailable — detected without assuming Docker; native/pg0 fallback.
8. No administrator rights — per-user pg0 install and project-local cluster.
9. Repeated `npm run dev` — idempotent; no duplicate installs, roles, migrations, env blocks or data loss.
10. Connection failure/start timeout — bounded waits, actionable error, no Next.js start on an unusable database.
11. Windows/macOS/Linux — platform, architecture, libc, package managers and paths are selected per OS; shell-specific commands are not used from scripts.
12. Hosted Supabase configured — read-only verification, no local provisioning or automatic migrations.

Unit coverage for the pure pieces lives in `tests/dev-environment.test.ts`. The opt-in integration test `tests/dev-setup.integration.test.ts` runs a real pg0 PostgreSQL instance in a fixture copy under `.cache/` (never the developer's real env/database), and covers fresh provisioning, idempotent reruns, data preservation, restart after stop, and a pending migration. Run it with:

```bash
# PowerShell
$env:OSSD_SETUP_INTEGRATION="1"; npm run test:setup

# macOS / Linux
OSSD_SETUP_INTEGRATION=1 npm run test:setup
```

If `OSSD_TEST_PG0_BINARY` points at a cached pg0 executable, the test uses it instead of downloading; otherwise it obtains the pinned release. It needs a free loopback port and stops its own test instance in cleanup.
