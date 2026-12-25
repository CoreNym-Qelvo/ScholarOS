import { sql } from "drizzle-orm";
import { z } from "zod";
import type { State } from "@/lib/model";
import { dayKey } from "@/lib/dates";
import { assessmentTypeName, examAssessmentType } from "@/lib/assessment-core";
import { calculateCourseGrade, inferAssessmentType, normalizeAssessmentName } from "@/lib/gradepilot-engine";
import type {
  AssessmentSource,
  GradeAssessment,
  GradeHistoryEvent,
  GradeSyncPreview,
  SyncCandidate,
  SyncedAssessmentSource,
} from "@/lib/gradepilot";
import { sqliteMode, type User } from "./config";
import { atomic, sqlite, withOwner, type Transaction } from "./db";
import { HttpError } from "./http";
import { getState } from "./store";
import { allLearningRows } from "./learning-store";
import { readGradePilotRecords } from "./gradepilot-store";

const EPSILON = 1e-9;
const stale = () => new HttpError(409, "Sync data changed. Refresh and retry.");

export const syncApplySchema = z.object({
  createKeys: z.array(z.string().max(300)).max(500).default([]),
  updateKeys: z.array(z.string().max(300)).max(500).default([]),
});

type LearningRows = Awaited<ReturnType<typeof allLearningRows>>;

type DraftCandidate = Omit<SyncCandidate, "existingSyncedId" | "differsFromSynced" | "manualMatchId" | "duplicateKeys" | "duplicateAssessmentIds">;

const sourceKeys = (source: SyncedAssessmentSource, sourceId: string) => `${source}:${sourceId}`;

function withDay(iso: string | null | undefined, timezone: string, fallback?: string) {
  const value = iso || fallback || "";
  if (!value) return "";
  try {
    return dayKey(value, timezone);
  } catch {
    try { return dayKey(fallback || new Date().toISOString(), timezone); } catch { return ""; }
  }
}

function coreFieldsEqual(left: GradeAssessment, right: DraftCandidate) {
  return left.name === right.name && left.type === right.type && left.status === "graded" &&
    left.score === right.score && left.maxScore === right.maxScore && left.weight === right.weight &&
    left.assessmentDate === right.assessmentDate;
}

/**
 * Build candidates from the existing Assignments, Gradebook and Quiz Center
 * records. Nothing is written here. Manual GradePilot records are never candidates
 * to overwrite; a matching manual name blocks creation instead.
 */
