import { EventSourceParserStream } from "eventsource-parser/stream";
import { z } from "zod";
import {
  assertSafeNetworkTarget, providerHeaders, readBodyLimited, requestUrl, validateEndpointPath, validateProviderUrl,
} from "./ai-security";
import { HttpError } from "./http";
import type {
  AdapterFactory, ChatInput, ChatResult, EmbeddingResult, ImageResult, ModelsResult, ProviderAdapter,
  RuntimeProvider,
} from "./ai-runtime";

export class ProviderError extends Error {
  constructor(public code: string, message: string, public httpStatus?: number) {
    super(message);
  }
}

const customAdapters = new Map<string, AdapterFactory>();

/** Extension point for future provider protocols. */
export function registerAiAdapter(name: string, factory: AdapterFactory) {
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(name)) throw new Error("Invalid AI adapter name.");
  customAdapters.set(name, factory);
}

export function adapterAvailable(name: string) {
  return customAdapters.has(name);
}

export function adapterNames() {
  return [...customAdapters.keys()];
}

function baseTarget(provider: RuntimeProvider, endpoint: string): URL {
  if (provider.trustedEnvironment) {
    let base: URL;
    try { base = new URL(provider.baseUrl); } catch { throw new ProviderError("invalid_config", "The server's AI Base URL is invalid."); }
    if (!["http:", "https:"].includes(base.protocol) || base.username || base.password) {
      throw new ProviderError("invalid_config", "The server's AI Base URL is invalid.");
    }
    validateEndpointPath(endpoint, "Endpoint", true);
    const url = new URL(`${base.origin}${base.pathname.replace(/\/+$/, "")}${endpoint}`);
    if (url.origin !== base.origin) throw new ProviderError("invalid_config", "The provider endpoint is invalid.");
    return url;
  }
  return requestUrl(provider.baseUrl, endpoint);
}

function modelsTarget(provider: RuntimeProvider): URL {
  let base: URL;
  if (provider.trustedEnvironment) {
    try { base = new URL(provider.baseUrl); } catch { throw new ProviderError("invalid_config", "The server's AI Base URL is invalid."); }
    if (!["http:", "https:"].includes(base.protocol) || base.username || base.password) {
      throw new ProviderError("invalid_config", "The server's AI Base URL is invalid.");
    }
  } else {
    base = validateProviderUrl(provider.baseUrl);
  }
  const path = `${base.pathname.replace(/\/+$/, "")}/models`;
  const url = new URL(`${base.origin}${path}`);
  if (url.origin !== base.origin) throw new ProviderError("invalid_config", "The provider models endpoint is invalid.");
  return url;
}

async function safeTarget(url: URL, provider: RuntimeProvider) {
  if (!provider.trustedEnvironment) await assertSafeNetworkTarget(url);
}

function cleanDetail(value: string, provider: RuntimeProvider) {
  let detail = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (provider.apiKey) detail = detail.split(provider.apiKey).join("[redacted]");
  return detail.slice(0, 300);
}

async function httpFailure(response: Response, provider: RuntimeProvider): Promise<never> {
  let detail = "";
  try {
    const body = await readBodyLimited(response, 64_000);
    if (body.length) {
      const text = body.toString("utf8");
      try {
        const parsed = JSON.parse(text) as { error?: unknown; message?: unknown; detail?: unknown };
        if (typeof parsed.error === "string") detail = parsed.error;
        else if (parsed.error && typeof (parsed.error as { message?: unknown }).message === "string") {
          detail = String((parsed.error as { message: string }).message);
        } else if (typeof parsed.message === "string") detail = parsed.message;
        else if (typeof parsed.detail === "string") detail = parsed.detail;
      } catch {
        detail = text;
      }
    }
  } catch { /* the status remains actionable without the body */ }
  detail = cleanDetail(detail, provider);
  const status = response.status;
  let message: string;
  if (status === 401) message = "The provider rejected the API key (HTTP 401). Check the key and authentication method.";
  else if (status === 403) message = "The provider rejected this request (HTTP 403). The key may lack permission.";
  else if (status === 404) message = "The provider endpoint was not found (HTTP 404). Check the Base URL and endpoint paths.";
  else if (status === 429) message = "The provider rate-limited this request (HTTP 429).";
  else if (status >= 500) message = `The provider is unavailable (HTTP ${status}).`;
  else message = `The provider returned HTTP ${status}.`;
  if (detail && !/[\r\n]/.test(detail)) message += ` ${detail}`;
  throw new ProviderError(status === 429 ? "rate_limited" : status === 401 || status === 403 ? `http_${status}` : "provider_error", message, status);
}

