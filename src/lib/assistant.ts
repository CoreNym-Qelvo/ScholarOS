import type { PracticeView } from "./practice";

export type Passage = { source: string; text: string };
export type Source = {
  resourceId: string;
  index: number;
  title: string;
  location: string;
  chapter: string;
  quote: string;
};
export const conceptStatuses = ["Not Started", "Learning", "Mastered"] as const;
export const conceptKinds = ["concept", "definition", "formula", "example", "term"] as const;
export type Concept = {
  id: string;
  title: string;
  chapter: string;
  section: string;
  kind: typeof conceptKinds[number];
  detail: string;
  incomplete?: boolean;
  source: Source;
  related: string[];
  status: typeof conceptStatuses[number];
  updatedAt: string;
};
export type Material = {
  resourceId: string;
  status: "extracting" | "analyzing" | "ready" | "failed" | "extracted";
  progress: number;
  count: number;
  warnings: string[];
  error: string;
  updatedAt: string;
  embedded: boolean;
};
export type Turn = {
  id: string;
  conceptId: string;
  question: string;
  answer: string;
  additional?: string;
  sources: Source[];
  createdAt: string;
};
export type Lesson = {
  discussionId: string;
  source: Source;
  original: string;
  sentences: { english: string; chinese: string }[];
  vocabulary: { word: string; meaning: string; context: string; example: string }[];
  grammar: string[];
  simple: string;
  questions: string[];
};
export type AssistantView = {
  materials: Material[];
  concepts: Concept[];
  turns: Turn[];
  practice: PracticeView;
};

// Compact per-course summary for the dashboard. Full records stay behind course-scoped actions.
export type OverviewItem = {
  courseId: string;
  conceptId: string;
  title: string;
  status: typeof conceptStatuses[number];
  updatedAt: string;
  nextReview?: string;
  streak?: number;
  mistakes?: number;
  total?: number;
};
export type OverviewQuiz = {
  id: string;
  courseId: string;
  score: number;
  submittedAt: string;
  mode: "quiz" | "review";
  topics: string[];
  count: number;
};
export type AssistantOverview = {
  totals: { concepts: number; mastered: number; due: number; weak: number };
  due: OverviewItem[];
  weak: OverviewItem[];
  recent: OverviewItem[];
  lastQuiz: OverviewQuiz | null;
};
