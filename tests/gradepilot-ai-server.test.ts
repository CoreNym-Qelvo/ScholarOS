import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import test from "node:test";

function providerAnswer(snapshot: any, mode: string): any {
  if (mode === "invalid") {
    const result = providerAnswer(snapshot, "valid");
    if (result.recommendations[0]) {
      result.recommendations[0].assessmentIds = [randomUUID()];
    }
    return result;
  }
  const courses = Array.isArray(snapshot.courses) ? snapshot.courses : [];
  const gradedCourses = courses.filter((course: any) => Array.isArray(course.assessments) &&
    course.assessments.some((assessment: any) => assessment.status === "graded" && assessment.score !== null));
  const concepts = Array.isArray(snapshot.learning?.quizConcepts) ? snapshot.learning.quizConcepts : [];
  const weakest = [...concepts].sort((left: any, right: any) =>
    (left.averagePoints ?? 100) - (right.averagePoints ?? 100))[0];
  const firstCourse = gradedCourses[0] ?? courses.find((course: any) => course.assessments?.length > 0);
  const firstAssessment = firstCourse?.assessments?.find((assessment: any) => assessment.status === "graded") ??
    firstCourse?.assessments?.[0];
  const courseAnalyses = gradedCourses.map((course: any) => ({
    courseId: course.id,
    trend: course.summary?.trend?.direction === "down" ? "declining"
      : course.summary?.trend?.direction === "up" ? "improving"
        : course.summary?.trend?.direction === "insufficient" ? "insufficient" : "stable",
    analysis: `${course.name} currently has ${course.assessments.filter((assessment: any) => assessment.status === "graded").length} graded assessments, with pending or unassigned weight still to come.`,
    assessmentIds: course.assessments
      .filter((assessment: any) => assessment.status === "graded" && assessment.score !== null)
      .slice(0, 2).map((assessment: any) => assessment.id),
  }));
  const citation = firstAssessment ? [firstAssessment.id] : [];
  const recommendationCitations = citation;
  const output: any = {
    overallPerformance: `The current GradePilot average is ${snapshot.overall?.overallAverage ?? "not yet available"}. This is a conditional review based only on the supplied snapshot.`,
    courseAnalyses,
    strengths: firstAssessment ? [{
      title: "Recorded work provides a baseline", evidence: "The snapshot contains graded assessment records.",
      courseId: firstCourse.id, assessmentIds: citation, conceptIds: [],
    }] : [],
    weaknesses: weakest ? [{
      title: `Weak concept: ${weakest.conceptTitle}`,
      evidence: `Quiz Center concept accuracy is ${weakest.averagePoints}% across ${weakest.questions} question(s).`,
      courseId: weakest.courseId, assessmentIds: firstAssessment?.courseId === weakest.courseId ? citation : [],
      conceptIds: [weakest.conceptId],
    }] : [],
    gradeTrends: firstAssessment ? [{
      description: `The supplied trend for ${firstCourse.name} should be reviewed alongside pending weight.`,
      courseId: firstCourse.id, assessmentIds: citation,
    }] : [],
    universityGoalGap: (snapshot.goals ?? []).map((item: any) => ({
      goalId: item.goal.id,
      description: `The student's own target is ${item.goal.targetAverage}%; the program-computed current average is ${item.gap.currentAverage ?? "not yet available"}.`,
      assessmentIds: citation,
    })),
    recommendations: [{
      title: "Review weak concepts and pending weight",
      problem: "Some evidence still needs attention before the remaining weighted work is completed.",
      evidence: weakest
        ? `Quiz Center concept accuracy on ${weakest.conceptTitle} is ${weakest.averagePoints}%, and the course still has pending or unassigned weight.`
        : "The course still has pending or unassigned weight and recorded grades are below the student's own target.",
      action: "Use the weak concept review and complete a short practice set, then revisit the target calculator before the next assessment.",
      priority: "high", dueInDays: 7, courseId: firstCourse?.id ?? null,
      assessmentIds: recommendationCitations,
      conceptIds: snapshot.learning?.included && weakest ? [weakest.conceptId] : [],
    }],
    dataGaps: [],
    nextReviewInDays: 14,
  };
  if (mode === "invalid") output.recommendations[0].assessmentIds = [randomUUID()];
  return output;
}

