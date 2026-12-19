import { addDays, dayKey } from "@/lib/dates";
import { activities, averageGrade, gradeFor, isDone, summarize } from "@/lib/metrics";
import type { State } from "@/lib/model";

export function reportFor(data: State, start: string, end: string) {
  const tz = data.profile.timezone;
  const within = (date: string) => date >= start && date <= end;
  const records = activities(data).filter(a => within(a.date));
  const stats = summarize(records, end);
  const due = data.assignments.filter(a => within(dayKey(a.dueDate, tz)));
  const done = due.filter(isDone).length;
  const assessments = {
    ...data,
    assignments: data.assignments.filter(a => within(dayKey(a.submittedAt || a.createdAt,tz))),
    grades: data.grades.filter(g => within(dayKey(g.gradedAt || g.createdAt,tz))),
  };
  const performance = data.courses.filter(c => c.status !== "Dropped").flatMap(c => {
    const grade = gradeFor(assessments, c.id);
    return grade === null ? [] : [{ code:c.code, grade, target:c.targetGrade }];
  });

  const span = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
  // Preserve daily resolution for short windows and limit the number of bars for long custom ranges.
  const step = span <= 7 ? 1 : 7 * Math.ceil(span / (7 * 54));
  const series = Array.from({length:Math.ceil(span / step)}, (_,i) => ({
    date:addDays(start,i * step), until:addDays(start,Math.min(span-1,(i+1)*step-1)), hours:0,
  }));
  const courses = new Map(data.courses.map(c => [c.id,c]));
  const totals = new Map<string, number>();
  for (const record of records) {
    if (!record.seconds) continue;
    const day = Math.round((Date.parse(record.date)-Date.parse(start)) / 86400000);
    series[Math.floor(day/step)].hours += record.seconds / 3600;
    totals.set(record.courseId, (totals.get(record.courseId) || 0) + record.seconds);
  }
  const distribution = Array.from(totals, ([id, seconds]) => ({
    code:courses.get(id)?.code, color:courses.get(id)?.color, seconds,
  })).sort((a,b) => b.seconds - a.seconds);

  return { stats, series, step, performance, distribution, due:due.length, done, average:averageGrade(assessments) };
}
