"use client";

import FullCalendar from "@fullcalendar/react";
import type { EventApi } from "@fullcalendar/core";
import zhCN from "@fullcalendar/core/locales/zh-cn";
import dayGrid from "@fullcalendar/daygrid";
import timeGrid from "@fullcalendar/timegrid";
import list from "@fullcalendar/list";
import interaction from "@fullcalendar/interaction";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { z } from "zod";
import { localInput, today, toUTC } from "@/lib/dates";
import { useHub } from "@/lib/store";
import { DateNav, Tabs, term } from "./shared";

export type ScheduleItem = {
  id: string;
  title: string;
  type: string;
  start: string;
  end?: string;
  courseId?: string | null;
  kind: "calendar" | "assignment" | "plan" | "session";
};

const plugins = [dayGrid, timeGrid, list, interaction];
const eventColor: Record<string, string> = {
  Exam: "#ffc39b", Quiz: "#fbe196", "Study Session": "#98e1c8", "Study Task": "#9fd5f6",
  "Personal Event": "#ffbcd6",
  "University Application Deadline": "#c6dd90",
};

export default function Schedule({ items, onCreate, onSelect, onMove }: {
  items: ScheduleItem[];
  onCreate: (date: string) => void;
  onSelect: (item: ScheduleItem) => void;
  onMove: (item: ScheduleItem, start: string, end?: string) => Promise<void>;
}) {
  const { t, data, toast } = useHub();
  const tz = data.profile.timezone;
  const day = z.iso.date().safeParse(useSearchParams().get("date"));
  const initialDate = day.success ? day.data : undefined;
  const ref = useRef<FullCalendar>(null);
  const [title, setTitle] = useState("");
  const [view, setView] = useState("dayGridMonth");
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 680px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 680px)");
    const change = () => setCompact(query.matches);
    query.addEventListener("change",change);
    return () => query.removeEventListener("change",change);
  },[]);
  const courseNames = new Map(data.courses.map(c => [c.id, c.code]));
  const views = [
    ["dayGridMonth", t("Month", "月")], ["timeGridWeek", t("Week", "周")],
    ["timeGridDay", t("Day", "日")], ["listMonth", t("Agenda", "议程")],
  ] as const;

  // Give FullCalendar the user's wall clock on a neutral UTC grid. Convert only at the boundaries.
  const events = items.map(item => ({
    id: item.id,
    title: [courseNames.get(item.courseId || ""), item.title].filter(Boolean).join(" · "),
    start: item.start.length === 10 ? item.start : localInput(item.start, tz),
    end: item.end?.length === 10 ? item.end : item.end ? localInput(item.end, tz) : undefined,
    allDay: item.start.length === 10,
    editable: item.kind !== "session",
    durationEditable: !!item.end && item.kind !== "session",
    color: eventColor[item.type] ?? "#cfbcfd",
    textColor: "#19191c",
    extendedProps: { item },
  }));
  async function move({ event, revert }: { event: EventApi; revert: () => void }) {
    const item = event.extendedProps.item as ScheduleItem;
    if (!event.start || item.kind === "session") return revert();
    if (event.allDay !== (item.start.length === 10)) return revert();
    const wallStart = event.start.toISOString().slice(0, 16);
    const wallEnd = item.end && event.end ? event.end.toISOString().slice(0, 16) : undefined;
    try {
      if (event.allDay) {
        if (!wallEnd) return revert();
        await onMove(item, wallStart.slice(0,10), wallEnd.slice(0,10));
        return;
      }
      const start = toUTC(wallStart, tz);
      const end = wallEnd ? toUTC(wallEnd, tz) : undefined;
      if (localInput(start, tz) !== wallStart || (end && (localInput(end, tz) !== wallEnd || end <= start))) {
        toast(t("Invalid time in your time zone.", "所选时间在当前时区内无效。"));
        return revert();
      }
      await onMove(item, start, end);
    } catch {
      revert();
    }
  }
  return <section className="acad-calendar panel stack">
    <div className="acad-toolbar">
      <div className="acad-calendar-controls">
        <h2>{title}</h2>
        <DateNav previous={() => ref.current?.getApi().prev()} next={() => ref.current?.getApi().next()}
          reset={() => ref.current?.getApi().gotoDate(today(tz))} />
      </div>
      <Tabs items={views} active={view} onSelect={v => ref.current?.getApi().changeView(v)} />
    </div>
    <div className={`acad-calendar-body ${view}`}>
      <FullCalendar
        key={initialDate} ref={ref} plugins={plugins} headerToolbar={false}
        initialDate={initialDate} initialView={initialDate ? "timeGridDay" : "dayGridMonth"}
        timeZone="UTC" now={() => localInput(new Date().toISOString(), tz)} firstDay={1}
        locale={data.profile.locale.startsWith("zh") ? zhCN : "en"} height={view.startsWith("timeGrid") ? 650 : "auto"}
        slotDuration="00:30:00" scrollTime="07:00:00" nowIndicator allDaySlot={events.some(event => event.allDay)}
        defaultTimedEventDuration="00:01:00" eventMinHeight={20}
        fixedWeekCount={false} dayMaxEvents={compact ? 0 : 3} eventDisplay="block" displayEventEnd={false}
        moreLinkText={n => compact ? `${n}` : t(`+${n} more`,`另有 ${n} 项`)}
        eventTimeFormat={{hour:"2-digit",minute:"2-digit",hour12:false}} events={events}
        dayHeaderFormat={view === "dayGridMonth" ? { weekday: "short" } : { weekday: "short", day: "numeric" }}
        eventDrop={move} eventResize={move} longPressDelay={400}
        noEventsText={t("No events this month", "本月没有日程")}
        datesSet={({ view: active }) => { setTitle(active.title); setView(active.type); }}
        eventDidMount={({ el, event }) => {
          el.title = `${term(t, event.extendedProps.item.type)}: ${event.title}`;
        }}
        eventClick={({ event }) => onSelect(event.extendedProps.item)}
        dateClick={({ dateStr }) => onCreate(dateStr.slice(0, 16))}
      />
    </div>
  </section>;
}
