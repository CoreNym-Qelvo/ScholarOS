import { createHash } from "node:crypto";
import { z } from "zod";
import type { Concept, Lesson, Source, Turn } from "@/lib/assistant";
import { searchChunks, searchDocumentEmbeddings } from "./chunks";
import { relevantPassages } from "./extract";
import { HttpError } from "./http";
import type { Document, Scope } from "./learning-store";
import { missing } from "./mutations";
import { translator, type Locale, type StudyAI } from "./study-ai";

export const selection = z.object({
  resourceId: z.uuid(), index: z.int().nonnegative(), text: z.string().min(1).max(1200).refine(v => !!v.trim()),
});
export const questionSchema = z.object({
  conceptId: z.string().max(64).default(""), question: z.string().trim().min(1).max(4000),
  language: z.enum(["zh","en"]), source: selection.optional(),
});
type Selection = z.infer<typeof selection>;
type Question = z.infer<typeof questionSchema>;
type Textbook = Document & { title: string };
const text = (max: number) => z.string().trim().min(1).max(max);

function source(doc: Textbook, index: number, quote: string): Source {
  const section = doc.concepts.findLast(c => c.source.index <= index);
  return {
    resourceId:doc.info.resourceId, index, title:doc.title, location:doc.passages[index].source,
    chapter:section?.chapter ?? "", quote,
  };
}

export function selectedSource(files: Textbook[], item: Selection) {
  const doc = files.find(d => d.info.resourceId === item.resourceId);
  if (!doc?.passages[item.index]?.text.includes(item.text)) throw missing();
  return source(doc, item.index, item.text);
}

const lessonSchema = z.object({
  translations: z.array(text(2400)).min(1),
  vocabulary: z.array(z.object({
    word:text(120), meaning:text(400), context:text(1000), example:z.string().max(500).default(""),
  })).min(1).max(40),
  grammar:z.array(text(1600)).min(1).max(20),
  simple:text(4000), questions:z.array(text(600)).min(1).max(3),
});

export async function explain(ai: StudyAI, ref: Source, language: Locale): Promise<Lesson> {
  const original = ref.quote;
  const sentences = Array.from(new Intl.Segmenter("en",{ granularity:"sentence" }).segment(original),
    item => item.segment.trim()).filter(Boolean);
  const t = translator(language);
  if (!/[a-z]/i.test(original)) throw new HttpError(422, t("Select an English passage.", "请选择英文原文。"));
  const response = await ai.generate(`TASK: beginner
Help a beginner understand this English passage. Return JSON {"translations":["..."],"vocabulary":[{"word":"...","meaning":"...","context":"...","example":"..."}],"grammar":["..."],"simple":"...","questions":["..."]}.
Give one faithful Simplified Chinese translation per sentence, in order. Choose key words or phrases copied from this text. Give their Chinese meanings, meaning in context and optionally a simple English example.
Explain important grammar with specific examples from the passage, including tense, voice and clause structure where applicable. Restate the concept in very simple English in simple. Ask 1 to 3 short comprehension questions.
Use ${t("English","Simplified Chinese")} for context, grammar and questions. Avoid adding unrelated knowledge.`, { sentences }, undefined, "translation");
  const parsed = lessonSchema.safeParse(response);
  if (!parsed.success || parsed.data.translations.length !== sentences.length ||
    parsed.data.vocabulary.some(item => !original.toLowerCase().includes(item.word.toLowerCase()))) throw ai.invalid();
  const { translations, ...details } = parsed.data;
  return {
    ...details, source:ref, original,
    discussionId: passageId({ resourceId:ref.resourceId, index:ref.index, text:ref.quote }),
    sentences:sentences.map((english,i) => ({ english, chinese:translations[i] })),
  };
}

// Passage follow-ups have their own thread, separate from general course questions.
export function passageId(source: Selection) {
  return `passage:${createHash("sha256").update(JSON.stringify([source.resourceId,source.index,source.text])).digest("hex")}`;
}
export function discussionId(query: Pick<Question,"source" | "conceptId">) {
  return query.source ? passageId(query.source) : query.conceptId;
}

