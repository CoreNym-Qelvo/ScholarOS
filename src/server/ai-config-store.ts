import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  aiApiFormats, aiAuthMethods, aiTaskDefinitions, capabilitiesForType, providerTypes, systemSettingLabels,
  type AdditionalConfig, type AdminRole, type AiApiFormat, type AiModelDto, type AiProviderDto,
  type AiProviderSummary, type AiProviderTestKind, type AiProviderTestResult, type AiTaskKey, type AiTaskDefinition,
  type EndpointConfig, type ModelCapability, type ProviderType, type SystemSettings,
} from "@/lib/ai-admin";
import { adapterAvailable } from "./ai-adapters";
import {
  apiKeyLast4, apiKeyPreview, decryptSecret, encryptSecret,
} from "./ai-secrets";
import { validateAuthHeaderName, validateEndpointPath, validateHeaders, validateProviderUrl } from "./ai-security";
import type {
  RuntimeSettings, RuntimeState, StoredModel, StoredProvider, StoredRoute,
} from "./ai-runtime";
import { audit, auditSqlite } from "./admin-audit";
import { assertSqliteAdmin, withAdmin } from "./admin-db";
import type { User } from "./config";
import { sqliteMode } from "./config";
import { atomic, sqlite, withOwner, type Transaction } from "./db";
import { HttpError } from "./http";

const isoNow = () => new Date().toISOString();

const endpointSchema = z.object({
  chat: z.string().max(512).optional(), vision: z.string().max(512).optional(),
  embedding: z.string().max(512).optional(), imageGeneration: z.string().max(512).optional(),
  imageEdit: z.string().max(512).optional(),
}).partial();

const additionalSchema = z.object({
  authMethod: z.enum(aiAuthMethods).optional(),
  authHeaderName: z.string().max(160).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  adapter: z.string().max(160).optional(),
  embeddingDimensions: z.coerce.number().int().min(1).max(8192).optional(),
  imageResponseFormat: z.enum(["url", "b64_json"]).optional(),
  defaultImageSize: z.string().max(80).optional(),
  supportedAspectRatios: z.array(z.string().max(40)).max(30).optional(),
}).partial();

export const providerInputSchema = z.object({
  providerName: z.string().trim().min(1).max(160).optional(),
  displayName: z.string().trim().min(1).max(160).optional(),
  baseUrl: z.string().trim().min(1).max(2048).optional(),
  apiFormat: z.enum(aiApiFormats).optional(),
  modelName: z.string().trim().min(1).max(200).optional(),
  endpointConfig: endpointSchema.optional(),
  additionalConfig: additionalSchema.optional(),
  timeoutMs: z.coerce.number().int().min(1000).max(300000).optional(),
  enabled: z.boolean().optional(),
  apiKey: z.string().trim().max(4096).optional(),
  clearApiKey: z.boolean().optional(),
});

const modelInputSchema = z.object({
  modelName: z.string().trim().min(1).max(200),
  displayName: z.string().trim().max(200).optional(),
  capabilities: z.array(z.enum(["chat", "vision", "embeddings", "image_generation", "image_edit"])).min(1).max(5),
  enabled: z.boolean().optional(),
});
export const modelUpdateSchema = z.object({
  displayName: z.string().trim().max(200).optional(),
  capabilities: z.array(z.enum(["chat", "vision", "embeddings", "image_generation", "image_edit"])).min(1).max(5).optional(),
  enabled: z.boolean().optional(),
});
const settingsSchema = z.object({
  ai_features_enabled: z.boolean().optional(),
  ai_provider_tests_enabled: z.boolean().optional(),
  ai_test_rate_limit_per_minute: z.coerce.number().int().min(1).max(120).optional(),
});

type ProviderInput = z.infer<typeof providerInputSchema>;
type ModelInput = z.infer<typeof modelInputSchema>;
type ModelUpdate = z.infer<typeof modelUpdateSchema>;
type SettingsInput = z.infer<typeof settingsSchema>;

const providerPath = (type: ProviderType) => type;
const defaultEndpoints = (type: ProviderType): EndpointConfig => type === "main_ai"
  ? { chat: "/chat/completions", vision: "" }
  : type === "embedding" ? { embedding: "/embeddings" }
    : { imageGeneration: "/images/generations", imageEdit: "" };

function capabilitiesOfEndpoints(type: ProviderType, endpoints: EndpointConfig): ModelCapability[] {
  if (type === "main_ai") return ["chat", ...(endpoints.vision ? ["vision" as const] : [])];
  if (type === "embedding") return endpoints.embedding ? ["embeddings"] : [];
  return [
    ...(endpoints.imageGeneration ? ["image_generation" as const] : []),
    ...(endpoints.imageEdit ? ["image_edit" as const] : []),
  ];
}

function parseJson(value: unknown, fallback: unknown) {
  if (value == null) return fallback;
  if (typeof value === "string") {
    try { return JSON.parse(value); } catch { return fallback; }
  }
  return value;
}

