import { expect, test, type Page } from "@playwright/test";
import { once } from "node:events";
import { enterAsGuest } from "./guest";
import { createServer } from "node:http";
import type { AssistantView } from "../../src/lib/assistant";

const quote = "A vector has both magnitude and direction.";
const translation = "一个向量有大小和方向。";
const question = "What defines a vector?";
const correct = "Magnitude and direction";
const wrong = "Magnitude alone";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const tab = (page: Page, name: string) => page.locator(".assistant-tabs").getByRole("button", { name, exact: true });

function providerResponse(body: string) {
  if (body.includes("original topic-based mock exam")) return { questions: [{
    prompt:"Which word is a verb?",options:["Run","Blue","Tall","Quiet"],correctIndex:0,explanation:"Run describes an action.",
  }] };
  if (body.includes("TASK: analyze")) return {
    concepts: [{
      index: 0, kind: "definition", title: "Vector", chapter: "", section: "", detail: quote, quote,
      related: [], incomplete: false,
    }], incomplete: false,
  };
  if (body.includes("TASK: ask")) return {
    answer: "A vector has direction.", evidence: [{ index: 0, quote }], additional: "Imagine a directed arrow.",
  };
  if (body.includes("TASK: beginner")) return {
    translations: [translation], vocabulary: [{ word: "vector", meaning: "向量", context: "数学向量", example: "A velocity vector." }],
    grammar: ["Simple present."], simple: "A vector has size and direction.", questions: ["Does it have direction?"],
  };
  if (body.includes("Write a high-school quiz")) {
    const review = body.includes("previousError");
    return { questions: [{
      slot: 1, prompt: review ? "A vector only has magnitude." : question,
      options: review ? [] : [wrong, "Direction alone", correct, "Neither"],
      answer: review ? "False" : correct, explanation: "Both properties are required.", evidence: quote,
    }] };
  }
  return {};
}

