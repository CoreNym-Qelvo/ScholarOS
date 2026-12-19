import { expect, test } from "@playwright/test";
import { once } from "node:events";
import { createServer } from "node:http";
import { addDays, today } from "../../src/lib/dates";
import { enterAsGuest } from "./guest";

test("graduation center tracks a cohort, completion evidence, reminders and a consented AI roadmap", async ({ page }, info) => {
  page.setDefaultTimeout(12000);
  const requests: Record<string, unknown>[] = [];
  const port = Number(process.env.OSSD_E2E_PORT || 3218);
  const provider = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const input = JSON.parse(body).messages.find((item: { role: string }) => item.role === "user");
    requests.push(JSON.parse(input.content));
    const content = JSON.stringify({
      summary: "Finish the remaining compulsory credits.",
      steps: [{
        title: "Check your English plan", action: "Compare your plan with the remaining English requirements.",
        requirement: "English", courseCodes: ["ENG4U"],
      }],
      questionsForSchool: ["Which planned courses does the school accept?"],
    });
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`);
  });
  provider.listen(port + 1, "127.0.0.1");
  await once(provider, "listening");

  try {
    await enterAsGuest(page);
    const expectedGraduation = addDays(today("Asia/Shanghai"), 10);
    const profile = await page.request.patch("/api/profile", {
      data: { expectedGraduation, name: "Private student name" },
    });
    expect(profile.ok()).toBe(true);
    expect((await page.request.post("/api/courses/import", {
      data: { text: "ENG4U,90,1" },
    })).ok()).toBe(true);
    expect((await page.request.post("/api/semester-plan", {
      data: { semesters: [
        { targetCredits: 1, courses: [{ kind: "new", code: "MHF4U", name: "Advanced Functions", credits: 1 }] },
        ...Array.from({ length: 3 }, () => ({ targetCredits: 0, courses: [] })),
      ] },
    })).ok()).toBe(true);
    const blocked = await page.request.post("/api/graduation/advice", { data: {} });
    expect(blocked.status()).toBe(403);
    await page.goto("/graduation");
    await expect(page.getByRole("heading", { name: "Graduation Center" })).toBeVisible();
    await page.getByLabel("Graduation pathway").selectOption("on-2024");
    await expect(page.getByLabel("Graduation pathway")).toHaveValue("on-2024");
    await expect(page.getByRole("button", { name: "Financial literacy requirement", exact: true })).toHaveCount(0);
    await expect(page.locator(".acad-metrics").getByText("1 / 30", { exact: true })).toBeVisible();
    const check = page.getByRole("region", { name: "Graduation check" });
    await expect(check).toContainText("within 30 days");
    const community = page.getByRole("button", { name: "40 hours of community involvement", exact: true });
    await community.last().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Approved community involvement hours").fill("24.5");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("24.5 / 40 hours")).toBeVisible();
    await community.last().click();
    await dialog.getByLabel("Approved community involvement hours").fill("40");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(check.getByRole("button", { name: "40 hours of community involvement" })).toHaveCount(0);

    await page.getByRole("button", { name: "Literacy requirement", exact: true }).last().click();
    await dialog.getByLabel("Literacy route").selectOption("OSSLT");
    await dialog.getByRole("combobox", { name: "Status", exact: true }).selectOption("Completed");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("OSSLT", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "2 online learning credits or exemption", exact: true }).last().click();
    await dialog.getByLabel("School has recorded an opt-out or exemption").check();
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Opt-out or exemption recorded")).toBeVisible();

    await page.getByRole("button", { name: "Notifications", exact: true }).click();
    await expect(page.getByRole("link", { name: /Review graduation requirements/ })).toBeVisible();
    await page.getByRole("link", { name: /Review graduation requirements/ }).click();
    await page.getByRole("link", { name: "Enable graduation data sharing" }).click();
    await page.getByLabel("Allow questions to be sent to the AI provider").check();
    await page.getByLabel("Share grades, graduation progress and semester plans with the AI Graduation Advisor").check();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Settings saved.")).toBeVisible();
    await page.goto("/graduation");
    await page.getByRole("button", { name: "Generate roadmap" }).click();
    await expect(page.getByText("Check your English plan")).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0].courses).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "ENG4U", gradebookGrade: 90, credits: 1, status: "Completed" }),
    ]));
    expect(requests[0].semesters).toEqual(expect.arrayContaining([{ semester: 1, courseCodes: ["MHF4U"] }]));
    expect(JSON.stringify(requests[0])).not.toContain("Private student name");
    expect(JSON.stringify(requests[0])).not.toContain("Financial literacy requirement");
    await page.setViewportSize({ width: 360, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await page.screenshot({ path: info.outputPath("graduation-center-mobile.png"), fullPage: true });
  } finally {
    await page.request.post("/api/auth/delete", { timeout: 5000 }).catch(() => {});
    provider.closeAllConnections();
    await new Promise<void>(resolve => provider.close(() => resolve()));
  }
});
