"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Activity, Bot, Database, Image as ImageIcon, RefreshCw, Sparkles, UsersRound } from "lucide-react";
import { PageHeader, Loading } from "@/components/ui";
import { providerTypeLabels, type AdminOverview, type AiProviderSummary } from "@/lib/ai-admin";
import { useAdmin } from "./context";
import { DateTime, ErrorNotice, formatDuration, formatNumber, Percent } from "./ui";

export function AdminOverviewPage() {
  const { t, locale, request } = useAdmin();
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    request<AdminOverview>("overview")
      .then(result => { if (live) setData(result); })
      .catch((reason: unknown) => { if (live) setError(reason instanceof Error ? reason.message : t("Could not load the overview.", "无法加载概览。")); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [request, t, tick]);

  if (loading && !data) return <Loading />;
  return <div className="stack admin-stack">
    <PageHeader
      title={t("Admin Overview", "管理概览")}
      subtitle={t("Platform health, accounts and AI usage from live data.", "来自实时数据的平台状态、用户与 AI 使用情况。")}
    >
      <button className="btn" onClick={() => setTick(value => value + 1)} disabled={loading}>
        <RefreshCw size={15} />{t("Refresh", "刷新")}
      </button>
    </PageHeader>
    <ErrorNotice message={error} />
    {data && <>
      <div className="admin-stat-grid" aria-label={t("Platform statistics", "平台统计")}>
        <Stat label={t("Total Users", "用户总数")} value={formatNumber(data.stats.totalUsers, locale)} hint={t("Registered accounts", "已注册账户")} icon={<UsersRound size={16} />} />
        <Stat label={t("Active Users", "活跃用户")} value={formatNumber(data.stats.activeUsers, locale)}
          hint={t(`Active in the last ${data.stats.activeWindowDays} days`, `最近 ${data.stats.activeWindowDays} 天活跃`)} icon={<Activity size={16} />} />
        <Stat label={t("New Users", "新增用户")} value={formatNumber(data.stats.newUsers, locale)}
          hint={t(`Registered in the last ${data.stats.activeWindowDays} days`, `最近 ${data.stats.activeWindowDays} 天注册`)} icon={<UsersRound size={16} />} />
        <Stat label={t("Total Courses", "课程总数")} value={formatNumber(data.stats.totalCourses, locale)} hint={t("Across all users", "所有用户")} icon={<Database size={16} />} />
        <Link href="/admin/ai/usage" className="admin-stat-link">
          <Stat label={t("Total AI Requests", "AI 请求总数")} value={formatNumber(data.stats.totalAiRequests, locale)}
            hint={t("Successful and failed", "包含成功与失败")} icon={<Bot size={16} />} />
        </Link>
        <Stat label={t("AI Success Rate", "AI 成功率")} value={<Percent value={data.stats.aiSuccessRate} locale={locale} />}
          hint={`${formatNumber(data.stats.successfulAiRequests, locale)} ${t("successful", "成功")} · ${formatNumber(data.stats.failedAiRequests, locale)} ${t("failed", "失败")}`}
          icon={<Sparkles size={16} />} />
        <Stat label={t("Total Token Usage", "Token 使用总量")} value={formatNumber(data.stats.totalTokens, locale)}
          hint={t("When reported by the provider", "服务商返回的用量")} icon={<Bot size={16} />} />
        <Stat label={t("Average Response Time", "平均响应时间")} value={formatDuration(data.stats.averageResponseMs, locale)}
          hint={t("Across recorded AI requests", "所有记录的 AI 请求")} icon={<Activity size={16} />} />
      </div>

      <section className="stack">
        <div className="admin-section-head">
          <div><h2>{t("Service Status", "服务状态")}</h2>
            <p>{t("Configuration and connection state for every platform service.", "各平台服务的配置与连接状态。")}</p></div>
        </div>
        <div className="admin-service-grid">
          {(["main_ai", "embedding", "image_generation"] as const).map(type => {
            const provider = data.providers.find(item => item.providerType === type);
            return <ProviderService key={type} type={type} provider={provider} />;
          })}
          <ServiceCard
            title={t("Database", "数据库")}
            icon={<Database size={17} />}
            badges={<>
              <span className={`admin-badge ${data.database.connected ? "success" : "danger"}`}>{data.database.connected ? t("Connected", "已连接") : t("Disconnected", "未连接")}</span>
              <span className="admin-badge neutral">{data.database.engine === "sqlite" ? "SQLite" : "PostgreSQL"} · {data.database.mode === "local" ? t("Local", "本地") : t("Cloud", "云端")}</span>
            </>}
            detail={<>
              <div className="admin-kv"><span>{t("Latency", "延迟")}</span><span>{formatDuration(data.database.latencyMs, locale)}</span></div>
              <div className="admin-kv"><span>{t("Last checked", "最近检查")}</span><span><DateTime value={data.database.checkedAt} /></span></div>
              {data.database.error && <div className="admin-alert error">{data.database.error}</div>}
            </>}
          />
          <ServiceCard
            title={t("Supabase Auth & RLS", "Supabase Auth 与 RLS")}
            icon={<Sparkles size={17} />}
            badges={<>
              <span className={`admin-badge ${data.supabase.configured ? "success" : "neutral"}`}>{data.supabase.configured ? t("Enabled", "已启用") : t("Disabled", "未启用")}</span>
              <span className={`admin-badge ${data.supabase.connected ? "success" : "danger"}`}>{data.supabase.connected ? t("Connected", "已连接") : t("Disconnected", "未连接")}</span>
            </>}
            detail={<>
              <div className="admin-kv"><span>{t("Status", "状态")}</span><span>{data.supabase.message || "—"}</span></div>
              <div className="admin-kv"><span>{t("Last checked", "最近检查")}</span><span><DateTime value={data.supabase.checkedAt} /></span></div>
            </>}
          />
        </div>
      </section>
    </>}
  </div>;
}

function Stat({ label, value, hint, icon }: { label: string; value: React.ReactNode; hint: string; icon?: React.ReactNode }) {
  return <div className="panel admin-stat">
    <div className="admin-stat-label">{icon}{label}</div>
    <div className="admin-stat-value">{value}</div>
    <div className="admin-stat-hint">{hint}</div>
  </div>;
}

function ProviderService({ type, provider }: { type: "main_ai" | "embedding" | "image_generation"; provider?: AiProviderSummary }) {
  const { t, locale } = useAdmin();
  const source = provider?.source ?? "none";
  const label = locale === "zh" ? providerTypeLabels[type].zh : providerTypeLabels[type].en;
  const icons = { main_ai: <Bot size={17} />, embedding: <Sparkles size={17} />, image_generation: <ImageIcon size={17} /> };
  return <ServiceCard
    title={label}
    icon={icons[type]}
    badges={<>
      <span className={`admin-badge ${provider?.enabled ? "success" : "neutral"}`}>{provider?.enabled ? t("Enabled", "已启用") : t("Disabled", "已停用")}</span>
      {source === "admin"
        ? <span className={`admin-badge ${provider?.connected ? "success" : "danger"}`}>{provider?.connected ? t("Connected", "已连接") : t("Disconnected", "未连接")}</span>
        : <span className="admin-badge warning">{source === "environment" ? t("Environment fallback", "环境变量回退") : t("Not configured", "未配置")}</span>}
    </>}
    detail={<>
      <div className="admin-service-source">
        {source === "admin" ? t("Managed in Admin Panel", "由管理后台配置")
          : source === "environment" ? t("Using server environment variables until a provider is saved", "在保存服务商前使用服务器环境变量")
            : t("Configure this provider in AI Management", "请在 AI 管理中配置服务商")}
      </div>
      {source === "admin" && provider?.displayName && <div className="admin-kv"><span>{t("Provider name", "服务商名称")}</span><span>{provider.displayName}</span></div>}
      <div className="admin-kv"><span>{t("Default model", "默认模型")}</span><span>{provider?.modelName || "—"}</span></div>
      <div className="admin-kv"><span>{t("Last connection test", "最近连接测试")}</span><span><DateTime value={provider?.lastTestAt} /></span></div>
      <div className="admin-kv"><span>{t("Last error", "最近错误")}</span><span>{provider?.lastError || "—"}</span></div>
    </>}
  />;
}

function ServiceCard({ title, icon, badges, detail }: { title: React.ReactNode; icon: React.ReactNode; badges: React.ReactNode; detail: React.ReactNode }) {
  return <div className="panel admin-service">
    <div className="admin-service-head"><h3><span className="admin-service-title">{icon}{title}</span></h3><div className="admin-method-row">{badges}</div></div>
    <div className="admin-service-detail">{detail}</div>
  </div>;
}
