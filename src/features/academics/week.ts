import { addDays, dayKey } from "@/lib/dates";
import { activities } from "@/lib/metrics";
import type { State } from "@/lib/model";

export function weekSummary(data: State, day: string) {
  const offset = (new Date(day).getUTCDay() + 6) % 7;
  const start = addDays(day, -offset);
  const days = Array.from({length:7}, (_,i) => addDays(start,i));
  const { timezone } = data.profile;
  const plans = data.plans.filter(p => dayKey(p.startAt,timezone) <= days[6] && dayKey(p.endAt,timezone) >= start)
    .sort((a,b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  const completed = plans.filter(p => p.status === "Completed").length;
  const byCourse = new Map<string, number>();
  const byDay = new Map<string, number>();
  let total = 0;
  for (const activity of activities(data)) {
    if (activity.type !== "study_session" || !days.includes(activity.date)) continue;
    total += activity.seconds;
    byCourse.set(activity.courseId, (byCourse.get(activity.courseId) || 0) + activity.seconds);
    byDay.set(activity.date, (byDay.get(activity.date) || 0) + activity.seconds);
  }
  return { plans, completed, days, byCourse, byDay, total };
}
