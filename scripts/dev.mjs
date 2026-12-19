#!/usr/bin/env node
// Small dependency-free launcher for `npm run dev`.
// It checks Node.js, installs missing npm packages, then hands over to the
// TypeScript setup script (through tsx) which manages PostgreSQL and Next.js.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const nextCli = path.join(root, "node_modules", "next", "dist", "bin", "next");
const setupScript = path.join(root, "scripts", "dev-setup.ts");

function parseVersion(version) {
  return version.replace(/^v/, "").split(/[.+-]/).slice(0, 3).map(part => Number.parseInt(part, 10) || 0);
}

function nodeIsSupported() {
  const [major = 0, minor = 0, patch = 0] = parseVersion(process.version);
  const [needMajor = 22, needMinor = 16, needPatch = 0] = [22, 16, 0];
  if (major !== needMajor) return major > needMajor;
  if (minor !== needMinor) return minor > needMinor;
  return patch >= needPatch;
}

function npmCommand() {
  const execPath = process.env.npm_execpath;
  if (execPath && existsSync(execPath) && /\.(?:c?js|mjs)$/i.test(execPath)) {
    return { command: process.execPath, args: [execPath] };
  }
  const bundled = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if (existsSync(bundled)) return { command: process.execPath, args: [bundled] };
  if (process.platform === "win32") return { command: "npm.cmd", args: [], shell: true };
  return { command: "npm", args: [], shell: false };
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env: process.env, stdio: "inherit", ...options });
    child.on("error", reject);
    child.on("exit", (code, signal) => resolve({ code, signal }));
  });
}

async function main() {
  if (!nodeIsSupported()) {
    console.error(`\nOSSD Hub requires Node.js >= 22.16.0 (current: ${process.version}).`);
    console.error("Install a supported Node.js release from https://nodejs.org/ and run `npm run dev` again.\n");
    process.exitCode = 1;
    return;
  }

  if (!existsSync(tsxCli) || !existsSync(nextCli)) {
    console.log("\nOSSD Hub dependencies are missing. Running `npm install` first...\n");
    const npm = npmCommand();
    const install = await run(npm.command, [...npm.args, "install", "--include=dev", "--no-audit", "--no-fund"], { shell: npm.shell });
    if (install.code !== 0) {
      console.error("\n`npm install` failed. Fix the npm/network error above, then run `npm run dev` again.\n");
      process.exitCode = install.code ?? 1;
      return;
    }
    if (!existsSync(tsxCli) || !existsSync(nextCli)) {
      console.error("\nDependencies are still incomplete after `npm install` (tsx or next is missing).\n");
      process.exitCode = 1;
      return;
    }
  }

  const child = spawn(process.execPath, [tsxCli, setupScript, ...process.argv.slice(2)], {
    cwd: root,
    env: process.env,
    stdio: "inherit",
  });

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
      if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    });
  }

  child.on("error", error => {
    console.error(`\nCould not launch the development setup: ${error.message}\n`);
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    if (signal) process.exitCode = 1;
    else process.exitCode = code ?? 0;
  });
}

main().catch(error => {
  console.error(`\nOSSD Hub launcher failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