const toIso = (value: unknown): string | null => {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
const asBool = (value: unknown) => value === true || value === 1 || value === "1" || value === "true" || value === "t";
const asString = (value: unknown, fallback = "") => value == null ? fallback : String(value);

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function capabilityArray(value: unknown, type: ProviderType): ModelCapability[] {
  const allowed = new Set<string>(capabilitiesForType[type]);
  return stringArray(parseJson(value, [])).filter((capability): capability is ModelCapability => allowed.has(capability));
}

function settingsFromObject(value: unknown): RuntimeSettings {
  const parsed = parseJson(value, {});
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  return parsed as RuntimeSettings;
}

export function normalizeSettings(raw: RuntimeSettings): SystemSettings {
  return {
    ai_features_enabled: typeof raw.ai_features_enabled === "boolean" ? raw.ai_features_enabled : raw.ai_features_enabled !== false,
    ai_provider_tests_enabled: typeof raw.ai_provider_tests_enabled === "boolean" ? raw.ai_provider_tests_enabled : raw.ai_provider_tests_enabled !== false,
    ai_test_rate_limit_per_minute: typeof raw.ai_test_rate_limit_per_minute === "number" && Number.isFinite(raw.ai_test_rate_limit_per_minute)
      ? Math.min(120, Math.max(1, Math.round(raw.ai_test_rate_limit_per_minute))) : 10,
  };
}

function providerFromRow(row: Record<string, unknown>): StoredProvider {
  const type = asString(row.provider_type) as ProviderType;
  if (!providerTypes.includes(type)) throw new Error("Unknown provider type in the database.");
  const endpoints = parseJson(row.endpoint_config, {}) as EndpointConfig;
  const additional = parseJson(row.additional_config, {}) as AdditionalConfig;
  const lastTest = parseJson(row.last_test, null) as AiProviderTestResult | null;
  return {
    id: asString(row.id), providerType: type, providerName: asString(row.provider_name), displayName: asString(row.display_name),
    baseUrl: asString(row.base_url), apiFormat: asString(row.api_format) as AiApiFormat, modelName: asString(row.model_name),
    encryptedApiKey: row.encrypted_api_key == null ? null : asString(row.encrypted_api_key),
    apiKeyLast4: row.api_key_last4 == null ? null : asString(row.api_key_last4),
    endpointConfig: endpoints, additionalConfig: additional,
    capabilities: capabilityArray(row.capabilities, type),
    enabled: asBool(row.enabled), timeoutMs: Number(row.timeout_ms) || 60000,
    lastTest: lastTest && typeof lastTest === "object" ? lastTest : null,
    lastTestAt: toIso(row.last_test_at), lastTestOk: row.last_test_ok == null ? null : asBool(row.last_test_ok),
    lastError: row.last_error == null ? null : asString(row.last_error),
    createdAt: toIso(row.created_at) || "", updatedAt: toIso(row.updated_at) || "",
  };
}

function modelFromRow(row: Record<string, unknown>, type?: ProviderType): StoredModel {
  return {
    id: asString(row.id), providerId: asString(row.provider_id), modelName: asString(row.model_name),
    displayName: asString(row.display_name), capabilities: capabilityArray(row.capabilities, type ?? "main_ai"),
    isDefault: asBool(row.is_default), enabled: asBool(row.enabled),
    createdAt: toIso(row.created_at) || "", updatedAt: toIso(row.updated_at) || "",
  };
}

function routeFromRow(row: Record<string, unknown>): StoredRoute {
  return {
    task: asString(row.task) as AiTaskKey, providerId: asString(row.provider_id), modelConfigId: asString(row.model_config_id),
    createdAt: toIso(row.created_at) || "", updatedAt: toIso(row.updated_at) || "",
  };
}

/** Runtime (normal user) configuration. Uses a security-definer function in PostgreSQL. */
export async function loadRuntimeState(user: User): Promise<RuntimeState> {
  if (sqliteMode) {
    const db = sqlite();
    const providers = db.prepare("SELECT * FROM ai_providers ORDER BY provider_type").all()
      .map(row => providerFromRow(row as Record<string, unknown>));
    const models = db.prepare("SELECT * FROM ai_model_configs ORDER BY created_at, model_name").all().map(row => {
      const type = providers.find(provider => provider.id === String((row as Record<string, unknown>).provider_id))?.providerType;
      return modelFromRow(row as Record<string, unknown>, type);
    });
    const routes = db.prepare("SELECT * FROM ai_task_routes ORDER BY task").all()
      .map(row => routeFromRow(row as Record<string, unknown>));
    const settings: RuntimeSettings = {};
    for (const row of db.prepare("SELECT key, value FROM system_settings").all() as { key: string; value: string }[]) {
      settings[row.key as keyof SystemSettings] = parseJson(row.value, null) as never;
    }
    return { providers, models, routes, settings };
  }
  return withOwner(user, async tx => {
    const rows = await tx.execute(sql`select ossd_ai_runtime_state() as state`);
    const raw = rows[0]?.state as
      { settings?: unknown; providers?: Record<string, unknown>[]; models?: Record<string, unknown>[]; routes?: Record<string, unknown>[] } | string | undefined;
    const state = (typeof raw === "string" ? JSON.parse(raw) : raw ?? {}) as {
      settings?: unknown; providers?: Record<string, unknown>[]; models?: Record<string, unknown>[]; routes?: Record<string, unknown>[];
    };
    const providers = (state.providers ?? []).map(providerFromRow);
    const models = (state.models ?? []).map(row => modelFromRow(row,
      providers.find(provider => provider.id === asString(row.provider_id))?.providerType));
    const routes = (state.routes ?? []).map(routeFromRow);
    return { providers, models, routes, settings: settingsFromObject(state.settings) };
  });
}

/** Admin configuration read. RLS on PostgreSQL restricts every table to active admins. */
export async function loadAdminState(admin: User): Promise<RuntimeState> {
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    const db = sqlite();
    const providers = db.prepare("SELECT * FROM ai_providers ORDER BY provider_type").all()
      .map(row => providerFromRow(row as Record<string, unknown>));
    const models = db.prepare("SELECT * FROM ai_model_configs ORDER BY created_at, model_name").all().map(row => {
      const type = providers.find(provider => provider.id === String((row as Record<string, unknown>).provider_id))?.providerType;
      return modelFromRow(row as Record<string, unknown>, type);
    });
    const routes = db.prepare("SELECT * FROM ai_task_routes ORDER BY task").all().map(row => routeFromRow(row as Record<string, unknown>));
    const settings: RuntimeSettings = {};
    for (const row of db.prepare("SELECT key, value FROM system_settings").all() as { key: string; value: string }[]) {
      settings[row.key as keyof SystemSettings] = parseJson(row.value, null) as never;
    }
    return { providers, models, routes, settings };
  }
  return withAdmin(admin, async tx => {
    const providerRows = await tx.execute(sql`select * from ai_providers order by provider_type`);
    const modelRows = await tx.execute(sql`select * from ai_model_configs order by created_at, model_name`);
    const routeRows = await tx.execute(sql`select * from ai_task_routes order by task`);
    const settingsRows = await tx.execute(sql`select key, value from system_settings`);
    const providers = providerRows.map(row => providerFromRow(row as Record<string, unknown>));
    const models = modelRows.map(row => modelFromRow(row as Record<string, unknown>,
      providers.find(provider => provider.id === asString(row.provider_id))?.providerType));
    const routes = routeRows.map(row => routeFromRow(row as Record<string, unknown>));
    const settings: RuntimeSettings = {};
    for (const row of settingsRows) settings[String(row.key) as keyof SystemSettings] = row.value as never;
    return { providers, models, routes, settings };
  });
}

function environmentKey(type: ProviderType): string | undefined {
  const key = process.env.AI_API_KEY;
  if (!key) return undefined;
  if (type === "main_ai") return process.env.AI_MODEL ? key : undefined;
  if (type === "embedding") return process.env.AI_EMBEDDING_MODEL ? key : undefined;
  return undefined;
}

export function environmentProvider(type: ProviderType): {
  providerName: string; displayName: string; baseUrl: string; apiFormat: AiApiFormat; modelName: string;
  apiKey: string; endpoints: EndpointConfig; capabilities: ModelCapability[]; embeddingDimensions?: number;
} | null {
  const key = environmentKey(type);
  if (!key) return null;
  const baseUrl = process.env.AI_BASE_URL || "https://api.openai.com/v1";
  if (type === "main_ai") {
    return {
      providerName: "Environment", displayName: "Main AI (server environment)", baseUrl, apiFormat: "openai_compatible",
      modelName: process.env.AI_MODEL || "", apiKey: key, endpoints: { chat: "/chat/completions", vision: "/chat/completions" },
      capabilities: ["chat", "vision"],
    };
  }
  return {
    providerName: "Environment", displayName: "Embedding (server environment)", baseUrl, apiFormat: "openai_compatible",
    modelName: process.env.AI_EMBEDDING_MODEL || "", apiKey: key, endpoints: { embedding: "/embeddings" },
    capabilities: ["embeddings"], embeddingDimensions: 1536,
  };
}

