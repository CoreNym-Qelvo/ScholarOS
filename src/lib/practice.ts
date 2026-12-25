import type { Concept, Source } from "./assistant";

export const questionKinds = ["choice", "boolean", "blank", "short"] as const;
export const difficulties = ["easy", "medium", "hard"] as const;
export const examLevels = ["quiz", "major"] as const;
export const examTerms = ["midterm", "final"] as const;
export type QuestionKind = typeof questionKinds[number];
export type Difficulty = typeof difficulties[number];
export type ExamLevel = typeof examLevels[number];
export type ExamTerm = typeof examTerms[number];
export type Question = {
  id: string;
  kind: QuestionKind;
  prompt: string;
  options: string[];
};

export type StoredQuestion = Question & {
  conceptId: string;
  conceptTitle: string;
  source: Source | null;
  evidence: string;
  answer: string;
  explanation: string;
};

export type MarkedQuestion = StoredQuestion & {
  response: string;
  points: number;
  feedback: string;
};

export type ExamInfo = {
  minutes: number;
  phase: "topic" | "custom" | "repair" | "diagnose" | "challenge";
  level?: ExamLevel;
  term?: ExamTerm;
};

export type Quiz<T = Question> = {
  id: string;
  createdAt: string;
  mode: "quiz" | "review";
  exam?: ExamInfo;
  difficulty: Difficulty;
  extension: boolean;
  questions: T[];
};

export type GradedQuiz = Quiz<MarkedQuestion> & { submittedAt: string; score: number };
export type ReviewSchedule = {
  conceptId: string;
  correct: number;
  total: number;
  mistakes: number;
  streak: number;
  lastReviewed: string;
  nextReview: string;
  mastered: boolean;
  interval: number;
};

export type PracticeView = {
  active: Quiz | null;
  history: GradedQuiz[];
  reviews: ReviewSchedule[];
};

export type PracticeState = Omit<PracticeView, "active"> & { active: Quiz<StoredQuestion> | null };

export function examEligible(concept: Concept) {
  return !concept.incomplete && concept.source.quote.trim().length >= 6;
}

export function studied(concept: Concept) {
  return examEligible(concept) && concept.status !== "Not Started";
}

export function overdueDays(review: ReviewSchedule, day: string) {
  return Math.max(0, (Date.parse(day) - Date.parse(review.nextReview)) / 86400000);
}

export function reviewPriority(review: ReviewSchedule, day: string) {
  const overdue = overdueDays(review, day);
  const weakness = review.mistakes / Math.max(1, review.total);
  return overdue * 2 + weakness * 3 + Math.log2(1 + review.mistakes) - Math.min(review.streak, 4);
}

// Shared by the preview and the server. Only the server chooses the actual slots.
export function examPlan(concepts: Concept[], state: Pick<PracticeView, "reviews" | "history">, day: string) {
  const schedules = new Map(state.reviews.map(r => [r.conceptId, r]));
  const last = new Map<string, MarkedQuestion>();
  for (const attempt of state.history) {
    const current = new Map<string, MarkedQuestion>();
    for (const q of attempt.questions) {
      if (!last.has(q.conceptId) && (current.get(q.conceptId)?.points ?? 101) > q.points) current.set(q.conceptId, q);
    }
    for (const [id, q] of current) last.set(id, q);
  }
  const pool = concepts.filter(examEligible).map(topic => {
    const review = schedules.get(topic.id);
    const recent = last.get(topic.id);
    const missed = recent && recent.points < 100 ? recent : undefined;
    const due = review && review.nextReview <= day;
    const rank = missed ? 0 : due ? 1 : !recent ? 2 : 3;
    return { topic, missed, rank, risk: review ? reviewPriority(review, day) : 0 };
  }).sort((a,b) => a.rank - b.rank || b.risk - a.risk);
  const errors = pool.filter(p => p.missed);
  const phase: NonNullable<Quiz["exam"]>["phase"] = errors.length ? "repair" : pool.some(p => p.rank === 2) ? "diagnose" : "challenge";
  const focus = errors.length ? errors : phase === "diagnose" ? pool.filter(p => p.rank < 3) : pool;
  const difficulty: Difficulty = phase === "challenge" ? "hard" : phase === "repair" && errors.some(p => p.risk >= 4) ? "easy" : "medium";
  return { phase, difficulty, focus: focus.slice(0, 10), tested: pool.filter(p => last.has(p.topic.id)).length, total: pool.length };
}
