import path from "node:path";
import { fileURLToPath } from "node:url";
import { classifyEnvironment, type AppConfigPlan } from "./detect-database";
import { detectPlatform, formatPlatform } from "./detect-platform";
import { checkDatabaseConnection } from "./wait-for-database";
import { inspectPgvector } from "./configure-database";
import { applyEnvToProcess, loadProjectEnv } from "./lib/env-file";
import { discoverLocalTarget } from "./lib/local-flow";
import type { EngineContext, ManagedEngine } from "./lib/engines";
import { SetupError, errorMessage } from "./lib/errors";
import { managedHome, PROJECT_ROOT } from "./lib/paths";
import { redactDatabaseUrl } from "./lib/sql";
import { verifyLocalDatabase, verifyReadOnlyDatabase, type VerificationReport } from "./lib/verify";

export type EnvironmentStatus = {
  ok: boolean;
  mode: "cloud" | "sqlite" | "local-managed" | "local-custom" | "invalid";
  platform: string;
  configuration: string;
  database?: string;
  databaseUrl?: string;
  service?: "running" | "stopped" | "not-provisioned" | "unreachable" | "unknown";
  checks: Array<{ name: string; ok: boolean; detail: string }>;
  issues: string[];
  messages: string[];
};

function emptyStatus(platform: string, configuration: string, mode: EnvironmentStatus["mode"]): EnvironmentStatus {
  return { ok: false, mode, platform, configuration, checks: [], issues: [], messages: [] };
}

function addReport(status: EnvironmentStatus, report: VerificationReport) {
  status.checks.push(...report.checks);
  status.issues.push(...report.issues);
  status.ok = report.ok;
  if (!report.ok) {
    for (const check of report.checks.filter(check => !check.ok)) {
      if (!status.issues.some(issue => check.detail.includes(issue) || issue.includes(check.detail))) {
        // Checks carry context; issues carry the precise failures. Keep both in JSON.
      }
    }
  }
}

async function localStatus(plan: Extract<AppConfigPlan, { mode: "local" }>, platform: Awaited<ReturnType<typeof detectPlatform>>): Promise<EnvironmentStatus> {
  const status = emptyStatus(formatPlatform(platform), plan.label, "local-custom");
  const ctx: EngineContext = { home: managedHome(process.env), platform, env: process.env };
  const discovery = await discoverLocalTarget(ctx, plan);

  if (discovery.custom) {
    status.mode = "local-custom";
    status.databaseUrl = plan.databaseUrl;
    status.database = plan.databaseUrl ? redactDatabaseUrl(plan.databaseUrl) : undefined;
    status.service = "unreachable";
    const connection = await checkDatabaseConnection(plan.databaseUrl!, 5_000);
    if (!connection.ok) {
      status.issues.push(`Configured local database is not reachable: ${connection.error}`);
      status.messages.push("This database is user-configured. OSSD Hub does not start or modify it.");
      return status;
    }
    status.service = "running";
    const report = await verifyReadOnlyDatabase({
      databaseUrl: plan.databaseUrl!,
      localRoleChecks: true,
      checkMigrations: true,
      checkRlsBehavior: true,
    });
    addReport(status, report);
    return status;
  }

  if (!discovery.engine) {
    status.mode = "local-managed";
    status.service = "not-provisioned";
    status.configuration = plan.source === "auto" ? "local PostgreSQL (automatic, not provisioned yet)" : plan.label;
    status.issues.push("No managed local database has been provisioned for this checkout yet.");
    status.messages.push("Run `npm run dev` to provision and verify the local environment.");
    if (discovery.notes && discovery.notes.length > 0) status.messages.push(...discovery.notes);
    return status;
  }

  const engine: ManagedEngine = discovery.engine;
  status.mode = "local-managed";
  status.service = "stopped";
  status.database = engine.describe();
  status.databaseUrl = redactDatabaseUrl(engine.appUrl);
  if (!(await engine.isReady())) {
    status.issues.push("The managed local PostgreSQL service is not running.");
    status.messages.push("Run `npm run dev` (or `npm run db:start`) to start it. `db:status` is read-only and never starts services.");
    return status;
  }
  status.service = "running";
  const target = await checkDatabaseConnection(engine.adminTargetUrl, 4_000);
  if (!target.ok) {
    status.issues.push(`The project database is not usable yet: ${target.error}`);
    status.messages.push("Run `npm run dev` to create/configure the database and apply migrations.");
    return status;
  }
  const report = await verifyLocalDatabase({ adminUrl: engine.adminTargetUrl, appUrl: engine.appUrl });
  addReport(status, report);
  return status;
}