function dtoFromStored(state: RuntimeState, type: ProviderType): AiProviderDto {
  const provider = state.providers.find(item => item.providerType === type);
  const models = state.models.filter(model => model.providerId === provider?.id)
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.modelName.localeCompare(b.modelName));
  if (provider) {
    return {
      id: provider.id, providerType: type, providerName: provider.providerName, displayName: provider.displayName,
      baseUrl: provider.baseUrl, apiFormat: provider.apiFormat, modelName: provider.modelName,
      endpointConfig: provider.endpointConfig, additionalConfig: provider.additionalConfig,
      capabilities: provider.capabilities, enabled: provider.enabled, timeoutMs: provider.timeoutMs,
      hasApiKey: !!provider.encryptedApiKey,
      apiKeyPreview: provider.encryptedApiKey ? (provider.apiKeyLast4 ? apiKeyPreview(`${"x".repeat(4)}${provider.apiKeyLast4}`) : "••••••••") : "",
      models: models.map(model => dtoModel(model)), source: "admin",
      lastTest: provider.lastTest, lastTestAt: provider.lastTestAt, lastTestOk: provider.lastTestOk, lastError: provider.lastError,
      createdAt: provider.createdAt, updatedAt: provider.updatedAt, environmentManaged: false,
    };
  }
  const env = environmentProvider(type);
  if (env) {
    return {
      id: null, providerType: type, providerName: env.providerName, displayName: env.displayName, baseUrl: env.baseUrl,
      apiFormat: env.apiFormat, modelName: env.modelName,
      endpointConfig: env.endpoints, additionalConfig: {
        authMethod: "bearer", headers: {},
        ...(type === "embedding" ? { embeddingDimensions: env.embeddingDimensions } : {}),
      },
      capabilities: env.capabilities, enabled: true, timeoutMs: 120000,
      hasApiKey: true, apiKeyPreview: apiKeyPreview(env.apiKey), models: [], source: "environment",
      lastTest: null, lastTestAt: null, lastTestOk: null, lastError: null,
      createdAt: null, updatedAt: null, environmentManaged: true,
    };
  }
  return {
    id: null, providerType: type, providerName: "", displayName: "", baseUrl: "", apiFormat: "openai_compatible",
    modelName: "", endpointConfig: defaultEndpoints(type),
    additionalConfig: {
      authMethod: "bearer", headers: {},
      ...(type === "embedding" ? { embeddingDimensions: 1536 } : {}),
      ...(type === "image_generation" ? { imageResponseFormat: "url", defaultImageSize: "1024x1024", supportedAspectRatios: [] } : {}),
    },
    capabilities: capabilitiesOfEndpoints(type, defaultEndpoints(type)), enabled: false, timeoutMs: 60000,
    hasApiKey: false, apiKeyPreview: "", models: [], source: "none",
    lastTest: null, lastTestAt: null, lastTestOk: null, lastError: null,
    createdAt: null, updatedAt: null, environmentManaged: false,
  };
}

function dtoModel(model: StoredModel): AiModelDto {
  return {
    id: model.id, providerId: model.providerId, modelName: model.modelName, displayName: model.displayName,
    capabilities: model.capabilities, isDefault: model.isDefault, enabled: model.enabled,
    createdAt: model.createdAt, updatedAt: model.updatedAt,
  };
}

export async function getAdminProvider(admin: User, type: ProviderType): Promise<AiProviderDto> {
  const state = await loadAdminState(admin);
  return dtoFromStored(state, type);
}

