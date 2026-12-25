"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Bell, CalendarSync, Clock3, Sparkles } from "lucide-react";
import { Field, Modal } from "@/components/ui";
import Link from "next/link";
import type { Availability, Focus, StudyPreview } from "@/lib/calendar-planner";
import { dayKey, formatDate } from "@/lib/dates";
import { emailReminderLeads } from "@/lib/model";
import { api, useHub } from "@/lib/store";

type Settings = {
  google: {
    configured: boolean; connected: boolean; syncedAt: string | null; syncError: string | null;
    accountEmail: string | null;
  };
  emailAvailable: boolean;
};

export function StudyPlanDialog({ onClose, initialCourse="", initialArea="all" }: { onClose: () => void; initialCourse?:string; initialArea?:Focus["area"] }) {
  const { data, user, t, toast, command } = useHub();
  const [availability, setAvailability] = useState<Availability>(() => data.profile.studyAvailability ?? ({
    start: "16:00", end: "22:00", days: 14,
    minutes: Array.from({ length: 7 }, () => data.profile.dailyGoal),
  }));
  const [courseId, setCourse] = useState(initialCourse);
  const [area, setArea] = useState(initialArea);
  const [goal, setGoal] = useState("");
  const [ai, setAi] = useState(false);
  const [aiAvailable, setAiAvailable] = useState(false);
  const [pending, setPending] = useState(false);
  const [preview, setPreview] = useState<StudyPreview>();
  const [error, setError] = useState("");
  const { timezone, locale } = data.profile;
  useEffect(() => {
    if (!data.profile.aiEnabled) return;
    let active = true;
    api<{ aiAvailable: boolean }>("calendar-tools/preview", undefined, "GET", user.id)
      .then(result => { if (active) setAiAvailable(result.aiAvailable); })
      .catch(() => { if (active) setAiAvailable(false); });
    return () => { active = false; };
  }, [data.profile.aiEnabled, user.id]);
  const weekdays = Array.from({ length: 7 }, (_, index) =>
    new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 5 + index))));
  const date = (value: string) => formatDate(value, timezone, locale, { weekday: "short", month: "short", day: "numeric" });
  const time = (value: string) => formatDate(value, timezone, locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const groups = new Map<string, StudyPreview["blocks"]>();
  for (const block of preview?.blocks ?? []) {
    const day = dayKey(block.startAt, timezone);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day)!.push(block);
  }

  function change(next: Partial<Availability>) {
    setAvailability(current => ({ ...current, ...next }));
    setPreview(undefined);
    setError("");
  }

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    setPreview(undefined);
    try {
      setPreview(await api<StudyPreview>("calendar-tools/preview", {
        availability, focus:{courseId,area}, goal:area!=="review" && ai && aiAvailable && data.profile.aiEnabled ? goal : "", ai: area!=="review" && ai && aiAvailable && data.profile.aiEnabled,
      }, "POST", user.id));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setPending(false);
    }
  }

  async function apply() {
    if (!preview || pending) return;
    setPending(true);
    const { availability, from, estimates, fingerprint, blocks } = preview;
    try {
      const { count } = await command<{ count: number }>("calendar-tools/apply", {
        availability, from, estimates, focus:preview.focus, steps:preview.steps.map(({key,action})=>({key,action})), fingerprint, count: blocks.length,
      });
      toast(t(`Added ${count} study blocks.`, `已添加 ${count} 个学习时段。`));
      onClose();
    } catch {
      setPreview(undefined);
    } finally {
      setPending(false);
    }
  }

  return <Modal title={t("Generate study plan", "生成学习计划")} onClose={onClose} wide>
    <form className="stack smart-calendar-form" onSubmit={generate}>
      <p className="muted">{t(
        "Set study hours and minutes for each day. The planner works around existing events and schedules work before each deadline.",
        "设置每天可学习的时间段和分钟数。系统会避开已有日程，尽量在各项截止时间前安排学习。",
      )}</p>
      <fieldset className="smart-calendar-fields" disabled={pending}>
        <h3>{t("Student Agent","学生 Agent")}</h3>
        <div className="smart-calendar-hours">
          <Field label={t("Course","课程")}><select value={courseId} onChange={e=>{setCourse(e.target.value);change({});}}>
            <option value="">{t("All courses","全部课程")}</option>
            {data.courses.map(c=><option key={c.id} value={c.id}>{c.code}</option>)}
          </select></Field>
          <Field label={t("Focus","本次重点")}><select value={area} onChange={e=>{setArea(e.target.value as Focus["area"]);change({});}}>
            <option value="all">{t("All tasks","全部任务")}</option>
            <option value="exam">{t("Exams and review","考试与复习")}</option>
            <option value="work">{t("Assignments","作业")}</option>
            <option value="review">{t("Weak and due topics","薄弱与到期知识点")}</option>
          </select></Field>
          {courseId && <Link className="btn" href={"/ai-learning?tab=exam&course="+courseId} onClick={onClose}>{t("Mock exam","模拟考试")} ↗</Link>}
        </div>
        <div className="smart-calendar-hours">
          <Field label={t("From", "开始时间")}><input type="time" required value={availability.start}
            onChange={event => change({ start: event.target.value })}/></Field>
          <Field label={t("Until", "结束时间")}><input type="time" required value={availability.end}
            onChange={event => change({ end: event.target.value })}/></Field>
          <Field label={t("Plan ahead", "规划范围")}><select value={availability.days}
            onChange={event => change({ days: Number(event.target.value) as Availability["days"] })}>
            {[7, 14, 30].map(days => <option key={days} value={days}>{t(`${days} days`, `${days} 天`)}</option>)}
          </select></Field>
        </div>
        <div className="smart-calendar-caption"><Clock3 size={14}/>{t("Daily study minutes", "每日学习分钟数")} · {timezone}</div>
        <div className="smart-calendar-days">
          {weekdays.map((label, index) => <Field key={index} label={label}>
            <input required type="number" min={0} max={1440} value={availability.minutes[index]}
              onChange={event => change({ minutes: availability.minutes.map((value, day) => day === index ? Number(event.target.value) : value) })}/>
          </Field>)}
        </div>
        {area !== "review" && aiAvailable && data.profile.aiEnabled && <label className="row smart-calendar-ai">
          <input type="checkbox" checked={ai} onChange={event => { setAi(event.target.checked); setPreview(undefined); setError(""); }}/>
          <span>{t("Use AI to estimate study time", "使用 AI 估算学习时间")}<small className="muted">{t(
            "Shares your goal, task titles, deadlines, difficulty and availability with your configured AI provider.",
            "你的目标、任务标题、截止时间、难度和可用时间将发送给已配置的 AI 服务。",
          )}</small></span>
        </label>}
        {area !== "review" && ai && aiAvailable && data.profile.aiEnabled && <Field label={t("Goal for AI · optional","AI 目标（可选）")}>
          <textarea rows={2} maxLength={600} value={goal} onChange={e=>{setGoal(e.target.value);change({});}}
            placeholder={t("Give me a first step for each exam. Prioritize physics on shared deadline days.","给出各科考试的第一步，同一天截止时优先物理。")}/>
        </Field>}
      </fieldset>
      {error && <p className="acad-warn" role="alert">{error}</p>}
      <div className="smart-calendar-actions">
        <button type="submit" className={preview?.blocks.length ? "btn" : "btn primary"} disabled={pending}>
          <Sparkles size={16}/>{pending && !preview ? t("Generating…", "正在生成…") : t("Preview plan", "预览计划")}
        </button>
        {!!preview?.blocks.length && <button className="btn primary" type="button" disabled={pending} onClick={apply}>
          {t(`Add ${preview.blocks.length} blocks`, `添加 ${preview.blocks.length} 个学习时段`)}
        </button>}
      </div>
      {preview && <div className="smart-calendar-preview stack" aria-live="polite">
        {!!preview.steps.length && <section className="smart-calendar-preview-day">
          <h3>{t("AI suggestions · saved with the first scheduled block","AI 建议 · 随各任务的首个时段保存")}</h3>
          {preview.steps.map(step=><p key={step.key}><b>{step.title}</b> · {step.action}</p>)}
        </section>}
        {ai && goal.trim() && !preview.steps.length && area!=="review" && <p className="muted">{t("No matching deadlines. Topic reviews are scheduled locally.","没有匹配的截止事项，知识点复习由本地排程。")}</p>}
        {!groups.size && <p className="muted">{preview.remaining.length
          ? t("No available time before these deadlines.", "这些截止时间前没有可用时段。")
          : t("No additional study blocks are needed in this period.", "这段时间无需新增学习时段。")}</p>}
        {[...groups.entries()].map(([day, blocks]) => <section className="smart-calendar-preview-day" key={day}>
          <h3>{date(blocks[0].startAt)}</h3>
          <ul>{blocks.map(block => <li key={block.startAt}>
            <span>{time(block.startAt)}–{time(block.endAt)}</span><strong>{block.title}</strong>
            {block.courseId && block.type==="Review" ? <Link onClick={onClose} href={"/ai-learning?tab=exam&course="+block.courseId}>{t("Practice","练习")} ↗</Link> :
              block.sourceKey.startsWith("assignment:") && <Link onClick={onClose} href={"/assignments/"+block.sourceKey.slice(11)}>{t("Open","查看")} ↗</Link>}
          </li>)}</ul>
        </section>)}
        {!!preview.remaining.length && <section className="smart-calendar-preview-day">
          <h3>{t("Time still needed", "尚未排入的学习时间")}</h3>
          <ul>{preview.remaining.map(item => <li key={item.key}>
            <span>{t(`${item.minutes} min`, `${item.minutes} 分钟`)}</span>
            <strong>{item.title}<small className="muted">{date(item.due)} · {time(item.due)}</small></strong>
          </li>)}</ul>
        </section>}
      </div>}
    </form>
  </Modal>;
}

