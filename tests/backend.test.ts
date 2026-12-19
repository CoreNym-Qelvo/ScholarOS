import { randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { courseColors, emptyState, profileSchema, type SemesterInput } from "../src/lib/model";
import { activities } from "../src/lib/metrics";
import { createId, deleteRecord, saveRecord, saveSemesterPlan, study, updateProfile } from "../src/server/mutations";
import { fileType } from "../src/server/files";
import { secureCookies, validOrigin } from "../src/server/http";
import { defaults } from "../src/server/rules";
import { callback } from "../src/server/auth";

function workspace() {
  const state = emptyState();
  const courseId = randomUUID();
  saveRecord(state, "courses", courseId, { name: "English", code: "ENG4U", status: "Completed" }, true);
  return { state, courseId };
}

const emptyTerm: SemesterInput = { targetCredits: 0, courses: [] };
const math = { kind: "new", code: "MHF4U", name: "Advanced Functions", credits: 1 } as const;
const semester = (...courses: SemesterInput["courses"]): SemesterInput => ({ targetCredits: 1.5, courses });

test("new accounts finish onboarding with a four-semester plan and preserve validated school information", () => {
  const state = emptyState();
  const owner = randomUUID(), plan = { semesters: [semester(math), emptyTerm, emptyTerm, emptyTerm] };
  assert.equal(state.profile.academicSetupPending, false);
  assert.equal(state.profile.semesterSetupStarted, false);
  assert.equal(state.profile.semesterPlan, null);
  assert.throws(() => profileSchema.parse({ semesterPlan: [] }));
  state.profile.academicSetupPending = true;
  const school = {
    schoolName: "High School", schoolType: "online", schoolWebsite: "https://school.test",
    program: "OSSD", currentGrade: "11", enrollmentDate: "2026-09-01",
    expectedGraduation: "2028-06-30", schoolRequirements: "Submit a final project",
  };
  assert.throws(() => updateProfile(state, { ...school, currentGrade: "13" }));
  assert.throws(() => updateProfile(state, { ...school, expectedGraduation: "2020-01-01" }));
  assert.throws(() => updateProfile(state, { ...school, schoolWebsite: "file:///test" }));
  assert.equal(state.profile.academicSetupPending, true);
  assert.throws(() => updateProfile(state, { academicSetupPending: false }), /semester planner/);
  assert.throws(() => saveSemesterPlan(state, plan, owner), /academic setup/);
  updateProfile(state, { ...school, semesterSetupStarted: true });
  assert.equal(state.profile.academicSetupPending, true);
  updateProfile(state, { semesterSetupStarted: false });
  assert.throws(() => saveSemesterPlan(state, plan, owner), /academic setup/);
  updateProfile(state, { currentGrade: "12", semesterSetupStarted: true });
  saveSemesterPlan(state, plan, owner);
  assert.equal(state.courses[0].gradeLevel, "12");
  assert.equal(state.courses[0].school, school.schoolName);
  assert.equal(state.courses[0].schoolWebsite, school.schoolWebsite);
  assert.throws(() => updateProfile(state, { semesterPlan: null }), /semester planner/);
  updateProfile(state, { locale: "zh", academicSetupPending: true, semesterSetupStarted: true });
  assert.equal(state.profile.academicSetupPending, false);
  assert.equal(state.profile.semesterSetupStarted, false);
  assert.equal(state.profile.schoolRequirements, school.schoolRequirements);
  assert.equal(state.profile.expectedGraduation, school.expectedGraduation);
});

test("four terms support existing, copied and new courses with retries, changes and removals", () => {
  const { state, courseId } = workspace();
  const owner = randomUUID(), templateId = randomUUID(), key = randomUUID();
  const original = structuredClone(state.courses[0]);
  const template = {
    name: "Calculus", code: "MCV4U", school: "First School", gradingRules: "Exam 30%",
    schoolWebsite: "https://first.test", description: "Derivatives", gradeLevel: "12", credits: 0.5,
  };
  saveRecord(state, "courseTemplates", templateId, template, true);
  const input = { semesters: [
    semester({ kind: "existing", courseId }), semester({ kind: "template", templateId }),
    semester({ ...math, gradeLevel: "11", subject: "Mathematics" }), emptyTerm,
  ] };
  const plan = saveSemesterPlan(state, input, owner, key).semesterPlan!;
  assert.equal(plan.length, 4);
  assert.deepEqual(plan[0], { targetCredits: 1.5, courseIds: [courseId] });
  assert.deepEqual(state.courses.find(c => c.id === courseId), original);
  const copied = state.courses.find(c => c.id === plan[1].courseIds[0])!;
  const created = state.courses.find(c => c.id === plan[2].courseIds[0])!;
  assert.notEqual(copied.id, templateId);
  assert.equal(copied.status, "Not Started");
  assert.equal(copied.color, courseColors[1]);
  assert.equal(copied.credits, 0.5);
  assert.equal(copied.school, template.school);
  assert.equal(copied.gradingRules, template.gradingRules);
  assert.equal(created.status, "Not Started");
  assert.equal(created.color, courseColors[2]);
  assert.equal(created.gradeLevel, "11");
  assert.equal(created.subject, "Mathematics");
  saveRecord(state, "courses", created.id, { status: "In Progress" }, false);
  assert.deepEqual(saveSemesterPlan(state, input, owner, key).semesterPlan, plan);
  assert.deepEqual(saveSemesterPlan(state, input, owner, randomUUID()).semesterPlan, plan);
  assert.equal(state.courses.length, 3);
  assert.equal(state.courses.find(c => c.id === created.id)?.status, "In Progress");
  assert.throws(() => saveRecord(state, "courses", created.id, { code: "M CV4u" }, false), /only appear once/);
  const changed = saveSemesterPlan(state, {
    semesters: [input.semesters[2], input.semesters[1], emptyTerm, emptyTerm],
  }, owner).semesterPlan!;
  assert.equal(state.courses.length, 3);
  assert.deepEqual(changed[0].courseIds, [created.id]);
  deleteRecord(state, "courseTemplates", templateId);
  assert.deepEqual(changed[1].courseIds, [copied.id]);
  deleteRecord(state, "courses", copied.id);
  assert.deepEqual(changed[1], { targetCredits: 1.5, courseIds: [] });
  saveRecord(state, "courses", created.id, { status: "Dropped" }, false);
  assert.deepEqual(changed[0], { targetCredits: 1.5, courseIds: [] });
  assert.deepEqual(profileSchema.parse(state.profile).semesterPlan, changed);
  assert.equal(activities(state).length, 0);
});

test("invalid semester choices never leave a partial plan or create courses", () => {
  const { state, courseId } = workspace();
  const owner = randomUUID(), dropped = randomUUID();
  saveRecord(state, "courses", dropped, { name: "Music", code: "AMU4M", status: "Dropped" }, true);
  const existing = { kind: "existing", courseId } as const;
  const before = structuredClone(state);
  const invalid = (terms: unknown[], message: RegExp) => {
    assert.throws(() => saveSemesterPlan(state, { semesters: terms }, owner), message);
    assert.deepEqual(state, before);
  };
  invalid([emptyTerm], /four semesters/);
  for (const targetCredits of [-1, 30.01, "1"]) {
    invalid([{ targetCredits, courses: [math] }, emptyTerm, emptyTerm, emptyTerm], /credit targets/);
  }
  invalid([semester(math), semester(), emptyTerm, emptyTerm], /at least one/);
  invalid([{ ...emptyTerm, courses: [math] }, emptyTerm, emptyTerm, emptyTerm], /zero target/);
  invalid([{ ...emptyTerm, courses: [existing] }, emptyTerm, emptyTerm, emptyTerm], /zero target/);
  invalid([semester(existing), semester(existing), emptyTerm, emptyTerm], /only appear once/);
  invalid([semester(math), semester({ ...math, code: "m H f4 u" }), emptyTerm, emptyTerm], /only appear once/);
  invalid([semester(math), semester({ ...existing, courseId: dropped }), emptyTerm, emptyTerm], /Dropped/);
  invalid([semester(math), semester({ ...existing, courseId: randomUUID() }), emptyTerm, emptyTerm], /not found/);
  invalid([semester(math), semester({ kind: "template", templateId: randomUUID() }), emptyTerm, emptyTerm], /not found/);
  invalid([semester({ ...math, code: "Eng 4u" }), emptyTerm, emptyTerm, emptyTerm], /already exists/);
  invalid([semester({ ...math, credits: -0.5 }), emptyTerm, emptyTerm, emptyTerm], /credit values/);
  invalid([semester({ ...math, name: "" }), emptyTerm, emptyTerm, emptyTerm], /credit values/);
});

test("templates and courses remain independent across school changes, edits and deletions", () => {
  const state = emptyState();
  const templateId = randomUUID(), courseId = randomUUID();
  const template = {
    school: "First School", schoolWebsite: "https://first.test", code: "ENG4U", name: "English",
    description: "Literature and writing", gradingRules: "Exam 30%", semesterSchedule: "Fall term",
    gradeLevel: "12", credits: 1, startDate: "2026-09-01", endDate: "2027-01-31",
  };
  for (const invalid of [{ school: "" }, { name: " " }, { code: "" }, { credits: -1 }, { endDate: "2025-01-01" }]) {
    assert.throws(() => saveRecord(state, "courseTemplates", templateId, { ...template, ...invalid }, true));
  }
  updateProfile(state, { schoolName: template.school });
  saveRecord(state, "courseTemplates", templateId, template, true);
  saveRecord(state, "courses", courseId, { ...state.courseTemplates[0] }, true);
  updateProfile(state, { schoolName: "Second School" });
  saveRecord(state, "courseTemplates", templateId, { gradingRules: "Exam 40%" }, false);
  assert.equal(state.courses[0].id, courseId);
  assert.equal(state.courses[0].school, template.school);
  assert.equal(state.courses[0].gradingRules, template.gradingRules);
  assert.equal(state.courseTemplates[0].school, template.school);
  assert.equal(state.courseTemplates[0].gradingRules, "Exam 40%");
  deleteRecord(state, "courseTemplates", templateId);
  assert.equal(state.courses[0].semesterSchedule, template.semesterSchedule);
  saveRecord(state, "courseTemplates", templateId, { ...state.courses[0] }, true);
  deleteRecord(state, "courses", courseId);
  assert.equal(state.courseTemplates[0].description, template.description);
  assert.equal(activities(state).length, 0);
});

test("request keys deduplicate writes per operation and owner", () => {
  const { state, courseId } = workspace();
  const user = randomUUID(), key = randomUUID();
  const id = createId(user, "assignments", key);
  assert.notEqual(id, createId(randomUUID(), "assignments", key));
  assert.notEqual(id, createId(user, "grades", key));
  const assignment = { title: "Test", courseId, dueDate: "2025-09-01T00:00:00Z", status: "Submitted",
    submittedAt: "1999-01-01T00:00:00Z", createdAt: "1999-01-01T00:00:00Z", id: randomUUID() };
  saveRecord(state, "assignments", id, assignment, true);
  saveRecord(state, "assignments", createId(user, "assignments", key), assignment, true);
  assert.equal(state.assignments.length, 1);
  assert.equal(state.assignments[0].id, id);
  const original = state.assignments[0].submittedAt;
  assert.notEqual(original, assignment.submittedAt);
  assert.equal(activities(state).length, 1);
  saveRecord(state, "assignments", id, { status: "Graded", score: 73 }, false);
  assert.equal(state.assignments[0].submittedAt, original);
  saveRecord(state, "assignments", id, { status: "In Progress" }, false);
  assert.equal(activities(state).length, 0);
});

test("assessment checks include ungraded weights and reject unowned references", () => {
  const { state, courseId } = workspace();
  const a = { title: "Paper", courseId, weight: 60, dueDate: "2026-01-01T10:00:00+08:00" };
  saveRecord(state, "assignments", randomUUID(), a, true);
  assert.equal(state.assignments[0].dueDate, "2026-01-01T02:00:00.000Z");
  assert.throws(() => saveRecord(state, "assignments", randomUUID(), { ...a, courseId: randomUUID() }, true), /not found/);
  assert.throws(() => saveRecord(state, "assignments", randomUUID(), { ...a, attachmentId: randomUUID() }, true), /not found/);
  assert.throws(() => saveRecord(state, "grades", randomUUID(), { ...a, score: 99 }, true), /weight/);
  assert.throws(() => saveRecord(state, "grades", randomUUID(), { ...a, score: 101, weight: 40 }, true), /score/);
  assert.throws(() => updateProfile(state, { avatar: `/api/uploads/${randomUUID()}` }), /not found/);
  saveRecord(state, "grades", randomUUID(), { ...a, score: 0, weight: 40 }, true);
  saveRecord(state, "notes", randomUUID(), { courseId, title: "Notes", content: "Original passage" }, true);
  deleteRecord(state, "courses", courseId);
  assert.equal(state.notes[0].courseId, "");
  assert.equal(state.assignments.length + state.grades.length, 0);
});

test("one running timer per user, paused time excluded, completion and deletion reconciled", () => {
  const { state, courseId } = workspace();
  const origin = Date.parse("2026-01-01T00:00:00Z");
  const id = randomUUID();
  study(state, "start", { courseId }, id, origin);
  study(state, "start", { courseId }, id, origin);
  assert.throws(() => study(state, "start", {}, randomUUID(), origin), /in progress/);
  study(state, "pause", { id }, "", origin + 2000);
  study(state, "resume", { id }, "", origin + 61000);
  study(state, "finish", { id }, "", origin + 70000);
  study(state, "finish", { id }, "", origin + 77000);
  assert.equal(activities(state).length, 1);
  assert.equal(state.sessions[0].durationSeconds, 11);
  deleteRecord(state, "sessions", id);
  assert.equal(activities(state).length, 0);
});

test("manual study duration is computed on the server with long session confirmation", () => {
  const state = emptyState();
  const body = { startedAt: "2025-12-01T01:00:00Z", endedAt: "2025-12-01T11:00:00Z", durationSeconds: 1 };
  const now = Date.parse("2025-12-01T11:01:00Z");
  assert.throws(() => study(state, "manual", body, randomUUID(), now), /confirm/);
  assert.throws(() => study(state, "manual", { ...body, endedAt: body.startedAt }, randomUUID(), now), /duration/);
  assert.throws(() => study(state, "manual", body, randomUUID(), now - 60001), /future/);
  const entry = study(state, "manual", { ...body, confirmed: true }, randomUUID(), now);
  assert.equal(entry.durationSeconds, 36000);
  assert.equal(entry.manual, true);
  assert.throws(() => study(state, "manual", { ...body, confirmed: true }, randomUUID(), now), /already/);
});

test("word reviews advance the schedule atomically and only once", () => {
  const { state, courseId } = workspace();
  const wordId = randomUUID(), id = randomUUID();
  saveRecord(state, "words", wordId, { word: "Evidence", courseId }, true);
  const review = { wordId, title: "Practice" };
  saveRecord(state, "reviews", id, review, true);
  saveRecord(state, "reviews", id, review, true);
  const word = state.words[0];
  assert.equal(word.level, 1);
  assert.equal(Date.parse(word.nextReview!) - Date.parse(word.updatedAt), 86400000);
  saveRecord(state, "reviews", randomUUID(), { ...review, success: false }, true);
  assert.equal(word.level, 0);
  assert.equal(Date.parse(word.nextReview!) - Date.parse(word.updatedAt), 600000);
  assert.equal(activities(state).length, 2);
});

test("graduation records use versioned requirements and cannot double count a course", () => {
  const { state, courseId } = workspace();
  const rule = defaults[0];
  const record = { ruleId: rule.id, requirementKey: rule.groups[0].name, courseIds: [courseId], status: "In Progress" };
  saveRecord(state, "graduation", randomUUID(), record, true);
  assert.throws(() => saveRecord(state, "graduation", randomUUID(), { ...record, requirementKey: "Electives" }, true), /only count/);
  assert.throws(() => saveRecord(state, "graduation", randomUUID(), { ...record, requirementKey: "Invalid" }, true), /Unknown/);
});

test("custom graduation pathways validate writes against the same rules as reads", () => {
  const { state, courseId } = workspace();
  const id = randomUUID();
  const rule = { ...defaults[0], id: "custom-path", groups: [{ name: "Project", credits: 1 }], other: ["Interview"] };
  const record = { ruleId: rule.id, requirementKey: "Project", courseIds: [courseId], status: "In Progress" };
  const custom = (values: Record<string, unknown>) =>
    saveRecord(state, "graduation", randomUUID(), { ...record, ...values }, true, [rule]);
  assert.throws(() => saveRecord(state, "graduation", id, record, true), /Unknown graduation pathway/);
  assert.throws(() => custom({ requirementKey: "English" }), /Unknown graduation requirement/);
  assert.throws(() => custom({ courseIds: [courseId, courseId] }), /only count/);
  assert.throws(() => custom({ courseIds: [randomUUID()] }), /not found/);
  saveRecord(state, "graduation", id, record, true, [rule]);
  saveRecord(state, "graduation", id, { status: "Completed" }, false, [rule]);
  assert.equal(state.graduation[0].status, "Completed");
  assert.throws(() => custom({ requirementKey: "Electives" }), /only count/);
  assert.throws(() => custom({ requirementKey: "Interview" }), /Only credit/);
  custom({ requirementKey: "Interview", courseIds: [] });
  saveRecord(state, "graduation", randomUUID(), {
    ...record, ruleId: defaults[0].id, requirementKey: "Electives",
  }, true, [rule, defaults[0]]);
  assert.equal(state.graduation.length, 3);
});

test("private uploads check signatures and reject invalid text and active content extensions", () => {
  assert.equal(fileType("notes.TXT", Buffer.from("Chapter 1")), "text/plain");
  assert.throws(() => fileType("example.txt", Buffer.from([0, 1])));
  assert.throws(() => fileType("example.pdf", Buffer.from("notes")));
  assert.throws(() => fileType("example.svg", Buffer.from("<svg/>")));
  assert.throws(() => fileType("example.txt", Buffer.alloc(0)));
  assert.equal(validOrigin(new Request("https://hub.test/api/courses", {
    headers: { origin: "https://different.test", "sec-fetch-site": "cross-site" },
  })), false);
});

test("HTTPS proxies retain secure cookies and same-origin requests", () => {
  const request = new Request("http://127.0.0.1:3000/api/courses", {
    headers: { host: "hub.test", origin: "https://hub.test", "x-forwarded-proto": "https, http" },
  });
  assert.equal(secureCookies(request.headers), true);
  assert.equal(validOrigin(request), true);
  request.headers.set("origin", "https://different.test");
  assert.equal(validOrigin(request), false);
});

test("expired email callbacks return to the matching form without passing through URL parameters", async () => {
  const url = new URL("https://hub.test/api/auth/callback?error_code=otp_expired&next=https://other.test");
  assert.equal(await callback(url), "/login?expired=1");
  url.searchParams.set("reset", "1");
  assert.equal(await callback(url), "/login?forgot=1&expired=1");
});
