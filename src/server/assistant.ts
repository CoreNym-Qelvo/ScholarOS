import { z } from "zod";
import {
  conceptStatuses, type AssistantOverview, type AssistantView, type Concept, type OverviewItem, type OverviewQuiz,
} from "@/lib/assistant";
import { addDays, today } from "@/lib/dates";
import { reviewPriority } from "@/lib/practice";
import type { User } from "./config";
import { HttpError } from "./http";
import { loadExamReports } from "./exam-report";
import { allLearningRows, documents, readLearning, saveLearning, type LearningData } from "./learning-store";
import { ask, explain, questionSchema, selectedSource, selection } from "./learning-tutor";
import { interrupted, processMaterial } from "./materials";
import { missing, owned } from "./mutations";
import { emptyPractice, practiceView, runPractice } from "./practice";
import { getState } from "./store";
import { checkSharing, studyAI, translator } from "./study-ai";

// A small, course-separated summary of saved learning activity. Nothing from the AI
// provider is consulted, so the dashboard remains accurate while AI is disabled.
export async function learningOverview(user: User): Promise<AssistantOverview> {
  const state = await getState(user);
  const rows = await allLearningRows(user);
  const day = today(state.profile.timezone);
  const courseIds = new Set(state.courses.map(course => course.id));
  const resources = new Map(state.resources.map(resource => [resource.id, resource]));
  const saved = new Map(rows.courses.filter(row => courseIds.has(row.courseId)).map(row => [row.courseId, row.data]));

  type ScopedConcept = { courseId: string; node: Concept };
  const scoped: ScopedConcept[] = [];
  for (const row of rows.materials) {
    if (!courseIds.has(row.courseId)) continue;
    const marks = saved.get(row.courseId)?.marks ?? {};
    for (const node of row.concepts) {
      const resource = resources.get(node.source.resourceId);
      if (!resource || resource.courseId !== row.courseId) continue;
      scoped.push({
        courseId: row.courseId,
        node: { ...node, ...(marks[node.id] ?? {}), source: { ...node.source, title: resource.title } },
      });
    }
  }

  const due: { item: OverviewItem; priority: number }[] = [];
  const weak: { item: OverviewItem; priority: number }[] = [];
  const recent: OverviewItem[] = [];
  const quizzes: OverviewQuiz[] = [];
  let mastered = 0;
  for (const course of state.courses) {
    const items = scoped.filter(entry => entry.courseId === course.id);
    const nodes = new Map(items.map(({ node }) => [node.id, node]));
    for (const { node } of items) if (node.status === "Mastered") mastered++;
    const data = saved.get(course.id);
    const reviews = Array.isArray(data?.practice?.reviews) ? data.practice.reviews : [];
    const history = Array.isArray(data?.practice?.history) ? data.practice.history : [];
    const turns = Array.isArray(data?.turns) ? data.turns : [];

    const activity = new Map<string, string>();
    const touch = (conceptId: string, at: string | undefined) => {
      if (!at || !nodes.has(conceptId)) return;
      if (!activity.has(conceptId) || activity.get(conceptId)! < at) activity.set(conceptId, at);
    };
    for (const { node } of items) touch(node.id, data?.marks?.[node.id]?.updatedAt);
    for (const turn of turns) touch(turn.conceptId, turn.createdAt);
    for (const quiz of history) {
      for (const question of quiz.questions) touch(question.conceptId, quiz.submittedAt);
    }

    for (const review of reviews) {
      const node = nodes.get(review.conceptId);
      if (!node) continue;
      const item: OverviewItem = {
        courseId: course.id, conceptId: node.id, title: node.title, status: node.status, updatedAt: node.updatedAt,
        nextReview: review.nextReview, streak: review.streak, mistakes: review.mistakes, total: review.total,
      };
      const priority = reviewPriority(review, day);
      if (review.nextReview <= day) due.push({ item, priority });
      if (review.mistakes > 0 && !review.mastered && node.status !== "Mastered") weak.push({ item, priority });
    }
    for (const { node } of items) {
      const at = activity.get(node.id);
      if (at) recent.push({
        courseId: course.id, conceptId: node.id, title: node.title, status: node.status, updatedAt: at,
      });
    }
    for (const quiz of history) {
      quizzes.push({
        id: quiz.id, courseId: course.id, score: quiz.score, submittedAt: quiz.submittedAt, mode: quiz.mode,
        topics: [...new Set(quiz.questions.map(question => question.conceptTitle))].slice(0, 3),
        count: quiz.questions.length,
      });
    }
  }
  const rank = (a: { priority: number }, b: { priority: number }) => b.priority - a.priority;
  return {
    totals: { concepts: scoped.length, mastered, due: due.length, weak: weak.length },
    due: due.sort(rank).slice(0, 8).map(entry => entry.item),
    weak: weak.sort(rank).slice(0, 5).map(entry => entry.item),
    recent: recent.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5),
    lastQuiz: quizzes.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))[0] ?? null,
  };
}

