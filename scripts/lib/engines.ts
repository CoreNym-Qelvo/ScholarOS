import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import {
  DOCKER_COMPOSE_FILE,
  DOCKER_COMPOSE_PROJECT,
  DOCKER_IMAGE,
  LOCAL_ADMIN_DATABASE,
  LOCAL_ADMIN_USER,
  LOCAL_APP_USER,
  LOCAL_DATABASE,
  PG0_ASSETS,
  PG0_INSTANCE,
  PG0_VERSION,
  type Pg0AssetKey,
} from "./constants";
import { compareVersions, detectDocker, type DockerInfo, type PlatformInfo } from "../detect-platform";
import { downloadVerified, sha256File } from "./download";
import { SetupError, errorMessage, redactSecrets } from "./errors";
import { parseEnvText } from "./env-file";
import { ENGINE_LABELS, isEngineKind, type EngineKind } from "./engine-types";
import {
  dockerRoot,
  legacyRoot,
  managedHome,
  nativeRoot,
  pg0Root,
  projectPath,
  PROJECT_ROOT,
} from "./paths";
import {
  ensureDir,
  pickFreePort,
  readTextIfExists,
  runCapture,
  tailLines,
  whichSync,
  writePrivateFile,
} from "./process";
import { databaseUrl, withDatabase } from "./sql";
import { checkDatabaseConnection, databaseWaitSeconds, waitForDatabase, waitForDatabaseStop } from "../wait-for-database";
import { isAppLocalHost, parsePostgresUrl, type PostgresUrlInfo } from "../detect-database";

export type EngineContext = {
  home: string;
  platform: PlatformInfo;
  env: NodeJS.ProcessEnv;
};

export type EnginePreparation = { changed: boolean; detail: string };
export type EngineStartResult = { started: boolean; detail: string };
export type EngineStopResult = { stopped: boolean; detail: string };

export interface ManagedEngine {
  kind: EngineKind;
  label: string;
  home: string;
  port: number;
  database: string;
  adminUser: string;
  adminPassword: string;
  adminDatabase: string;
  appUser: string;
  appPassword: string;
  stateFile?: string;
  logFile?: string;
  pgVersion?: string;
  isNew: boolean;
  stage?: EngineStage;
  readonly adminUrl: string;
  readonly appUrl: string;
  readonly adminTargetUrl: string;
  prepare(): Promise<EnginePreparation>;
  start(): Promise<EngineStartResult>;
  stop(): Promise<EngineStopResult>;
  isReady(): Promise<boolean>;
  isInstalled(): boolean;
  saveState(): void;
  markStarted(): void;
  markConfigured(): void;
  setConnection(appPassword: string, database: string): void;
  matchesConfiguredUrl(info: PostgresUrlInfo): boolean;
  getLogTail(lines?: number): Promise<string>;
  describe(): string;
}

export type EngineStage = "planned" | "started" | "configured";

type StoredEngineState = {
  version: 1;
  engine: "native" | "pg0" | "docker";
  port: number;
  database: string;
  adminUser: string;
  adminDatabase: string;
  adminPassword: string;
  appUser: string;
  appPassword: string;
  createdAt: string;
  updatedAt: string;
  stage?: EngineStage;
  [key: string]: unknown;
};

type EngineInit = {
  port: number;
  database?: string;
  adminUser?: string;
  adminDatabase?: string;
  adminPassword: string;
  appPassword: string;
  createdAt?: string;
  stage?: EngineStage;
  stateFile?: string;
  logFile?: string;
};

export function generatePassword() {
  return randomBytes(32).toString("hex");
}

export function exeName(binDir: string, name: string) {
  return path.join(binDir, process.platform === "win32" && !name.toLowerCase().endsWith(".exe") ? `${name}.exe` : name);
}

function startTimeoutSeconds(env: NodeJS.ProcessEnv, fallback: number) {
  const raw = env.OSSD_DB_START_TIMEOUT_SECONDS;
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 1 ? Math.min(value, 3600) : fallback;
}

function waitTimeoutMs(env: NodeJS.ProcessEnv, fallbackSeconds?: number) {
  if (fallbackSeconds !== undefined) return fallbackSeconds * 1000;
  return databaseWaitSeconds(env) * 1000;
}

function nativeToolEnv(base: NodeJS.ProcessEnv, binDir: string, libDir?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  const pathKey = process.platform === "win32" && !("PATH" in env) && "Path" in env ? "Path" : "PATH";
  env[pathKey] = `${binDir}${path.delimiter}${env[pathKey] ?? ""}`;
  if (libDir) {
    if (process.platform === "linux") env.LD_LIBRARY_PATH = `${libDir}${path.delimiter}${env.LD_LIBRARY_PATH ?? ""}`;
    if (process.platform === "darwin") env.DYLD_LIBRARY_PATH = `${libDir}${path.delimiter}${env.DYLD_LIBRARY_PATH ?? ""}`;
  }
  return env;
}

function safeLogTail(text: string, secrets: string[], lines = 25) {
  return tailLines(redactSecrets(text, secrets), lines);
}

function logHint(file: string) {
  return `Read the PostgreSQL log for details: ${file}`;
}

function validateStoredState(raw: unknown, file: string, expected: "native" | "pg0" | "docker"): StoredEngineState {
  const invalid = (reason: string): never => {
    throw new SetupError(`Existing ${expected} database metadata is incomplete or invalid: ${file}`, {
      detail: reason,
      hints: [
        "No database was modified or deleted. Restore the metadata file from a backup, or fix it manually.",
        "The setup will not create a second database while existing managed data or metadata is present.",
      ],
    });
  };
  if (!raw || typeof raw !== "object") invalid("The file is not a JSON object.");
  const state = raw as Record<string, unknown>;
  if (state.engine !== expected) invalid(`Expected engine "${expected}", found "${String(state.engine)}".`);
  const port = state.port;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1024 || port > 65535) invalid("port is not a valid local TCP port.");
  for (const key of ["database", "adminUser", "adminPassword", "appUser", "appPassword"] as const) {
    if (typeof state[key] !== "string" || !(state[key] as string)) invalid(`${key} is missing or empty.`);
  }
  if (state.appUser !== LOCAL_APP_USER) invalid(`appUser must be ${LOCAL_APP_USER}.`);
  if (state.database === "postgres" || state.database === "template0" || state.database === "template1") invalid("database must be a project database, not a system database.");
  if (!/^[A-Za-z_][A-Za-z0-9_$-]{0,62}$/.test(state.database as string)) invalid("database contains unsupported characters.");
  if (typeof state.adminDatabase !== "string" || !state.adminDatabase) state.adminDatabase = LOCAL_ADMIN_DATABASE;
  if (state.stage !== undefined && !["planned", "started", "configured"].includes(state.stage as string)) invalid("stage is invalid.");
  const now = new Date().toISOString();
  return {
    ...state,
    version: 1,
    engine: expected,
    port,
    database: state.database as string,
    adminUser: state.adminUser as string,
    adminDatabase: state.adminDatabase as string,
    adminPassword: state.adminPassword as string,
    appUser: LOCAL_APP_USER,
    appPassword: state.appPassword as string,
    createdAt: typeof state.createdAt === "string" ? state.createdAt : now,
    updatedAt: typeof state.updatedAt === "string" ? state.updatedAt : now,
    stage: state.stage as EngineStage | undefined,
  } as StoredEngineState;
}

function readEngineState(file: string, expected: "native" | "pg0" | "docker"): StoredEngineState | null {
  const text = readTextIfExists(file);
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new SetupError(`Existing ${expected} database metadata is not valid JSON: ${file}`, {
      detail: errorMessage(error),
      hints: [
        "No database was modified or deleted. Restore or repair the metadata file.",
        "See the development-environment documentation for the metadata locations.",
      ],
    });
  }
  return validateStoredState(parsed, file, expected);
}

abstract class BaseEngine implements ManagedEngine {
  abstract kind: EngineKind;
  abstract label: string;
  home: string;
  port: number;
  database: string;
  adminUser: string;
  adminPassword: string;
  adminDatabase: string;
  appUser = LOCAL_APP_USER;
  appPassword: string;
  stateFile?: string;
  logFile?: string;
  isNew = true;
  stage: EngineStage;
  protected ctx: EngineContext;
  protected createdAt: string;

  protected constructor(ctx: EngineContext, init: EngineInit) {
    this.ctx = ctx;
    this.home = ctx.home;
    this.port = init.port;
    this.database = init.database ?? LOCAL_DATABASE;
    this.adminUser = init.adminUser ?? LOCAL_ADMIN_USER;
    this.adminDatabase = init.adminDatabase ?? LOCAL_ADMIN_DATABASE;
    this.adminPassword = init.adminPassword;
    this.appPassword = init.appPassword;
    this.stateFile = init.stateFile;
    this.logFile = init.logFile;
    this.createdAt = init.createdAt ?? new Date().toISOString();
    this.stage = init.stage ?? "planned";
  }

  get adminUrl() {
    return databaseUrl("127.0.0.1", this.port, this.adminUser, this.adminPassword, this.adminDatabase);
  }

  get appUrl() {
    return databaseUrl("127.0.0.1", this.port, this.appUser, this.appPassword, this.database);
  }

  get adminTargetUrl() {
    return withDatabase(this.adminUrl, this.database);
  }

  setConnection(appPassword: string, database: string) {
    this.appPassword = appPassword;
    this.database = database;
  }

