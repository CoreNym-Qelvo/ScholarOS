import postgres from "postgres";

export type SqlClient = ReturnType<typeof postgres>;

export function databaseUrl(host: string, port: number, user: string, password: string, database: string) {
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(database)}`;
}

export function withDatabase(url: string, database: string) {
  const parsed = new URL(url);
  parsed.pathname = `/${encodeURIComponent(database)}`;
  return parsed.toString();
}

export function withUserPassword(url: string, user: string, password: string) {
  const parsed = new URL(url);
  parsed.username = encodeURIComponent(user);
  parsed.password = encodeURIComponent(password);
  return parsed.toString();
}

export function quoteIdent(name: string) {
  if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(name)) throw new Error(`Unsupported PostgreSQL identifier: ${name}`);
  return `"${name.replace(/"/g, '""')}"`;
}

export function quoteLiteral(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}

export function redactDatabaseUrl(raw: string | undefined | null) {
  if (!raw) return "(not configured)";
  try {
    const parsed = new URL(raw);
    if (parsed.password) parsed.password = "***";
    return parsed.toString();
  } catch {
    return raw.replace(/:\/\/([^:/@]+):([^@]*)@/, "://$1:***@");
  }
}

export function createSqlClient(url: string, options: { max?: number; connectTimeoutSeconds?: number; idleTimeoutSeconds?: number } = {}) {
  return postgres(url, {
    max: options.max ?? 1,
    prepare: false,
    connect_timeout: options.connectTimeoutSeconds ?? 8,
    idle_timeout: options.idleTimeoutSeconds ?? 10,
    onnotice: () => {},
  });
}

export async function closeSql(client: SqlClient) {
  try {
    await client.end({ timeout: 3 });
  } catch {
    // The connection may already be closed after an error.
  }
}
