import { classifyEnvironment } from "../detect-database";
import { detectPlatform } from "../detect-platform";
import { configureManagedDatabase, ensurePgvector } from "../configure-database";
import { discoverLocalTarget } from "./local-flow";
import { installFirstFreshEngine } from "../install-database";
import { ensureManagedEngineRunning } from "../start-database";
import { applyEnvToProcess, loadProjectEnv } from "./env-file";
import { applyLocalRuntimeEnv, persistLocalEnvironment } from "./local-env";
import type { EngineContext, ManagedEngine } from "./engines";
import { SetupError } from "./errors";
import { managedHome, PROJECT_ROOT } from "./paths";
import { applyLocalMigrations, migrationSummary } from "../migrate-database";
import { requireVerification, verifyLocalDatabase, verifyReadOnlyDatabase } from "./verify";

/**
 * `npm run db:migrate` entry point. It only ever changes a loopback database
 * that is part of this project's managed local environment or an explicitly
 * configured loopback local database that already passes identity checks.
 */
export async function runMigrateCli(argv: string[] = []) {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(`
OSSD Hub - local database migrations

Usage:
  npm run db:migrate

Applies pending SQL files listed in drizzle/meta/_journal.json to the managed
local PostgreSQL database, then verifies tables, indexes, RLS, roles and pgvector.
It never migrates or modifies a hosted/Supabase or non-loopback database.
Start with \`npm run dev\` if the local environment has not been provisioned yet.
`);
    return;
  }

  process.stdout.write("\nOSSD Hub - Local Database Migrations\n\n");
  const projectEnv = loadProjectEnv({ root: PROJECT_ROOT, mode: "development", env: process.env });
  applyEnvToProcess(projectEnv, process.env);
  const plan = classifyEnvironment(projectEnv);
  if (plan.mode === "invalid") {
    throw new SetupError("The environment configuration is invalid.", {
      detail: plan.errors.map(error => `- ${error}`).join("\n"),
      hints: plan.hints,
    });
  }
  if (plan.mode === "sqlite") {
    process.stdout.write("SQLite mode: there are no PostgreSQL migrations to run.\n\n");
    return;
  }
  if (plan.mode === "cloud") {
    throw new SetupError(`Database migrations were not run against the external ${plan.label} database.`, {
      hints: [
        "Automatic setup never migrates a hosted, Supabase, Vercel or non-loopback database.",
        "For Supabase, apply drizzle/*.sql through your normal Supabase deployment workflow (for example Supabase CLI migrations or the SQL editor).",
        "To use the fully automatic local setup, remove the Supabase variables from the environment used by `npm run dev`.",
      ],
    });
  }

  const platform = await detectPlatform();
  const ctx: EngineContext = { home: managedHome(process.env), platform, env: process.env };
  let engine: ManagedEngine | undefined;

  const discovery = await discoverLocalTarget(ctx, plan);
  if (discovery.custom) {
    const connectionUrl = plan.databaseUrl!;
    const report = await verifyReadOnlyDatabase({
      databaseUrl: connectionUrl,
      localRoleChecks: true,
      checkMigrations: true,
      checkRlsBehavior: true,
    });
    if (report.issues.some(issue => issue.startsWith("Migration pending:"))) {
      throw new SetupError("The configured local database has pending migrations, but it is not managed by OSSD Hub.", {
        detail: report.issues.filter(issue => issue.startsWith("Migration pending:")).join("\n"),
        hints: [
          "This database was provided explicitly and is only verified, never modified, by the migration command.",
          "Apply the pending SQL files manually after taking a backup, or remove the explicit local database variables and let OSSD Hub manage a project database.",
        ],
      });
    }
    requireVerification(report, "configured local database");
    process.stdout.write("Mode: configured local database (read-only)\n");
    process.stdout.write("✓ Existing schema, pgvector, roles and RLS verified; no changes were made.\n\n");
    return;
  }

  if (!plan.autostart) {
    throw new SetupError("OSSD_PG_AUTOSTART=0 prevents starting the managed database for migrations.", {
      hints: ["Start it explicitly with `npm run db:start`, or remove OSSD_PG_AUTOSTART=0 and rerun."],
    });
  }

  if (discovery.engine) {
    engine = discovery.engine;
    const started = await ensureManagedEngineRunning(ctx, engine, plan.autostart);
    process.stdout.write(`Mode: ${engine.describe()}\n`);
    if (started.alreadyRunning) process.stdout.write("• Reusing the running local database.\n");
    else process.stdout.write("• Existing local database started (data retained).\n");
  } else {
    const outcome = await installFirstFreshEngine(ctx, discovery.candidates, discovery.notes);
    engine = outcome.engine!;
    process.stdout.write(`Mode: ${engine.describe()}\n`);
    for (const failure of outcome.failures) {
      process.stdout.write(`• ${failure.label} was not usable; fell back to the next method.\n`);
    }
    process.stdout.write(`• Provisioned ${engine.describe()}.\n`);
  }

  await configureManagedDatabase(engine);
  const persisted = await persistLocalEnvironment({ root: PROJECT_ROOT, projectEnv, plan, engine });
  applyLocalRuntimeEnv({ projectEnv, plan, engine });
  if (persisted.changed) process.stdout.write("• Local environment settings in .env.local were updated.\n");
  const vector = await ensurePgvector(engine);
  process.stdout.write(`• pgvector ${vector.version} is enabled in schema extensions.\n`);
  const migrations = await applyLocalMigrations({ adminUrl: engine.adminTargetUrl });
  const report = await verifyLocalDatabase({ adminUrl: engine.adminTargetUrl, appUrl: engine.appUrl });
  if (!report.ok) requireVerification(report, "local database");
  process.stdout.write(`✓ ${migrationSummary(migrations)}.\n`);
  process.stdout.write("✓ Tables, indexes, roles, RLS behavior and pgvector verified.\n\n");
}