  matchesConfiguredUrl(info: PostgresUrlInfo) {
    return info.port === this.port && info.user === LOCAL_APP_USER && info.hostname !== "";
  }

  async isReady() {
    return (await checkDatabaseConnection(this.adminUrl, 2_500)).ok;
  }

  abstract isInstalled(): boolean;
  abstract prepare(): Promise<EnginePreparation>;
  abstract start(): Promise<EngineStartResult>;
  abstract stop(): Promise<EngineStopResult>;

  protected statePayload(): StoredEngineState {
    return {
      version: 1,
      engine: this.kind as "native" | "pg0" | "docker",
      port: this.port,
      database: this.database,
      adminUser: this.adminUser,
      adminDatabase: this.adminDatabase,
      adminPassword: this.adminPassword,
      appUser: this.appUser,
      appPassword: this.appPassword,
      createdAt: this.createdAt,
      updatedAt: new Date().toISOString(),
      stage: this.stage,
      ...this.stateExtras(),
    };
  }

  protected stateExtras(): Record<string, unknown> {
    return {};
  }

  saveState() {
    if (!this.stateFile) return;
    writePrivateFile(this.stateFile, JSON.stringify(this.statePayload(), null, 2) + "\n");
  }

  markStarted() {
    this.stage = "started";
    this.saveState();
  }

  markConfigured() {
    this.stage = "configured";
    this.saveState();
  }

  async getLogTail(lines = 25): Promise<string> {
    if (!this.logFile) return "";
    const text = readTextIfExists(this.logFile);
    return text ? safeLogTail(text, [this.adminPassword, this.appPassword], lines) : "";
  }

  describe() {
    return `${this.label} on 127.0.0.1:${this.port}/${this.database}`;
  }
}

/* -------------------------------------------------------------------------- */
/* Legacy managed Windows installation (kept for existing OSSD Hub workspaces) */
/* -------------------------------------------------------------------------- */

export class LegacyEngine extends BaseEngine {
  kind = "legacy" as const;
  label = "existing PostgreSQL";
  binDir: string;
  dataDir: string;
  root: string;

  constructor(ctx: EngineContext, init: EngineInit & { binDir: string; dataDir: string; root: string }) {
    super(ctx, { ...init, logFile: path.join(init.root, "server.log") });
    this.binDir = init.binDir;
    this.dataDir = init.dataDir;
    this.root = init.root;
    this.isNew = false;
    this.stage = "configured";
    this.stateFile = undefined;
  }

  protected stateExtras() {
    return {};
  }

  override saveState() {
    // The legacy installation owns app.env/admin.pw; setup never rewrites those files.
  }

  override markStarted() { this.stage = "started"; }
  override markConfigured() { this.stage = "configured"; }

  isInstalled() {
    return existsSync(path.join(this.dataDir, "PG_VERSION"));
  }

  private tool(name: string) {
    return exeName(this.binDir, name);
  }

  async prepare(): Promise<EnginePreparation> {
    return { changed: false, detail: "using the existing managed PostgreSQL installation" };
  }

  async start(): Promise<EngineStartResult> {
    if (await this.isReady()) return { started: false, detail: "already running" };
    const timeout = startTimeoutSeconds(this.ctx.env, 60);
    const log = this.logFile!;
    const result = await runCapture(this.tool("pg_ctl"), ["-D", this.dataDir, "-l", log, "-w", "-t", String(timeout), "start"], {
      cwd: this.root,
      env: nativeToolEnv(this.ctx.env, this.binDir, path.join(this.root, "pgsql", "lib")),
      timeoutMs: (timeout + 15) * 1000,
      redact: text => redactSecrets(text, [this.adminPassword, this.appPassword]),
      resolveOnExit: true,
    });
    if (result.error || result.status !== 0 || result.timedOut) {
      const detail = await this.getLogTail(20);
      throw new SetupError(result.timedOut
        ? `Timed out after ${timeout}s while starting the existing PostgreSQL installation.`
        : "The existing PostgreSQL installation could not be started.", {
        detail: [safeLogTail(result.stderr || result.stdout, [this.adminPassword, this.appPassword], 12), detail].filter(Boolean).join("\n"),
        hints: [
          logHint(log),
          "Check whether another process is using the configured port, and inspect the log for a stale lock or incompatible data directory.",
          "The setup never deletes or reinitializes an existing data directory. Back it up before making manual changes.",
        ],
      });
    }
    try {
      await waitForDatabase(this.adminUrl, { timeoutMs: Math.min(waitTimeoutMs(this.ctx.env), 60_000), label: "Existing PostgreSQL" });
    } catch (error) {
      const wrapped = error instanceof SetupError ? error : new SetupError(errorMessage(error));
      wrapped.hints.push(logHint(log));
      throw wrapped;
    }
    return { started: true, detail: "existing service started" };
  }

  async stop(): Promise<EngineStopResult> {
    if (!(await this.isReady())) return { stopped: false, detail: "already stopped" };
    const result = await runCapture(this.tool("pg_ctl"), ["-D", this.dataDir, "-m", "fast", "-w", "-t", "60", "stop"], {
      cwd: this.root,
      env: nativeToolEnv(this.ctx.env, this.binDir, path.join(this.root, "pgsql", "lib")),
      timeoutMs: 75_000,
      redact: text => redactSecrets(text, [this.adminPassword, this.appPassword]),
    });
    if (result.error || result.status !== 0) {
      throw new SetupError("The existing managed PostgreSQL service could not be stopped.", {
        detail: safeLogTail(result.stderr || result.stdout, [this.adminPassword, this.appPassword], 12),
        hints: [logHint(this.logFile!), "Check for active connections or run `pg_ctl stop` manually."],
      });
    }
    await waitForDatabaseStop(this.adminUrl, 20_000);
    return { stopped: true, detail: "stopped (data retained)" };
  }

  describe() {
    return `existing PostgreSQL on 127.0.0.1:${this.port}/${this.database}`;
  }
}

export function discoverLegacyEngine(ctx: EngineContext): LegacyEngine | null {
  const root = legacyRoot(ctx.home);
  const dataDir = path.join(root, "data");
  if (!existsSync(dataDir)) return null;
  if (!existsSync(path.join(dataDir, "PG_VERSION"))) return null;
  const binDir = path.join(root, "pgsql", "bin");
  const pgCtl = exeName(binDir, "pg_ctl");
  const appEnvFile = path.join(root, "app.env");
  const adminFile = path.join(root, "admin.pw");
  const missing = [pgCtl, appEnvFile, adminFile].filter(file => !existsSync(file));
  if (missing.length > 0) {
    throw new SetupError("Existing managed PostgreSQL data was found, but its configuration files are incomplete.", {
      detail: `Data directory: ${dataDir}\nMissing: ${missing.map(file => path.relative(root, file)).join(", ")}`,
      hints: [
        "No database file was changed or deleted. The setup refuses to create a second database over an existing one.",
        "Restore the missing files from backup if this workspace contains data you need.",
        "If the directory is only an abandoned experiment, move it aside manually and rerun `npm run dev`.",
      ],
    });
  }
  let variables: Record<string, string> = {};
  try {
    variables = Object.fromEntries(parseEnvText(readFileSync(appEnvFile, "utf8")).map(entry => [entry.key, entry.value]));
  } catch (error) {
    throw new SetupError(`Could not read the existing PostgreSQL configuration at ${appEnvFile}.`, { detail: errorMessage(error) });
  }
  const info = parsePostgresUrl(variables.DATABASE_URL);
  const adminPassword = readFileSync(adminFile, "utf8").trim();
  if (!info || !isAppLocalHost(info.hostname) || info.user !== LOCAL_APP_USER || !info.password || !adminPassword) {
    throw new SetupError("Existing managed PostgreSQL configuration is not a valid loopback application connection.", {
      detail: `Check ${appEnvFile} and ${adminFile}.`,
      hints: [
        "The setup will not guess credentials or replace an existing data directory.",
        "Restore the configuration from backup or move the managed directory aside manually before provisioning a new local database.",
      ],
    });
  }
  return new LegacyEngine(ctx, {
    root,
    binDir,
    dataDir,
    port: info.port,
    database: info.database,
    adminUser: LOCAL_ADMIN_USER,
    adminPassword,
    appPassword: info.password,
    createdAt: statSync(path.join(dataDir, "PG_VERSION")).mtime.toISOString(),
    stage: "configured",
  });
}

/* -------------------------------------------------------------------------- */
/* System PostgreSQL binaries, used for a project-owned native cluster        */
/* -------------------------------------------------------------------------- */

export type SystemPostgresInfo = {
  binDir: string;
  shareDir: string;
  libDir?: string;
  version: string;
  major: number;
  hasVector: boolean;
  source: string;
};

function directoryExists(dir: string) {
  try { return statSync(dir).isDirectory(); } catch { return false; }
}

function expandVersionDirs(base: string, pattern: RegExp): string[] {
  let entries: string[];
  try { entries = readdirSync(base, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name); } catch { return []; }
  return entries.filter(name => pattern.test(name)).map(name => path.join(base, name, "bin"));
}

