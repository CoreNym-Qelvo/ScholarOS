import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ENV_BLOCK_END, ENV_BLOCK_START, MANAGED_ENV_KEYS } from "./constants";
import { SetupError } from "./errors";
import { readTextIfExists, runCapture, whichSync, writePrivateFile } from "./process";

export type EnvEntry = { key: string; value: string };
export type EnvSource = "process.env" | string;

export type ProjectEnv = {
  root: string;
  mode: string;
  files: string[];
  fileValues: Record<string, string>;
  fileSources: Record<string, string>;
  values: Record<string, string>;
  sources: Record<string, EnvSource>;
};

export type LoadEnvOptions = {
  root: string;
  mode?: string;
  env?: NodeJS.ProcessEnv;
  includeFiles?: boolean;
};


export function envFileOrder(mode = "development") {
  // Later files take precedence. This mirrors Next.js for the development server.
  return [".env", `.env.${mode}`, ".env.local", `.env.${mode}.local`];
}

function normalizeNewlines(text: string) {
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

function stripInlineComment(value: string) {
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "#" && (i === 0 || /\s/.test(value[i - 1]))) return value.slice(0, i).trimEnd();
  }
  return value.trimEnd();
}

function unescapeDoubleQuoted(character: string, next: string | undefined) {
  if (next === undefined) return next;
  if (next === "n") return "\n";
  if (next === "r") return "\r";
  if (next === "t") return "\t";
  if (next === "\\") return "\\";
  if (next === "\"") return "\"";
  if (next === "'") return "'";
  return next;
}

function skipLine(text: string, position: number) {
  const newline = text.indexOf("\n", position);
  return newline === -1 ? text.length : newline + 1;
}

/**
 * Minimal, dependency-free dotenv parser. It supports `export KEY=value`,
 * single/double/backtick quoted values (including escapes and multi-line
 * values), comments and the usual LAST-key-wins behavior inside one file.
 */
export function parseEnvText(input: string): EnvEntry[] {
  const text = normalizeNewlines(input);
  const entries: EnvEntry[] = [];
  let position = 0;

  while (position < text.length) {
    // Skip indentation and blank lines.
    while (position < text.length && (text[position] === " " || text[position] === "\t")) position++;
    if (position >= text.length) break;
    if (text[position] === "\n") { position++; continue; }
    if (text[position] === "#") { position = skipLine(text, position); continue; }

    if (text.startsWith("export", position) && /\s/.test(text[position + 6] ?? "")) {
      position += 6;
      while (position < text.length && (text[position] === " " || text[position] === "\t")) position++;
    }

    const keyStart = position;
    while (position < text.length && text[position] !== "=" && text[position] !== "\n" && !/\s/.test(text[position])) position++;
    const key = text.slice(keyStart, position).trim();
    while (position < text.length && (text[position] === " " || text[position] === "\t")) position++;
    if (!key || text[position] !== "=") {
      // Not an assignment; skip the remainder of the line.
      position = skipLine(text, position);
      continue;
    }
    if (!/^[^\s=#]+$/.test(key)) {
      position = skipLine(text, position);
      continue;
    }
    position++; // '='
    while (position < text.length && (text[position] === " " || text[position] === "\t")) position++;

    const quote = text[position];
    if (quote === "'" || quote === "\"" || quote === "`") {
      position++;
      let value = "";
      let closed = false;
      while (position < text.length) {
        const character = text[position];
        if (character === quote) {
          position++;
          closed = true;
          break;
        }
        if (quote === "\"" && character === "\\") {
          const next = text[position + 1];
          if (next === undefined) break;
          value += unescapeDoubleQuoted(character, next) ?? "";
          position += 2;
          continue;
        }
        value += character;
        position++;
      }
      if (!closed) {
        entries.push({ key, value: value.trim() });
        position = text.length;
        continue;
      }
      // Only whitespace or a comment may follow a closing quote on its line.
      position = skipLine(text, position);
      entries.push({ key, value });
    } else {
      const valueStart = position;
      while (position < text.length && text[position] !== "\n") position++;
      const raw = text.slice(valueStart, position).trimEnd();
      if (position < text.length) position++;
      entries.push({ key, value: stripInlineComment(raw) });
    }
  }

  return entries;
}

export function resolveEnvFile(root: string, file: string) {
  return path.join(root, file);
}

export function loadProjectEnv(options: LoadEnvOptions): ProjectEnv {
  const mode = options.mode ?? "development";
  const env = options.env ?? process.env;
  const files: string[] = [];
  const fileValues: Record<string, string> = {};
  const fileSources: Record<string, string> = {};

  if (options.includeFiles !== false) {
    for (const name of envFileOrder(mode)) {
      const file = resolveEnvFile(options.root, name);
      if (!existsSync(file)) continue;
      files.push(file);
      const parsed = parseEnvText(readFileSync(file, "utf8"));
      for (const entry of parsed) {
        fileValues[entry.key] = entry.value;
        fileSources[entry.key] = name;
      }
    }
  }

  const values: Record<string, string> = { ...fileValues };
  const sources: Record<string, EnvSource> = { ...fileSources };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    values[key] = value;
    sources[key] = "process.env";
  }

  return { root: options.root, mode, files, fileValues, fileSources, values, sources };
}

