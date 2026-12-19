import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Download, Plus } from "lucide-react";
import { Loading, PageHeader } from "@/components/ui";
import { useHub } from "@/lib/store";
import { calendarFile } from "@/lib/calendar-file";
import { eventTypes, type Assignment, type State } from "@/lib/model";
import type { ScheduleItem } from "./schedule";
import { CourseFilter, options, term } from "./shared";

const Schedule = dynamic(() => import("./schedule"), {
  ssr: false,
  loading: Loading,
});

function deadline(a: Assignment): ScheduleItem {
  return { id: a.id, courseId: a.courseId, kind: "assignment", title: a.title,
    type: a.type === "Exam" || a.type === "Quiz" ? a.type : "Assignment Deadline", start: a.dueDate };
}

function scheduleItems(data: State, sessionTitle: string, assignments?: Assignment[]) {
  const items = (assignments ?? data.assignments).map(deadline);
  if (!assignments) {
    data.calendar.forEach(e => items.push({
      id:e.id, kind:"calendar", type:e.type, title:e.title, start:e.startAt, end:e.endAt, courseId:e.courseId,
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
      else if (i.kind !== "session") await save(i.kind === "plan" ? "plans" : "calendar", { id:i.id, startAt:start, endAt:end });
    }}
  />;
}

export function CalendarPage() {
  const { t, data, open } = useHub();
  const [courseId, setCourse] = useState("");
  const [type, setType] = useState("");
  const exportItems = filteredItems(scheduleItems(data, ""), courseId, type)
    .filter(item => item.kind === "assignment" ||
      (item.kind === "calendar" && ["Exam", "Quiz", "Assignment Deadline"].includes(item.type)));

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
    <PageHeader title={t("Calendar", "日历")} subtitle={data.profile.timezone}>
      <button className="btn" disabled={!exportItems.length} onClick={download}
        title={t("Download deadlines and exams matching your filters", "下载符合当前筛选的作业截止日期和考试")}>
        <Download size={16}/>{t("Export deadlines (.ics)", "导出作业和考试 (.ics)")}
      </button>
      <button className="btn primary" onClick={() => open("calendar", {courseId})}>
        <Plus size={16} />{t("Add event", "添加日程")}
      </button>
    </PageHeader>
    <div className="acad-toolbar">
      <div className="acad-filter">
        <CourseFilter value={courseId} onChange={setCourse} />
        <select value={type} onChange={e => setType(e.target.value)} aria-label={t("Event type", "日程类型")}>
          <option value="">{t("All events", "全部日程")}</option>
          {options(t, [...eventTypes, "Study Task"])}
        </select>
      </div>
    </div>
    <AcademicCalendar courseId={courseId} type={type}/>
  </div>;
}
