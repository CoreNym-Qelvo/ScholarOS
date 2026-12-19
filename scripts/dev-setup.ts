import { existsSync } from "node:fs";
import { classifyEnvironment, type AppConfigPlan } from "./detect-database";
import { detectPlatform, formatPlatform, platformCapabilitiesLine } from "./detect-platform";
import { checkDatabaseConnection } from "./wait-for-database";
import { configureManagedDatabase, ensurePgvector, inspectPgvector } from "./configure-database";
import { discoverLocalTarget, type LocalDiscovery } from "./lib/local-flow";
import { installFirstFreshEngine } from "./install-database";
import { ensureManagedEngineRunning } from "./start-database";
import { applyEnvToProcess, loadProjectEnv, type ProjectEnv } from "./lib/env-file";
import { applyLocalRuntimeEnv, persistLocalEnvironment } from "./lib/local-env";
import {
  ENGINE_LABELS,
  writeActiveEngine,
  type EngineContext,
  type FreshEngineBuilder,
  type ManagedEngine,
} from "./lib/engines";
import { SetupError } from "./lib/errors";
import { isPortFree } from "./lib/process";
import { managedHome, PROJECT_ROOT } from "./lib/paths";
import { ConsoleSteps, printBanner, printDoneSummary, printFatal } from "./lib/ui";
import { applyLocalMigrations, migrationSummary } from "./migrate-database";
import { requireVerification, verifyLocalDatabase, verifyReadOnlyDatabase } from "./lib/verify";
import {
  devPort,
  localAddress,
  nextCliPath,
  nextReadySeconds,
  spawnNextDev,
  waitForChildExit,
  waitForNextReady,
} from "./lib/dev-server";
import { PG0_VERSION } from "./lib/constants";

type CliOptions = {
  port?: number;
  setupOnly: boolean;
  debug: boolean;
  help: boolean;
};

let activeSteps: ConsoleSteps | undefined;

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    setupOnly: process.env.OSSD_DEV_SETUP_ONLY === "1",
    debug: process.env.OSSD_DEBUG === "1",
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--setup-only" || arg === "--no-next") {
      options.setupOnly = true;
    } else if (arg === "--debug") {
      options.debug = true;
    } else if (arg === "--port" || arg === "-p") {
      const raw = argv[++i];
      if (!raw) throw new SetupError("--port requires a number.");
      options.port = parsePort(raw);
    } else if (arg.startsWith("--port=")) {
      options.port = parsePort(arg.slice("--port=".length));
    } else {
      throw new SetupError(`Unknown option: ${arg}`, {
        hints: ["Run `npm run dev -- --help` to see supported options."],
      });
    }
  }
  return options;
}

function parsePort(raw: string) {
  if (!/^\d+$/.test(raw)) throw new SetupError(`Invalid port: ${raw}. Use a number between 1 and 65535.`);
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SetupError(`Invalid port: ${raw}. Use a number between 1 and 65535.`);
  }
  return port;
}

function printHelp() {
  process.stdout.write(`
OSSD Hub - zero-configuration development setup

Usage:
  npm run dev                 Check/install/start PostgreSQL, migrate, then start Next.js
  npm run dev -- --port 3001  Start Next.js on another port
  npm run dev -- --setup-only Prepare the database and environment without starting Next.js
  npm run dev -- --debug      Show stack traces for setup errors
  npm run dev -- --help       Show this help

Useful environment variables:
  OSSD_LOCAL_POSTGRES=0       Use SQLite instead of provisioning PostgreSQL (no DATABASE_URL)
  OSSD_DEV_DATABASE=sqlite    Explicitly choose SQLite for this checkout
  OSSD_DEV_DATABASE=postgres  Force local PostgreSQL even if OSSD_LOCAL_POSTGRES=0
  OSSD_PG_ENGINE=docker|native|pg0|legacy
                              Prefer a specific local engine
  OSSD_PG_PORT=5433           Use a specific local PostgreSQL port
  OSSD_DEV_PORT=3001          Development server port (PORT is also honored)
  OSSD_HOME=/path             Override the user-level directory for managed data
  OSSD_PG_AUTOSTART=0         Do not start a stopped managed database

What is automatic:
  • Reuses an existing managed PostgreSQL database and its data.
  • Reuses a configured loopback ossd_server DATABASE_URL, or provisions
    Docker Compose → installed PostgreSQL → per-user pg0, in that order.
  • Never installs/start/migrates a hosted or non-loopback database.
  • Never drops databases, deletes data directories, or stops shared services
    when Next.js exits. Use \`npm run db:stop\` explicitly if you want to stop
    the project-managed database.

`);
}

