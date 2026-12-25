"use client";

import Link from "next/link";
import {useEffect, useState} from "react";
import {
  CheckCircle2, ExternalLink, GraduationCap, LoaderCircle, RefreshCw, ShieldAlert, Unlink, UserRound,
} from "lucide-react";
import {formatDate} from "@/lib/dates";
import {api,useHub} from "@/lib/store";
import {usePreference} from "./preference";
import "./google-services.css";

type CalendarSettings = {
  google: {
    configured: boolean; connected: boolean; syncedAt: string | null; syncError: string | null;
    accountEmail: string | null; emailAvailable?: boolean;
  };
};

type ClassroomStatus = {
  configured: boolean; connected: boolean;
  account: { email: string; hostedDomain: string | null } | null;
  lastSyncedAt: string | null; syncError: string | null; reconnectRequired: boolean;
};

type ClassroomResult = ClassroomStatus & { courses?: unknown };
const classroomDefaults = {map: {} as Record<string, string>, auto: false};

function SyncError({code, t}: {code: string; t: (en: string, zh: string) => string}) {
  const text = code === "admin-restricted"
    ? t("Google Workspace administrator restricted Classroom access. Ask your school administrator to allow ScholarOS, then reconnect.",
      "学校 Google Workspace 管理员限制了课堂访问。请联系管理员允许 ScholarOS 后重新连接。")
    : code === "access-denied"
      ? t("Google Classroom access was denied. Check your Google account and ask your administrator to allow the Classroom API.",
        "Google 课堂访问被拒绝。请检查 Google 账号，并请管理员允许 Classroom API。")
      : code === "reauth"
        ? t("Authorization expired. Reconnect your Google Classroom account.", "授权已过期，请重新连接 Google 课堂账号。")
        : t("The last sync failed. Reconnect and try again.", "上次同步失败，请重新连接后重试。");
  return <p className="google-account-warning" role="status"><ShieldAlert size={15}/>{text}</p>;
}