export async function listProviderSummaries(admin: User): Promise<AiProviderSummary[]> {
  const state = await loadAdminState(admin);
  return providerTypes.map(type => {
    const provider = state.providers.find(item => item.providerType === type);
    if (provider) return {
      providerType: type, displayName: provider.displayName, providerName: provider.providerName,
      modelName: provider.modelName, source: "admin" as const, enabled: provider.enabled,
      connected: provider.lastTestOk === true, lastTestAt: provider.lastTestAt, lastError: provider.lastError,
      capabilities: provider.capabilities,
    };
    const env = environmentProvider(type);
    if (env) return {
      providerType: type, displayName: env.displayName, providerName: env.providerName, modelName: env.modelName,
      source: "environment" as const, enabled: true, connected: false, lastTestAt: null, lastError: null,
      capabilities: env.capabilities,
    };
    return {
      providerType: type, displayName: "", providerName: "", modelName: "",
      source: "none" as const, enabled: false, connected: false, lastTestAt: null, lastError: null, capabilities: [],
    };
  });
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>).sort().map(key =>
      `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function additionalFromInput(type: ProviderType, input: AdditionalConfig | undefined, existing: AdditionalConfig | undefined): AdditionalConfig {
  const merged = { ...(existing ?? {}), ...(input ?? {}) };
  const result: AdditionalConfig = {};
  const authMethod = aiAuthMethods.includes((merged.authMethod ?? "bearer") as never) ? merged.authMethod ?? "bearer" : "bearer";
  const headers = validateHeaders(merged.headers ?? {});
  if (authMethod === "api_key_header") {
    result.authHeaderName = validateAuthHeaderName(merged.authHeaderName);
    if (Object.prototype.hasOwnProperty.call(headers, result.authHeaderName)) {
      throw new HttpError(422, "The API key header cannot also be supplied as an Additional Header.");
    }
  }
  result.authMethod = authMethod;
  if (Object.keys(headers).length) result.headers = headers;
  if (type === "embedding") {
    const dimensions = merged.embeddingDimensions ?? 1536;
    if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > 8192) {
      throw new HttpError(422, "Embedding dimensions must be an integer between 1 and 8192.");
    }
    result.embeddingDimensions = dimensions;
  }
  if (type === "image_generation") {
    result.imageResponseFormat = merged.imageResponseFormat === "b64_json" ? "b64_json" : "url";
    result.defaultImageSize = (merged.defaultImageSize ?? "1024x1024").trim() || "1024x1024";
    if (!/^(?:auto|\d{2,5}x\d{2,5})$/.test(result.defaultImageSize)) {
      throw new HttpError(422, "Default image size must look like 1024x1024 or be auto.");
    }
    const ratios = merged.supportedAspectRatios ?? [];
    if (!Array.isArray(ratios) || ratios.length > 30 || ratios.some(ratio => typeof ratio !== "string" || !/^(?:auto|\d{1,3}:\d{1,3})$/.test(ratio))) {
      throw new HttpError(422, "Aspect ratios must look like 16:9, 1:1 or auto.");
    }
    result.supportedAspectRatios = [...new Set(ratios)];
  }
  return result;
}

function endpointsFromInput(type: ProviderType, input: EndpointConfig | undefined, existing: EndpointConfig | undefined): EndpointConfig {
  const merged = { ...defaultEndpoints(type), ...(existing ?? {}), ...(input ?? {}) };
  const requiredLabel = type === "main_ai" ? "Chat Endpoint" : type === "embedding" ? "Embedding Endpoint" : "Generation Endpoint";
  if (type === "main_ai") return {
    chat: validateEndpointPath(merged.chat, requiredLabel, true),
    vision: validateEndpointPath(merged.vision, "Vision Endpoint"),
  };
  if (type === "embedding") return {
    embedding: validateEndpointPath(merged.embedding, requiredLabel, true),
  };
  return {
    imageGeneration: validateEndpointPath(merged.imageGeneration, requiredLabel, true),
    imageEdit: validateEndpointPath(merged.imageEdit, "Edit Endpoint"),
  };
}

function validateModelCapabilities(type: ProviderType, providerCapabilities: ModelCapability[], capabilities: ModelCapability[]) {
  const allowed = new Set(capabilitiesForType[type]);
  if (!capabilities.length) throw new HttpError(422, "Select at least one model capability.");
  if (capabilities.some(capability => !allowed.has(capability))) {
    throw new HttpError(422, "This model capability does not apply to this provider type.");
  }
  const missing = capabilities.filter(capability => !providerCapabilities.includes(capability));
  if (missing.length) {
    throw new HttpError(422, `The provider does not have endpoints configured for: ${missing.join(", ")}.`);
  }
}

function providerChanges(existing: StoredProvider | null, next: {
  baseUrl: string; apiFormat: string; modelName: string; timeoutMs: number; endpointConfig: EndpointConfig;
  additionalConfig: AdditionalConfig; encryptedApiKey: string | null;
}) {
  if (!existing) return true;
  return existing.baseUrl !== next.baseUrl || existing.apiFormat !== next.apiFormat ||
    existing.modelName !== next.modelName || existing.timeoutMs !== next.timeoutMs ||
    canonical(existing.endpointConfig) !== canonical(next.endpointConfig) ||
    canonical(existing.additionalConfig) !== canonical(next.additionalConfig) ||
    existing.encryptedApiKey !== next.encryptedApiKey;
}

function modelCapabilitiesForDefault(type: ProviderType, capabilities: ModelCapability[]): ModelCapability[] {
  return [...new Set(capabilities.filter(capability => capabilitiesForType[type].includes(capability)))];
}

async function loadAdminModelsPostgres(tx: Transaction, providerId: string) {
  const rows = await tx.execute(sql`select * from ai_model_configs where provider_id = ${providerId} order by model_name for update`);
  return rows.map(row => modelFromRow(row as Record<string, unknown>));
}

async function ensureDefaultModelPostgres(tx: Transaction, type: ProviderType, providerId: string, modelName: string,
  capabilities: ModelCapability[], now: string) {
  const models = await loadAdminModelsPostgres(tx, providerId);
  const match = models.find(model => model.modelName === modelName);
  await tx.execute(sql`update ai_model_configs set is_default = false, updated_at = ${now}::timestamptz
    where provider_id = ${providerId} and is_default = true`);
  if (match) {
    await tx.execute(sql`update ai_model_configs set is_default = true, enabled = true, updated_at = ${now}::timestamptz
      where id = ${match.id}`);
  } else {
    await tx.execute(sql`insert into ai_model_configs(id, provider_id, model_name, display_name, capabilities, is_default, enabled, created_at, updated_at)
      values (${randomUUID()}, ${providerId}, ${modelName}, '', ${JSON.stringify(modelCapabilitiesForDefault(type, capabilities))}::jsonb,
        true, true, ${now}::timestamptz, ${now}::timestamptz)`);
  }
}

function credentialKey(input: { apiKey?: string; clearApiKey?: boolean }, existing: StoredProvider | null) {
  if (input.apiKey !== undefined && input.clearApiKey) {
    throw new HttpError(422, "Submit a new API key or remove the stored key, not both.");
  }
  if (input.apiKey !== undefined) {
    if (!input.apiKey) throw new HttpError(422, "Enter a non-empty API key or leave the field blank to keep it.");
    return { encrypted: encryptSecret(input.apiKey, ""), key: input.apiKey, changed: true };
  }
  if (input.clearApiKey) return { encrypted: null, key: null, changed: (existing?.encryptedApiKey ?? null) !== null };
  return { encrypted: existing?.encryptedApiKey ?? null, key: null, changed: false };
}

export async function saveAdminProvider(admin: User, type: ProviderType, rawInput: unknown): Promise<AiProviderDto> {
  const input = providerInputSchema.parse(rawInput) as ProviderInput;
  const now = isoNow();
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    let providerId = "";
    atomic(db => {
      const providerRow = db.prepare("SELECT * FROM ai_providers WHERE provider_type = ?").get(type) as Record<string, unknown> | undefined;
      const existing = providerRow ? providerFromRow(providerRow) : null;
      const prepared = prepareProvider(type, input, existing, now);
      providerId = existing?.id ?? randomUUID();
      const existingModels = existing
        ? db.prepare("SELECT * FROM ai_model_configs WHERE provider_id = ? ORDER BY model_name").all(existing.id)
          .map(row => modelFromRow(row as Record<string, unknown>, type)) : [];
      validateExistingModels(prepared.capabilities, existingModels);
      const defaultModel = prepared.modelName;
      const oldDefault = existingModels.find(model => model.isDefault);
      if (existing) {
        db.prepare(`UPDATE ai_providers SET provider_name=?, display_name=?, base_url=?, api_format=?, model_name=?,
          encrypted_api_key=?, api_key_last4=?, endpoint_config=?, additional_config=?, capabilities=?, enabled=?, timeout_ms=?,
          last_test=?, last_test_at=?, last_test_ok=?, last_error=?, updated_at=? WHERE id=?`)
          .run(prepared.providerName, prepared.displayName, prepared.baseUrl, prepared.apiFormat, prepared.modelName,
            prepared.encryptedApiKey, prepared.apiKeyLast4, JSON.stringify(prepared.endpointConfig), JSON.stringify(prepared.additionalConfig),
            JSON.stringify(prepared.capabilities), prepared.enabled ? 1 : 0, prepared.timeoutMs,
            prepared.lastTest ? JSON.stringify(prepared.lastTest) : null, prepared.lastTestAt, prepared.lastTestOk == null ? null : prepared.lastTestOk ? 1 : 0,
            prepared.lastError, now, existing.id);
      } else {
        db.prepare(`INSERT INTO ai_providers(id, provider_type, provider_name, display_name, base_url, api_format, model_name,
          encrypted_api_key, api_key_last4, endpoint_config, additional_config, capabilities, enabled, timeout_ms, last_test,
          last_test_at, last_test_ok, last_error, created_at, updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(providerId, type, prepared.providerName, prepared.displayName, prepared.baseUrl, prepared.apiFormat, prepared.modelName,
            prepared.encryptedApiKey, prepared.apiKeyLast4, JSON.stringify(prepared.endpointConfig), JSON.stringify(prepared.additionalConfig),
            JSON.stringify(prepared.capabilities), prepared.enabled ? 1 : 0, prepared.timeoutMs, null, null, null, null, now, now);
      }
      const match = existingModels.find(model => model.modelName === defaultModel);
      db.prepare("UPDATE ai_model_configs SET is_default = 0, updated_at = ? WHERE provider_id = ? AND is_default = 1").run(now, providerId);
      if (match) {
        db.prepare("UPDATE ai_model_configs SET is_default = 1, enabled = 1, updated_at = ? WHERE id = ?").run(now, match.id);
      } else {
        db.prepare(`INSERT INTO ai_model_configs(id, provider_id, model_name, display_name, capabilities, is_default, enabled, created_at, updated_at)
          VALUES (?,?,?,?,?,1,1,?,?)`).run(randomUUID(), providerId, defaultModel, "",
          JSON.stringify(modelCapabilitiesForDefault(type, prepared.capabilities)), now, now);
      }
      auditSqlite(db, {
        admin, action: "ai.provider.update", targetType: "ai_provider", targetId: providerId,
        metadata: { providerType: type, created: !existing, configChanged: prepared.configChanged, apiKeyChanged: prepared.apiKeyChanged,
          apiKeyCleared: prepared.apiKeyCleared, capabilities: prepared.capabilities },
      });
    });
    return dtoFromStored(await loadAdminState(admin), type);
  }
  return withAdmin(admin, async tx => {
    const providerRows = await tx.execute(sql`select * from ai_providers where provider_type = ${type} for update`);
    const existing = providerRows[0] ? providerFromRow(providerRows[0] as Record<string, unknown>) : null;
    const prepared = prepareProvider(type, input, existing, now);
    const providerId = existing?.id ?? randomUUID();
    const existingModels = existing ? await loadAdminModelsPostgres(tx, existing.id) : [];
    validateExistingModels(prepared.capabilities, existingModels);
    if (existing) {
      await tx.execute(sql`update ai_providers set provider_name = ${prepared.providerName}, display_name = ${prepared.displayName},
        base_url = ${prepared.baseUrl}, api_format = ${prepared.apiFormat}, model_name = ${prepared.modelName},
        encrypted_api_key = ${prepared.encryptedApiKey}, api_key_last4 = ${prepared.apiKeyLast4},
        endpoint_config = ${JSON.stringify(prepared.endpointConfig)}::jsonb, additional_config = ${JSON.stringify(prepared.additionalConfig)}::jsonb,
        capabilities = ${JSON.stringify(prepared.capabilities)}::jsonb, enabled = ${prepared.enabled}, timeout_ms = ${prepared.timeoutMs},
        last_test = ${prepared.lastTest ? JSON.stringify(prepared.lastTest) : null}::jsonb, last_test_at = ${prepared.lastTestAt}::timestamptz,
        last_test_ok = ${prepared.lastTestOk}, last_error = ${prepared.lastError}, updated_at = ${now}::timestamptz
        where id = ${existing.id}`);
    } else {
      await tx.execute(sql`insert into ai_providers(id, provider_type, provider_name, display_name, base_url, api_format, model_name,
        encrypted_api_key, api_key_last4, endpoint_config, additional_config, capabilities, enabled, timeout_ms, last_test,
        last_test_at, last_test_ok, last_error, created_at, updated_at)
        values (${providerId}, ${type}, ${prepared.providerName}, ${prepared.displayName}, ${prepared.baseUrl}, ${prepared.apiFormat},
          ${prepared.modelName}, ${prepared.encryptedApiKey}, ${prepared.apiKeyLast4}, ${JSON.stringify(prepared.endpointConfig)}::jsonb,
          ${JSON.stringify(prepared.additionalConfig)}::jsonb, ${JSON.stringify(prepared.capabilities)}::jsonb, ${prepared.enabled},
          ${prepared.timeoutMs}, ${null}::jsonb, ${null}::timestamptz, ${null}, ${null}, ${now}::timestamptz, ${now}::timestamptz)`);
    }
    await ensureDefaultModelPostgres(tx, type, providerId, prepared.modelName, prepared.capabilities, now);
    await audit(tx, {
      admin, action: "ai.provider.update", targetType: "ai_provider", targetId: providerId,
      metadata: { providerType: type, created: !existing, configChanged: prepared.configChanged, apiKeyChanged: prepared.apiKeyChanged,
        apiKeyCleared: prepared.apiKeyCleared, capabilities: prepared.capabilities },
    });
    return dtoFromStored(await adminStateInTransaction(tx), type);
  }, true);
}