export async function inspectEnvironment(): Promise<EnvironmentStatus> {
  const projectEnv = loadProjectEnv({ root: PROJECT_ROOT, mode: "development", env: process.env });
  applyEnvToProcess(projectEnv, process.env);
  const plan = classifyEnvironment(projectEnv);
  const platform = await detectPlatform();
  const platformText = formatPlatform(platform);

  if (plan.mode === "invalid") {
    const status = emptyStatus(platformText, "invalid configuration", "invalid");
    status.issues.push(...plan.errors);
    status.messages.push(...plan.hints);
    return status;
  }
  if (plan.mode === "sqlite") {
    const status = emptyStatus(platformText, `SQLite (${plan.reason})`, "sqlite");
    status.service = "unknown";
    status.ok = true;
    status.messages.push("SQLite mode stores data under .cache/ossd. No PostgreSQL server, pgvector extension or migrations are required.");
    return status;
  }
  if (plan.mode === "cloud") {
    const status = emptyStatus(platformText, plan.label, "cloud");
    status.databaseUrl = redactDatabaseUrl(plan.databaseUrl);
    status.database = `${plan.databaseHost}/${plan.databaseName}`;
    status.service = "unreachable";
    const connection = await checkDatabaseConnection(plan.databaseUrl, 8_000);
    if (!connection.ok) {
      status.issues.push(`External database is not reachable: ${connection.error}`);
      status.messages.push("Hosted/external databases are never provisioned or modified by the local setup.");
      return status;
    }
    status.service = "running";
    const vector = await inspectPgvector(plan.databaseUrl);
    if (!vector) {
      status.issues.push("The external database does not have pgvector enabled in schema extensions.");
      status.checks.push({ name: "pgvector", ok: false, detail: "vector extension is not installed" });
      return status;
    }
    status.checks.push({ name: "pgvector", ok: vector.schema === "extensions", detail: `vector ${vector.extversion} in schema ${vector.schema}` });
    if (vector.schema !== "extensions") status.issues.push(`pgvector is installed in schema ${vector.schema} instead of extensions.`);
    try {
      const report = await verifyReadOnlyDatabase({
        databaseUrl: plan.databaseUrl,
        localRoleChecks: false,
        checkMigrations: true,
        checkRlsBehavior: false,
      });
      addReport(status, report);
    } catch (error) {
      status.ok = false;
      status.issues.push(`Read-only schema verification could not complete: ${errorMessage(error)}`);
    }
    status.messages.push("Supabase Auth, Storage and Realtime are external services and are not modified by this check.");
    return status;
  }
  const status = await localStatus(plan, platform);
  if (plan.source === "inferred" || plan.source === "explicit") status.mode = status.mode === "local-managed" ? "local-managed" : "local-custom";
  return status;
}

function printStatus(status: EnvironmentStatus) {
  process.stdout.write("\nOSSD Hub - Environment Status\n\n");
  process.stdout.write(`Platform:      ${status.platform}\n`);
  process.stdout.write(`Configuration: ${status.configuration}\n`);
  if (status.database) process.stdout.write(`Database:      ${status.database}\n`);
  if (status.databaseUrl) process.stdout.write(`Connection:    ${status.databaseUrl}\n`);
  if (status.service) process.stdout.write(`Service:       ${status.service}\n`);
  process.stdout.write("\n");
  for (const check of status.checks) {
    process.stdout.write(`  ${check.ok ? "✓" : "✗"} ${check.name}: ${check.detail}\n`);
  }
  if (status.checks.length === 0 && status.issues.length === 0) {
    process.stdout.write("  ✓ No database checks are required in this mode.\n");
  }
  for (const message of status.messages) process.stdout.write(`  • ${message}\n`);
  if (status.issues.length > 0) {
    process.stdout.write("\nIssues:\n");
    for (const issue of [...new Set(status.issues)]) process.stdout.write(`  ✗ ${issue}\n`);
  }
  process.stdout.write(`\nResult: ${status.ok ? "READY" : "NOT READY"}\n\n`);
}

async function main() {
  const json = process.argv.includes("--json");
  const status = await inspectEnvironment();
  if (json) process.stdout.write(JSON.stringify(status, null, 2) + "\n");
  else printStatus(status);
  process.exitCode = status.ok ? 0 : 1;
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
