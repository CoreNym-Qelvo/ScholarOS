import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { trackedGraduationRequirements } from "@/lib/graduation-policy";
import { completedCoursePreview, importError, maxImportLength, maxImportRows } from "@/lib/completed-courses";
import { elapsed, gradeItems, isDone } from "@/lib/metrics";
import {
  codeKey, courseColors, profileSchema, schemas, semesterDraftSchema, semesterPlanInputSchema,
  type Collection, type Course, type Entity, type Session, type State,
} from "@/lib/model";
import { HttpError } from "./http";
import { defaults } from "./rules";

export const missing = () => new HttpError(404, "Record not found.");
const invalid = (message: string) => new HttpError(422, message);

export function createId(owner: string, collection: string, key?: string | null) {
  if (!key) return randomUUID();
  z.string().min(1).max(160).parse(key);
  const h = createHash("sha256").update(JSON.stringify([owner, collection, key])).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function owned<T extends { id: string }>(items: T[], id: string) {
  const item = items.find(row => row.id === id);
  if (!item) throw missing();
  return item;
}

export function updateProfile(state: State, input: Record<string, unknown>) {
  if (Object.hasOwn(input, "semesterPlan") || Object.hasOwn(input, "semesterDraft") ||
      (state.profile.academicSetupPending && input.academicSetupPending === false)) {
    throw invalid("Use the semester planner to update your plan.");
  }
  const profile = profileSchema.parse({ ...state.profile, ...input, synced:state.profile.synced, revisions:state.profile.revisions });
  // Only registration starts setup. The planner can finish it with a draft or a full plan.
  profile.familyShare = state.profile.familyShare;
  profile.academicSetupPending = state.profile.academicSetupPending;
  if (!profile.academicSetupPending) profile.semesterSetupStarted = false;
  if (profile.avatar) {
    const picture = owned(state.resources, profile.avatar.slice("/api/uploads/".length));
    if (!picture.mimeType.startsWith("image/")) throw invalid("Choose an image file.");
  }
  return state.profile = profile;
}

const duplicateCourse = () => invalid("Each course code can only appear once in the semester plan.");

export function saveSemesterDraft(state: State, input: unknown) {
  const { profile } = state;
  if (profile.academicSetupPending && !profile.semesterSetupStarted) {
    throw invalid("Continue from academic setup before saving your semester draft.");
  }
  profile.semesterDraft = semesterDraftSchema.parse(input);
  profile.academicSetupPending = false;
  profile.semesterSetupStarted = false;
  return profile;
}

export function saveSemesterPlan(state: State, input: unknown, owner: string, key?: string | null) {
  const { profile } = state;
  if (profile.academicSetupPending && !profile.semesterSetupStarted) {
    throw invalid("Continue from academic setup before saving your semester plan.");
  }
  const parsed = semesterPlanInputSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue.code === "custom") throw invalid(issue.message);
    throw invalid(issue.path.includes("courses")
      ? "Check the selected courses and their credit values."
      : "Enter four semesters with credit targets from 0 to 30.");
  }

  const courses = new Map(state.courses.map(course => [course.id, course]));
  const templates = new Map(state.courseTemplates.map(template => [template.id, template]));
  const active = new Set(state.courses.filter(c => c.status !== "Dropped").map(c => codeKey(c.code)));
  const planned = new Set(profile.semesterPlan?.flatMap(s => s.courseIds));
  const previous = new Map(state.courses.filter(c => planned.has(c.id)).map(c => [codeKey(c.code), c]));
  const selected = new Set<string>();
  const added: Course[] = [];
  const now = new Date().toISOString();

  const plan = parsed.data.semesters.map(({ targetCredits, courses: choices }) => {
    const courseIds = choices.map(choice => {
      const source = choice.kind === "existing" ? courses.get(choice.courseId)
        : choice.kind === "template" ? templates.get(choice.templateId)
        : { ...choice, school: profile.schoolName, schoolWebsite: profile.schoolWebsite,
            gradeLevel: choice.gradeLevel || profile.currentGrade };
      if (!source) throw missing();
      if (targetCredits === 0 && source.credits > 0) {
        throw invalid("A semester with zero target credits can only include non-credit courses.");
      }
      const code = codeKey(source.code);
      if (selected.has(code)) throw duplicateCourse();
      selected.add(code);
      if ("status" in source) {
        if (source.status === "Dropped") throw invalid("Dropped courses cannot be added to the semester plan.");
        return source.id;
      }

      // A resubmission can carry another request key. Reuse the previous snapshot
      // without changing any fields on courses the student has since started.
      const id = createId(owner, `semester-plan.${code}`, key);
      const existing = courses.get(id) ?? previous.get(code);
      if (existing && existing.status !== "Dropped" && codeKey(existing.code) === code &&
        existing.name === source.name && existing.school === source.school && existing.credits === source.credits) {
        return existing.id;
      }
      if (courses.has(id) || active.has(code)) {
        throw invalid("This course code already exists. Select the existing course.");
      }
      const color = courseColors[(state.courses.length + added.length) % courseColors.length];
      added.push({
        ...schemas.courses.parse({ ...source, color, status: "Not Started" }), id, createdAt: now, updatedAt: now,
      });
      return id;
    });
    return { targetCredits, courseIds };
  });

  state.courses.unshift(...added);
  profile.semesterPlan = plan;
  profile.semesterDraft = null;
  profile.academicSetupPending = false;
  profile.semesterSetupStarted = false;
  return profile;
}

