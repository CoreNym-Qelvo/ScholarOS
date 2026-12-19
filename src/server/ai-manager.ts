import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  aiTaskDefinition, aiTaskDefinitions, type AiProviderTestKind, type AiProviderTestResult, type AiTaskKey,
  type ModelCapability, type ProviderType, type SystemSettings,
} from "@/lib/ai-admin";
import { adapterFor, ProviderError } from "./ai-adapters";
import {
  decryptProviderKey, environmentProvider, loadAdminState, loadRuntimeState, normalizeSettings,
  recordProviderTestResult, storedConfigForRuntime,
} from "./ai-config-store";
import type {
  AdapterFactory, AiChatTurn, ChatResult, EmbeddingResult, ImageResult, RuntimeProvider, StoredModel, StoredProvider,
  RuntimeState,
} from "./ai-runtime";
import { assertSqliteAdmin, withAdmin } from "./admin-db";
import type { User } from "./config";
import { sqliteMode } from "./config";
import { sqlite, withOwner } from "./db";
import { HttpError } from "./http";

// ---------------------------------------------------------------------------
// Usage logging
// ---------------------------------------------------------------------------
type UsageLog = {
  user: User;
  providerId: string | null;
  providerType: ProviderType;
  modelName: string;
  task: AiTaskKey | "provider_test";
  status: "success" | "failed";
  httpStatus?: number | null;
  latencyMs: number;
  totalTokens?: number | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  errorCode?: string | null;
  errorMessage?: string | null;
};

function cleanErrorMessage(value: string | null | undefined) {
  if (!value) return null;
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 500) || null;
}

