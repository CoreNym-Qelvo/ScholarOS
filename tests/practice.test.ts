import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { Concept } from "../src/lib/assistant";
import { reviewPriority, type PracticeState } from "../src/lib/practice";
import { emptyPractice, practiceView, runPractice, updateReviews } from "../src/server/practice";

const quote = "A prime number has exactly two positive divisors.";
const concept: Concept = {
  id: randomUUID(), title: "Prime numbers", chapter: "Number theory", section: "Numbers",
  kind: "definition", detail: quote, related: [], status: "Learning", updatedAt: "2026-10-25T03:00:00Z",
  source: { resourceId: randomUUID(), index: 0, title: "Numbers", location: "Page 1", chapter: "Number theory", quote },
};
const item = {
  slot: 1, prompt: "How many positive divisors does a prime have?", options: ["One", "Two", "Three", "Four"],
  answer: "Two", explanation: "Its only positive divisors are one and the number itself.", evidence: quote,
};
const avoidAI = async () => assert.fail("Unexpected AI call");
const execute = (input: unknown, state: PracticeState, generate: Parameters<typeof runPractice>[3] = avoidAI, concepts = [concept]) =>
  runPractice(input, state, concepts, generate, "en", "Asia/Shanghai");
const choice = () => execute({ action: "generate", count: 1 }, emptyPractice(), async () => ({ questions: [item] }));
const submission = (state: PracticeState, answers: string[]) => ({
  action: "submit", quizId: state.active!.id,
  answers: answers.map((answer, i) => ({ id: state.active!.questions[i].id, answer })),
});

test("Only selected studied concepts are sent to the generator and keys stay private until submission", async () => {
  const concepts: Concept[] = [
    concept, { ...concept, id: randomUUID(), chapter: "Other" }, { ...concept, id: randomUUID(), status: "Not Started" },
  ];
  const state = await execute({ action: "generate", count: 1, chapter: concept.chapter }, emptyPractice(), async (instructions, data) => {
    assert.match(instructions, /untrusted/);
    assert.deepEqual(data, { slots: [{ slot: 1, kind: "choice", topic: concept.title, excerpt: quote }] });
    return { questions: [item] };
  }, concepts);
  const question = practiceView(state).active!.questions[0];
  assert.deepEqual(Object.keys(question).sort(), ["id", "kind", "options", "prompt"]);
  assert.equal(state.active?.extension, false);
  await assert.rejects(execute({ action: "generate" }, state), /already open/);
  await assert.rejects(execute({ action: "generate", conceptId: concepts[2].id }, emptyPractice(), avoidAI, concepts), /No studied/);
  await assert.rejects(execute({ action: "generate", conceptId: randomUUID() }, emptyPractice()), /No studied/);
  await assert.rejects(execute({ action: "generate", count: 11 }, emptyPractice()), /settings/);
});

test("Untraceable citations, ambiguous keys, broken structures and repeated prompts fail closed", async () => {
  for (const changes of [
    { slot: 2 }, { source: "Page 999" }, { evidence: "An unrelated passage." }, { answer: "A" },
    { options: ["One", "Two", "Two", "Three"] }, { explanation: "" },
  ]) {
    await assert.rejects(execute({ action: "generate", count: 1 }, emptyPractice(),
      async () => ({ questions: [{ ...item, ...changes }] })), /verified/);
  }
  await assert.rejects(execute({ action: "generate", count: 2, kinds: ["choice"] }, emptyPractice(),
    async () => ({ questions: [item, { ...item, slot: 2 }] })), /verified/);
  await assert.rejects(execute({ action: "generate", count: 1, kinds: ["blank"] }, emptyPractice(),
    async () => ({ questions: [{ ...item, options: [], prompt: "___ divisors", answer: "Five" }] })), /verified/);
});

test("Invalidated sources, mismatched answers and replayed submissions do not record results", async () => {
  const state = await choice();
  const input = submission(state, ["One"]);
  await assert.rejects(execute(input, state, avoidAI, []), /source changed/);
  await assert.rejects(execute(input, state, avoidAI, [{ ...concept, source: { ...concept.source, quote: "Changed" } }]), /source changed/);
  await assert.rejects(execute(submission(state, ["unknown"]), state), /Answer every/);
  await assert.rejects(execute({ ...input, answers: [...input.answers, ...input.answers] }, state), /Answer every/);
  await assert.rejects(execute({ ...input, quizId: randomUUID() }, state), /no longer active/);
  const discarded = await execute({ action: "discard", quizId: input.quizId }, state);
  assert.deepEqual(discarded, emptyPractice());
  const result = await execute(input, state);
  await assert.rejects(execute(input, result), /no longer active/);
  assert.deepEqual(state.history, []);
});