test("course files stay private until enabled and support grounded learning, a quiz and a mobile review", async ({ page }, info) => {
  const calls: string[] = [];
  const provider = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    calls.push(body);
    const unverified = calls.length === 1 && body.includes("TASK: analyze");
    const content = JSON.stringify(unverified ? { concepts: [], incomplete: true } : providerResponse(body));
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`);
  });
  provider.listen(Number(process.env.OSSD_E2E_PORT || 3218) + 1, "127.0.0.1");
  await once(provider, "listening");
  page.on("pageerror", error => expect.soft(error.message).toBe(""));
  try {
    await enterAsGuest(page);
    const addCourse = async (code: string, name: string) => {
      const result = await page.request.post("/api/courses", { data: { code, name } });
      expect(result.ok()).toBe(true);
      return (await result.json()).id as string;
    };
    const physics = await addCourse("SPH4U", "Physics");
    const english = await addCourse("ENG4U", "English");
    const load = async (courseId: string): Promise<AssistantView> =>
      (await page.request.post("/api/assistant/load", { data: { courseId } })).json();
    await page.goto(`/ai-learning?course=${physics}`);
    const course = page.getByRole("combobox", { name: "Course", exact: true });
    await expect(course).toHaveValue(physics);
    await page.locator(".assistant-files input[type=file]").setInputFiles([
      { name: "Lesson.txt", mimeType: "text/plain", buffer: Buffer.from(quote) },
      { name: "Outline.md", mimeType: "text/markdown", buffer: Buffer.from("# Physics\nA second document.") },
    ]);
    await expect(page.getByText("Text extracted", { exact: true })).toHaveCount(2);
    expect(calls).toHaveLength(0);
    await button(page, "Outline.md").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator(".assistant-passage")).toHaveText("# Physics");
    await button(page, "Next passage").click();
    await expect(dialog.locator(".assistant-passage")).toHaveText("A second document.");
    await button(page, "Close").click();
    await page.locator(".assistant-files article").filter({ hasText: "Outline.md" }).getByRole("button", { name: "Delete" }).click();
    await button(page, "Confirm").click();
    await expect(button(page, "Outline.md")).toHaveCount(0);
    await button(page, "Rename").click();
    await dialog.getByLabel("File name").fill("Physics.txt");
    await button(page, "Save").click();
    await expect(button(page, "Physics.txt")).toBeVisible();
    await course.selectOption(english);
    await expect(page.getByText("No course materials yet")).toBeVisible();
    expect((await load(english)).materials).toHaveLength(0);
    expect(calls).toHaveLength(0);

    expect((await page.request.patch("/api/profile", { data: { aiEnabled: true, aiDocuments: true } })).ok()).toBe(true);
    await page.goto(`/ai-learning?course=${physics}`);
    await button(page, "Analyze").click();
    await expect(page.locator(".assistant-files [role=alert]")).toContainText("No concepts could be verified.");
    await button(page, "Retry").click();
    await expect(page.getByText("Analyzed", { exact: true })).toBeVisible();
    expect(calls[0]).toContain(quote);
    await page.keyboard.press("Control+k");
    await page.getByRole("dialog").getByRole("searchbox").fill("magnitude");
    await page.locator(".search-list button").filter({hasText:"Vector"}).first().click();
    await expect(page).toHaveURL(/concept=/);
    await tab(page, "Knowledge tree").click();
    await expect(page.locator(".assistant-concept h2")).toHaveText("Vector");
    await page.getByRole("searchbox", { name: "Search concepts" }).fill("missing");
    await expect(page.getByText("No matching concepts")).toBeVisible();
    await page.getByRole("searchbox", { name: "Search concepts" }).fill("vec");
    await button(page, "Learning").click();
    await expect(button(page, "Learning")).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: info.outputPath("tree-desktop.png"), fullPage: true });
    await button(page, "Ask AI Tutor").click();
    await page.getByLabel("Question", { exact: true }).fill("Why is direction important for vectors?");
    await button(page, "Send").click();
    const answer = page.locator(".assistant-exchange .learn-message.assistant");
    await expect(answer).toContainText("A vector has direction.");
    await expect(answer).toContainText("Physics.txt");
    await expect(answer).toContainText("Paragraph 1");
    await expect(answer.locator(".assistant-extra")).toContainText("Additional explanation");
    await expect(answer.locator(".assistant-extra")).toContainText("Imagine a directed arrow.");
    await page.screenshot({ path: info.outputPath("tutor-desktop.png"), fullPage: true });
    await answer.locator(".assistant-citation").click();
    await expect(dialog.locator("mark")).toHaveText(quote);
    await dialog.getByRole("button", { name: "Beginner mode" }).click();
    await page.getByLabel("Text selection").selectOption("0");
    await expect(page.locator(".assistant-reader mark")).toHaveText(quote);
    await button(page, "中文").click();
    await button(page, "Explain selection").click();
    await expect(page.locator(".assistant-lesson")).toContainText(translation);
    await expect(page.locator(".assistant-lesson")).toContainText("Simple present.");
    await expect(page.locator(".assistant-reader .assistant-passage")).toHaveText(quote);
    await expect(button(page, "Regenerate")).toBeEnabled();
    await page.screenshot({ path: info.outputPath("beginner-desktop.png"), fullPage: true });
    await button(page, "Ask about vector").click();
    await expect(page.getByLabel("Question", { exact: true })).toHaveValue(/vector/);
    await button(page, "Send").click();
    await expect(page.locator(".assistant-followups")).toContainText("A vector has direction.");
    // Passage threads are stored server-side and shown again after a reload.
    await page.reload();
    await button(page, "Explain selection").click();
    await expect(page.locator(".assistant-followups")).toContainText("A vector has direction.");
    await tab(page, "Quiz center").click();
    await page.getByRole("spinbutton", { name: "Questions" }).fill("1");
    await button(page, "Generate quiz").click();
    await page.getByRole("radio", { name: wrong }).check();
    await button(page, "Submit answers").click();
    await expect(page.locator(".practice-score")).toHaveText("0%");
    await expect(page.locator(".practice-feedback")).toContainText(correct);
    await tab(page, "Exam prep").click();
    await expect(page.getByText("Exam outline", {exact:true})).toBeVisible();
    await expect(page.locator(".practice strong").filter({hasText:"Vector"}).first()).toBeVisible();
    await expect(button(page, "Generate mock exam")).toBeEnabled();
    await button(page,"Start adaptive mock").click();
    await expect(page.locator(".exam-nav")).toContainText("Remaining");
    await button(page,"Flag question 1").click();
    await expect(button(page,"Flag question 1")).toHaveAttribute("aria-pressed","true");
    await page.getByRole("radio",{name:"False"}).check();
    await page.reload();
    await expect(page.getByRole("radio",{name:"False"})).toBeChecked();
    await button(page,"Discard").click();
    await button(page,"Confirm").click();
    await page.getByRole("link",{name:/Schedule preparation/}).click();
    await expect(page.getByRole("dialog").getByLabel("Focus")).toHaveValue("exam");
    await expect(page.getByRole("dialog").getByLabel("Course")).toHaveValue(physics);
    // The dashboard summarizes saved learning data without calling the AI provider.
    await page.goto("/dashboard");
    const summary = page.locator(".ai-dash");
    await expect(summary).toBeVisible();
    await expect(summary.locator(".ai-dash-stats a").nth(0)).toContainText("1");
    await expect(summary.locator(".ai-dash-stats a").nth(1)).toContainText("1");
    await expect(summary).toContainText("Vector");
    await page.goto(`/ai-learning?course=${physics}&tab=mistakes`);
    await button(page, "Switch theme").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.setViewportSize({ width: 360, height: 800 });
    await tab(page, "Mistake book").click();
    await expect(page.locator(".practice-result")).toContainText(question);
    await expect(page.locator(".practice-result")).toContainText(wrong);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await page.screenshot({ path: info.outputPath("mistake-mobile.png"), fullPage: true });
    await tab(page, "Smart review").click();
    await button(page, "Start review (1)").click();
    await page.getByRole("radio", { name: "False" }).check();
    await button(page, "Submit answers").click();
    await expect(page.locator(".practice-score")).toHaveText("100%");
    const view = await load(physics);
    expect(view.practice.history).toHaveLength(2);
    expect(view.practice.reviews[0]).toMatchObject({ correct: 1, mistakes: 1, interval: 1 });
    expect((await load(english)).practice.history).toHaveLength(0);
    await tab(page,"Exam prep").click();
    await page.getByRole("spinbutton",{name:"Questions"}).fill("1");
    await button(page,"Generate mock exam").click();
    await page.getByRole("radio",{name:correct}).check();
    await button(page,"Submit answers").click();
    await expect(page.getByText("Results by concept")).toBeVisible();
    await expect(page.locator(".practice-score")).toHaveText("100%");
    await expect(page.getByText(/Apply what you know/)).toBeVisible();
    await page.goto(`/ai-learning?course=${physics}&tab=exam`);
    await button(page,"Quiz history").click();
    await expect(page.locator(".practice-attempt")).toHaveCount(1);
    await button(page, "简体中文").click();
    await tab(page, "知识树").click();
    await expect(page.locator(".assistant-concept")).toContainText("已掌握");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await page.screenshot({ path: info.outputPath("tree-mobile-zh.png"), fullPage: true });
    await tab(page, "初学者模式").click();
    await button(page, "讲解所选内容").click();
    await expect(page.locator(".assistant-lesson")).toContainText(translation);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await page.screenshot({ path: info.outputPath("beginner-mobile-zh.png"), fullPage: true });
    await tab(page, "课程资料").click();
    await button(page, "删除").click();
    await expect(dialog).toContainText("过往成绩和错题快照将保留");
    await button(page, "确认").click();
    await expect(page.getByText("这门课还没有资料")).toBeVisible();
    const removed = await load(physics);
    expect(removed.concepts).toHaveLength(0);
    expect(removed.materials).toHaveLength(0);
    expect(removed.practice.history).toHaveLength(3);

    await page.setViewportSize({width:1280,height:900});
    expect((await page.request.patch("/api/profile",{data:{locale:"en",aiEnabled:true,aiDocuments:false}})).ok()).toBe(true);
    await page.goto(`/ai-learning?course=${english}&tab=exam`);
    await expect(page.getByLabel("Exam topic")).toHaveValue(/English/);
    await expect(page.getByText("Exam outline",{exact:true})).toHaveCount(0);
    await page.getByLabel("Multiple choice count").fill("1");
    await button(page,"Start mock exam").click();
    await page.getByRole("radio",{name:"Run",exact:true}).check();
    await button(page,"Submit answers").click();
    await expect(page.locator(".practice-score")).toHaveText("100%");
    await expect(page.locator(".practice-feedback")).toContainText("Run describes an action.");
    const quick = await load(english);
    expect(quick.practice.history[0].exam?.phase).toBe("topic");
    expect(quick.practice.reviews).toEqual([]);
  } finally {
    provider.close();
    provider.closeAllConnections();
    await page.request.post("/api/auth/delete");
  }
});
