import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// scripts/lib/paths.ts -> repository root.
export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function projectPath(...parts: string[]) {
  return path.join(PROJECT_ROOT, ...parts);
}

/**
 * User-level directory for everything the development setup manages.
 * It is deliberately outside the repository so credentials and database
 * files can never be committed. OSSD_HOME keeps tests and parallel
 * installations isolated without touching the regular developer setup.
 */
export function managedHome(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.OSSD_HOME?.trim();
  if (override) return path.resolve(override);
  if (process.platform === "win32") {
    return path.join(env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "OSSDHub");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "OSSDHub");
  }
  return path.join(env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "ossd-hub");
}

export function legacyRoot(home: string) {
  return path.join(home, "PostgreSQL");
}

export function nativeRoot(home: string) {
  return path.join(home, "native");
}

export function pg0Root(home: string) {
  return path.join(home, "pg0");
}

export function dockerRoot(home: string) {
  return path.join(home, "docker");
}

export function drizzleDir() {
  return projectPath("drizzle");
}