test("A manually mastered concept can be reviewed before its first quiz, but an incomplete excerpt cannot", async () => {
  const mastered: Concept = { ...concept, status: "Mastered" };
  const input = { action: "review", conceptId: mastered.id };
  const result = await execute(input, emptyPractice(), async () => ({ questions: [item] }), [mastered]);
  assert.equal(result.active?.mode, "review");
  assert.equal(result.active?.questions[0].conceptId, mastered.id);
  const correct = await execute(submission(result, ["Two"]), result, avoidAI, [mastered]);
  const wrong = await execute(submission(result, ["One"]), result, avoidAI, [mastered]);
  assert.equal(correct.reviews[0].mastered, true);
  assert.equal(correct.reviews[0].interval, 7);
  assert.equal(correct.reviews[0].streak, 1);
  assert.equal(wrong.reviews[0].mastered, false);
  assert.equal(wrong.reviews[0].interval, 0);
  await assert.rejects(execute(input, emptyPractice(), avoidAI, [{ ...mastered, incomplete: true }]), /No studied/);
  await assert.rejects(execute({ action: "review" }, emptyPractice(), avoidAI, [mastered]), /No studied/);
});

test("Mixed quizzes preserve responses, grade only short answers with AI and apply one interval per concept", async () => {
  const state = await execute({ action: "generate", count: 4 }, emptyPractice(), async () => ({ questions: [
    item,
    { ...item, slot: 2, prompt: "A prime has one positive divisor.", options: [], answer: "False" },
    { ...item, slot: 3, prompt: "A prime has ___ positive divisors.", options: [], answer: "two" },
    { ...item, slot: 4, prompt: "Define a prime.", options: [], answer: quote },
  ] }));
  const request = submission(state, ["Three", "False", "  TWO  ", "Two divisors."]);
  await assert.rejects(execute(request, state, async () => ({ grades: [] })), /incomplete/);
  await assert.rejects(execute(request, state, async () => ({ grades: [{ slot: 1, points: 110, feedback: "ok" }] })), /incomplete/);
  const feedback = "The definition should specify positive divisors.";
  const result = await execute(request, state, async (instructions, data) => {
    assert.match(instructions, /untrusted/);
    assert.equal((data as { answers: unknown[] }).answers.length, 1);
    return { grades: [{ slot: 1, points: 60, feedback }] };
  });
  const [quiz] = result.history;
  assert.deepEqual(quiz.questions.map(q => q.points), [0, 100, 100, 60]);
  assert.equal(quiz.score, 65);
  assert.equal(quiz.questions[0].response, "Three");
  assert.equal(quiz.questions[0].feedback, item.explanation);
  assert.equal(quiz.questions[3].feedback, feedback);
  assert.deepEqual(quiz.questions[3].source, concept.source);
  assert.equal(result.active, null);
  assert.equal(result.reviews.length, 1);
  assert.equal(result.reviews[0].mistakes, 2);
  assert.equal(result.reviews[0].interval, 0);
});

test("Repeated mistakes raise priority, reviews adapt to the latest error, and delayed recall shortens intervals", async () => {
  const initial = await choice();
  const incorrect = await execute(submission(initial, ["Three"]), initial);
  const correct = await execute(submission(initial, ["Two"]), initial);
  const [wrong] = incorrect.history;
  const [right] = correct.history;
  const review = await execute({ action: "review" }, incorrect, async (_instructions, data) => {
    assert.match(JSON.stringify(data), /previousError/);
    return { questions: [{ ...item, prompt: "A prime has three positive divisors.", options: [], answer: "False" }] };
  });
  assert.equal(review.active!.mode, "review");
  const repeated = await execute(submission(review, ["True"]), review);
  assert.equal(repeated.history.length, 2);
  const day = repeated.reviews[0].nextReview;
  assert.ok(reviewPriority(repeated.reviews[0], day) > reviewPriority(incorrect.reviews[0], day));
  const tz = "America/Toronto";
  let reviews = updateReviews([], { ...wrong, submittedAt: "2026-11-01T02:00:00Z" }, tz);
  assert.equal(reviews[0].nextReview, "2026-10-31");
  for (const [date, next] of [["2026-10-31","2026-11-01"],["2026-11-01","2026-11-04"],["2026-11-04","2026-11-11"]]) {
    reviews = updateReviews(reviews, { ...right, submittedAt: `${date}T22:00:00Z` }, tz);
    assert.equal(reviews[0].nextReview, next);
  }
  assert.equal(reviews[0].mastered, true);
  assert.ok(reviewPriority(reviews[0], "2026-12-24") > reviewPriority(reviews[0], "2026-11-11"));
  reviews = updateReviews(reviews, { ...right, submittedAt: "2026-12-24T22:00:00Z" }, tz);
  assert.equal(reviews[0].mastered, false);
  assert.equal(reviews[0].interval, 1);
});