export function buildSyncPreview(
  state: State,
  existing: GradeAssessment[],
  learning: LearningRows,
  timezone: string,
): GradeSyncPreview {
  const activeCourses = new Map(state.courses.filter(course => course.status !== "Dropped").map(course => [course.id, course]));
  const drafts: DraftCandidate[] = [];
  const seenKeys = new Set<string>();

  const add = (candidate: DraftCandidate) => {
    if (seenKeys.has(candidate.key) || !activeCourses.has(candidate.courseId) || !(candidate.maxScore > 0)) return;
    // A source item is matched to a course by ownership. Do not sync scores for
    // courses that are not part of this workspace or are dropped.
    if (!Number.isFinite(candidate.score) || candidate.score < 0 || candidate.score > candidate.maxScore) return;
    seenKeys.add(candidate.key);
    drafts.push(candidate);
  };

  for (const assignment of state.assignments) {
    if (assignment.status !== "Graded" || assignment.score === null || assignment.maxScore <= 0) continue;
    const course = activeCourses.get(assignment.courseId);
    if (!course) continue;
    const sourceId = assignment.id;
    add({
      key: sourceKeys("assignment", sourceId),
      source: "assignment",
      sourceId,
      courseId: assignment.courseId,
      courseCode: course.code,
      courseName: course.name,
      name: assignment.title.trim(),
      type: inferAssessmentType(assignment.type),
      score: assignment.score,
      maxScore: assignment.maxScore,
      percentage: assignment.score / assignment.maxScore * 100,
      weight: assignment.weight,
      assessmentDate: withDay(assignment.submittedAt || assignment.dueDate, timezone, assignment.createdAt),
      notes: `Synced from Assignments (${assignment.type || "Assignment"})`,
    });
  }

  for (const grade of state.grades) {
    if (grade.status !== "Graded" || grade.score === null || grade.maxScore <= 0) continue;
    const course = activeCourses.get(grade.courseId);
    if (!course) continue;
    const sourceId = grade.id;
    add({
      key: sourceKeys("grade", sourceId),
      source: "grade",
      sourceId,
      courseId: grade.courseId,
      courseCode: course.code,
      courseName: course.name,
      name: grade.title.trim(),
      type: inferAssessmentType(grade.category),
      score: grade.score,
      maxScore: grade.maxScore,
      percentage: grade.score / grade.maxScore * 100,
      weight: grade.weight,
      assessmentDate: withDay(grade.gradedAt || grade.createdAt, timezone, grade.createdAt),
      notes: `Synced from Gradebook (${grade.category || "Grade"})`,
    });
  }

  for (const courseRow of learning.courses) {
    const course = activeCourses.get(courseRow.courseId);
    if (!course) continue;
    for (const attempt of courseRow.data?.practice?.history ?? []) {
      if (!attempt || !Array.isArray(attempt.questions) || !Number.isFinite(attempt.score)) continue;
      const date = withDay(attempt.submittedAt, timezone, attempt.createdAt);
      const sourceId = attempt.id;
      const mockExam = attempt.exam;
      const source = mockExam ? "mock_exam" : "quiz_center";
      const type = mockExam ? examAssessmentType(mockExam) : "quiz";
      add({
        key: sourceKeys(source, sourceId),
        source,
        sourceId,
        courseId: courseRow.courseId,
        courseCode: course.code,
        courseName: course.name,
        name: mockExam
          ? `AI mock exam · ${assessmentTypeName(type)} · ${date}`
          : `Quiz Center · ${attempt.mode === "review" ? "Smart review" : "Practice quiz"} · ${date}`,
        type,
        score: Math.max(0, Math.min(100, attempt.score)),
        maxScore: 100,
        percentage: Math.max(0, Math.min(100, attempt.score)),
        weight: 0,
        assessmentDate: date,
        notes: mockExam
          ? `Synced from Exam prep (${attempt.questions.length} ${attempt.questions.length === 1 ? "question" : "questions"}, ${assessmentTypeName(type)})`
          : `Synced from Quiz Center (${attempt.questions.length} questions)`,
      });
    }
  }

  const candidates: SyncCandidate[] = drafts.map(draft => {
    const existingSynced = existing.find(record =>
      record.source === draft.source && record.sourceId === draft.sourceId) ?? null;
    const manual = !existingSynced
      ? existing.find(record => record.courseId === draft.courseId && record.source === "manual" &&
          normalizeAssessmentName(record.name) === normalizeAssessmentName(draft.name)) ?? null
      : null;
    return {
      ...draft,
      existingSyncedId: existingSynced?.id ?? null,
      differsFromSynced: existingSynced ? !coreFieldsEqual(existingSynced, draft) : false,
      manualMatchId: manual?.id ?? null,
      duplicateKeys: [],
      duplicateAssessmentIds: [],
    };
  });

  // Identify possible duplicates but do not silently drop them: the student must
  // explicitly choose at most one record. Same-name items from different sources
  // are always treated as possible duplicates (an assignment and a Gradebook row
  // for one test often have different due/graded dates). Same-source items need
  // both the same name and date before they are considered ambiguous.
  for (const candidate of candidates) {
    const candidateName = normalizeAssessmentName(candidate.name);
    candidate.duplicateKeys = candidates
      .filter(other => other.key !== candidate.key && other.courseId === candidate.courseId &&
        normalizeAssessmentName(other.name) === candidateName &&
        (other.assessmentDate === candidate.assessmentDate || other.source !== candidate.source))
      .map(other => other.key);
    candidate.duplicateAssessmentIds = existing
      .filter(record => record.id !== candidate.existingSyncedId)
      .filter(record => record.courseId === candidate.courseId &&
        normalizeAssessmentName(record.name) === candidateName)
      .map(record => record.id);
  }

  const counts = {
    total: candidates.length,
    available: candidates.filter(candidate => !candidate.existingSyncedId && !candidate.manualMatchId && candidate.duplicateAssessmentIds.length === 0).length,
    alreadySynced: candidates.filter(candidate => candidate.existingSyncedId && !candidate.differsFromSynced).length,
    outOfDate: candidates.filter(candidate => candidate.existingSyncedId && candidate.differsFromSynced).length,
    manualMatches: candidates.filter(candidate => !candidate.existingSyncedId && candidate.manualMatchId).length,
    possibleDuplicates: candidates.filter(candidate => candidate.duplicateKeys.length > 0).length,
  };
  return { candidates, counts };
}

