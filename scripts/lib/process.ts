import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";

const MAX_CAPTURE = 256 * 1024;

export type CommandResult = {
  file: string;
  args: string[];
  status: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  error?: NodeJS.ErrnoException;
  durationMs: number;
};

export type RunOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  input?: string | Buffer;
  /** Keep at most this many trailing characters of each output stream. */
  maxOutput?: number;
  /** Optional filter applied to both streams before they are stored. */
  redact?: (text: string) => string;
  /**
   * Resolve when the direct child exits even if a daemon it spawned still
   * holds the stdout/stderr pipes open (pg0 and pg_ctl start do this). Without
   * this option Node's `close` event can wait forever for the daemon.
   */
  resolveOnExit?: boolean;
};

function truncate(text: string, max: number) {
  return text.length > max ? text.slice(text.length - max) : text;
}

/**
 * Locate an executable without shelling out to `where`/`which`. Scanning PATH
 * ourselves keeps startup fast and avoids platform-specific quoting problems.
 */
export function whichSync(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (command.includes("/") || command.includes("\\")) {
    return isExecutable(command) ? path.resolve(command) : null;
  }
  const pathValue = env.PATH ?? env.Path ?? "";
  const directories = pathValue.split(path.delimiter).filter(Boolean);
  const extensions = process.platform === "win32"
    ? (env.PATHEXT || ".COM;.EXE;.BAT;.CMD")
      .split(";")
      .filter(Boolean)
      .map(extension => extension.toLowerCase())
    : [""];
  const hasKnownExtension = process.platform === "win32" && extensions.some(extension => command.toLowerCase().endsWith(extension));
  for (const directory of directories) {
    for (const extension of hasKnownExtension ? [""] : extensions) {
      const candidate = path.join(directory, command + extension);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

function isExecutable(file: string) {
  try {
    if (!statSync(file).isFile()) return false;
    if (process.platform !== "win32") accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Run a command and capture its output with a hard timeout. Never throws for a non-zero exit. */
export function runCapture(file: string, args: string[], options: RunOptions = {}): Promise<CommandResult> {
  const started = Date.now();
  const maxOutput = options.maxOutput ?? MAX_CAPTURE;
  const filter = options.redact ?? (text => text);
  return new Promise(resolve => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    let exitTimer: NodeJS.Timeout | undefined;
    let child: ChildProcess | undefined;

    const finish = (result: Omit<CommandResult, "file" | "args" | "stdout" | "stderr" | "timedOut" | "durationMs">) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (exitTimer) clearTimeout(exitTimer);
      resolve({
        file,
        args,
        stdout: filter(truncate(stdout, maxOutput)),
        stderr: filter(truncate(stderr, maxOutput)),
        timedOut,
        durationMs: Date.now() - started,
        ...result,
      });
      if (options.resolveOnExit) {
        // Release inherited pipes so the setup process can exit even while the
        // newly started PostgreSQL daemon keeps running.
        try { child?.stdout?.destroy(); } catch { /* already closed */ }
        try { child?.stderr?.destroy(); } catch { /* already closed */ }
      }
    };

    let spawned: ChildProcess;
    try {
      const spawnOptions: SpawnOptions = {
        cwd: options.cwd,
        env: options.env,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      };
      spawned = spawn(file, args, spawnOptions);
      child = spawned;
    } catch (error) {
      finish({ status: null, signal: null, error: error as NodeJS.ErrnoException });
      return;
    }

    spawned.stdout?.on("data", chunk => { stdout = truncate(stdout + String(chunk), maxOutput * 2); });
    spawned.stderr?.on("data", chunk => { stderr = truncate(stderr + String(chunk), maxOutput * 2); });
    spawned.on("error", error => finish({ status: null, signal: null, error: error as NodeJS.ErrnoException }));
    spawned.on("close", (code, signal) => finish({ status: code, signal }));
    spawned.on("exit", (code, signal) => {
      if (!options.resolveOnExit || settled) return;
      // Let already-buffered output reach the pipes, then resolve without
      // waiting for a grandchild daemon to release the write ends.
      exitTimer = setTimeout(() => finish({ status: code, signal }), 200);
      exitTimer.unref?.();
    });

    if (options.input !== undefined) {
      spawned.stdin?.end(options.input);
    } else {
      spawned.stdin?.end();
    }

    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        spawned.kill();
        // If a process ignores SIGTERM (or Windows refuses to terminate a
        // wrapped command), resolve shortly after instead of hanging forever.
        // Keep this timer referenced so the command cannot leave Node waiting
        // forever or exit without reporting the timeout.
        setTimeout(() => finish({ status: null, signal: null }), 3_000);
      }, options.timeoutMs);
      timer.unref?.();
    }
  });
}

