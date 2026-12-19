import os from "node:os";
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MIN_NODE_VERSION, PG0_ASSETS, type Pg0AssetKey } from "./lib/constants";
import { errorMessage } from "./lib/errors";
import { runCapture, tailLines, whichSync } from "./lib/process";

export type OsFamily = "windows" | "macos" | "linux";
export type LibcKind = "glibc" | "musl" | "unknown";

export type PackageManagerInfo = {
  name: string;
  path: string;
};

export type DockerInfo = {
  installed: boolean;
  cliPath?: string;
  daemon: boolean;
  version?: string;
  compose: boolean;
  composeType?: "plugin" | "standalone";
  composePath?: string;
  composeVersion?: string;
  reason?: string;
};

export type PlatformInfo = {
  os: OsFamily;
  osLabel: string;
  version: string;
  release: string;
  arch: NodeJS.Architecture;
  archLabel: string;
  isWsl: boolean;
  distroId?: string;
  distroLike: string[];
  libc: { kind: LibcKind; version?: string };
  packageManagers: PackageManagerInfo[];
  packageManager?: PackageManagerInfo;
  isAdmin: boolean;
  isRoot: boolean;
  canElevate: boolean;
  elevationTool?: string;
  permissionHint: string;
  nodeVersion: string;
  nodeVersionSupported: boolean;
  npmVersion?: string;
  docker: DockerInfo;
  pg0Asset?: Pg0AssetKey;
};

export function parseVersion(version: string): number[] {
  return version.replace(/^v/i, "").split(/[.+-]/).slice(0, 3).map(part => {
    const match = /^\d+/.exec(part);
    return match ? Number(match[0]) : 0;
  });
}

