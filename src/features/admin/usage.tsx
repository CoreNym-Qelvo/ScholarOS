"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, FilterX, RefreshCw, Search } from "lucide-react";
import { PageHeader, Loading, Empty } from "@/components/ui";
import { aiTaskDefinitions, labelForTask, type AiUsageResult } from "@/lib/ai-admin";
import { useAdmin } from "./context";
import { DateTime, ErrorNotice, formatDuration, formatNumber, Percent } from "./ui";

type Draft = { from: string; to: string; provider: string; model: string; task: string; pageSize: number };
const initial: Draft = { from: "", to: "", provider: "", model: "", task: "", pageSize: 20 };

export function AdminUsagePage() {
  const { t, locale, request } = useAdmin();
  const [draft, setDraft] = useState<Draft>(initial);
  const [applied, setApplied] = useState<Draft>(initial);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AiUsageResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  const params = useMemo(() => {
    const query = new URLSearchParams();
    if (applied.from) query.set("from", applied.from);
    if (applied.to) query.set("to", applied.to);
    if (applied.provider) query.set("provider", applied.provider);
    if (applied.model) query.set("model", applied.model);
    if (applied.task) query.set("task", applied.task);
    query.set("page", String(page));
    query.set("pageSize", String(applied.pageSize));
    return query.toString();
  }, [applied, page]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    request<AiUsageResult>(`ai/usage?${params}`)
      .then(result => { if (live) setData(result); })
      .catch((reason: unknown) => { if (live) setError(reason instanceof Error ? reason.message : "Could not load AI usage."); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [params, request, tick]);

  const apply = () => { setPage(1); setApplied({ ...draft }); setTick(value => value + 1); };
  const clear = () => { setDraft(initial); setApplied(initial); setPage(1); setTick(value => value + 1); };
  const options = data?.options;

  return <div className="stack admin-stack">
    <PageHeader
      title={t("AI Usage", "API 使用统计")}
      subtitle={t("Requests, failures, latency and tokens by provider, model and task. Only call metadata is stored — never prompts, materials or API keys.",
        "按服务商、模型和任务查看请求、失败、延迟和 Token。仅记录调用元数据，不保存提示词、资料内容或 API Key。")}
    >
      <button className="btn" onClick={() => setTick(value => value + 1)} disabled={loading}><RefreshCw size={15} />{t("Refresh", "刷新")}</button>
    </PageHeader>
    <ErrorNotice message={error} />
    <form className="panel admin-filters" onSubmit={event => { event.preventDefault(); apply(); }}>
      <div className="admin-filter-grid">
        <label className="field"><span>{t("From", "开始日期")}</span>
          <input type="date" value={draft.from} max={draft.to || undefined} onChange={event => setDraft({ ...draft, from: event.target.value })} /></label>
        <label className="field"><span>{t("To", "结束日期")}</span>
          <input type="date" value={draft.to} min={draft.from || undefined} onChange={event => setDraft({ ...draft, to: event.target.value })} /></label>
        <label className="field"><span>{t("Provider", "服务商")}</span>
          <select value={draft.provider} onChange={event => setDraft({ ...draft, provider: event.target.value })}>
            <option value="">{t("All providers", "全部服务商")}</option>
            {options?.providers.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select></label>
        <label className="field"><span>{t("Model", "模型")}</span>
          <select value={draft.model} onChange={event => setDraft({ ...draft, model: event.target.value })}>
            <option value="">{t("All models", "全部模型")}</option>
            {options?.models.map(model => <option key={model} value={model}>{model}</option>)}
          </select></label>
        <label className="field"><span>{t("AI task", "AI 任务")}</span>
          <select value={draft.task} onChange={event => setDraft({ ...draft, task: event.target.value })}>
            <option value="">{t("All tasks", "全部任务")}</option>
            {options?.tasks.map(task => <option key={task} value={task}>{labelForTask(task, locale)}</option>)}
          </select></label>
        <label className="field"><span>{t("Per page", "每页数量")}</span>
          <select value={draft.pageSize} onChange={event => setDraft({ ...draft, pageSize: Number(event.target.value) })}>
            <option value={10}>10</option><option value={20}>20</option><option value={50}>50</option><option value={100}>100</option>
          </select></label>
      </div>
      <div className="admin-filter-actions">
        <span className="admin-note">{data ? t(`${data.logs.total} matching request${data.logs.total === 1 ? "" : "s"}`, `${data.logs.total} 条匹配请求`) : ""}</span>
        <div className="actions">
          <button className="btn" type="button" onClick={clear}><FilterX size={15} />{t("Clear filters", "清除筛选")}</button>
          <button className="btn primary" type="submit"><Search size={15} />{t("Apply filters", "应用筛选")}</button>
        </div>
      </div>
    </form>

    {loading && !data ? <Loading /> : data && <>
      <div className="admin-stat-grid admin-stat-grid-three">
        <Stat label={t("Total Requests", "请求总数")} value={formatNumber(data.totals.requests, locale)} />
        <Stat label={t("Successful", "成功请求")} value={formatNumber(data.totals.success, locale)} />
        <Stat label={t("Failed", "失败请求")} value={formatNumber(data.totals.failed, locale)} />
        <Stat label={t("Success Rate", "成功率")} value={<Percent value={data.totals.successRate} locale={locale} />} />
        <Stat label={t("Average Latency", "平均延迟")} value={formatDuration(data.totals.averageLatencyMs, locale)} />
        <Stat label={t("Token Usage", "Token 使用量")} value={formatNumber(data.totals.tokens, locale)} />
      </div>

      <div className="admin-breakdown-grid">
        <section className="panel stack">
          <div className="admin-section-head"><div><h2>{t("Provider Usage", "服务商使用情况")}</h2>
            <p>{t("Filtered request totals by provider.", "按服务商统计的筛选结果。")}</p></div></div>
          {data.providers.length ? <div className="admin-table-wrap"><table className="admin-data-table compact">
            <thead><tr><th>{t("Provider", "服务商")}</th><th>{t("Requests", "请求")}</th><th>{t("Success", "成功")}</th><th>{t("Failed", "失败")}</th><th>{t("Tokens", "Token")}</th><th>{t("Avg. latency", "平均延迟")}</th></tr></thead>
            <tbody>{data.providers.map(provider => <tr key={`${provider.providerId ?? "env"}-${provider.providerType}`}>
              <td>{provider.providerLabel}</td><td>{formatNumber(provider.requests, locale)}</td><td>{formatNumber(provider.success, locale)}</td>
              <td>{formatNumber(provider.failed, locale)}</td><td>{formatNumber(provider.tokens, locale)}</td>
              <td>{formatDuration(provider.averageLatencyMs, locale)}</td>
            </tr>)}</tbody>
          </table></div> : <Empty title={t("No provider usage", "暂无服务商使用数据")} description={t("No requests match these filters.", "没有符合筛选条件的请求。")} />}
        </section>
        <section className="panel stack">
          <div className="admin-section-head"><div><h2>{t("Model Usage", "模型使用情况")}</h2>
            <p>{t("Filtered request totals by model.", "按模型统计的筛选结果。")}</p></div></div>
          {data.models.length ? <div className="admin-table-wrap"><table className="admin-data-table compact">
            <thead><tr><th>{t("Model", "模型")}</th><th>{t("Provider", "服务商")}</th><th>{t("Requests", "请求")}</th><th>{t("Tokens", "Token")}</th><th>{t("Avg. latency", "平均延迟")}</th></tr></thead>
            <tbody>{data.models.map(model => <tr key={`${model.providerId ?? "env"}-${model.providerType}-${model.modelName}`}>
              <td>{model.modelName || "—"}</td><td>{model.providerLabel}</td><td>{formatNumber(model.requests, locale)}</td>
              <td>{formatNumber(model.tokens, locale)}</td><td>{formatDuration(model.averageLatencyMs, locale)}</td>
            </tr>)}</tbody>
          </table></div> : <Empty title={t("No model usage", "暂无模型使用数据")} description={t("No requests match these filters.", "没有符合筛选条件的请求。")} />}
        </section>
      </div>

      <section className="panel stack">
        <div className="admin-section-head"><div><h2>{t("Task Usage", "任务使用情况")}</h2>
          <p>{t("Requests by AI task. Admin provider tests are included in the total.", "按 AI 任务统计。总请求数包含管理员的服务商测试。")}</p></div></div>
        {data.tasks.length ? <div className="admin-table-wrap"><table className="admin-data-table compact">
          <thead><tr><th>{t("AI task", "AI 任务")}</th><th>{t("Requests", "请求")}</th><th>{t("Success", "成功")}</th><th>{t("Failed", "失败")}</th><th>{t("Tokens", "Token")}</th><th>{t("Avg. latency", "平均延迟")}</th></tr></thead>
          <tbody>{data.tasks.map(task => <tr key={task.task}>
            <td>{labelForTask(task.task, locale)}</td><td>{formatNumber(task.requests, locale)}</td><td>{formatNumber(task.success, locale)}</td>
            <td>{formatNumber(task.failed, locale)}</td><td>{formatNumber(task.tokens, locale)}</td><td>{formatDuration(task.averageLatencyMs, locale)}</td>
          </tr>)}</tbody>
        </table></div> : <Empty title={t("No task usage", "暂无任务使用数据")} description={t("No requests match these filters.", "没有符合筛选条件的请求。")} />}
      </section>

      <section className="panel admin-table-panel">
        <div className="admin-section-head" style={{ padding: "18px 18px 0" }}><div><h2>{t("Request log", "请求日志")}</h2>
          <p>{t("Only provider, model, task, status, latency and token metadata are stored. No private content or API key is logged.", "仅保存服务商、模型、任务、状态、延迟和 Token 元数据。不会记录私人内容或 API Key。")}</p></div></div>
        {data.logs.items.length ? <>
          <div className="admin-table-wrap"><table className="admin-data-table">
            <thead><tr>
              <th>{t("Time", "时间")}</th><th>{t("User ID", "用户 ID")}</th><th>{t("Provider", "服务商")}</th><th>{t("Model", "模型")}</th>
              <th>{t("AI task", "AI 任务")}</th><th>{t("Status", "状态")}</th><th>{t("HTTP", "HTTP")}</th><th>{t("Latency", "延迟")}</th>
              <th>{t("Tokens", "Token")}</th><th>{t("Error code", "错误代码")}</th>
            </tr></thead>
            <tbody>{data.logs.items.map(entry => <tr key={entry.id}>
              <td><DateTime value={entry.createdAt} /></td>
              <td><code className="admin-id" title={entry.userId}>{entry.userId}</code></td>
              <td>{entry.providerLabel}</td>
              <td className="admin-wrap">{entry.modelName}</td>
              <td>{labelForTask(entry.task, locale)}</td>
              <td><span className={`admin-badge ${entry.status === "success" ? "success" : "danger"}`}>{entry.status === "success" ? t("Success", "成功") : t("Failed", "失败")}</span></td>
              <td>{entry.httpStatus ?? "—"}</td>
              <td>{formatDuration(entry.latencyMs, locale)}</td>
              <td>{entry.totalTokens == null ? "—" : formatNumber(entry.totalTokens, locale)}</td>
              <td className="admin-wrap" title={entry.errorMessage ?? undefined}>{entry.errorCode || "—"}</td>
            </tr>)}</tbody>
          </table></div>
          <Pagination data={data} loading={loading} onPage={value => { setPage(value); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
        </> : <div className="admin-filter-empty"><Empty title={t("No requests", "暂无请求")} description={t("AI requests will appear here after they are made.", "发起 AI 请求后会在这里显示。")} /></div>}
      </section>
    </>}
  </div>;
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="panel admin-stat"><div className="admin-stat-label">{label}</div><div className="admin-stat-value small">{value}</div></div>;
}

function Pagination({ data, loading, onPage }: { data: AiUsageResult; loading: boolean; onPage: (page: number) => void }) {
  const { t } = useAdmin();
  return <div className="admin-pagination">
    <span>{t(`Page ${data.logs.page} of ${data.logs.pages} · ${data.logs.total} requests`, `第 ${data.logs.page} / ${data.logs.pages} 页 · 共 ${data.logs.total} 条请求`)}</span>
    <div className="actions">
      <button className="btn small" onClick={() => onPage(data.logs.page - 1)} disabled={loading || data.logs.page <= 1}><ChevronLeft size={15} />{t("Previous", "上一页")}</button>
      <button className="btn small" onClick={() => onPage(data.logs.page + 1)} disabled={loading || data.logs.page >= data.logs.pages}>{t("Next", "下一页")}<ChevronRight size={15} /></button>
    </div>
  </div>;
}
