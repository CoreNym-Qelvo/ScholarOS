import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";

const url = URL.parse(process.env.DATABASE_URL || "");
const enabled = process.env.OSSD_LOCAL_POSTGRES === "1" && !!url &&
  ["postgres:", "postgresql:"].includes(url.protocol) && url.hostname === "127.0.0.1" &&
  url.pathname === "/ossd_hub_test" && !url.search && !url.hash && url.href === process.env.DATABASE_URL;

test("GradePilot PostgreSQL tables isolate users through RLS and clean up course-linked data", { skip: !enabled }, async () => {
  const {
    createLocalAccount, deleteLocalAccount,
  } = await import("../src/server/local-auth");
  const { pg, withOwner } = await import("../src/server/db");
  const { writeState, getState } = await import("../src/server/store");
  const { saveRecord, deleteRecord } = await import("../src/server/mutations");
  const store = await import("../src/server/gradepilot-store");
  const owner = { id: randomUUID(), email: `${randomUUID()}@example.test`, name: "GradePilot PG Owner", guest: false };
  const other = { id: randomUUID(), email: `${randomUUID()}@example.test`, name: "GradePilot PG Other", guest: false };
  const session = () => ({ hash: randomBytes(32).toString("hex"), expires: Date.now() + 600_000 });
  const math = randomUUID();
  const physics = randomUUID();

  try {
    await createLocalAccount(owner, randomUUID(), false, session());
    await createLocalAccount(other, randomUUID(), false, session());
    await writeState(owner, "gradepilot.pg.setup", state => {
      saveRecord(state, "courses", math, { code: "MHF4U", name: "Advanced Functions", targetGrade: 85, credits: 1 }, true);
      saveRecord(state, "courses", physics, { code: "SPH4U", name: "Physics", targetGrade: 80, credits: 1 }, true);
    });
    await writeState(other, "gradepilot.pg.other", state => {
      saveRecord(state, "courses", randomUUID(), { code: "ENG4U", name: "English", credits: 1 }, true);
    });

    const graded = await store.saveAssessment(owner, {
      courseId: math, name: "Midterm", type: "midterm", status: "graded", score: 80, maxScore: 100,
      weight: 60, assessmentDate: "2026-02-01", notes: "Functions",
    });
    const pending = await store.saveAssessment(owner, {
      courseId: math, name: "Final exam", type: "final", status: "pending", score: null, maxScore: 100,
      weight: 40, assessmentDate: "2026-04-01", notes: "",
    });
    await assert.rejects(store.saveAssessment(owner, {
      courseId: math, name: "Extra", type: "other", status: "graded", score: 1, maxScore: 1,
      weight: 1, assessmentDate: "", notes: "",
    }), /Total assessment weight would exceed 100%/);
    const goal = await store.saveGoal(owner, {
      universityName: "Example University", program: "Computer Science", targetAverage: 90,
      targetCourseIds: [math, physics], applicationYear: 2027, notes: "My own target",
    });

    const loaded = await store.loadGradePilot(owner);
    assert.equal(loaded.assessments.length, 2);
    assert.equal(loaded.goals[0].id, goal.id);
    assert.equal(loaded.history.length, 2);

    // All reads and writes through the app are filtered by the owner policy.
    await withOwner(other, async tx => {
      const rows = await tx.execute(sql`select id from grade_assessments where user_id = ${owner.id}`);
      assert.equal(rows.length, 0);
      const goals = await tx.execute(sql`select id from grade_targets where user_id = ${owner.id}`);
      assert.equal(goals.length, 0);
      const history = await tx.execute(sql`select id from grade_history where user_id = ${owner.id}`);
      assert.equal(history.length, 0);
    });
    const report = await store.createGradeAnalysisReport(owner, {
      title: "GradePilot test report", model: "test", locale: "en", promptVersion: "gradepilot-test",
      scopeCourseId: null, content: {} as never, snapshot: {} as never,
    });
    assert.equal((await store.getGradeAnalysisReport(owner, report.id)).id, report.id);
    await assert.rejects(store.getGradeAnalysisReport(other, report.id), /Record not found/);
    await withOwner(other, async tx => {
      const reports = await tx.execute(sql`select id from grade_analysis_reports where user_id = ${owner.id}`);
      assert.equal(reports.length, 0);
    });
    await withOwner(owner, async tx => {
      const reports = await tx.execute(sql`select id from grade_analysis_reports where user_id = ${owner.id}`);
      assert.equal(reports.length, 1);
    });
    assert.equal((await store.loadGradePilot(other)).assessments.length, 0);
    await assert.rejects(store.saveAssessment(other, {
      courseId: math, name: "Cross-user write", type: "quiz", status: "graded", score: 1, maxScore: 2,
      weight: 10, assessmentDate: "", notes: "",
    }), /Record not found/);
    await assert.rejects(store.deleteAssessment(other, graded.id), /Record not found/);
    await assert.rejects(withOwner(other, tx => tx.execute(sql`insert into grade_assessments
      (id, user_id, course_id, name, type, status, score, max_score, weight, source, created_at, updated_at)
      values (${randomUUID()}, ${owner.id}, ${math}, 'RLS check', 'quiz', 'graded', 1, 2, 1, 'manual', now(), now())`), true),
      (error: Error) => (error.cause as { code?: string })?.code === "42501");

    // The save update path and JSON date fields work through the Postgres mapping layer.
    const updated = await store.saveAssessment(owner, {
      id: graded.id, courseId: math, name: "Midterm", type: "midterm", status: "graded", score: 90,
      maxScore: 100, weight: 60, assessmentDate: "2026-02-01", notes: "Updated",
    });
    assert.equal(updated.score, 90);
    const during = await store.loadGradePilot(owner);
    assert.equal(during.assessments.find(item => item.id === graded.id)?.score, 90);
    assert.equal(during.assessments.find(item => item.id === pending.id)?.score, null);

    // Deleting a course cascades assessments/history and the trigger removes it
    // from student-entered target course lists while leaving the goal itself.
    await writeState(owner, "gradepilot.pg.course.delete", state => deleteRecord(state, "courses", math));
    await withOwner(owner, async tx => {
      const remaining = await tx.execute(sql`select id from grade_assessments where course_id = ${math}`);
      assert.equal(remaining.length, 0);
      const history = await tx.execute(sql`select id from grade_history where course_id = ${math}`);
      assert.equal(history.length, 0);
    });
    const afterDelete = await store.loadGradePilot(owner);
    assert.ok(afterDelete.assessments.length === 0);
    assert.deepEqual(afterDelete.goals.find(item => item.id === goal.id)?.targetCourseIds, [physics]);
    assert.equal((await getState(owner)).courses.some(course => course.id === physics), true);

    // Deleting the account removes all owner-scoped GradePilot rows via FK cascades.
    await deleteLocalAccount(owner.id);
    const remainingUsers = await pg().execute(sql`select id from auth.users where id = ${owner.id}`);
    assert.equal(remainingUsers.length, 0);
  } finally {
    try {
      await pg().execute(sql`delete from auth.users where id in (${owner.id}, ${other.id})`);
    } finally {
      await pg().$client.end();
    }
  }
});
