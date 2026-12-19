import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { SetupError } from "./errors";
import { PROJECT_ROOT } from "./paths";

export function nextCliPath() {
  return path.join(PROJECT_ROOT, "node_modules", "next", "dist", "bin", "next");
}

export function devPort(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.OSSD_DEV_PORT || env.PORT || "3000";
  if (!/^\d+$/.test(raw)) throw new SetupError(`Invalid development port: ${raw}. Use a number between 1 and 65535.`);
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SetupError(`Invalid development port: ${raw}. Use a number between 1 and 65535.`);
  }
  return port;
}

export function spawnNextDev(options: { port: number; env?: NodeJS.ProcessEnv }): ChildProcess {
  const cli = nextCliPath();
  if (!existsSync(cli)) {
    throw new SetupError("Next.js is not installed.", {
      hints: ["Run `npm install` in the project root and retry."],
    });
  }
  const child = spawn(process.execPath, [cli, "dev", "--webpack", "--port", String(options.port)], {
    cwd: PROJECT_ROOT,
    env: options.env ?? process.env,
    stdio: "inherit",
    windowsHide: false,
  });
  return child;
}

export function localAddress(port: number) {
  return `http://localhost:${port}`;
}

export function waitForChildExit(child: ChildProcess) {
  return new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve({ code: child.exitCode, signal: child.signalCode });
      return;
    }
    child.once("exit", (code, signal) => resolve({ code, signal }));
    child.once("error", () => resolve({ code: 1, signal: null }));
  });
}

export function nextReadySeconds(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.OSSD_NEXT_READY_SECONDS;
  if (!raw) return 120;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 5 ? Math.min(value, 600) : 120;
}

export async function waitForNextReady(options: {
  port: number;
  child: ChildProcess;
  timeoutMs?: number;
}): Promise<{ ok: true; status: number } | { ok: false; reason: string; exitCode?: number | null }> {
  const timeoutMs = options.timeoutMs ?? nextReadySeconds() * 1000;
  const deadline = Date.now() + timeoutMs;
  const url = `http://127.0.0.1:${options.port}/login`;
  let lastError = "no response yet";
  while (Date.now() < deadline) {
    if (options.child.exitCode !== null || options.child.signalCode !== null) {
      return { ok: false, reason: "Next.js exited before it became ready.", exitCode: options.child.exitCode };
    }
    try {
      const response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(Math.min(20_000, Math.max(2_000, deadline - Date.now()))),
      });
      // Any HTTP response means the dev server is accepting requests. The body
      // is intentionally not consumed; Next may stream or redirect.
      return { ok: true, status: response.status };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (options.child.exitCode !== null || options.child.signalCode !== null) {
        return { ok: false, reason: "Next.js exited before it became ready.", exitCode: options.child.exitCode };
      }
      await new Promise(resolve => setTimeout(resolve, 800));
    }
  }
  return { ok: false, reason: `Next.js did not answer on ${url} within ${Math.round(timeoutMs / 1000)}s (${lastError}).` };
}
