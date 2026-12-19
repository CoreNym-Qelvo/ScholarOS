"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { FlaskConical, Info, KeyRound, Pencil, Plus, RotateCcw, Save, Settings2, Trash2 } from "lucide-react";
import { Loading, Modal, PageHeader } from "@/components/ui";
import {
  aiApiFormatLabels, aiApiFormats, aiAuthMethodLabels, aiAuthMethods, capabilityLabels, providerTypeLabels,
  type AdditionalConfig, type AiApiFormat, type AiAuthMethod, type AiModelDto, type AiProviderDto,
  type AiProviderTestKind, type AiProviderTestResult, type EndpointConfig, type ModelCapability, type ProviderType,
} from "@/lib/ai-admin";
import { useAdmin } from "./context";
import { ConfirmDialog, DateTime, ErrorNotice, formatDuration } from "./ui";

type FormState = {
  providerName: string;
  displayName: string;
  baseUrl: string;
  apiFormat: AiApiFormat;
  modelName: string;
  timeoutSeconds: string;
  enabled: boolean;
  authMethod: AiAuthMethod;
  authHeaderName: string;
  headersText: string;
  adapter: string;
  endpoints: EndpointConfig;
  embeddingDimensions: string;
  imageResponseFormat: "url" | "b64_json";
  defaultImageSize: string;
  aspectRatios: string;
  apiKey: string;
  clearApiKey: boolean;
};

function formFromDto(dto: AiProviderDto): FormState {
  return {
    providerName: dto.providerName,
    displayName: dto.displayName,
    baseUrl: dto.baseUrl,
    apiFormat: dto.apiFormat,
    modelName: dto.modelName,
    timeoutSeconds: String(Math.max(1, Math.round(dto.timeoutMs / 1000))),
    enabled: dto.enabled,
    authMethod: aiAuthMethods.includes(dto.additionalConfig.authMethod as AiAuthMethod) ? dto.additionalConfig.authMethod as AiAuthMethod : "bearer",
    authHeaderName: dto.additionalConfig.authHeaderName ?? "x-api-key",
    headersText: JSON.stringify(dto.additionalConfig.headers ?? {}, null, 2),
    adapter: dto.additionalConfig.adapter ?? "",
    endpoints: dto.endpointConfig,
    embeddingDimensions: String(dto.additionalConfig.embeddingDimensions ?? 1536),
    imageResponseFormat: dto.additionalConfig.imageResponseFormat === "b64_json" ? "b64_json" : "url",
    defaultImageSize: dto.additionalConfig.defaultImageSize ?? "1024x1024",
    aspectRatios: (dto.additionalConfig.supportedAspectRatios ?? []).join(", "),
    apiKey: "",
    clearApiKey: false,
  };
}

function derivedCapabilities(type: ProviderType, endpoints: EndpointConfig): ModelCapability[] {
  if (type === "main_ai") return ["chat", ...(endpoints.vision ? ["vision" as const] : [])];
  if (type === "embedding") return endpoints.embedding ? ["embeddings"] : [];
  return [
    ...(endpoints.imageGeneration ? ["image_generation" as const] : []),
    ...(endpoints.imageEdit ? ["image_edit" as const] : []),
  ];
}

const providerDescriptions: Record<ProviderType, { en: string; zh: string }> = {
  main_ai: {
    en: "Used by AI Tutor, AI Learning, Course Analysis, Beginner Mode, Quiz Center, Smart Review and GradePilot.",
    zh: "供 AI 导师、AI 学习、课程分析、初学者模式、测试中心、智能复习和 GradePilot 使用。",
  },
  embedding: {
    en: "Used for vector indexing and semantic retrieval of course materials. Existing vectors are preserved when the dimension changes.",
    zh: "用于课程资料的向量索引与语义检索。维度变化时会保留已有向量。",
  },
  image_generation: {
    en: "An independent image generation and editing configuration. It never reuses the main AI key, Base URL or model.",
    zh: "独立的图片生成与编辑配置，绝不自动复用主 AI 的密钥、Base URL 或模型。",
  },
};

const testLabels: Record<AiProviderTestKind, { en: string; zh: string }> = {
  connection: { en: "Test Connection", zh: "测试连接" },
  chat: { en: "Test Chat", zh: "测试对话" },
  vision: { en: "Test Vision", zh: "测试视觉" },
  embedding: { en: "Test Embedding", zh: "测试 Embedding" },
  image_generation: { en: "Test Image Generation", zh: "测试生图" },
  image_edit: { en: "Test Image Editing", zh: "测试图片编辑" },
};

const testKinds: Record<ProviderType, AiProviderTestKind[]> = {
  main_ai: ["connection", "chat", "vision"],
  embedding: ["connection", "embedding"],
  image_generation: ["connection", "image_generation", "image_edit"],
};