function systemPostgresBinDirs(platform: PlatformInfo, env: NodeJS.ProcessEnv) {
  const dirs = new Set<string>();
  for (const command of ["pg_config", "postgres", "psql"]) {
    const resolved = whichSync(command, env);
    if (resolved) dirs.add(path.dirname(resolved));
  }
  if (platform.os === "windows") {
    const bases = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "Programs") : undefined].filter(Boolean) as string[];
    for (const base of bases) {
      for (const dir of expandVersionDirs(path.join(base, "PostgreSQL"), /^\d+/)) dirs.add(dir);
    }
  } else if (platform.os === "macos") {
    for (const prefix of ["/opt/homebrew/opt", "/usr/local/opt"]) {
      for (const dir of expandVersionDirs(prefix, /^postgresql(@\d+)?$/)) dirs.add(dir);
    }
    for (const dir of expandVersionDirs("/Applications/Postgres.app/Contents/Versions", /^\d+/)) dirs.add(dir);
  } else {
    for (const base of ["/usr/lib/postgresql", "/opt/postgresql", "/usr/pgsql"]) {
      for (const dir of expandVersionDirs(base, /^\d+/)) dirs.add(dir);
    }
    for (const base of ["/usr/pgsql"]) {
      // /usr/pgsql-16/bin style directories.
      try {
        for (const name of readdirSync(base, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)) {
          if (/^\d+/.test(name)) dirs.add(path.join(base, name, "bin"));
        }
      } catch { /* optional */ }
    }
    for (const dir of ["/usr/local/pgsql/bin"]) if (directoryExists(dir)) dirs.add(dir);
  }
  return [...dirs].filter(directoryExists);
}

export async function inspectSystemPostgres(platform: PlatformInfo, env: NodeJS.ProcessEnv): Promise<SystemPostgresInfo[]> {
  // PostgreSQL (and pg0) refuse to run as root. Running a project cluster as root is never attempted.
  if (platform.isRoot) return [];
  const seen = new Set<string>();
  const candidates: SystemPostgresInfo[] = [];
  for (const binDir of systemPostgresBinDirs(platform, env)) {
    const pgConfig = exeName(binDir, "pg_config");
    if (!existsSync(pgConfig)) continue;
    const realKey = binDir.toLowerCase();
    if (seen.has(realKey)) continue;
    seen.add(realKey);
    const versionResult = await runCapture(pgConfig, ["--version"], { env, timeoutMs: 6_000 });
    if (versionResult.status !== 0) continue;
    const versionMatch = /PostgreSQL\s+([\d.]+)/i.exec(versionResult.stdout);
    if (!versionMatch) continue;
    const version = versionMatch[1];
    const major = Number(version.split(".")[0]);
    if (!Number.isFinite(major) || major < 16) continue;
    const [binResult, shareResult, libResult] = await Promise.all([
      runCapture(pgConfig, ["--bindir"], { env, timeoutMs: 6_000 }),
      runCapture(pgConfig, ["--sharedir"], { env, timeoutMs: 6_000 }),
      runCapture(pgConfig, ["--pkglibdir"], { env, timeoutMs: 6_000 }),
    ]);
    const resolvedBin = binResult.status === 0 ? binResult.stdout.trim() : binDir;
    const shareDir = shareResult.status === 0 ? shareResult.stdout.trim() : "";
    if (!shareDir) continue;
    const requiredTools = ["initdb", "pg_ctl", "postgres"].map(name => exeName(resolvedBin, name));
    if (!requiredTools.every(file => existsSync(file))) continue;
    candidates.push({
      binDir: resolvedBin,
      shareDir,
      libDir: libResult.status === 0 ? libResult.stdout.trim() : undefined,
      version,
      major,
      hasVector: existsSync(path.join(shareDir, "extension", "vector.control")),
      source: "installed PostgreSQL binaries",
    });
  }
  return candidates.sort((a, b) => Number(b.hasVector) - Number(a.hasVector) || b.major - a.major || b.version.localeCompare(a.version));
}

/** Locate installed PostgreSQL 16+ server binaries that include pgvector. */
export async function findSystemPostgres(platform: PlatformInfo, env: NodeJS.ProcessEnv = process.env): Promise<SystemPostgresInfo | null> {
  const candidates = await inspectSystemPostgres(platform, env);
  return candidates.find(candidate => candidate.hasVector) ?? null;
}

export class NativeEngine extends BaseEngine {
  kind = "native" as const;
  label = "native PostgreSQL";
  binDir: string;
  shareDir: string;
  libDir?: string;
  dataDir: string;
  root: string;
  pgVersion: string;
  pgMajor: number;

  constructor(ctx: EngineContext, init: EngineInit & {
    binDir: string;
    shareDir: string;
    libDir?: string;
    dataDir: string;
    root: string;
    pgVersion: string;
    pgMajor: number;
  }) {
    super(ctx, { ...init, logFile: path.join(init.root, "postgres.log") });
    this.binDir = init.binDir;
    this.shareDir = init.shareDir;
    this.libDir = init.libDir;
    this.dataDir = init.dataDir;
    this.root = init.root;
    this.pgVersion = init.pgVersion;
    this.pgMajor = init.pgMajor;
  }

  protected stateExtras() {
    return {
      binDir: this.binDir,
      shareDir: this.shareDir,
      libDir: this.libDir,
      pgVersion: this.pgVersion,
      pgMajor: this.pgMajor,
    };
  }

  isInstalled() {
    return existsSync(path.join(this.dataDir, "PG_VERSION"));
  }

  private tool(name: string) {
    return exeName(this.binDir, name);
  }

  private toolEnv() {
    return nativeToolEnv(this.ctx.env, this.binDir, this.libDir);
  }

  async prepare(): Promise<EnginePreparation> {
    if (this.isInstalled()) return { changed: false, detail: "existing native cluster preserved" };
    if (existsSync(this.dataDir)) {
      throw new SetupError(`The native PostgreSQL data directory exists but is not an initialized cluster: ${this.dataDir}`, {
        hints: ["No files were deleted. Move the incomplete directory aside manually or inspect its contents before retrying."],
      });
    }
    ensureDir(this.root);
    const temporaryData = path.join(this.root, `data.init-${process.pid}-${randomBytes(4).toString("hex")}`);
    const passwordFile = path.join(this.root, `.initdb-pw-${process.pid}-${randomBytes(4).toString("hex")}`);
    writePrivateFile(passwordFile, `${this.adminPassword}\n`);
    const args = [
      "-D", temporaryData,
      "-U", this.adminUser,
      `--pwfile=${passwordFile}`,
      "-A", "scram-sha-256",
      "-E", "UTF8",
      ...(this.pgMajor >= 17
        ? ["--locale=C", "--locale-provider=builtin", "--builtin-locale=C.UTF-8"]
        : ["--locale=C"]),
      "--data-checksums",
      "--no-instructions",
      "-c", "listen_addresses=127.0.0.1",
      "-c", `port=${this.port}`,
      "-c", "password_encryption=scram-sha-256",
      "-c", "log_min_error_statement=panic",
      "-c", "log_parameter_max_length_on_error=0",
      "-c", "timezone=UTC",
    ];
    let moved = false;
    try {
      const result = await runCapture(this.tool("initdb"), args, {
        env: this.toolEnv(),
        timeoutMs: startTimeoutSeconds(this.ctx.env, 180) * 1000,
        redact: text => redactSecrets(text, [this.adminPassword, this.appPassword]),
      });
      if (result.error || result.status !== 0 || result.timedOut) {
        throw new SetupError(result.timedOut ? "Timed out while initializing the native PostgreSQL cluster." : "Could not initialize the native PostgreSQL cluster.", {
          detail: safeLogTail(result.stderr || result.stdout, [this.adminPassword, this.appPassword], 20),
          hints: [
            "The data directory was not created. No existing files were removed.",
            "Check free disk space and permissions in the OSSD Hub data directory, or use Docker / pg0 instead.",
          ],
        });
      }
      if (existsSync(this.dataDir)) {
        throw new SetupError(`The native PostgreSQL data directory appeared while initialization was running: ${this.dataDir}`, {
          hints: ["Initialization was stopped and the temporary directory was discarded; no existing data was replaced."],
        });
      }
      renameSync(temporaryData, this.dataDir);
      moved = true;
    } finally {
      rmSync(passwordFile, { force: true });
      if (!moved) rmSync(temporaryData, { recursive: true, force: true });
    }
    return { changed: true, detail: `initialized PostgreSQL ${this.pgVersion} data directory` };
  }

  async start(): Promise<EngineStartResult> {
    if (await this.isReady()) return { started: false, detail: "already running" };
    if (!this.isInstalled()) throw new SetupError("The native PostgreSQL cluster has not been initialized yet.");
    const timeout = startTimeoutSeconds(this.ctx.env, 60);
    const log = this.logFile!;
    const result = await runCapture(this.tool("pg_ctl"), ["-D", this.dataDir, "-l", log, "-w", "-t", String(timeout), "start"], {
      env: this.toolEnv(),
      timeoutMs: (timeout + 15) * 1000,
      redact: text => redactSecrets(text, [this.adminPassword, this.appPassword]),
      resolveOnExit: true,
    });
    if (result.error || result.status !== 0 || result.timedOut) {
      throw new SetupError(result.timedOut ? `Timed out after ${timeout}s while starting native PostgreSQL.` : "Native PostgreSQL could not be started.", {
        detail: [safeLogTail(result.stderr || result.stdout, [this.adminPassword, this.appPassword], 12), await this.getLogTail(20)].filter(Boolean).join("\n"),
        hints: [
          logHint(log),
          "Check whether another service is using the port. The existing data directory was not changed.",
          "Use Docker or pg0 via OSSD_PG_ENGINE if the installed PostgreSQL binaries cannot run on this system.",
        ],
      });
    }
    try {
      await waitForDatabase(this.adminUrl, { timeoutMs: Math.min(waitTimeoutMs(this.ctx.env), 60_000), label: "Native PostgreSQL" });
    } catch (error) {
      const wrapped = error instanceof SetupError ? error : new SetupError(errorMessage(error));
      wrapped.hints.push(logHint(log));
      throw wrapped;
    }
    return { started: true, detail: "service started" };
  }

