import type { LocalPlan } from "../detect-database";
import {
  discoverConfiguredEngine,
  discoverManagedEngine,
  freshEngineCandidates,
  installFreshEngine,
  writeActiveEngine,
  type EngineContext,
  type FreshEngineBuilder,
  type InstallAttemptFailure,
  type ManagedEngine,
} from "./engines";
import { SetupError, errorMessage } from "./errors";

export type LocalDiscovery =
  | { custom: true; engine?: undefined }
  | { custom: false; engine: ManagedEngine; candidates?: undefined; notes?: string[] }
  | { custom: false; engine?: undefined; candidates: FreshEngineBuilder[]; notes: string[] };

/**
 * Decide whether an existing managed database can be reused, whether the user
 * supplied a custom loopback database, or whether fresh candidates should be
 * offered. This function performs no writes and starts nothing.
 */
export async function discoverLocalTarget(ctx: EngineContext, plan: LocalPlan): Promise<LocalDiscovery> {
  if (plan.source === "auto") {
    const engine = discoverManagedEngine(ctx, plan.engineHint);
    if (engine) return { custom: false, engine };
    const candidates = await freshEngineCandidates(ctx, plan.engineHint);
    return { custom: false, candidates: candidates.builders, notes: candidates.notes };
  }
  if (!plan.databaseInfo) throw new SetupError("The local database URL is missing from the detected configuration.");
  const engine = discoverConfiguredEngine(ctx, plan.databaseInfo, plan.engineHint);
  if (engine) return { custom: false, engine };
  return { custom: true };
}

export type ManagedPreparation = {
  alreadyRunning: boolean;
  prepared: boolean;
  started: boolean;
  prepareDetail?: string;
  startDetail?: string;
};

/**
 * Start an already-managed database. A stopped shared/managed service is
 * started unless OSSD_PG_AUTOSTART=0 was explicitly configured. Stopping or
 * deleting data is never part of this path.
 */
export async function ensureManagedEngineRunning(
  ctx: EngineContext,
  engine: ManagedEngine,
  allowStart: boolean,
): Promise<ManagedPreparation> {
  if (await engine.isReady()) {
    writeActiveEngine(ctx, engine);
    return { alreadyRunning: true, prepared: false, started: false };
  }
  if (!allowStart) {
    throw new SetupError("The local PostgreSQL service is not running, and OSSD_PG_AUTOSTART=0 prevents starting it.", {
      hints: [
        "Set OSSD_PG_AUTOSTART=1 (or remove it) so `npm run dev` can start the project database automatically.",
        "Or start the service yourself with `npm run db:start`, then rerun `npm run dev`.",
      ],
    });
  }
  const preparation = await engine.prepare();
  engine.saveState();
  const start = await engine.start();
  engine.markStarted();
  writeActiveEngine(ctx, engine);
  return {
    alreadyRunning: false,
    prepared: preparation.changed,
    prepareDetail: preparation.detail,
    started: start.started,
    startDetail: start.detail,
  };
}

export type FreshInstallOutcome = {
  engine?: ManagedEngine;
  failures: InstallAttemptFailure[];
  notes: string[];
};

function aggregateFailure(failures: InstallAttemptFailure[], notes: string[]): SetupError {
  const hints = new Set<string>();
  for (const failure of failures) for (const hint of failure.hints) hints.add(hint);
  for (const note of notes) hints.add(note);
  return new SetupError("No local PostgreSQL environment could be installed or started.", {
    detail: failures.map(failure => [
      `${failure.label}: ${failure.message}`,
      failure.detail ? failure.detail.split("\n").slice(0, 12).join("\n") : "",
    ].filter(Boolean).join("\n")).join("\n\n") || undefined,
    hints: [...hints],
  });
}

/** Install and start a fresh candidate, falling through to the next candidate on failure. */
export async function installFirstFreshEngine(
  ctx: EngineContext,
  candidates: FreshEngineBuilder[],
  notes: string[] = [],
): Promise<FreshInstallOutcome> {
  if (candidates.length === 0) {
    throw aggregateFailure([{ kind: "docker", label: "local PostgreSQL", message: "No installation method is available.", hints: [] }], notes);
  }
  if (candidates.length === 1) {
    const candidate = candidates[0];
    let engine: ManagedEngine | undefined;
    try {
      engine = await candidate.build();
      await engine.prepare();
      engine.saveState();
      await engine.start();
      engine.markStarted();
      writeActiveEngine(ctx, engine);
      return { engine, failures: [], notes };
    } catch (error) {
      const setup = error instanceof SetupError ? error : new SetupError(errorMessage(error));
      const failure: InstallAttemptFailure = {
        kind: candidate.kind,
        label: candidate.label,
        message: setup.message,
        hints: setup.hints,
        detail: setup.detail,
      };
      throw aggregateFailure([failure], notes);
    }
  }
  const result = await installFreshEngine(ctx, candidates);
  if (!result.engine) throw aggregateFailure(result.failures, notes);
  return { engine: result.engine, failures: result.failures, notes };
}
