"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Save } from "lucide-react";
import { Loading, PageHeader } from "@/components/ui";
import { defaultSystemSettings, systemSettingLabels, type SystemSettings } from "@/lib/ai-admin";
import { useAdmin } from "./context";
import { ErrorNotice } from "./ui";

export function AdminSettingsPage() {
  const { t, locale, request, toast } = useAdmin();
  const [settings, setSettings] = useState<SystemSettings>(defaultSystemSettings);
  const [initial, setInitial] = useState<SystemSettings>(defaultSystemSettings);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [tick, setTick] = useState(0);
  const dirty = JSON.stringify(settings) !== JSON.stringify(initial);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setLoadError("");
    request<{ settings: SystemSettings }>("settings")
      .then(result => {
        if (!live) return;
        setSettings(result.settings);
        setInitial(result.settings);
      })
      .catch((reason: unknown) => { if (live) setLoadError(reason instanceof Error ? reason.message : "Could not load settings."); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [request, tick]);

  async function save() {
    setFormError("");
    if (!Number.isInteger(settings.ai_test_rate_limit_per_minute) || settings.ai_test_rate_limit_per_minute < 1 || settings.ai_test_rate_limit_per_minute > 120) {
      setFormError(t("Provider tests per minute must be between 1 and 120.", "每分钟服务商测试次数必须在 1 到 120 之间。"));
      return;
    }
    setSaving(true);
    try {
      const result = await request<{ settings: SystemSettings }>("settings", {
        ai_features_enabled: settings.ai_features_enabled,
        ai_provider_tests_enabled: settings.ai_provider_tests_enabled,
        ai_test_rate_limit_per_minute: settings.ai_test_rate_limit_per_minute,
      }, "PATCH");
      setSettings(result.settings);
      setInitial(result.settings);
      toast(t("Settings saved.", "设置已保存。"));
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : t("Could not save settings.", "无法保存设置。"));
    } finally { setSaving(false); }
  }

  if (loading && !dirty) return <Loading />;
  return <div className="stack admin-stack">
    <PageHeader
      title={t("General Settings", "通用设置")}
      subtitle={t("Controls that affect AI behavior across the whole platform. Every change is recorded in the audit log.",
        "影响整个平台 AI 行为的控制项。每次修改都会记录到审计日志。")}
    >
      <button className="btn" onClick={() => setTick(value => value + 1)} disabled={loading || saving}><RefreshCw size={15} />{t("Refresh", "刷新")}</button>
    </PageHeader>
    <ErrorNotice message={loadError} />
    <form className="panel stack" onSubmit={event => { event.preventDefault(); void save(); }}>
      {formError && <ErrorNotice message={formError} />}
      <div className="admin-setting-row">
        <div>
          <h3>{locale === "zh" ? systemSettingLabels.ai_features_enabled.zh : systemSettingLabels.ai_features_enabled.en}</h3>
          <p>{locale === "zh" ? systemSettingLabels.ai_features_enabled.descriptionZh : systemSettingLabels.ai_features_enabled.descriptionEn}</p>
          <p>{t("Provider configuration and admin tests remain available while AI features are disabled.", "关闭 AI 功能后，服务商配置和管理员测试仍可使用。")}</p>
        </div>
        <label className="admin-switch-label"><input type="checkbox" checked={settings.ai_features_enabled}
          onChange={event => { setSettings({ ...settings, ai_features_enabled: event.target.checked }); setFormError(""); }} />
          {t("Enabled", "已启用")}</label>
      </div>
      <div className="admin-setting-row">
        <div>
          <h3>{locale === "zh" ? systemSettingLabels.ai_provider_tests_enabled.zh : systemSettingLabels.ai_provider_tests_enabled.en}</h3>
          <p>{locale === "zh" ? systemSettingLabels.ai_provider_tests_enabled.descriptionZh : systemSettingLabels.ai_provider_tests_enabled.descriptionEn}</p>
        </div>
        <label className="admin-switch-label"><input type="checkbox" checked={settings.ai_provider_tests_enabled}
          onChange={event => { setSettings({ ...settings, ai_provider_tests_enabled: event.target.checked }); setFormError(""); }} />
          {t("Allowed", "允许")}</label>
      </div>
      <div className="admin-setting-row">
        <div>
          <h3>{locale === "zh" ? systemSettingLabels.ai_test_rate_limit_per_minute.zh : systemSettingLabels.ai_test_rate_limit_per_minute.en}</h3>
          <p>{locale === "zh" ? systemSettingLabels.ai_test_rate_limit_per_minute.descriptionZh : systemSettingLabels.ai_test_rate_limit_per_minute.descriptionEn}</p>
          <p>{t("The limit applies per provider and uses recent tracked provider-test requests.", "该限制按服务商分别计算，并基于最近记录的测试请求。")}</p>
        </div>
        <label className="field"><span>{t("Tests per minute", "每分钟测试次数")}</span>
          <input type="number" min={1} max={120} step={1} value={settings.ai_test_rate_limit_per_minute}
            onChange={event => { setSettings({ ...settings, ai_test_rate_limit_per_minute: Number(event.target.value) }); setFormError(""); }} /></label>
      </div>
      <div className="admin-alert"><span>{t("Changes take effect immediately for the next request. Disabling AI features does not delete any data.",
        "修改会对下一次请求立即生效。关闭 AI 功能不会删除任何数据。")}</span></div>
      <div className="admin-form-actions">
        <button type="button" className="btn" disabled={!dirty || saving} onClick={() => { setSettings(initial); setFormError(""); }}><RefreshCw size={15} />{t("Reset", "重置")}</button>
        <button type="submit" className="btn primary" disabled={!dirty || saving}><Save size={15} />{saving ? t("Saving…", "保存中…") : t("Save settings", "保存设置")}</button>
      </div>
    </form>
    <div className="panel stack">
      <h2>{t("Related administration", "相关管理")}</h2>
      <p className="admin-note">{t("Role changes and account disabling are managed in User Management. Provider keys, models and task routing are managed under AI Management.",
        "角色更改与账户停用在用户管理中操作。服务商密钥、模型与任务路由在 AI 管理中配置。")}</p>
      <div className="actions">
        <a className="btn small" href="/admin/users">{t("User Management", "用户管理")}</a>
        <a className="btn small" href="/admin/ai/main-provider">{t("Main AI Provider", "主 AI 服务商")}</a>
        <a className="btn small" href="/admin/ai/model-routing">{t("Model Routing", "模型路由")}</a>
        <a className="btn small" href="/admin/ai/usage">{t("API Usage", "API 使用统计")}</a>
      </div>
    </div>
  </div>;
}
