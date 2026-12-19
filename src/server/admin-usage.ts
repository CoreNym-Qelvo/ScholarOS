import { sql } from "drizzle-orm";
import { addDays, toUTC } from "@/lib/dates";
import {
  aiTaskDefinitions, providerTypeLabels, providerTypes,
  type AiUsageGroup, type AiUsageLogDto, type AiUsageProviderOption, type AiUsageResult, type AiUsageTaskGroup,
  type AiUsageTotals, type ProviderType,
} from "@/lib/ai-admin";
import { loadAdminState } from "./ai-config-store";
import { assertSqliteAdmin, withAdmin } from "./admin-db";
import type { User } from "./config";
import { sqliteMode } from "./config";
import { sqlite } from "./db";
import { HttpError } from "./http";
import { getState } from "./store";

export type AdminUsageQuery = {
  from?: string;
  to?: string;
  provider?: string;
  model?: string;
  task?: string;
  page?: number;
  pageSize?: number;
};

function day(value: string | undefined, field: string) {
  if (value === undefined) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new HttpError(422, `The ${field} filter must be a valid date.`);
  }
  return value;
}

function providerFilter(value: string | undefined) {
  if (!value) return null;
  const env = /^environment:(main_ai|embedding|image_generation)$/.exec(value);
  if (env) return { providerId: null, providerType: env[1] as ProviderType };
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    return { providerId: value, providerType: null };
  }
  throw new HttpError(422, "Choose a valid provider filter.");
}

function envLabel(type: ProviderType, locale: "en" | "zh") {
  return locale === "zh" ? `${providerTypeLabels[type].zh}（环境变量）` : `${providerTypeLabels[type].en} (environment)`;
}

function roundOne(value: number) {
  return Math.round(value * 10) / 10;
}

const rawProviderLabel = (
  providerMap: Map<string, { displayName: string; providerName: string }>, providerId: string | null,
  providerType: ProviderType, locale: "en" | "zh",
) => providerId
  ? providerMap.get(providerId)?.displayName || providerMap.get(providerId)?.providerName || "Unknown provider"
  : envLabel(providerType, locale);

function mapProviderGroup(row: Record<string, unknown>, map: Map<string, { displayName: string; providerName: string }>, locale: "en" | "zh"): AiUsageGroup {
  const providerId = row.provider_id == null ? null : String(row.provider_id);
  const providerType = String(row.provider_type) as ProviderType;
  return {
    providerId, providerType, providerLabel: rawProviderLabel(map, providerId, providerType, locale),
    requests: Number(row.requests ?? 0), success: Number(row.success ?? 0), failed: Number(row.failed ?? 0),
    tokens: Number(row.tokens ?? 0), averageLatencyMs: row.avg_ms == null ? null : Math.round(Number(row.avg_ms)),
  };
}

function mapModelGroup(row: Record<string, unknown>, map: Map<string, { displayName: string; providerName: string }>, locale: "en" | "zh"): AiUsageGroup {
  const providerId = row.provider_id == null ? null : String(row.provider_id);
  const providerType = String(row.provider_type) as ProviderType;
  return {
    ...mapProviderGroup(row, map, locale), providerId, providerType,
    providerLabel: rawProviderLabel(map, providerId, providerType, locale), modelName: String(row.model_name ?? ""),
  };
}

function mapTaskGroup(row: Record<string, unknown>): AiUsageTaskGroup {
  return {
    task: String(row.task ?? ""), requests: Number(row.requests ?? 0), success: Number(row.success ?? 0),
    failed: Number(row.failed ?? 0), tokens: Number(row.tokens ?? 0),
    averageLatencyMs: row.avg_ms == null ? null : Math.round(Number(row.avg_ms)),
  };
}