function testLabel(kind: AiProviderTestKind, locale: "en" | "zh") {
  return locale === "zh" ? testLabels[kind].zh : testLabels[kind].en;
}

export function AdminProviderPage({ providerType }: { providerType: ProviderType }) {
  const { t, locale, request, toast } = useAdmin();
  const [data, setData] = useState<AiProviderDto | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [initialForm, setInitialForm] = useState<FormState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [testModelId, setTestModelId] = useState("");
  const [testBusy, setTestBusy] = useState<AiProviderTestKind | null>(null);
  const [testError, setTestError] = useState("");
  const [testResult, setTestResult] = useState<AiProviderTestResult | null>(null);
  const [confirmTest, setConfirmTest] = useState<AiProviderTestKind | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [modelDialog, setModelDialog] = useState<{ mode: "create" } | { mode: "edit"; model: AiModelDto } | null>(null);
  const [modelToDelete, setModelToDelete] = useState<AiModelDto | null>(null);
  const [modelError, setModelError] = useState("");

  const localize = (entry: { en: string; zh: string }) => locale === "zh" ? entry.zh : entry.en;
  const title = localize(providerTypeLabels[providerType]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setLoadError("");
    request<AiProviderDto>(`ai/providers/${providerType}`)
      .then(dto => {
        if (!live) return;
        const next = formFromDto(dto);
        setData(dto);
        setForm(next);
        setInitialForm(next);
        setTestResult(dto.lastTest);
        setTestError("");
      })
      .catch((reason: unknown) => { if (live) setLoadError(reason instanceof Error ? reason.message : "Could not load the provider configuration."); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [providerType, request, reloadTick]);

  useEffect(() => {
    if (!data) return;
    setTestModelId(current => data.models.some(model => model.id === current) ? current
      : (data.models.find(model => model.isDefault)?.id ?? data.models[0]?.id ?? ""));
  }, [data]);

  const dirty = !!form && !!initialForm && JSON.stringify(form) !== JSON.stringify(initialForm);
  const previewCapabilities = useMemo(() => form ? derivedCapabilities(providerType, form.endpoints) : [], [form, providerType]);
  const testsAvailable = data?.source === "admin" && !!data.id && !!data.models.length && !!testModelId;

  if (loading && !data) return <Loading />;
  if (!data || !form) return <div className="stack admin-stack">
    <ErrorNotice message={loadError || t("Could not load the provider configuration.", "无法加载服务商配置。")} />
    <div><button className="btn" onClick={() => setReloadTick(value => value + 1)}><RotateCcw size={15} />{t("Retry", "重试")}</button></div>
  </div>;

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm(current => current ? { ...current, [key]: value } : current);
    setFormError("");
  }
  function updateEndpoint(key: keyof EndpointConfig, value: string) {
    setForm(current => current ? { ...current, endpoints: { ...current.endpoints, [key]: value } } : current);
    setFormError("");
  }

  async function refreshProvider() {
    const fresh = await request<AiProviderDto>(`ai/providers/${providerType}`);
    setData(fresh);
    return fresh;
  }

  async function save() {
    if (!form || !data) return;
    setFormError("");
    try {
      if (!form.providerName.trim() || !form.displayName.trim() || !form.baseUrl.trim() || !form.modelName.trim()) {
        throw new Error(t("Provider name, display name, Base URL and model name are required.", "服务商名称、显示名称、Base URL 和模型名称为必填项。"));
      }
      const seconds = Number(form.timeoutSeconds);
      if (!Number.isFinite(seconds) || seconds < 1 || seconds > 300) {
        throw new Error(t("Timeout must be between 1 and 300 seconds.", "超时时间必须在 1 到 300 秒之间。"));
      }
      if (form.clearApiKey && form.apiKey.trim()) {
        throw new Error(t("Choose either a new API key or remove the stored key, not both.", "请选择提交新 API Key 或移除已有密钥，不能同时操作。"));
      }
      if (form.enabled && form.authMethod !== "none" && !form.apiKey.trim()
        && !(data.source === "admin" && data.hasApiKey && !form.clearApiKey)) {
        throw new Error(data.source === "environment"
          ? t("The server environment key is not stored in the database. Enter an API key before saving this provider as enabled.", "服务器环境变量中的密钥不会写入数据库。若要以启用状态保存该服务商，请输入 API Key。")
          : t("Enter an API key before enabling this provider.", "启用该服务商前请输入 API Key。"));
      }
      let headers: Record<string, string> = {};
      if (form.headersText.trim()) {
        const parsed = JSON.parse(form.headersText) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error(t("Additional headers must be a JSON object of string values.", "附加请求头必须是字符串键值组成的 JSON 对象。"));
        }
        headers = parsed as Record<string, string>;
      }
      let embeddingDimensions: number | undefined;
      if (providerType === "embedding") {
        embeddingDimensions = Number(form.embeddingDimensions);
        if (!Number.isInteger(embeddingDimensions) || embeddingDimensions < 1 || embeddingDimensions > 8192) {
          throw new Error(t("Embedding dimensions must be an integer between 1 and 8192.", "Embedding 维度必须是 1 到 8192 之间的整数。"));
        }
      }
      const endpoints: EndpointConfig = providerType === "main_ai"
        ? { chat: form.endpoints.chat ?? "", vision: form.endpoints.vision ?? "" }
        : providerType === "embedding" ? { embedding: form.endpoints.embedding ?? "" }
          : { imageGeneration: form.endpoints.imageGeneration ?? "", imageEdit: form.endpoints.imageEdit ?? "" };
      const additional: AdditionalConfig = {
        authMethod: form.authMethod,
        headers,
      };
      if (form.authMethod === "api_key_header") additional.authHeaderName = form.authHeaderName.trim() || "x-api-key";
      if (form.apiFormat === "custom_adapter") additional.adapter = form.adapter.trim();
      if (providerType === "embedding") additional.embeddingDimensions = embeddingDimensions;
      if (providerType === "image_generation") {
        additional.imageResponseFormat = form.imageResponseFormat;
        additional.defaultImageSize = form.defaultImageSize.trim();
        additional.supportedAspectRatios = form.aspectRatios.split(",").map(value => value.trim()).filter(Boolean);
      }
      const payload: Record<string, unknown> = {
        providerName: form.providerName.trim(),
        displayName: form.displayName.trim(),
        baseUrl: form.baseUrl.trim(),
        apiFormat: form.apiFormat,
        modelName: form.modelName.trim(),
        endpointConfig: endpoints,
        additionalConfig: additional,
        timeoutMs: Math.round(seconds * 1000),
        enabled: form.enabled,
      };
      if (form.apiKey.trim()) payload.apiKey = form.apiKey.trim();
      if (form.clearApiKey) payload.clearApiKey = true;
      setSaving(true);
      const saved = await request<AiProviderDto>(`ai/providers/${providerType}`, payload, "PUT");
      const next = formFromDto(saved);
      setData(saved);
      setForm(next);
      setInitialForm(next);
      setTestResult(saved.lastTest);
      setTestError("");
      setFormError("");
      toast(t("Provider configuration saved.", "服务商配置已保存。"));
    } catch (reason) {
      setFormError(reason instanceof SyntaxError
        ? t("Additional headers must be valid JSON.", "附加请求头必须是有效的 JSON。")
        : reason instanceof Error ? reason.message : t("Could not save the provider.", "无法保存服务商。"));
    } finally {
      setSaving(false);
    }
  }

  async function executeTest(kind: AiProviderTestKind, confirmed = false) {
    if ((kind === "image_generation" || kind === "image_edit") && !confirmed) {
      setConfirmTest(kind);
      return;
    }
    setTestBusy(kind);
    setTestError("");
    setTestResult(null);
    try {
      const result = await request<AiProviderTestResult>(`ai/providers/${providerType}/test`, {
        test: kind,
        modelConfigId: testModelId || undefined,
        confirm: kind === "image_generation" || kind === "image_edit" ? true : undefined,
      }, "POST");
      setTestResult(result);
      try { await refreshProvider(); } catch { /* the result remains visible even if the refresh fails */ }
    } catch (reason) {
      setTestError(reason instanceof Error ? reason.message : t("The provider test failed.", "服务商测试失败。"));
    } finally {
      setTestBusy(null);
    }
  }

  async function deleteModel(model: AiModelDto) {
    setModelError("");
    try {
      await request(`ai/providers/${providerType}/models/${model.id}`, undefined, "DELETE");
      setModelToDelete(null);
      await refreshProvider();
      toast(t("Model deleted.", "模型已删除。"));
    } catch (reason) {
      setModelError(reason instanceof Error ? reason.message : t("Could not delete the model.", "无法删除模型。"));
      setModelToDelete(null);
    }
  }

  const sourceText = data.source === "admin"
    ? t("Managed in Admin Panel", "由管理后台配置")
    : data.source === "environment"
      ? t("Currently using server environment variables. Saving switches this provider to database configuration.", "当前使用服务器环境变量。保存后会切换为数据库配置。")
      : t("Not configured yet. Complete the form and save.", "尚未配置。请填写表单并保存。");

  return <div className="stack admin-stack">
    <PageHeader title={title} subtitle={localize(providerDescriptions[providerType])}>
      <Link href="/admin/ai/model-routing" className="btn small"><Settings2 size={15} />{t("Model Routing", "模型路由")}</Link>
    </PageHeader>
    <div className="panel admin-provider-banner">
      <div>
        <h2>{data.displayName || title}</h2>
        <p>{sourceText}</p>
      </div>
      <div className="admin-method-row">
        <span className={`admin-badge ${data.enabled ? "success" : "neutral"}`}>{data.enabled ? t("Enabled", "已启用") : t("Disabled", "已停用")}</span>
        <span className={`admin-badge ${data.source === "admin" ? "violet" : data.source === "environment" ? "warning" : "neutral"}`}>
          {data.source === "admin" ? t("Database configuration", "数据库配置") : data.source === "environment" ? t("Environment fallback", "环境变量回退") : t("Not configured", "未配置")}
        </span>
      </div>
    </div>
    {data.source === "environment" && <div className="admin-alert warning"><Info size={16} />
      <span>{t("This provider is currently supplied by server environment variables. Saving this form creates a database-managed provider. Enter an API key to store credentials, or disable the provider before saving without one.",
        "该服务商当前由服务器环境变量提供。保存表单后会创建数据库管理的服务商。请输入 API Key 以保存凭据，或在停用该服务商后保存。")}</span></div>}
    <ErrorNotice message={loadError} />

    <form className="panel admin-provider-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      {formError && <ErrorNotice message={formError} />}
      <section className="admin-form-section">
        <h3>{t("Provider identity", "服务商身份")}</h3>
        <div className="form-grid">
          <label className="field"><span>{t("Provider Name", "服务商名称")}</span>
            <input value={form.providerName} maxLength={160} onChange={event => update("providerName", event.target.value)} /></label>
          <label className="field"><span>{t("Display Name", "显示名称")}</span>
            <input value={form.displayName} maxLength={160} onChange={event => update("displayName", event.target.value)} /></label>
          <label className="field full"><span>{t("Base URL", "Base URL")}</span>
            <input value={form.baseUrl} maxLength={2048} placeholder="https://api.example.com/v1"
              onChange={event => update("baseUrl", event.target.value)} /></label>
        </div>
      </section>

      <section className="admin-form-section">
        <h3>{t("Model and API", "模型与 API")}</h3>
        <div className="form-grid">
          <label className="field"><span>{t("API Format", "API 格式")}</span>
            <select aria-label={t("API Format", "API 格式")} value={form.apiFormat} onChange={event => update("apiFormat", event.target.value as AiApiFormat)}>
              {aiApiFormats.map(format => <option key={format} value={format}>{localize(aiApiFormatLabels[format])}</option>)}
            </select></label>
          <label className="field"><span>{t("Model Name", "模型名称")}</span>
            <input value={form.modelName} maxLength={200} onChange={event => update("modelName", event.target.value)} /></label>
          <label className="field"><span>{t("Timeout (seconds)", "超时时间（秒）")}</span>
            <input type="number" min={1} max={300} step={1} value={form.timeoutSeconds}
              onChange={event => update("timeoutSeconds", event.target.value)} /></label>
          <label className="field"><span>{t("Provider state", "服务商状态")}</span>
            <span className="admin-switch-label"><input type="checkbox" checked={form.enabled}
              onChange={event => update("enabled", event.target.checked)} />{t("Enabled", "已启用")}</span></label>
          {form.apiFormat === "custom_adapter" && <label className="field full"><span>{t("Custom adapter name", "自定义适配器名称")}</span>
            <input value={form.adapter} maxLength={160} placeholder="Example: my-provider-adapter"
              onChange={event => update("adapter", event.target.value)} />
            <span className="admin-field-note">{t("The adapter must be registered on the server. Unregistered adapters are rejected.", "适配器必须在服务器代码中注册，未注册的适配器会被拒绝。")}</span></label>}
        </div>
      </section>

      <section className="admin-form-section">
        <h3>{t("Authentication", "认证")}</h3>
        <div className="form-grid">
          <label className="field"><span>{t("Authentication Method", "认证方式")}</span>
            <select aria-label={t("Authentication Method", "认证方式")} value={form.authMethod} onChange={event => update("authMethod", event.target.value as AiAuthMethod)}>
              {aiAuthMethods.map(method => <option key={method} value={method}>{localize(aiAuthMethodLabels[method])}</option>)}
            </select></label>
          {form.authMethod === "api_key_header" && <label className="field"><span>{t("API key header name", "API Key 请求头名称")}</span>
            <input value={form.authHeaderName} maxLength={160} placeholder="x-api-key"
              onChange={event => update("authHeaderName", event.target.value)} /></label>}
          <label className="field"><span>{t("API Key", "API Key")}</span>
            <input type="password" autoComplete="new-password" value={form.apiKey}
              disabled={form.clearApiKey} onChange={event => update("apiKey", event.target.value)}
              placeholder={data.source === "environment" ? t("Enter a new key to store it in the database", "输入新密钥以保存到数据库")
                : data.hasApiKey ? t("Leave blank to keep the stored key", "留空以保留已保存的密钥") : t("Enter API key", "输入 API Key")} />
            <span className="admin-field-note">
              {data.hasApiKey
                ? t(`A key is configured (${data.source === "environment" ? "server environment" : "stored"}): ${data.apiKeyPreview}. The full key is never shown.`,
                  `已配置密钥（${data.source === "environment" ? "服务器环境变量" : "已存储"}）：${data.apiKeyPreview}。完整密钥不会显示。`)
                : t("No API key is stored for this provider.", "该服务商尚未保存 API Key。")}
            </span>
          </label>
          {data.source === "admin" && data.hasApiKey && <label className="field"><span>{t("Stored key", "已存储密钥")}</span>
            <span className="admin-switch-label"><input type="checkbox" checked={form.clearApiKey}
              onChange={event => setForm(current => current ? { ...current, clearApiKey: event.target.checked, apiKey: event.target.checked ? "" : current.apiKey } : current)} />
              {t("Remove the stored API key", "移除已保存的 API Key")}</span></label>}
          <label className="field full"><span>{t("Additional Headers", "附加请求头")}</span>
            <textarea className="admin-json" value={form.headersText} spellCheck={false} rows={4}
              placeholder='{"api-version": "2024-10-21"}'
              onChange={event => update("headersText", event.target.value)} />
            <span className="admin-field-note">{t("JSON object of safe header names and values. Authorization, Host, Cookie and forwarding headers are blocked. Request headers are never included in logs.",
              "由安全的请求头名称和值组成的 JSON 对象。Authorization、Host、Cookie 及转发类请求头会被阻止。请求头不会写入日志。")}</span></label>
        </div>
      </section>

      <section className="admin-form-section">
        <h3>{t("Endpoints", "接口地址")}</h3>
        <p>{t("Endpoint paths are joined to the Base URL. Full URLs, protocol-relative paths and private network destinations are rejected.", "接口路径会拼接到 Base URL。完整 URL、协议相对路径和私有网络目标都会被拒绝。")}</p>
        <div className="form-grid">
          {providerType === "main_ai" && <>
            <label className="field"><span>{t("Chat Endpoint", "对话接口")}</span>
              <input value={form.endpoints.chat ?? ""} placeholder="/chat/completions" onChange={event => updateEndpoint("chat", event.target.value)} /></label>
            <label className="field"><span>{t("Vision Endpoint", "视觉接口")}</span>
              <input value={form.endpoints.vision ?? ""} placeholder="/chat/completions" onChange={event => updateEndpoint("vision", event.target.value)} />
              <span className="admin-field-note">{t("Leave blank when this provider does not accept images.", "如果服务商不接受图片输入，请留空。")}</span></label>
          </>}
          {providerType === "embedding" && <>
            <label className="field"><span>{t("Embedding Endpoint", "Embedding 接口")}</span>
              <input value={form.endpoints.embedding ?? ""} placeholder="/embeddings" onChange={event => updateEndpoint("embedding", event.target.value)} /></label>
            <label className="field"><span>{t("Embedding Dimensions", "Embedding 维度")}</span>
              <input type="number" min={1} max={8192} step={1} value={form.embeddingDimensions}
                onChange={event => update("embeddingDimensions", event.target.value)} />
              <span className="admin-field-note">{t("Provider responses are validated against this dimension. Existing model vectors are never overwritten.", "服务商返回的向量会按该维度校验。已有模型向量不会被覆盖。")}</span></label>
          </>}
          {providerType === "image_generation" && <>
            <label className="field"><span>{t("Generation Endpoint", "生图接口")}</span>
              <input value={form.endpoints.imageGeneration ?? ""} placeholder="/images/generations" onChange={event => updateEndpoint("imageGeneration", event.target.value)} /></label>
            <label className="field"><span>{t("Edit Endpoint", "编辑接口")}</span>
              <input value={form.endpoints.imageEdit ?? ""} placeholder="/images/edits" onChange={event => updateEndpoint("imageEdit", event.target.value)} />
              <span className="admin-field-note">{t("Leave blank when image editing is not supported.", "不支持图片编辑时请留空。")}</span></label>
            <label className="field"><span>{t("Response Format", "响应格式")}</span>
              <select aria-label={t("Response Format", "响应格式")} value={form.imageResponseFormat} onChange={event => update("imageResponseFormat", event.target.value as "url" | "b64_json")}>
                <option value="url">{t("URL", "URL")}</option>
                <option value="b64_json">b64_json</option>
              </select></label>
            <label className="field"><span>{t("Default Image Size", "默认图片尺寸")}</span>
              <input value={form.defaultImageSize} placeholder="1024x1024" onChange={event => update("defaultImageSize", event.target.value)} /></label>
            <label className="field full"><span>{t("Supported Aspect Ratios", "支持的宽高比")}</span>
              <input value={form.aspectRatios} placeholder="1:1, 16:9, 9:16" onChange={event => update("aspectRatios", event.target.value)} />
              <span className="admin-field-note">{t("Comma-separated values such as 1:1, 16:9 or auto.", "使用逗号分隔，例如 1:1、16:9 或 auto。")}</span></label>
          </>}
        </div>
        <div className="admin-bordered">
          <div className="admin-kv"><span>{t("Provider capabilities from the current endpoints", "当前接口推导出的服务商能力")}</span>
            <span className="admin-model-caps">{previewCapabilities.length
              ? previewCapabilities.map(capability => <span key={capability} className="admin-badge neutral">{localize(capabilityLabels[capability])}</span>)
              : <span className="admin-muted">{t("None", "无")}</span>}</span></div>
        </div>
      </section>

      <div className="admin-form-actions">
        <button type="button" className="btn" disabled={!dirty || saving} onClick={() => { if (initialForm) { setForm(initialForm); setFormError(""); } }}>
          <RotateCcw size={15} />{t("Reset", "重置")}
        </button>
        <button type="submit" className="btn primary" disabled={!dirty || saving}><Save size={15} />{saving ? t("Saving…", "保存中…") : t("Save configuration", "保存配置")}</button>
      </div>
    </form>

    <section className="panel stack">
      <div className="admin-section-head">
        <div><h2>{t("Connection and capability tests", "连接与能力测试")}</h2>
          <p>{t("Tests use the saved configuration and server-side credentials. Requests may consume provider quota.", "测试使用已保存的配置和服务端凭据，可能会消耗服务商额度。")}</p></div>
        <FlaskConical size={20} />
      </div>
      {!testsAvailable ? <div className="admin-alert"><Info size={16} /><span>{data.source === "environment"
        ? t("Save this provider as a database-managed provider to enable tests.", "请先将该服务商保存为数据库配置，才能进行测试。")
        : t("Save the provider configuration so its default model exists, then tests will become available.", "请先保存服务商配置并生成默认模型，测试功能随后可用。")}</span></div>
        : <div className="admin-test-grid">
          <label className="field"><span>{t("Test model", "测试模型")}</span>
            <select value={testModelId} onChange={event => setTestModelId(event.target.value)}>
              {data.models.map(model => <option key={model.id} value={model.id}>
                {model.modelName}{model.isDefault ? ` · ${t("default", "默认")}` : ""}{model.enabled ? "" : ` · ${t("disabled", "已停用")}`}
              </option>)}
            </select>
            {dirty && <span className="admin-field-note">{t("Save or reset your configuration edits before testing.", "测试前请先保存或重置配置修改。")}</span>}
          </label>
          <div>
            <div className="admin-test-actions">
              {testKinds[providerType].map(kind => <button key={kind} type="button" className="btn small" disabled={dirty || testBusy !== null}
                onClick={() => void executeTest(kind)}>
                {testBusy === kind ? t("Testing…", "测试中…") : testLabel(kind, locale)}
              </button>)}
            </div>
            <div className="admin-field-note" style={{ marginTop: 8 }}>
              {t("Test Connection checks the provider's /models endpoint. Test Chat, Vision, Embedding and image requests make a real request to the selected model.",
                "测试连接会检查服务商的 /models 接口。测试对话、视觉、Embedding 和图片会向所选模型发起真实请求。")}
            </div>
          </div>
        </div>}
      <div className="admin-divider" />
      <div>
        <div className="admin-kv"><span>{t("Last provider test", "最近服务商测试")}</span><span><DateTime value={data.lastTestAt} /></span></div>
        <div className="admin-kv"><span>{t("Last error", "最近错误")}</span><span>{data.lastError || "—"}</span></div>
      </div>
      <ErrorNotice message={testError} />
      {testResult && <TestResult result={testResult} />}
      {confirmTest && <ConfirmDialog title={t("Real image request", "真实图片请求")} busy={testBusy !== null}
        confirmLabel={confirmTest === "image_edit" ? t("Run image edit test", "运行图片编辑测试") : t("Run image generation test", "运行生图测试")}
        onClose={() => setConfirmTest(null)}
        onConfirm={() => { const kind = confirmTest; setConfirmTest(null); void executeTest(kind, true); }}>
        <p>{t("This will send a real image request to the selected model. It may produce billable API usage from your provider. Continue?",
          "这会向所选模型发送真实的图片请求，可能会产生服务商费用。是否继续？")}</p>
      </ConfirmDialog>}
    </section>

    <section className="panel stack">
      <div className="admin-section-head">
        <div><h2>{t("Models", "模型")}</h2>
          <p>{t("Register models and their capabilities. Task routes can select any enabled model from this list.", "登记模型及其能力。任务路由可以从已启用的模型中选择。")}</p></div>
        <button type="button" className="btn small primary" disabled={data.source !== "admin" || dirty || saving}
          onClick={() => { setModelError(""); setModelDialog({ mode: "create" }); }}><Plus size={15} />{t("Add model", "添加模型")}</button>
      </div>
      {dirty && <div className="admin-field-note">{t("Save or reset provider changes before editing models.", "编辑模型前请先保存或重置服务商配置。")}</div>}
      {!data.models.length ? <div className="admin-alert"><Info size={16} /><span>{data.source === "admin"
        ? t("No model configurations were returned. Saving the provider creates its default model.", "未返回模型配置。保存服务商后会生成默认模型。")
        : t("Save this provider configuration to create its default model.", "保存服务商配置后会生成默认模型。")}</span></div>
        : <div className="admin-model-list">{data.models.map(model => <div key={model.id} className="admin-model-row">
          <div>
            <div className="admin-model-title"><span>{model.modelName}</span>
              {model.isDefault && <span className="admin-badge violet">{t("Default", "默认")}</span>}
              {!model.enabled && <span className="admin-badge danger">{t("Disabled", "已停用")}</span>}
              {model.displayName && <span className="admin-field-note">· {model.displayName}</span>}
            </div>
            <div className="admin-model-caps">{model.capabilities.map(capability =>
              <span key={capability} className="admin-badge neutral">{localize(capabilityLabels[capability])}</span>)}
            </div>
          </div>
          <div className="admin-model-actions">
            <button type="button" className="admin-icon-action" title={t("Edit model", "编辑模型")} aria-label={t("Edit model", "编辑模型")}
              disabled={dirty || saving} onClick={() => { setModelError(""); setModelDialog({ mode: "edit", model }); }}><Pencil size={16} /></button>
            <button type="button" className="admin-icon-action danger" title={t("Delete model", "删除模型")} aria-label={t("Delete model", "删除模型")}
              disabled={dirty || saving || model.isDefault} onClick={() => setModelToDelete(model)}><Trash2 size={16} /></button>
          </div>
        </div>)}</div>}
      <ErrorNotice message={modelError} />
    </section>

    {modelDialog && <ModelDialog providerType={providerType} model={modelDialog.mode === "edit" ? modelDialog.model : undefined}
      allowedCapabilities={data.capabilities} onClose={() => setModelDialog(null)}
      onSaved={async () => { setModelDialog(null); try { await refreshProvider(); toast(t("Model saved.", "模型已保存。")); } catch { /* the saved result still persists */ } }} />}
    {modelToDelete && <ConfirmDialog title={t("Delete model?", "删除模型？")} danger busy={saving}
      confirmLabel={t("Delete model", "删除模型")} onClose={() => setModelToDelete(null)} onConfirm={() => void deleteModel(modelToDelete)}>
      <p>{t(`Delete "${modelToDelete.modelName}"? The default model cannot be deleted, and a model used by a task route must be removed from that route first.`,
        `确认删除 "${modelToDelete.modelName}"？默认模型不能删除，被任务路由使用的模型必须先解除路由。`)}</p>
    </ConfirmDialog>}
  </div>;
}