export async function loadSyncContext(user: User) {
  const [state, records, learning] = await Promise.all([getState(user), readGradePilotRecords(user), allLearningRows(user)]);
  return {
    state,
    assessments: records.assessments,
    preview: buildSyncPreview(state, records.assessments, learning, state.profile.timezone),
  };
}

export async function syncPreview(user: User): Promise<GradeSyncPreview> {
  return (await loadSyncContext(user)).preview;
}

type Operation = {
  candidate: SyncCandidate;
  update: boolean;
  id: string;
  previous: GradeAssessment | null;
};

type PlannedAssessment = GradeAssessment;

function applyOperations(current: GradeAssessment[], operations: Operation[], userId: string, now: string) {
  const byId = new Map(current.map(record => [record.id, record]));
  for (const operation of operations) {
    const record: PlannedAssessment = {
      id: operation.update ? operation.id : operation.id,
      courseId: operation.candidate.courseId,
      name: operation.candidate.name,
      type: operation.candidate.type,
      status: "graded",
      score: operation.candidate.score,
      maxScore: operation.candidate.maxScore,
      weight: operation.candidate.weight,
      assessmentDate: operation.candidate.assessmentDate,
      notes: operation.candidate.notes,
      source: operation.update && operation.previous ? operation.previous.source : operation.candidate.source,
      sourceId: operation.update && operation.previous ? operation.previous.sourceId : operation.candidate.sourceId,
      createdAt: operation.update && operation.previous ? operation.previous.createdAt : now,
      updatedAt: now,
    };
    if (record.source === "manual" || !record.sourceId) {
      throw new Error("Internal sync provenance error");
    }
    byId.set(record.id, record);
  }
  return [...byId.values()];
}

async function postgresCourseTargets(tx: Transaction, user: User, courseIds: string[]) {
  const targets = new Map<string, number | null>();
  if (!courseIds.length) return targets;
  const rows = await tx.execute(sql`select id, data from courses where user_id = ${user.id}
    and id in (${sql.join(courseIds.map(id => sql`${id}`), sql`, `)})`);
  for (const row of rows) {
    const data = (row.data ?? {}) as { targetGrade?: number | null };
    targets.set(String(row.id), typeof data.targetGrade === "number" ? data.targetGrade : null);
  }
  return targets;
}

function sqliteCourseTargets(db: ReturnType<typeof sqlite>, user: User, courseIds: string[]) {
  const targets = new Map<string, number | null>();
  if (!courseIds.length) return targets;
  const row = db.prepare("SELECT data FROM workspaces WHERE user_id = ?").get(user.id);
  const state = row ? JSON.parse(String(row.data)) as { courses?: Array<{ id: string; targetGrade?: number | null }> } : {};
  for (const course of state.courses ?? []) {
    if (courseIds.includes(course.id)) targets.set(course.id, typeof course.targetGrade === "number" ? course.targetGrade : null);
  }
  return targets;
}

