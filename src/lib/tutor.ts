import { z } from "zod";
import { profileSchema, type Message } from "./model";

export const modes = [
  "General Tutor", "Document Tutor", "Explain", "Vocabulary", "Quiz", "Summary",
  "Key points", "Flashcards", "Review notes", "Reading", "Writing feedback",
  "Grammar correction", "Vocabulary suggestions", "Sentence structure",
] as const;
export type Mode = typeof modes[number];
const id = z.uuid().or(z.literal("")).default("");
export const querySchema = z.object({
  prompt: z.string().trim().min(1).max(16000),
  mode: z.enum(modes).default("General Tutor"),
  courseId: id,
  conversationId: id,
  resourceId: id,
  noteId: id,
  language: profileSchema.shape.aiLanguage.optional(),
  persist: z.boolean().default(true),
}).refine(q => !(q.noteId && q.resourceId));

export type TutorQuery = z.input<typeof querySchema>;
export type TutorResult = Pick<Message, "content" | "citations" | "conversationId" | "tokens" | "model">;