const finiteNumber = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : undefined;
const tokenNumber = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

const usageShape = z.object({
  usage: z.object({
    total_tokens: z.number().optional(), prompt_tokens: z.number().optional(), completion_tokens: z.number().optional(),
  }).partial().optional(),
}).passthrough();

function usageTokens(usage: unknown): { tokens: number; promptTokens?: number; completionTokens?: number } {
  const parsed = usageShape.safeParse({ usage }).success ? usageShape.parse({ usage }).usage : undefined;
  return {
    tokens: tokenNumber(parsed?.total_tokens) ?? 0,
    promptTokens: tokenNumber(parsed?.prompt_tokens),
    completionTokens: tokenNumber(parsed?.completion_tokens),
  };
}

function pickChatContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map(part => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
        return (part as { text: string }).text;
      }
      return "";
    }).join("");
  }
  return "";
}

async function parseJsonResponse(response: Response, limit: number, provider: RuntimeProvider): Promise<unknown> {
  const body = await readBodyLimited(response, limit);
  try { return JSON.parse(body.toString("utf8")); } catch {
    throw new ProviderError("invalid_response", "The provider returned a response that was not valid JSON.", response.status);
  }
}

async function parseNonStreamingChat(response: Response, provider: RuntimeProvider, maxBytes = 2_000_000): Promise<ChatResult> {
  const json = await parseJsonResponse(response, maxBytes, provider);
  const data = json as {
    choices?: { message?: { content?: unknown }; finish_reason?: unknown }[];
    usage?: unknown;
  };
  const content = pickChatContent(data.choices?.[0]?.message?.content);
  if (!content.trim()) throw new ProviderError("invalid_response", "The provider returned an empty chat response.");
  return { text: content, ...usageTokens(data.usage), httpStatus: response.status };
}

async function streamingChat(response: Response, provider: RuntimeProvider, maxBytes = 6_000_000): Promise<ChatResult> {
  if (!response.body) throw new ProviderError("invalid_response", "The provider returned an empty streaming response.");
  let received = 0;
  const limit = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > maxBytes) {
        controller.error(new ProviderError("response_too_large", "The provider response exceeded the allowed size."));
        return;
      }
      controller.enqueue(chunk);
    },
  });
  const reader = (response.body.pipeThrough(limit) as ReadableStream<Uint8Array<ArrayBuffer>>)
    .pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader();
  let text = "", tokens = 0, promptTokens: number | undefined, completionTokens: number | undefined, finished = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.data === "[DONE]") { finished = true; break; }
      let event: {
        error?: unknown; choices?: { delta?: { content?: unknown }; finish_reason?: unknown }[]; usage?: unknown;
      };
      try { event = JSON.parse(value.data); } catch {
        throw new ProviderError("invalid_response", "The provider stream contained an invalid event.");
      }
      if (event.error) {
        const message = typeof event.error === "string" ? event.error
          : typeof (event.error as { message?: unknown }).message === "string"
            ? String((event.error as { message: string }).message) : "The provider interrupted the response.";
        throw new ProviderError("provider_error", cleanDetail(message, provider) || "The provider interrupted the response.");
      }
      const choice = event.choices?.[0];
      if (choice?.finish_reason) finished = true;
      const usage = usageTokens(event.usage);
      if (usage.tokens) tokens = usage.tokens;
      if (usage.promptTokens !== undefined) promptTokens = usage.promptTokens;
      if (usage.completionTokens !== undefined) completionTokens = usage.completionTokens;
      if (typeof choice?.delta?.content !== "string") continue;
      text += choice.delta.content;
      if (text.length > 96_000) throw new ProviderError("response_too_large", "The provider response was too long.");
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (!finished || !text.trim()) throw new ProviderError("invalid_response", "The provider returned an incomplete response.");
  return { text, tokens, promptTokens, completionTokens, httpStatus: response.status };
}

function chatBody(provider: RuntimeProvider, input: ChatInput) {
  return {
    model: provider.modelName,
    messages: input.messages,
    stream: input.stream,
    ...(input.stream ? { stream_options: { include_usage: true } } : {}),
    ...(input.maxTokens ? { max_tokens: input.maxTokens } : {}),
    ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
  };
}

