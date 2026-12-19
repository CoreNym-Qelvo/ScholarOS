export type GraduationAdvice = {
  generatedAt: string;
  summary: string;
  steps: Array<{ title: string; action: string; requirement: string | null; courseCodes: string[] }>;
  questionsForSchool: string[];
};