  async stop(): Promise<EngineStopResult> {
    if (!this.isInstalled()) return { stopped: false, detail: "no initialized cluster" };
    if (!(await this.isReady())) return { stopped: false, detail: "already stopped" };
    const result = await runCapture(this.tool("pg_ctl"), ["-D", this.dataDir, "-m", "fast", "-w", "-t", "60", "stop"], {
      env: this.toolEnv(),
      timeoutMs: 75_000,
      redact: text => redactSecrets(text, [this.adminPassword, this.appPassword]),
    });
    if (result.error || result.status !== 0) {
      throw new SetupError("The native PostgreSQL service could not be stopped.", {
        detail: safeLogTail(result.stderr || result.stdout, [this.adminPassword, this.appPassword], 12),
        hints: [logHint(this.logFile!), "Check for active connections."],
      });
    }
    await waitForDatabaseStop(this.adminUrl, 20_000);
    return { stopped: true, detail: "stopped (data retained)" };
  }
}

export async function newNativePlan(ctx: EngineContext, port: number, info: SystemPostgresInfo): Promise<NativeEngine> {
  const root = nativeRoot(ctx.home);
  return new NativeEngine(ctx, {
    port,
    root,
    dataDir: path.join(root, "data"),
    binDir: info.binDir,
    shareDir: info.shareDir,
    libDir: info.libDir,
    pgVersion: info.version,
    pgMajor: info.major,
    adminPassword: generatePassword(),
    appPassword: generatePassword(),
    stateFile: path.join(root, "state.json"),
    stage: "planned",
  });
}

export function discoverNativeEngine(ctx: EngineContext): NativeEngine | null {
  const root = nativeRoot(ctx.home);
  const stateFile = path.join(root, "state.json");
  const dataDir = path.join(root, "data");
  const state = readEngineState(stateFile, "native");
  if (!state) {
    if (existsSync(path.join(dataDir, "PG_VERSION"))) {
      throw new SetupError("A native PostgreSQL data directory was found without its OSSD Hub metadata.", {
        detail: `Data directory: ${dataDir}\nMissing: ${stateFile}`,
        hints: [
          "No files were changed. The setup will not adopt an unmanaged data directory automatically.",
          "Restore the metadata file from backup or move the directory aside manually if it is no longer needed.",
        ],
      });
    }
    return null;
  }
  if (!state.binDir || !state.shareDir || !state.pgVersion || typeof state.pgMajor !== "number") {
    throw new SetupError(`Existing native PostgreSQL metadata is incomplete: ${stateFile}`, {
      hints: ["No files were changed. Restore the metadata file or move the managed directory aside manually."],
    });
  }
  const installed = existsSync(path.join(dataDir, "PG_VERSION"));
  if (!installed && state.stage !== "planned") {
    throw new SetupError("Native PostgreSQL metadata exists, but its data directory is missing.", {
      detail: `Expected data directory: ${dataDir}`,
      hints: [
        "No database was created to replace the missing data. Restore the data directory from backup.",
        "If you intentionally removed the old database, move the native state metadata aside manually before rerunning.",
      ],
    });
  }
  if (!existsSync(exeName(state.binDir as string, "pg_ctl"))) {
    throw new SetupError("The installed PostgreSQL binaries used by the native cluster are no longer available.", {
      detail: `Expected binaries in: ${String(state.binDir)}`,
      hints: [
        "Reinstall the same PostgreSQL version or move the native metadata aside manually before using Docker or pg0.",
        "The data directory was left untouched.",
      ],
    });
  }
  return new NativeEngine(ctx, {
    port: state.port,
    database: state.database,
    adminUser: state.adminUser,
    adminDatabase: state.adminDatabase,
    adminPassword: state.adminPassword,
    appPassword: state.appPassword,
    createdAt: state.createdAt,
    stage: state.stage,
    stateFile,
    root,
    dataDir,
    binDir: state.binDir as string,
    shareDir: state.shareDir as string,
    libDir: typeof state.libDir === "string" ? state.libDir : undefined,
    pgVersion: state.pgVersion as string,
    pgMajor: state.pgMajor as number,
  });
}

/* -------------------------------------------------------------------------- */
/* pg0: per-user embedded PostgreSQL 18.7 with pgvector                       */
/* -------------------------------------------------------------------------- */

export class Pg0Engine extends BaseEngine {
  kind = "pg0" as const;
  label = "pg0 embedded PostgreSQL";
  root: string;
  pg0Home: string;
  assetKey: Pg0AssetKey;
  instanceName: string;

  constructor(ctx: EngineContext, init: EngineInit & {
    root: string;
    pg0Home: string;
    assetKey: Pg0AssetKey;
    instanceName?: string;
  }) {
    super(ctx, { ...init, logFile: path.join(init.root, "logs", "pg0-start.log"), stateFile: init.stateFile ?? path.join(init.root, "state.json") });
    this.root = init.root;
    this.pg0Home = init.pg0Home;
    this.assetKey = init.assetKey;
    this.instanceName = init.instanceName ?? PG0_INSTANCE;
  }

  protected stateExtras() {
    return {
      pg0Version: PG0_VERSION,
      assetKey: this.assetKey,
      instanceName: this.instanceName,
      binDir: path.dirname(this.binaryPath()),
      pg0Home: this.pg0Home,
    };
  }

  binaryPath() {
    return path.join(this.root, "bin", `v${PG0_VERSION}`, process.platform === "win32" ? "pg0.exe" : "pg0");
  }

  private env() {
    return { ...this.ctx.env, PG0_HOME: this.pg0Home, PG0_PASSWORD: this.adminPassword };
  }

  private instanceDataDir() {
    return path.join(this.pg0Home, "instances", this.instanceName, "data");
  }

  private instanceMetadataFile() {
    return path.join(this.pg0Home, "instances", this.instanceName, "instance.json");
  }

  isInstalled() {
    return existsSync(this.binaryPath()) && existsSync(this.instanceDataDir());
  }

  async prepare(): Promise<EnginePreparation> {
    const asset = PG0_ASSETS[this.assetKey];
    if (!asset) throw new SetupError(`No pg0 download is defined for ${this.assetKey}.`);
    const binary = this.binaryPath();
    let downloaded = false;
    if (!existsSync(binary) || await sha256File(binary) !== asset.sha256) {
      const result = await downloadVerified(asset.url, binary, {
        sha256: asset.sha256,
        size: asset.size,
        executable: true,
        label: `pg0 ${PG0_VERSION} (${asset.name})`,
      });
      downloaded = result.downloaded;
      if (process.platform !== "win32") {
        try { chmodSync(binary, 0o755); } catch { /* best effort */ }
      }
    }
    const version = await runCapture(binary, ["--version"], { env: this.env(), timeoutMs: 15_000 });
    if (version.error || version.status !== 0 || !version.stdout.includes(PG0_VERSION)) {
      throw new SetupError("The downloaded pg0 runtime could not be executed.", {
        detail: safeLogTail(version.stderr || version.stdout, [this.adminPassword, this.appPassword], 8) || errorMessage(version.error),
        hints: [
          "The binary was verified against its pinned SHA-256 digest but could not run on this system.",
          "Install Docker Desktop/Engine or PostgreSQL 16+ with pgvector as an alternative.",
          "Check whether endpoint security or an unsupported operating-system version blocks the executable.",
        ],
      });
    }
    return { changed: downloaded, detail: downloaded ? `pg0 ${PG0_VERSION} downloaded (${this.assetKey})` : `pg0 ${PG0_VERSION} runtime present` };
  }

  private async info(): Promise<{ running?: boolean; port?: number; data_dir?: string } | null> {
    const binary = this.binaryPath();
    if (!existsSync(binary)) throw new SetupError("The pg0 runtime is missing. Run `npm run dev` again so it can be downloaded.");
    const result = await runCapture(binary, ["info", "--name", this.instanceName, "-o", "json"], {
      env: this.env(),
      timeoutMs: 20_000,
      redact: text => redactSecrets(text, [this.adminPassword, this.appPassword]),
    });
    if (result.status !== 0) {
      if (/no (running )?instance|not found|does not exist/i.test(result.stderr + result.stdout)) return null;
      // A stopped instance still prints JSON on current pg0 versions. If it
      // prints an error instead, let `start` produce the useful diagnostic.
      return null;
    }
    try {
      const parsed = JSON.parse(result.stdout.trim()) as { running?: boolean; port?: number; data_dir?: string };
      return parsed;
    } catch {
      throw new SetupError("pg0 returned output that was not valid JSON while checking its instance.", {
        detail: safeLogTail(result.stdout, [this.adminPassword, this.appPassword], 10),
      });
    }
  }

