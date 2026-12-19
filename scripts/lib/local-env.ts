import { readFileSync } from "node:fs";
import path from "node:path";
import type { LocalPlan, SqlitePlan } from "../detect-database";
import type { ManagedEngine } from "./engines";
import { SetupError } from "./errors";
import {
  ensureLocalEnvIgnored,
  localEnvFile,
  upsertEnvBlock,
  writeEnvFile,
  type ProjectEnv,
} from "./env-file";
import { managedHome } from "./paths";

export type PersistEnvResult = {
  changed: boolean;
  file?: string;
  writtenKeys: string[];
  skippedKeys: string[];
  gitignoreChanged: boolean;
  note?: string;
};

function autostartValue(env: ProjectEnv) {
  const raw = env.values.OSSD_PG_AUTOSTART?.trim();
  if (raw === "0") return "0";
  return "1";
}

/**
 * Update .env.local only when this tool is responsible for the local database
 * configuration. An explicitly configured DATABASE_URL and all unrelated lines
 * are preserved. For a loopback DATABASE_URL that was configured without the
 * local-mode flags, only the missing flags are supplemented (and only when the
 * URL came from a development env file, not the transient shell environment).
 */
export async function persistLocalEnvironment(options: {
  root: string;
  projectEnv: ProjectEnv;
  plan: LocalPlan;
  engine?: ManagedEngine;
}): Promise<PersistEnvResult> {
  const { root, projectEnv, plan, engine } = options;
  const empty: PersistEnvResult = { changed: false, writtenKeys: [], skippedKeys: [], gitignoreChanged: false };

  let updates: Record<string, string>;
  // Never overwrite a non-empty value that the user keeps outside the block.
  // This also lets `OSSD_DEV_DATABASE=postgres` override an unmanaged
  // OSSD_LOCAL_POSTGRES=0 for the current run without rewriting the user's line.
  let skipConflicts = plan.source !== "explicit";
  if (plan.source === "auto") {
    if (!engine) throw new SetupError("Cannot write local environment settings without a prepared database.");
    updates = {
      OSSD_LOCAL_POSTGRES: "1",
      OSSD_PG_AUTOSTART: autostartValue(projectEnv),
      OSSD_PG_ENGINE: engine.kind,
      DATABASE_URL: engine.appUrl,
    };
  } else if (plan.source === "inferred") {
    const source = projectEnv.sources.DATABASE_URL;
    if (!source || source === "process.env") {
      return {
        ...empty,
        note: "DATABASE_URL came from the shell environment; only this run uses local-mode flags. The shell configuration was not changed.",
      };
    }
    updates = { OSSD_LOCAL_POSTGRES: "1" };
    if (engine) {
      updates.OSSD_PG_ENGINE = engine.kind;
      updates.OSSD_PG_AUTOSTART = autostartValue(projectEnv);
    }
  } else {
    // Explicit local configuration is user-owned. Never rewrite it.
    return empty;
  }

  const file = localEnvFile(root);
  const gitignore = await ensureLocalEnvIgnored(root);
  let current = "";
  try {
    current = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  let result;
  try {
    result = upsertEnvBlock(current, updates, { skipConflicts });
  } catch (error) {
    if (error instanceof SetupError) {
      error.hints.push("No environment file was changed.");
    }
    throw error;
  }
  let changed = false;
  if (result.changed) {
    writeEnvFile(file, result.text);
    changed = true;
  }
  const skippedNote = result.skippedKeys.length > 0
    ? `Preserved existing environment keys: ${result.skippedKeys.join(", ")}.`
    : undefined;
  return {
    changed,
    file: result.writtenKeys.length > 0 ? file : undefined,
    writtenKeys: result.writtenKeys,
    skippedKeys: result.skippedKeys,
    gitignoreChanged: gitignore.changed,
    note: skippedNote,
  };
}

/**
 * Make the values used for this run explicit for the child Next.js process.
 * The shell environment is modified in place here intentionally; the files on
 * disk are only changed by persistLocalEnvironment.
 */
export function applyLocalRuntimeEnv(options: {
  projectEnv: ProjectEnv;
  plan: LocalPlan | SqlitePlan;
  engine?: ManagedEngine;
  target?: NodeJS.ProcessEnv;
}) {
  const { projectEnv, plan, engine } = options;
  const target = options.target ?? process.env;
  const set = (key: string, value: string | undefined) => {
    if (value === undefined) {
      delete target[key];
      delete projectEnv.values[key];
      return;
    }
    target[key] = value;
    projectEnv.values[key] = value;
  };

  if (plan.mode === "sqlite") {
    if (plan.runtimeLocalFlag === "0") {
      set("OSSD_LOCAL_POSTGRES", "0");
      set("OSSD_PG_AUTOSTART", undefined);
    }
    return;
  }
  if (plan.mode !== "local") return;

  set("OSSD_LOCAL_POSTGRES", "1");
  if (engine) {
    set("OSSD_PG_AUTOSTART", autostartValue(projectEnv));
    set("OSSD_PG_ENGINE", engine.kind);
    set("DATABASE_URL", engine.appUrl);
  } else if (plan.databaseUrl) {
    set("OSSD_PG_AUTOSTART", autostartValue(projectEnv));
    set("DATABASE_URL", plan.databaseUrl);
  }
}

export function localEnvNote(home = managedHome()) {
  return `Managed database data stays outside the repository under ${path.normalize(home)}.`;
}