async function adminStateInTransaction(tx: Transaction): Promise<RuntimeState> {
  const providerRows = await tx.execute(sql`select * from ai_providers order by provider_type`);
  const modelRows = await tx.execute(sql`select * from ai_model_configs order by created_at, model_name`);
  const routeRows = await tx.execute(sql`select * from ai_task_routes order by task`);
  const settingsRows = await tx.execute(sql`select key, value from system_settings`);
  const providers = providerRows.map(row => providerFromRow(row as Record<string, unknown>));
  const models = modelRows.map(row => modelFromRow(row as Record<string, unknown>,
    providers.find(provider => provider.id === asString(row.provider_id))?.providerType));
  const routes = routeRows.map(row => routeFromRow(row as Record<string, unknown>));
  const settings: RuntimeSettings = {};
  for (const row of settingsRows) settings[String(row.key) as keyof SystemSettings] = row.value as never;
  return { providers, models, routes, settings };
}

function validateExistingModels(newCapabilities: ModelCapability[], models: StoredModel[]) {
  for (const model of models) {
    const missing = model.capabilities.filter(capability => !newCapabilities.includes(capability));
    if (missing.length) {
      throw new HttpError(422, `Model "${model.modelName}" uses ${missing.join(", ")}, which would no longer be supported by the provider. Update the model capabilities first.`);
    }
  }
}

function prepareProvider(type: ProviderType, input: ProviderInput, existing: StoredProvider | null, now: string) {
  if (input.apiKey === "") throw new HttpError(422, "Enter a non-empty API key or leave the field blank to keep it.");
  const providerName = input.providerName ?? existing?.providerName;
  const displayName = input.displayName ?? existing?.displayName;
  const baseUrl = input.baseUrl ?? existing?.baseUrl;
  const apiFormat = input.apiFormat ?? existing?.apiFormat;
  const modelName = input.modelName ?? existing?.modelName;
  if (!providerName || !displayName || !baseUrl || !apiFormat || !modelName) {
    throw new HttpError(422, "Provider name, display name, Base URL, API format and model name are required.");
  }
  validateProviderUrl(baseUrl);
  const endpoints = endpointsFromInput(type, input.endpointConfig, existing?.endpointConfig);
  if (type === "main_ai" && !endpoints.chat) throw new HttpError(422, "Chat Endpoint is required.");
  if (type === "embedding" && !endpoints.embedding) throw new HttpError(422, "Embedding Endpoint is required.");
  if (type === "image_generation" && !endpoints.imageGeneration) throw new HttpError(422, "Generation Endpoint is required.");
  const additional = additionalFromInput(type, input.additionalConfig, existing?.additionalConfig);
  if (apiFormat === "custom_adapter") {
    const name = (additional.adapter ?? "").trim();
    if (!name) throw new HttpError(422, "Enter the custom adapter name for this API format.");
    if (!adapterAvailable(name)) throw new HttpError(422, `Custom adapter "${name}" is not installed on this server.`);
    additional.adapter = name;
  } else {
    delete additional.adapter;
  }
  const capabilities = capabilitiesOfEndpoints(type, endpoints);
  const timeoutMs = input.timeoutMs ?? existing?.timeoutMs ?? 60000;
  if (timeoutMs < 1000 || timeoutMs > 300000) throw new HttpError(422, "Timeout must be between 1 and 300 seconds.");
  const enabled = input.enabled ?? existing?.enabled ?? false;
  const credential = credentialKey(input, existing);
  if (enabled && (additional.authMethod ?? "bearer") !== "none" && !credential.encrypted) {
    throw new HttpError(422, "Enter an API key before enabling this provider.");
  }
  const encryptedApiKey = credential.encrypted;
  const keyLast4 = input.apiKey !== undefined ? apiKeyLast4(input.apiKey) : input.clearApiKey ? null : existing?.apiKeyLast4 ?? null;
  const changed = providerChanges(existing, { baseUrl, apiFormat, modelName, timeoutMs, endpointConfig: endpoints, additionalConfig: additional, encryptedApiKey });
  return {
    providerName, displayName, baseUrl, apiFormat, modelName, endpointConfig: endpoints, additionalConfig: additional,
    capabilities, timeoutMs, enabled, encryptedApiKey, apiKeyLast4: keyLast4,
    configChanged: changed, apiKeyChanged: credential.changed, apiKeyCleared: !!input.clearApiKey,
    lastTest: changed ? null : existing?.lastTest ?? null,
    lastTestAt: changed ? null : existing?.lastTestAt ?? null,
    lastTestOk: changed ? null : existing?.lastTestOk ?? null,
    lastError: changed ? null : existing?.lastError ?? null,
  };
}

