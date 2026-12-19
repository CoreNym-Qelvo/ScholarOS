import { errorCode, errorMessage, SetupError } from "./lib/errors";
import { closeSql, createSqlClient, redactDatabaseUrl } from "./lib/sql";
import { sleep } from "./lib/process";

export type ConnectionResult =
  | { ok: true; version: string }
  | { ok: false; error: string; code?: string };

export function friendlyConnectionError(error: unknown, rawUrl?: string) {
  const code = errorCode(error);
  const rawMessage = errorMessage(error);
  const target = rawUrl ? redactDatabaseUrl(rawUrl) : undefined;
  if (code === "ECONNREFUSED") return `Connection refused${target ? ` (${target})` : ""}. Is PostgreSQL running?`;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return `The database host could not be resolved${target ? ` (${target})` : ""}.`;
  if (code === "ETIMEDOUT" || /timeout|timed out/i.test(rawMessage)) return `The database connection timed out${target ? ` (${target})` : ""}.`;
  if (code === "28P01" || code === "28000") return "The database rejected the username or password.";
  if (code === "3D000") return "The requested database does not exist.";
  if (code === "42501") return "The database user does not have permission for this operation.";
  if (code === "57P03") return "PostgreSQL is starting up and is not accepting connections yet.";
  // Host/database names are useful; credentials never are.
  const scrubbed = rawUrl ? rawMessage.split(rawUrl).join(redactDatabaseUrl(rawUrl)) : rawMessage;
  return target ? `${scrubbed} (${target})` : scrubbed;
}

/** A single, short, read-only connection check. */
export async function checkDatabaseConnection(rawUrl: string, timeoutMs = 3_000): Promise<ConnectionResult> {
  let client;
  try {
    client = createSqlClient(rawUrl, {
      max: 1,
      connectTimeoutSeconds: Math.max(1, Math.ceil(timeoutMs / 1000)),
    });
    const rows = await Promise.race([
      client`select version() as version`,
      new Promise<never>((_, reject) => {
        const timer = setTimeout(() => reject(Object.assign(new Error(`Connection timed out after ${timeoutMs}ms`), { code: "ETIMEDOUT" })), Math.max(500, timeoutMs));
        timer.unref?.();
      }),
    ]);
    const version = String((rows as Array<{ version?: string }>)[0]?.version ?? "");
    return { ok: true, version };
  } catch (error) {
    return { ok: false, error: friendlyConnectionError(error, rawUrl), code: errorCode(error) };
  } finally {
    if (client) await closeSql(client);
  }
}

export function databaseWaitSeconds(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.OSSD_DB_WAIT_SECONDS;
  if (!raw) return 45;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 1 ? Math.min(value, 600) : 45;
}

/**
 * Wait until a real SQL query succeeds. A process being alive (or a TCP port
 * being open) is deliberately not treated as readiness.
 */
export async function waitForDatabase(rawUrl: string, options: {
  timeoutMs?: number;
  intervalMs?: number;
  label?: string;
} = {}): Promise<ConnectionResult & { ok: true }> {
  const timeoutMs = options.timeoutMs ?? databaseWaitSeconds() * 1000;
  const intervalMs = options.intervalMs ?? 500;
  const deadline = Date.now() + timeoutMs;
  let last: ConnectionResult = { ok: false, error: "PostgreSQL did not accept a connection." };
  let attempts = 0;
  while (Date.now() < deadline) {
    attempts++;
    last = await checkDatabaseConnection(rawUrl, Math.min(3_000, Math.max(800, deadline - Date.now())));
    if (last.ok) return last;
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
  }
  const target = redactDatabaseUrl(rawUrl);
  throw new SetupError(`${options.label ?? "PostgreSQL"} did not become ready within ${Math.round(timeoutMs / 1000)}s (${attempts} connection attempt${attempts === 1 ? "" : "s"}).`, {
    detail: `Target: ${target}\nLast error: ${last.error}`,
    hints: [
      "Check the database log messages above or run `npm run db:status` for details.",
      "A database process can be alive while still recovering, so this check waits for a real SQL connection instead of only looking at PIDs or ports.",
      "If another service is using the port, set OSSD_PG_PORT to a free local port and retry.",
    ],
  });
}

/** Poll until the database stops accepting connections (used after an explicit stop). */
export async function waitForDatabaseStop(rawUrl: string, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const check = await checkDatabaseConnection(rawUrl, 800);
    if (!check.ok) return true;
    await sleep(300);
  }
  return false;
}
