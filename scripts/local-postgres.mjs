import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const action = process.argv[2];
if (action === "auto" &&
    (process.env.OSSD_LOCAL_POSTGRES !== "1" || process.env.OSSD_PG_AUTOSTART !== "1")) {
  process.exit(0);
}
if (process.platform !== "win32" || !process.env.LOCALAPPDATA) {
  throw new Error("The managed ScholarOS database requires Windows.");
}
// Keep the original installation path and database name for existing workspaces.
const root = join(process.env.LOCALAPPDATA, "OSSDHub", "PostgreSQL");
const bin = join(root, "pgsql", "bin");
const data = join(root, "data");
const target = ["-h", "127.0.0.1", "-p", "5432", "-d", "ossd_hub"];
if (!existsSync(join(data, "PG_VERSION"))) throw new Error("ScholarOS PostgreSQL is not initialized.");

function run(command, args, options = {}) {
  const result = spawnSync(join(bin, `${command}.exe`), args, {
    windowsHide: true, stdio: "inherit", ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed. Check ${join(root, "server.log")}.`);
}

const control = ["-D", data];
const status = spawnSync(join(bin, "pg_ctl.exe"), [...control, "status"], {
  windowsHide: true, stdio: "ignore",
});
if (status.error) throw status.error;
if (status.status !== 0 && status.status !== 3) throw new Error("Cannot check the PostgreSQL server.");
const running = status.status === 0;
if (action === "stop") {
  if (running) run("pg_ctl", [...control, "-m", "fast", "-w", "stop"]);
} else if (action === "status") {
  console.log(`ScholarOS PostgreSQL is ${running ? "running" : "stopped"}.`);
  if (running) run("pg_isready", [...target, "-U", "ossd_server"]);
} else if (["auto", "start", "sql", "backup"].includes(action)) {
  if (!running) run("pg_ctl", [...control, "-l", join(root, "server.log"), "-w", "start"]);
  if (action === "sql") {
    const url = URL.parse(process.env.DATABASE_URL || "");
    if (process.env.OSSD_LOCAL_POSTGRES !== "1" || !url || url.hostname !== "127.0.0.1" ||
        (url.port || "5432") !== "5432" || url.pathname !== "/ossd_hub" || url.username !== "ossd_server") {
      throw new Error("The SQL console requires the local ossd_hub connection.");
    }
    run("psql", [...target, "-X", "-w", "-U", url.username], {
      env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password), PGCLIENTENCODING: "UTF8" },
    });
  }
  if (action === "backup") {
    const directory = join(root, "backups");
    mkdirSync(directory, { recursive: true });
    const file = join(directory, `scholaros-${new Date().toISOString().replace(/[:.]/g, "-")}.dump`);
    // pg_dump needs the cluster owner so the backup contains every RLS-protected workspace.
    run("pg_dump", [...target, "-w", "-U", "postgres", "-Fc", "-f", file],
      { env: { ...process.env, PGPASSWORD: readFileSync(join(root, "admin.pw"), "utf8").trim() } });
    console.log(`PostgreSQL backup: ${file}`);
  }
} else {
  throw new Error("Expected auto, start, status, sql, stop or backup.");
}