export async function createAdminModel(admin: User, type: ProviderType, rawInput: unknown): Promise<AiModelDto> {
  const input = modelInputSchema.parse(rawInput) as ModelInput;
  const now = isoNow();
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    let id = "";
    atomic(db => {
      const providerRow = db.prepare("SELECT * FROM ai_providers WHERE provider_type = ?").get(type) as Record<string, unknown> | undefined;
      if (!providerRow) throw new HttpError(409, "Save the provider configuration before adding models.");
      const provider = providerFromRow(providerRow);
      validateModelCapabilities(type, provider.capabilities, input.capabilities);
      if (db.prepare("SELECT 1 FROM ai_model_configs WHERE provider_id = ? AND model_name = ?").get(provider.id, input.modelName)) {
        throw new HttpError(409, "That model is already configured for this provider.");
      }
      id = randomUUID();
      db.prepare(`INSERT INTO ai_model_configs(id, provider_id, model_name, display_name, capabilities, is_default, enabled, created_at, updated_at)
        VALUES (?,?,?,?,?,0,?,?,?)`).run(id, provider.id, input.modelName, input.displayName ?? "", JSON.stringify(input.capabilities),
        input.enabled === false ? 0 : 1, now, now);
      auditSqlite(db, { admin, action: "ai.model.create", targetType: "ai_model", targetId: id,
        metadata: { providerType: type, modelName: input.modelName, capabilities: input.capabilities } });
    });
    return dtoModel((await loadAdminState(admin)).models.find(model => model.id === id)!);
  }
  return withAdmin(admin, async tx => {
    const providerRows = await tx.execute(sql`select * from ai_providers where provider_type = ${type} for update`);
    if (!providerRows[0]) throw new HttpError(409, "Save the provider configuration before adding models.");
    const provider = providerFromRow(providerRows[0] as Record<string, unknown>);
    validateModelCapabilities(type, provider.capabilities, input.capabilities);
    const duplicate = await tx.execute(sql`select 1 from ai_model_configs where provider_id = ${provider.id} and model_name = ${input.modelName}`);
    if (duplicate.length) throw new HttpError(409, "That model is already configured for this provider.");
    const id = randomUUID();
    await tx.execute(sql`insert into ai_model_configs(id, provider_id, model_name, display_name, capabilities, is_default, enabled, created_at, updated_at)
      values (${id}, ${provider.id}, ${input.modelName}, ${input.displayName ?? ""}, ${JSON.stringify(input.capabilities)}::jsonb,
        false, ${input.enabled !== false}, ${now}::timestamptz, ${now}::timestamptz)`);
    await audit(tx, { admin, action: "ai.model.create", targetType: "ai_model", targetId: id,
      metadata: { providerType: type, modelName: input.modelName, capabilities: input.capabilities } });
    const row = (await tx.execute(sql`select * from ai_model_configs where id = ${id}`))[0];
    return dtoModel(modelFromRow(row as Record<string, unknown>, type));
  }, true);
}

export async function updateAdminModel(admin: User, type: ProviderType, modelId: string, rawInput: unknown): Promise<AiModelDto> {
  const input = modelUpdateSchema.parse(rawInput) as ModelUpdate;
  const now = isoNow();
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    atomic(db => {
      const providerRow = db.prepare("SELECT * FROM ai_providers WHERE provider_type = ?").get(type) as Record<string, unknown> | undefined;
      if (!providerRow) throw new HttpError(404, "Provider configuration not found.");
      const provider = providerFromRow(providerRow);
      const modelRow = db.prepare("SELECT * FROM ai_model_configs WHERE id = ? AND provider_id = ?").get(modelId, provider.id) as Record<string, unknown> | undefined;
      if (!modelRow) throw new HttpError(404, "Model not found.");
      const model = modelFromRow(modelRow, type);
      const capabilities = input.capabilities ?? model.capabilities;
      validateModelCapabilities(type, provider.capabilities, capabilities);
      const enabled = input.enabled ?? model.enabled;
      if (model.isDefault && !enabled) throw new HttpError(422, "Choose another default model before disabling this model.");
      validateRoutesForModel(db.prepare("SELECT task FROM ai_task_routes WHERE model_config_id = ?").all(modelId) as { task: string }[],
        capabilities, enabled);
      db.prepare("UPDATE ai_model_configs SET display_name = ?, capabilities = ?, enabled = ?, updated_at = ? WHERE id = ?")
        .run(input.displayName ?? model.displayName, JSON.stringify(capabilities), enabled ? 1 : 0, now, modelId);
      auditSqlite(db, { admin, action: "ai.model.update", targetType: "ai_model", targetId: modelId,
        metadata: { providerType: type, capabilities, enabled } });
    });
    return dtoModel((await loadAdminState(admin)).models.find(model => model.id === modelId)!);
  }
  return withAdmin(admin, async tx => {
    const providerRows = await tx.execute(sql`select * from ai_providers where provider_type = ${type}`);
    if (!providerRows[0]) throw new HttpError(404, "Provider configuration not found.");
    const provider = providerFromRow(providerRows[0] as Record<string, unknown>);
    const modelRows = await tx.execute(sql`select * from ai_model_configs where id = ${modelId} and provider_id = ${provider.id} for update`);
    if (!modelRows[0]) throw new HttpError(404, "Model not found.");
    const model = modelFromRow(modelRows[0] as Record<string, unknown>, type);
    const capabilities = input.capabilities ?? model.capabilities;
    validateModelCapabilities(type, provider.capabilities, capabilities);
    const enabled = input.enabled ?? model.enabled;
    if (model.isDefault && !enabled) throw new HttpError(422, "Choose another default model before disabling this model.");
    const routes = await tx.execute(sql`select task from ai_task_routes where model_config_id = ${modelId}`) as unknown as { task: string }[];
    validateRoutesForModel(routes, capabilities, enabled);
    await tx.execute(sql`update ai_model_configs set display_name = ${input.displayName ?? model.displayName},
      capabilities = ${JSON.stringify(capabilities)}::jsonb, enabled = ${enabled}, updated_at = ${now}::timestamptz where id = ${modelId}`);
    await audit(tx, { admin, action: "ai.model.update", targetType: "ai_model", targetId: modelId,
      metadata: { providerType: type, capabilities, enabled } });
    const row = (await tx.execute(sql`select * from ai_model_configs where id = ${modelId}`))[0];
    return dtoModel(modelFromRow(row as Record<string, unknown>, type));
  }, true);
}