export function CalendarSettingsDialog({ onClose, googleResult }: { onClose: () => void; googleResult?: string }) {
  const { data, user, t, toast, update, refresh } = useHub();
  const { timezone, locale, emailReminders, emailReminderMinutes } = data.profile;
  const [settings, setSettings] = useState<Settings>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const zones = [...new Set([timezone, "UTC", ...Intl.supportedValuesOf("timeZone")])];

  useEffect(() => {
    let active = true;
    const load = () => api<Settings>("calendar-tools/settings", undefined, "GET", user.id)
      .then(result => { if (active) setSettings(result); })
      .catch((error: Error) => { if (active) setError(error.message); });
    void load();
    const timer = window.setInterval(load,30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [user.id]);

  async function run(action: () => Promise<void>) {
    setPending(true);
    setError("");
    try { await action(); }
    catch (error) { setError((error as Error).message); }
    finally { setPending(false); }
  }

  async function google(action: "start" | "disconnect" | "sync") {
    return run(async () => {
      const result = await api<{ url?: string; pending?: boolean; pulled?: number; pushed?: number }>(
        `calendar-tools/google-${action}`, {}, "POST", user.id,
      );
      if (result.url) { window.location.assign(result.url); return; }
      if (action === "sync") {
        await refresh();
        toast(result.pending ? t("Remaining changes will retry on the next sync.", "其余更改将在下次同步时重试。") :
          t(`Pushed ${result.pushed} · Pulled ${result.pulled}`, `已同步至 Google ${result.pushed} 项 · 已从 Google 更新 ${result.pulled} 项`));
      }
      setSettings(await api<Settings>("calendar-tools/settings", undefined, "GET", user.id));
    });
  }

  return <Modal title={t("Calendar settings", "日历设置")} onClose={onClose}>
    <div className="stack smart-calendar-settings">
      <Field label={t("Calendar time zone", "日历时区")}>
        <select value={timezone} disabled={pending} onChange={event => void run(() => update({ timezone: event.target.value }))}>
          {zones.map(zone => <option key={zone}>{zone}</option>)}
        </select>
      </Field>
      <section className="stack">
        <h3><CalendarSync size={17}/>Google Calendar · {t("personal account", "个人账号")}</h3>
        <p className="muted">{t(
          "Calendar sync uses the personal Google account you sign in with. Google Classroom has its own connection and can use the same account or another one.",
          "Google 日历使用你登录的个人 Google 账号同步日程。Google 课堂有独立连接，可以使用同一个账号或其他 Google 账号。",
        )}</p>
        {settings?.google.connected && settings.google.accountEmail && <small className="muted">{
          t("Connected account", "已连接账号")} · {settings.google.accountEmail}</small>}
        {settings?.google.syncedAt && <small className="muted">{t("Last synced", "上次同步")} · {
          formatDate(settings.google.syncedAt, timezone, locale, { dateStyle: "medium", timeStyle: "short" })}</small>}
        {googleResult === "connected" && settings?.google.connected && !settings.google.syncedAt &&
          <small role="status">{t("Connected. The first sync will start automatically.", "已连接。首次同步将自动开始。")}</small>}
        {settings?.google.syncError && <small className="acad-warn" role="status">{
          settings.google.syncError === "retry" ? t("Sync will retry shortly.", "同步将在稍后重试。") :
          t("Reconnect to resume syncing.", "请重新连接以恢复同步。")}</small>}
        {googleResult === "account-mismatch" && <small className="acad-warn" role="status">{t(
          "Connect the same Google account you use to sign in to OSSD Hub.",
          "请连接你注册 OSSD Hub 时使用的同一个 Google 账号。")}</small>}
        {googleResult === "failed" && <small className="acad-warn" role="status">{t(
          "Google authorization did not finish. Try connecting again.", "Google 授权未完成，请重新连接。")}</small>}
        {!settings ? !error && <small role="status">{t("Loading…", "正在加载…")}</small> :
          user.guest ? <small className="muted">{t("Sign in to connect a Google account.", "登录后可连接 Google 账号。")}</small> :
          !settings.google.configured ? <small className="muted">{t("Google Calendar is unavailable on this server.", "此服务器尚未配置 Google Calendar。")}</small> :
          <div className="smart-calendar-actions">
            {settings.google.connected ? <>
              <button className="btn primary" disabled={pending} onClick={() => void google("sync")}>{t("Sync now", "立即同步")}</button>
              <button className="btn" disabled={pending} onClick={() => void google("start")}>{t("Reconnect", "重新连接")}</button>
              <button className="btn" disabled={pending} onClick={() => void google("disconnect")}>{t("Disconnect", "断开连接")}</button>
            </> : <button className="btn" disabled={pending} onClick={() => void google("start")}>{t("Connect Google Calendar", "连接 Google Calendar")}</button>}
          </div>}
      </section>
      <section className="stack">
        <h3><Bell size={17}/>{t("Email reminders", "邮件提醒")}</h3>
        {settings?.emailAvailable ? <>
          <label className="row"><input type="checkbox" disabled={pending} checked={emailReminders}
            onChange={event => void run(() => update({ emailReminders: event.target.checked }))}/>
            {t(`Send reminders to ${user.email}`, `将提醒发送至 ${user.email}`)}
          </label>
          {emailReminders && <Field label={t("Send before the event", "提前发送时间")}>
            <select value={emailReminderMinutes} disabled={pending} onChange={event => {
              const lead = emailReminderLeads.find(minutes => String(minutes) === event.target.value);
              if (lead) void run(() => update({ emailReminderMinutes: lead }));
            }}>
              <option value={15}>{t("15 minutes", "15 分钟")}</option>
              <option value={60}>{t("1 hour", "1 小时")}</option>
              <option value={1440}>{t("1 day", "1 天")}</option>
            </select>
          </Field>}
        </> : settings && <small className="muted">{user.guest ? t(
          "Sign in to receive reminders.", "登录后可接收提醒。") : t(
          "Email reminders are unavailable for this account.", "此账号目前无法使用邮件提醒。")}</small>}
      </section>
      {error && <p className="acad-warn" role="alert">{error}</p>}
      {pending && <small role="status">{t("Working…", "正在处理…")}</small>}
    </div>
  </Modal>;
}