function removeFromSemesters(state: State, id: string) {
  for (const term of state.profile.semesterPlan ?? []) term.courseIds = term.courseIds.filter(other => other !== id);
}

type AnyEntity = { [K in Collection]: Entity<K> }[Collection];
function checkLinks(state: State, item: AnyEntity, rules: typeof defaults) {
  if ("courseId" in item && item.courseId) owned(state.courses, item.courseId);
  if ("attachmentId" in item && item.attachmentId) owned(state.resources, item.attachmentId);
  if ("parentId" in item && item.parentId) {
    if (item.parentId === item.id) throw invalid("A note cannot be its own parent.");
    owned(state.notes, item.parentId);
  }
  if ("courseIds" in item) {
    const rule = rules.find(r => r.id === item.ruleId);
    if (!rule) throw invalid("Unknown graduation pathway.");
    const isCredit = item.requirementKey === "Electives" || rule.groups.some(g => g.name === item.requirementKey);
    if (!isCredit && !rule.other.includes(item.requirementKey)) throw invalid("Unknown graduation requirement.");
    if (!isCredit && item.courseIds.length) throw invalid("Only credit requirements accept courses.");
    const tracked = trackedGraduationRequirements(rule);
    if ((item.communityHours != null && item.requirementKey !== tracked.community?.requirement) ||
        (item.literacyMethod != null && item.requirementKey !== tracked.literacy?.requirement) ||
        ((item.onlineCredits != null || item.onlineOptOut) && item.requirementKey !== tracked.online?.requirement)) {
      throw invalid("Use the matching graduation requirement for these details.");
    }
    const allocated = new Set(state.graduation.filter(rec => rec.id !== item.id && rec.ruleId === item.ruleId)
      .flatMap(rec => rec.courseIds));
    if (new Set(item.courseIds).size !== item.courseIds.length || item.courseIds.some(id => allocated.has(id))) {
      throw invalid("A course can only count toward one credit group.");
    }
    for (const id of item.courseIds) owned(state.courses, id);
    if (state.graduation.some(rec => rec.id !== item.id && rec.ruleId === item.ruleId &&
      rec.requirementKey === item.requirementKey)) throw new HttpError(409, "Requirement already recorded.");
  }
  if ("weight" in item) {
    const weight = gradeItems(state, item.courseId).reduce((sum, row) =>
      sum + (row.id === item.id ? 0 : row.weight), item.weight);
    if (weight > 100.0000001) throw invalid("Total assessment weight would exceed 100%.");
    if (item.status !== "Graded") item.score = null;
  }
}