  /** Locate the PostgreSQL binaries extracted by pg0's own runtime bootstrap. */
  private bundledPostgres(): { binDir: string; libDir: string; major: number } | null {
    const installationRoot = path.join(this.pg0Home, "installation");
    let entries: string[];
    try {
      entries = readdirSync(installationRoot, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
    } catch {
      return null;
    }
    const sorted = entries
      .map(name => ({ name, major: Number(name.split(".")[0]) }))
      .filter(entry => Number.isFinite(entry.major))
      .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }));
    for (const entry of sorted) {
      const binDir = path.join(installationRoot, entry.name, "bin");
      if (!existsSync(exeName(binDir, "initdb"))) continue;
      return { binDir, libDir: path.join(installationRoot, entry.name, "lib"), major: entry.major };
    }
    return null;
  }

  /**
   * pg0's CLI normally runs initdb itself. On some locked-down Windows
   * sessions that step can fail before a data directory exists even though
   * pg0 already extracted working PostgreSQL binaries. Initialize the empty
   * project data directory with those bundled binaries, then let pg0's own
   * start command create its metadata and launch the server.
   */
  private async initializeBundledDataDir(bundled: { binDir: string; libDir: string; major: number }) {
    const dataDir = this.instanceDataDir();
    if (existsSync(path.join(dataDir, "PG_VERSION"))) return false;
    if (existsSync(dataDir) && readdirSync(dataDir).length > 0) {
      throw new SetupError("The pg0 instance data directory exists but is not an initialized PostgreSQL cluster.", {
        hints: ["No files were deleted. Move the incomplete directory aside manually or inspect it before retrying."],
      });
    }
    ensureDir(path.dirname(dataDir));
    const passwordFile = path.join(this.root, `.initdb-pw-${process.pid}-${randomBytes(4).toString("hex")}`);
    writePrivateFile(passwordFile, `${this.adminPassword}\n`);
    const args = [
      "-D", dataDir,
      "-U", this.adminUser,
      `--pwfile=${passwordFile}`,
      "-A", "scram-sha-256",
      "-E", "UTF8",
      ...(bundled.major >= 17
        ? ["--locale=C", "--locale-provider=builtin", "--builtin-locale=C.UTF-8"]
        : ["--locale=C"]),
      "--data-checksums",
      "--no-instructions",
      "-c", "listen_addresses=127.0.0.1",
      "-c", `port=${this.port}`,
      "-c", "password_encryption=scram-sha-256",
      "-c", "log_min_error_statement=panic",
      "-c", "log_parameter_max_length_on_error=0",
      "-c", "timezone=UTC",
    ];
    try {
      const result = await runCapture(exeName(bundled.binDir, "initdb"), args, {
        env: nativeToolEnv(this.ctx.env, bundled.binDir, bundled.libDir),
        timeoutMs: startTimeoutSeconds(this.ctx.env, 180) * 1000,
        redact: text => redactSecrets(text, [this.adminPassword, this.appPassword]),
      });
      if (result.error || result.status !== 0 || result.timedOut) {
        throw new SetupError("The pg0 bundled initdb could not initialize the instance data directory.", {
          detail: safeLogTail(result.stderr || result.stdout, [this.adminPassword, this.appPassword], 16),
        });
      }
    } finally {
      rmSync(passwordFile, { force: true });
    }
    return true;
  }

  async start(): Promise<EngineStartResult> {
    if (!existsSync(this.binaryPath())) await this.prepare();
    const binary = this.binaryPath();
    const info = await this.info();
    if (info?.running) {
      if (info.port && info.port !== this.port) {
        throw new SetupError(`The pg0 instance "${this.instanceName}" is already running on port ${info.port}, but this project is configured for port ${this.port}.`, {
          hints: [
            "Stop the managed instance with `npm run db:stop` and rerun `npm run dev` so it restarts on the configured port.",
            "Alternatively update the saved OSSD Hub local environment, but do not start a second instance against the same data directory.",
          ],
        });
      }
      await waitForDatabase(this.adminUrl, { timeoutMs: waitTimeoutMs(this.ctx.env), label: "pg0 PostgreSQL" });
      return { started: false, detail: "already running" };
    }

    const timeout = startTimeoutSeconds(this.ctx.env, 180);
    const args = [
      "start",
      "--name", this.instanceName,
      "--port", String(this.port),
      "--username", this.adminUser,
      "--database", this.adminDatabase,
      "-c", "listen_addresses=127.0.0.1",
      "-c", "password_encryption=scram-sha-256",
    ];
    const runStart = () => runCapture(binary, args, {
      env: this.env(),
      timeoutMs: timeout * 1000,
      redact: text => redactSecrets(text, [this.adminPassword, this.appPassword]),
      resolveOnExit: true,
    });
    let result = await runStart();
    let firstOutput = redactSecrets(`${result.stdout}\n${result.stderr}`.trim(), [this.adminPassword, this.appPassword]);
    let fallbackNote = "";
    const failed = (candidate: typeof result) => Boolean(candidate.error || candidate.status !== 0 || candidate.timedOut);
    if (failed(result) && !result.timedOut && !existsSync(path.join(this.instanceDataDir(), "PG_VERSION"))) {
      const bundled = this.bundledPostgres();
      if (bundled) {
        try {
          const initialized = await this.initializeBundledDataDir(bundled);
          if (initialized) {
            fallbackNote = "pg0's built-in initialization did not complete; its bundled initdb initialized the empty data directory and pg0 was retried.";
            result = await runStart();
          }
        } catch (error) {
          fallbackNote = `The pg0 bundled initdb fallback also failed: ${errorMessage(error)}`;
        }
      }
    }
    const redactedOutput = redactSecrets(`${result.stdout}\n${result.stderr}`.trim(), [this.adminPassword, this.appPassword]);
    const logText = [firstOutput, fallbackNote, redactedOutput].filter(Boolean).join("\n---\n");
    writePrivateFile(this.logFile!, `[${new Date().toISOString()}] pg0 start (port ${this.port})\n${logText}\n`);
    if (failed(result)) {
      throw new SetupError(result.timedOut ? `Timed out after ${timeout}s while pg0 was starting PostgreSQL.` : "pg0 could not start PostgreSQL.", {
        detail: safeLogTail([firstOutput, fallbackNote, redactedOutput === firstOutput ? "" : redactedOutput].filter(Boolean).join("\n"), [this.adminPassword, this.appPassword], 24),
        hints: [
          `The pg0 startup log (credentials redacted) is at ${this.logFile}.`,
          "A port conflict, endpoint security, standard-user permissions, or an unsupported OS/library can prevent startup. The existing data directory was not deleted.",
          "Use Docker via `OSSD_PG_ENGINE=docker npm run dev`, or install PostgreSQL 16+ with pgvector as an alternative.",
          "If a previous cluster exists in the same pg0 data directory, make sure the same OSSD_HOME is used for every command.",
        ],
      });
    }
    try {
      await waitForDatabase(this.adminUrl, { timeoutMs: waitTimeoutMs(this.ctx.env, 60), label: "pg0 PostgreSQL" });
    } catch (error) {
      const wrapped = error instanceof SetupError ? error : new SetupError(errorMessage(error));
      wrapped.hints.push(await this.logHintForFailure());
      throw wrapped;
    }
    return { started: true, detail: "pg0 instance started" };
  }

  private async logHintForFailure() {
    const logs = await this.getLogTail(20);
    return logs ? `${logHint(this.logFile!)}\nRecent PostgreSQL log:\n${logs}` : logHint(this.logFile!);
  }

  async stop(): Promise<EngineStopResult> {
    const binary = this.binaryPath();
    if (!existsSync(binary)) throw new SetupError("The pg0 runtime is missing, so the managed instance cannot be stopped.");
    const info = await this.info();
    if (!info?.running) return { stopped: false, detail: "already stopped" };
    const result = await runCapture(binary, ["stop", "--name", this.instanceName], {
      env: this.env(),
      timeoutMs: 75_000,
      redact: text => redactSecrets(text, [this.adminPassword, this.appPassword]),
    });
    if (result.error || result.status !== 0) {
      throw new SetupError("pg0 could not stop its managed PostgreSQL instance.", {
        detail: safeLogTail(result.stderr || result.stdout, [this.adminPassword, this.appPassword], 12),
        hints: [`Check the pg0 instance at ${this.pg0Home}.`, "Data is retained; stopping never drops the instance."],
      });
    }
    await waitForDatabaseStop(this.adminUrl, 20_000);
    return { stopped: true, detail: "stopped (data retained)" };
  }

  override async getLogTail(lines = 25) {
    const binary = this.binaryPath();
    if (existsSync(binary)) {
      const result = await runCapture(binary, ["logs", "--name", this.instanceName, "-n", String(lines)], {
        env: this.env(),
        timeoutMs: 15_000,
        redact: text => redactSecrets(text, [this.adminPassword, this.appPassword]),
      });
      if (result.status === 0 && result.stdout.trim()) return safeLogTail(result.stdout, [this.adminPassword, this.appPassword], lines);
    }
    return super.getLogTail(lines);
  }
}

export async function newPg0Plan(ctx: EngineContext, port: number): Promise<Pg0Engine> {
  const assetKey = ctx.platform.pg0Asset;
  if (!assetKey) {
    throw new SetupError("No pg0 runtime is available for this operating system and CPU architecture.", {
      hints: ["Install Docker Desktop/Docker Engine + Compose, or install PostgreSQL 16+ with pgvector and configure a local DATABASE_URL."],
    });
  }
  const root = pg0Root(ctx.home);
  return new Pg0Engine(ctx, {
    port,
    root,
    pg0Home: path.join(root, "home"),
    assetKey,
    adminPassword: generatePassword(),
    appPassword: generatePassword(),
  });
}

