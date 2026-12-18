import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { addDays, dayKey, localInput, toUTC } from "../src/lib/dates";
import {
  activities, averageGrade, byDate, completedWeight, credits, gradeFor, heatmapRange,
  levelFor, requiredGrade, summarize, type Activity,
} from "../src/lib/metrics";
import { emptyState, schemas } from "../src/lib/model";

const at = "2024-02-29T16:00:00.000Z";
const stamps = () => ({ id: randomUUID(), createdAt: at, updatedAt: at });

test("course grades normalize only graded weights, including actual zero scores", () => {
  const state = emptyState();
  const course = { ...stamps(), ...schemas.courses.parse({ code: "ENG4U", name: "English" }) };
  state.courses.push(course);
  const courseId = course.id;
  const item = { title: "Practice", courseId };
  state.grades.push({ ...stamps(), ...schemas.grades.parse({ ...item, status: "Ungraded", weight: 40 }) });
  assert.equal(gradeFor(state, courseId), null);
  assert.equal(averageGrade(state), null);
  state.assignments.push({ ...stamps(), ...schemas.assignments.parse({
    ...item, dueDate: at, status: "Graded", score: 24, maxScore: 30, weight: 30,
  }) });
  state.grades.push({ ...stamps(), ...schemas.grades.parse({ ...item, score: 0, weight: 10 }) });
  assert.equal(completedWeight(state, courseId), 40);
  assert.equal(gradeFor(state, courseId), 60);
  assert.equal(averageGrade(state), 60);
  assert.equal(credits(state), 0);
  course.status = "Completed";
  assert.equal(credits(state), 1);
  course.status = "Dropped";
  assert.equal(averageGrade(state), null);
  assert.equal(credits(state), 0);
});

test("target grade distinguishes already met, unreachable and no remaining weight", () => {
  assert.equal(requiredGrade(80, 60, 85), 92.5);
  assert.equal(requiredGrade(0, 0, 90), 90);
  assert.equal(requiredGrade(90, 80, 60), 0);
  assert.equal(requiredGrade(80, 90, 95), 230);
  assert.equal(requiredGrade(100, 100, 95), null);
  assert.equal(requiredGrade(80, -1, 70), null);
});

test("a rolling year always contains 365 dates and a calendar year includes leap day", () => {
  for (const [now, year, count] of [
    ["2024-03-01", undefined, 365],
    ["2025-02-28", undefined, 365],
    ["2025-01-02", 2024, 366],
    ["2024-01-01", 2023, 365],
    ["2024-01-01", 2012, 366],
  ] as const) {
    const { start, end, days } = heatmapRange(now, year);
    assert.equal(new Date(days[0]).getUTCDay(), 1);
    assert.equal(days.length % 7, 0);
    const visible = days.filter(d => d >= start && d <= end);
    assert.equal(visible.length, count);
    assert.equal(visible[0], start);
    assert.equal(visible.at(-1), year ? `${year}-12-31` : now);
    assert.equal(new Set(visible).size, count);
    if (year === 2024) assert.ok(visible.includes("2024-02-29"));
  }
});

test("contribution levels use the 1, 2, 4 and 7 boundaries independently of duration", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 100].map(n => levelFor(n)), [0, 1, 2, 2, 3, 3, 3, 4, 4]);
  assert.equal(levelFor(3, [2, 4, 6, 8]), 1);
  const state = emptyState();
  const session = { ...stamps(), ...schemas.sessions.parse({
    status: "Completed", startedAt: "2024-02-29T14:00:00Z", endedAt: at, durationSeconds: 7200,
  }) };
  state.sessions.push(session, { ...session }, { ...session, ...stamps(), durationSeconds: 0 });
  const note = { ...stamps(), ...schemas.notes.parse({ title: "Section", content: "##   \n---" }) };
  state.notes.push(note);
  assert.equal(activities(state).length, 1);
  note.content = "A short explanation.";
  const list = activities(state);
  assert.equal(byDate(list).get("2024-03-01")?.length, 2);
  assert.equal(summarize(list, "2024-03-01").seconds, 7200);
  state.profile.timezone = "America/Toronto";
  assert.equal(byDate(activities(state)).get("2024-02-29")?.length, 2);
  state.sessions = [];
  assert.equal(summarize(activities(state), "2024-02-29").seconds, 0);
});

test("streaks count distinct dates, preserve past records and allow the rest of today", () => {
  const list: Activity[] = [5, 2, 1, 1, 0].map(i => ({
    type: "note_created", date: addDays("2024-02-28", i), at, id: randomUUID(), sourceId: randomUUID(),
    title: "Reading", courseId: "", seconds: 0,
  }));
  assert.deepEqual(summarize(list.slice(1), "2024-03-02"), {
    total: 4, seconds: 0, activeDays: 3, currentStreak: 3, longestStreak: 3,
  });
  assert.equal(summarize(list, "2024-03-04").currentStreak, 1);
  assert.equal(summarize(list, "2024-03-05").currentStreak, 1);
  assert.equal(summarize(list, "2024-03-06").currentStreak, 0);
  assert.equal(summarize(list, "2024-03-06").longestStreak, 3);
  assert.equal(summarize([], "2024-03-06").currentStreak, 0);
});

test("UTC conversion keeps local calendar dates stable across daylight saving time", () => {
  const tz = "America/Toronto";
  const before = toUTC("2024-03-10T01:30", tz);
  const after = toUTC("2024-03-10T03:30", tz);
  assert.equal(Date.parse(after) - Date.parse(before), 3600000);
  assert.equal(localInput(after, tz), "2024-03-10T03:30");
  assert.equal(dayKey("2024-03-10T04:30:00Z", tz), "2024-03-09");
  assert.equal(dayKey(at, "Asia/Shanghai"), "2024-03-01");
});