function short(text: string, max = 96) {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

function configLabel(plan: AppConfigPlan) {
  if (plan.mode === "cloud") return plan.providerLabel;
  if (plan.mode === "sqlite") return "SQLite mode";
  if (plan.mode === "local") {
    if (plan.source === "auto") return "local PostgreSQL (automatic)";
    return `local PostgreSQL (${plan.source === "explicit" ? "configured" : "inferred from DATABASE_URL"})`;
  }
  return "invalid configuration";
}

function engineInstallDetail(engine: ManagedEngine) {
  if (engine.kind === "pg0") return `pg0 ${PG0_VERSION} installed and started`;
  if (engine.kind === "docker") return "Docker Compose database started";
  if (engine.kind === "native") return `PostgreSQL ${engine.pgVersion} cluster initialized and started`;
  return `${ENGINE_LABELS[engine.kind]} ready`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  printBanner("OSSD Hub - Development Environment");
  const steps = new ConsoleSteps(8);
  activeSteps = steps;

  // [1/8] Platform, architecture, package managers, permissions and Docker.
  steps.begin(1, "Detecting operating system...");
  const platform = await detectPlatform();
  if (!platform.nodeVersionSupported) {
    steps.finish(false, `unsupported Node.js ${platform.nodeVersion}`);
    throw new SetupError(`Node.js >= 22.16.0 is required (current: ${platform.nodeVersion}).`, {
      hints: ["Install a supported Node.js release from https://nodejs.org/ and run `npm run dev` again."],
    });
  }
  steps.finish(true, formatPlatform(platform));
  steps.note(platformCapabilitiesLine(platform));

  // [2/8] Runtime dependencies and configuration classification.
  steps.begin(2, "Checking runtime dependencies...");
  const projectEnv: ProjectEnv = loadProjectEnv({ root: PROJECT_ROOT, mode: "development", env: process.env });
  applyEnvToProcess(projectEnv, process.env);
  const plan = classifyEnvironment(projectEnv);
  if (plan.mode === "invalid") {
    steps.finish(false, "configuration conflict");
    throw new SetupError("The development environment configuration is invalid.", {
      detail: plan.errors.map(error => `- ${error}`).join("\n"),
      hints: plan.hints,
    });
  }
  if (!options.setupOnly && !existsSync(nextCliPath())) {
    steps.finish(false, "Next.js is not installed");
    throw new SetupError("Next.js is not installed in node_modules.", {
      hints: ["Run `npm install` in the project root, or run `npm run dev` through the launcher which installs missing dependencies."],
    });
  }
  let port: number;
  try {
    port = options.port ?? devPort(process.env);
  } catch (error) {
    steps.finish(false, "invalid development port");
    throw error;
  }
  if (!options.setupOnly && !(await isPortFree(port, "127.0.0.1"))) {
    steps.finish(false, `port ${port} is already in use`);
    throw new SetupError(`Port ${port} is already in use, so Next.js cannot start.`, {
      hints: [
        "Stop the process currently using that port, or start the dev server on another port.",
        "Use `npm run dev -- --port 3001` or set OSSD_DEV_PORT=3001.",
        "The database was not modified by this check.",
      ],
    });
  }
  const runtimeDetail = platform.npmVersion
    ? `Node.js ${platform.nodeVersion}, npm ${platform.npmVersion} · ${configLabel(plan)}`
    : `Node.js ${platform.nodeVersion} · ${configLabel(plan)}`;
  steps.finish(true, runtimeDetail);

  let databaseSummary = "";
  let exitCode = 0;

  if (plan.mode === "cloud") {
    // Hosted/external mode: verify only. Never install, start or migrate.
    steps.begin(3, "Checking PostgreSQL...");
    const connection = await checkDatabaseConnection(plan.databaseUrl, 8_000);
    if (!connection.ok) {
      steps.finish(false, "connection failed");
      throw new SetupError(`The configured external database is not reachable (${plan.databaseHost}/${plan.databaseName}).`, {
        detail: connection.error,
        hints: [
          plan.isLocalSupabaseStack
            ? "Start the local Supabase stack (`supabase start`) and check its database port."
            : "Check the database host, port, credentials, network access and whether the Supabase project is paused.",
          "This setup never edits, repairs or migrates a non-loopback/hosted database automatically.",
          "No local database was created while Supabase/Vercel configuration is present.",
        ],
      });
    }
    steps.finish(true, `${plan.isLocalSupabaseStack ? "Supabase local stack" : "Hosted Supabase"} reachable (read-only check)`);

    steps.begin(4, "Installing local database...");
    steps.finish(true, "Skipped (hosted/external database configured)");
    steps.begin(5, "Configuring database...");
    steps.finish(true, "Skipped (existing environment and Supabase services preserved)");
    steps.begin(6, "Checking pgvector...");
    const vector = await inspectPgvector(plan.databaseUrl);
    if (!vector) {
      steps.finish(false, "not enabled");
      throw new SetupError("The configured Supabase database does not have the pgvector extension enabled.", {
        hints: [
          "Apply drizzle/0000_ossd.sql (or enable the vector extension in the extensions schema) through your normal Supabase deployment workflow.",
          "This setup did not modify the hosted database automatically.",
        ],
      });
    }
    if (vector.schema !== "extensions") {
      steps.finish(false, `installed in schema ${vector.schema}`);
      throw new SetupError("The configured Supabase database has pgvector in an unexpected schema.", {
        detail: `Found vector ${vector.extversion} in schema ${vector.schema}; expected schema extensions.`,
        hints: ["The OSSD Hub schema expects extensions.vector(1536). Check the remote migration state before changing extension schemas."],
      });
    }
    steps.finish(true, `Enabled (vector ${vector.extversion})`);
    steps.begin(7, "Running database migrations...");
    steps.finish(true, "Skipped (external database is never migrated automatically)");
    steps.note("Supabase Auth, Storage and Realtime are external services; only the configured database and pgvector were checked.");
    databaseSummary = `Connected (${plan.label} · ${plan.databaseHost}/${plan.databaseName})`;
  } else if (plan.mode === "sqlite") {
    steps.begin(3, "Checking PostgreSQL...");
    steps.finish(true, `Skipped (SQLite mode: ${plan.reason})`);
    steps.begin(4, "Installing local database...");
    steps.finish(true, "Skipped (SQLite mode)");
    steps.begin(5, "Configuring database...");
    steps.finish(true, "Skipped (SQLite mode)");
    steps.begin(6, "Checking pgvector...");
    steps.finish(true, "Skipped (SQLite mode does not use pgvector)");
    steps.begin(7, "Running database migrations...");
    steps.finish(true, "Skipped (SQLite tables are created by the application)");
    // If OSSD_DEV_DATABASE=sqlite overrides OSSD_LOCAL_POSTGRES=1 in the files, make the child environment consistent.
    applyLocalRuntimeEnv({ projectEnv, plan });
    steps.note("SQLite data is stored under .cache/ossd and is not managed by the PostgreSQL setup.");
    databaseSummary = "SQLite (auto-created under .cache/ossd)";
  } else {
    const ctx: EngineContext = {
      home: managedHome(process.env),
      platform,
      env: process.env,
    };
    let engine: ManagedEngine | undefined;
    let engineWasReady = false;
    let customUrl: string | undefined;
    let freshCandidates: FreshEngineBuilder[] = [];
    let freshNotes: string[] = [];
    let discovery: LocalDiscovery;

    steps.begin(3, "Checking PostgreSQL...");
    try {
      discovery = await discoverLocalTarget(ctx, plan);
    } catch (error) {
      steps.failPending("failed");
      throw error;
    }
    if (discovery.custom) {
      const info = plan.databaseInfo!;
      const connection = await checkDatabaseConnection(plan.databaseUrl!, 6_000);
      if (!connection.ok) {
        steps.finish(false, "configured local database is unreachable");
        throw new SetupError(`The configured local PostgreSQL database is not reachable (${info.hostname}:${info.port}/${info.database}).`, {
          detail: connection.error,
          hints: [
            "Start your PostgreSQL service, or let OSSD Hub manage the database by removing DATABASE_URL and the local flags from the environment used by `npm run dev`.",
            "The setup only auto-starts databases it manages itself; it will not modify an unrelated PostgreSQL service's configuration or data.",
          ],
        });
      }
      customUrl = plan.databaseUrl!;
      steps.finish(true, `Configured local PostgreSQL ${info.hostname}:${info.port}/${info.database} is reachable`);
    } else if (discovery.engine) {
      engine = discovery.engine;
      engineWasReady = await engine.isReady();
      steps.finish(true, `${engineWasReady ? "Found running" : "Found (stopped)"} ${engine.describe()}`);
    } else {
      freshCandidates = discovery.candidates;
      freshNotes = discovery.notes;
      steps.finish(false, "not found — a project-local PostgreSQL will be provisioned automatically");
    }

    if (customUrl) {
      steps.begin(4, "Installing local database...");
      steps.finish(true, "Skipped (using your configured local database; nothing installed)");
    } else if (!engine) {
      steps.begin(4, "Installing local database...");
      if (!plan.autostart) {
        steps.finish(false, "startup disabled");
        throw new SetupError("OSSD_PG_AUTOSTART=0 prevents starting the newly provisioned database.", {
          hints: ["Remove OSSD_PG_AUTOSTART=0 (or set it to 1) and rerun `npm run dev`."],
        });
      }
      let outcome;
      try {
        outcome = await installFirstFreshEngine(ctx, freshCandidates, freshNotes);
      } catch (error) {
        steps.finish(false, "installation failed");
        throw error;
      }
      engine = outcome.engine!;
      steps.finish(true, `Completed (${engineInstallDetail(engine)})`);
      for (const failure of outcome.failures) {
        steps.note(`${failure.label} was not usable (${short(failure.message, 110)}); OSSD Hub fell back to the next method.`);
      }
      for (const note of outcome.notes) steps.note(note);
    } else if (engineWasReady) {
      steps.begin(4, "Installing local database...");
      steps.finish(true, "Skipped (existing database is running; data preserved)");
      writeActiveEngine(ctx, engine);
    } else {
      steps.begin(4, "Starting local database...");
      try {
        const started = await ensureManagedEngineRunning(ctx, engine, plan.autostart);
        steps.finish(true, started.started
          ? `Started existing ${ENGINE_LABELS[engine.kind]} service (no installation needed)`
          : "Existing database is already running");
        if (started.prepareDetail && started.prepared) {
          steps.note(`Runtime prepared: ${started.prepareDetail}`);
        }
      } catch (error) {
        steps.finish(false, "startup failed");
        throw error;
      }
    }

    steps.begin(5, "Configuring database...");
    if (customUrl) {
      const persisted = await persistLocalEnvironment({ root: PROJECT_ROOT, projectEnv, plan });
      applyLocalRuntimeEnv({ projectEnv, plan });
      steps.finish(true, persisted.changed
        ? "Completed (local-mode flags added to .env.local; database itself left unchanged)"
        : "Existing local database configuration preserved");
      if (persisted.gitignoreChanged) steps.note("Added local environment files to .gitignore.");
      if (persisted.note) steps.note(persisted.note);
    } else {
      const configured = await configureManagedDatabase(engine!);
      const persisted = await persistLocalEnvironment({ root: PROJECT_ROOT, projectEnv, plan, engine });
      applyLocalRuntimeEnv({ projectEnv, plan, engine });
      let detail: string;
      if (plan.source === "auto") {
        detail = persisted.changed
          ? "Completed — database ready; .env.local updated"
          : "Completed — database ready; .env.local already up to date";
      } else if (plan.source === "inferred") {
        detail = persisted.changed
          ? "Completed — database ready; local-mode flags added to .env.local"
          : "Completed — database ready; existing configuration preserved";
      } else {
        detail = "Completed — existing configuration preserved";
      }
      steps.finish(true, detail);
      if (configured.databaseCreated) steps.note(`Created project database ${engine!.database}.`);
      if (configured.rolesCreated.length > 0) steps.note(`Created restricted role(s): ${configured.rolesCreated.join(", ")}.`);
      if (configured.rolesAdjusted.length > 0) steps.note(`Tightened role attributes: ${configured.rolesAdjusted.join(", ")}.`);
      if (configured.appPasswordReset) steps.note("Restored the managed ossd_server password from the configured local credentials.");
      if (persisted.gitignoreChanged) steps.note("Added local environment files to .gitignore.");
      if (persisted.note) steps.note(persisted.note);
    }

    steps.begin(6, "Checking pgvector...");
    if (customUrl) {
      const vector = await inspectPgvector(customUrl);
      if (!vector) {
        steps.finish(false, "not enabled");
        throw new SetupError("pgvector is not enabled in the configured local PostgreSQL database.", {
          hints: [
            "This database is user-configured, so OSSD Hub did not change it. Enable pgvector as an administrator, then rerun `npm run dev`.",
            "The migrations expect the extension in schema extensions: CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;",
            "Alternatively remove the explicit local database variables and let OSSD Hub provision a database with pgvector.",
          ],
        });
      }
      if (vector.schema !== "extensions") {
        steps.finish(false, `installed in schema ${vector.schema}`);
        throw new SetupError("pgvector is installed in an unexpected schema in the configured local database.", {
          detail: `Found vector ${vector.extversion} in schema ${vector.schema}; expected schema extensions.`,
          hints: ["The OSSD Hub schema expects extensions.vector(1536). No change was made by this setup."],
        });
      }
      steps.finish(true, `Enabled (vector ${vector.extversion})`);
    } else {
      const vector = await ensurePgvector(engine!);
      steps.finish(true, `Enabled (vector ${vector.version})`);
    }

    steps.begin(7, "Running database migrations...");
    if (customUrl) {
      const report = await verifyReadOnlyDatabase({
        databaseUrl: customUrl,
        localRoleChecks: true,
        checkMigrations: true,
        checkRlsBehavior: true,
      });
      if (!report.ok) {
        steps.finish(false, "verification failed");
        requireVerification(report, "configured local database");
      }
      steps.finish(true, "Existing schema verified (read-only; no migrations or other changes were made)");
    } else {
      const migrations = await applyLocalMigrations({ adminUrl: engine!.adminTargetUrl });
      const report = await verifyLocalDatabase({ adminUrl: engine!.adminTargetUrl, appUrl: engine!.appUrl });
      if (!report.ok) {
        steps.finish(false, "verification failed");
        requireVerification(report, "local database");
      }
      steps.finish(true, `Completed (${migrationSummary(migrations)}; schema and RLS verified)`);
      steps.note(`Database: ${engine!.describe()} (data preserved).`);
    }
    databaseSummary = customUrl
      ? `Connected (configured local PostgreSQL · ${plan.databaseInfo!.hostname}:${plan.databaseInfo!.port}/${plan.databaseInfo!.database})`
      : `Connected (${engine!.describe()})`;
    }

  if (options.setupOnly) {
    steps.begin(8, "Starting Next.js...");
    steps.finish(true, "Skipped (--setup-only)");
    printDoneSummary([
      "Development environment is ready.",
      `Database: ${databaseSummary}`,
      "Run `npm run dev` to start Next.js.",
    ]);
    return;
  }

  // [8/8] Start Next.js only after the database is ready and verified.
  process.stdout.write("\n[8/8] Starting Next.js...\n");
  (process.env as Record<string, string | undefined>).NODE_ENV = "development";
  const child = spawnNextDev({ port, env: process.env });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    });
  }
  const ready = await waitForNextReady({ port, child, timeoutMs: nextReadySeconds() * 1000 });
  if (!ready.ok) {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await Promise.race([waitForChildExit(child), new Promise(resolve => setTimeout(resolve, 5_000))]);
    throw new SetupError(
      ready.reason === "Next.js exited before it became ready."
        ? "Next.js exited before it became ready."
        : ready.reason,
      {
        detail: ready.exitCode !== undefined && ready.exitCode !== null ? `Next.js exit code: ${ready.exitCode}` : undefined,
        hints: [
          "Review the Next.js output above for the concrete build or runtime error.",
          "The database remains running and was already verified; this is a Next.js startup problem.",
          "Run `npm run dev:next -- --port " + port + "` directly to isolate Next.js from the database setup.",
        ],
      },
    );
  }
  process.stdout.write("\n      ✓ Next.js is ready\n");
  printDoneSummary([
    "OSSD Hub is running!",
    "",
    `Local: ${localAddress(port)}`,
    `Database: ${databaseSummary}`,
  ]);
  const exit = await waitForChildExit(child);
  if (exit.signal === "SIGINT") exitCode = 130;
  else if (exit.signal === "SIGTERM") exitCode = 143;
  else if (exit.signal) exitCode = 1;
  else exitCode = exit.code ?? 0;
  process.exitCode = exitCode;
  steps.note("Next.js stopped. The project database was left running; use `npm run db:stop` to stop it explicitly.");
}

main().catch(error => {
  activeSteps?.failPending("Failed");
  printFatal(error, { debug: process.argv.includes("--debug") || process.env.OSSD_DEBUG === "1" });
  process.exitCode = 1;
});
