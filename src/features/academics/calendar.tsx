import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { BookOpen, Download, Plus, Settings2, Sparkles } from "lucide-react";
import { Loading, PageHeader } from "@/components/ui";
import { api, useHub } from "@/lib/store";
import { calendarFile } from "@/lib/calendar-file";
import { toUTC } from "@/lib/dates";
import { eventTypes, type Assignment, type State } from "@/lib/model";
import type { ScheduleItem } from "./schedule";
import { CourseFilter, options, term } from "./shared";
import { CalendarSettingsDialog, StudyPlanDialog } from "./smart-calendar";

const Schedule = dynamic(() => import("./schedule"), {
  ssr: false,
  loading: Loading,
});

function deadline(a: Assignment): ScheduleItem {
  return { id: a.id, courseId: a.courseId, kind: "assignment", title: a.title,
    type: a.type === "Exam" || a.type === "Quiz" ? a.type : "Assignment Deadline", start: a.dueDate };
}

function scheduleItems(data: State, sessionTitle: string, assignments?: Assignment[]) {
  const items = (assignments ?? data.assignments).filter(a => !a.calendarHidden).map(deadline);
  if (!assignments) {
    data.calendar.forEach(e => items.push({
      id:e.id, kind:"calendar", type:e.type, title:e.title, start:e.allDay?.start ?? e.startAt,
      end:e.allDay?.end ?? e.endAt, courseId:e.courseId,
    }));
    data.plans.forEach(p => items.push({
      id:p.id, kind:"plan", type:"Study Task", title:p.title, start:p.startAt, end:p.endAt, courseId:p.courseId,
    }));
    data.sessions.filter(s => s.status === "Completed" && s.endedAt && s.durationSeconds > 0).forEach(s => items.push({
      id:s.id, kind:"session", type:"Study Session", title:s.notes || sessionTitle,
      start:s.startedAt, end:s.endedAt!, courseId:s.courseId,
    }));
  }
  return items;
}

function filteredItems(items: ScheduleItem[], courseId: string, type: string) {
  return items.filter(item => (!courseId || item.courseId === courseId) && (!type || item.type === type));
}

export function AcademicCalendar({ courseId, assignments, type = "" }: {
  courseId: string; assignments?: Assignment[]; type?: string;
}) {
  const { t, data, open, save } = useHub();
  const router = useRouter();
  const items = filteredItems(scheduleItems(data, term(t, "Study Session"), assignments), courseId, type);
  return <Schedule
    items={items}
    onCreate={date => open(assignments ? "assignment" : "calendar", { date, courseId })}
    onSelect={i => i.kind === "session" ? router.push(`/study#${i.id}`) : open(i.kind, { id:i.id })}
    onMove={async (i, start, end) => {
      if (i.kind === "assignment") await save("assignments", { id:i.id, dueDate:start });
      else if (i.kind === "calendar" && start.length === 10 && end) {
        const tz = data.profile.timezone;
        await save("calendar", { id:i.id, allDay:{ start,end }, startAt:toUTC(`${start}T00:00`,tz), endAt:toUTC(`${end}T00:00`,tz) });
      } else if (i.kind !== "session") await save(i.kind === "plan" ? "plans" : "calendar", { id:i.id, startAt:start, endAt:end });
    }}
  />;
}

export function CalendarPage() {
  const { t, data, open, user, refresh } = useHub();
  const router = useRouter();
  const search = useSearchParams();
  const googleResult = search.get("google") || undefined;
  const agent = search.get("agent");
  const agentCourse = data.courses.find(c=>c.id===search.get("course"))?.id;
  const [dialog, setDialog] = useState<"settings" | "plan" | null>(googleResult ? "settings" : agent ? "plan" : null);
  const [courseId, setCourse] = useState("");
  const [type, setType] = useState("");
  useEffect(() => {
    if (user.guest) return;
    let active = true;
    let pending = false;
    let lastSync: string | null = null;
    async function tick() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const result = await api<{ syncedAt: string | null; pulled?: number }>("calendar-tools/google-refresh",{},"POST",user.id);
        if (active && (result.pulled || (result.syncedAt && result.syncedAt !== lastSync))) {
          lastSync = result.syncedAt;
          await refresh();
        }
      } catch {
        // The next tick retries and Calendar settings displays the sync status.
      } finally {
        pending = false;
      }
    }
    void tick();
    const timer = window.setInterval(tick,60_000);
    document.addEventListener("visibilitychange",tick);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",tick);
    };
  }, [user.guest,user.id,refresh]);
  function closeDialog() {
    setDialog(null);
    if (googleResult || agent) {
      const params = new URLSearchParams(search.toString());
      params.delete("google");
      if(agent){ params.delete("agent"); params.delete("course"); }
      const query = params.toString();
      router.replace(query ? `/calendar?${query}` : "/calendar", { scroll: false });
    }
  }
  const exportItems = filteredItems(scheduleItems(data, ""), courseId, type)
    .filter(item => item.kind === "assignment" ||
      (item.kind === "calendar" && ["Exam", "Quiz", "Assignment Deadline", "University Application Deadline"].includes(item.type)));

  function download() {
    const codes = new Map(data.courses.map(course => [course.id, course.code]));
    const events = exportItems.map(item => ({
      uid: `${item.kind}-${item.id}@scholaros`,
      title: [codes.get(item.courseId ?? ""), item.title].filter(Boolean).join(" · "),
      start: item.start, end: item.end,
    }));
    const url = URL.createObjectURL(new Blob([calendarFile(events)], { type: "text/calendar;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "ScholarOS-deadlines.ics";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="stack acad">
    <PageHeader title={t("Smart calendar", "智能日程中心")} subtitle={data.profile.timezone}>
      <button className="btn" onClick={() => setDialog("settings")}><Settings2 size={16}/>{t("Calendar settings", "日历设置")}</button>
      <button className="btn primary" onClick={() => setDialog("plan")}><Sparkles size={16}/>{t("Generate study plan", "生成学习计划")}</button>
    </PageHeader>
    <div className="acad-toolbar smart-calendar-toolbar">
      <div className="acad-filter">
        <CourseFilter value={courseId} onChange={setCourse} />
        <select value={type} onChange={e => setType(e.target.value)} aria-label={t("Event type", "日程类型")}>
          <option value="">{t("All events", "全部日程")}</option>
          {options(t, [...eventTypes, "Study Task"])}
        </select>
      </div>
      <div className="smart-calendar-actions">
        <button className="btn" disabled={!exportItems.length} onClick={download}
          title={t("Download deadlines and exams matching your filters", "下载符合当前筛选的截止日期和考试")}>
          <Download size={16}/>{t("Export deadlines (.ics)", "导出截止日期和考试 (.ics)")}
        </button>
        <button className="btn" onClick={() => open("plan", {courseId})}>
          <BookOpen size={16} />{t("Add study block", "添加学习时段")}
        </button>
        <button className="btn" onClick={() => open("calendar", {courseId})}>
          <Plus size={16} />{t("Add event", "添加日程")}
        </button>
      </div>
    </div>
    <AcademicCalendar courseId={courseId} type={type}/>
    {dialog === "plan" && <StudyPlanDialog initialCourse={agentCourse} initialArea={agent==="exam"?"exam":agent==="work"?"work":"all"} onClose={closeDialog}/>}
    {dialog === "settings" && <CalendarSettingsDialog onClose={closeDialog} googleResult={googleResult}/>}
  </div>;
}