async function logUsage(entry: UsageLog) {
  const id = randomUUID();
  const tokens = (value: number | null | undefined) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
  const latency = Math.max(0, Math.min(3_600_000, Math.round(entry.latencyMs)));
  const values = [
    id, entry.user.id, entry.providerId, entry.providerType, entry.modelName.slice(0, 200), entry.task,
    entry.status, entry.httpStatus ?? null, latency, tokens(entry.totalTokens), tokens(entry.promptTokens),
    tokens(entry.completionTokens), entry.errorCode ? entry.errorCode.slice(0, 120) : null,
    cleanErrorMessage(entry.errorMessage), new Date().toISOString(),
  ];
  try {
    if (sqliteMode) {
      sqlite().prepare(`INSERT INTO ai_usage_logs
        (id, user_id, provider_id, provider_type, model_name, task, status, http_status, latency_ms,
         total_tokens, prompt_tokens, completion_tokens, error_code, error_message, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...values);
    } else {
      await withOwner(entry.user, async tx => {
        await tx.execute(sql`insert into ai_usage_logs
          (id, user_id, provider_id, provider_type, model_name, task, status, http_status, latency_ms,
           total_tokens, prompt_tokens, completion_tokens, error_code, error_message, created_at)
          values (${id}, ${entry.user.id}, ${entry.providerId}, ${entry.providerType}, ${entry.modelName.slice(0, 200)},
            ${entry.task}, ${entry.status}, ${entry.httpStatus ?? null}, ${latency}, ${tokens(entry.totalTokens)},
            ${tokens(entry.promptTokens)}, ${tokens(entry.completionTokens)}, ${entry.errorCode ? entry.errorCode.slice(0, 120) : null},
            ${cleanErrorMessage(entry.errorMessage)}, ${new Date().toISOString()}::timestamptz)`);
      }, true);
    }
  } catch (error) {
    // A metrics outage must never break an AI feature or log prompts/keys.
    console.error("AI usage log failed", error instanceof Error ? error.name : "Unknown failure");
  }
}

// ---------------------------------------------------------------------------
// Task resolution (provider + model + route) using the live admin configuration
// ---------------------------------------------------------------------------
type ResolvedTask = {
  provider: RuntimeProvider;
  model: StoredModel | null;
  definition: NonNullable<ReturnType<typeof aiTaskDefinition>>;
  settings: SystemSettings;
  required: ModelCapability[];
};

function capabilityList(required: ModelCapability[], imageRequired: boolean): ModelCapability[] {
  return [...new Set([...required, ...(imageRequired ? ["vision" as const] : [])])];
}

function envRuntime(type: ProviderType): RuntimeProvider | null {
  const env = environmentProvider(type);
  if (!env) return null;
  return {
    source: "environment", id: null, providerType: type, providerName: env.providerName, displayName: env.displayName,
    baseUrl: env.baseUrl, apiFormat: env.apiFormat, modelName: env.modelName, modelId: null, apiKey: env.apiKey,
    authMethod: "bearer", authHeaderName: "x-api-key", headers: {}, endpoints: env.endpoints,
    capabilities: env.capabilities, timeoutMs: 120000, embeddingDimensions: env.embeddingDimensions,
    trustedEnvironment: true,
  };
}

function selectTask(
  state: RuntimeState, task: AiTaskKey, options: { imageRequired?: boolean; ignoreGlobalSwitch?: boolean } = {},
): ResolvedTask {
  const definition = aiTaskDefinition(task);
  if (!definition) throw new HttpError(422, "Unknown AI task.");
  const settings = normalizeSettings(state.settings);
  if (!settings.ai_features_enabled && !options.ignoreGlobalSwitch) {
    throw new HttpError(503, "AI features are temporarily disabled by an administrator.");
  }
  const providerType = definition.providerType;
  const required = capabilityList([definition.requiredCapability], options.imageRequired === true);
  const stored = state.providers.find(provider => provider.providerType === providerType);
  if (stored) {
    if (!stored.enabled) throw new HttpError(503, "The AI provider for this task is disabled. Ask an administrator to enable it.");
    const route = state.routes.find(item => item.task === task);
    if (route && route.providerId !== stored.id) throw new HttpError(503, "The AI task route is invalid. Ask an administrator to check Model Routing.");
    const model = route
      ? state.models.find(item => item.id === route.modelConfigId && item.providerId === stored.id)
      : state.models.find(item => item.providerId === stored.id && item.isDefault);
    if (!model) throw new HttpError(503, "The AI model for this task is not configured. Ask an administrator to check Model Routing.");
    if (!model.enabled) throw new HttpError(503, "The AI model for this task is disabled. Ask an administrator to check Model Routing.");
    for (const capability of required) {
      if (!model.capabilities.includes(capability)) {
        throw new HttpError(422, `The selected model (${model.modelName}) does not support the ${capability} capability required for this task.`);
      }
      if (!stored.capabilities.includes(capability)) {
        throw new HttpError(422, `The configured provider does not support the ${capability} capability required for this task.`);
      }
    }
    let key: string | null = null;
    try { key = decryptProviderKey(stored); } catch (error) {
      throw error instanceof HttpError ? error : new HttpError(503, "The provider API key could not be decrypted. Ask an administrator to re-enter it.");
    }
    if ((stored.additionalConfig.authMethod ?? "bearer") !== "none" && !key) {
      throw new HttpError(503, "The AI provider has no API key configured. Ask an administrator to complete its configuration.");
    }
    return {
      provider: storedConfigForRuntime(stored, model, key) as RuntimeProvider, model, definition, settings, required,
    };
  }
  const env = envRuntime(providerType);
  if (!env) throw new HttpError(503, "AI is not configured. Ask an administrator to configure a provider.");
  for (const capability of required) {
    if (!env.capabilities.includes(capability)) {
      throw new HttpError(422, `The configured environment provider does not support the ${capability} capability required for this task.`);
    }
  }
  return { provider: env, model: null, definition, settings, required };
}

function logFields(resolved: ResolvedTask) {
  return {
    providerId: resolved.provider.id, providerType: resolved.provider.providerType, modelName: resolved.provider.modelName,
  };
}

function intendedTarget(state: RuntimeState, task: AiTaskKey) {
  const definition = aiTaskDefinition(task);
  const providerType = definition?.providerType ?? "main_ai";
  const provider = state.providers.find(item => item.providerType === providerType);
  if (provider) {
    const route = state.routes.find(item => item.task === task);
    const model = route
      ? state.models.find(item => item.id === route.modelConfigId && item.providerId === provider.id)
      : state.models.find(item => item.providerId === provider.id && item.isDefault);
    return { providerId: provider.id, providerType, modelName: model?.modelName ?? provider.modelName };
  }
  const env = environmentProvider(providerType);
  return { providerId: null, providerType, modelName: env?.modelName ?? "" };
}

function resolutionErrorCode(error: unknown) {
  if (!(error instanceof HttpError)) return "configuration_error";
  const message = error.message.toLowerCase();
  if (message.includes("temporarily disabled")) return "ai_disabled";
  if (message.includes("provider for this task is disabled")) return "provider_disabled";
  if (message.includes("api key")) return "api_key_missing";
  if (message.includes("decrypt")) return "api_key_unreadable";
  if (message.includes("task route is invalid")) return "invalid_route";
  if (message.includes("model for this task is disabled")) return "model_disabled";
  if (message.includes("model for this task is not configured")) return "model_not_configured";
  if (message.includes("does not support the")) return "unsupported_capability";
  if (message.includes("not configured")) return "not_configured";
  return "configuration_error";
}

async function logResolutionFailure(user: User, state: RuntimeState, task: AiTaskKey, error: unknown) {
  const target = intendedTarget(state, task);
  const message = error instanceof HttpError ? error.message : "The AI task could not be resolved.";
  await logUsage({
    user, ...target, task, status: "failed", latencyMs: 0,
    errorCode: resolutionErrorCode(error), errorMessage: message,
  });
}

function timeoutFor(provider: RuntimeProvider, external?: AbortSignal) {
  const timeout = AbortSignal.timeout(provider.timeoutMs);
  return { timeout, signal: external ? AbortSignal.any([external, timeout]) : timeout };
}

type FailureInfo = { code: string; message: string; httpStatus?: number; status: number };

function failureInfo(error: unknown, timeout: AbortSignal, external?: AbortSignal): FailureInfo {
  if (error instanceof ProviderError) {
    const code = error.code;
    const status = code === "timeout" ? 504 : code === "rate_limited" ? 503 : 502;
    return { code, message: "The AI service could not complete this request. Try again.", httpStatus: error.httpStatus, status };
  }
  if (external?.aborted) return { code: "cancelled", message: "The AI request was cancelled.", status: 499 };
  if (timeout.aborted || (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError"))) {
    return { code: "timeout", message: "The AI service timed out. Try again.", status: 504 };
  }
  if (error instanceof HttpError) return { code: "provider_error", message: error.message, status: error.status };
  if (error instanceof z.ZodError) {
    return { code: "invalid_response", message: "The AI service returned an invalid response. Try again.", status: 502 };
  }
  return { code: "provider_error", message: "The AI service could not complete this request. Try again.", status: 502 };
}

function logFailure(resolved: ResolvedTask, user: User, task: AiTaskKey, started: number, failure: FailureInfo) {
  return logUsage({
    user, ...logFields(resolved), task, status: "failed", httpStatus: failure.httpStatus,
    latencyMs: Date.now() - started, errorCode: failure.code, errorMessage: failure.message,
  });
}

export type ChatResultWithMeta = ChatResult & {
  model: string;
  providerId: string | null;
  providerType: ProviderType;
  task: AiTaskKey;
};

/** Unified chat entry point. Every module reaches providers through this path. */
export async function aiChat(input: {
  user: User; task: AiTaskKey; messages: AiChatTurn[]; stream?: boolean; maxTokens?: number;
  signal?: AbortSignal; delta?: (chunk: string) => void;
}): Promise<ChatResultWithMeta> {
  const state = await loadRuntimeState(input.user);
  const imageRequired = input.messages.some(message => Array.isArray(message.content) &&
    message.content.some(part => part.type === "image_url"));
  let resolved: ResolvedTask;
  try { resolved = selectTask(state, input.task, { imageRequired }); }
  catch (error) { await logResolutionFailure(input.user, state, input.task, error); throw error; }
  const started = Date.now();
  const { signal, timeout } = timeoutFor(resolved.provider, input.signal);
  try {
    const adapter = adapterFor(resolved.provider);
    if (!adapter.chat) throw new ProviderError("unsupported_capability", "This provider adapter does not implement chat.");
    const result = await adapter.chat({
      messages: input.messages, stream: input.stream ?? true, maxTokens: input.maxTokens,
    }, signal);
    if (!result.text.trim()) throw new ProviderError("invalid_response", "The provider returned an empty response.");
    await logUsage({
      user: input.user, ...logFields(resolved), task: input.task, status: "success", httpStatus: result.httpStatus,
      latencyMs: Date.now() - started, totalTokens: result.tokens, promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
    });
    return {
      ...result, model: resolved.provider.modelName, providerId: resolved.provider.id,
      providerType: resolved.provider.providerType, task: input.task,
    };
  } catch (error) {
    const failure = failureInfo(error, timeout, input.signal);
    await logFailure(resolved, input.user, input.task, started, failure);
    throw new HttpError(failure.status === 499 ? 502 : failure.status, failure.message);
  }
}

export type EmbeddingResultWithMeta = EmbeddingResult & {
  model: string;
  providerId: string | null;
  providerType: ProviderType;
  dimensions: number;
  legacy: boolean;
};

export async function aiEmbed(input: {
  user: User; texts: string[]; signal?: AbortSignal;
}): Promise<EmbeddingResultWithMeta> {
  const state = await loadRuntimeState(input.user);
  let resolved: ResolvedTask;
  try { resolved = selectTask(state, "embedding"); }
  catch (error) { await logResolutionFailure(input.user, state, "embedding", error); throw error; }
  const started = Date.now();
  const { signal, timeout } = timeoutFor(resolved.provider, input.signal);
  const expected = resolved.provider.embeddingDimensions ?? 1536;
  try {
    const adapter = adapterFor(resolved.provider);
    if (!adapter.embed) throw new ProviderError("unsupported_capability", "This provider adapter does not implement embeddings.");
    const result = await adapter.embed({ texts: input.texts }, signal);
    if (result.vectors.length !== input.texts.length) throw new ProviderError("invalid_response", "The embedding provider returned the wrong number of vectors.");
    for (const vector of result.vectors) {
      if (vector.length !== expected) {
        throw new ProviderError("dimension_mismatch", `The embedding provider returned ${vector.length} dimensions but ${expected} are configured.`);
      }
    }
    const dimensions = result.vectors[0]?.length ?? expected;
    await logUsage({
      user: input.user, ...logFields(resolved), task: "embedding", status: "success", httpStatus: result.httpStatus,
      latencyMs: Date.now() - started, totalTokens: result.tokens, promptTokens: result.promptTokens,
    });
    return {
      ...result, model: resolved.provider.modelName, providerId: resolved.provider.id,
      providerType: resolved.provider.providerType, dimensions, legacy: resolved.provider.source === "environment",
    };
  } catch (error) {
    const failure = failureInfo(error, timeout, input.signal);
    await logFailure(resolved, input.user, "embedding", started, failure);
    throw new HttpError(failure.status === 499 ? 502 : failure.status, failure.message);
  }
}

export async function aiGenerateImage(input: {
  user: User; prompt: string; size?: string; responseFormat?: "url" | "b64_json"; signal?: AbortSignal;
}): Promise<ImageResult & { model: string; providerId: string | null; providerType: ProviderType }> {
  const state = await loadRuntimeState(input.user);
  let resolved: ResolvedTask;
  try { resolved = selectTask(state, "image_generation"); }
  catch (error) { await logResolutionFailure(input.user, state, "image_generation", error); throw error; }
  const started = Date.now();
  const { signal, timeout } = timeoutFor(resolved.provider, input.signal);
  try {
    const adapter = adapterFor(resolved.provider);
    if (!adapter.generateImage) throw new ProviderError("unsupported_capability", "This provider adapter does not implement image generation.");
    const result = await adapter.generateImage({
      prompt: input.prompt, size: input.size ?? resolved.provider.defaultImageSize ?? "1024x1024",
      responseFormat: input.responseFormat ?? resolved.provider.imageResponseFormat ?? "url",
    }, signal);
    await logUsage({ user: input.user, ...logFields(resolved), task: "image_generation", status: "success",
      httpStatus: result.httpStatus, latencyMs: Date.now() - started, totalTokens: result.tokens });
    return { ...result, model: resolved.provider.modelName, providerId: resolved.provider.id, providerType: resolved.provider.providerType };
  } catch (error) {
    const failure = failureInfo(error, timeout, input.signal);
    await logFailure(resolved, input.user, "image_generation", started, failure);
    throw new HttpError(failure.status === 499 ? 502 : failure.status, failure.message);
  }
}

export async function aiEditImage(input: {
  user: User; prompt: string; image: Buffer; mime: string; size?: string; responseFormat?: "url" | "b64_json"; signal?: AbortSignal;
}): Promise<ImageResult & { model: string; providerId: string | null; providerType: ProviderType }> {
  const state = await loadRuntimeState(input.user);
  let resolved: ResolvedTask;
  try { resolved = selectTask(state, "image_edit"); }
  catch (error) { await logResolutionFailure(input.user, state, "image_edit", error); throw error; }
  const started = Date.now();
  const { signal, timeout } = timeoutFor(resolved.provider, input.signal);
  try {
    const adapter = adapterFor(resolved.provider);
    if (!adapter.editImage) throw new ProviderError("unsupported_capability", "This provider adapter does not implement image editing.");
    const result = await adapter.editImage({
      prompt: input.prompt, image: input.image, mime: input.mime,
      size: input.size ?? resolved.provider.defaultImageSize ?? "1024x1024",
      responseFormat: input.responseFormat ?? resolved.provider.imageResponseFormat ?? "url",
    }, signal);
    await logUsage({ user: input.user, ...logFields(resolved), task: "image_edit", status: "success",
      httpStatus: result.httpStatus, latencyMs: Date.now() - started, totalTokens: result.tokens });
    return { ...result, model: resolved.provider.modelName, providerId: resolved.provider.id, providerType: resolved.provider.providerType };
  } catch (error) {
    const failure = failureInfo(error, timeout, input.signal);
    await logFailure(resolved, input.user, "image_edit", started, failure);
    throw new HttpError(failure.status === 499 ? 502 : failure.status, failure.message);
  }
}

/** Used by layouts and learning modules for server-configuration availability. */
export async function aiTaskAvailable(user: User, task: AiTaskKey, options: { imageRequired?: boolean } = {}): Promise<boolean> {
  try {
    const state = await loadRuntimeState(user);
    selectTask(state, task, options);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Admin provider tests
// ---------------------------------------------------------------------------
export const providerTestInputSchema = z.object({
  test: z.enum(["connection", "chat", "vision", "embedding", "image_generation", "image_edit"]),
  modelConfigId: z.string().uuid().optional(),
  confirm: z.boolean().optional(),
});

const supportedTests: Record<ProviderType, AiProviderTestKind[]> = {
  main_ai: ["connection", "chat", "vision"],
  embedding: ["connection", "embedding"],
  image_generation: ["connection", "image_generation", "image_edit"],
};

const requiredTestCapability: Record<AiProviderTestKind, ModelCapability | null> = {
  connection: null, chat: "chat", vision: "vision", embedding: "embeddings",
  image_generation: "image_generation", image_edit: "image_edit",
};

const testImage = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3ZGwAAAABJRU5ErkJggg==";

function testNotSupported(provider: StoredProvider, model: StoredModel, test: AiProviderTestKind, capabilities: ModelCapability[]): AiProviderTestResult {
  return {
    test, supported: false, ok: false, status: "not_supported", httpStatus: null, latencyMs: null,
    model: model.modelName, capabilities, error: "Not Supported", testedAt: new Date().toISOString(),
  };
}

function describeTestFailure(error: unknown, timeout: AbortSignal): { code: string; message: string; httpStatus?: number } {
  if (error instanceof ProviderError) return { code: error.code, message: error.message, httpStatus: error.httpStatus };
  if (timeout.aborted || (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError"))) {
    return { code: "timeout", message: "The provider request timed out." };
  }
  if (error instanceof HttpError) return { code: "config_error", message: error.message, httpStatus: error.status };
  if (error instanceof z.ZodError) return { code: "invalid_response", message: "The provider returned a response with an unexpected format." };
  return { code: "provider_error", message: "The provider test failed. Check the configuration and try again." };
}

async function countRecentProviderTests(admin: User, providerId: string, since: Date) {
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    const row = sqlite().prepare(`SELECT COUNT(*) AS count FROM ai_usage_logs
      WHERE provider_id = ? AND task = 'provider_test' AND created_at >= ?`).get(providerId, since.toISOString()) as { count: number };
    return row.count;
  }
  return withAdmin(admin, async tx => {
    const rows = await tx.execute(sql`select count(*)::int as count from ai_usage_logs
      where provider_id = ${providerId} and task = 'provider_test' and created_at >= ${since.toISOString()}::timestamptz`);
    return Number(rows[0]?.count ?? 0);
  });
}

export async function runProviderTest(admin: User, type: ProviderType, rawInput: unknown): Promise<AiProviderTestResult> {
  const input = providerTestInputSchema.parse(rawInput);
  const state = await loadAdminState(admin);
  const settings = normalizeSettings(state.settings);
  if (!settings.ai_provider_tests_enabled) throw new HttpError(403, "AI provider tests are disabled in General Settings.");
  const provider = state.providers.find(item => item.providerType === type);
  if (!provider) throw new HttpError(409, "Save the provider configuration before testing.");
  const model = input.modelConfigId
    ? state.models.find(item => item.id === input.modelConfigId && item.providerId === provider.id)
    : state.models.find(item => item.providerId === provider.id && item.isDefault);
  if (!model) throw new HttpError(422, "Select a configured model to test.");
  if (input.modelConfigId && !model) throw new HttpError(404, "The selected model does not belong to this provider.");
  const capabilities = model.capabilities;
  const allowed = supportedTests[type].includes(input.test);
  const required = requiredTestCapability[input.test];
  if (!allowed || (required && (!capabilities.includes(required) || !provider.capabilities.includes(required)))) {
    return testNotSupported(provider, model, input.test, capabilities);
  }
  const adapter = adapterFor(storedConfigForRuntime(provider, model, decryptProviderKey(provider)) as RuntimeProvider);
  if (input.test === "connection" && !adapter.listModels) return testNotSupported(provider, model, input.test, capabilities);
  if (input.test === "chat" && !adapter.chat) return testNotSupported(provider, model, input.test, capabilities);
  if (input.test === "vision" && !adapter.chat) return testNotSupported(provider, model, input.test, capabilities);
  if (input.test === "embedding" && !adapter.embed) return testNotSupported(provider, model, input.test, capabilities);
  if (input.test === "image_generation" && !adapter.generateImage) return testNotSupported(provider, model, input.test, capabilities);
  if (input.test === "image_edit" && !adapter.editImage) return testNotSupported(provider, model, input.test, capabilities);
  if ((input.test === "image_generation" || input.test === "image_edit") && input.confirm !== true) {
    throw new HttpError(422, "Confirm that this is a real image request and may incur API charges.");
  }
  if ((provider.additionalConfig.authMethod ?? "bearer") !== "none" && !provider.encryptedApiKey) {
    throw new HttpError(422, "No API key is configured for this provider.");
  }
  const since = new Date(Date.now() - 60_000);
  if (await countRecentProviderTests(admin, provider.id, since) >= settings.ai_test_rate_limit_per_minute) {
    throw new HttpError(429, "Too many provider tests. Wait a minute and try again.");
  }

  const runtime = storedConfigForRuntime(provider, model, decryptProviderKey(provider)) as RuntimeProvider;
  const { signal, timeout } = timeoutFor(runtime);
  const started = Date.now();
  let ok = false, error = "", httpStatus: number | null = null;
  let tokens: number | undefined, promptTokens: number | undefined, completionTokens: number | undefined;
  try {
    if (input.test === "connection") {
      const models = await adapter.listModels!(signal);
      httpStatus = models.httpStatus;
      if (!models.models.includes(model.modelName)) {
        throw new ProviderError("model_not_found", `The provider did not list model "${model.modelName}". Check the Model Name and account access.`);
      }
    } else if (input.test === "chat") {
      const result = await adapter.chat!({ messages: [{ role: "user", content: "Reply with the single word OK." }], stream: false, maxTokens: 8 }, signal);
      httpStatus = result.httpStatus; tokens = result.tokens; promptTokens = result.promptTokens; completionTokens = result.completionTokens;
    } else if (input.test === "vision") {
      const result = await adapter.chat!({ messages: [{
        role: "user", content: [
          { type: "text", text: "Reply with the single word OK." },
          { type: "image_url", image_url: { url: `data:image/png;base64,${testImage}` } },
        ],
      }], stream: false, maxTokens: 8 }, signal);
      httpStatus = result.httpStatus; tokens = result.tokens; promptTokens = result.promptTokens; completionTokens = result.completionTokens;
    } else if (input.test === "embedding") {
      const result = await adapter.embed!({ texts: ["connection test"] }, signal);
      httpStatus = result.httpStatus; tokens = result.tokens; promptTokens = result.promptTokens;
      const expected = provider.additionalConfig.embeddingDimensions ?? 1536;
      if (result.vectors.some(vector => vector.length !== expected)) {
        throw new ProviderError("dimension_mismatch", `The provider returned ${result.vectors[0]?.length ?? 0} dimensions but ${expected} are configured.`);
      }
    } else if (input.test === "image_generation") {
      const result = await adapter.generateImage!({ prompt: "A simple blue circle on a white background.",
        size: provider.additionalConfig.defaultImageSize ?? "1024x1024",
        responseFormat: provider.additionalConfig.imageResponseFormat ?? "url" }, signal);
      httpStatus = result.httpStatus; tokens = result.tokens;
    } else if (input.test === "image_edit") {
      const result = await adapter.editImage!({ prompt: "Make the image blue.", image: Buffer.from(testImage, "base64"), mime: "image/png",
        size: provider.additionalConfig.defaultImageSize ?? "1024x1024",
        responseFormat: provider.additionalConfig.imageResponseFormat ?? "url" }, signal);
      httpStatus = result.httpStatus; tokens = result.tokens;
    }
    ok = true;
  } catch (caught) {
    const failure = describeTestFailure(caught, timeout);
    error = failure.message;
    httpStatus = failure.httpStatus ?? httpStatus;
    await logUsage({
      user: admin, providerId: provider.id, providerType: type, modelName: model.modelName, task: "provider_test",
      status: "failed", httpStatus, latencyMs: Date.now() - started, totalTokens: tokens,
      promptTokens, completionTokens, errorCode: failure.code, errorMessage: error,
    });
  }
  const result: AiProviderTestResult = {
    test: input.test, supported: true, ok, status: ok ? "success" : "failed", httpStatus, latencyMs: Date.now() - started,
    model: model.modelName, capabilities, error, testedAt: new Date().toISOString(),
  };
  if (ok) {
    await logUsage({
      user: admin, providerId: provider.id, providerType: type, modelName: model.modelName, task: "provider_test",
      status: "success", httpStatus, latencyMs: result.latencyMs ?? 0, totalTokens: tokens,
      promptTokens, completionTokens,
    });
  }
  await recordProviderTestResult(admin, type, result);
  return result;
}

export type CustomAdapterFactory = AdapterFactory;