export function saveRecord(
  state: State, key: Collection, id: string, input: Record<string, unknown>, create: boolean,
  rules = defaults,
) {
  if (key === "sessions" || key === "messages" || (key === "resources" && create) || (key === "reviews" && !create)) {
    throw new HttpError(405, "This operation is not available for this collection.");
  }
  const records: AnyEntity[] = state[key];
  const prev = create ? records.find(row => row.id === id) : owned(records, id);
  if (create && prev) return prev;
  const now = new Date().toISOString();
  const values: Record<string, unknown> = { ...prev, ...input };
  if (key === "conversations" && !create) {
    const original = owned(state.conversations, id);
    if (values.courseId !== original.courseId) throw invalid("Start a new conversation to switch courses.");
  }
  if (key === "resources") {
    const resource = owned(state.resources, id);
    Object.assign(values, { filePath: resource.filePath, fileSize: resource.fileSize, mimeType: resource.mimeType });
  }
  const item: AnyEntity = {
    ...schemas[key].parse(values), id, createdAt: prev?.createdAt ?? now, updatedAt: now,
  };
  checkLinks(state, item, rules);
  if (key === "courses" && "code" in item && "status" in item && state.profile.semesterPlan) {
    const scheduled = new Set(state.profile.semesterPlan.flatMap(s => s.courseIds));
    if (item.status === "Dropped") removeFromSemesters(state, id);
    else if (scheduled.has(id) && state.courses.some(course => course.id !== id && scheduled.has(course.id)
      && codeKey(course.code) === codeKey(item.code))) throw duplicateCourse();
  }
  applyDates(state, item, prev, now);
  if (prev) records[records.indexOf(prev)] = item;
  else records.unshift(item);
  return item;
}

export function importCompletedCourses(state: State, input: unknown) {
  const text = z.string().max(maxImportLength).parse(input);
  const rows = completedCoursePreview(text, state.courses);
  if (!rows.length || rows.length > maxImportRows) {
    throw invalid(state.profile.locale === "zh" ? "每次请导入 1 到 100 门课程。" : "Import 1 to 100 courses at a time.");
  }
  const problem = rows.find(row => "error" in row);
  if (problem && "error" in problem) {
    throw invalid(`#${problem.line} ${importError(problem.error, state.profile.locale)}`);
  }

  let imported = 0;
  for (const row of rows) {
    if (!("course" in row) || row.existing) continue;
    const { score, ...course } = row.course;
    const courseId = randomUUID();
    const color = courseColors[state.courses.length % courseColors.length];
    saveRecord(state, "courses", courseId, { ...course, color, status: "Completed" }, true);
    if (score !== null) {
      saveRecord(state, "grades", randomUUID(), {
        courseId, title: state.profile.locale === "zh" ? "导入的课程总评" : "Imported final grade",
        category: "Final Grade", score, maxScore: 100, weight: 100, status: "Graded",
      }, true);
    }
    imported++;
  }
  return { imported, skipped: rows.length - imported };
}

function applyDates(state: State, item: AnyEntity, prev: AnyEntity | undefined, now: string) {
  if ("submittedAt" in item) {
    item.submittedAt = isDone(item) ? (prev && "submittedAt" in prev && prev.submittedAt) || now : null;
    item.dueDate = new Date(item.dueDate).toISOString();
  }
  if ("gradedAt" in item) {
    item.gradedAt = item.status === "Graded" ? (prev && "gradedAt" in prev && prev.gradedAt) || now : null;
  }
  if ("startAt" in item) {
    item.startAt = new Date(item.startAt).toISOString();
    item.endAt = new Date(item.endAt).toISOString();
  }
  if ("completedAt" in item) {
    item.completedAt = item.status === "Completed" ? (prev && "completedAt" in prev && prev.completedAt) || now : null;
  }
  if ("wordId" in item && item.wordId) {
    const word = owned(state.words, item.wordId);
    word.level = item.success ? Math.min(word.level + 1, 10) : 0;
    const delay = item.success ? 86400000 * 2 ** (word.level - 1) : 600000;
    word.nextReview = new Date(Date.parse(now) + delay).toISOString();
    word.updatedAt = now;
    item.courseId = word.courseId;
  }
}

