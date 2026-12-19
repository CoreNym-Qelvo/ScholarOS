// Shared administrator/AI configuration contracts. Server code and admin UI use
// the same task identifiers and capability requirements so a task can never be
// routed to a model that cannot perform it.

export const providerTypes = ["main_ai", "embedding", "image_generation"] as const;
export type ProviderType = (typeof providerTypes)[number];

export const providerTypePaths: Record<ProviderType, string> = {
  main_ai: "main-provider",
  embedding: "embedding-provider",
  image_generation: "image-provider",
};

export const providerTypeLabels: Record<ProviderType, { en: string; zh: string }> = {
  main_ai: { en: "Main AI Provider", zh: "主 AI 服务商" },
  embedding: { en: "Embedding Provider", zh: "Embedding 服务商" },
  image_generation: { en: "Image Generation Provider", zh: "生图服务商" },
};

export function providerTypeFromPath(path: string): ProviderType | null {
  return providerTypes.find(type => providerTypePaths[type] === path) ?? null;
}

export const aiApiFormats = ["openai_compatible", "custom_openai_compatible", "custom_adapter"] as const;
export type AiApiFormat = (typeof aiApiFormats)[number];

export const aiApiFormatLabels: Record<AiApiFormat, { en: string; zh: string }> = {
  openai_compatible: { en: "OpenAI Compatible", zh: "OpenAI 兼容" },
  custom_openai_compatible: { en: "Custom OpenAI-Compatible Base URL", zh: "自定义 OpenAI 兼容 Base URL" },
  custom_adapter: { en: "Custom Provider Adapter", zh: "自定义服务商适配器" },
};

export const aiAuthMethods = ["bearer", "api_key_header", "none"] as const;
export type AiAuthMethod = (typeof aiAuthMethods)[number];

export const aiAuthMethodLabels: Record<AiAuthMethod, { en: string; zh: string }> = {
  bearer: { en: "Bearer token", zh: "Bearer Token" },
  api_key_header: { en: "API key header", zh: "API Key 请求头" },
  none: { en: "No authentication", zh: "无认证" },
};

export const mainCapabilities = ["chat", "vision"] as const;
export const embeddingCapabilities = ["embeddings"] as const;
export const imageCapabilities = ["image_generation", "image_edit"] as const;
export const modelCapabilities = ["chat", "vision", "embeddings", "image_generation", "image_edit"] as const;
export type ModelCapability = (typeof modelCapabilities)[number];

export const capabilityLabels: Record<ModelCapability, { en: string; zh: string }> = {
  chat: { en: "Chat / text", zh: "对话 / 文本" },
  vision: { en: "Vision / OCR", zh: "视觉 / OCR" },
  embeddings: { en: "Embeddings", zh: "Embeddings" },
  image_generation: { en: "Image generation", zh: "图片生成" },
  image_edit: { en: "Image editing", zh: "图片编辑" },
};

export const capabilitiesForType: Record<ProviderType, readonly ModelCapability[]> = {
  main_ai: mainCapabilities,
  embedding: embeddingCapabilities,
  image_generation: imageCapabilities,
};

export type AiTaskKey =
  | "general_chat"
  | "course_analysis"
  | "vision_ocr"
  | "translation"
  | "quiz_generation"
  | "grade_analysis"
  | "study_planning"
  | "embedding"
  | "image_generation"
  | "image_edit";

export type AiTaskDefinition = {
  key: AiTaskKey;
  en: string;
  zh: string;
  providerType: ProviderType;
  requiredCapability: ModelCapability;
  descriptionEn: string;
  descriptionZh: string;
};

