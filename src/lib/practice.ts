import type { Concept, Source } from "./assistant";

export const questionKinds = ["choice", "boolean", "blank", "short"] as const;
export const difficulties = ["easy", "medium", "hard"] as const;
export type QuestionKind = typeof questionKinds[number];
export type Difficulty = typeof difficulties[number];
export type Question = {
  id: string;
  kind: QuestionKind;
  prompt: string;
  options: string[];
};

export type StoredQuestion = Question & {
  conceptId: string;
  conceptTitle: string;
  source: Source;
  evidence: string;
  answer: string;
  explanation: string;
};

export type MarkedQuestion = StoredQuestion & {
  response: string;
  points: number;
  feedback: string;
};

export type Quiz<T = Question> = {
  id: string;
  createdAt: string;
  mode: "quiz" | "review";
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

export function studied(concept: Concept) {
  return !concept.incomplete && concept.status !== "Not Started" && concept.source.quote.trim().length >= 6;
}

export function overdueDays(review: ReviewSchedule, day: string) {
  return Math.max(0, (Date.parse(day) - Date.parse(review.nextReview)) / 86400000);
}

export function reviewPriority(review: ReviewSchedule, day: string) {
  const overdue = overdueDays(review, day);
  const weakness = review.mistakes / Math.max(1, review.total);
  return overdue * 2 + weakness * 3 + Math.log2(1 + review.mistakes) - Math.min(review.streak, 4);
}