export function discoverPg0Engine(ctx: EngineContext): Pg0Engine | null {
  const root = pg0Root(ctx.home);
  const stateFile = path.join(root, "state.json");
  const state = readEngineState(stateFile, "pg0");
  if (!state) {
    const instanceData = path.join(root, "home", "instances", PG0_INSTANCE, "data");
    if (existsSync(path.join(instanceData, "PG_VERSION"))) {
      throw new SetupError("An existing pg0 PostgreSQL instance was found, but its OSSD Hub metadata is missing.", {
        detail: `Instance data: ${instanceData}\nMissing: ${stateFile}`,
        hints: [
          "No files were changed. The setup will not guess credentials or replace the existing instance.",
          "Restore the metadata file from backup, or move the pg0 directory aside manually if it is no longer needed.",
        ],
      });
    }
    return null;
  }
  const assetKey = (typeof state.assetKey === "string" && state.assetKey in PG0_ASSETS ? state.assetKey : ctx.platform.pg0Asset) as Pg0AssetKey | undefined;
  if (!assetKey) {
    throw new SetupError("Existing pg0 metadata does not identify a usable runtime asset for this platform.", {
      detail: stateFile,
      hints: ["Install Docker or PostgreSQL with pgvector; the existing pg0 data directory will be left untouched."],
    });
  }
  const engine = new Pg0Engine(ctx, {
    port: state.port,
    database: state.database,
    adminUser: state.adminUser,
    adminDatabase: state.adminDatabase,
    adminPassword: state.adminPassword,
    appPassword: state.appPassword,
    createdAt: state.createdAt,
    stage: state.stage,
    stateFile,
    root,
    pg0Home: path.join(root, "home"),
    assetKey,
    instanceName: typeof state.instanceName === "string" ? state.instanceName : PG0_INSTANCE,
  });
  const dataDir = path.join(root, "home", "instances", engine.instanceName, "data");
  const metadataFile = path.join(root, "home", "instances", engine.instanceName, "instance.json");
  const hasData = existsSync(path.join(dataDir, "PG_VERSION"));
  const hasInstanceMetadata = existsSync(metadataFile);
  if (!hasData && !hasInstanceMetadata && state.stage !== "planned") {
    throw new SetupError("pg0 metadata exists, but its PostgreSQL data directory is missing.", {
      detail: `Expected data directory: ${dataDir}`,
      hints: [
        "The setup will not silently create a new empty database in place of missing data.",
        "Restore the directory from backup, or move the pg0 state metadata aside manually if the old data is not needed.",
      ],
    });
  }
  return engine;
}

/* -------------------------------------------------------------------------- */
/* Docker Compose: project PostgreSQL + pgvector, loopback-only port          */
/* -------------------------------------------------------------------------- */

export class DockerEngine extends BaseEngine {
  kind = "docker" as const;
  label = "Docker Compose PostgreSQL + pgvector";
  root: string;
  projectName: string;
  image: string;
  composeFile: string;
  envFile: string;

  constructor(ctx: EngineContext, init: EngineInit & {
    root: string;
    projectName?: string;
    image?: string;
    composeFile?: string;
    envFile?: string;
  }) {
    super(ctx, { ...init, logFile: path.join(init.root, "logs", "compose.log"), stateFile: init.stateFile ?? path.join(init.root, "state.json") });
    this.root = init.root;
    this.projectName = init.projectName ?? DOCKER_COMPOSE_PROJECT;
    this.image = init.image ?? DOCKER_IMAGE;
    this.composeFile = init.composeFile ?? projectPath(DOCKER_COMPOSE_FILE);
    this.envFile = init.envFile ?? path.join(init.root, "compose.env");
  }

  protected stateExtras() {
    return {
      projectName: this.projectName,
      image: this.image,
      composeFile: this.composeFile,
    };
  }

  private composeEnv(base: NodeJS.ProcessEnv = this.ctx.env): NodeJS.ProcessEnv {
    return {
      ...base,
      OSSD_PG_PORT: String(this.port),
      OSSD_PG_ADMIN_USER: this.adminUser,
      OSSD_PG_ADMIN_PASSWORD: this.adminPassword,
      OSSD_PG_ADMIN_DATABASE: this.adminDatabase,
      POSTGRES_USER: this.adminUser,
      POSTGRES_PASSWORD: this.adminPassword,
      POSTGRES_DB: this.adminDatabase,
      OSSD_COMPOSE_PROJECT: this.projectName,
    };
  }

  private writeComposeEnv() {
    const content = [
      "# Generated by OSSD Hub local development setup. Do not commit this file.",
      `OSSD_PG_PORT=${this.port}`,
      `OSSD_PG_ADMIN_USER=${this.adminUser}`,
      `OSSD_PG_ADMIN_PASSWORD=${this.adminPassword}`,
      `OSSD_PG_ADMIN_DATABASE=${this.adminDatabase}`,
      `OSSD_COMPOSE_PROJECT=${this.projectName}`,
      "",
    ].join("\n");
    writePrivateFile(this.envFile, content);
  }

  override saveState() {
    super.saveState();
    this.writeComposeEnv();
  }

  isInstalled() {
    return existsSync(this.envFile);
  }

  private async docker(): Promise<DockerInfo> {
    const info = await detectDocker();
    if (!info.installed) {
      throw new SetupError("Docker is required for the Docker Compose database, but the Docker CLI was not found.", {
        hints: [
          "Install Docker Desktop (Windows/macOS) or Docker Engine + the Compose plugin (Linux), start it, then retry.",
          "Alternatively use the per-user native runtime: `OSSD_PG_ENGINE=pg0 npm run dev` (PowerShell: `$env:OSSD_PG_ENGINE='pg0'; npm run dev`).",
        ],
      });
    }
    if (!info.daemon) {
      throw new SetupError("Docker is installed, but its daemon is not available.", {
        detail: info.reason,
        hints: [
          "Start Docker Desktop / the Docker service, wait until it reports ready, then rerun `npm run dev`.",
          "Your data is in the Docker volume; the setup will not create a replacement database while Docker is unavailable.",
          "To use a different engine, stop the Docker-managed database first or set OSSD_PG_ENGINE and manage the transition manually.",
        ],
      });
    }
    if (!info.compose) {
      throw new SetupError("Docker is running, but Docker Compose is not installed.", {
        detail: info.reason,
        hints: ["Install the Docker Compose plugin (bundled with Docker Desktop), then retry."],
      });
    }
    return info;
  }

  private composeInvocation(info: DockerInfo) {
    if (info.composeType === "standalone" && info.composePath) {
      return {
        command: info.composePath,
        prefix: ["--project-name", this.projectName, "--file", this.composeFile, "--env-file", this.envFile],
      };
    }
    return {
      command: info.cliPath!,
      prefix: ["compose", "--project-name", this.projectName, "--file", this.composeFile, "--env-file", this.envFile],
    };
  }

  private async compose(args: string[], options: { timeoutMs?: number; resolveOnExit?: boolean } = {}) {
    const info = await this.docker();
    const invocation = this.composeInvocation(info);
    return runCapture(invocation.command, [...invocation.prefix, ...args], {
      cwd: PROJECT_ROOT,
      env: this.composeEnv(),
      timeoutMs: options.timeoutMs ?? 60_000,
      redact: text => redactSecrets(text, [this.adminPassword, this.appPassword]),
      resolveOnExit: options.resolveOnExit,
    });
  }

  async prepare(): Promise<EnginePreparation> {
    await this.docker();
    if (!existsSync(this.composeFile)) {
      throw new SetupError(`Docker Compose file not found: ${this.composeFile}`, {
        hints: ["Restore docker-compose.yml from the repository, or use the native pg0/Docker alternatives."],
      });
    }
    this.writeComposeEnv();
    const changed = !existsSync(this.envFile);
    return { changed, detail: "Docker Compose configuration ready" };
  }

  private async assertLoopbackBinding() {
    const result = await this.compose(["port", "db", "5432/tcp"], { timeoutMs: 20_000 });
    if (result.status !== 0) {
      throw new SetupError("Could not verify the Docker database port binding.", {
        detail: safeLogTail(result.stderr || result.stdout, [this.adminPassword, this.appPassword], 8),
        hints: ["The database was not used. Check `docker compose ps` and make sure the db service is running."],
      });
    }
    const bindings = result.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (bindings.length === 0) {
      throw new SetupError("Docker did not report a published port for the database container.", {
        hints: ["The setup only uses Docker databases published on the loopback interface."],
      });
    }
    for (const binding of bindings) {
      const host = binding.startsWith("[") ? binding.slice(0, binding.indexOf("]") + 1) : binding.split(":")[0];
      if (host !== "127.0.0.1" && host !== "[::1]") {
        throw new SetupError("The Docker database is published on a non-loopback interface. Refusing to use it.", {
          detail: `Reported binding: ${binding}`,
          hints: [
            "Change the ports mapping in docker-compose.yml to 127.0.0.1:${OSSD_PG_PORT:-5432}:5432.",
            "Never expose a local development database to your network or the public internet.",
          ],
        });
      }
    }
  }

