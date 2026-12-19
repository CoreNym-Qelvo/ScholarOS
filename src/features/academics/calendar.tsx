import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Loading, PageHeader } from "@/components/ui";
import { useHub } from "@/lib/store";
import { eventTypes, type Assignment } from "@/lib/model";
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

export function AcademicCalendar({ courseId, assignments, type = "" }: {
  courseId: string; assignments?: Assignment[]; type?: string;
}) {
  const { t, data, open, save } = useHub();
  const router = useRouter();
  const items = (assignments ?? data.assignments).map(deadline);
  if (!assignments) {
    data.calendar.forEach(e => items.push({
      id:e.id, kind:"calendar", type:e.type, title:e.title, start:e.startAt, end:e.endAt, courseId:e.courseId,
    }));
    data.plans.forEach(p => items.push({
      id:p.id, kind:"plan", type:"Study Task", title:p.title, start:p.startAt, end:p.endAt, courseId:p.courseId,
    }));
    data.sessions.filter(s => s.status === "Completed" && s.endedAt && s.durationSeconds > 0).forEach(s => items.push({
      id:s.id, kind:"session", type:"Study Session", title:s.notes || term(t,"Study Session"),
      start:s.startedAt, end:s.endedAt!, courseId:s.courseId,
    }));
  }
  return <Schedule
    items={items.filter(i => (!courseId || i.courseId === courseId) && (!type || i.type === type))}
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
  return <div className="stack acad">
    <PageHeader title={t("Calendar", "日历")} subtitle={data.profile.timezone}>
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
