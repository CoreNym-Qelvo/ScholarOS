import { strict as assert } from "node:assert";
import { test } from "node:test";
import { strToU8, zipSync } from "fflate";
import { extractPassages, relevantPassages, splitPassages } from "../src/server/extract";
import { querySchema } from "../src/lib/tutor";
import { emptyState } from "../src/lib/model";
import { checkAccess, provider, resultFor, turns } from "../src/server/ai";

test("TXT preserves paragraph references when splitting long passages", async () => {
  const rows = await extractPassages(strToU8(`  first \n\n${"x".repeat(1500)}\nthird`), "text/plain");
  assert.deepEqual(rows.map(item => item.source), ["Paragraph 1", "Paragraph 2", "Paragraph 2", "Paragraph 3"]);
  assert.equal(rows[0].text, "first");
});

test("DOCX retains adjacent formatted runs in their original paragraph", async () => {
  const bytes = zipSync({
    "word/document.xml": strToU8("<w:document><w:body><w:p><w:r><w:t>Read </w:t></w:r><w:r><w:t>more</w:t></w:r></w:p><w:p><w:r><w:t>0123</w:t></w:r></w:p></w:body></w:document>"),
    "word/styles.xml": strToU8("<w:p><w:r><w:t>ignored</w:t></w:r></w:p>"),
  });
  assert.deepEqual(await extractPassages(bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), [
    { source: "Paragraph 1", text: "Read more" }, { source: "Paragraph 2", text: "0123" },
  ]);
});

test("PPTX slide citations use deck order even after reordering slides", async () => {
  const bytes = zipSync({
    "ppt/presentation.xml": strToU8('<p:presentation><p:sldIdLst><p:sldId r:id="rId2"/><p:sldId r:id="rId1"/></p:sldIdLst></p:presentation>'),
    "ppt/_rels/presentation.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>'),
    "ppt/slides/slide1.xml": strToU8("<a:p><a:r><a:t>last</a:t></a:r></a:p>"),
    "ppt/slides/slide2.xml": strToU8("<a:p><a:r><a:t>first</a:t></a:r></a:p>"),
  });
  assert.deepEqual(await extractPassages(bytes, "application/vnd.openxmlformats-officedocument.presentationml.presentation"), [
    { source: "Slide 1", text: "first" }, { source: "Slide 2", text: "last" },
  ]);
});

test("retrieval includes relevant late paragraphs and samples broad queries", () => {
  const source = splitPassages(["1", "2", "3", "Velocity", "5", "6"]);
  assert.equal(relevantPassages(source, "What is velocity?", 1)[0].source, "Paragraph 4");
  assert.deepEqual(relevantPassages(source, "summary", 2).map(p => p.text), ["1", "6"]);
});

test("tutor queries have one source and a bounded prompt", () => {
  assert.ok(querySchema.safeParse({ prompt: "Help" }).success);
  assert.ok(!querySchema.safeParse({ prompt: " " }).success);
  assert.ok(!querySchema.safeParse({ prompt: "a".repeat(16001) }).success);
  assert.ok(!querySchema.safeParse({ prompt: "Help", noteId: crypto.randomUUID(), resourceId: crypto.randomUUID() }).success);
});

test("document consent and course membership are checked before processing", () => {
  const state = emptyState();
  const query = querySchema.parse({ prompt: "Help", noteId: crypto.randomUUID() });
  assert.throws(() => checkAccess(state, query), /Enable AI/);
  state.profile.aiEnabled = true;
  assert.throws(() => checkAccess(state, query), /document sharing/);
  state.profile.aiDocuments = true;
  assert.throws(() => checkAccess(state, query), /unavailable/);
  const id = crypto.randomUUID();
  state.conversations.push({ id, courseId: crypto.randomUUID(), title: "Physics", createdAt: "", updatedAt: "" });
  assert.throws(() => checkAccess(state, { ...query, noteId: "", conversationId: id }), /unavailable/);
});