export function nonEmpty(value: string | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function envValue(env: ProjectEnv, key: string): string | undefined {
  const value = env.values[key];
  return value === undefined ? undefined : value;
}

/** Apply loaded files to process.env without overriding variables that came from the shell. */
export function applyEnvToProcess(env: ProjectEnv, target: NodeJS.ProcessEnv = process.env) {
  for (const [key, value] of Object.entries(env.values)) {
    if (target[key] === undefined) target[key] = value;
  }
}

export type ManagedBlockInfo = {
  found: boolean;
  startIndex: number;
  endIndex: number;
  inner: string[];
};

function findManagedBlock(lines: string[]): ManagedBlockInfo {
  const starts: number[] = [];
  const ends: number[] = [];
  lines.forEach((line, index) => {
    if (line.trim() === ENV_BLOCK_START) starts.push(index);
    if (line.trim() === ENV_BLOCK_END) ends.push(index);
  });
  if (starts.length === 0 && ends.length === 0) {
    return { found: false, startIndex: -1, endIndex: -1, inner: [] };
  }
  if (starts.length !== 1 || ends.length !== 1 || ends[0] <= starts[0]) {
    throw new SetupError(`The OSSD Hub managed block in .env.local is malformed.`, {
      hints: [
        `Restore exactly one pair of markers: "${ENV_BLOCK_START}" and "${ENV_BLOCK_END}".`,
        "Nothing was overwritten. Keep your own variables outside the markers; the generated values will be refreshed on the next run.",
      ],
    });
  }
  return { found: true, startIndex: starts[0], endIndex: ends[0], inner: lines.slice(starts[0] + 1, ends[0]) };
}

function formatEnvValue(value: string) {
  if (/^[A-Za-z0-9_./:@%+,\-=?&;()~[\]{}]*$/.test(value)) return value;
  return JSON.stringify(value);
}

function envLine(key: string, value: string) {
  return `${key}=${formatEnvValue(value)}`;
}

function detectEol(text: string) {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function toOriginalEol(normalized: string, eol: string) {
  return eol === "\n" ? normalized : normalized.replace(/\n/g, eol);
}

function unmanagedValues(lines: string[]) {
  const values = new Map<string, string>();
  for (const entry of parseEnvText(lines.join("\n"))) values.set(entry.key, entry.value);
  return values;
}

export type UpsertBlockOptions = {
  /** Skip keys that already exist outside the managed block instead of throwing. */
  skipConflicts?: boolean;
};

export type UpsertBlockResult = {
  text: string;
  changed: boolean;
  writtenKeys: string[];
  skippedKeys: string[];
};

/**
 * Add or refresh the managed block in .env.local. Lines outside the markers are
 * preserved byte-for-byte (apart from normalizing the file's line endings).
 */
export function upsertEnvBlock(text: string, updates: Record<string, string>, options: UpsertBlockOptions = {}): UpsertBlockResult {
  const eol = detectEol(text);
  const hadTrailingNewline = text.endsWith("\n");
  const normalized = normalizeNewlines(text);
  const lines = normalized.length ? normalized.replace(/\n$/, "").split("\n") : [];
  const block = findManagedBlock(lines);
  const outsideLines = block.found
    ? [...lines.slice(0, block.startIndex), ...lines.slice(block.endIndex + 1)]
    : lines;
  const outsideValues = unmanagedValues(outsideLines);
  // Empty assignments such as `DATABASE_URL=` are placeholders, not user
  // configuration. A managed block appended below them wins under dotenv's
  // last-value-wins rule, so those keys may be filled in safely.
  const conflicts = Object.keys(updates).filter(key => {
    const existing = outsideValues.get(key);
    return existing !== undefined && existing.trim() !== "";
  });
  const skippedKeys: string[] = [];
  const toWrite: Record<string, string> = {};
  for (const [key, value] of Object.entries(updates)) {
    if (conflicts.includes(key)) {
      if (options.skipConflicts) skippedKeys.push(key);
      else {
        throw new SetupError(`${key} is already configured outside the OSSD Hub managed block in .env.local.`, {
          hints: [
            "No environment file was changed.",
            "Keep your own value, or remove that line and let the local development setup manage the database variables.",
          ],
        });
      }
    } else {
      toWrite[key] = value;
    }
  }

  if (Object.keys(toWrite).length === 0 && skippedKeys.length > 0) {
    return { text, changed: false, writtenKeys: [], skippedKeys };
  }

  let nextLines: string[];
  const writtenKeys = Object.keys(toWrite);
  if (block.found) {
    const inner = [...block.inner];
    const touched = new Set<string>();
    for (let i = 0; i < inner.length; i++) {
      const parsed = parseEnvText(inner[i]);
      if (parsed.length !== 1) continue;
      const key = parsed[0].key;
      if (!(key in toWrite)) continue;
      inner[i] = envLine(key, toWrite[key]);
      touched.add(key);
    }
    for (const key of writtenKeys) {
      if (!touched.has(key)) inner.push(envLine(key, toWrite[key]));
    }
    nextLines = [...lines.slice(0, block.startIndex + 1), ...inner, ...lines.slice(block.endIndex)];
  } else {
    nextLines = [...lines];
    if (nextLines.length > 0 && nextLines[nextLines.length - 1].trim() !== "") nextLines.push("");
    nextLines.push(ENV_BLOCK_START, ...writtenKeys.map(key => envLine(key, toWrite[key])), ENV_BLOCK_END);
  }

  const normalizedNext = nextLines.join("\n") + (hadTrailingNewline || !block.found || Object.keys(toWrite).length > 0 ? "\n" : "");
  const changed = normalizedNext !== normalized;
  return {
    text: changed ? toOriginalEol(normalizedNext, eol) : text,
    changed,
    writtenKeys,
    skippedKeys,
  };
}

export function managedBlockValues(text: string): Record<string, string> {
  const lines = normalizeNewlines(text).replace(/\n$/, "").split("\n");
  const block = findManagedBlock(lines);
  if (!block.found) return {};
  const result: Record<string, string> = {};
  for (const entry of parseEnvText(block.inner.join("\n"))) result[entry.key] = entry.value;
  return result;
}

export function localEnvFile(root: string) {
  return path.join(root, ".env.local");
}

const IGNORE_LINES = [".env.local", ".env*.local"];

function textLooksIgnored(content: string) {
  const lines = content.replace(/\r\n/g, "\n").split("\n").map(line => line.trim());
  return IGNORE_LINES.some(pattern => lines.includes(pattern));
}

export type GitignoreResult = { changed: boolean; ignored: boolean; tracked: boolean };

/**
 * Make sure local environment files are ignored. If .env.local is already
 * tracked by Git we refuse to write new credentials into it until the user
 * removes it from the index, because an ignore rule cannot protect it.
 */
export async function ensureLocalEnvIgnored(root: string): Promise<GitignoreResult> {
  const git = whichSync("git");
  if (git) {
    const repo = await runCapture(git, ["-C", root, "rev-parse", "--is-inside-work-tree"], { timeoutMs: 8_000 });
    if (repo.status === 0 && repo.stdout.trim() === "true") {
      const tracked = await runCapture(git, ["-C", root, "ls-files", "--error-unmatch", "--", ".env.local"], { timeoutMs: 8_000 });
      if (tracked.status === 0) {
        throw new SetupError(".env.local is tracked by Git, so generated database credentials could be committed.", {
          hints: [
            "Run `git rm --cached .env.local` and commit the removal (keep the file on disk).",
            "If the file was ever pushed with real credentials, rotate those credentials.",
          ],
        });
      }
      const ignored = await runCapture(git, ["-C", root, "check-ignore", "-q", ".env.local"], { timeoutMs: 8_000 });
      if (ignored.status === 0) return { changed: false, ignored: true, tracked: false };
      const gitignore = path.join(root, ".gitignore");
      const existing = readTextIfExists(gitignore) ?? "";
      // check-ignore may have failed because a later negation rule re-includes
      // the file. Appending the explicit patterns at the end makes them
      // effective again (duplicates are harmless and only happen in that case).
      const suffix = `${existing.length && !existing.endsWith("\n") ? "\n" : ""}${existing.length ? "\n" : ""}# Local environment files (added by OSSD Hub)\n${IGNORE_LINES.join("\n")}\n`;
      writeTextPreservingMode(gitignore, existing + suffix);
      const verify = await runCapture(git, ["-C", root, "check-ignore", "-q", ".env.local"], { timeoutMs: 8_000 });
      return { changed: true, ignored: verify.status === 0, tracked: false };
    }
  }

  const gitignore = path.join(root, ".gitignore");
  const existing = readTextIfExists(gitignore) ?? "";
  if (textLooksIgnored(existing)) return { changed: false, ignored: true, tracked: false };
  const suffix = `${existing.length && !existing.endsWith("\n") ? "\n" : ""}${existing.length ? "\n" : ""}# Local environment files (added by OSSD Hub)\n${IGNORE_LINES.join("\n")}\n`;
  writeTextPreservingMode(gitignore, existing + suffix);
  return { changed: true, ignored: true, tracked: false };
}

function writeTextPreservingMode(file: string, content: string) {
  let mode: number | undefined;
  try { mode = statSync(file).mode; } catch { /* new file */ }
  try {
    writeFileSync(file, content, mode === undefined ? undefined : { mode });
  } catch (error) {
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, content, mode === undefined ? undefined : { mode });
    renameSync(temporary, file);
  }
}

export function writeEnvFile(file: string, content: string) {
  writePrivateFile(file, content);
}

export function managedEnvDefaults() {
  return MANAGED_ENV_KEYS;
}