export function deleteRecord(state: State, key: Collection, id: string) {
  const records: AnyEntity[] = state[key];
  const row = owned(records, id);
  records.splice(records.indexOf(row), 1);
  if (key === "courses") {
    removeFromSemesters(state, id);
    state.assignments = state.assignments.filter(a => a.courseId !== id);
    state.grades = state.grades.filter(g => g.courseId !== id);
    for (const collection of Object.keys(schemas) as Collection[]) {
      for (const item of state[collection]) {
        if ("courseId" in item && item.courseId === id) item.courseId = "";
      }
    }
    for (const rec of state.graduation) rec.courseIds = rec.courseIds.filter(item => item !== id);
  } else if (key === "resources") {
    if (state.profile.avatar === `/api/uploads/${id}`) state.profile.avatar = "";
    for (const a of state.assignments) if (a.attachmentId === id) a.attachmentId = "";
  } else if (key === "notes") {
    for (const n of state.notes) if (n.parentId === id) n.parentId = "";
  } else if (key === "words") {
    for (const review of state.reviews) if (review.wordId === id) review.wordId = "";
  } else if (key === "conversations") {
    state.messages = state.messages.filter(msg => msg.conversationId !== id);
  }
  return row;
}

const studyInput = z.object({
  id: z.uuid().optional(), courseId: z.uuid().or(z.literal("")).optional(),
  notes: z.string().max(16000).optional(), confirmed: z.boolean().default(false),
  startedAt: z.iso.datetime({ offset: true }).optional(), endedAt: z.iso.datetime({ offset: true }).optional(),
});

function validDuration(seconds: number, confirmed: boolean) {
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 2147483647) {
    throw invalid("Study duration must be at least one second.");
  }
  if (seconds > 8 * 3600 && !confirmed) throw new HttpError(409, "Please confirm sessions longer than 8 hours.");
}

export function study(
  state: State, action: string, input: unknown, newId: string, nowMs = Date.now(),
): Session {
  const info = studyInput.parse(input);
  const now = new Date(nowMs).toISOString();
  if (info.courseId) owned(state.courses, info.courseId);
  if (action === "start" || action === "manual") {
    const retry = state.sessions.find(s => s.id === newId);
    if (retry) return retry;
    const manual = action === "manual";
    let startedAt = now, endedAt: string | null = null, durationSeconds = 0;
    if (manual) {
      if (!info.startedAt || !info.endedAt) throw invalid("Enter both start and end time.");
      startedAt = new Date(info.startedAt).toISOString();
      endedAt = new Date(info.endedAt).toISOString();
      if (Date.parse(endedAt) > nowMs) throw invalid("Study sessions cannot end in the future.");
      durationSeconds = Math.floor((Date.parse(endedAt) - Date.parse(startedAt)) / 1000);
      validDuration(durationSeconds, info.confirmed);
      if (state.sessions.some(s => s.startedAt === startedAt && s.endedAt === endedAt)) {
        throw new HttpError(409, "This study session was already recorded.");
      }
    } else if (state.sessions.some(s => s.status !== "Completed")) {
      throw new HttpError(409, "A study session is already in progress.");
    }
    const session: Session = {
      ...schemas.sessions.parse({
        courseId: info.courseId, startedAt, endedAt, durationSeconds, notes: info.notes,
        status: manual ? "Completed" : "Running", resumedAt: manual ? null : now, manual,
      }), id: newId, createdAt: now, updatedAt: now,
    };
    state.sessions.unshift(session);
    return session;
  }
  if (!["pause", "resume", "finish"].includes(action)) throw missing();
  const session = owned(state.sessions, z.uuid().parse(info.id));
  if (session.status === "Completed") {
    if (action === "finish") return session;
    throw new HttpError(409, "Session already completed.");
  }
  if (action === "resume" && session.status === "Paused") {
    session.status = "Running";
    session.resumedAt = now;
  } else if (action === "pause" || action === "finish") {
    const seconds = elapsed(session, nowMs);
    if (action === "finish") {
      validDuration(seconds, info.confirmed);
      session.endedAt = now;
    }
    session.status = action === "finish" ? "Completed" : "Paused";
    session.durationSeconds = seconds;
    session.resumedAt = null;
  }
  if (info.notes !== undefined) session.notes = info.notes;
  session.updatedAt = now;
  return session;
}