function validateSyncSelection(preview: GradeSyncPreview, createKeys: string[], updateKeys: string[]) {
  const create = new Set(createKeys);
  const update = new Set(updateKeys);
  if (!create.size && !update.size) throw new HttpError(422, "Select at least one item to sync.");
  for (const key of [...create, ...update]) {
    if (!preview.candidates.some(candidate => candidate.key === key)) throw stale();
  }
  if ([...create].some(key => update.has(key))) throw new HttpError(422, "An item cannot be both created and updated.");
  for (const key of create) {
    const candidate = preview.candidates.find(item => item.key === key) as SyncCandidate;
    if (candidate.existingSyncedId || candidate.manualMatchId || candidate.duplicateAssessmentIds.length > 0) {
      throw new HttpError(422, "Some selected sync items can no longer be created. Refresh and retry.");
    }
    if (candidate.duplicateKeys.some(other => create.has(other))) {
      throw new HttpError(422, "The selection would create duplicate assessments. Keep only one matching item.");
    }
  }
  for (const key of update) {
    const candidate = preview.candidates.find(item => item.key === key) as SyncCandidate;
    if (!candidate.existingSyncedId) throw new HttpError(422, "Some selected sync items can no longer be updated. Refresh and retry.");
  }
  return { create, update };
}

