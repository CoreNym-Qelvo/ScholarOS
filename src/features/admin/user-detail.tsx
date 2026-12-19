"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, BookOpen, Bot, Clock3, UsersRound, Save, ShieldCheck, Ban, RotateCcw } from "lucide-react";
import { Loading, PageHeader } from "@/components/ui";
import type { AdminUserDetail } from "@/lib/ai-admin";
import { useAdmin } from "./context";
import { AdminAvatar, ConfirmDialog, DateOnly, DateTime, ErrorNotice, formatNumber } from "./ui";

type Pending = "disable" | "restore" | "role" | null;

export function AdminUserDetailPage({ userId }: { userId: string }) {
  const { t, locale, request, toast } = useAdmin();
  const [data, setData] = useState<AdminUserDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [roleDraft, setRoleDraft] = useState<"user" | "admin">("user");
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState<Pending>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    request<AdminUserDetail>(`users/${userId}`)
      .then(result => {
        if (!live) return;
        setData(result);
        setRoleDraft(result.account.role);
      })
      .catch((reason: unknown) => { if (live) setError(reason instanceof Error ? reason.message : t("Could not load this user.", "无法加载该用户。")); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [request, t, tick, userId]);

  const update = async (body: { role?: "user" | "admin"; status?: "active" | "disabled" }, kind: Exclude<Pending, null>) => {
    setBusy(kind);
    try {
      await request(`users/${userId}`, body, "PATCH");
      toast(t("Account updated.", "账户已更新。"));
      setPending(null);
      setTick(value => value + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("Could not update this user.", "无法更新该用户。"));
      setPending(null);
    } finally {
      setBusy(null);
    }
  };

  if (loading && !data) return <Loading />;
  return <div className="stack admin-stack">
    <Link href="/admin/users" className="admin-back"><ArrowLeft size={14} />{t("All Users", "所有用户")}</Link>
    {data && <PageHeader
      title={data.account.username}
      subtitle={t("Account details, academic profile and usage summary. Private files, conversations and notes are not included.",
        "账户信息、学业概况与使用统计。不包含私人文件、对话正文或笔记内容。")}
    >
      <span className={`admin-badge ${data.account.status === "active" ? "success" : "danger"}`}>
        {data.account.status === "active" ? t("Active", "正常") : t("Disabled", "已停用")}
      </span>
      <span className={`admin-badge ${data.account.role === "admin" ? "violet" : "neutral"}`}>
        {data.account.role === "admin" ? t("Administrator", "管理员") : t("User", "普通用户")}
      </span>
    </PageHeader>}
    <ErrorNotice message={error} />
    {data && <>
      <div className="admin-detail-grid">
        <section className="panel">
          <div className="admin-detail-meta">
            <AdminAvatar src={data.account.avatarUrl} name={data.account.username} large />
            <div><h2>{data.account.username}</h2><p>{data.account.email}</p></div>
          </div>
          <div className="admin-kv-grid">
            <div className="admin-kv"><span>{t("User ID", "用户 ID")}</span><span><code className="admin-code">{data.account.id}</code></span></div>
            <div className="admin-kv"><span>{t("Email", "邮箱")}</span><span>{data.account.email}</span></div>
            <div className="admin-kv"><span>{t("Role", "角色")}</span><span>{data.account.role === "admin" ? t("Administrator", "管理员") : t("User", "普通用户")}</span></div>
            <div className="admin-kv"><span>{t("Account status", "账户状态")}</span><span>{data.account.status === "active" ? t("Active", "正常") : t("Disabled", "已停用")}</span></div>
            <div className="admin-kv"><span>{t("Registration date", "注册时间")}</span><span><DateTime value={data.account.registrationDate} /></span></div>
            <div className="admin-kv"><span>{t("Last active", "最近活跃")}</span><span><DateTime value={data.account.lastActive} /></span></div>
            <div className="admin-kv"><span>{t("Account type", "账户类型")}</span><span>{t("Registered account", "已注册账户")}</span></div>
          </div>
        </section>

        <section className="panel stack">
          <div><h2>{t("Account controls", "账户控制")}</h2>
            <p className="admin-note">{t("Disabling blocks every protected service and revokes local sessions. Data is never deleted by these actions.",
              "停用会阻止所有受保护服务并撤销本地会话。这些操作不会删除数据。")}</p></div>
          <div className="admin-action-row">
            <div><strong>{t("Account access", "账户访问")}</strong>
              <p className="admin-note">{data.account.status === "active"
                ? t("The user can sign in and use protected services.", "该用户可登录并使用受保护服务。")
                : t("The user is blocked from every protected service and admin route.", "该用户已被阻止访问所有受保护服务和管理员路由。")}</p></div>
            {data.account.status === "active"
              ? <button className="btn danger" onClick={() => setPending("disable")} disabled={busy !== null}><Ban size={15} />{t("Disable account", "停用账户")}</button>
              : <button className="btn primary" onClick={() => setPending("restore")} disabled={busy !== null}><RotateCcw size={15} />{t("Restore account", "恢复账户")}</button>}
          </div>
          <div className="admin-divider" />
          <label className="field"><span>{t("Role", "角色")}</span>
            <select value={roleDraft} onChange={event => { setRoleDraft(event.target.value as "user" | "admin"); setError(""); }}
              disabled={busy !== null}>
              <option value="user">{t("User", "普通用户")}</option>
              <option value="admin">{t("Administrator", "管理员")}</option>
            </select>
            <span className="admin-field-note">{t("Administrator access grants the full Admin Panel. Only server-side admin flows can grant or change this role.",
              "管理员可访问完整管理后台。只有服务端管理员流程可以授予或更改此角色。")}</span>
          </label>
          <div className="actions end">
            <button className="btn primary" disabled={busy !== null || roleDraft === data.account.role}
              onClick={() => setPending("role")}><Save size={15} />{t("Save role", "保存角色")}</button>
          </div>
        </section>
      </div>

      <div className="admin-detail-grid">
        <section className="panel">
          <div className="admin-section-head"><div><h2>{t("Academic profile", "学业信息")}</h2>
            <p>{t("Profile fields provided by the student.", "由学生提供的学业资料字段。")}</p></div></div>
          <div className="admin-kv-grid">
            <div className="admin-kv"><span>{t("School", "学校")}</span><span>{data.academic.schoolName || "—"}</span></div>
            <div className="admin-kv"><span>{t("Current grade", "当前年级")}</span><span>{data.academic.currentGrade ? t(`Grade ${data.academic.currentGrade}`, `${data.academic.currentGrade} 年级`) : "—"}</span></div>
            <div className="admin-kv"><span>{t("Expected graduation", "预计毕业")}</span><span>{data.academic.expectedGraduation ? <DateOnly value={data.academic.expectedGraduation} /> : "—"}</span></div>
            <div className="admin-kv"><span>{t("OSSD course count", "OSSD 课程数量")}</span><span>{formatNumber(data.academic.ossdCourseCount, locale)}</span></div>
          </div>
        </section>

        <section className="panel">
          <div className="admin-section-head"><div><h2>{t("Usage summary", "使用统计")}</h2>
            <p>{t("Counts are derived from current records and tracked AI calls.", "数据来自当前记录及已追踪的 AI 请求。")}</p></div></div>
          <div className="admin-stat-grid admin-stat-grid-tight">
            <DetailStat icon={<BookOpen size={15} />} label={t("Courses", "课程")} value={formatNumber(data.usage.courseCount, locale)} />
            <DetailStat icon={<BookOpen size={15} />} label={t("Assignments", "作业")} value={formatNumber(data.usage.assignmentCount, locale)} />
            <DetailStat icon={<Clock3 size={15} />} label={t("Learning activities", "学习活动")} value={formatNumber(data.usage.learningActivityCount, locale)} />
            <DetailStat icon={<Bot size={15} />} label={t("AI requests", "AI 请求")} value={formatNumber(data.usage.aiRequestCount, locale)} />
            <DetailStat icon={<Bot size={15} />} label={t("Token usage", "Token 使用量")} value={formatNumber(data.usage.aiTokenCount, locale)} />
            <DetailStat icon={<ShieldCheck size={15} />} label={t("AI success / failure", "AI 成功 / 失败")}
              value={`${formatNumber(data.usage.aiSuccessCount, locale)} / ${formatNumber(data.usage.aiFailedCount, locale)}`} />
          </div>
          <div className="admin-kv" style={{ marginTop: 14 }}><span>{t("Last AI request", "最近 AI 请求")}</span><span><DateTime value={data.usage.lastAiRequestAt} /></span></div>
        </section>
      </div>

      {pending && <ConfirmAccountAction
        pending={pending}
        username={data.account.username}
        role={roleDraft}
        busy={busy !== null}
        onClose={() => setPending(null)}
        onConfirm={() => {
          if (pending === "disable") void update({ status: "disabled" }, "disable");
          else if (pending === "restore") void update({ status: "active" }, "restore");
          else void update({ role: roleDraft }, "role");
        }}
      />}
    </>}
  </div>;
}

function DetailStat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <div className="panel admin-stat admin-stat-small">
    <div className="admin-stat-label">{icon}{label}</div>
    <div className="admin-stat-value small">{value}</div>
  </div>;
}