function validateRoutesForModel(routes: { task: string }[], capabilities: ModelCapability[], enabled: boolean) {
  if (enabled) {
    for (const route of routes) {
      const definition = aiTaskDefinitions.find(item => item.key === route.task);
      if (definition && !capabilities.includes(definition.requiredCapability)) {
        throw new HttpError(422, `This model is used by "${definition.en}"; restore ${definition.requiredCapability} or change that route first.`);
      }
    }
  } else if (routes.length) {
    throw new HttpError(422, "Change the task routes that use this model before disabling it.");
  }
}

export async function deleteAdminModel(admin: User, type: ProviderType, modelId: string) {
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    atomic(db => {
      const providerRow = db.prepare("SELECT * FROM ai_providers WHERE provider_type = ?").get(type) as Record<string, unknown> | undefined;
      if (!providerRow) throw new HttpError(404, "Provider configuration not found.");
      const provider = providerFromRow(providerRow);
      const modelRow = db.prepare("SELECT * FROM ai_model_configs WHERE id = ? AND provider_id = ?").get(modelId, provider.id) as Record<string, unknown> | undefined;
      if (!modelRow) throw new HttpError(404, "Model not found.");
      const model = modelFromRow(modelRow, type);
      if (model.isDefault) throw new HttpError(422, "Change the provider default model before deleting this model.");
      const routes = db.prepare("SELECT task FROM ai_task_routes WHERE model_config_id = ?").all(modelId) as { task: string }[];
      if (routes.length) throw new HttpError(422, "Change or reset the task routes that use this model before deleting it.");
      db.prepare("DELETE FROM ai_model_configs WHERE id = ?").run(modelId);
      auditSqlite(db, { admin, action: "ai.model.delete", targetType: "ai_model", targetId: modelId,
        metadata: { providerType: type, modelName: model.modelName } });
    });
    return;
  }
  await withAdmin(admin, async tx => {
    const providerRows = await tx.execute(sql`select * from ai_providers where provider_type = ${type}`);
    if (!providerRows[0]) throw new HttpError(404, "Provider configuration not found.");
    const provider = providerFromRow(providerRows[0] as Record<string, unknown>);
    const modelRows = await tx.execute(sql`select * from ai_model_configs where id = ${modelId} and provider_id = ${provider.id} for update`);
    if (!modelRows[0]) throw new HttpError(404, "Model not found.");
    const model = modelFromRow(modelRows[0] as Record<string, unknown>, type);
    if (model.isDefault) throw new HttpError(422, "Change the provider default model before deleting this model.");
    const routes = await tx.execute(sql`select task from ai_task_routes where model_config_id = ${modelId}`);
    if (routes.length) throw new HttpError(422, "Change or reset the task routes that use this model before deleting it.");
    await tx.execute(sql`delete from ai_model_configs where id = ${modelId}`);
    await audit(tx, { admin, action: "ai.model.delete", targetType: "ai_model", targetId: modelId,
      metadata: { providerType: type, modelName: model.modelName } });
  }, true);
}

export async function getAdminRouting(admin: User) {
  const state = await loadAdminState(admin);
  const tasks = aiTaskDefinitions.map(task => {
    const provider = state.providers.find(item => item.providerType === task.providerType);
    const providerModels = state.models.filter(model => provider && model.providerId === provider.id);
    const route = state.routes.find(item => item.task === task.key);
    const defaultModel = providerModels.find(model => model.isDefault) ?? null;
    const routeModel = route ? providerModels.find(model => model.id === route.modelConfigId) ?? null : null;
    const env = !provider ? environmentProvider(task.providerType) : null;
    return {
      ...task,
      provider: provider ? { id: provider.id, displayName: provider.displayName, name: provider.providerName, enabled: provider.enabled } : null,
      environment: env ? { displayName: env.displayName, modelName: env.modelName } : null,
      options: providerModels.map(model => ({
        id: model.id, modelName: model.modelName, displayName: model.displayName, capabilities: model.capabilities,
        enabled: model.enabled && (provider?.enabled ?? false), isDefault: model.isDefault,
      })),
      selectedModelId: routeModel?.id ?? null,
      defaultModelId: defaultModel?.id ?? null,
      defaultModelName: defaultModel?.modelName ?? env?.modelName ?? null,
      routeProviderId: routeModel ? route?.providerId ?? null : null,
    };
  });
  return { tasks };
}

export async function setAdminRoute(admin: User, task: AiTaskKey, modelConfigId: string) {
  const definition = aiTaskDefinitions.find(item => item.key === task);
  if (!definition) throw new HttpError(422, "Unknown AI task.");
  const now = isoNow();
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    atomic(db => {
      const providerRow = db.prepare("SELECT * FROM ai_providers WHERE id = (SELECT provider_id FROM ai_model_configs WHERE id = ?)")
        .get(modelConfigId) as Record<string, unknown> | undefined;
      const modelRow = db.prepare("SELECT * FROM ai_model_configs WHERE id = ?").get(modelConfigId) as Record<string, unknown> | undefined;
      if (!providerRow || !modelRow) throw new HttpError(404, "Selected model not found.");
      const provider = providerFromRow(providerRow);
      const model = modelFromRow(modelRow, provider.providerType);
      validateRoute(definition, provider, model);
      db.prepare(`INSERT INTO ai_task_routes(task, provider_id, model_config_id, created_at, updated_at) VALUES (?,?,?,?,?)
        ON CONFLICT(task) DO UPDATE SET provider_id = excluded.provider_id, model_config_id = excluded.model_config_id, updated_at = excluded.updated_at`)
        .run(task, provider.id, model.id, now, now);
      auditSqlite(db, { admin, action: "ai.route.update", targetType: "ai_task", targetId: task,
        metadata: { providerType: definition.providerType, modelConfigId: model.id, modelName: model.modelName } });
    });
    return;
  }
  await withAdmin(admin, async tx => {
    const providerRows = await tx.execute(sql`select p.* from ai_providers p join ai_model_configs m on m.provider_id = p.id where m.id = ${modelConfigId}`);
    const modelRows = await tx.execute(sql`select * from ai_model_configs where id = ${modelConfigId}`);
    if (!providerRows[0] || !modelRows[0]) throw new HttpError(404, "Selected model not found.");
    const provider = providerFromRow(providerRows[0] as Record<string, unknown>);
    const model = modelFromRow(modelRows[0] as Record<string, unknown>, provider.providerType);
    validateRoute(definition, provider, model);
    await tx.execute(sql`insert into ai_task_routes(task, provider_id, model_config_id, created_at, updated_at)
      values (${task}, ${provider.id}, ${model.id}, ${now}::timestamptz, ${now}::timestamptz)
      on conflict (task) do update set provider_id = excluded.provider_id, model_config_id = excluded.model_config_id, updated_at = excluded.updated_at`);
    await audit(tx, { admin, action: "ai.route.update", targetType: "ai_task", targetId: task,
      metadata: { providerType: definition.providerType, modelConfigId: model.id, modelName: model.modelName } });
  }, true);
}

function validateRoute(definition: AiTaskDefinition, provider: StoredProvider, model: StoredModel) {
  if (provider.providerType !== definition.providerType) throw new HttpError(422, "This provider type cannot serve the selected task.");
  if (!provider.enabled) throw new HttpError(422, "Enable the provider before routing tasks to it.");
  if (!model.enabled) throw new HttpError(422, "Enable the model before routing tasks to it.");
  if (!model.capabilities.includes(definition.requiredCapability)) {
    throw new HttpError(422, `Model "${model.modelName}" does not support the required capability: ${definition.requiredCapability}.`);
  }
  if (!provider.capabilities.includes(definition.requiredCapability)) {
    throw new HttpError(422, `The provider does not support the required capability: ${definition.requiredCapability}.`);
  }
}