export async function syncApply(user: User, rawInput: z.infer<typeof syncApplySchema>) {
  const createKeys = [...new Set(rawInput.createKeys)];
  const updateKeys = [...new Set(rawInput.updateKeys)];
  const preview = await syncPreview(user);
  const selection = validateSyncSelection(preview, createKeys, updateKeys);
  const state = await getState(user);
  const timezone = state.profile.timezone;
  const now = new Date().toISOString();

  const operations: Operation[] = [];
  for (const candidate of preview.candidates) {
    const update = selection.update.has(candidate.key);
    const create = selection.create.has(candidate.key);
    if (!update && !create) continue;
    operations.push({
      candidate,
      update,
      id: update ? candidate.existingSyncedId as string : crypto.randomUUID(),
      previous: null,
    });
  }
  if (!operations.length) throw new HttpError(422, "Select at least one item to sync.");

  if (sqliteMode) {
    return atomic(db => {
      const affected = [...new Set(operations.map(operation => operation.candidate.courseId))];
      const existing = new Map(affected.map(courseId => [courseId, currentAssessments(db, user, courseId)]));
      for (const operation of operations) {
        if (!operation.update) continue;
        const records = existing.get(operation.candidate.courseId) as GradeAssessment[];
        const previous = records.find(record => record.id === operation.id);
        if (!previous || previous.source !== operation.candidate.source || previous.sourceId !== operation.candidate.sourceId) throw stale();
        operation.previous = previous;
      }
      const finalByCourse = new Map<string, GradeAssessment[]>();
      for (const courseId of affected) {
        const current = existing.get(courseId) as GradeAssessment[];
        const courseOps = operations.filter(operation => operation.candidate.courseId === courseId);
        const planned = applyOperations(current, courseOps, user.id, now);
        const total = planned.reduce((sum, item) => sum + item.weight, 0);
        if (total > 100 + EPSILON) throw new HttpError(422, "Total assessment weight would exceed 100%.");
        finalByCourse.set(courseId, planned);
        for (const operation of courseOps) {
          const record = planned.find(item => item.id === operation.id) as GradeAssessment;
          if (operation.update) {
            db.prepare(`UPDATE grade_assessments SET name = ?, type = ?, status = ?, score = ?, max_score = ?, weight = ?,
              assessment_date = ?, notes = ?, updated_at = ? WHERE user_id = ? AND id = ?`).run(
              record.name, record.type, record.status, record.score, record.maxScore, record.weight,
              record.assessmentDate || null, record.notes, record.updatedAt, user.id, record.id);
          } else {
            db.prepare(`INSERT INTO grade_assessments(id,user_id,course_id,name,type,status,score,max_score,weight,
              assessment_date,notes,source,source_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
              record.id, user.id, record.courseId, record.name, record.type, record.status, record.score, record.maxScore,
              record.weight, record.assessmentDate || null, record.notes, record.source, record.sourceId,
              record.createdAt, record.updatedAt);
          }
        }
      }
      const targets = sqliteCourseTargets(db, user, affected);
      for (const courseId of affected) {
        const planned = finalByCourse.get(courseId) as GradeAssessment[];
        const summary = historySummarySafe(planned, targets.get(courseId) ?? null);
        for (const operation of operations.filter(item => item.candidate.courseId === courseId)) {
          const record = planned.find(item => item.id === operation.id) as GradeAssessment;
          logSqliteHistory(db, user, operation.update ? "sync_updated" : "synced", record,
            operation.previous, summary, now);
        }
      }
      return { created: operations.filter(operation => !operation.update).length, updated: operations.filter(operation => operation.update).length };
    });
  }

  return withOwner(user, async tx => {
    const affected = [...new Set(operations.map(operation => operation.candidate.courseId))];
    const existing = new Map<string, GradeAssessment[]>();
    for (const courseId of affected) {
      const rows = await tx.execute(sql`select id, course_id, name, type, status, score, max_score, weight, assessment_date,
        notes, source, source_id, created_at, updated_at from grade_assessments
        where user_id = ${user.id} and course_id = ${courseId} order by created_at asc`);
      existing.set(courseId, rows.map(row => rowToAssessmentRow(row as Record<string, unknown>)));
    }
    for (const operation of operations) {
      if (!operation.update) continue;
      const previous = (existing.get(operation.candidate.courseId) as GradeAssessment[]).find(record => record.id === operation.id);
      if (!previous || previous.source !== operation.candidate.source || previous.sourceId !== operation.candidate.sourceId) throw stale();
      operation.previous = previous;
    }
    const finalByCourse = new Map<string, GradeAssessment[]>();
    for (const courseId of affected) {
      const current = existing.get(courseId) as GradeAssessment[];
      const courseOps = operations.filter(operation => operation.candidate.courseId === courseId);
      const planned = applyOperations(current, courseOps, user.id, now);
      const total = planned.reduce((sum, item) => sum + item.weight, 0);
      if (total > 100 + EPSILON) throw new HttpError(422, "Total assessment weight would exceed 100%.");
      finalByCourse.set(courseId, planned);
      for (const operation of courseOps) {
        const record = planned.find(item => item.id === operation.id) as GradeAssessment;
        if (operation.update) {
          await tx.execute(sql`update grade_assessments set name = ${record.name}, type = ${record.type},
            status = ${record.status}, score = ${record.score}, max_score = ${record.maxScore}, weight = ${record.weight},
            assessment_date = ${record.assessmentDate || null}, notes = ${record.notes}, updated_at = ${record.updatedAt}::timestamptz
            where user_id = ${user.id} and id = ${record.id}`);
        } else {
          await tx.execute(sql`insert into grade_assessments(id,user_id,course_id,name,type,status,score,max_score,weight,
            assessment_date,notes,source,source_id,created_at,updated_at) values(${record.id}, ${user.id}, ${record.courseId},
            ${record.name}, ${record.type}, ${record.status}, ${record.score}, ${record.maxScore}, ${record.weight},
            ${record.assessmentDate || null}, ${record.notes}, ${record.source}, ${record.sourceId},
            ${record.createdAt}::timestamptz, ${record.updatedAt}::timestamptz)`);
        }
      }
    }
    const targets = await postgresCourseTargets(tx, user, affected);
    for (const courseId of affected) {
      const planned = finalByCourse.get(courseId) as GradeAssessment[];
      const summary = historySummarySafe(planned, targets.get(courseId) ?? null);
      for (const operation of operations.filter(item => item.candidate.courseId === courseId)) {
        const record = planned.find(item => item.id === operation.id) as GradeAssessment;
        const history: GradeHistoryEvent = {
          id: crypto.randomUUID(),
          courseId,
          assessmentId: record.id,
          event: operation.update ? "sync_updated" : "synced",
          payload: {
            assessment: snapshotOf(record),
            previous: operation.previous ? snapshotOf(operation.previous) : null,
            summary,
          },
          createdAt: now,
        };
        await tx.execute(sql`insert into grade_history(id,user_id,course_id,assessment_id,event,payload,created_at)
          values(${history.id}, ${user.id}, ${history.courseId}, ${history.assessmentId}, ${history.event},
            ${JSON.stringify(history.payload)}::jsonb, ${history.createdAt}::timestamptz)`);
      }
    }
    return { created: operations.filter(operation => !operation.update).length, updated: operations.filter(operation => operation.update).length };
  }, true);
}

/* ------------------------- small shared helpers ------------------------- */

function currentAssessments(db: ReturnType<typeof sqlite>, user: User, courseId: string) {
  return db.prepare(`SELECT id, course_id, name, type, status, score, max_score, weight, assessment_date, notes,
    source, source_id, created_at, updated_at FROM grade_assessments WHERE user_id = ? AND course_id = ? ORDER BY created_at ASC`)
    .all(user.id, courseId)
    .map(row => rowToAssessmentRow(row as Record<string, unknown>));
}

function rowToAssessmentRow(row: Record<string, unknown>): GradeAssessment {
  const iso = (value: unknown) => value instanceof Date ? value.toISOString() : typeof value === "string"
    ? (Number.isNaN(new Date(value).getTime()) ? value : new Date(value).toISOString()) : "";
  return {
    id: String(row.id), courseId: String(row.course_id), name: String(row.name ?? ""),
    type: row.type as GradeAssessment["type"], status: row.status as GradeAssessment["status"],
    score: row.score === null || row.score === undefined ? null : Number(row.score),
    maxScore: Number(row.max_score), weight: Number(row.weight),
    assessmentDate: row.assessment_date ? String(row.assessment_date) : "",
    notes: String(row.notes ?? ""), source: row.source as AssessmentSource,
    sourceId: row.source_id ? String(row.source_id) : null,
    createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
  };
}

function snapshotOf(record: GradeAssessment) {
  return {
    id: record.id, name: record.name, type: record.type, status: record.status, score: record.score,
    maxScore: record.maxScore, weight: record.weight, assessmentDate: record.assessmentDate,
  };
}

function historySummarySafe(assessments: GradeAssessment[], targetGrade: number | null) {
  const summary = calculateCourseGrade(assessments, targetGrade);
  return {
    currentGrade: summary.currentGrade,
    gradedWeight: summary.gradedWeight,
    assignedWeight: summary.assignedWeight,
    unassignedWeight: summary.unassignedWeight,
    expectedFinal: summary.projection?.expected ?? null,
  };
}

function logSqliteHistory(
  db: ReturnType<typeof sqlite>, user: User, event: GradeHistoryEvent["event"], record: GradeAssessment,
  previous: GradeAssessment | null, summary: NonNullable<GradeHistoryEvent["payload"]["summary"]>, now: string,
) {
  db.prepare("INSERT INTO grade_history(id,user_id,course_id,assessment_id,event,payload,created_at) VALUES(?,?,?,?,?,?,?)")
    .run(crypto.randomUUID(), user.id, record.courseId, record.id, event,
      JSON.stringify({ assessment: snapshotOf(record), previous: previous ? snapshotOf(previous) : null, summary }), now);
}
