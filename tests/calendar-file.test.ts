import assert from "node:assert/strict";
import test from "node:test";
import { calendarFile } from "../src/lib/calendar-file";

test("iCalendar escapes multiline titles and folds UTF-8 lines within 75 bytes", () => {
  const name = "作业".repeat(20) + ", 第一部分; \\练习\r\n老师反馈";
  const value = calendarFile([
    { uid: "assignment-one@scholaros", title: name, start: "2026-12-22T08:15:00+08:00" },
  ], "2026-12-19T02:03:04Z");
  assert.ok(value.split("\r\n").every(line => Buffer.byteLength(line) <= 75));
  const unfolded = value.replaceAll("\r\n ", "");
  assert.ok(unfolded.includes("DTSTART:20261222T001500Z\r\n"));
  assert.ok(unfolded.includes("DTSTAMP:20261219T020304Z\r\n"));
  assert.ok(unfolded.includes("SUMMARY:" + "作业".repeat(20) + "\\, 第一部分\\; \\\\练习\\n老师反馈\r\n"));
  assert.ok(unfolded.endsWith("END:VCALENDAR\r\n"));
});