export class CommandFailure extends Error {
  readonly result: CommandResult;
  constructor(label: string, result: CommandResult) {
    const detail = (result.stderr || result.stdout).trim().split(/\r?\n/).slice(-8).join("\n");
    super(`${label} failed${result.status !== null ? ` (exit ${result.status})` : ""}${result.timedOut ? " after timing out" : ""}${detail ? `: ${detail}` : ""}`);
    this.name = "CommandFailure";
    this.result = result;
  }
}

export async function runChecked(file: string, args: string[], label: string, options: RunOptions = {}) {
  const result = await runCapture(file, args, options);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new CommandFailure(label, result);
  return result;
}

export async function isPortFree(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

export async function pickFreePort(options: {
  preferred?: number;
  avoid?: Set<number>;
  /** Host interface Next.js will bind. */
  host?: string;
  env?: NodeJS.ProcessEnv;
} = {}): Promise<number> {
  const env = options.env ?? process.env;
  const host = options.host ?? "127.0.0.1";
  const avoid = options.avoid ?? new Set<number>();
  const requested = env.OSSD_PG_PORT?.trim();
  if (requested) {
    if (!/^\d+$/.test(requested)) throw new Error("OSSD_PG_PORT must be a port number between 1024 and 65535.");
    const port = Number(requested);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      throw new Error("OSSD_PG_PORT must be a port number between 1024 and 65535.");
    }
    if (!(await isPortFree(port, host))) throw new Error(`OSSD_PG_PORT=${port} is already in use on ${host}.`);
    return port;
  }
  const preferred = options.preferred ?? 5432;
  const candidates = [preferred];
  for (let port = 5432; port <= 5450; port++) if (port !== preferred) candidates.push(port);
  for (let extra = 0; extra < 20; extra++) candidates.push(55000 + extra);
  for (const port of candidates) {
    if (avoid.has(port)) continue;
    if (await isPortFree(port, host)) return port;
  }
  throw new Error("No free local port was found for PostgreSQL (tried 5432-5450 and 55000-55019). Set OSSD_PG_PORT to a free port.");
}

export function ensureDir(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
}

/** Atomic private write. On Windows file modes are advisory, but the app data directory is still user-scoped. */
export function writePrivateFile(file: string, content: string | Buffer) {
  ensureDir(path.dirname(file));
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    writeFileSync(temporary, content, { mode: 0o600 });
    try {
      renameSync(temporary, file);
    } catch {
      // Windows can reject replacing a file while another process briefly has it open.
      try { rmSync(file, { force: true }); } catch { /* best effort */ }
      renameSync(temporary, file);
    }
  } finally {
    try { rmSync(temporary, { force: true }); } catch { /* already renamed */ }
  }
}

export function readTextIfExists(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function tailLines(text: string, lines = 25) {
  const all = text.replace(/\r\n/g, "\n").trimEnd().split("\n");
  return all.slice(-lines).join("\n");
}

export function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
    if (signal) {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new Error("Aborted"));
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

export function fileExists(file: string) {
  return existsSync(file);
}
