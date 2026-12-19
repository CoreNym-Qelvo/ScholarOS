"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Info, RefreshCw, Route, Save } from "lucide-react";
import { Loading, PageHeader } from "@/components/ui";
import {
  capabilityLabels, providerTypeLabels, providerTypePaths, type AdminRouting, type AdminRoutingTask, type ModelCapability,
} from "@/lib/ai-admin";
import { useAdmin } from "./context";
import { ErrorNotice } from "./ui";

function initialSelection(tasks: AdminRoutingTask[]) {
  return Object.fromEntries(tasks.map(task => [task.key, task.selectedModelId ?? ""]));
}

export function AdminRoutingPage() {
  const { t, locale, request, toast } = useAdmin();
  const [data, setData] = useState<AdminRouting | null>(null);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setLoadError("");
    request<AdminRouting>("ai/routing")
      .then(result => {
        if (!live) return;
        setData(result);
        setSelection(initialSelection(result.tasks));
      })
      .catch((reason: unknown) => { if (live) setLoadError(reason instanceof Error ? reason.message : "Could not load model routing."); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [request, tick]);

  async function save(task: AdminRoutingTask, chosenValue?: string) {
    const chosen = chosenValue !== undefined ? chosenValue : (selection[task.key] ?? "");
    setRowErrors(current => ({ ...current, [task.key]: "" }));
    setSaving(task.key);
    try {
      const updated = chosen
        ? await request<AdminRouting>(`ai/routing/${task.key}`, { modelConfigId: chosen }, "PUT")
        : await request<AdminRouting>(`ai/routing/${task.key}`, undefined, "DELETE");
      const nextTask = updated.tasks.find(item => item.key === task.key);
      if (nextTask) {
        setData(current => current ? { ...current, tasks: current.tasks.map(item => item.key === task.key ? nextTask : item) } : current);
        setSelection(current => ({ ...current, [task.key]: nextTask.selectedModelId ?? "" }));
      }
      toast(t("Routing updated. Changes apply immediately to existing modules.", "路由已更新。修改会立即作用于现有模块。"));
    } catch (reason) {
      setRowErrors(current => ({ ...current, [task.key]: reason instanceof Error ? reason.message : t("Could not update this route.", "无法更新该路由。") }));
    } finally {
      setSaving(null);
    }
  }

  if (loading && !data) return <Loading />;
  return <div className="stack admin-stack">
    <PageHeader
      title={t("Model Routing", "模型路由")}
      subtitle={t("Choose the model and provider for every AI task. Unconfigured tasks use the provider default model. Changes require no code changes or restart.",
        "为每个 AI 任务选择模型和服务商。未单独配置的任务使用服务商默认模型。修改后无需修改代码或重启。")}
    >
      <button className="btn" onClick={() => setTick(value => value + 1)} disabled={loading}><RefreshCw size={15} />{t("Refresh", "刷新")}</button>
    </PageHeader>
    <ErrorNotice message={loadError} />
    {data && <div className="panel stack">
      <div className="admin-alert"><Info size={16} />
        <span>{t("A task can only use a model from its own provider type. The required capability is checked on save and again at runtime.",
          "任务只能使用其服务商类型下的模型。所需能力会在保存时和运行时再次校验。")}</span></div>
      <div className="admin-route-list">{data.tasks.map(task => {
        const provider = task.provider;
        const env = task.environment;
        const providerLabels = providerTypeLabels[task.providerType];
        const options = task.options;
        const chosen = selection[task.key] ?? "";
        const savedSelection = task.selectedModelId ?? "";
        const changed = chosen !== savedSelection;
        const chosenOption = options.find(option => option.id === chosen);
        const effective = chosenOption ?? options.find(option => option.id === task.defaultModelId);
        const effectiveMissing = effective && !effective.capabilities.includes(task.requiredCapability);
        const missingCapability = locale === "zh" ? capabilityLabels[task.requiredCapability].zh : capabilityLabels[task.requiredCapability].en;
        const providerHint = provider
          ? provider.displayName
          : env ? t(`Environment fallback · ${env.modelName}`, `环境变量回退 · ${env.modelName}`) : t("Not configured", "未配置");
        const optionsDisabled = !provider || !provider.enabled || options.length === 0;
        const effectiveDisabled = chosenOption ? !chosenOption.enabled : true;
        return <div key={task.key} className="admin-route-row">
          <div>
            <div className="row between"><strong>{locale === "zh" ? task.zh : task.en}</strong>
              <span className={`admin-badge ${task.selectedModelId ? "violet" : "neutral"}`}>{task.selectedModelId ? t("Custom", "自定义") : t("Default", "默认")}</span></div>
            <div className="admin-route-desc">{locale === "zh" ? task.descriptionZh : task.descriptionEn}</div>
            <div className="admin-model-caps"><span className="admin-badge neutral">{t("Requires", "需要")}: {missingCapability}</span></div>
          </div>
          <div>
            {provider ? <Link href={`/admin/ai/${providerTypePaths[task.providerType]}`} className="admin-user-link">{providerHint}</Link>
              : <span>{providerHint}</span>}
            <div className="admin-field-note">{provider ? (provider.enabled ? t("Database provider", "数据库服务商") : t("Provider disabled", "服务商已停用"))
              : env ? t("No database provider configured", "尚未配置数据库服务商") : t("Configure this provider first", "请先配置该服务商")}</div>
          </div>
          <div className="field">
            <select value={chosen} disabled={optionsDisabled || saving === task.key}
              onChange={event => { const value = event.target.value; setSelection(current => ({ ...current, [task.key]: value })); setRowErrors(current => ({ ...current, [task.key]: "" })); }}>
              <option value="">{t(`Provider default${task.defaultModelName ? ` (${task.defaultModelName})` : ""}`, `服务商默认${task.defaultModelName ? `（${task.defaultModelName}）` : ""}`)}</option>
              {options.map(option => {
                const missing = !option.capabilities.includes(task.requiredCapability);
                return <option key={option.id} value={option.id} disabled={!option.enabled}>
                  {option.modelName}{option.isDefault ? ` · ${t("default", "默认")}` : ""}{missing ? ` · ${t("missing", "缺少")} ${requiredCapabilityLabel(task.requiredCapability, locale)}` : ""}{option.enabled ? "" : ` · ${t("disabled", "已停用")}`}
                </option>;
              })}
            </select>
            {!provider && env && <span className="admin-field-note">{t("Using the server environment fallback. Save a database provider to enable per-task routing.",
              "当前使用服务器环境变量回退。保存数据库服务商后才能使用任务级路由。")}</span>}
            {!provider && !env && <span className="admin-field-note">{t("No provider is configured for this task. ", "该任务尚未配置服务商。")}<Link className="admin-action-link" href={`/admin/ai/${providerTypePaths[task.providerType]}`}>{t("Open provider", "打开服务商")}</Link></span>}
            {provider && !provider.enabled && <span className="admin-field-note">{t("Enable the provider before saving a route.", "请先启用服务商后再保存路由。")}</span>}
            {!chosen && effectiveMissing && <span className="admin-field-note">{t(`The default model does not support ${missingCapability}. Select a compatible model.`,
              `默认模型不支持 ${missingCapability}，请选择兼容的模型。`)}</span>}
            {chosen && effectiveDisabled && <span className="admin-field-note">{t("The selected model is disabled or unavailable.", "所选模型已停用或不可用。")}</span>}
            {chosen && chosenOption && !chosenOption.capabilities.includes(task.requiredCapability) && <span className="admin-field-note">{t(`The selected model does not support ${missingCapability}.`,
              `所选模型不支持 ${missingCapability}。`)}</span>}
          </div>
          <div className="admin-route-actions">
            <button className="btn small primary" type="button" disabled={!changed || saving !== null || optionsDisabled}
              onClick={() => void save(task)}><Save size={14} />{saving === task.key ? t("Saving…", "保存中…") : t("Save", "保存")}</button>
            <button className="btn small" type="button" disabled={!task.selectedModelId || saving !== null}
              onClick={() => void save(task, "")}>{t("Use default", "使用默认")}</button>
          </div>
          {rowErrors[task.key] && <div className="admin-route-warning"><div className="admin-alert error" role="alert">{rowErrors[task.key]}</div></div>}
        </div>;
      })}</div>
    </div>}
    {!data && !loading && <div><button className="btn" onClick={() => setTick(value => value + 1)}><Route size={15} />{t("Retry", "重试")}</button></div>}
    <div className="admin-field-note">{t("Effective provider status and model availability are loaded from the Admin Panel configuration. \"Use default\" clears the explicit task route.",
      "实际服务商与模型状态来自管理后台配置。“使用默认”会清除该任务的自定义路由。")}</div>
  </div>;
}

function requiredCapabilityLabel(capability: ModelCapability, locale: "en" | "zh") {
  return locale === "zh" ? capabilityLabels[capability].zh : capabilityLabels[capability].en;
}
