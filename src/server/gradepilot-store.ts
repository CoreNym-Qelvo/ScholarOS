import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  assessmentStatuses,
  assessmentTypes,
  type AssessmentSnapshot,
  type AssessmentSource,
  type GradeAnalysisReport,
  type GradeAnalysisReportSummary,
  type GradeAssessment,
  type GradeAIAnalysis,
  type GradeAnalysisSnapshot,
  type GradeHistoryEvent,
  type GradeHistoryPayload,
  type GradePilotBootstrap,
  type UniversityGoal,
} from "@/lib/gradepilot";
import { calculateCourseGrade } from "@/lib/gradepilot-engine";
import { sqliteMode, type User } from "./config";
import { atomic, sqlite, withOwner, type Transaction } from "./db";
import { HttpError } from "./http";
import { sql } from "drizzle-orm";

const EPSILON = 1e-9;
const missing = () => new HttpError(404, "Record not found.");

export const assessmentInputSchema = z.object({
  id: z.uuid().optional(),
  courseId: z.uuid(),
  name: z.string().trim().min(1).max(180),
  type: z.enum(assessmentTypes),
  status: z.enum(assessmentStatuses),
  score: z.number().finite().min(0).nullable().optional(),
  maxScore: z.number().finite().positive().max(10_000_000),
  weight: z.number().finite().min(0).max(100),
  assessmentDate: z.union([z.iso.date(), z.literal("")]).default(""),
  notes: z.string().max(4000).default(""),
}).superRefine((value, ctx) => {
  if (value.status === "graded") {
    if (value.score === null || value.score === undefined) {
      ctx.addIssue({ code: "custom", path: ["score"], message: "A graded assessment needs a score." });
    } else if (value.score > value.maxScore + EPSILON) {
      ctx.addIssue({ code: "custom", path: ["score"], message: "Score cannot exceed the maximum score." });
    }
  } else if (value.score !== null && value.score !== undefined) {
    ctx.addIssue({ code: "custom", path: ["score"], message: "Only graded assessments can have a score." });
  }
});
export type AssessmentInput = z.infer<typeof assessmentInputSchema>;

export const goalInputSchema = z.object({
  id: z.uuid().optional(),
  universityName: z.string().trim().min(1).max(160),
  program: z.string().trim().min(1).max(160),
  targetAverage: z.number().finite().min(0).max(100),
  targetCourseIds: z.array(z.uuid()).max(60).default([]),
  applicationYear: z.number().int().min(2000).max(2100).nullable().optional(),
  notes: z.string().max(4000).default(""),
});
export type GoalInput = z.infer<typeof goalInputSchema>;

export const deleteInputSchema = z.object({ id: z.uuid() });

export type ReportInput = {
  title: string;
  model: string;
  locale: "en" | "zh";
  promptVersion: string;
  scopeCourseId?: string | null;
  content: GradeAIAnalysis;
  snapshot: GradeAnalysisSnapshot;
};

const ASSESSMENT_COLUMNS = "id, course_id, name, type, status, score, max_score, weight, assessment_date, notes, source, source_id, created_at, updated_at";
const GOAL_COLUMNS = "id, university_name, program, target_average, target_course_ids, application_year, notes, created_at, updated_at";
const HISTORY_COLUMNS = "id, course_id, assessment_id, event, payload, created_at";
const REPORT_SUMMARY_COLUMNS = "id, scope_course_id, title, model, locale, prompt_version, created_at, content";
const REPORT_COLUMNS = "id, scope_course_id, title, model, locale, prompt_version, created_at, content, snapshot";

function timestamp(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toISOString();
  }
  return "";
}