export async function assistantAction(user: User, action: string, body: Record<string,unknown>, signal: AbortSignal) {
  if (action === "overview") return learningOverview(user);
  if (action === "exam-reports") return loadExamReports(user);
  const courseId = z.uuid().parse(body.courseId);
  const scope = { user, courseId };
  const state = await getState(user);
  owned(state.courses,courseId);
  const { profile } = state;
  const t = translator(profile.locale);
  const resources = state.resources.filter(r => r.courseId === courseId);
  const byId = new Map(resources.map(r => [r.id,r]));
  const used = new Set<string>();
  const topicOnly = action === "practice" && (body.input as {action?:unknown} | undefined)?.action === "topic";
  const sharing = { documents: !topicOnly };
  const authorize = async () => {
    const current = await getState(user);
    checkSharing(current.profile,sharing);
    owned(current.courses,courseId);
    const ids = new Set(current.resources.filter(r => r.courseId === courseId).map(r => r.id));
    for (const id of used) if (!ids.has(id)) throw missing();
  };
  const ai = studyAI(user,profile,signal,authorize,sharing);
  if (action === "process" || action === "preview" || action === "beginner") {
    const resource = owned(resources,z.uuid().parse(body.resourceId));
    used.add(resource.id);
    if (action === "process") {
      await processMaterial(scope,resource,ai,profile.locale);
      return { ok:true };
    }
    const [doc] = await documents(scope,resource.id);
    if (action === "preview") return doc?.passages ?? [];
    if (!doc) throw missing();
    const ref = selectedSource([{ ...doc,title:resource.title }],selection.parse(body));
    return explain(ai,ref,z.enum(["en","zh"]).parse(body.language));
  }

  const [records, saved] = await Promise.all([documents(scope,action === "ask" ? "all" : false),readLearning(scope)]);
  const data: LearningData = saved?.data ?? { turns:[], practice:emptyPractice(), marks:{} };
  const files = records.filter(d => byId.has(d.info.resourceId)).map(d => ({
    ...d, title:byId.get(d.info.resourceId)!.title,
  }));
  const concepts: Concept[] = files.flatMap(file => file.concepts.map(node => ({
    ...node, ...data.marks[node.id], source:{ ...node.source, title:file.title },
  })));
  const known = new Set(concepts.map(c => c.id));
  data.turns = data.turns.filter(turn => turn.sources.every(s => byId.has(s.resourceId)));
  data.practice.reviews = data.practice.reviews.filter(r => known.has(r.conceptId));
  if (action === "load") {
    const materials = files.map(({ info }) => interrupted(info) ? {
      ...info, status:"failed" as const, error:t("Processing was interrupted. Retry.", "处理已中断，请重新处理。"),
    } : info);
    return {
      materials, concepts,
      turns:data.turns.filter(turn => !turn.conceptId || known.has(turn.conceptId) || turn.conceptId.startsWith("passage:")),
      practice:practiceView(data.practice),
    } satisfies AssistantView;
  }

  const mark = (id: string,status: Concept["status"]) => {
    data.marks[id] = { status, updatedAt:new Date().toISOString() };
  };
  const save = () => saveLearning(scope,data,saved?.revision);
  if (action === "status") {
    const concept = owned(concepts,z.string().parse(body.conceptId));
    const status = z.enum(conceptStatuses).parse(body.status);
    mark(concept.id,status);
    const schedule = data.practice.reviews.find(r => r.conceptId === concept.id);
    if (schedule) {
      schedule.mastered = status === "Mastered";
      schedule.streak = schedule.mastered ? Math.max(3,schedule.streak) : 0;
      schedule.interval = schedule.mastered ? Math.max(7,schedule.interval) : 0;
      schedule.nextReview = addDays(today(profile.timezone),schedule.interval);
    }
  } else if (action === "clear") {
    // Clearing the course-wide thread must not erase concept or passage threads.
    const id = z.string().max(64).parse(body.conceptId ?? "");
    if (id) owned(concepts,id);
    data.turns = data.turns.filter(turn => turn.conceptId !== id);
  } else if (action === "ask") {
    checkSharing(profile);
    const query = questionSchema.parse(body);
    const node = query.conceptId ? owned(concepts,query.conceptId) : undefined;
    if (node && query.source) throw new HttpError(422,t("Choose a single source.","请只选择一个来源。"));
    files.forEach(f => used.add(f.info.resourceId));
    const reply = await ask(scope,ai,files,query,node,data.turns);
    await authorize();
    data.turns.push(reply);
    await save();
    return reply;
  } else if (action === "practice") {
    const previous = data.practice.history.length;
    if (!topicOnly) concepts.forEach(c => used.add(c.source.resourceId));
    data.practice = await runPractice(body.input,data.practice,concepts,
      (instructions, data) => ai.generate(instructions, data, undefined, "quiz_generation"),
      profile.locale,profile.timezone);
    if (data.practice.history.length > previous) {
      const assessed = new Set(data.practice.history[0].questions.map(q => q.conceptId));
      for (const review of data.practice.reviews) {
        if (assessed.has(review.conceptId)) mark(review.conceptId,review.mastered ? "Mastered" : "Learning");
      }
    }
  } else throw missing();
  await save();
  return { ok:true };
}