  async start(): Promise<EngineStartResult> {
    const info = await this.docker();
    this.writeComposeEnv();
    this.saveState();
    if (await this.isReady()) {
      await this.assertLoopbackBinding();
      return { started: false, detail: "already running" };
    }
    const dockerTimeoutRaw = this.ctx.env.OSSD_DOCKER_TIMEOUT_SECONDS;
    const dockerTimeout = dockerTimeoutRaw && Number.isFinite(Number(dockerTimeoutRaw)) && Number(dockerTimeoutRaw) >= 1
      ? Math.min(Number(dockerTimeoutRaw), 3600)
      : 600;
    const timeout = startTimeoutSeconds(this.ctx.env, dockerTimeout);
    const result = await this.compose(["up", "-d", "db"], { timeoutMs: timeout * 1000, resolveOnExit: true });
    const output = redactSecrets(`${result.stdout}\n${result.stderr}`.trim(), [this.adminPassword, this.appPassword]);
    writePrivateFile(this.logFile!, `[${new Date().toISOString()}] docker compose up -d db (project ${this.projectName})\n${output}\n`);
    if (result.error || result.status !== 0 || result.timedOut) {
      throw new SetupError(result.timedOut
        ? `Timed out after ${timeout}s while Docker Compose was starting the database.`
        : "Docker Compose could not start the database container.", {
        detail: [
          safeLogTail(output, [this.adminPassword, this.appPassword], 20),
          info.version ? `Docker: ${info.version}` : "",
        ].filter(Boolean).join("\n"),
        hints: [
          `The Compose output was saved (credentials redacted) at ${this.logFile}.`,
          "Check that Docker Desktop is running, the registry is reachable for the first image pull, and port " + this.port + " is free on 127.0.0.1.",
          "If Docker cannot be used, set OSSD_PG_ENGINE=pg0 for a per-user native runtime (PowerShell: `$env:OSSD_PG_ENGINE='pg0'; npm run dev`).",
          "Data in an existing Docker volume is never deleted by this setup.",
        ],
      });
    }
    try {
      await this.assertLoopbackBinding();
      await waitForDatabase(this.adminUrl, { timeoutMs: waitTimeoutMs(this.ctx.env, 90), label: "Docker PostgreSQL" });
    } catch (error) {
      const wrapped = error instanceof SetupError ? error : new SetupError(errorMessage(error));
      wrapped.hints.push(`Inspect container logs: docker compose --project-name ${this.projectName} --file "${this.composeFile}" logs db`);
      throw wrapped;
    }
    return { started: true, detail: "Docker container started" };
  }

  async stop(): Promise<EngineStopResult> {
    await this.docker();
    // Recreate the Compose env file from protected state so an explicit stop
    // still works if the generated env file was removed.
    this.writeComposeEnv();
    const running = await this.compose(["ps", "--status", "running", "--services"], { timeoutMs: 20_000 });
    if (running.status !== 0 || !running.stdout.split(/\r?\n/).includes("db")) {
      return { stopped: false, detail: "already stopped" };
    }
    const result = await this.compose(["stop", "db"], { timeoutMs: 90_000, resolveOnExit: true });
    if (result.error || result.status !== 0) {
      throw new SetupError("Docker Compose could not stop the database container.", {
        detail: safeLogTail(result.stderr || result.stdout, [this.adminPassword, this.appPassword], 12),
        hints: [
          `Check Docker and run: docker compose --project-name ${this.projectName} --file "${this.composeFile}" stop db`,
          "The container and its volume are kept; stopping never deletes data.",
        ],
      });
    }
    return { stopped: true, detail: "stopped (container and volume retained)" };
  }

  override async getLogTail(lines = 25) {
    try {
      const info = await detectDocker();
      if (info.installed && info.daemon && info.compose) {
        const result = await this.compose(["logs", "--no-color", "--tail", String(lines), "db"], { timeoutMs: 20_000 });
        if (result.status === 0 && result.stdout.trim()) return safeLogTail(result.stdout, [this.adminPassword, this.appPassword], lines);
      }
    } catch {
      // fall through to the captured compose log
    }
    return super.getLogTail(lines);
  }
}

export async function newDockerPlan(ctx: EngineContext, port: number): Promise<DockerEngine> {
  const root = dockerRoot(ctx.home);
  return new DockerEngine(ctx, {
    port,
    root,
    adminPassword: generatePassword(),
    appPassword: generatePassword(),
  });
}

export function discoverDockerEngine(ctx: EngineContext): DockerEngine | null {
  const root = dockerRoot(ctx.home);
  const stateFile = path.join(root, "state.json");
  const state = readEngineState(stateFile, "docker");
  if (!state) {
    if (existsSync(path.join(root, "compose.env"))) {
      throw new SetupError("A Docker Compose environment file exists without its OSSD Hub metadata.", {
        detail: `Found: ${path.join(root, "compose.env")}\nMissing: ${stateFile}`,
        hints: [
          "No container or volume was deleted. Restore the metadata file from backup.",
          "The Docker volume may still contain your database; do not remove it unless you are sure.",
        ],
      });
    }
    return null;
  }
  const engine = new DockerEngine(ctx, {
    port: state.port,
    database: state.database,
    adminUser: state.adminUser,
    adminDatabase: state.adminDatabase,
    adminPassword: state.adminPassword,
    appPassword: state.appPassword,
    createdAt: state.createdAt,
    stage: state.stage,
    stateFile,
    root,
    projectName: typeof state.projectName === "string" ? state.projectName : DOCKER_COMPOSE_PROJECT,
    image: typeof state.image === "string" ? state.image : DOCKER_IMAGE,
    composeFile: typeof state.composeFile === "string" ? state.composeFile : projectPath(DOCKER_COMPOSE_FILE),
  });
  return engine;
}

/* -------------------------------------------------------------------------- */
/* Discovery and selection                                                    */
/* -------------------------------------------------------------------------- */

export type ActiveEngineMarker = { engine?: EngineKind; updatedAt?: string };

export function activeMarkerPath(home: string) {
  return path.join(home, "active-engine.json");
}

export function readActiveEngine(home: string): EngineKind | null {
  const text = readTextIfExists(activeMarkerPath(home));
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as ActiveEngineMarker;
    return typeof parsed.engine === "string" && isEngineKind(parsed.engine) ? parsed.engine : null;
  } catch {
    return null;
  }
}

export function writeActiveEngine(ctx: EngineContext, engine: ManagedEngine) {
  const file = activeMarkerPath(ctx.home);
  ensureDir(ctx.home);
  writePrivateFile(file, JSON.stringify({ engine: engine.kind, updatedAt: new Date().toISOString() }, null, 2) + "\n");
}

function discoverByKind(ctx: EngineContext, kind: EngineKind): ManagedEngine | null {
  switch (kind) {
    case "legacy": return discoverLegacyEngine(ctx);
    case "native": return discoverNativeEngine(ctx);
    case "pg0": return discoverPg0Engine(ctx);
    case "docker": return discoverDockerEngine(ctx);
  }
}

/**
 * Find the already-managed database for this project. The active marker is
 * authoritative when present so a fallback engine from an earlier run is not
 * accidentally ignored. Nothing is installed or started here.
 */
export function discoverManagedEngine(ctx: EngineContext, preferred?: EngineKind): ManagedEngine | null {
  // A preference selects the provisioning engine for a *new* database. If it
  // has no state yet, an existing active/legacy/native/pg0/Docker database is
  // still reused instead of being silently abandoned. To create a second
  // engine's database, the existing managed metadata has to be moved aside
  // deliberately by the developer.
  if (preferred) {
    const engine = discoverByKind(ctx, preferred);
    if (engine) return engine;
  }
  const active = readActiveEngine(ctx.home);
  if (active) {
    const engine = discoverByKind(ctx, active);
    if (engine) return engine;
  }
  for (const kind of ["legacy", "native", "pg0", "docker"] as EngineKind[]) {
    const engine = discoverByKind(ctx, kind);
    if (engine) return engine;
  }
  return null;
}

export function discoverConfiguredEngine(ctx: EngineContext, info: PostgresUrlInfo, preferred?: EngineKind): ManagedEngine | null {
  const kinds: EngineKind[] = [];
  if (preferred) kinds.push(preferred);
  const active = readActiveEngine(ctx.home);
  if (active) kinds.push(active);
  const hint = normalizeEngineHint(ctx.env.OSSD_PG_ENGINE);
  if (hint && hint !== "invalid") kinds.push(hint);
  kinds.push("legacy", "native", "pg0", "docker");
  const seen = new Set<EngineKind>();
  for (const kind of kinds) {
    if (seen.has(kind)) continue;
    seen.add(kind);
    const engine = discoverByKind(ctx, kind);
    if (engine && engine.matchesConfiguredUrl(info)) {
      engine.setConnection(info.password, info.database);
      return engine;
    }
  }
  return null;
}

function normalizeEngineHint(value: string | undefined): EngineKind | undefined | "invalid" {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase();
  if (!normalized || normalized === "auto") return undefined;
  return isEngineKind(normalized) ? normalized : "invalid";
}

export type FreshEngineBuilder = {
  kind: EngineKind;
  label: string;
  build: () => Promise<ManagedEngine>;
};

export type FreshCandidates = {
  builders: FreshEngineBuilder[];
  notes: string[];
};

export async function choosePort(ctx: EngineContext, preferred = 5432) {
  try {
    return await pickFreePort({ preferred, env: ctx.env });
  } catch (error) {
    throw new SetupError(errorMessage(error), {
      hints: [
        "Stop the process using that port or choose another free port with OSSD_PG_PORT.",
        "The setup only binds managed databases to 127.0.0.1.",
      ],
    });
  }
}