function numberOrNull(value: unknown) {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function jsonValue<T>(value: unknown, fallback: T): T {
  if (typeof value === "string") {
    try { return JSON.parse(value) as T; } catch { return fallback; }
  }
  return (value ?? fallback) as T;
}

function rowToAssessment(row: Record<string, unknown>): GradeAssessment {
  return {
    id: String(row.id),
    courseId: String(row.course_id),
    name: String(row.name ?? ""),
    type: row.type as GradeAssessment["type"],
    status: row.status as GradeAssessment["status"],
    score: numberOrNull(row.score),
    maxScore: Number(row.max_score),
    weight: Number(row.weight),
    assessmentDate: row.assessment_date ? String(row.assessment_date) : "",
    notes: String(row.notes ?? ""),
    source: row.source as AssessmentSource,
    sourceId: row.source_id ? String(row.source_id) : null,
    createdAt: timestamp(row.created_at),
    updatedAt: timestamp(row.updated_at),
  };
}

function rowToGoal(row: Record<string, unknown>): UniversityGoal {
  const ids = jsonValue<unknown>(row.target_course_ids, []);
  return {
    id: String(row.id),
    universityName: String(row.university_name ?? ""),
    program: String(row.program ?? ""),
    targetAverage: Number(row.target_average),
    targetCourseIds: Array.isArray(ids) ? ids.map(String) : [],
    applicationYear: numberOrNull(row.application_year),
    notes: String(row.notes ?? ""),
    createdAt: timestamp(row.created_at),
    updatedAt: timestamp(row.updated_at),
  };
}

function rowToHistory(row: Record<string, unknown>): GradeHistoryEvent {
  const payload = jsonValue<GradeHistoryPayload>(row.payload, { assessment: null, previous: null, summary: null });
  return {
    id: String(row.id),
    courseId: String(row.course_id),
    assessmentId: String(row.assessment_id),
    event: row.event as GradeHistoryEvent["event"],
    payload,
    createdAt: timestamp(row.created_at),
  };
}

function previewOf(content: GradeAIAnalysis) {
  const text = (content?.overallPerformance ?? "").replace(/\s+/g, " ").trim();
  return text.length > 180 ? `${text.slice(0, 177)}...` : text;
}

function rowToReportSummary(row: Record<string, unknown>): GradeAnalysisReportSummary {
  const content = jsonValue<GradeAIAnalysis>(row.content, {} as GradeAIAnalysis);
  return {
    id: String(row.id),
    title: String(row.title ?? ""),
    model: String(row.model ?? ""),
    locale: row.locale === "zh" ? "zh" : "en",
    scopeCourseId: row.scope_course_id ? String(row.scope_course_id) : null,
    promptVersion: String(row.prompt_version ?? "gradepilot-v1"),
    createdAt: timestamp(row.created_at),
    preview: previewOf(content),
    nextReviewDate: content.nextReviewDate ?? null,
    recommendationCount: Array.isArray(content.recommendations) ? content.recommendations.length : 0,
  };
}

function rowToReport(row: Record<string, unknown>): GradeAnalysisReport {
  const summary = rowToReportSummary(row);
  return {
    ...summary,
    content: jsonValue<GradeAIAnalysis>(row.content, {} as GradeAIAnalysis),
    snapshot: jsonValue<GradeAnalysisSnapshot>(row.snapshot, {} as GradeAnalysisSnapshot),
  };
}

function assessmentSnapshot(assessment: GradeAssessment): AssessmentSnapshot {
  return {
    id: assessment.id,
    name: assessment.name,
    type: assessment.type,
    status: assessment.status,
    score: assessment.score,
    maxScore: assessment.maxScore,
    weight: assessment.weight,
    assessmentDate: assessment.assessmentDate,
  };
}

function historySummary(assessments: GradeAssessment[], targetGrade: number | null): NonNullable<GradeHistoryPayload["summary"]> {
  const summary = calculateCourseGrade(assessments, targetGrade);
  return {
    currentGrade: summary.currentGrade,
    gradedWeight: summary.gradedWeight,
    assignedWeight: summary.assignedWeight,
    unassignedWeight: summary.unassignedWeight,
    expectedFinal: summary.projection?.expected ?? null,
  };
}

function weightTotal(assessments: Pick<GradeAssessment, "weight">[]) {
  return assessments.reduce((sum, assessment) => sum + assessment.weight, 0);
}

function assertWeightFits(assessments: Pick<GradeAssessment, "weight">[]) {
  if (weightTotal(assessments) > 100 + EPSILON) {
    throw new HttpError(422, "Total assessment weight would exceed 100%.");
  }
}

function normalizeInput(input: AssessmentInput) {
  return {
    ...input,
    name: input.name.trim(),
    notes: input.notes ?? "",
    assessmentDate: input.assessmentDate ?? "",
    score: input.status === "graded" ? input.score as number : null,
  };
}

function checkExistingPlacement(existing: GradeAssessment, input: AssessmentInput) {
  if (input.id && existing.courseId !== input.courseId) {
    throw new HttpError(422, "An assessment cannot be moved to another course.");
  }
}

function newHistory(
  event: GradeHistoryEvent["event"],
  assessment: GradeAssessment,
  previous: GradeAssessment | null,
  summary: NonNullable<GradeHistoryPayload["summary"]>,
  now: string,
): GradeHistoryEvent {
  return {
    id: randomUUID(),
    courseId: assessment.courseId,
    assessmentId: assessment.id,
    event,
    payload: {
      assessment: assessmentSnapshot(assessment),
      previous: previous ? assessmentSnapshot(previous) : null,
      summary,
    },
    createdAt: now,
  };
}

function courseExistsMessage() {
  return new HttpError(404, "Record not found.");
}

async function postgresCourse(tx: Transaction, user: User, courseId: string) {
  const [row] = await tx.execute(sql`select data from courses where user_id = ${user.id} and id = ${courseId}`);
  if (!row) throw courseExistsMessage();
  const data = jsonValue<{ targetGrade?: number | null }>(row.data, {});
  return { id: courseId, targetGrade: typeof data.targetGrade === "number" ? data.targetGrade : null };
}

function sqliteCourse(db: ReturnType<typeof sqlite>, user: User, courseId: string) {
  const row = db.prepare("SELECT data FROM workspaces WHERE user_id = ?").get(user.id);
  if (!row) throw courseExistsMessage();
  const data = jsonValue<{ courses?: Array<{ id: string; targetGrade?: number | null }> }>(row.data, {});
  const course = data.courses?.find(item => item.id === courseId);
  if (!course) throw courseExistsMessage();
  return { id: courseId, targetGrade: typeof course.targetGrade === "number" ? course.targetGrade : null };
}

function sqliteActiveCourseIds(db: ReturnType<typeof sqlite>, user: User) {
  const row = db.prepare("SELECT data FROM workspaces WHERE user_id = ?").get(user.id);
  if (!row) return new Set<string>();
  const data = jsonValue<{ courses?: Array<{ id: string; status?: string }> }>(row.data, {});
  return new Set((data.courses ?? []).filter(course => course.status !== "Dropped").map(course => course.id));
}

async function postgresActiveCourseIds(tx: Transaction, user: User) {
  const rows = await tx.execute(sql`select id from courses where user_id = ${user.id} and coalesce(data->>'status', 'In Progress') <> 'Dropped'`);
  return new Set(rows.map(row => String(row.id)));
}

async function postgresAssessments(tx: Transaction, user: User, courseId?: string): Promise<GradeAssessment[]> {
  const rows = courseId
    ? await tx.execute(sql`select ${sql.raw(ASSESSMENT_COLUMNS)} from grade_assessments
        where user_id = ${user.id} and course_id = ${courseId} order by created_at asc`)
    : await tx.execute(sql`select ${sql.raw(ASSESSMENT_COLUMNS)} from grade_assessments
        where user_id = ${user.id} order by created_at asc`);
  return rows.map(row => rowToAssessment(row as Record<string, unknown>));
}

async function postgresGoalRows(tx: Transaction, user: User) {
  return (await tx.execute(sql`select ${sql.raw(GOAL_COLUMNS)} from grade_targets where user_id = ${user.id} order by created_at desc`))
    .map(row => rowToGoal(row as Record<string, unknown>));
}

async function postgresHistoryRows(tx: Transaction, user: User) {
  return (await tx.execute(sql`select ${sql.raw(HISTORY_COLUMNS)} from grade_history where user_id = ${user.id} order by created_at desc limit 500`))
    .map(row => rowToHistory(row as Record<string, unknown>));
}

async function postgresReportSummaryRows(tx: Transaction, user: User) {
  return (await tx.execute(sql`select ${sql.raw(REPORT_SUMMARY_COLUMNS)} from grade_analysis_reports where user_id = ${user.id} order by created_at desc limit 100`))
    .map(row => rowToReportSummary(row as Record<string, unknown>));
}

function sqliteAssessments(db: ReturnType<typeof sqlite>, user: User, courseId?: string): GradeAssessment[] {
  const rows = courseId
    ? db.prepare(`SELECT ${ASSESSMENT_COLUMNS} FROM grade_assessments WHERE user_id = ? AND course_id = ? ORDER BY created_at ASC`).all(user.id, courseId)
    : db.prepare(`SELECT ${ASSESSMENT_COLUMNS} FROM grade_assessments WHERE user_id = ? ORDER BY created_at ASC`).all(user.id);
  return rows.map(row => rowToAssessment(row as Record<string, unknown>));
}

function sqliteGoalRows(db: ReturnType<typeof sqlite>, user: User) {
  return db.prepare(`SELECT ${GOAL_COLUMNS} FROM grade_targets WHERE user_id = ? ORDER BY created_at DESC`).all(user.id)
    .map(row => rowToGoal(row as Record<string, unknown>));
}

function sqliteHistoryRows(db: ReturnType<typeof sqlite>, user: User) {
  return db.prepare(`SELECT ${HISTORY_COLUMNS} FROM grade_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 500`).all(user.id)
    .map(row => rowToHistory(row as Record<string, unknown>));
}

function sqliteReportSummaryRows(db: ReturnType<typeof sqlite>, user: User) {
  return db.prepare(`SELECT ${REPORT_SUMMARY_COLUMNS} FROM grade_analysis_reports WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`).all(user.id)
    .map(row => rowToReportSummary(row as Record<string, unknown>));
}

export async function loadGradePilot(user: User): Promise<GradePilotBootstrap> {
  if (sqliteMode) {
    const db = sqlite();
    return {
      assessments: sqliteAssessments(db, user),
      goals: sqliteGoalRows(db, user),
      history: sqliteHistoryRows(db, user),
      reports: sqliteReportSummaryRows(db, user),
    };
  }
  return withOwner(user, async tx => ({
    assessments: await postgresAssessments(tx, user),
    goals: await postgresGoalRows(tx, user),
    history: await postgresHistoryRows(tx, user),
    reports: await postgresReportSummaryRows(tx, user),
  }));
}

/** Lighter read for sync/AI, still scoped by the same owner policies. */
export async function readGradePilotRecords(user: User) {
  if (sqliteMode) {
    const db = sqlite();
    return { assessments: sqliteAssessments(db, user), goals: sqliteGoalRows(db, user) };
  }
  return withOwner(user, async tx => ({
    assessments: await postgresAssessments(tx, user),
    goals: await postgresGoalRows(tx, user),
  }));
}

export async function saveAssessment(user: User, rawInput: AssessmentInput): Promise<GradeAssessment> {
  const input = normalizeInput(rawInput);
  const now = new Date().toISOString();
  if (sqliteMode) {
    return atomic(db => {
      const course = sqliteCourse(db, user, input.courseId);
      const current = sqliteAssessments(db, user, input.courseId);
      const existing = input.id ? current.find(item => item.id === input.id) : undefined;
      if (input.id && !existing) throw missing();
      if (existing) checkExistingPlacement(existing, input);
      const assessment: GradeAssessment = {
        id: input.id ?? randomUUID(),
        courseId: input.courseId,
        name: input.name,
        type: input.type,
        status: input.status,
        score: input.score,
        maxScore: input.maxScore,
        weight: input.weight,
        assessmentDate: input.assessmentDate,
        notes: input.notes,
        source: existing?.source ?? "manual",
        sourceId: existing?.sourceId ?? null,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      const planned = existing ? current.map(item => item.id === assessment.id ? assessment : item) : [...current, assessment];
      assertWeightFits(planned);
      if (existing) {
        db.prepare(`UPDATE grade_assessments SET name = ?, type = ?, status = ?, score = ?, max_score = ?, weight = ?,
          assessment_date = ?, notes = ?, updated_at = ? WHERE user_id = ? AND id = ?`).run(
          assessment.name, assessment.type, assessment.status, assessment.score, assessment.maxScore, assessment.weight,
          assessment.assessmentDate || null, assessment.notes, assessment.updatedAt, user.id, assessment.id);
      } else {
        db.prepare(`INSERT INTO grade_assessments(id,user_id,course_id,name,type,status,score,max_score,weight,
          assessment_date,notes,source,source_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
          assessment.id, user.id, assessment.courseId, assessment.name, assessment.type, assessment.status, assessment.score,
          assessment.maxScore, assessment.weight, assessment.assessmentDate || null, assessment.notes, assessment.source,
          assessment.sourceId, assessment.createdAt, assessment.updatedAt);
      }
      const history = newHistory(existing ? "updated" : "created", assessment, existing ?? null,
        historySummary(planned, course.targetGrade), now);
      db.prepare("INSERT INTO grade_history(id,user_id,course_id,assessment_id,event,payload,created_at) VALUES(?,?,?,?,?,?,?)")
        .run(history.id, user.id, history.courseId, history.assessmentId, history.event, JSON.stringify(history.payload), history.createdAt);
      return assessment;
    });
  }
  return withOwner(user, async tx => {
    const course = await postgresCourse(tx, user, input.courseId);
    const current = await postgresAssessments(tx, user, input.courseId);
    const existing = input.id ? current.find(item => item.id === input.id) : undefined;
    if (input.id && !existing) throw missing();
    if (existing) checkExistingPlacement(existing, input);
    const assessment: GradeAssessment = {
      id: input.id ?? randomUUID(),
      courseId: input.courseId,
      name: input.name,
      type: input.type,
      status: input.status,
      score: input.score,
      maxScore: input.maxScore,
      weight: input.weight,
      assessmentDate: input.assessmentDate,
      notes: input.notes,
      source: existing?.source ?? "manual",
      sourceId: existing?.sourceId ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    const planned = existing ? current.map(item => item.id === assessment.id ? assessment : item) : [...current, assessment];
    assertWeightFits(planned);
    if (existing) {
      await tx.execute(sql`update grade_assessments set name = ${assessment.name}, type = ${assessment.type}, status = ${assessment.status},
        score = ${assessment.score}, max_score = ${assessment.maxScore}, weight = ${assessment.weight},
        assessment_date = ${assessment.assessmentDate || null}, notes = ${assessment.notes}, updated_at = ${assessment.updatedAt}::timestamptz
        where user_id = ${user.id} and id = ${assessment.id}`);
    } else {
      await tx.execute(sql`insert into grade_assessments(id,user_id,course_id,name,type,status,score,max_score,weight,
        assessment_date,notes,source,source_id,created_at,updated_at) values(
        ${assessment.id}, ${user.id}, ${assessment.courseId}, ${assessment.name}, ${assessment.type}, ${assessment.status},
        ${assessment.score}, ${assessment.maxScore}, ${assessment.weight}, ${assessment.assessmentDate || null}, ${assessment.notes},
        ${assessment.source}, ${assessment.sourceId}, ${assessment.createdAt}::timestamptz, ${assessment.updatedAt}::timestamptz)`);
    }
    const history = newHistory(existing ? "updated" : "created", assessment, existing ?? null,
      historySummary(planned, course.targetGrade), now);
    await tx.execute(sql`insert into grade_history(id,user_id,course_id,assessment_id,event,payload,created_at)
      values(${history.id}, ${user.id}, ${history.courseId}, ${history.assessmentId}, ${history.event},
        ${JSON.stringify(history.payload)}::jsonb, ${history.createdAt}::timestamptz)`);
    return assessment;
  }, true);
}

export async function deleteAssessment(user: User, id: string) {
  const now = new Date().toISOString();
  if (sqliteMode) {
    return atomic(db => {
      const rows = db.prepare(`SELECT ${ASSESSMENT_COLUMNS} FROM grade_assessments WHERE user_id = ? AND id = ?`).all(user.id, id)
        .map(row => rowToAssessment(row as Record<string, unknown>));
      const existing = rows[0];
      if (!existing) throw missing();
      const course = sqliteCourse(db, user, existing.courseId);
      const planned = sqliteAssessments(db, user, existing.courseId).filter(item => item.id !== id);
      db.prepare("DELETE FROM grade_assessments WHERE user_id = ? AND id = ?").run(user.id, id);
      const history = newHistory("deleted", existing, existing, historySummary(planned, course.targetGrade), now);
      db.prepare("INSERT INTO grade_history(id,user_id,course_id,assessment_id,event,payload,created_at) VALUES(?,?,?,?,?,?,?)")
        .run(history.id, user.id, history.courseId, history.assessmentId, history.event, JSON.stringify(history.payload), history.createdAt);
      return { ok: true };
    });
  }
  return withOwner(user, async tx => {
    const rows = await tx.execute(sql`select ${sql.raw(ASSESSMENT_COLUMNS)} from grade_assessments where user_id = ${user.id} and id = ${id}`);
    const existing = rows[0] ? rowToAssessment(rows[0] as Record<string, unknown>) : null;
    if (!existing) throw missing();
    const course = await postgresCourse(tx, user, existing.courseId);
    const planned = (await postgresAssessments(tx, user, existing.courseId)).filter(item => item.id !== id);
    await tx.execute(sql`delete from grade_assessments where user_id = ${user.id} and id = ${id}`);
    const history = newHistory("deleted", existing, existing, historySummary(planned, course.targetGrade), now);
    await tx.execute(sql`insert into grade_history(id,user_id,course_id,assessment_id,event,payload,created_at)
      values(${history.id}, ${user.id}, ${history.courseId}, ${history.assessmentId}, ${history.event},
        ${JSON.stringify(history.payload)}::jsonb, ${history.createdAt}::timestamptz)`);
    return { ok: true };
  }, true);
}

export async function saveGoal(user: User, rawInput: GoalInput): Promise<UniversityGoal> {
  const input = {
    ...rawInput,
    universityName: rawInput.universityName.trim(),
    program: rawInput.program.trim(),
    notes: rawInput.notes ?? "",
    applicationYear: rawInput.applicationYear ?? null,
    targetCourseIds: [...new Set(rawInput.targetCourseIds)],
  };
  const now = new Date().toISOString();
  if (sqliteMode) {
    return atomic(db => {
      const activeCourses = sqliteActiveCourseIds(db, user);
      if (input.targetCourseIds.some(id => !activeCourses.has(id))) {
        throw new HttpError(422, "One or more target courses are not available.");
      }
      const existingRow = input.id ? db.prepare(`SELECT ${GOAL_COLUMNS} FROM grade_targets WHERE user_id = ? AND id = ?`).get(user.id, input.id) : null;
      if (input.id && !existingRow) throw missing();
      const existing = existingRow ? rowToGoal(existingRow as Record<string, unknown>) : null;
      const goal: UniversityGoal = {
        id: input.id ?? randomUUID(), universityName: input.universityName, program: input.program,
        targetAverage: input.targetAverage, targetCourseIds: input.targetCourseIds, applicationYear: input.applicationYear,
        notes: input.notes, createdAt: existing?.createdAt ?? now, updatedAt: now,
      };
      if (existing) {
        db.prepare(`UPDATE grade_targets SET university_name = ?, program = ?, target_average = ?, target_course_ids = ?,
          application_year = ?, notes = ?, updated_at = ? WHERE user_id = ? AND id = ?`).run(
          goal.universityName, goal.program, goal.targetAverage, JSON.stringify(goal.targetCourseIds),
          goal.applicationYear, goal.notes, goal.updatedAt, user.id, goal.id);
      } else {
        db.prepare(`INSERT INTO grade_targets(id,user_id,university_name,program,target_average,target_course_ids,
          application_year,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(
          goal.id, user.id, goal.universityName, goal.program, goal.targetAverage, JSON.stringify(goal.targetCourseIds),
          goal.applicationYear, goal.notes, goal.createdAt, goal.updatedAt);
      }
      return goal;
    });
  }
  return withOwner(user, async tx => {
    const activeCourses = await postgresActiveCourseIds(tx, user);
    if (input.targetCourseIds.some(id => !activeCourses.has(id))) {
      throw new HttpError(422, "One or more target courses are not available.");
    }
    const [existingRow] = input.id
      ? await tx.execute(sql`select ${sql.raw(GOAL_COLUMNS)} from grade_targets where user_id = ${user.id} and id = ${input.id}`)
      : [];
    if (input.id && !existingRow) throw missing();
    const existing = existingRow ? rowToGoal(existingRow as Record<string, unknown>) : null;
    const goal: UniversityGoal = {
      id: input.id ?? randomUUID(), universityName: input.universityName, program: input.program,
      targetAverage: input.targetAverage, targetCourseIds: input.targetCourseIds, applicationYear: input.applicationYear,
      notes: input.notes, createdAt: existing?.createdAt ?? now, updatedAt: now,
    };
    if (existing) {
      await tx.execute(sql`update grade_targets set university_name = ${goal.universityName}, program = ${goal.program},
        target_average = ${goal.targetAverage}, target_course_ids = ${JSON.stringify(goal.targetCourseIds)}::jsonb,
        application_year = ${goal.applicationYear}, notes = ${goal.notes}, updated_at = ${goal.updatedAt}::timestamptz
        where user_id = ${user.id} and id = ${goal.id}`);
    } else {
      await tx.execute(sql`insert into grade_targets(id,user_id,university_name,program,target_average,target_course_ids,
        application_year,notes,created_at,updated_at) values(${goal.id}, ${user.id}, ${goal.universityName}, ${goal.program},
        ${goal.targetAverage}, ${JSON.stringify(goal.targetCourseIds)}::jsonb, ${goal.applicationYear}, ${goal.notes},
        ${goal.createdAt}::timestamptz, ${goal.updatedAt}::timestamptz)`);
    }
    return goal;
  }, true);
}

export async function deleteGoal(user: User, id: string) {
  if (sqliteMode) {
    return atomic(db => {
      const row = db.prepare("SELECT id FROM grade_targets WHERE user_id = ? AND id = ?").get(user.id, id);
      if (!row) throw missing();
      db.prepare("DELETE FROM grade_targets WHERE user_id = ? AND id = ?").run(user.id, id);
      return { ok: true };
    });
  }
  return withOwner(user, async tx => {
    const rows = await tx.execute(sql`delete from grade_targets where user_id = ${user.id} and id = ${id} returning id`);
    if (!rows.length) throw missing();
    return { ok: true };
  }, true);
}

export async function getGradeAnalysisReport(user: User, id: string): Promise<GradeAnalysisReport> {
  if (sqliteMode) {
    const row = sqlite().prepare(`SELECT ${REPORT_COLUMNS} FROM grade_analysis_reports WHERE user_id = ? AND id = ?`).get(user.id, id);
    if (!row) throw missing();
    return rowToReport(row as Record<string, unknown>);
  }
  return withOwner(user, async tx => {
    const [row] = await tx.execute(sql`select ${sql.raw(REPORT_COLUMNS)} from grade_analysis_reports
      where user_id = ${user.id} and id = ${id}`);
    if (!row) throw missing();
    return rowToReport(row as Record<string, unknown>);
  });
}

export async function createGradeAnalysisReport(user: User, input: ReportInput): Promise<GradeAnalysisReport> {
  const id = randomUUID();
  const now = new Date().toISOString();
  const scopeCourseId = input.scopeCourseId ?? null;
  const content = input.content;
  const snapshot = input.snapshot;
  if (sqliteMode) {
    return atomic(db => {
      if (scopeCourseId) sqliteCourse(db, user, scopeCourseId);
      db.prepare(`INSERT INTO grade_analysis_reports(id,user_id,scope_course_id,title,model,locale,prompt_version,content,snapshot,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id, user.id, scopeCourseId, input.title, input.model, input.locale,
        input.promptVersion, JSON.stringify(content), JSON.stringify(snapshot), now);
      return {
        ...rowToReportSummary({
          id, scope_course_id: scopeCourseId, title: input.title, model: input.model, locale: input.locale,
          prompt_version: input.promptVersion, created_at: now, content: JSON.stringify(content),
        }),
        content, snapshot,
      };
    });
  }
  return withOwner(user, async tx => {
    if (scopeCourseId) await postgresCourse(tx, user, scopeCourseId);
    await tx.execute(sql`insert into grade_analysis_reports(id,user_id,scope_course_id,title,model,locale,prompt_version,content,snapshot,created_at)
      values(${id}, ${user.id}, ${scopeCourseId}, ${input.title}, ${input.model}, ${input.locale},
        ${input.promptVersion}, ${JSON.stringify(content)}::jsonb, ${JSON.stringify(snapshot)}::jsonb, ${now}::timestamptz)`);
    return {
      ...rowToReportSummary({
        id, scope_course_id: scopeCourseId, title: input.title, model: input.model, locale: input.locale,
        prompt_version: input.promptVersion, created_at: now, content,
      }),
      content, snapshot,
    };
  }, true);
}