function openAiCompatible(provider: RuntimeProvider): ProviderAdapter {
  async function request(endpoint: string, init: RequestInit, signal: AbortSignal) {
    const url = baseTarget(provider, endpoint);
    await safeTarget(url, provider);
    return fetch(url, { ...init, signal, cache: "no-store", redirect: "error" });
  }
  return {
    async listModels(signal) {
      const url = modelsTarget(provider);
      await safeTarget(url, provider);
      const response = await fetch(url, {
        method: "GET", signal, cache: "no-store", redirect: "error",
        headers: providerHeaders({
          apiKey: provider.apiKey ?? undefined, authMethod: provider.authMethod, authHeaderName: provider.authHeaderName,
          headers: provider.headers, accept: "application/json",
        }),
      });
      if (!response.ok) await httpFailure(response, provider);
      const json = await parseJsonResponse(response, 2_000_000, provider);
      const parsed = z.object({
        data: z.array(z.object({ id: z.string().max(300) })).max(20_000).optional(),
        models: z.array(z.union([z.string(), z.object({ id: z.string().max(300) })])).max(20_000).optional(),
      }).passthrough().parse(json);
      const models = parsed.data?.map(item => item.id) ?? parsed.models?.map(item => typeof item === "string" ? item : item.id) ?? [];
      return { models, httpStatus: response.status };
    },
    async chat(input, signal) {
      const image = input.messages.some(message => Array.isArray(message.content) && message.content.some(part => part.type === "image_url"));
      const endpoint = image ? provider.endpoints.vision : provider.endpoints.chat;
      if (!endpoint) throw new ProviderError("unsupported_capability", image
        ? "This provider has no Vision Endpoint configured."
        : "This provider has no Chat Endpoint configured.");
      const response = await request(endpoint, {
        method: "POST",
        headers: providerHeaders({
          contentType: "application/json", accept: input.stream ? "text/event-stream, application/json" : "application/json",
          apiKey: provider.apiKey ?? undefined, authMethod: provider.authMethod, authHeaderName: provider.authHeaderName,
          headers: provider.headers,
        }),
        body: JSON.stringify(chatBody(provider, input)),
      }, signal);
      if (!response.ok) await httpFailure(response, provider);
      if (!input.stream) return parseNonStreamingChat(response, provider);
      const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
      if (contentType.includes("application/json")) return parseNonStreamingChat(response, provider);
      return streamingChat(response, provider);
    },
    async embed(input, signal) {
      if (!provider.endpoints.embedding) throw new ProviderError("unsupported_capability", "This provider has no Embedding Endpoint configured.");
      const response = await request(provider.endpoints.embedding, {
        method: "POST",
        headers: providerHeaders({
          contentType: "application/json", accept: "application/json", apiKey: provider.apiKey ?? undefined,
          authMethod: provider.authMethod, authHeaderName: provider.authHeaderName, headers: provider.headers,
        }),
        body: JSON.stringify({ model: provider.modelName, input: input.texts }),
      }, signal);
      if (!response.ok) await httpFailure(response, provider);
      const json = await parseJsonResponse(response, 8_000_000, provider);
      const parsed = z.object({
        data: z.array(z.object({ embedding: z.array(z.number().finite()).min(1).max(8192), index: z.number().int().nonnegative() })).min(1).max(512),
        usage: z.object({ total_tokens: z.number().optional(), prompt_tokens: z.number().optional() }).partial().optional(),
      }).parse(json);
      if (parsed.data.length !== input.texts.length) throw new ProviderError("invalid_response", "The embedding provider returned the wrong number of vectors.");
      return {
        vectors: [...parsed.data].sort((a, b) => a.index - b.index).map(item => item.embedding),
        tokens: tokenNumber(parsed.usage?.total_tokens) ?? tokenNumber(parsed.usage?.prompt_tokens) ?? 0,
        promptTokens: tokenNumber(parsed.usage?.prompt_tokens),
        httpStatus: response.status,
      };
    },
    async generateImage(input, signal) {
      if (!provider.endpoints.imageGeneration) throw new ProviderError("unsupported_capability", "This provider has no Image Generation Endpoint configured.");
      const response = await request(provider.endpoints.imageGeneration, {
        method: "POST",
        headers: providerHeaders({
          contentType: "application/json", accept: "application/json", apiKey: provider.apiKey ?? undefined,
          authMethod: provider.authMethod, authHeaderName: provider.authHeaderName, headers: provider.headers,
        }),
        body: JSON.stringify({
          model: provider.modelName, prompt: input.prompt, n: 1,
          ...(input.size ? { size: input.size } : {}),
          response_format: input.responseFormat ?? provider.imageResponseFormat ?? "url",
        }),
      }, signal);
      if (!response.ok) await httpFailure(response, provider);
      return parseImageResponse(response, provider);
    },
    async editImage(input, signal) {
      if (!provider.endpoints.imageEdit) throw new ProviderError("unsupported_capability", "This provider has no Image Edit Endpoint configured.");
      const form = new FormData();
      form.append("model", provider.modelName);
      form.append("prompt", input.prompt);
      form.append("n", "1");
      if (input.size) form.append("size", input.size);
      form.append("response_format", input.responseFormat ?? provider.imageResponseFormat ?? "url");
      form.append("image", new Blob([new Uint8Array(input.image)], { type: input.mime }), "image.png");
      const response = await request(provider.endpoints.imageEdit, {
        method: "POST",
        headers: providerHeaders({
          apiKey: provider.apiKey ?? undefined, authMethod: provider.authMethod, authHeaderName: provider.authHeaderName,
          headers: provider.headers, accept: "application/json",
        }),
        body: form,
      }, signal);
      if (!response.ok) await httpFailure(response, provider);
      return parseImageResponse(response, provider);
    },
  };
}

