import { classifyEnvironment } from "./detect-database";
import { detectPlatform } from "./detect-platform";
import { applyEnvToProcess, loadProjectEnv } from "./lib/env-file";
import { discoverManagedEngine, type EngineContext, type ManagedEngine } from "./lib/engines";
import { discoverLocalTarget } from "./lib/local-flow";
import { ensureManagedEngineRunning } from "./start-database";
import { SetupError } from "./lib/errors";
import { managedHome, PROJECT_ROOT } from "./lib/paths";

async function main() {
  const command = process.argv[2];
  if (command !== "start" && command !== "stop") {
    throw new SetupError("Expected a database command: start or stop.", {
      hints: ["Use `npm run db:start` or `npm run db:stop`."],
    });
  }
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
    process.stdout.write("SQLite mode has no PostgreSQL service to start or stop.\n");
    return;
  }
  if (plan.mode === "cloud") {
    throw new SetupError(`The configured external ${plan.label} database is not managed by OSSD Hub.`, {
      hints: ["This command never starts or stops hosted, Supabase, Vercel or non-loopback databases."],
    });
  }

  const platform = await detectPlatform();
  const ctx: EngineContext = { home: managedHome(process.env), platform, env: process.env };
  let engine: ManagedEngine | undefined;
  if (plan.source === "auto") {
    engine = discoverManagedEngine(ctx, plan.engineHint) ?? undefined;
  } else {
    const discovery = await discoverLocalTarget(ctx, plan);
    if (discovery.custom) {
      const info = plan.databaseInfo!;
      if (command === "start") {
        throw new SetupError(`The configured local database at ${info.hostname}:${info.port}/${info.database} is not managed by OSSD Hub.`, {
          hints: ["Start your own PostgreSQL service; OSSD Hub will not change or start an unrelated database service."],
        });
      }
      throw new SetupError("Refusing to stop a user-configured local database that OSSD Hub does not manage.", {
        hints: ["Stop it with your own PostgreSQL service tooling. The dev server never stops it either."],
      });
    }
    engine = discovery.engine;
  }

  if (!engine) {
    if (command === "stop") {
      process.stdout.write("No managed local database is configured; nothing to stop.\n");
      return;
    }
    throw new SetupError("No managed local database was found for this checkout.", {
      hints: [
        "Run `npm run dev` once to provision and verify the local database.",
        "If you configured your own local PostgreSQL, start it with that service's tooling.",
      ],
    });
  }

  if (command === "start") {
    const result = await ensureManagedEngineRunning(ctx, engine, true);
    if (result.alreadyRunning) {
      process.stdout.write(`${engine.describe()} is already running.\n`);
    } else {
      process.stdout.write(`${engine.describe()} started. Existing data was preserved.\n`);
    }
    return;
  }

  const result = await engine.stop();
  const kept = engine.kind === "docker" ? "data, container and volume were retained." : "data was retained.";
  if (result.stopped) process.stdout.write(`${engine.describe()} stopped; ${kept}\n`);
  else process.stdout.write(`${engine.describe()} was already stopped; data was not changed.\n`);
}

main().catch(error => {
  process.stderr.write(`\n✗ ${error instanceof Error ? error.message : String(error)}\n`);
  if (error instanceof SetupError) {
    for (const hint of error.hints) process.stderr.write(`  • ${hint}\n`);
  }
  process.exitCode = 1;
});
