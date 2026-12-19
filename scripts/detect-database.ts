import { LOCAL_APP_USER, HOSTED_SUPABASE_KEYS } from "./lib/constants";
import { normalizeEngineHint, type EngineKind } from "./lib/engine-types";
import type { ProjectEnv } from "./lib/env-file";
import { redactDatabaseUrl } from "./lib/sql";

export type PostgresUrlInfo = {
  url: URL;
  raw: string;
  protocol: "postgres:" | "postgresql:";
  hostname: string;
  port: number;
  database: string;
  user: string;
  password: string;
};

export function parsePostgresUrl(raw: string | undefined | null): PostgresUrlInfo | null {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") return null;
    if (!url.hostname) return null;
    const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
    return {
      url,
      raw: raw.trim(),
      protocol: url.protocol,
      hostname: url.hostname.toLowerCase(),
      port: url.port ? Number(url.port) : 5432,
      database,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
    };
  } catch {
    return null;
  }
}

export function isLoopbackHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "::1") return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/** The application runtime accepts these hosts when OSSD_LOCAL_POSTGRES=1. */
export function isAppLocalHost(hostname: string) {
  const host = hostname.toLowerCase();
  return host === "127.0.0.1" || host === "localhost";
}

export function validateLocalAppUrl(info: PostgresUrlInfo): string[] {
  const issues: string[] = [];
  if (!isAppLocalHost(info.hostname)) issues.push(`hostname must be 127.0.0.1 or localhost (found ${info.hostname})`);
  if (info.user !== LOCAL_APP_USER) issues.push(`username must be ${LOCAL_APP_USER} (found ${info.user || "none"})`);
  if (!info.password) issues.push("a password is required");
  if (!info.database) issues.push("a database name is required");
  if (info.url.search) issues.push("query parameters are not supported by local mode");
  if (info.url.hash) issues.push("URL fragments are not supported by local mode");
  return issues;
}

export type CloudPlan = {
  mode: "cloud";
  providerLabel: string;
  isLocalSupabaseStack: boolean;
  supabaseUrl: string;
  anonKey: string;
  serviceKey: string;
  databaseUrl: string;
  databaseHost: string;
  databaseName: string;
  label: string;
};

export type SqlitePlan = {
  mode: "sqlite";
  reason: string;
  label: string;
  runtimeLocalFlag?: "0";
};

export type LocalConfigSource = "auto" | "explicit" | "inferred";

export type LocalPlan = {
  mode: "local";
  source: LocalConfigSource;
  databaseUrl?: string;
  /** The URL as configured by the user (for inferred/explicit local plans). */
  databaseInfo?: PostgresUrlInfo;
  engineHint?: EngineKind;
  /** OSSD_PG_AUTOSTART=0 was explicitly configured. */
  autostart: boolean;
  label: string;
  /** True when flags (local mode/autostart) are missing and this flow will add them at runtime / in .env.local. */
  needsFlags: boolean;
};

export type InvalidPlan = {
  mode: "invalid";
  errors: string[];
  hints: string[];
};

export type AppConfigPlan = CloudPlan | SqlitePlan | LocalPlan | InvalidPlan;