type ImageEntry = ImageResult["images"][number];

const imageItemSchema = z.object({
  url: z.string().max(20_000_000).nullable().optional(),
  b64_json: z.string().max(20_000_000).nullable().optional(),
  revised_prompt: z.string().max(100_000).nullable().optional(),
}).passthrough();
const imageListEntrySchema = z.union([imageItemSchema, z.string().max(20_000_000)]);
const imageListSchema = z.array(imageListEntrySchema).max(8);
const imageUsageSchema = z.object({
  total_tokens: z.number().nullable().optional(),
  input_tokens: z.number().nullable().optional(),
  output_tokens: z.number().nullable().optional(),
  prompt_tokens: z.number().nullable().optional(),
  completion_tokens: z.number().nullable().optional(),
  input_tokens_details: z.object({
    text_tokens: z.number().nullable().optional(),
    image_tokens: z.number().nullable().optional(),
  }).passthrough().nullable().optional(),
}).partial().passthrough().nullable().optional();

const diagnosticFields = new Set([
  "data", "images", "output", "usage", "created", "error", "message", "detail", "code", "id", "object",
  "status", "model", "result", "type", "url", "b64_json", "revised_prompt", "index", "output_format",
  "size", "quality", "background", "task_id", "jobs", "artifacts", "success",
]);

function parseImageString(value: string, trustedBase64 = false): ImageEntry | null {
  const text = value.trim();
  if (!text) return null;
  const dataUri = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(text);
  if (dataUri) return { b64: dataUri[2].replace(/\s+/g, ""), mediaType: dataUri[1].toLowerCase() };
  if (/^https?:\/\//i.test(text)) return { url: text, mediaType: "image/png" };
  const base64 = text.replace(/\s+/g, "");
  // Long raw strings are treated as the base64-array variant used by some
  // gateways. Short raw strings are far more likely to be an error message
  // than an encoded image, unless a typed field such as a Responses
  // image_generation_call.result explicitly marks them as base64.
  return (trustedBase64 || base64.length >= 64) && /^[A-Za-z0-9+/=_-]+$/.test(base64)
    ? { b64: base64, mediaType: "image/png" } : null;
}

function parseImageObject(entry: z.infer<typeof imageItemSchema>): ImageEntry | null {
  if (entry.url) {
    const parsed = parseImageString(entry.url);
    if (parsed?.url || /^data:image\//i.test(entry.url.trim())) return parsed;
  }
  if (entry.b64_json && entry.b64_json.trim()) {
    return { b64: entry.b64_json.replace(/\s+/g, ""), mediaType: "image/png" };
  }
  return null;
}

function convertImageList(entries: z.infer<typeof imageListSchema>): ImageEntry[] {
  const images: ImageEntry[] = [];
  for (const entry of entries) {
    const image = typeof entry === "string" ? parseImageString(entry) : parseImageObject(entry);
    if (image) images.push(image);
    if (images.length >= 8) break;
  }
  return images;
}

function imagesFromResponseOutput(output: unknown): ImageEntry[] {
  if (!Array.isArray(output)) return [];
  const images: ImageEntry[] = [];
  for (const item of output) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    if (record.type === "image_generation_call" && typeof record.result === "string" && record.result.trim()) {
      const image = parseImageString(record.result, true);
      if (image) images.push(image);
    }
    if (images.length >= 8) break;
  }
  return images;
}

function imageUsageTokens(usage: z.infer<typeof imageUsageSchema>): number | undefined {
  if (!usage) return undefined;
  const total = tokenNumber(usage.total_tokens);
  if (total !== undefined) return total;
  let input = tokenNumber(usage.input_tokens) ?? tokenNumber(usage.prompt_tokens);
  if (input === undefined) {
    const text = tokenNumber(usage.input_tokens_details?.text_tokens);
    const images = tokenNumber(usage.input_tokens_details?.image_tokens);
    if (text !== undefined || images !== undefined) input = (text ?? 0) + (images ?? 0);
  }
  const output = tokenNumber(usage.output_tokens) ?? tokenNumber(usage.completion_tokens);
  if (input === undefined && output === undefined) return undefined;
  return (input ?? 0) + (output ?? 0);
}

function imageErrorDetail(record: Record<string, unknown> | null): string {
  const value = record?.error;
  if (typeof value === "string" && value.trim()) return value;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const fields = value as Record<string, unknown>;
    const parts = ["message", "detail", "code", "type"]
      .map(field => typeof fields[field] === "string" ? String(fields[field]) : "")
      .filter(Boolean);
    if (parts.length) return parts.join(" - ");
  }
  if (!value && record) {
    const parts = ["message", "detail"]
      .map(field => typeof record[field] === "string" ? String(record[field]) : "")
      .filter(Boolean);
    if (parts.length) return parts.join(" - ");
  }
  return "";
}

