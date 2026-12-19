import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import rules from "../src/lib/rules.json";
import { emptyState, type Course } from "../src/lib/model";
import { previewGraduation } from "../src/features/academics/graduation-preview";
import { planDraft, type Choice } from "../src/features/semester-options";
import { saveRecord } from "../src/server/mutations";

const current = rules[0];
const existing = (course: Course): Choice => ({ kind: "existing", courseId: course.id });
const planned = (code: string, credits = 1): Choice => ({ kind: "new", code, name: code, credits });

test("graduation preview uses completed history, credits the draft once, and respects math grade and credit caps", () => {
  const state = emptyState();
  const english = saveRecord(state, "courses", randomUUID(), {
    code: "ENG4U1", name: "English", status: "Completed", credits: 1,
  }, true) as Course;
  const draft = planDraft(null);
  draft[0].courses = [
    existing(english), planned("ENG4U"), planned("MHF4U"), planned("MCV4U"), planned("ICS4U"),
    planned("CHV2O", 0.5), planned("TAS1O"), planned("TNA4Y", 3), planned("KLCCA", 0),
  ];
  const before = structuredClone(state);
  const result = previewGraduation(state, draft, current);
  const row = (name: string) => result.rows.find(item => item.name === name)!;
  assert.deepEqual(state, before);
  assert.equal(result.earned, 1);
  assert.equal(result.selected, 7.5);
  assert.equal(result.remaining, 24.5);
  assert.deepEqual(row("English"), { name: "English", required: 4, earned: 1, planned: 0, plannedCodes: [], remaining: 3 });
  assert.equal(row("Mathematics").remaining, 2);
  assert.deepEqual(row("STEM-related course group").plannedCodes, ["ICS4U"]);
  assert.deepEqual(row("Technological education (Grade 9 or 10)").plannedCodes, ["TAS1O"]);
  assert.deepEqual(row("Electives").plannedCodes, ["MCV4U"]);
  assert.equal(row("Civics and citizenship").remaining, 0);
  assert.deepEqual(result.review, ["TNA4Y"]);
  assert.equal(result.other.every(item => item.status === "Not Started"), true);
});

test("graduation preview honors explicit mappings and ignores courses awaiting verification", () => {
  const state = emptyState();
  const courseId = randomUUID(), pendingId = randomUUID();
  saveRecord(state, "courses", courseId, { code: "CUSTOM", name: "English transfer", credits: 1, status: "Completed" }, true);
  saveRecord(state, "courses", pendingId, { code: "MTH1W", name: "Math", credits: 1, status: "Completed" }, true);
  for (const [requirementKey, id, status] of [
    ["English", courseId, "Completed"], ["Mathematics", pendingId, "Needs Verification"],
  ]) {
    saveRecord(state, "graduation", randomUUID(), { ruleId: current.id, requirementKey, courseIds: [id], status }, true);
  }
  const result = previewGraduation(state, planDraft(null), current);
  assert.equal(result.earned, 2);
  assert.equal(result.remaining, 29);
  assert.equal(result.rows.find(row => row.name === "English")?.earned, 1);
  assert.equal(result.rows.find(row => row.name === "Mathematics")?.earned, 0);
  assert.deepEqual(result.review, ["MTH1W"]);

  const older = rules[2];
  const draft = planDraft(null);
  draft[0].courses = [planned("MHF4U"), planned("MCV4U"), planned("MDM4U"), planned("ICS4U")];
  const oldPreview = previewGraduation(state, draft, older);
  assert.equal(oldPreview.rows.find(row => row.name === "Mathematics")?.remaining, 0);
  assert.deepEqual(oldPreview.rows.find(row => row.name === "Group 3")?.plannedCodes, ["ICS4U"]);
  const custom = { ...current, id: "custom", groups: [{ name: "Project", credits: 1 }] };
  assert.equal(previewGraduation(state, draft, custom).rows.every(row => row.earned + row.planned === 0), true);
});