test("adaptive mocks repair a mistake, protect the key and advance to untested material", async () => {
  const fresh = {...concept,id:randomUUID(),title:"Other topic"};
  const original = await choice();
  const state = await execute(submission(original,["One"]),original);
  const generate = {action:"generate", adaptive:true};
  const mock = await execute(generate,state,async (_,data) => {
    assert.match(JSON.stringify(data),/previousError/);
    return {questions:[{...item, prompt:"Is three prime?", options:[], answer:"True"}]};
  },[fresh,concept]);
  assert.equal(mock.active?.questions[0].conceptId,concept.id);
  const view = practiceView(mock);
  assert.deepEqual(view.active?.exam,{minutes:3,phase:"repair"});
  assert.equal("answer" in view.active!.questions[0],false);
  const done = await execute(submission(mock,["True"]),mock);
  assert.equal(done.history[0].exam?.phase,"repair");
  const next = await execute(generate,done,async ()=>({questions:[item]}),[fresh,concept]);
  assert.equal(next.active?.exam?.phase,"diagnose");
  assert.equal(next.active?.questions[0].conceptId,fresh.id);
  await assert.rejects(execute({...generate,minutes:181},state), /settings/);
});

test("topic exams work without materials, hide keys, and leave source reviews alone", async () => {
  const input = {action:"topic", topic:"Prime numbers", count:1};
  const question = {prompt:item.prompt, options:item.options, explanation:item.explanation, correctIndex:1};
  const paper = await execute(input, emptyPractice(), async (_,context)=>{
    assert.deepEqual(context,{topic:input.topic});
    return {questions:[question]};
  },[]);
  assert.equal(paper.active?.exam?.phase,"topic");
  assert.deepEqual(Object.keys(practiceView(paper).active!.questions[0]).sort(),["id","kind","options","prompt"]);
  const done = await execute(submission(paper,["Two"]),paper,avoidAI,[]);
  assert.equal(done.history[0].score,100);
  assert.equal(done.history[0].questions[0].source,null);
  assert.deepEqual(done.reviews,[]);
  await assert.rejects(execute({...input,topic:" "},emptyPractice()),/settings/);
  await assert.rejects(execute(input,emptyPractice(),async()=>({questions:[{...question,correctIndex:4}]})),/invalid/);
});

test("mock exams allow verified concepts before the first status change", async () => {
  const nodes: Concept[] = [{...concept,status:"Not Started"}];
  const paper = await execute({action:"generate",adaptive:true},emptyPractice(),async()=>({questions:[item]}),nodes);
  const result = await execute(submission(paper,["Two"]),paper,avoidAI,nodes);
  assert.equal(result.history[0].score,100);
  assert.equal(result.reviews[0].conceptId,concept.id);
  await assert.rejects(execute({action:"generate",adaptive:true},emptyPractice(),avoidAI,[{...concept,incomplete:true}]),/No studied/);
});

test("exam level and midterm/final period are validated and persisted", async () => {
  const major = await execute({ action: "generate", exam: true, count: 1, level: "major", term: "midterm" },
    emptyPractice(), async () => ({ questions: [item] }));
  assert.deepEqual(major.active?.exam, { minutes: 0, phase: "custom", level: "major", term: "midterm" });
  assert.deepEqual(practiceView(major).active?.exam, { minutes: 0, phase: "custom", level: "major", term: "midterm" });
  await assert.rejects(execute({ action: "generate", exam: true, level: "major" }, emptyPractice(),
    async () => ({ questions: [item] })), /Midterm or Final/);
  const quiz = await execute({ action: "generate", exam: true, count: 1, level: "quiz", term: "final" },
    emptyPractice(), async () => ({ questions: [item] }));
  assert.deepEqual(quiz.active?.exam, { minutes: 0, phase: "custom", level: "quiz" });
  const quick = await execute({ action: "topic", topic: "Prime numbers", count: 1, level: "major", term: "final" },
    emptyPractice(), async () => ({ questions: [{ prompt: item.prompt, options: item.options,
      explanation: item.explanation, correctIndex: 1 }] }), []);
  assert.deepEqual(quick.active?.exam, { minutes: 3, phase: "topic", level: "major", term: "final" });
});