function describeFields(value: unknown): string {
  if (Array.isArray(value)) return `array(${value.length})`;
  if (value === null) return "null";
  if (typeof value !== "object") return typeof value;
  const keys = Object.keys(value as Record<string, unknown>);
  const known = keys.filter(key => diagnosticFields.has(key)).slice(0, 10);
  const unknown = keys.length - known.length;
  return `object(${known.join(",") || "no known fields"}${unknown ? `, +${unknown} unknown` : ""})`;
}

function describeImagePayload(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return `root=${describeFields(value)}`;
  const record = value as Record<string, unknown>;
  const parts = [`top=${describeFields(record)}`];
  for (const field of ["data", "images", "output"]) {
    if (!(field in record)) continue;
    const fieldValue = record[field];
    if (Array.isArray(fieldValue)) {
      parts.push(`${field}=array(${fieldValue.length})`);
      if (fieldValue.length) parts.push(`${field}[0]=${describeFields(fieldValue[0])}`);
    } else {
      parts.push(`${field}=${describeFields(fieldValue)}`);
    }
  }
  if ("usage" in record) parts.push(`usage=${describeFields(record.usage)}`);
  return parts.join("; ").slice(0, 320);
}

async function parseImageResponse(response: Response, provider: RuntimeProvider): Promise<ImageResult> {
  const json = await parseJsonResponse(response, 20_000_000, provider);
  const record = json && typeof json === "object" && !Array.isArray(json) ? json as Record<string, unknown> : null;
  const dataList = imageListSchema.safeParse(record?.data);
  const imagesList = imageListSchema.safeParse(record?.images);
  const direct = convertImageList(dataList.success ? dataList.data : []);
  const alternative = convertImageList(imagesList.success ? imagesList.data : []);
  const outputImages = imagesFromResponseOutput(record?.output);
  const images = (direct.length ? direct : alternative.length ? alternative : outputImages).slice(0, 8);
  if (!images.length) {
    const detail = imageErrorDetail(record);
    const shape = describeImagePayload(json);
    if (detail) {
      throw new ProviderError("provider_error",
        `The image provider reported: ${cleanDetail(detail, provider)} (${shape}).`, response.status);
    }
    throw new ProviderError("invalid_response",
      `The image provider returned no usable image (${shape}).`, response.status);
  }
  const usage = imageUsageSchema.safeParse(record?.usage);
  const format = images.some(image => image.url) ? "url" as const : "b64_json" as const;
  return {
    images, tokens: usage.success ? imageUsageTokens(usage.data) : undefined,
    httpStatus: response.status, format,
  };
}

/** Returns the configured protocol adapter. Throws for an uninstalled custom adapter. */
export function adapterFor(provider: RuntimeProvider): ProviderAdapter {
  if (provider.apiFormat === "custom_adapter") {
    const factory = customAdapters.get(provider.adapterName ?? "");
    if (!factory) {
      throw new HttpError(422, `Custom provider adapter "${provider.adapterName || "(not specified)"}" is not installed.`);
    }
    return factory(provider);
  }
  return openAiCompatible(provider);
}

export { openAiCompatible as openAiCompatibleAdapter };