// Ordered as displayed in the routing table. The provider type is implied by the
// task, so a chat task can never be pointed at the image or embedding provider.
export const aiTaskDefinitions: readonly AiTaskDefinition[] = [
  {
    key: "general_chat", en: "General Chat", zh: "通用对话", providerType: "main_ai", requiredCapability: "chat",
    descriptionEn: "AI Tutor chat, summaries and general learning help.",
    descriptionZh: "AI 导师对话、摘要与通用学习帮助。",
  },
  {
    key: "course_analysis", en: "Course Analysis", zh: "课程分析", providerType: "main_ai", requiredCapability: "chat",
    descriptionEn: "Concept extraction and analysis of course materials.",
    descriptionZh: "课程资料的知识点提取与分析。",
  },
  {
    key: "vision_ocr", en: "Vision / OCR", zh: "视觉识别 / OCR", providerType: "main_ai", requiredCapability: "vision",
    descriptionEn: "Reading scanned pages and image-based materials.",
    descriptionZh: "扫描页与图片资料的识别。",
  },
  {
    key: "translation", en: "Translation / Beginner Mode", zh: "翻译 / 初学者模式", providerType: "main_ai", requiredCapability: "chat",
    descriptionEn: "Translations, vocabulary and beginner explanations.",
    descriptionZh: "翻译、词汇与初学者讲解。",
  },
  {
    key: "quiz_generation", en: "Quiz Generation", zh: "题目生成", providerType: "main_ai", requiredCapability: "chat",
    descriptionEn: "Practice quizzes, answer grading and Smart Review.",
    descriptionZh: "练习测试、评分与智能复习。",
  },
  {
    key: "grade_analysis", en: "Grade Analysis", zh: "成绩分析", providerType: "main_ai", requiredCapability: "chat",
    descriptionEn: "GradePilot academic advisor reports.",
    descriptionZh: "GradePilot 学业规划报告。",
  },
  {
    key: "study_planning", en: "Study Planning", zh: "学习排程", providerType: "main_ai", requiredCapability: "chat",
    descriptionEn: "Estimate study time for upcoming deadlines.",
    descriptionZh: "估算截止日期前所需的学习时间。",
  },
  {
    key: "embedding", en: "Embedding", zh: "Embedding", providerType: "embedding", requiredCapability: "embeddings",
    descriptionEn: "Semantic indexing and retrieval for course materials.",
    descriptionZh: "课程资料的语义索引与检索。",
  },
  {
    key: "image_generation", en: "Image Generation", zh: "图片生成", providerType: "image_generation", requiredCapability: "image_generation",
    descriptionEn: "Independent image generation service used by future image tools.",
    descriptionZh: "未来图片工具使用的独立生图服务。",
  },
  {
    key: "image_edit", en: "Image Editing", zh: "图片编辑", providerType: "image_generation", requiredCapability: "image_edit",
    descriptionEn: "Image edit endpoint capability, tested separately from generation.",
    descriptionZh: "图片编辑接口能力，与生图分开测试。",
  },
] as const;

export type AiUsageTask = AiTaskKey | "provider_test";

export const providerTestTaskLabel = { en: "Admin provider test", zh: "管理员服务商测试" } as const;

export function aiTaskDefinition(task: string): AiTaskDefinition | undefined {
  return aiTaskDefinitions.find(definition => definition.key === task);
}

export function labelForTask(task: string, locale: "en" | "zh"): string {
  const definition = aiTaskDefinition(task);
  if (definition) return locale === "zh" ? definition.zh : definition.en;
  if (task === "provider_test") return locale === "zh" ? providerTestTaskLabel.zh : providerTestTaskLabel.en;
  return task;
}

export type AiProviderTestKind = "connection" | "chat" | "vision" | "embedding" | "image_generation" | "image_edit";

export type AiProviderTestResult = {
  test: AiProviderTestKind;
  supported: boolean;
  ok: boolean;
  status: "success" | "failed" | "not_supported";
  httpStatus: number | null;
  latencyMs: number | null;
  model: string | null;
  capabilities: ModelCapability[];
  error: string;
  testedAt: string;
};

export type EndpointConfig = {
  chat?: string;
  vision?: string;
  embedding?: string;
  imageGeneration?: string;
  imageEdit?: string;
};

export type AdditionalConfig = {
  authMethod?: AiAuthMethod;
  authHeaderName?: string;
  headers?: Record<string, string>;
  adapter?: string;
  embeddingDimensions?: number;
  imageResponseFormat?: "url" | "b64_json";
  defaultImageSize?: string;
  supportedAspectRatios?: string[];
};