async function retrieve(
  scope: Scope, ai: StudyAI, files: Textbook[], query: Question, concept: Concept | undefined, history: Turn[],
) {
  const refs = new Map<string, Source>();
  function add(doc: Textbook, index: number) {
    if (index < 0 || !doc.passages[index] || refs.size >= 12) return;
    const key = `${doc.info.resourceId}:${index}`;
    if (!refs.has(key)) refs.set(key,source(doc,index,doc.passages[index].text));
  }
  function anchor(ref: Source) {
    const doc = files.find(d => d.info.resourceId === ref.resourceId);
    if (doc?.passages[ref.index]?.text.includes(ref.quote)) add(doc,ref.index);
  }
  if (query.source) anchor(selectedSource(files, query.source));
  if (concept) anchor(concept.source);
  for (const ref of history.at(-1)?.sources.slice(0,2) ?? []) anchor(ref);
  const search = `${query.question} ${concept?.title ?? ""} ${query.source?.text ?? ""}`;
  const indexed = files.filter(f => f.info.embedded);
  if (indexed.length) {
    try {
      const embedding = await ai.embed([search.slice(0,3000)]);
      const [vector] = embedding.vectors;
      const matches = await Promise.all(indexed.map(async doc => ({
        doc, rows: embedding.legacy
          ? await searchChunks(scope.user, doc.info.resourceId, vector, 4)
          : await searchDocumentEmbeddings(scope.user, doc.info.resourceId, vector, embedding.model, embedding.dimensions, 4),
      })));
      for (let i = 0; i < 4 && refs.size < 7; i++) {
        for (const { doc, rows } of matches) {
          if (refs.size >= 7) break;
          const row = rows[i];
          if (row) add(doc, doc.passages.findIndex(p => p.source === row.source && p.text === row.text));
        }
      }
    } catch (error) {
      if (error instanceof HttpError && error.status === 403) throw error;
      // Semantic search is optional; fall back to the persisted original text.
    }
  }
  const all = files.flatMap(doc => doc.passages.map((passage,index) => ({ ...passage,doc,index })));
  for (const passage of relevantPassages(all, search, 12)) add(passage.doc,passage.index);
  return [...refs.values()];
}

const responseSchema = z.object({
  answer:z.string().trim().max(12000),
  evidence:z.array(z.object({ index:z.int().nonnegative(), quote:text(1200).min(2) })).max(12),
  additional:z.string().trim().max(4000).optional(),
});
export async function ask(
  scope: Scope, ai: StudyAI, files: Textbook[], query: Question, concept: Concept | undefined, turns: Turn[],
): Promise<Turn> {
  const t = translator(query.language);
  const conceptId = discussionId(query);
  const history = turns.filter(turn => turn.conceptId === conceptId && turn.sources.length &&
    turn.sources.every(ref => files.some(file => file.info.resourceId === ref.resourceId &&
      file.passages[ref.index]?.text.includes(ref.quote)))).slice(-4);
  const refs = await retrieve(scope,ai,files,query,concept,history);
  const turn: Turn = {
    id:crypto.randomUUID(), conceptId, createdAt:new Date().toISOString(), question:query.question, sources:[],
    answer:t("I couldn't find enough information in this course's materials to answer that. Try another passage or a more specific question.",
      "这门课的资料中没有找到足够的依据。请换一段原文，或把问题问得更具体一些。"),
  };
  if (!refs.length) return turn;
  const reply = await ai.generate(`TASK: ask
Answer the student's question in ${t("English","Simplified Chinese")}, focusing on the selected concept or text. Use history for context only.
Return JSON {"answer":"...","evidence":[{"index":0,"quote":"..."}],"additional":""}.
Use only the supplied excerpts for the answer. For each claim, give a supporting excerpt index and exact relevant quote. Do not put references, file names, page numbers, links or bibliography inside the answer. They will be attached automatically.
If the material does not contain the answer, return an empty answer and empty evidence. Optionally put clearly distinct general tutoring guidance in additional only. Do not write a submission for graded work.`, {
    question:query.question, concept:concept?.title, selected:query.source?.text,
    history:history.map(h => ({ question:h.question.slice(0,1000), answer:h.answer.slice(0,1800) })),
    excerpts:refs.map((ref,index) => ({ index, text:ref.quote })),
  }, undefined, "general_chat");
  const parsed = responseSchema.safeParse(reply);
  if (!parsed.success) throw ai.invalid();
  const { answer, evidence, additional } = parsed.data;
  const unsafe = (v:string) => /\[[\d,\s]+\]|\]\(|https?:\/\/|\b(?:page|slide|paragraph)\s*\d+\b|第\s*\d+\s*[页段]/i.test(v);
  if (!answer || unsafe(answer) || !evidence.length || evidence.some(e => !refs[e.index]?.quote.includes(e.quote))) return turn;
  turn.answer = answer;
  turn.sources = evidence.map(({ index, quote }) => ({ ...refs[index], quote }));
  if (additional && !unsafe(additional)) turn.additional = additional;
  return turn;
}