export default function GoogleServices() {
  const {data, user, t, ask, toast} = useHub();
  const [settings, saveClassroom] = usePreference("classroom", classroomDefaults);
  const [calendar, setCalendar] = useState<CalendarSettings["google"]>();
  const [classroom, setClassroom] = useState<ClassroomStatus>();
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  const timezone = data.profile.timezone;
  const locale = data.profile.locale;
  const when = (value: string | null) => value
    ? formatDate(value, timezone, locale, {dateStyle: "medium", timeStyle: "short"}) : "";

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [calendarSettings, classroomStatus] = await Promise.all([
          api<CalendarSettings>("calendar-tools/settings", undefined, "GET", user.id),
          api<ClassroomResult>("classroom", {action: "status"}, "POST", user.id),
        ]);
        if (!active) return;
        setCalendar(calendarSettings.google);
        setClassroom(classroomStatus);
        setMessage("");
      } catch (error) {
        if (active) setMessage((error as Error).message);
      }
    }
    void load();
    return () => { active = false; };
  }, [user.id, reload]);

  async function calendarAction(action: "start" | "disconnect" | "sync" | "refresh") {
    if (busy) return;
    if (action === "disconnect" && !await ask(t(
      "Disconnect Google Calendar? Your ScholarOS events and Google Calendar data stay where they are.",
      "断开 Google 日历连接？你的 ScholarOS 日程和 Google 日历中的数据都会保留。",
    ))) return;
    setBusy("calendar:" + action);
    setMessage("");
    try {
      const result = await api<{url?: string; pending?: boolean; pulled?: number; pushed?: number}>(
        `calendar-tools/google-${action === "refresh" ? "refresh" : action}`, {}, "POST", user.id,
      );
      if (result.url) { location.assign(result.url); return; }
      setReload(value => value + 1);
      if (action === "sync") {
        toast(result.pending
          ? t("Remaining changes will retry on the next sync.", "其余更改将在下次同步时重试。")
          : t(`Pushed ${result.pushed ?? 0} · Pulled ${result.pulled ?? 0}`, `已同步至 Google ${result.pushed ?? 0} 项 · 已从 Google 更新 ${result.pulled ?? 0} 项`));
      }
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(""); }
  }

  async function classroomAction(action: "start" | "disconnect") {
    if (busy) return;
    if (action === "disconnect" && !await ask(t(
      "Disconnect your Google Classroom account? Existing imported assignments and notes are kept.",
      "断开 Google 课堂账号连接？已导入的作业和笔记会保留。",
    ))) return;
    setBusy("classroom:" + action);
    setMessage("");
    try {
      const result = await api<{url?: string}>("classroom", {action}, "POST", user.id);
      if (result.url) { location.assign(result.url); return; }
      if (action === "disconnect") saveClassroom(classroomDefaults);
      setReload(value => value + 1);
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(""); }
  }

  const calendarBusy = busy.startsWith("calendar:");
  const classroomBusy = busy.startsWith("classroom:");
  const configured = !!calendar?.configured;

  return <div className="stack google-services">
    <div className="google-services-intro">
      <h2>{t("Google Services", "Google 服务")}</h2>
      <p className="muted">{t(
        "Connect two separate Google authorizations. Your personal account is your OSSD Hub identity and Calendar. For Google Classroom, you can use any Google account, including the same account.",
        "分别授权两个 Google 账号：个人账号是 OSSD Hub 身份并用于 Google 日历；Google 课堂可使用任意 Google 账号，也可以与个人账号相同。",
      )}</p>
    </div>
    {message && <p className="google-services-error" role="alert">{message}</p>}
    <div className="google-account-grid">
      <section className="google-account-card" aria-labelledby="personal-google-account">
        <header className="google-account-head">
          <span className="google-account-icon"><UserRound size={19}/></span>
          <div>
            <h3 id="personal-google-account">{t("Personal Google Account", "个人 Google 账号")}</h3>
            <p className="muted">{t("Primary account · sign-in & Calendar", "主账号 · 登录与日历")}</p>
          </div>
          <span className={`google-account-badge ${calendar?.connected ? "connected" : ""}`}>
            {calendar?.connected ? t("Connected", "已连接") : t("Not connected", "未连接")}
          </span>
        </header>
        <p className="google-account-email">{calendar?.accountEmail || user.email || t("Not connected", "未连接")}</p>
        <p className="subtle">{t(
          "Used to sign in to OSSD Hub and to sync Google Calendar.",
          "用于登录 OSSD Hub 和同步 Google 日历。",
        )}</p>
        <div className="google-account-status-row">
          <span className="row"><CheckCircle2 size={16}/>Google Calendar</span>
          <span className={calendar?.connected ? "google-account-ok" : "muted"}>
            {calendar?.connected ? t("Connected", "已连接") : t("Not connected", "未连接")}
          </span>
        </div>
        {calendar?.connected && calendar.syncedAt && <p className="subtle">
          {t("Last synced", "上次同步")} · {when(calendar.syncedAt)}
        </p>}
        {calendar?.syncError && <p className="google-account-warning" role="status"><ShieldAlert size={15}/>{
          calendar.syncError === "retry" ? t("Sync will retry shortly.", "同步将在稍后重试。") :
          t("Reconnect Google Calendar to resume syncing.", "请重新连接 Google 日历以恢复同步。")
        }</p>}
        {calendar && !calendar.configured && <p className="muted">{t(
          "Google Calendar is unavailable on this server.", "此服务器尚未配置 Google 日历。",
        )}</p>}
        {calendar && calendar.configured && (user.guest
          ? <p className="subtle">{t("Sign in to connect a Google account.", "登录后可连接 Google 账号。")}</p>
          : <div className="actions google-account-actions">
            {calendar.connected ? <>
              <button className="btn" disabled={calendarBusy} onClick={() => void calendarAction("sync")}>
                {busy === "calendar:sync" ? <LoaderCircle size={15} className="google-spin"/> : <RefreshCw size={15}/>}
                {t("Sync now", "立即同步")}
              </button>
              <button className="btn" disabled={calendarBusy} onClick={() => void calendarAction("start")}>
                {t("Reconnect", "重新连接")}
              </button>
              <button className="btn danger" disabled={calendarBusy} onClick={() => void calendarAction("disconnect")}>
                {t("Disconnect", "断开连接")}
              </button>
            </> : <button className="btn primary" disabled={calendarBusy || !configured}
              onClick={() => void calendarAction("start")}>
              {calendarBusy ? <LoaderCircle size={15} className="google-spin"/> : <UserRound size={15}/>}
              {t("Connect", "连接")}
            </button>}
          </div>
        )}
      </section>

      <section className="google-account-card" aria-labelledby="student-google-account">
        <header className="google-account-head">
          <span className="google-account-icon student"><GraduationCap size={19}/></span>
          <div>
            <h3 id="student-google-account">{t("Student Google Account", "学生 Google 账号")}</h3>
            <p className="muted">{t("Optional · Google Classroom only", "可选 · 仅用于 Google 课堂")}</p>
          </div>
          <span className={`google-account-badge ${classroom?.connected ? "connected" : ""}`}>
            {classroom?.connected ? t("Connected", "已连接") : t("Not connected", "未连接")}
          </span>
        </header>
        <p className="google-account-email">{classroom?.account?.email ?? t("No Classroom account connected", "未连接 Google 课堂账号")}</p>
        <p className="subtle">{t(
          "Read-only Classroom sync for courses, assignments, due dates, submissions and grades. Use any Google account, including the same account as your personal one. This connection does not sign in to OSSD Hub.",
          "只读同步 Google 课堂的课程、作业、截止日期、提交状态和成绩。可使用任意 Google 账号，也可以与个人账号相同；此连接不会登录 OSSD Hub。",
        )}</p>
        <div className="google-account-status-row">
          <span className="row"><GraduationCap size={16}/>Google Classroom</span>
          <span className={classroom?.connected ? "google-account-ok" : "muted"}>
            {classroom?.connected ? t("Connected", "已连接") : t("Not connected", "未连接")}
          </span>
        </div>
        {classroom?.connected && classroom.lastSyncedAt && <p className="subtle">
          {t("Last synced", "上次同步")} · {when(classroom.lastSyncedAt)}
        </p>}
        {classroom?.reconnectRequired && <p className="google-account-warning" role="status">
          <ShieldAlert size={15}/>{t(
            "Reconnect your Google Classroom account to finish upgrading this existing connection.",
            "请重新连接 Google 课堂账号，以完成此连接的升级。",
          )}
        </p>}
        {classroom?.syncError && !classroom.reconnectRequired && <SyncError code={classroom.syncError} t={t}/>}
        {classroom && !classroom.configured && <p className="muted">{t(
          "Google Classroom is unavailable on this server.", "此服务器尚未配置 Google 课堂。",
        )}</p>}
        {classroom && classroom.configured && (user.guest
          ? <p className="subtle">{t("Sign in to connect a Google Classroom account.", "登录后可连接 Google 课堂账号。")}</p>
          : <div className="actions google-account-actions">
            {classroom.connected ? <>
              <Link className="btn" href="/classroom">{t("Manage courses", "管理课程")} <ExternalLink size={14}/></Link>
              <button className="btn" disabled={classroomBusy} onClick={() => void classroomAction("start")}>
                {t("Reconnect", "重新连接")}
              </button>
              <button className="btn danger" disabled={classroomBusy} onClick={() => void classroomAction("disconnect")}>
                <Unlink size={15}/>{t("Disconnect", "断开连接")}
              </button>
            </> : <button className="btn primary" disabled={classroomBusy}
              onClick={() => void classroomAction("start")}>
              {classroomBusy ? <LoaderCircle size={15} className="google-spin"/> : <GraduationCap size={15}/>}
              {classroom.reconnectRequired ? t("Reconnect", "重新连接") : t("Connect", "连接")}
            </button>}
          </div>
        )}
        <p className="subtle">{t(
          "Changing or disconnecting the Classroom account keeps imported assignments and notes. Existing local grades are never changed.",
          "更换或断开 Google 课堂账号不会删除已导入的作业和笔记，也不会改动本地成绩。",
        )}</p>
      </section>
    </div>
    <p className="subtle google-services-footnote">{t(
      "You can change the Classroom account at any time. It can be the same Google account as your personal account or a different one without a Workspace domain. Your personal account stays the permanent OSSD Hub identity.",
      "你可以随时更换 Google 课堂账号。它可以是与个人账号相同的 Google 账号，也可以是其他 Google 账号，无需 Workspace 域名。个人账号始终是 OSSD Hub 的永久身份。",
    )}</p>
    {settings.auto && <p className="subtle">{t("Classroom auto-sync is enabled while Dashboard is open.", "首页打开时已启用 Google 课堂自动同步。")}</p>}
  </div>;
}
