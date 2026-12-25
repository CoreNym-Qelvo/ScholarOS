import { expect, test, type Page } from "@playwright/test";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { enterAsGuest } from "./guest";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

function providerResponse(body: string) {
  if (!body.includes("original topic-based mock exam")) return {};
  const count = Number(/\bProduce exactly (\d+) distinct\b/.exec(body)?.[1] ?? 1);
  return {
    questions: Array.from({ length: count }, (_, index) => ({
      prompt: `Question ${index + 1}: Which quantity includes direction?`,
      options: ["Speed", "Velocity", "Time", "Mass"],
      correctIndex: 1,
      explanation: "Velocity includes both magnitude and direction.",
    })),
  };
}

test("mock exams show one question at a time, download PDFs and sync into GradePilot", async ({ page }) => {
  const provider = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const content = JSON.stringify(providerResponse(body));
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.end(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`);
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
    expect((await page.request.patch("/api/profile", { data: { aiEnabled: true } })).ok()).toBe(true);

    await page.goto(`/ai-learning?course=${physics}&tab=exam`);
    await page.getByLabel("Multiple choice count").fill("2");
    await page.getByRole("radio", { name: "Major exam", exact: true }).check();
    await page.getByRole("radio", { name: "Midterm", exact: true }).check();
    await button(page, "Start mock exam").click();
    await page.locator(".exam-question").waitFor();
    await expect(page.locator(".exam-question")).toHaveCount(1);
    await expect(page.getByText("Question 1 of 2", { exact: true })).toBeVisible();
    await page.locator(".exam-question input[type=radio]").first().check();
    await button(page, "Next question").click();
    await expect(page.locator(".exam-nav")).toContainText("Question 2 of 2");
    await expect(page.locator(".exam-question")).toHaveCount(1);
    await page.locator(".exam-question input[type=radio]").first().check();
    await button(page, "Submit answers").click();
    await expect(page.locator(".practice-score")).toBeVisible();

    const [report] = await Promise.all([
      page.waitForEvent("download"),
      button(page, "Download report PDF").click(),
    ]);
    expect(report.suggestedFilename()).toMatch(/^ScholarOS-SPH4U-midterm-\d{4}-\d{2}-\d{2}\.pdf$/);
    const reportBytes = await readFile(await report.path());
    expect(reportBytes.subarray(0, 5).toString()).toBe("%PDF-");

    await page.getByRole("combobox", { name: "Course", exact: true }).selectOption(english);
    await page.getByLabel("Multiple choice count").fill("1");
    await button(page, "Start mock exam").click();
    await page.locator(".exam-question").waitFor();
    await page.locator(".exam-question input[type=radio]").first().check();
    await button(page, "Submit answers").click();
    await expect(page.locator(".practice-score")).toBeVisible();

    await page.getByRole("combobox", { name: "Course", exact: true }).selectOption(physics);
    await expect(page.locator(".practice-back")).toHaveCount(0);
    await button(page, "All-subject report").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator(".report-summary")).toBeVisible();
    await expect(dialog).toContainText("Physics");
    await expect(dialog).toContainText("English");
    const [allReport] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name: "Download all-subject PDF", exact: true }).click(),
    ]);
    expect(allReport.suggestedFilename()).toMatch(/^ScholarOS-all-courses-all-\d{4}-\d{2}-\d{2}\.pdf$/);
    const allBytes = await readFile(await allReport.path());
    expect(allBytes.subarray(0, 5).toString()).toBe("%PDF-");

    await page.goto("/gradepilot/scores");
    await expect(page.getByRole("heading", { name: "All scores", exact: true })).toBeVisible();
    const physicsCard = page.locator(".gp-core-course").filter({ hasText: "Physics" });
    await expect(physicsCard).toContainText("AI mock exam");
    await expect(physicsCard).toContainText("Midterm");
    await expect(physicsCard).toContainText("Not synced");
    await button(page, "Sync from OSSD Hub").click();
    const syncDialog = page.getByRole("dialog");
    const mockRow = syncDialog.locator(".gp-sync-row").filter({ hasText: "AI mock exam" }).filter({ hasText: "Midterm" });
    await expect(mockRow).toBeVisible();
    await expect(mockRow.locator("input[type=checkbox]")).toBeChecked();
    await syncDialog.getByRole("button", { name: "Sync selected", exact: true }).click();
    await expect(syncDialog).toBeHidden();
    await expect(physicsCard).toContainText("In GradePilot");
    await expect(physicsCard.getByText("Not synced", { exact: true })).toHaveCount(0);
  } finally {
    provider.close();
    provider.closeAllConnections();
    await page.request.post("/api/auth/delete");
  }
});