test("citations are renumbered by location in order of use", () => {
  const query = querySchema.parse({ prompt: "Summarize", noteId: crypto.randomUUID() });
  const context = { title: "Geometry", passages: [
    { source: "Paragraph 4", text: "triangle" }, { source: "Paragraph 5", text: "circle" },
    { source: "Paragraph 5", text: "radius" },
  ] };
  const result = resultFor(query, context, { text: "Circle [2], radius [3], triangle [1]", tokens: 10 }, "test", false);
  assert.deepEqual(result.citations, [
    { noteId: query.noteId, location: "Paragraph 5", title: "Geometry" },
    { noteId: query.noteId, location: "Paragraph 4", title: "Geometry" },
  ]);
  assert.equal(result.content, "Circle [1], radius [1], triangle [2]");
});

test("document answers without reliable passage numbers do not return model text", () => {
  const query = querySchema.parse({ prompt: "Explain", resourceId: crypto.randomUUID() });
  const context = { title: "Geometry", passages: [{ source: "Page 9", text: "triangle" }] };
  for (const text of ["[1]", "unsupported", "unsupported [0]", "unsupported [1] [99]", "unsupported [1](https://example.invalid)"]) {
    const result = resultFor(query, context, { text, tokens: 15 }, "test", false);
    assert.deepEqual(result.citations, []);
    assert.doesNotMatch(result.content, /unsupported/);
    assert.match(result.content, /couldn't verify/);
    assert.equal(result.tokens, 15);
  }
  const valid = resultFor(query, context, { text: "triangle [1] (three sides)", tokens: 3 }, "test", false);
  assert.equal(valid.content, "triangle [1] (three sides)");
  assert.deepEqual(valid.citations, [{ resourceId: query.resourceId, location: "Page 9", title: "Geometry" }]);
  const chinese = resultFor(query, context, { text: "unsupported", tokens: 3 }, "test", true);
  assert.match(chinese.content, /无法/);
});

test("ordinary chat preserves numerical expressions without inventing sources", () => {
  const query = querySchema.parse({ prompt: "Example" });
  const text = "Use array[2] to read the third element.";
  const result = resultFor(query, { title: "", passages: [] }, { text, tokens: 5 }, "test", false);
  assert.equal(result.content, text);
  assert.deepEqual(result.citations, []);
});

test("a previous document response is omitted if sharing is off or the source changes", () => {
  const state = emptyState();
  const noteId = crypto.randomUUID();
  const conversationId = crypto.randomUUID();
  state.messages.push({
    id: crypto.randomUUID(), conversationId, materialId: noteId, content: "study material", role: "assistant",
    model: "test", citations: [], tokens: 1, createdAt: "", updatedAt: "",
  });
  const query = querySchema.parse({ prompt: "summary", noteId, conversationId });
  const context = { title: "", passages: [] };
  assert.equal(turns(state, query, context).length, 2);
  state.profile.aiDocuments = true;
  assert.equal(turns(state, query, context).length, 3);
  assert.equal(turns(state, { ...query, noteId: "" }, context).length, 2);
});

test("streamed chunks and usage are parsed across split network packets", async t => {
  const env = { AI_API_KEY: "unit-test", AI_MODEL: "local-test", AI_BASE_URL: "https://example.invalid" };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous == null) delete process.env[key]; else process.env[key] = previous; });
  }
  t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
    start(controller) {
      for (const frame of [
        'data: {"choices":[{"delta":{"content":"Stu',
        'dy"}}]}\n\ndata: {"choices":[{"delta":{"content":" time"}}]}\n\n',
        'data: {"usage":{"total_tokens":30}}\n\ndata: [DONE]\n\n',
      ]) controller.enqueue(strToU8(frame));
      controller.close();
    },
  })));
  const chunks: string[] = [];
  const result = await provider(new AbortController().signal).chat([], chunk => chunks.push(chunk));
  assert.deepEqual(chunks, ["Study", " time"]);
  assert.deepEqual(result, { text: "Study time", tokens: 30 });
});