function TestResult({ result }: { result: AiProviderTestResult }) {
  const { t, locale } = useAdmin();
  const label = result.test ? (locale === "zh" ? testLabels[result.test].zh : testLabels[result.test].en) : "";
  const status = result.status === "success" ? t("Success", "成功") : result.status === "not_supported" ? t("Not Supported", "不支持") : t("Failed", "失败");
  const tone = result.status === "success" ? "success" : result.status === "not_supported" ? "warning" : "danger";
  const toneClass = result.status === "success" ? "ok" : result.status === "not_supported" ? "unsupported" : "bad";
  return <div className={`admin-test-result ${toneClass}`}>
    <div className="between"><h3>{label}</h3><span className={`admin-badge ${tone}`}>{status}</span></div>
    <div className="admin-kv"><span>{t("HTTP status", "HTTP 状态")}</span><span>{result.httpStatus ?? "—"}</span></div>
    <div className="admin-kv"><span>{t("Response time", "响应时间")}</span><span>{formatDuration(result.latencyMs, locale)}</span></div>
    <div className="admin-kv"><span>{t("Model", "模型")}</span><span>{result.model || "—"}</span></div>
    <div className="admin-kv"><span>{t("Supported capabilities", "支持的能力")}</span><span>{result.capabilities.length
      ? result.capabilities.map(capability => localizeCapability(capability, locale)).join(", ") : "—"}</span></div>
    <div className="admin-kv"><span>{t("Last tested", "最近测试")}</span><span><DateTime value={result.testedAt} /></span></div>
    {result.error && <div className={`admin-alert ${result.status === "failed" ? "error" : ""}`}>{result.error}</div>}
  </div>;
}