export type AiModelDto = {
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

export type AiProviderDto = {
  id: string | null;
  providerType: ProviderType;
  providerName: string;
  displayName: string;
  baseUrl: string;
  apiFormat: AiApiFormat;
  modelName: string;
  endpointConfig: EndpointConfig;
  additionalConfig: AdditionalConfig;
  capabilities: ModelCapability[];
  enabled: boolean;
  timeoutMs: number;
  // Only a masked value is ever returned to the browser. The encrypted key and
  // the raw key are never part of an admin API response.
  hasApiKey: boolean;
  apiKeyPreview: string;
  models: AiModelDto[];
  source: "admin" | "environment" | "none";
  lastTest: AiProviderTestResult | null;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastError: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  environmentManaged: boolean;
};

export type AiProviderSummary = {
  providerType: ProviderType;
  displayName: string;
  providerName: string;
  modelName: string;
  source: "admin" | "environment" | "none";
  enabled: boolean;
  connected: boolean;
  lastTestAt: string | null;
  lastError: string | null;
  capabilities: ModelCapability[];
};

export type SystemSettings = {
  ai_features_enabled: boolean;
  ai_provider_tests_enabled: boolean;
  ai_test_rate_limit_per_minute: number;
};

export const defaultSystemSettings: SystemSettings = {
  ai_features_enabled: true,
  ai_provider_tests_enabled: true,
  ai_test_rate_limit_per_minute: 10,
};

export const systemSettingLabels: Record<keyof SystemSettings, { en: string; zh: string; descriptionEn: string; descriptionZh: string }> = {
  ai_features_enabled: {
    en: "Enable AI features", zh: "启用 AI 功能",
    descriptionEn: "When off, every student-facing AI request is blocked until re-enabled.",
    descriptionZh: "关闭后，所有面向学生的 AI 请求都会被阻止，直到重新启用。",
  },
  ai_provider_tests_enabled: {
    en: "Allow admin provider tests", zh: "允许管理员测试服务商",
    descriptionEn: "Controls connection and capability tests from the provider pages.",
    descriptionZh: "控制服务商页面上的连接与能力测试。",
  },
  ai_test_rate_limit_per_minute: {
    en: "Provider tests per minute", zh: "每分钟服务商测试次数",
    descriptionEn: "Rate limit for billable test requests per provider.",
    descriptionZh: "每个服务商可产生费用的测试请求速率限制。",
  },
};

export type AdminStatus = "active" | "disabled";
export type AdminRole = "user" | "admin";

export type AdminUserRow = {
  id: string;
  username: string;
  email: string;
  avatarUrl: string;
  role: AdminRole;
  registrationDate: string;
  lastActive: string | null;
  status: AdminStatus;
};

export type AdminUserAccount = AdminUserRow & {
  guest: boolean;
  provider?: string;
};

export type AdminUserAcademic = {
  schoolName: string;
  currentGrade: string;
  expectedGraduation: string;
  ossdCourseCount: number;
};

export type AdminUserUsage = {
  courseCount: number;
  assignmentCount: number;
  learningActivityCount: number;
  aiRequestCount: number;
  aiTokenCount: number;
  aiSuccessCount: number;
  aiFailedCount: number;
  lastAiRequestAt: string | null;
};

export type AdminUserDetail = {
  account: AdminUserAccount;
  academic: AdminUserAcademic;
  usage: AdminUserUsage;
};

export type AdminUserListResult = {
  items: AdminUserRow[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
};

export type AdminDatabaseStatus = {
  engine: "sqlite" | "postgresql";
  mode: "local" | "cloud";
  connected: boolean;
  latencyMs: number | null;
  error: string | null;
  checkedAt: string;
};

export type AdminSupabaseStatus = {
  configured: boolean;
  connected: boolean;
  message: string | null;
  checkedAt: string;
};

export type AdminOverview = {
  stats: {
    totalUsers: number;
    activeUsers: number;
    newUsers: number;
    totalCourses: number;
    totalAiRequests: number;
    successfulAiRequests: number;
    failedAiRequests: number;
    aiSuccessRate: number | null;
    totalTokens: number;
    averageResponseMs: number | null;
    activeWindowDays: number;
  };
  providers: AiProviderSummary[];
  database: AdminDatabaseStatus;
  supabase: AdminSupabaseStatus;
};

export type AdminRoutingTask = AiTaskDefinition & {
  provider: { id: string; displayName: string; name: string; enabled: boolean } | null;
  environment: { displayName: string; modelName: string } | null;
  options: {
    id: string; modelName: string; displayName: string; capabilities: ModelCapability[];
    enabled: boolean; isDefault: boolean;
  }[];
  selectedModelId: string | null;
  defaultModelId: string | null;
  defaultModelName: string | null;
  routeProviderId: string | null;
};

export type AdminRouting = {
  tasks: AdminRoutingTask[];
};

export type AiUsageLogDto = {
  id: string;
  userId: string;
  providerId: string | null;
  providerType: ProviderType;
  providerLabel: string;
  modelName: string;
  task: string;
  status: "success" | "failed";
  httpStatus: number | null;
  latencyMs: number;
  totalTokens: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
};

export type AiUsageTotals = {
  requests: number;
  success: number;
  failed: number;
  successRate: number | null;
  tokens: number;
  averageLatencyMs: number | null;
};

export type AiUsageGroup = {
  providerId: string | null;
  providerType: ProviderType;
  providerLabel: string;
  modelName?: string;
  task?: string;
  requests: number;
  success: number;
  failed: number;
  tokens: number;
  averageLatencyMs: number | null;
};

export type AiUsageProviderOption = {
  value: string;
  label: string;
  providerType: ProviderType;
};

export type AiUsageTaskGroup = {
  task: string;
  requests: number;
  success: number;
  failed: number;
  tokens: number;
  averageLatencyMs: number | null;
};

export type AiUsageResult = {
  totals: AiUsageTotals;
  providers: AiUsageGroup[];
  models: AiUsageGroup[];
  tasks: AiUsageTaskGroup[];
  logs: { items: AiUsageLogDto[]; total: number; page: number; pageSize: number; pages: number };
  options: { providers: AiUsageProviderOption[]; models: string[]; tasks: string[] };
  range: { from: string | null; to: string | null; timezone: string };
};

export type AdminAuditLogRow = {
  id: string;
  adminUserId: string | null;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: unknown;
  createdAt: string;
};

export type AdminAuditLogResult = {
  items: AdminAuditLogRow[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  options: { actions: string[] };
};