/**
 * Build the ordered list of engines to try when no managed database exists.
 * Docker Compose comes first, then a cluster built from installed PostgreSQL
 * binaries, then the dependency-free per-user pg0 runtime. With an explicit
 * OSSD_PG_ENGINE the list contains only that engine.
 */
export async function freshEngineCandidates(ctx: EngineContext, preferred?: EngineKind): Promise<FreshCandidates> {
  const notes: string[] = [];
  const explicit = preferred ?? (() => {
    const hint = normalizeEngineHint(ctx.env.OSSD_PG_ENGINE);
    return hint === "invalid" ? undefined : hint;
  })();
  const platform = ctx.platform;

  if (explicit) {
    if (explicit === "legacy") {
      throw new SetupError("OSSD_PG_ENGINE=legacy was requested, but no existing managed PostgreSQL installation was found.", {
        hints: [
          "Remove OSSD_PG_ENGINE to let the setup choose Docker, native PostgreSQL, or pg0 automatically.",
          "Or set OSSD_PG_ENGINE=docker, native, or pg0 to provision a new managed database.",
        ],
      });
    }
    if (explicit === "docker") {
      if (!platform.docker.installed || !platform.docker.daemon || !platform.docker.compose) {
        throw new SetupError("OSSD_PG_ENGINE=docker was requested, but Docker Compose is not ready.", {
          detail: platform.docker.reason,
          hints: [
            "Install/start Docker Desktop (or Docker Engine + Compose), then rerun.",
            "Or remove OSSD_PG_ENGINE to let the setup fall back automatically, or choose OSSD_PG_ENGINE=pg0.",
          ],
        });
      }
      if (!existsSync(projectPath(DOCKER_COMPOSE_FILE))) {
        throw new SetupError("docker-compose.yml is missing from the repository root, so Docker cannot be used.");
      }
      return {
        builders: [{ kind: "docker", label: ENGINE_LABELS.docker, build: async () => newDockerPlan(ctx, await choosePort(ctx)) }],
        notes,
      };
    }
    if (explicit === "native") {
      const info = await findSystemPostgres(platform, ctx.env);
      if (!info) {
        throw new SetupError("OSSD_PG_ENGINE=native was requested, but no usable PostgreSQL 16+ installation with pgvector was found.", {
          hints: [
            "Install PostgreSQL 16+ and its pgvector extension, or remove OSSD_PG_ENGINE to use Docker or pg0.",
            platform.os === "linux" && platform.isRoot ? "PostgreSQL cannot run as root; run as a regular user." : "",
          ].filter(Boolean),
        });
      }
      return {
        builders: [{
          kind: "native",
          label: ENGINE_LABELS.native,
          build: async () => newNativePlan(ctx, await choosePort(ctx), info),
        }],
        notes,
      };
    }
    if (explicit === "pg0") {
      if (!platform.pg0Asset) {
        throw new SetupError("OSSD_PG_ENGINE=pg0 was requested, but no pg0 runtime is published for this OS/architecture.", {
          hints: ["Install Docker Compose or PostgreSQL 16+ with pgvector and set OSSD_PG_ENGINE=docker/native."],
        });
      }
      if (platform.isRoot) {
        throw new SetupError("The pg0 runtime cannot initialize PostgreSQL as root.", {
          hints: ["Run the dev setup as a regular user, or use Docker."],
        });
      }
      return {
        builders: [{ kind: "pg0", label: ENGINE_LABELS.pg0, build: async () => newPg0Plan(ctx, await choosePort(ctx)) }],
        notes,
      };
    }
  }

  const builders: FreshEngineBuilder[] = [];
  if (platform.docker.installed && platform.docker.daemon && platform.docker.compose && existsSync(projectPath(DOCKER_COMPOSE_FILE))) {
    builders.push({
      kind: "docker",
      label: ENGINE_LABELS.docker,
      build: async () => {
        const port = await choosePort(ctx);
        return newDockerPlan(ctx, port);
      },
    });
  } else if (platform.docker.installed) {
    notes.push(`Docker Compose was skipped: ${platform.docker.reason ?? "Docker is not ready"}`);
  }

  const systemCandidates = await inspectSystemPostgres(platform, ctx.env);
  const systemInfo = systemCandidates.find(candidate => candidate.hasVector) ?? null;
  if (systemInfo) {
    builders.push({
      kind: "native",
      label: ENGINE_LABELS.native,
      build: async () => {
        const port = await choosePort(ctx);
        return newNativePlan(ctx, port, systemInfo);
      },
    });
  } else if (systemCandidates.length > 0) {
    notes.push(`Installed PostgreSQL ${systemCandidates[0].version} was found, but its pgvector extension is missing; the native PostgreSQL path was skipped.`);
  }

  if (platform.pg0Asset && !platform.isRoot) {
    builders.push({
      kind: "pg0",
      label: ENGINE_LABELS.pg0,
      build: async () => {
        const port = await choosePort(ctx);
        return newPg0Plan(ctx, port);
      },
    });
  } else if (!platform.pg0Asset) {
    const detail = pg0UnavailableReason(platform);
    if (detail) notes.push(detail);
  } else if (platform.isRoot) {
    notes.push("pg0 was skipped because PostgreSQL refuses to run as root");
  }

  if (builders.length === 0) {
    throw new SetupError("No local PostgreSQL installation path is available on this system.", {
      detail: notes.join("\n") || undefined,
      hints: osInstallHints(platform),
    });
  }
  return { builders, notes };
}

function pg0UnavailableReason(platform: PlatformInfo) {
  if (platform.os === "linux" && platform.arch !== "x64" && platform.arch !== "arm64") return `pg0 has no Linux ${platform.arch} build`;
  if (platform.os === "windows" && platform.arch !== "x64") return `pg0 has no Windows ${platform.arch} build`;
  if (platform.os === "macos" && platform.arch !== "arm64" && platform.arch !== "x64") return `pg0 has no macOS ${platform.arch} build`;
  if (platform.os === "linux" && platform.libc.kind === "unknown") return "the Linux C library could not be identified for the pg0 runtime";
  if (platform.os === "linux" && platform.libc.kind === "glibc" && platform.libc.version && compareVersions(platform.libc.version, "2.35") < 0) return `glibc ${platform.libc.version} is older than pg0's 2.35 baseline`;
  return undefined;
}

export function osInstallHints(platform: PlatformInfo): string[] {
  if (platform.os === "windows") {
    return [
      "Install Docker Desktop and start it, then rerun `npm run dev` (Docker Compose will provision PostgreSQL + pgvector).",
      "Or install PostgreSQL 16+ with pgvector from https://www.postgresql.org/download/windows/ and make sure pg_config is on PATH.",
      "The native pg0 runtime is per-user and needs no administrator rights, but this platform/architecture (" + platform.arch + ") has no published pg0 build.",
    ];
  }
  if (platform.os === "macos") {
    return [
      "Install Docker Desktop, or run `brew install postgresql@18 pgvector`, then rerun `npm run dev`.",
      "The per-user pg0 runtime needs no Homebrew or administrator rights when a build exists for this architecture (" + platform.arch + ").",
    ];
  }
  return [
    platform.isRoot
      ? "PostgreSQL and pg0 cannot run as root. Run the dev setup as a regular user, or use Docker (Docker can initialize its volume as its own postgres user)."
      : "Install Docker Engine plus the Compose plugin for your distribution, then rerun `npm run dev`.",
    "Or install PostgreSQL 16+ and pgvector using your package manager (for Debian/Ubuntu: postgresql + postgresql-<version>-pgvector), then set OSSD_PG_ENGINE=native.",
    "The per-user pg0 runtime supports glibc 2.35+ and Alpine/musl Linux on x64 and ARM64.",
  ].filter(Boolean);
}

export type InstallAttemptFailure = {
  kind: EngineKind;
  label: string;
  message: string;
  hints: string[];
  detail?: string;
};

export type InstallResult = {
  engine?: ManagedEngine;
  failures: InstallAttemptFailure[];
};

/**
 * Try candidate engines in order. Each fresh engine is prepared, its metadata
 * is persisted while it is still "planned", then it is started. A failed
 * candidate never becomes active; the next candidate is attempted. Existing
 * unmanaged data is never removed.
 */
export async function installFreshEngine(ctx: EngineContext, candidates: FreshEngineBuilder[]): Promise<InstallResult> {
  const failures: InstallAttemptFailure[] = [];
  for (const candidate of candidates) {
    let engine: ManagedEngine | undefined;
    try {
      engine = await candidate.build();
      await engine.prepare();
      engine.saveState();
      await engine.start();
      engine.markStarted();
      writeActiveEngine(ctx, engine);
      return { engine, failures };
    } catch (error) {
      const setup = error instanceof SetupError ? error : new SetupError(errorMessage(error));
      failures.push({
        kind: candidate.kind,
        label: candidate.label,
        message: setup.message,
        hints: setup.hints,
        detail: setup.detail,
      });
      if (engine && engine.stage === "planned") {
        // Keep the metadata for diagnostics, but do not mark this engine active.
        // A later candidate becomes the active engine, so this abandoned attempt
        // is never selected accidentally.
      }
    }
  }
  return { failures };
}

export { ENGINE_LABELS };
