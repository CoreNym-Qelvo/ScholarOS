import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import test from "node:test";

test("GradePilot SQLite store keeps ownership, history, weights, goals, sync provenance and cleanup consistent", async t => {
  const root = path.resolve(".cache");
  mkdirSync(root, { recursive: true });
  const temp = mkdtempSync(path.join(root, "ossd-gradepilot-"));
  process.env.OSSD_DATA_DIR = temp;
  for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "DATABASE_URL", "OSSD_LOCAL_POSTGRES", "VERCEL"]) {
    delete process.env[key];
  }
  const { sqlite } = await import("../src/server/db");
  const { writeState, getState } = await import("../src/server/store");
  const { saveRecord, deleteRecord } = await import("../src/server/mutations");
  const store = await import("../src/server/gradepilot-store");
  const sync = await import("../src/server/gradepilot-sync");
  const core = await import("../src/server/assessment-core");
  const { calculateCourseGrade } = await import("../src/lib/gradepilot-engine");
  const { dayKey } = await import("../src/lib/dates");
  const db = sqlite();
  t.after(() => {
    db.close();
    if (path.dirname(temp) === root && path.basename(temp).startsWith("ossd-gradepilot-")) {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  const owner = { id: randomUUID(), email: "", name: "GradePilot Owner", guest: true };
  const other = { id: randomUUID(), email: "", name: "GradePilot Other", guest: true };
  for (const user of [owner, other]) {
    db.prepare("INSERT INTO accounts(id,name,created_at) VALUES(?,?,?)").run(user.id, user.name, Date.now());
  }
  const math = randomUUID();
  const physics = randomUUID();
  await writeState(owner, "setup", state => {
    saveRecord(state, "courses", math, {
      code: "MHF4U", name: "Advanced Functions", status: "In Progress", targetGrade: 85,
      gradingRules: "Tests 70%, final 30%", credits: 1,
    }, true);
    saveRecord(state, "courses", physics, {
      code: "SPH4U", name: "Physics", status: "Completed", targetGrade: 80, credits: 1,
    }, true);
  });

  const graded = await store.saveAssessment(owner, {
    courseId: math, name: "Midterm", type: "midterm", status: "graded", score: 80, maxScore: 100,
    weight: 60, assessmentDate: "2026-02-01", notes: "Covers functions",
  });
  assert.equal(graded.source, "manual");
  assert.equal(graded.sourceId, null);
  const pending = await store.saveAssessment(owner, {
    courseId: math, name: "Final exam", type: "final", status: "pending", score: null, maxScore: 100,
    weight: 40, assessmentDate: "2026-04-01", notes: "",
  });
  assert.equal(pending.score, null);
  await assert.rejects(store.saveAssessment(owner, {
    courseId: math, name: "Extra credit", type: "other", status: "graded", score: 10, maxScore: 10,
    weight: 1, assessmentDate: "", notes: "",
  }), /Total assessment weight would exceed 100%/);
  await assert.rejects(store.saveAssessment(owner, {
    id: randomUUID(), courseId: math, name: "Missing", type: "assignment", status: "graded",
    score: 1, maxScore: 10, weight: 1, assessmentDate: "", notes: "",
  }), /Record not found/);

  const zero = await store.saveAssessment(owner, {
    courseId: physics, name: "Zero-scored lab", type: "assignment", status: "graded", score: 0,
    maxScore: 100, weight: 100, assessmentDate: "2026-02-03", notes: "",
  });
  assert.equal(zero.score, 0);

  const loaded = await store.loadGradePilot(owner);
  assert.equal(loaded.assessments.length, 3);
  assert.equal(loaded.assessments.filter(item => item.courseId === math).length, 2);
  assert.equal(loaded.history.length, 3);
  assert.ok(loaded.history.some(event => event.event === "created" && event.assessmentId === graded.id));
  const mathSummary = calculateCourseGrade(loaded.assessments.filter(item => item.courseId === math), 85);
  assert.equal(mathSummary.currentGrade, 80);
  assert.equal(mathSummary.pendingCount, 1);
  assert.equal(mathSummary.projection?.expected, 80);
  const physicsSummary = calculateCourseGrade(loaded.assessments.filter(item => item.courseId === physics), 80);
  assert.equal(physicsSummary.currentGrade, 0);

  const edited = await store.saveAssessment(owner, {
    id: graded.id, courseId: math, name: "Midterm", type: "midterm", status: "graded", score: 90,
    maxScore: 100, weight: 60, assessmentDate: "2026-02-01", notes: "Covers functions",
  });
  assert.equal(edited.id, graded.id);
  assert.equal(edited.createdAt, graded.createdAt);
  const afterEdit = calculateCourseGrade((await store.loadGradePilot(owner)).assessments.filter(item => item.courseId === math), 85);
  assert.equal(afterEdit.currentGrade, 90);
  await store.deleteAssessment(owner, pending.id);
  const afterDelete = await store.loadGradePilot(owner);
  assert.equal(afterDelete.assessments.filter(item => item.courseId === math).length, 1);
  assert.ok(afterDelete.history.some(event => event.event === "deleted" && event.assessmentId === pending.id));
  assert.equal(calculateCourseGrade(afterDelete.assessments.filter(item => item.courseId === math), 85).gradedWeight, 60);

  const otherInitial = await store.loadGradePilot(other);
  assert.equal(otherInitial.assessments.length, 0);
  await assert.rejects(store.saveAssessment(other, {
    courseId: math, name: "Intrusion", type: "quiz", status: "graded", score: 1, maxScore: 10,
    weight: 1, assessmentDate: "", notes: "",
  }), /Record not found/);
  await assert.rejects(store.deleteAssessment(other, graded.id), /Record not found/);

  const goal = await store.saveGoal(owner, {
    universityName: "Example University", program: "Computer Science", targetAverage: 90,
    targetCourseIds: [math, physics], applicationYear: 2027, notes: "My own target",
  });
  assert.deepEqual(goal.targetCourseIds, [math, physics]);
  assert.equal(goal.applicationYear, 2027);
  await assert.rejects(store.saveGoal(other, {
    universityName: "Other University", program: "Engineering", targetAverage: 85,
    targetCourseIds: [math], applicationYear: 2028, notes: "",
  }), /target courses are not available/);
  await assert.rejects(store.saveGoal(other, {
    id: goal.id, universityName: "Other University", program: "Engineering", targetAverage: 85,
    targetCourseIds: [], applicationYear: 2028, notes: "",
  }), /Record not found/);
  await assert.rejects(store.deleteGoal(other, goal.id), /Record not found/);
  const otherLoad = await store.loadGradePilot(other);
  assert.equal(otherLoad.goals.length, 0);

  const updatedGoal = await store.saveGoal(owner, {
    id: goal.id, universityName: "Example University", program: "Computer Science", targetAverage: 92,
    targetCourseIds: [math, physics], applicationYear: 2027, notes: "Updated target",
  });
  assert.equal(updatedGoal.targetAverage, 92);
  assert.equal(updatedGoal.createdAt, goal.createdAt);
  const secondGoal = await store.saveGoal(owner, {
    universityName: "Second University", program: "Mechanical Engineering", targetAverage: 87,
    targetCourseIds: [physics], applicationYear: 2028, notes: "Second goal",
  });
  assert.equal((await store.loadGradePilot(owner)).goals.length, 2);
  assert.equal((await store.deleteGoal(owner, secondGoal.id)).ok, true);
  assert.equal((await store.loadGradePilot(owner)).goals.filter(item => item.id === secondGoal.id).length, 0);

  // Deleting a course cascades assessments/history and removes the course id
  // from student goals, while preserving the goal itself.
  await writeState(owner, "course.delete", state => deleteRecord(state, "courses", math));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM grade_assessments WHERE course_id = ?").get(math)?.n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM grade_history WHERE course_id = ?").get(math)?.n, 0);
  const afterCourseDelete = await store.loadGradePilot(owner);
  assert.deepEqual(afterCourseDelete.goals.find(item => item.id === goal.id)?.targetCourseIds, [physics]);
  assert.ok(afterCourseDelete.assessments.length === 1);
  assert.ok((await getState(owner)).courses.some(course => course.id === physics));

  // Sync candidates come from Assignments, Gradebook and Quiz Center. A manual
  // assessment with the same normalized name blocks sync instead of overwriting it.
  const syncUser = { id: randomUUID(), email: "", name: "Sync Student", guest: true };
  db.prepare("INSERT INTO accounts(id,name,created_at) VALUES(?,?,?)").run(syncUser.id, syncUser.name, Date.now());
  const syncCourse = randomUUID();
  const assignmentId = randomUUID();
  const gradeId = randomUUID();
  const duplicateAssignmentId = randomUUID();
  const attemptId = randomUUID();
  const mockAttemptId = randomUUID();
  await writeState(syncUser, "sync.setup", state => {
    saveRecord(state, "courses", syncCourse, { code: "ENG4U", name: "English", status: "In Progress", targetGrade: 80 }, true);
    saveRecord(state, "assignments", assignmentId, {
      courseId: syncCourse, title: "Quiz 1", type: "Quiz", status: "Graded", score: 8, maxScore: 10,
      weight: 10, dueDate: "2026-02-01T12:00:00.000Z", submittedAt: "2026-02-01T12:00:00.000Z",
    }, true);
    saveRecord(state, "grades", gradeId, {
      courseId: syncCourse, title: "Homework 1", category: "Homework", status: "Graded",
      score: 45, maxScore: 50, weight: 20, gradedAt: "2026-02-02T12:00:00.000Z",
    }, true);
  });
  const manual = await store.saveAssessment(syncUser, {
    courseId: syncCourse, name: "Quiz 1", type: "quiz", status: "graded", score: 9, maxScore: 10,
    weight: 5, assessmentDate: "2026-02-01", notes: "My manual record",
  });
  db.prepare("INSERT INTO learning_courses(user_id,course_id,revision,data) VALUES(?,?,?,?)").run(
    syncUser.id, syncCourse, randomUUID(), JSON.stringify({
      turns: [], marks: {}, practice: {
        active: null,
        history: [{
          id: attemptId, createdAt: "2026-02-03T12:00:00.000Z", mode: "quiz", difficulty: "medium",
          extension: false, submittedAt: "2026-02-03T12:00:00.000Z", score: 70, questions: [],
        }, {
          id: mockAttemptId, createdAt: "2026-02-04T12:00:00.000Z", mode: "quiz", difficulty: "medium",
          extension: false, submittedAt: "2026-02-04T12:00:00.000Z", score: 90, questions: [],
          exam: { minutes: 30, phase: "custom", level: "major", term: "final" },
        }],
        reviews: [],
      },
    }),
  );
  const preview = await sync.syncPreview(syncUser);
  assert.equal(preview.counts.manualMatches, 1);
  const assignmentCandidate = preview.candidates.find(item => item.source === "assignment" && item.sourceId === assignmentId)!;
  assert.equal(assignmentCandidate.manualMatchId, manual.id);
  assert.equal(assignmentCandidate.weight, 10);
  const gradeCandidate = preview.candidates.find(item => item.source === "grade" && item.sourceId === gradeId)!;
  assert.equal(gradeCandidate.manualMatchId, null);
  const storedGrade = (await getState(syncUser)).grades.find(item => item.id === gradeId)!;
  assert.equal(gradeCandidate.assessmentDate, dayKey(storedGrade.gradedAt || storedGrade.createdAt, "Asia/Shanghai"));
  const quizCandidate = preview.candidates.find(item => item.source === "quiz_center" && item.sourceId === attemptId)!;
  assert.equal(quizCandidate.type, "quiz");
  assert.equal(quizCandidate.weight, 0);
  assert.equal(quizCandidate.score, 70);
  const mockCandidate = preview.candidates.find(item => item.source === "mock_exam" && item.sourceId === mockAttemptId)!;
  assert.equal(mockCandidate.type, "final");
  assert.equal(mockCandidate.weight, 0);
  assert.equal(mockCandidate.score, 90);
  assert.match(mockCandidate.name, /^AI mock exam · Final exam · /);
  const assessmentCore = await core.loadAssessmentCore(syncUser);
  const coreCourse = assessmentCore.courses.find(course => course.course.id === syncCourse)!;
  assert.ok(coreCourse.records.some(record => record.source === "mock_exam" && record.type === "final" && !record.inGradePilot));
  assert.ok(coreCourse.excluded.some(record => record.reason === "manual_match"));
  assert.equal(assessmentCore.totals.mockExamRecords, 1);
  assert.ok(gradeCandidate.duplicateKeys.length === 0);

  await assert.rejects(sync.syncApply(syncUser, {
    createKeys: [assignmentCandidate.key], updateKeys: [],
  }), /no longer be created/);
  const created = await sync.syncApply(syncUser, {
    createKeys: [gradeCandidate.key, quizCandidate.key], updateKeys: [],
  });
  assert.deepEqual(created, { created: 2, updated: 0 });
  const synced = await store.loadGradePilot(syncUser);
  const syncedGrade = synced.assessments.find(item => item.source === "grade" && item.sourceId === gradeId)!;
  assert.equal(syncedGrade.source, "grade");
  assert.equal(syncedGrade.sourceId, gradeId);
  assert.equal(syncedGrade.score, 45);
  assert.equal(syncedGrade.weight, 20);
  assert.equal(synced.assessments.find(item => item.source === "quiz_center")!.weight, 0);
  const sourceManual = synced.assessments.find(item => item.id === manual.id)!;
  assert.equal(sourceManual.score, 9);
  assert.equal(sourceManual.weight, 5);
  assert.equal(sourceManual.notes, "My manual record");
  assert.equal(synced.assessments.length, 3);

  const repeatPreview = await sync.syncPreview(syncUser);
  assert.equal(repeatPreview.counts.alreadySynced, 2);
  await assert.rejects(sync.syncApply(syncUser, {
    createKeys: [gradeCandidate.key], updateKeys: [],
  }), /no longer be created/);
  await writeState(syncUser, "grade.update", state => {
    saveRecord(state, "grades", gradeId, { score: 48 }, false);
  });
  const outOfDate = await sync.syncPreview(syncUser);
  const changedCandidate = outOfDate.candidates.find(item => item.source === "grade" && item.sourceId === gradeId)!;
  assert.equal(changedCandidate.differsFromSynced, true);
  assert.equal(outOfDate.counts.outOfDate, 1);
  const updated = await sync.syncApply(syncUser, { createKeys: [], updateKeys: [changedCandidate.key] });
  assert.deepEqual(updated, { created: 0, updated: 1 });
  const afterSyncUpdate = await store.loadGradePilot(syncUser);
  assert.equal(afterSyncUpdate.assessments.filter(item => item.source === "grade").length, 1);
  const updatedGrade = afterSyncUpdate.assessments.find(item => item.source === "grade")!;
  assert.equal(updatedGrade.id, syncedGrade.id);
  assert.equal(updatedGrade.score, 48);
  assert.equal(updatedGrade.sourceId, gradeId);
  assert.equal(afterSyncUpdate.assessments.find(item => item.id === manual.id)!.score, 9);
  assert.ok(afterSyncUpdate.history.some(event => event.event === "sync_updated" && event.assessmentId === syncedGrade.id));
  await assert.rejects(sync.syncApply(syncUser, { createKeys: [], updateKeys: [assignmentCandidate.key] }), /no longer be updated|Record not found|no longer available/);

  // The same visible name from another source is flagged even when the source
  // dates differ, so syncing it cannot create a second copy of one grade.
  await writeState(syncUser, "sync.duplicate.setup", state => {
    saveRecord(state, "assignments", duplicateAssignmentId, {
      courseId: syncCourse, title: "Homework 1", type: "Assignment", status: "Graded", score: 20, maxScore: 25,
      weight: 5, dueDate: "2026-02-10T12:00:00.000Z", submittedAt: "2026-02-10T12:00:00.000Z",
    }, true);
  });
  const duplicatePreview = await sync.syncPreview(syncUser);
  const duplicateCandidate = duplicatePreview.candidates.find(item => item.source === "assignment" && item.sourceId === duplicateAssignmentId)!;
  assert.ok(duplicateCandidate.duplicateAssessmentIds.includes(syncedGrade.id));
  await assert.rejects(sync.syncApply(syncUser, { createKeys: [duplicateCandidate.key], updateKeys: [] }), /no longer be created/);

  // Account deletion cascades the owner-scoped GradePilot tables.
  db.prepare("DELETE FROM accounts WHERE id = ?").run(syncUser.id);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM grade_assessments WHERE user_id = ?").get(syncUser.id)?.n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM grade_history WHERE user_id = ?").get(syncUser.id)?.n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM learning_courses WHERE user_id = ?").get(syncUser.id)?.n, 0);
});
