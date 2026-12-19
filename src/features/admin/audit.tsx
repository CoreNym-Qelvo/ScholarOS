"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, FilterX, RefreshCw, ScrollText, Search } from "lucide-react";
import { Empty, Loading, PageHeader } from "@/components/ui";
import type { AdminAuditLogResult } from "@/lib/ai-admin";
import { useAdmin } from "./context";
import { DateTime, ErrorNotice } from "./ui";

const actionLabels: Record<string, { en: string; zh: string }> = {
  "admin.bootstrap": { en: "Initial administrator created", zh: "创建初始管理员" },
  "user.update": { en: "User role or status updated", zh: "用户角色或状态更新" },
  "ai.provider.update": { en: "AI provider configuration updated", zh: "AI 服务商配置更新" },
  "ai.provider.delete": { en: "AI provider configuration deleted", zh: "删除 AI 服务商配置" },
  "ai.provider.test": { en: "AI provider test executed", zh: "执行 AI 服务商测试" },
  "ai.model.create": { en: "AI model added", zh: "添加 AI 模型" },
  "ai.model.update": { en: "AI model updated", zh: "更新 AI 模型" },
  "ai.model.delete": { en: "AI model deleted", zh: "删除 AI 模型" },
  "ai.route.update": { en: "AI task route updated", zh: "更新 AI 任务路由" },
  "ai.route.reset": { en: "AI task route reset to default", zh: "AI 任务路由恢复默认" },
  "settings.update": { en: "General settings updated", zh: "通用设置更新" },
};

type Draft = { action: string; pageSize: number };
const initial: Draft = { action: "", pageSize: 20 };

export function AdminAuditPage() {
  const { t, locale, request } = useAdmin();
  const [draft, setDraft] = useState<Draft>(initial);
  const [applied, setApplied] = useState<Draft>(initial);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AdminAuditLogResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  const params = useMemo(() => {
    const query = new URLSearchParams();
    if (applied.action) query.set("action", applied.action);
    query.set("page", String(page));
    query.set("pageSize", String(applied.pageSize));
    return query.toString();
  }, [applied, page]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    request<AdminAuditLogResult>(`audit-logs?${params}`)
      .then(result => { if (live) setData(result); })
      .catch((reason: unknown) => { if (live) setError(reason instanceof Error ? reason.message : "Could not load audit logs."); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [params, request, tick]);

  const apply = () => { setPage(1); setApplied({ ...draft }); setTick(value => value + 1); };
  const clear = () => { setDraft(initial); setApplied(initial); setPage(1); setTick(value => value + 1); };
  const actionLabel = (action: string) => {
    const entry = actionLabels[action];
    return entry ? (locale === "zh" ? entry.zh : entry.en) : action;
  };

  return <div className="stack admin-stack">
    <PageHeader
      title={t("Audit Logs", "审计日志")}
      subtitle={t("Immutable records of administrator operations. API keys, file contents and conversation bodies are never written to the audit log.",
        "管理员操作的不可变记录。审计日志不会写入 API Key、文件内容或对话正文。")}
    >
      <button className="btn" onClick={() => setTick(value => value + 1)} disabled={loading}><RefreshCw size={15} />{t("Refresh", "刷新")}</button>
    </PageHeader>
    <ErrorNotice message={error} />
    <form className="panel admin-filters" onSubmit={event => { event.preventDefault(); apply(); }}>
      <div className="admin-filter-grid">
        <label className="field"><span>{t("Action", "操作类型")}</span>
          <select value={draft.action} onChange={event => setDraft({ ...draft, action: event.target.value })}>
            <option value="">{t("All actions", "全部操作")}</option>
            {data?.options.actions.map(action => <option key={action} value={action}>{actionLabel(action)}</option>)}
          </select></label>
        <label className="field"><span>{t("Per page", "每页数量")}</span>
          <select value={draft.pageSize} onChange={event => setDraft({ ...draft, pageSize: Number(event.target.value) })}>
            <option value={10}>10</option><option value={20}>20</option><option value={50}>50</option><option value={100}>100</option>
          </select></label>
      </div>
      <div className="admin-filter-actions">
        <span className="admin-note">{data ? t(`${data.total} matching entr${data.total === 1 ? "y" : "ies"}`, `${data.total} 条符合条件的记录`) : ""}</span>
        <div className="actions">
          <button className="btn" type="button" onClick={clear}><FilterX size={15} />{t("Clear filters", "清除筛选")}</button>
          <button className="btn primary" type="submit"><Search size={15} />{t("Apply filters", "应用筛选")}</button>
        </div>
      </div>
    </form>
    <section className="panel admin-table-panel" aria-busy={loading}>
      {loading && !data ? <Loading /> : !data ? null : data.items.length === 0 ? <div className="admin-filter-empty">
        <Empty icon={ScrollText} title={t("No audit entries", "暂无审计记录")} description={t("Administrator operations will appear here.", "管理员操作会记录在这里。")} />
      </div> : <>
        <div className="admin-table-wrap">
          <table className="admin-data-table">
            <thead><tr>
              <th>{t("Time", "时间")}</th><th>{t("Administrator", "管理员")}</th><th>{t("Action", "操作")}</th>
              <th>{t("Target", "目标")}</th><th>{t("Details", "详情")}</th>
            </tr></thead>
            <tbody>{data.items.map(entry => <tr key={entry.id}>
              <td><DateTime value={entry.createdAt} /></td>
              <td><span className="admin-two-line"><strong>{entry.adminEmail || "—"}</strong>
                {entry.adminUserId && <small><code className="admin-id" title={entry.adminUserId}>{entry.adminUserId}</code></small>}</span></td>
              <td><span className="admin-two-line"><strong>{actionLabel(entry.action)}</strong><small>{entry.action}</small></span></td>
              <td><span className="admin-two-line"><strong>{entry.targetType}</strong>
                {entry.targetId && <small><code className="admin-id" title={entry.targetId}>{entry.targetId}</code></small>}</span></td>
              <td><details className="admin-audit-details"><summary>{t("View metadata", "查看元数据")}</summary>
                <pre>{JSON.stringify(entry.metadata ?? {}, null, 2)}</pre></details></td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="admin-pagination">
          <span>{t(`Page ${data.page} of ${data.pages} · ${data.total} entries`, `第 ${data.page} / ${data.pages} 页 · 共 ${data.total} 条记录`)}</span>
          <div className="actions">
            <button className="btn small" onClick={() => { setPage(data.page - 1); window.scrollTo({ top: 0, behavior: "smooth" }); }} disabled={loading || data.page <= 1}><ChevronLeft size={15} />{t("Previous", "上一页")}</button>
            <button className="btn small" onClick={() => { setPage(data.page + 1); window.scrollTo({ top: 0, behavior: "smooth" }); }} disabled={loading || data.page >= data.pages}>{t("Next", "下一页")}<ChevronRight size={15} /></button>
          </div>
        </div>
      </>}
    </section>
  </div>;
}
