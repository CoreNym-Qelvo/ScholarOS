import type {
  AdditionalConfig, AiApiFormat, AiAuthMethod, AiModelDto, AiProviderTestKind, AiProviderTestResult,
  AiTaskKey, EndpointConfig, ModelCapability, ProviderType, SystemSettings,
} from "@/lib/ai-admin";

export type RuntimeSettings = Partial<Record<keyof SystemSettings, unknown>>;

export type StoredProvider = {
  id: string;
  providerType: ProviderType;
  providerName: string;
  displayName: string;
  baseUrl: string;
  apiFormat: AiApiFormat;
  modelName: string;
  encryptedApiKey: string | null;
  apiKeyLast4: string | null;
  endpointConfig: EndpointConfig;
  additionalConfig: AdditionalConfig;
  capabilities: ModelCapability[];
  enabled: boolean;
  timeoutMs: number;
  lastTest: AiProviderTestResult | null;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

export type StoredModel = {
  id: string;
  providerId: string;
  modelName: string;
  displayName: string;
  capabilities: ModelCapability[];
  isDefault: boolean;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type StoredRoute = {
  task: AiTaskKey;
  providerId: string;
  modelConfigId: string;
  createdAt: string;
  updatedAt: string;
};

export type RuntimeState = {
  providers: StoredProvider[];
  models: StoredModel[];
  routes: StoredRoute[];
  settings: RuntimeSettings;
};

export type RuntimeProvider = {
  source: "admin" | "environment";
  id: string | null;
  providerType: ProviderType;
  providerName: string;
  displayName: string;
  baseUrl: string;
  apiFormat: AiApiFormat;
  modelName: string;
  modelId: string | null;
  apiKey: string | null;
  authMethod: AiAuthMethod;
  authHeaderName: string;
  headers: Record<string, string>;
  endpoints: EndpointConfig;
  capabilities: ModelCapability[];
  timeoutMs: number;
  embeddingDimensions?: number;
  imageResponseFormat?: "url" | "b64_json";
  defaultImageSize?: string;
  supportedAspectRatios?: string[];
  adapterName?: string;
  trustedEnvironment: boolean;
};

export type AiContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type AiChatTurn = {
  role: string;
  content: string | AiContentPart[];
};

export type ChatInput = {
  messages: AiChatTurn[];
  stream: boolean;
  maxTokens?: number;
  temperature?: number;
};

export type ChatResult = {
  text: string;
  tokens: number;
  promptTokens?: number;
  completionTokens?: number;
  httpStatus: number;
};

export type EmbeddingResult = {
  vectors: number[][];
  tokens: number;
  promptTokens?: number;
  httpStatus: number;
};

export type ImageResult = {
  images: { url?: string; b64?: string; mediaType?: string }[];
  tokens?: number;
  httpStatus: number;
  format: "url" | "b64_json";
};

export type ModelsResult = {
  models: string[];
  httpStatus: number;
};

export type ProviderAdapter = {
  listModels?(signal: AbortSignal): Promise<ModelsResult>;
  chat?(input: ChatInput, signal: AbortSignal): Promise<ChatResult>;
  embed?(input: { texts: string[] }, signal: AbortSignal): Promise<EmbeddingResult>;
  generateImage?(input: { prompt: string; size?: string; responseFormat?: "url" | "b64_json" }, signal: AbortSignal): Promise<ImageResult>;
  editImage?(input: { prompt: string; image: Buffer; mime: string; size?: string; responseFormat?: "url" | "b64_json" }, signal: AbortSignal): Promise<ImageResult>;
};

export type AdapterFactory = (provider: RuntimeProvider) => ProviderAdapter;

export type AiProviderTestResponse = {
  result: AiProviderTestResult;
  provider: unknown;
};

export type AiProviderCandidate = {
  provider: RuntimeProvider;
  model: StoredModel | null;
  task: AiTaskKey | "provider_test";
  imageRequired?: boolean;
  defaultModel?: AiModelDto;
};

export type ProviderTestKind = AiProviderTestKind;
export type { AiProviderTestResult, SystemSettings };