export function compareVersions(left: string, right: string) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let i = 0; i < Math.max(a.length, b.length, 3); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function parseOsRelease(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const equals = trimmed.indexOf("=");
    if (equals <= 0) continue;
    const key = trimmed.slice(0, equals).trim();
    let raw = trimmed.slice(equals + 1).trim();
    if ((raw.startsWith("\"") && raw.endsWith("\"")) || (raw.startsWith("'") && raw.endsWith("'"))) {
      raw = raw.slice(1, -1);
    }
    result[key] = raw.replace(/\\(["'\\$`])/g, "$1");
  }
  return result;
}

export function pg0AssetKey(input: {
  os: OsFamily;
  arch: string;
  libc: { kind: LibcKind; version?: string };
}): { key?: Pg0AssetKey; reason?: string } {
  const { os: family, arch, libc } = input;
  if (family === "windows") {
    return arch === "x64"
      ? { key: "win32-x64" }
      : { reason: `pg0 does not publish a Windows ${arch} binary` };
  }
  if (family === "macos") {
    if (arch === "arm64") return { key: "darwin-arm64" };
    if (arch === "x64") return { key: "darwin-x64" };
    return { reason: `pg0 does not publish a macOS ${arch} binary` };
  }
  if (arch !== "x64" && arch !== "arm64") return { reason: `pg0 does not publish a Linux ${arch} binary` };
  if (libc.kind === "glibc") {
    const version = libc.version ?? "0";
    // The glibc build bundles pgvector and needs glibc >= 2.35 (Ubuntu 22.04+ / Debian 12+).
    if (compareVersions(version, "2.35") < 0) {
      return { reason: `glibc ${version} is older than the pg0 glibc build's 2.35 baseline (pgvector would not be available with the musl fallback)` };
    }
    return { key: arch === "x64" ? "linux-x64-gnu" : "linux-arm64-gnu" };
  }
  if (libc.kind === "musl") {
    return { key: arch === "x64" ? "linux-x64-musl" : "linux-arm64-musl" };
  }
  return { reason: "the Linux C library (glibc or musl) could not be identified" };
}

export function detectLibc(): { kind: LibcKind; version?: string } {
  if (process.platform !== "linux") return { kind: "unknown" };
  try {
    const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined;
    const glibc = report?.header?.glibcVersionRuntime;
    if (glibc) return { kind: "glibc", version: glibc };
  } catch {
    // fall through to file-based detection
  }
  try {
    const alpine = readFileSync("/etc/alpine-release", "utf8").trim();
    return { kind: "musl", version: alpine };
  } catch {
    // not Alpine
  }
  try {
    if (existsSync(`/lib/ld-musl-${process.arch === "arm64" ? "aarch64" : "x86_64"}.so.1`)) return { kind: "musl" };
  } catch {
    // ignore
  }
  return { kind: "unknown" };
}

export function detectPackageManagers(family: OsFamily): PackageManagerInfo[] {
  const candidates = family === "windows"
    ? ["winget", "choco", "scoop"]
    : family === "macos"
      ? ["brew", "port"]
      : ["apt-get", "dnf", "yum", "pacman", "zypper", "apk"];
  const found: PackageManagerInfo[] = [];
  for (const name of candidates) {
    const resolved = whichSync(name);
    if (resolved) found.push({ name, path: resolved });
  }
  return found;
}

function preferredPackageManager(family: OsFamily, managers: PackageManagerInfo[], distroId: string, distroLike: string[]) {
  if (family === "windows") return managers.find(manager => manager.name === "winget") ?? managers[0];
  if (family === "macos") return managers.find(manager => manager.name === "brew") ?? managers[0];
  const ids = [distroId, ...distroLike];
  const preferred = ids.some(id => ["debian", "ubuntu", "linuxmint", "pop"].includes(id))
    ? ["apt-get", "dpkg"]
    : ids.some(id => ["fedora", "rhel", "centos", "rocky", "almalinux"].includes(id))
      ? ["dnf", "yum"]
      : ids.some(id => ["arch", "manjaro"].includes(id))
        ? ["pacman"]
        : ids.some(id => ["suse", "opensuse", "sles"].includes(id))
          ? ["zypper"]
          : ids.some(id => ["alpine"].includes(id))
            ? ["apk"]
            : managers.map(manager => manager.name);
  return managers.find(manager => preferred.includes(manager.name)) ?? managers[0];
}

async function windowsIsElevated(): Promise<boolean> {
  const net = whichSync("net") ?? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "net.exe");
  const result = await runCapture(net, ["session"], { timeoutMs: 4_000 });
  return result.status === 0;
}

async function detectDockerInternal(): Promise<DockerInfo> {
  const docker = whichSync("docker");
  if (!docker) {
    return {
      installed: false,
      daemon: false,
      compose: false,
      reason: "Docker CLI was not found on PATH",
    };
  }
  const versionResult = await runCapture(docker, ["--version"], { timeoutMs: 8_000 });
  const info: DockerInfo = {
    installed: true,
    cliPath: docker,
    daemon: false,
    compose: false,
    version: versionResult.status === 0 ? versionResult.stdout.trim() : undefined,
  };
  if (versionResult.status !== 0) info.reason = `Docker CLI could not run: ${tailLines(versionResult.stderr || versionResult.stdout, 2)}`;

  const composePlugin = await runCapture(docker, ["compose", "version"], { timeoutMs: 8_000 });
  if (composePlugin.status === 0) {
    info.compose = true;
    info.composeType = "plugin";
    info.composeVersion = composePlugin.stdout.trim();
  } else {
    const standalone = whichSync("docker-compose");
    if (standalone) {
      const standaloneVersion = await runCapture(standalone, ["--version"], { timeoutMs: 8_000 });
      if (standaloneVersion.status === 0) {
        info.compose = true;
        info.composeType = "standalone";
        info.composePath = standalone;
        info.composeVersion = standaloneVersion.stdout.trim();
      }
    }
  }
  if (!info.compose) info.reason = "Docker Compose is not installed (the `docker compose` plugin was not found)";

  const daemon = await runCapture(docker, ["info", "--format", "{{.ServerVersion}}"], { timeoutMs: 10_000 });
  if (daemon.status === 0 && daemon.stdout.trim()) {
    info.daemon = true;
    if (!info.version) info.version = `Docker Engine ${daemon.stdout.trim()}`;
    if (!info.reason) delete info.reason;
  } else if (!info.daemon) {
    const daemonDetail = tailLines((daemon.stderr || daemon.stdout || "").trim(), 3);
    info.reason = daemon.timedOut
      ? "Docker did not answer `docker info` in time; the daemon may still be starting"
      : `Docker daemon is not available${daemonDetail ? `: ${daemonDetail}` : ""}`;
  }
  return info;
}

export async function detectDocker(): Promise<DockerInfo> {
  try {
    return await detectDockerInternal();
  } catch (error) {
    return {
      installed: Boolean(whichSync("docker")),
      daemon: false,
      compose: false,
      reason: `Docker detection failed: ${errorMessage(error)}`,
    };
  }
}

export async function detectPlatform(): Promise<PlatformInfo> {
  const arch = process.arch;
  const archLabel = arch === "x64" ? "x64" : arch === "arm64" ? "ARM64" : arch;
  const packageManagers = detectPackageManagers(process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux");
  let family: OsFamily;
  let osLabel: string;
  let version = os.release();
  const distroLike: string[] = [];
  let distroId: string | undefined;
  let isWsl = false;
  let libc: { kind: LibcKind; version?: string } = { kind: "unknown" };

  if (process.platform === "win32") {
    family = "windows";
    const build = Number(os.release().split(".")[2] ?? 0);
    const friendly = os.version();
    if (/server/i.test(friendly)) osLabel = friendly;
    else if (build >= 22000) osLabel = "Windows 11";
    else if (build >= 10240) osLabel = "Windows 10";
    else osLabel = `Windows ${os.release()}`;
  } else if (process.platform === "darwin") {
    family = "macos";
    const swVers = await runCapture("/usr/bin/sw_vers", ["-productVersion"], { timeoutMs: 5_000 });
    version = swVers.status === 0 ? swVers.stdout.trim() : os.release();
    osLabel = `macOS ${version}`;
    if (arch === "arm64") osLabel += " (Apple Silicon)";
    else if (arch === "x64") osLabel += " (Intel)";
  } else {
    family = "linux";
    let releaseInfo: Record<string, string> = {};
    try {
      releaseInfo = parseOsRelease(readFileSync("/etc/os-release", "utf8"));
    } catch {
      // minimal containers may not have /etc/os-release
    }
    distroId = releaseInfo.ID?.toLowerCase();
    distroLike.push(...(releaseInfo.ID_LIKE?.split(/\s+/).filter(Boolean) ?? []));
    osLabel = releaseInfo.PRETTY_NAME || releaseInfo.NAME || `Linux ${os.release()}`;
    version = releaseInfo.VERSION_ID || os.release();
    try {
      const procVersion = readFileSync("/proc/version", "utf8");
      isWsl = Boolean(process.env.WSL_DISTRO_NAME) || /microsoft/i.test(procVersion);
    } catch {
      isWsl = Boolean(process.env.WSL_DISTRO_NAME);
    }
    libc = detectLibc();
    if (isWsl) osLabel += " (WSL)";
  }

  const packageManager = preferredPackageManager(family, packageManagers, distroId ?? "", distroLike);
  let isAdmin = false;
  let isRoot = false;
  let elevationTool: string | undefined;
  if (family === "windows") {
    isAdmin = await windowsIsElevated();
  } else {
    isRoot = typeof process.getuid === "function" && process.getuid() === 0;
    isAdmin = isRoot;
    if (!isAdmin) elevationTool = ["sudo", "doas", "pkexec"].find(tool => whichSync(tool));
  }
  const canElevate = !isAdmin && (family === "windows" || family === "macos" || Boolean(elevationTool));
  const permissionHint = family === "windows"
    ? "Package-manager installs can show a UAC prompt. The native pg0 runtime installs per-user and needs no administrator rights."
    : family === "macos"
      ? "Homebrew installs without administrator rights. Docker Desktop may ask for privileged setup. The native pg0 runtime needs no administrator rights."
      : isAdmin
        ? "You are root. PostgreSQL and pg0 refuse to run as root; use Docker or run the dev setup as a regular user."
        : elevationTool
          ? `System package installs would require authorization through ${elevationTool}. The native pg0 runtime installs per-user and needs no administrator rights.`
          : "No sudo/doas/pkexec was found. The native pg0 runtime installs per-user and needs no administrator rights.";

  const archInput = { os: family, arch, libc };
  const pg0 = (family === "linux" || family === "macos" || family === "windows") ? pg0AssetKey(archInput) : { reason: "unsupported OS" };
  const docker = await detectDocker();
  const npmVersion = /npm\/([^\s]+)/.exec(process.env.npm_config_user_agent || "")?.[1];
  const nodeVersion = process.version;

  return {
    os: family,
    osLabel,
    version,
    release: os.release(),
    arch,
    archLabel,
    isWsl,
    distroId,
    distroLike,
    libc,
    packageManagers,
    packageManager,
    isAdmin,
    isRoot,
    canElevate,
    elevationTool,
    permissionHint,
    nodeVersion,
    nodeVersionSupported: compareVersions(nodeVersion, MIN_NODE_VERSION) >= 0,
    npmVersion,
    docker,
    pg0Asset: "key" in pg0 ? pg0.key : undefined,
  };
}

export function formatPlatform(platform: PlatformInfo) {
  const details = [platform.archLabel];
  if (platform.os === "linux") {
    details.push(platform.libc.kind === "glibc" ? `glibc ${platform.libc.version ?? "?"}` : platform.libc.kind === "musl" ? "musl" : "libc unknown");
  }
  return `${platform.osLabel} (${details.join(", ")})`;
}

export function platformCapabilitiesLine(platform: PlatformInfo) {
  const packageManager = platform.packageManager ? platform.packageManager.name : "none detected";
  const docker = !platform.docker.installed
    ? "not installed"
    : !platform.docker.daemon
      ? "installed, daemon unavailable"
      : platform.docker.compose
        ? "ready"
        : "daemon ready, Compose missing";
  const privileges = platform.isAdmin ? (platform.os === "linux" ? "root" : "administrator") : platform.canElevate ? "standard user (elevation possible)" : "standard user";
  return `Package manager: ${packageManager} · Docker: ${docker} · Permissions: ${privileges}`;
}

export function pg0DownloadAvailable(platform: PlatformInfo) {
  return Boolean(platform.pg0Asset && PG0_ASSETS[platform.pg0Asset]);
}

async function main() {
  const platform = await detectPlatform();
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(platform, null, 2));
  } else {
    console.log(formatPlatform(platform));
    console.log(platformCapabilitiesLine(platform));
    if (platform.pg0Asset) console.log(`Native runtime: ${PG0_ASSETS[platform.pg0Asset as Pg0AssetKey].name}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(errorMessage(error));
    process.exitCode = 1;
  });
}