function mapLog(row: Record<string, unknown>, map: Map<string, { displayName: string; providerName: string }>, locale: "en" | "zh"): AiUsageLogDto {
  const providerId = row.provider_id == null ? null : String(row.provider_id);
  const providerType = String(row.provider_type) as ProviderType;
  return {
    id: String(row.id), userId: String(row.user_id), providerId, providerType,
    providerLabel: rawProviderLabel(map, providerId, providerType, locale), modelName: String(row.model_name ?? ""),
    task: String(row.task ?? ""), status: row.status === "success" ? "success" : "failed",
    httpStatus: row.http_status == null ? null : Number(row.http_status), latencyMs: Number(row.latency_ms ?? 0),
    totalTokens: row.total_tokens == null ? null : Number(row.total_tokens),
    promptTokens: row.prompt_tokens == null ? null : Number(row.prompt_tokens),
    completionTokens: row.completion_tokens == null ? null : Number(row.completion_tokens),
    errorCode: row.error_code == null ? null : String(row.error_code),
    errorMessage: row.error_message == null ? null : String(row.error_message),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

function usageTotals(row: Record<string, unknown> | undefined): AiUsageTotals {
  const requests = Number(row?.requests ?? 0);
  const success = Number(row?.success ?? 0);
  return {
    requests, success, failed: Number(row?.failed ?? 0),
    successRate: requests ? roundOne(success / requests * 100) : null,
    tokens: Number(row?.tokens ?? 0),
    averageLatencyMs: row?.avg_ms == null ? null : Math.round(Number(row.avg_ms)),
  };
}

export async function getAdminUsage(admin: User, query: AdminUsageQuery): Promise<AiUsageResult> {
  const [state, appState] = await Promise.all([loadAdminState(admin), getState(admin)]);
  const providerMap = new Map(state.providers.map(provider => [provider.id, {
    displayName: provider.displayName, providerName: provider.providerName,
  }]));
  const locale = appState.profile.locale === "zh" ? "zh" : "en";
  const timezone = appState.profile.timezone || "Asia/Shanghai";
  const fromDay = day(query.from, "from");
  const toDay = day(query.to, "to");
  const fromIso = fromDay ? toUTC(`${fromDay}T00:00:00`, timezone) : null;
  const endIso = toDay ? toUTC(`${addDays(toDay, 1)}T00:00:00`, timezone) : null;
  if (fromIso && endIso && fromIso >= endIso) throw new HttpError(422, "The start date must be before the end date.");
  const provider = providerFilter(query.provider);
  const model = query.model?.trim() || null;
  const task = query.task?.trim() || null;
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
  const page = Math.max(1, query.page ?? 1);
  const offset = (page - 1) * pageSize;

  let totals: AiUsageTotals;
  let providers: AiUsageGroup[];
  let models: AiUsageGroup[];
  let tasks: AiUsageTaskGroup[];
  let logs: AiUsageLogDto[];
  let totalLogs: number;
  let envProviderTypes: string[];
  let modelOptions: string[];
  let taskOptions: string[];

  if (sqliteMode) {
    assertSqliteAdmin(admin);
    const db = sqlite();
    const conditions: string[] = [];
    const params: (string | number)[] = [];
    if (fromIso) { conditions.push("created_at >= ?"); params.push(fromIso); }
    if (endIso) { conditions.push("created_at < ?"); params.push(endIso); }
    if (provider) {
      if (provider.providerId) { conditions.push("provider_id = ?"); params.push(provider.providerId); }
      else { conditions.push("provider_id IS NULL AND provider_type = ?"); params.push(provider.providerType!); }
    }
    if (model) { conditions.push("model_name = ?"); params.push(model); }
    if (task) { conditions.push("task = ?"); params.push(task); }
    const where = conditions.length ? conditions.join(" AND ") : "1=1";
    const stats = db.prepare(`SELECT count(*) AS requests,
      sum(CASE WHEN status='success' THEN 1 ELSE 0 END) AS success,
      sum(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
      coalesce(sum(total_tokens),0) AS tokens, avg(latency_ms) AS avg_ms
      FROM ai_usage_logs WHERE ${where}`).get(...params) as Record<string, unknown>;
    totals = usageTotals(stats);
    providers = (db.prepare(`SELECT provider_id, provider_type, count(*) AS requests,
      sum(CASE WHEN status='success' THEN 1 ELSE 0 END) AS success,
      sum(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
      coalesce(sum(total_tokens),0) AS tokens, avg(latency_ms) AS avg_ms
      FROM ai_usage_logs WHERE ${where} GROUP BY provider_id, provider_type ORDER BY requests DESC`)
      .all(...params) as Record<string, unknown>[]).map(row => mapProviderGroup(row, providerMap, locale));
    models = (db.prepare(`SELECT provider_id, provider_type, model_name, count(*) AS requests,
      sum(CASE WHEN status='success' THEN 1 ELSE 0 END) AS success,
      sum(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
      coalesce(sum(total_tokens),0) AS tokens, avg(latency_ms) AS avg_ms
      FROM ai_usage_logs WHERE ${where} GROUP BY provider_id, provider_type, model_name ORDER BY requests DESC`)
      .all(...params) as Record<string, unknown>[]).map(row => mapModelGroup(row, providerMap, locale));
    tasks = (db.prepare(`SELECT task, count(*) AS requests,
      sum(CASE WHEN status='success' THEN 1 ELSE 0 END) AS success,
      sum(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
      coalesce(sum(total_tokens),0) AS tokens, avg(latency_ms) AS avg_ms
      FROM ai_usage_logs WHERE ${where} GROUP BY task ORDER BY requests DESC`)
      .all(...params) as Record<string, unknown>[]).map(mapTaskGroup);
    totalLogs = Number(stats.requests ?? 0);
    logs = (db.prepare(`SELECT id, user_id, provider_id, provider_type, model_name, task, status, http_status,
      latency_ms, total_tokens, prompt_tokens, completion_tokens, error_code, error_message, created_at
      FROM ai_usage_logs WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset) as Record<string, unknown>[]).map(row => mapLog(row, providerMap, locale));
    envProviderTypes = (db.prepare("SELECT DISTINCT provider_type FROM ai_usage_logs WHERE provider_id IS NULL")
      .all() as { provider_type: string }[]).map(row => row.provider_type);
    modelOptions = (db.prepare("SELECT DISTINCT model_name FROM ai_usage_logs").all() as { model_name: string }[])
      .map(row => row.model_name).filter(Boolean);
    taskOptions = (db.prepare("SELECT DISTINCT task FROM ai_usage_logs").all() as { task: string }[])
      .map(row => row.task).filter(Boolean);
  } else {
    const result = await withAdmin(admin, async tx => {
      const filters = [sql`true`];
      if (fromIso) filters.push(sql`created_at >= ${fromIso}::timestamptz`);
      if (endIso) filters.push(sql`created_at < ${endIso}::timestamptz`);
      if (provider) {
        if (provider.providerId) filters.push(sql`provider_id = ${provider.providerId}::uuid`);
        else filters.push(sql`provider_id is null and provider_type = ${provider.providerType!}`);
      }
      if (model) filters.push(sql`model_name = ${model}`);
      if (task) filters.push(sql`task = ${task}`);
      const where = sql.join(filters, sql` and `);
      const stats = (await tx.execute(sql`select count(*)::int as requests,
        count(*) filter (where status = 'success')::int as success,
        count(*) filter (where status = 'failed')::int as failed,
        coalesce(sum(total_tokens),0)::bigint as tokens, avg(latency_ms)::double precision as avg_ms
        from ai_usage_logs where ${where}`))[0] as Record<string, unknown> | undefined;
      const providerRows = await tx.execute(sql`select provider_id, provider_type, count(*)::int as requests,
        count(*) filter (where status = 'success')::int as success,
        count(*) filter (where status = 'failed')::int as failed,
        coalesce(sum(total_tokens),0)::bigint as tokens, avg(latency_ms)::double precision as avg_ms
        from ai_usage_logs where ${where} group by provider_id, provider_type order by requests desc`);
      const modelRows = await tx.execute(sql`select provider_id, provider_type, model_name, count(*)::int as requests,
        count(*) filter (where status = 'success')::int as success,
        count(*) filter (where status = 'failed')::int as failed,
        coalesce(sum(total_tokens),0)::bigint as tokens, avg(latency_ms)::double precision as avg_ms
        from ai_usage_logs where ${where} group by provider_id, provider_type, model_name order by requests desc`);
      const taskRows = await tx.execute(sql`select task, count(*)::int as requests,
        count(*) filter (where status = 'success')::int as success,
        count(*) filter (where status = 'failed')::int as failed,
        coalesce(sum(total_tokens),0)::bigint as tokens, avg(latency_ms)::double precision as avg_ms
        from ai_usage_logs where ${where} group by task order by requests desc`);
      const logRows = await tx.execute(sql`select id, user_id, provider_id, provider_type, model_name, task, status,
        http_status, latency_ms, total_tokens, prompt_tokens, completion_tokens, error_code, error_message, created_at
        from ai_usage_logs where ${where} order by created_at desc, id desc limit ${pageSize} offset ${offset}`);
      const envRows = await tx.execute(sql`select distinct provider_type from ai_usage_logs where provider_id is null`);
      const modelOptionRows = await tx.execute(sql`select distinct model_name from ai_usage_logs`);
      const taskOptionRows = await tx.execute(sql`select distinct task from ai_usage_logs`);
      return {
        stats, providerRows, modelRows, taskRows, logRows,
        envTypes: envRows.map(row => String(row.provider_type)).filter(Boolean),
        modelOptions: modelOptionRows.map(row => String(row.model_name)).filter(Boolean),
        taskOptions: taskOptionRows.map(row => String(row.task)).filter(Boolean),
      };
    });
    totals = usageTotals(result.stats as Record<string, unknown> | undefined);
    providers = (result.providerRows as Record<string, unknown>[]).map(row => mapProviderGroup(row, providerMap, locale));
    models = (result.modelRows as Record<string, unknown>[]).map(row => mapModelGroup(row, providerMap, locale));
    tasks = (result.taskRows as Record<string, unknown>[]).map(mapTaskGroup);
    totalLogs = totals.requests;
    logs = (result.logRows as Record<string, unknown>[]).map(row => mapLog(row, providerMap, locale));
    envProviderTypes = result.envTypes;
    modelOptions = result.modelOptions;
    taskOptions = result.taskOptions;
  }

  const providerOptionsMap = new Map<string, AiUsageProviderOption>();
  for (const provider of state.providers) {
    providerOptionsMap.set(provider.id, {
      value: provider.id, label: provider.displayName || provider.providerName, providerType: provider.providerType,
    });
  }
  for (const type of envProviderTypes) {
    if (!providerTypes.includes(type as ProviderType)) continue;
    const providerType = type as ProviderType;
    providerOptionsMap.set(`environment:${type}`, {
      value: `environment:${type}`, label: envLabel(providerType, locale), providerType,
    });
  }
  const allTaskKeys = [...new Set([...aiTaskDefinitions.map(item => item.key), "provider_test", ...taskOptions])];
  const allModelNames = [...new Set([...state.models.map(item => item.modelName), ...modelOptions])].filter(Boolean).sort();
  return {
    totals: { ...totals, successRate: totals.requests ? roundOne(totals.success / totals.requests * 100) : null },
    providers, models, tasks, logs: {
      items: logs, total: totalLogs, page, pageSize, pages: Math.max(1, Math.ceil(totalLogs / pageSize)),
    },
    options: {
      providers: [...providerOptionsMap.values()], models: allModelNames, tasks: allTaskKeys,
    },
    range: { from: fromDay, to: toDay, timezone },
  };
}