function localizeCapability(capability: ModelCapability, locale: "en" | "zh") {
  return locale === "zh" ? capabilityLabels[capability].zh : capabilityLabels[capability].en;
}

function ModelDialog({ providerType, model, allowedCapabilities, onClose, onSaved }: {
  providerType: ProviderType;
  model?: AiModelDto;
  allowedCapabilities: ModelCapability[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t, locale, request } = useAdmin();
  const [modelName, setModelName] = useState(model?.modelName ?? "");
  const [displayName, setDisplayName] = useState(model?.displayName ?? "");
  const [capabilities, setCapabilities] = useState<ModelCapability[]>(model?.capabilities ?? []);
  const [enabled, setEnabled] = useState(model?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editing = !!model;
  const options = useMemo(() => [...new Set([...allowedCapabilities, ...(model?.capabilities ?? [])])], [allowedCapabilities, model]);
  const toggle = (capability: ModelCapability, checked: boolean) => {
    setCapabilities(current => checked ? [...new Set([...current, capability])] : current.filter(item => item !== capability));
    setError("");
  };
  async function submit() {
    setError("");
    if (!editing && !modelName.trim()) return setError(t("Enter a model name.", "请输入模型名称。"));
    if (!capabilities.length) return setError(t("Select at least one model capability.", "请至少选择一项模型能力。"));
    setBusy(true);
    try {
      if (editing) {
        await request(`ai/providers/${providerType}/models/${model!.id}`, { displayName: displayName.trim(), capabilities, enabled }, "PATCH");
      } else {
        await request(`ai/providers/${providerType}/models`, { modelName: modelName.trim(), displayName: displayName.trim(), capabilities, enabled }, "POST");
      }
      await onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("Could not save the model.", "无法保存模型。"));
    } finally { setBusy(false); }
  }
  return <Modal title={editing ? t("Edit model", "编辑模型") : t("Add model", "添加模型")} onClose={onClose}>
    <div className="stack">
      {error && <ErrorNotice message={error} />}
      <div className="admin-modal-grid">
        <label className="field"><span>{t("Model name", "模型名称")}</span>
          <input value={modelName} disabled={editing} maxLength={200} onChange={event => { setModelName(event.target.value); setError(""); }} /></label>
        <label className="field"><span>{t("Display name", "显示名称")}</span>
          <input value={displayName} maxLength={200} onChange={event => { setDisplayName(event.target.value); setError(""); }} /></label>
        <div className="field full"><span>{t("Capabilities", "模型能力")}</span>
          <div className="admin-check-grid">{options.map(capability => <label key={capability} className="admin-check">
            <input type="checkbox" checked={capabilities.includes(capability)}
              onChange={event => toggle(capability, event.target.checked)} />
            {locale === "zh" ? capabilityLabels[capability].zh : capabilityLabels[capability].en}
          </label>)}</div>
          <span className="admin-field-note">{t("Available capabilities come from the provider's configured endpoints. Selecting fewer capabilities is allowed.",
            "可选能力来自服务商已配置的接口。可以只选择其中一部分能力。")}</span>
        </div>
        <label className="field full"><span>{t("Model state", "模型状态")}</span>
          <span className="admin-switch-label"><input type="checkbox" checked={enabled} disabled={!!model?.isDefault}
            onChange={event => setEnabled(event.target.checked)} />{t("Enabled", "已启用")}</span>
          {model?.isDefault && <span className="admin-field-note">{t("The default model cannot be disabled. Change the provider default first.", "默认模型不能停用，请先更改服务商默认模型。")}</span>}
        </label>
      </div>
      <div className="actions end">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>{t("Cancel", "取消")}</button>
        <button type="button" className="btn primary" onClick={() => void submit()} disabled={busy}><Save size={15} />{busy ? t("Saving…", "保存中…") : t("Save model", "保存模型")}</button>
      </div>
    </div>
  </Modal>;
}
