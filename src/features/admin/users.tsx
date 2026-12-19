"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, FilterX, RefreshCw, Search, UsersRound } from "lucide-react";
import { Empty, Loading, PageHeader } from "@/components/ui";
import type { AdminRole, AdminStatus, AdminUserListResult } from "@/lib/ai-admin";
import { useAdmin } from "./context";
import { AdminAvatar, DateTime, ErrorNotice } from "./ui";

type Sort = "username" | "email" | "registrationDate" | "lastActive" | "role" | "status";
type Draft = {
  search: string; role: AdminRole | "all"; status: AdminStatus | "all";
  from: string; to: string; sort: Sort; order: "asc" | "desc"; pageSize: number;
};

const initial: Draft = {
  search: "", role: "all", status: "all", from: "", to: "", sort: "registrationDate", order: "desc", pageSize: 20,
};

export function AdminUsersPage() {
  const { t, locale, request } = useAdmin();
  const [draft, setDraft] = useState<Draft>(initial);
  const [applied, setApplied] = useState<Draft>(initial);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AdminUserListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  const params = useMemo(() => {
    const query = new URLSearchParams();
    if (applied.search.trim()) query.set("search", applied.search.trim());
    if (applied.role !== "all") query.set("role", applied.role);
    if (applied.status !== "all") query.set("status", applied.status);
    if (applied.from) query.set("from", applied.from);
    if (applied.to) query.set("to", applied.to);
    query.set("sort", applied.sort);
    query.set("order", applied.order);
    query.set("page", String(page));
    query.set("pageSize", String(applied.pageSize));
    return query.toString();
  }, [applied, page]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    request<AdminUserListResult>(`users?${params}`)
      .then(result => { if (live) setData(result); })
      .catch((reason: unknown) => { if (live) setError(reason instanceof Error ? reason.message : t("Could not load users.", "无法加载用户。")); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [params, request, t, tick]);

  const apply = () => { setPage(1); setApplied({ ...draft }); setTick(value => value + 1); };
  const clear = () => { setDraft(initial); setApplied(initial); setPage(1); setTick(value => value + 1); };

  return <div className="stack admin-stack">
    <PageHeader
      title={t("All Users", "所有用户")}
      subtitle={t("Search, filter and inspect registered accounts. Private files, conversations and notes are never shown here.",
        "搜索、筛选和查看已注册账户。此处不会显示私人文件、对话正文或笔记内容。")}
    >
      <button className="btn" onClick={() => setTick(value => value + 1)} disabled={loading}><RefreshCw size={15} />{t("Refresh", "刷新")}</button>
    </PageHeader>
    <ErrorNotice message={error} />
    <form className="panel admin-filters" onSubmit={event => { event.preventDefault(); apply(); }}>
      <div className="admin-filter-grid">
        <label className="field admin-search-field"><span>{t("Search users", "搜索用户")}</span>
          <div className="admin-search-control"><Search size={15} /><input value={draft.search} maxLength={200}
            placeholder={t("Username, email or user ID", "用户名、邮箱或用户 ID")}
            onChange={event => setDraft({ ...draft, search: event.target.value })} /></div>
        </label>
        <label className="field"><span>{t("Role", "角色")}</span>
          <select value={draft.role} onChange={event => setDraft({ ...draft, role: event.target.value as Draft["role"] })}>
            <option value="all">{t("All roles", "全部角色")}</option>
            <option value="user">{t("User", "普通用户")}</option>
            <option value="admin">{t("Administrator", "管理员")}</option>
          </select>
        </label>
        <label className="field"><span>{t("Account status", "账户状态")}</span>
          <select value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value as Draft["status"] })}>
            <option value="all">{t("All statuses", "全部状态")}</option>
            <option value="active">{t("Active", "正常")}</option>
            <option value="disabled">{t("Disabled", "已停用")}</option>
          </select>
        </label>
        <label className="field"><span>{t("Registered from", "注册开始日期")}</span>
          <input type="date" value={draft.from} max={draft.to || undefined}
            onChange={event => setDraft({ ...draft, from: event.target.value })} />
        </label>
        <label className="field"><span>{t("Registered until", "注册结束日期")}</span>
          <input type="date" value={draft.to} min={draft.from || undefined}
            onChange={event => setDraft({ ...draft, to: event.target.value })} />
        </label>
        <label className="field"><span>{t("Sort by", "排序字段")}</span>
          <select value={draft.sort} onChange={event => setDraft({ ...draft, sort: event.target.value as Sort })}>
            <option value="registrationDate">{t("Registration date", "注册时间")}</option>
            <option value="username">{t("Username", "用户名")}</option>
            <option value="email">{t("Email", "邮箱")}</option>
            <option value="lastActive">{t("Last active", "最近活跃")}</option>
            <option value="role">{t("Role", "角色")}</option>
            <option value="status">{t("Account status", "账户状态")}</option>
          </select>
        </label>
        <label className="field"><span>{t("Order", "排序方向")}</span>
          <select value={draft.order} onChange={event => setDraft({ ...draft, order: event.target.value as Draft["order"] })}>
            <option value="desc">{t("Descending", "降序")}</option>
            <option value="asc">{t("Ascending", "升序")}</option>
          </select>
        </label>
        <label className="field"><span>{t("Per page", "每页数量")}</span>
          <select value={draft.pageSize} onChange={event => setDraft({ ...draft, pageSize: Number(event.target.value) })}>
            <option value={10}>10</option>
            <option value={20}>20</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
          </select>
        </label>
      </div>
      <div className="admin-filter-actions">
        <span className="admin-note">{data ? t(`${data.total} matching user${data.total === 1 ? "" : "s"}`, `${data.total} 位符合条件的用户`) : ""}</span>
        <div className="actions">
          <button className="btn" type="button" onClick={clear}><FilterX size={15} />{t("Clear filters", "清除筛选")}</button>
          <button className="btn primary" type="submit"><Search size={15} />{t("Apply filters", "应用筛选")}</button>
        </div>
      </div>
    </form>

    <div className="panel admin-table-panel" aria-busy={loading}>
      {loading && !data ? <Loading /> : !data ? null : data.items.length === 0 ? <div className="admin-filter-empty">
        <Empty icon={UsersRound} title={t("No users match these filters", "没有符合条件的用户")}
          description={t("Try a different search, date range or account status.", "请尝试其他搜索内容、日期范围或账户状态。")} />
      </div> : <>
        <div className="admin-table-wrap">
          <table className="admin-data-table">
            <thead><tr>
              <th>{t("Username", "用户名")}</th>
              <th>{t("User ID", "用户 ID")}</th>
              <th>{t("Email", "邮箱")}</th>
              <th>{t("Role", "角色")}</th>
              <th>{t("Registration date", "注册时间")}</th>
              <th>{t("Last active", "最近活跃")}</th>
              <th>{t("Account status", "账户状态")}</th>
              <th><span className="admin-hidden-label">{t("Actions", "操作")}</span></th>
            </tr></thead>
            <tbody>{data.items.map(user => <tr key={user.id}>
              <td><div className="admin-user-cell">
                <AdminAvatar src={user.avatarUrl} name={user.username} />
                <span><strong><Link className="admin-user-link" href={`/admin/users/${user.id}`}>{user.username}</Link></strong>
                  <small>{t("View account", "查看账户")}</small></span>
              </div></td>
              <td><code className="admin-id" title={user.id}>{user.id}</code></td>
              <td className="admin-wrap">{user.email}</td>
              <td><span className={`admin-badge ${user.role === "admin" ? "violet" : "neutral"}`}>{user.role === "admin" ? t("Administrator", "管理员") : t("User", "普通用户")}</span></td>
              <td><DateTime value={user.registrationDate} /></td>
              <td><DateTime value={user.lastActive} /></td>
              <td><span className={`admin-badge ${user.status === "active" ? "success" : "danger"}`}>{user.status === "active" ? t("Active", "正常") : t("Disabled", "已停用")}</span></td>
              <td><Link className="admin-action-link" href={`/admin/users/${user.id}`}>{t("View", "查看")}</Link></td>
            </tr>)}</tbody>
          </table>
        </div>
        <Pagination data={data} loading={loading} onPage={value => { setPage(value); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
      </>}
    </div>
  </div>;
}

function Pagination({ data, loading, onPage }: { data: AdminUserListResult; loading: boolean; onPage: (page: number) => void }) {
  const { t } = useAdmin();
  return <div className="admin-pagination">
    <span>{t(`Page ${data.page} of ${data.pages} · ${data.total} users`, `第 ${data.page} / ${data.pages} 页 · 共 ${data.total} 位用户`)}</span>
    <div className="actions">
      <button className="btn small" onClick={() => onPage(data.page - 1)} disabled={loading || data.page <= 1}><ChevronLeft size={15} />{t("Previous", "上一页")}</button>
      <button className="btn small" onClick={() => onPage(data.page + 1)} disabled={loading || data.page >= data.pages}>{t("Next", "下一页")}<ChevronRight size={15} /></button>
    </div>
  </div>;
}