function ConfirmAccountAction({ pending, username, role, busy, onClose, onConfirm }: {
  pending: Exclude<Pending, null>; username: string; role: "user" | "admin"; busy: boolean; onClose: () => void; onConfirm: () => void;
}) {
  const { t } = useAdmin();
  if (pending === "disable") return <ConfirmDialog title={t("Disable account?", "停用账户？")} danger busy={busy}
    confirmLabel={t("Disable account", "停用账户")} onClose={onClose} onConfirm={onConfirm}>
    <p>{t(`Disable ${username}? Their existing sessions will be revoked and every protected service will reject the account. No data will be deleted.`,
      `确认停用 ${username}？其现有会话将被撤销，所有受保护服务都会拒绝该账户。数据不会被删除。`)}</p>
  </ConfirmDialog>;
  if (pending === "restore") return <ConfirmDialog title={t("Restore account?", "恢复账户？")} busy={busy}
    confirmLabel={t("Restore account", "恢复账户")} onClose={onClose} onConfirm={onConfirm}>
    <p>{t(`Restore access for ${username}? The account will be able to use protected services again.`,
      `确认恢复 ${username} 的访问权限？该账户将能够再次使用受保护服务。`)}</p>
  </ConfirmDialog>;
  return <ConfirmDialog title={role === "admin" ? t("Grant administrator role?", "授予管理员角色？") : t("Remove administrator role?", "移除管理员角色？")}
    danger={role !== "admin"} busy={busy} confirmLabel={t("Change role", "更改角色")} onClose={onClose} onConfirm={onConfirm}>
    <p>{role === "admin"
      ? t(`${username} will be able to access the Admin Panel and manage users, AI providers, routes and settings.`,
        `${username} 将可以访问管理后台，并管理用户、AI 服务商、模型路由和设置。`)
      : t(`${username} will lose access to every admin page and admin API. At least one active administrator must remain.`,
        `${username} 将失去所有管理页面和管理 API 的访问权限。系统必须至少保留一位活跃管理员。`)}</p>
  </ConfirmDialog>;
}