test("AI grade analysis uses real grades and Quiz Center concepts, validates citations, respects consent and never blocks calculations", async t => {
  const received: string[] = [];
  let mode = "valid";
  const provider = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    received.push(body);
    if (mode === "fail") {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "provider unavailable" }));
      return;
    }
    let answer: unknown = {};
    try {
      const parsed = JSON.parse(body);
      const user = parsed.messages?.find((message: { role: string }) => message.role === "user");
      const content = typeof user?.content === "string"
        ? user.content
        : (Array.isArray(user?.content) ? user.content.map((part: { text?: string }) => part.text ?? "").join("") : "{}");
      answer = providerAnswer(JSON.parse(content), mode);
    } catch {
      answer = {};
    }
    const content = JSON.stringify(answer);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`);
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const address = provider.address();
  const port = typeof address === "object" && address ? address.port : 0;
  assert.ok(port > 0);

  const root = path.resolve(".cache");
  mkdirSync(root, { recursive: true });
  const temp = mkdtempSync(path.join(root, "ossd-gp-ai-"));
  process.env.OSSD_DATA_DIR = temp;
  for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "DATABASE_URL", "OSSD_LOCAL_POSTGRES", "VERCEL"]) {
    delete process.env[key];
  }
  process.env.AI_BASE_URL = `http://127.0.0.1:${port}/v1`;
  process.env.AI_MODEL = "test-gradepilot";
  process.env.AI_API_KEY = "test-only";
  process.env.AI_EMBEDDING_MODEL = "";
  const { sqlite } = await import("../src/server/db");
  const { writeState, getState } = await import("../src/server/store");
  const { saveRecord, updateProfile } = await import("../src/server/mutations");
  const store = await import("../src/server/gradepilot-store");
  const ai = await import("../src/server/gradepilot-ai");
  const { calculateCourseGrade } = await import("../src/lib/gradepilot-engine");
  const db = sqlite();
  t.after(async () => {
    provider.closeAllConnections?.();
    await new Promise<void>(resolve => provider.close(() => resolve()));
    db.close();
    if (path.dirname(temp) === root && path.basename(temp).startsWith("ossd-gp-ai-")) {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  const owner = { id: randomUUID(), email: "", name: "AI Owner", guest: true };
  const other = { id: randomUUID(), email: "", name: "AI Other", guest: true };
  for (const user of [owner, other]) {
    db.prepare("INSERT INTO accounts(id,name,created_at) VALUES(?,?,?)").run(user.id, user.name, Date.now());
  }
  const courseId = randomUUID();
  await writeState(owner, "ai.setup", state => {
    saveRecord(state, "courses", courseId, {
      code: "SPH4U", name: "Physics", status: "In Progress", targetGrade: 85, credits: 1,
    }, true);
    updateProfile(state, { aiEnabled: true, aiDocuments: true, aiGrades: true });
  });
  const goal = await store.saveGoal(owner, {
    universityName: "Example University", program: "Engineering", targetAverage: 90,
    targetCourseIds: [courseId], applicationYear: 2027, notes: "Student-entered target",
  });
  const quiz = await store.saveAssessment(owner, {
    courseId, name: "Quiz 1", type: "quiz", status: "graded", score: 60, maxScore: 100,
    weight: 20, assessmentDate: "2026-02-01", notes: "",
  });
  const midterm = await store.saveAssessment(owner, {
    courseId, name: "Midterm", type: "midterm", status: "graded", score: 70, maxScore: 100,
    weight: 40, assessmentDate: "2026-03-01", notes: "",
  });
  const final = await store.saveAssessment(owner, {
    courseId, name: "Final exam", type: "final", status: "pending", score: null, maxScore: 100,
    weight: 30, assessmentDate: "2026-05-01", notes: "",
  });

  const resourceId = randomUUID();
  const conceptId = randomUUID().replaceAll("-", "");
  const source = {
    resourceId, index: 0, title: "Physics notes", location: "Page 1", chapter: "Forces",
    quote: "Newton's second law relates force, mass and acceleration.",
  };
  const concept = {
    id: conceptId, title: "Newton's second law", chapter: "Forces", section: "2.1", kind: "definition",
    detail: "F = ma", source, related: [], status: "Learning", updatedAt: "2026-02-20T00:00:00.000Z",
  };
  db.prepare("INSERT INTO learning_materials(user_id,course_id,resource_id,job_id,info,passages,concepts) VALUES(?,?,?,?,?,?,?)")
    .run(owner.id, courseId, resourceId, randomUUID(), JSON.stringify({
      resourceId, status: "ready", progress: 100, count: 1, warnings: [], error: "",
      updatedAt: "2026-02-20T00:00:00.000Z", embedded: false,
    }), "[]", JSON.stringify([concept]));
  db.prepare("INSERT INTO learning_courses(user_id,course_id,revision,data) VALUES(?,?,?,?)").run(
    owner.id, courseId, randomUUID(), JSON.stringify({
      turns: [],
      marks: { [conceptId]: { status: "Learning", updatedAt: "2026-02-20T00:00:00.000Z" } },
      practice: {
        active: null,
        history: [{
          id: randomUUID(), createdAt: "2026-02-20T00:00:00.000Z", mode: "quiz", difficulty: "medium",
          extension: false, submittedAt: "2026-02-20T00:00:00.000Z", score: 0,
          questions: [{
            id: randomUUID(), kind: "choice", prompt: "Which law is F = ma?", options: ["Newton's second law", "Ohm's law"],
            conceptId, conceptTitle: "Newton's second law", source, evidence: source.quote,
            answer: "Newton's second law", explanation: "F = ma is Newton's second law.",
            response: "Ohm's law", points: 0, feedback: "Review Newton's second law.",
          }],
        }],
        reviews: [],
      },
    }),
  );
  const before = await store.loadGradePilot(owner);
  assert.equal(before.assessments.length, 3);

  const report = await ai.generateGradeAnalysis(owner, new AbortController().signal);
  assert.equal(received.length, 1);
  assert.match(received[0], /TASK: gradepilot-grade-analysis/);
  assert.match(received[0], /Quiz 1/);
  assert.match(received[0], /Newton's second law/);
  assert.match(received[0], new RegExp(quiz.id));
  assert.match(received[0], new RegExp(goal.id));
  assert.match(received[0], /pending/i);
  assert.equal(report.snapshot.learning.included, true);
  assert.equal(report.snapshot.courses[0].assessments.length, 3);
  assert.ok(report.snapshot.learning.quizConcepts.some(item => item.conceptId === conceptId && item.averagePoints === 0));
  assert.ok(report.content.recommendations[0].assessmentIds.includes(quiz.id));
  assert.equal(report.content.universityGoalGap[0].goalId, goal.id);
  assert.ok(report.snapshot.goals[0].gap.status === "unreachable");
  assert.equal(report.content.recommendations[0].conceptIds[0], conceptId);
  const after = await store.loadGradePilot(owner);
  assert.equal(after.assessments.length, before.assessments.length);
  assert.equal(after.assessments.find(item => item.id === midterm.id)!.score, 70);
  assert.equal(after.assessments.find(item => item.id === final.id)!.score, null);
  assert.equal(after.reports.length, 1);
  assert.equal(after.reports[0].id, report.id);
  assert.equal((await store.getGradeAnalysisReport(owner, report.id)).content.overallPerformance, report.content.overallPerformance);
  await assert.rejects(store.getGradeAnalysisReport(other, report.id), /Record not found/);
  assert.equal((await store.loadGradePilot(other)).reports.length, 0);

  mode = "invalid";
  const callsBeforeInvalid = received.length;
  await assert.rejects(ai.generateGradeAnalysis(owner, new AbortController().signal), /incomplete or invalid/);
  assert.equal(received.length, callsBeforeInvalid + 1);
  assert.equal((await store.loadGradePilot(owner)).reports.length, 1);

  await writeState(owner, "ai.grades.off", state => updateProfile(state, { aiGrades: false }));
  const callsBeforeConsent = received.length;
  await assert.rejects(ai.generateGradeAnalysis(owner, new AbortController().signal), /GradePilot AI grade analysis/);
  assert.equal(received.length, callsBeforeConsent);
  await writeState(owner, "ai.grades.on", state => updateProfile(state, { aiGrades: true }));

  mode = "valid";
  await writeState(owner, "ai.documents.off", state => updateProfile(state, { aiDocuments: false }));
  const callsBeforeNoDocuments = received.length;
  const noDocuments = await ai.generateGradeAnalysis(owner, new AbortController().signal);
  assert.equal(received.length, callsBeforeNoDocuments + 1);
  assert.equal(noDocuments.snapshot.learning.included, false);
  assert.equal(noDocuments.snapshot.learning.quizConcepts.length, 0);
  assert.doesNotMatch(received.at(-1) ?? "", /Newton's second law/);
  assert.match(received.at(-1) ?? "", /Quiz Center and AI Learning data were not included/);
  assert.equal((await store.loadGradePilot(owner)).reports.length, 2);
  await writeState(owner, "ai.documents.on", state => updateProfile(state, { aiDocuments: true }));

  mode = "fail";
  const callsBeforeFailure = received.length;
  await assert.rejects(ai.generateGradeAnalysis(owner, new AbortController().signal));
  assert.equal(received.length, callsBeforeFailure + 1);
  const stillAvailable = await store.loadGradePilot(owner);
  const summary = calculateCourseGrade(stillAvailable.assessments.filter(item => item.courseId === courseId), 85);
  assert.ok(summary.currentGrade !== null);
  assert.equal(summary.currentGrade, 66.66666666666667);
  assert.equal(stillAvailable.reports.length, 2);

  const empty = { id: randomUUID(), email: "", name: "No Grades", guest: true };
  db.prepare("INSERT INTO accounts(id,name,created_at) VALUES(?,?,?)").run(empty.id, empty.name, Date.now());
  const emptyCourse = randomUUID();
  await writeState(empty, "empty.setup", state => {
    saveRecord(state, "courses", emptyCourse, { code: "ENG4U", name: "English" }, true);
    updateProfile(state, { aiEnabled: true, aiGrades: true, aiDocuments: true });
  });
  mode = "valid";
  const callsBeforeEmpty = received.length;
  await assert.rejects(ai.generateGradeAnalysis(empty, new AbortController().signal), /at least one graded assessment/);
  assert.equal(received.length, callsBeforeEmpty);
  assert.equal((await store.loadGradePilot(empty)).reports.length, 0);
  assert.equal((await getState(empty)).courses[0].id, emptyCourse);
});