export async function resetAdminRoute(admin: User, task: AiTaskKey) {
  if (!aiTaskDefinitions.some(item => item.key === task)) throw new HttpError(422, "Unknown AI task.");
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    atomic(db => {
      db.prepare("DELETE FROM ai_task_routes WHERE task = ?").run(task);
      auditSqlite(db, { admin, action: "ai.route.reset", targetType: "ai_task", targetId: task, metadata: {} });
    });
    return;
  }
  await withAdmin(admin, async tx => {
    await tx.execute(sql`delete from ai_task_routes where task = ${task}`);
    await audit(tx, { admin, action: "ai.route.reset", targetType: "ai_task", targetId: task, metadata: {} });
  }, true);
}

export async function getAdminSettings(admin: User): Promise<SystemSettings & { updatedAt?: string }> {
  const state = await loadAdminState(admin);
  return normalizeSettings(state.settings);
}

export async function saveAdminSettings(admin: User, rawInput: unknown): Promise<SystemSettings> {
  const input = settingsSchema.parse(rawInput) as SettingsInput;
  const before = await getAdminSettings(admin);
  const next: SystemSettings = {
    ai_features_enabled: input.ai_features_enabled ?? before.ai_features_enabled,
    ai_provider_tests_enabled: input.ai_provider_tests_enabled ?? before.ai_provider_tests_enabled,
    ai_test_rate_limit_per_minute: input.ai_test_rate_limit_per_minute ?? before.ai_test_rate_limit_per_minute,
  };
  const now = isoNow();
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    atomic(db => {
      for (const [key, value] of Object.entries(next)) {
        db.prepare(`INSERT INTO system_settings(key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
          .run(key, JSON.stringify(value), admin.id, now);
      }
      auditSqlite(db, { admin, action: "settings.update", targetType: "system_settings", targetId: null,
        metadata: { before, after: next } });
    });
    return next;
  }
  await withAdmin(admin, async tx => {
    for (const [key, value] of Object.entries(next)) {
      await tx.execute(sql`insert into system_settings(key, value, updated_by, updated_at)
        values (${key}, ${JSON.stringify(value)}::jsonb, ${admin.id}, ${now}::timestamptz)
        on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`);
    }
    await audit(tx, { admin, action: "settings.update", targetType: "system_settings", targetId: null,
      metadata: { before, after: next } });
  }, true);
  return next;
}

/** Test/maintenance control: removes a database provider and its models/routes. */
export async function deleteAdminProvider(admin: User, type: ProviderType): Promise<void> {
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    atomic(db => {
      const row = db.prepare("SELECT id FROM ai_providers WHERE provider_type = ?").get(type) as { id: string } | undefined;
      if (!row) return;
      auditSqlite(db, { admin, action: "ai.provider.delete", targetType: "ai_provider", targetId: row.id, metadata: { providerType: type } });
      db.prepare("DELETE FROM ai_providers WHERE provider_type = ?").run(type);
    });
    return;
  }
  await withAdmin(admin, async tx => {
    const rows = await tx.execute(sql`select id from ai_providers where provider_type = ${type}`);
    if (!rows[0]) return;
    const id = String(rows[0].id);
    await audit(tx, { admin, action: "ai.provider.delete", targetType: "ai_provider", targetId: id, metadata: { providerType: type } });
    await tx.execute(sql`delete from ai_providers where id = ${id}`);
  }, true);
}

/** Persists a provider test result; only real, supported provider calls reach here. */
export async function recordProviderTestResult(admin: User, type: ProviderType, result: AiProviderTestResult) {
  const now = isoNow();
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    atomic(db => {
      const row = db.prepare("SELECT id FROM ai_providers WHERE provider_type = ?").get(type) as { id: string } | undefined;
      if (!row) throw new HttpError(404, "Save the provider configuration before testing.");
      db.prepare("UPDATE ai_providers SET last_test = ?, last_test_at = ?, last_test_ok = ?, last_error = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(result), result.testedAt, result.ok ? 1 : 0, result.ok ? null : result.error, now, row.id);
      auditSqlite(db, { admin, action: "ai.provider.test", targetType: "ai_provider", targetId: row.id,
        metadata: { providerType: type, test: result.test, ok: result.ok, httpStatus: result.httpStatus, latencyMs: result.latencyMs } });
    });
    return;
  }
  await withAdmin(admin, async tx => {
    const rows = await tx.execute(sql`select id from ai_providers where provider_type = ${type} for update`);
    if (!rows[0]) throw new HttpError(404, "Save the provider configuration before testing.");
    await tx.execute(sql`update ai_providers set last_test = ${JSON.stringify(result)}::jsonb, last_test_at = ${result.testedAt}::timestamptz,
      last_test_ok = ${result.ok}, last_error = ${result.ok ? null : result.error}, updated_at = ${now}::timestamptz where id = ${String(rows[0].id)}`);
    await audit(tx, { admin, action: "ai.provider.test", targetType: "ai_provider", targetId: String(rows[0].id),
      metadata: { providerType: type, test: result.test, ok: result.ok, httpStatus: result.httpStatus, latencyMs: result.latencyMs } });
  }, true);
}

export function adminSettingsView(settings: SystemSettings) {
  return Object.fromEntries(Object.keys(systemSettingLabels).map(key => [key, settings[key as keyof SystemSettings]]));
}

// Export a few helpers used by the runtime manager.
export function storedConfigForRuntime(provider: StoredProvider, model: StoredModel | null, decryptedKey: string | null) {
  return {
    source: "admin" as const, id: provider.id, providerType: provider.providerType, providerName: provider.providerName,
    displayName: provider.displayName, baseUrl: provider.baseUrl, apiFormat: provider.apiFormat,
    modelName: model?.modelName ?? provider.modelName, modelId: model?.id ?? null, apiKey: decryptedKey,
    authMethod: provider.additionalConfig.authMethod ?? "bearer", authHeaderName: provider.additionalConfig.authHeaderName ?? "x-api-key",
    headers: provider.additionalConfig.headers ?? {}, endpoints: provider.endpointConfig,
    capabilities: model?.capabilities ?? provider.capabilities, timeoutMs: provider.timeoutMs,
    embeddingDimensions: provider.additionalConfig.embeddingDimensions,
    imageResponseFormat: provider.additionalConfig.imageResponseFormat,
    defaultImageSize: provider.additionalConfig.defaultImageSize,
    supportedAspectRatios: provider.additionalConfig.supportedAspectRatios,
    adapterName: provider.additionalConfig.adapter, trustedEnvironment: false,
    enabled: provider.enabled,
  } satisfies import("./ai-runtime").RuntimeProvider & { enabled: boolean };
}

export function decryptProviderKey(provider: StoredProvider): string | null {
  if (!provider.encryptedApiKey) return null;
  return decryptSecret(provider.encryptedApiKey, "");
}

export { decryptSecret, encryptSecret };

export type { AiProviderTestKind, AdminRole };