export function classifyValues(values: Record<string, string>, sources: Record<string, string> = {}): AppConfigPlan {
  const get = (key: string) => values[key]?.trim();

  const supabasePresent = HOSTED_SUPABASE_KEYS.filter(key => get(key));
  const vercel = Boolean(get("VERCEL"));
  const rawDatabaseUrl = get("DATABASE_URL");
  const database = parsePostgresUrl(rawDatabaseUrl);
  const localFlag = get("OSSD_LOCAL_POSTGRES");
  const devDatabase = get("OSSD_DEV_DATABASE")?.toLowerCase();
  const autostartValue = get("OSSD_PG_AUTOSTART");
  const autostart = autostartValue !== "0";
  const forceLocalPostgres = devDatabase === "postgres" || devDatabase === "postgresql";
  const engineHint = normalizeEngineHint(get("OSSD_PG_ENGINE"));
  const baseHints = [
    "Leave DATABASE_URL and OSSD_LOCAL_POSTGRES unset to let `npm run dev` provision and manage a local database automatically.",
    "Check your .env and .env.local files for conflicting entries.",
  ];

  if (devDatabase && !["sqlite", "postgres", "postgresql", "auto"].includes(devDatabase)) {
    return {
      mode: "invalid",
      errors: [`OSSD_DEV_DATABASE=${get("OSSD_DEV_DATABASE")} is not recognized. Use "postgres", "sqlite" or "auto".`],
      hints: baseHints,
    };
  }
  if (engineHint === "invalid") {
    return {
      mode: "invalid",
      errors: [`OSSD_PG_ENGINE=${get("OSSD_PG_ENGINE")} is not recognized. Use legacy, native, pg0, docker or auto.`],
      hints: baseHints,
    };
  }

  // Any Supabase/Vercel configuration selects the hosted application mode. Never
  // mix in local PostgreSQL in that case: doing so would silently disable Supabase Auth/Storage.
  if (supabasePresent.length > 0 || vercel) {
    const missing = HOSTED_SUPABASE_KEYS.filter(key => !get(key));
    const reasons: string[] = [];
    if (vercel && missing.length > 0) reasons.push(`Vercel/Supabase mode requires ${missing.join(", ")}`);
    else if (missing.length > 0) reasons.push(`Incomplete Supabase configuration: missing ${missing.join(", ")}`);
    if (localFlag === "1") reasons.push("OSSD_LOCAL_POSTGRES=1 conflicts with Supabase/Vercel configuration; remove the local flag");
    if (!rawDatabaseUrl) reasons.push("Supabase/Vercel mode requires DATABASE_URL; the local database will not be created while Supabase is configured");
    else if (!database) reasons.push("DATABASE_URL must be a postgres:// or postgresql:// URL");
    let supabaseUrl: URL | null = null;
    if (!missing.includes("NEXT_PUBLIC_SUPABASE_URL")) {
      try {
        supabaseUrl = new URL(get("NEXT_PUBLIC_SUPABASE_URL")!);
        if (!["http:", "https:"].includes(supabaseUrl.protocol)) {
          reasons.push("NEXT_PUBLIC_SUPABASE_URL must be an http:// or https:// URL");
          supabaseUrl = null;
        }
      } catch {
        reasons.push("NEXT_PUBLIC_SUPABASE_URL is not a valid URL");
      }
    }
    if (reasons.length > 0) {
      return {
        mode: "invalid",
        errors: reasons,
        hints: [
          "Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL together.",
          ...(localFlag === "1" ? ["Remove OSSD_LOCAL_POSTGRES=1 and OSSD_PG_AUTOSTART from the environment used with Supabase."] : []),
          "Alternatively remove all Supabase variables and let `npm run dev` create and manage a local PostgreSQL database.",
          "This setup never edits hosted databases or creates local objects for a configured Supabase project.",
        ],
      };
    }
    if (!supabaseUrl) {
      return {
        mode: "invalid",
        errors: ["NEXT_PUBLIC_SUPABASE_URL is not a valid URL."],
        hints: baseHints,
      };
    }
    const isLocalSupabaseStack = isLoopbackHost(supabaseUrl.hostname);
    const databaseHost = database!.hostname;
    return {
      mode: "cloud",
      providerLabel: isLocalSupabaseStack ? "Supabase local stack" : "Supabase",
      isLocalSupabaseStack,
      supabaseUrl: supabaseUrl.toString().replace(/\/$/, ""),
      anonKey: get("NEXT_PUBLIC_SUPABASE_ANON_KEY")!,
      serviceKey: get("SUPABASE_SERVICE_ROLE_KEY")!,
      databaseUrl: database!.raw,
      databaseHost,
      databaseName: database!.database,
      label: isLocalSupabaseStack ? "Supabase local stack (external)" : "Supabase (external)",
    };
  }

  if (devDatabase === "sqlite") {
    if (rawDatabaseUrl) {
      return {
        mode: "invalid",
        errors: ["OSSD_DEV_DATABASE=sqlite conflicts with DATABASE_URL. Remove one of them."],
        hints: ["SQLite mode cannot be used while a PostgreSQL connection is configured; `npm run dev` will not silently ignore it."],
      };
    }
    return {
      mode: "sqlite",
      reason: "OSSD_DEV_DATABASE=sqlite",
      label: "SQLite (.cache/ossd)",
      runtimeLocalFlag: localFlag === "1" ? "0" : undefined,
    };
  }

  if (rawDatabaseUrl) {
    if (!database) {
      return {
        mode: "invalid",
        errors: ["DATABASE_URL is not a valid postgres:// or postgresql:// connection URL."],
        hints: baseHints,
      };
    }
    if (isLoopbackHost(database.hostname)) {
      const urlProblems = validateLocalAppUrl(database);
      if (urlProblems.length > 0) {
        return {
          mode: "invalid",
          errors: [`DATABASE_URL cannot be used in local mode: ${urlProblems.join("; ")}.`],
          hints: [
            `Local mode requires DATABASE_URL=postgresql://${LOCAL_APP_USER}:<password>@127.0.0.1:<port>/<database> with no query string.`,
            "Let `npm run dev` generate a correct local configuration by removing the database variables and its managed block.",
          ],
        };
      }
      if (devDatabase === "sqlite") return { mode: "invalid", errors: ["OSSD_DEV_DATABASE=sqlite conflicts with DATABASE_URL."], hints: baseHints };
      if (localFlag === "0" && !forceLocalPostgres) {
        return {
          mode: "invalid",
          errors: ["DATABASE_URL points at a local PostgreSQL server, but OSSD_LOCAL_POSTGRES=0 disables local mode."],
          hints: [
            "Set OSSD_LOCAL_POSTGRES=1 to use this local database, remove DATABASE_URL to use SQLite, or set OSSD_DEV_DATABASE=postgres to force local PostgreSQL for this run.",
            secretsHint(rawDatabaseUrl),
          ],
        };
      }
      if (localFlag === "1") {
        return {
          mode: "local",
          source: "explicit",
          databaseUrl: database.raw,
          databaseInfo: database,
          engineHint,
          autostart,
          label: `local PostgreSQL (${database.hostname}:${database.port}/${database.database})`,
          needsFlags: false,
        };
      }
      return {
        mode: "local",
        source: "inferred",
        databaseUrl: database.raw,
        databaseInfo: database,
        engineHint,
        autostart,
        label: `local PostgreSQL (${database.hostname}:${database.port}/${database.database})`,
        needsFlags: true,
      };
    }

    return {
      mode: "invalid",
      errors: [
        "DATABASE_URL points to a non-loopback database, but no Supabase configuration is present.",
      ],
      hints: [
        "For Supabase or another hosted PostgreSQL, configure NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY as well.",
        "Automatic setup never provisions, starts or migrates a non-loopback database.",
        secretsHint(rawDatabaseUrl),
      ],
    };
  }

  if (devDatabase === "sqlite") {
    return { mode: "sqlite", reason: "OSSD_DEV_DATABASE=sqlite", label: "SQLite (.cache/ossd)", runtimeLocalFlag: localFlag === "1" ? "0" : undefined };
  }

  if (localFlag === "0" && !forceLocalPostgres) {
    return { mode: "sqlite", reason: "OSSD_LOCAL_POSTGRES=0", label: "SQLite (.cache/ossd)" };
  }

  // Explicit OSSD_LOCAL_POSTGRES=1 without a URL repairs itself from managed
  // state, or provisions a fresh local cluster when none exists yet.
  return {
    mode: "local",
    source: "auto",
    engineHint,
    autostart,
    label: "local PostgreSQL (automatic)",
    needsFlags: localFlag !== "1" || autostartValue === undefined,
  };
}

function secretsHint(raw: string) {
  const masked = redactDatabaseUrl(raw);
  return `The configured connection (${masked}) was left untouched.`;
}

export function classifyEnvironment(env: ProjectEnv): AppConfigPlan {
  return classifyValues(env.values, env.sources);
}
