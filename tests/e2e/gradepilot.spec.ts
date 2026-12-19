import { expect, test, type Page } from "@playwright/test";
import { once } from "node:events";
import { createServer } from "node:http";

function providerAnswer(snapshot: any) {
  const courses = Array.isArray(snapshot.courses) ? snapshot.courses : [];
  const gradedCourses = courses.filter((course: any) => course.assessments.some((assessment: any) => assessment.status === "graded" && assessment.score !== null));
  const firstCourse = gradedCourses[0] ?? courses[0];
  const firstAssessment = firstCourse?.assessments?.find((assessment: any) => assessment.status === "graded" && assessment.score !== null) ?? firstCourse?.assessments?.[0];
  const graded = gradedCourses.flatMap((course: any) => course.assessments
    .filter((assessment: any) => assessment.status === "graded" && assessment.score !== null)
    .map((assessment: any) => ({ course, assessment, percentage: assessment.score / assessment.maxScore * 100 })));
  const weakest = [...graded].sort((left, right) => left.percentage - right.percentage)[0];
  const strongest = [...graded].sort((left, right) => right.percentage - left.percentage)[0];
  return {
    overallPerformance: `GradePilot currently has ${gradedCourses.length} courses with graded work. This narrative is based only on the supplied snapshot and is conditional on future performance.`,
    courseAnalyses: gradedCourses.map((course: any) => ({
      courseId: course.id,
      trend: course.summary.trend.direction === "up" ? "improving" : course.summary.trend.direction === "down" ? "declining"
        : course.summary.trend.direction === "stable" ? "stable" : "insufficient",
      analysis: `${course.name} has ${course.assessments.filter((assessment: any) => assessment.status === "graded").length} graded assessments, with pending or unassigned weight shown separately.`,
      assessmentIds: course.assessments.filter((assessment: any) => assessment.status === "graded" && assessment.score !== null).slice(0, 2).map((assessment: any) => assessment.id),
    })),
    strengths: strongest ? [{
      title: `Strongest recorded result: ${strongest.assessment.name}`,
      evidence: `The assessment scored ${strongest.percentage.toFixed(1)}% of its maximum in the supplied snapshot.`,
      courseId: strongest.course.id, assessmentIds: [strongest.assessment.id], conceptIds: [],
    }] : [],
    weaknesses: weakest ? [{
      title: `Lowest recorded result: ${weakest.assessment.name}`,
      evidence: `The assessment scored ${weakest.percentage.toFixed(1)}%. Pending or unassigned weight must still be planned for.`,
      courseId: weakest.course.id, assessmentIds: [weakest.assessment.id], conceptIds: [],
    }] : [],
    gradeTrends: firstCourse ? [{
      description: `${firstCourse.name} shows a trend recorded in the program snapshot.`,
      courseId: firstCourse.id, assessmentIds: firstAssessment ? [firstAssessment.id] : [],
    }] : [],
    universityGoalGap: (snapshot.goals ?? []).map((item: any) => ({
      goalId: item.goal.id,
      description: `The student's own target is ${item.goal.targetAverage}%; the current average for the goal's courses is ${item.gap.currentAverage ?? "not yet available"}. This is the student's goal, not an official admission requirement.`,
      assessmentIds: firstAssessment ? [firstAssessment.id] : [],
    })),
    recommendations: [{
      title: "Plan for the remaining weight",
      problem: "Not all course weight has been graded, so the Expected final grade is still conditional.",
      evidence: "The snapshot contains pending or unassigned weight and the current average shown above.",
      action: "Use the target calculator and check each pending assessment before the next due date.",
      priority: "high", dueInDays: 7, courseId: firstCourse?.id ?? null,
      assessmentIds: firstAssessment ? [firstAssessment.id] : [], conceptIds: [],
    }],
    dataGaps: [],
    nextReviewInDays: 14,
  };
}

async function api(page: Page, method: "post" | "patch", path: string, data: object) {
  const response = method === "post" ? await page.request.post(path, { data }) : await page.request.patch(path, { data });
  expect(response.ok(), `${method.toUpperCase()} ${path} failed with ${response.status()}`).toBe(true);
  return response.json();
}

test("GradePilot manages assessments, sync, goals, AI reports, analytics and mobile layout end to end", async ({ page }, info) => {
  test.setTimeout(180_000);
  page.on("pageerror", error => expect.soft(error.message).toBe(""));
  const port = Number(process.env.OSSD_E2E_PORT || 3218);
  const received: string[] = [];
  const provider = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    received.push(body);
    let answer: unknown = {};
    try {
      const parsed = JSON.parse(body);
      const user = parsed.messages?.find((message: { role: string }) => message.role === "user");
      const content = typeof user?.content === "string" ? user.content : "{}";
      answer = providerAnswer(JSON.parse(content));
    } catch { answer = {}; }
    const content = JSON.stringify(answer);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`);
  });
  provider.listen(port + 1, "127.0.0.1");
  await once(provider, "listening");

  try {
    await page.goto("/");
    await expect(page.locator(".frame[aria-busy=false]")).toBeVisible();

    const math = await api(page, "post", "/api/courses", { code: "MHF4U", name: "Advanced Functions" });
    const physics = await api(page, "post", "/api/courses", { code: "SPH4U", name: "Physics" });
    await api(page, "patch", `/api/courses/${math.id}`, { targetGrade: 85, gradingRules: "Tests 70%, final 30%" });
    await api(page, "patch", `/api/courses/${physics.id}`, { targetGrade: 84 });
    await api(page, "post", "/api/assignments", {
      courseId: physics.id, title: "Quiz 1", type: "Quiz", status: "Graded", score: 8, maxScore: 10,
      weight: 10, dueDate: "2026-02-01T12:00:00.000Z",
    });
    await api(page, "post", "/api/grades", {
      courseId: physics.id, title: "Homework 1", category: "Homework", status: "Graded",
      score: 45, maxScore: 50, weight: 20,
    });

    await page.goto(`/gradepilot/courses/${math.id}`);
    await expect(page.getByRole("heading", { name: "Advanced Functions", level: 2 })).toBeVisible();
    await page.locator(".gp-course-head").getByRole("button", { name: "Add assessment" }).click();
    let dialog = page.getByRole("dialog");
    await dialog.getByLabel("Assessment name").fill("Midterm");
    await dialog.getByLabel("Type").selectOption("midterm");
    await dialog.getByLabel("Score", { exact: true }).fill("80");
    await dialog.getByLabel("Maximum score").fill("100");
    await dialog.getByLabel("Weight (%)").fill("60");
    await dialog.getByRole("button", { name: "Save assessment" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".gp-assessment-row").filter({ hasText: "Midterm" })).toBeVisible();

    await page.locator(".gp-course-head").getByRole("button", { name: "Add assessment" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel("Assessment name").fill("Final exam");
    await dialog.getByLabel("Type").selectOption("final");
    await dialog.getByLabel("Status").selectOption("pending");
    await expect(dialog.getByLabel("Score", { exact: true })).toBeDisabled();
    await dialog.getByLabel("Maximum score").fill("100");
    await dialog.getByLabel("Weight (%)").fill("40");
    await dialog.getByRole("button", { name: "Save assessment" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".gp-assessment-row").filter({ hasText: "Final exam" })).toContainText("Awaiting grade");
    await expect(page.locator(".gp-metrics")).toContainText("80%");

    await page.getByRole("button", { name: "Edit Midterm" }).click();
    dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Score", { exact: true })).toHaveValue("80");
    await dialog.getByLabel("Score", { exact: true }).fill("90");
    await dialog.getByRole("button", { name: "Save assessment" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".gp-metrics")).toContainText("90%");

    await page.locator(".gp-course-head").getByRole("link", { name: "Open calculator" }).click();
    await expect(page.locator("main h2")).toHaveText("Grade Calculator");
    await expect(page.locator(".gp-target-result")).toContainText("77.5%");
    await expect(page.locator(".gp-scenarios")).toContainText("90%");
    await page.screenshot({ path: info.outputPath("gradepilot-calculator.png"), fullPage: true });

    await page.goto("/gradepilot/courses");
    await expect(page.locator("main h2")).toHaveText("My Grades");
    await page.getByRole("button", { name: "Sync from OSSD Hub" }).click();
    dialog = page.getByRole("dialog");
    const quizRow = dialog.locator(".gp-sync-row").filter({ hasText: "Quiz 1" });
    const homeworkRow = dialog.locator(".gp-sync-row").filter({ hasText: "Homework 1" });
    await expect(quizRow).toBeVisible();
    await expect(homeworkRow).toBeVisible();
    await expect(quizRow.locator("input[type=checkbox]")).toBeChecked();
    await expect(homeworkRow.locator("input[type=checkbox]")).toBeChecked();
    await dialog.getByRole("button", { name: "Sync selected" }).click();
    await expect(dialog).toBeHidden();

    await page.goto(`/gradepilot/courses/${physics.id}`);
    await expect(page.locator(".gp-assessment-row").filter({ hasText: "Quiz 1" })).toContainText("Assignments");
    await expect(page.locator(".gp-assessment-row").filter({ hasText: "Homework 1" })).toContainText("Gradebook");
    await expect(page.locator(".gp-metrics")).toContainText("86.7%");

    await page.goto("/gradepilot/goals");
    await page.getByRole("button", { name: "Add goal" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel("University").fill("Example University");
    await dialog.getByLabel("Program / major").fill("Computer Science");
    await dialog.getByLabel("Target average (%)").fill("92");
    await dialog.getByLabel("Application year").fill("2027");
    await dialog.getByRole("checkbox", { name: /MHF4U/ }).check();
    await dialog.getByRole("button", { name: "Save goal" }).click();
    await expect(dialog).toBeHidden();
    const goalCard = page.locator(".gp-goal-card").filter({ hasText: "Example University" });
    await expect(goalCard).toContainText("Computer Science");
    await expect(goalCard).toContainText("Needs improvement");
    await expect(goalCard).toContainText("95%");
    await expect(goalCard).toContainText("Student-entered goal");
    await page.screenshot({ path: info.outputPath("gradepilot-goals.png"), fullPage: true });

    await page.goto("/settings?tab=ai");
    await page.getByLabel("Allow questions to be sent to the AI provider").check();
    await page.getByLabel("Allow AI to read my GradePilot grades, goals and assessment history").check();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Settings saved.", { exact: true })).toBeVisible();

    const before = await (await page.request.post("/api/gradepilot/load", { data: {} })).json();
    await page.goto("/gradepilot/analysis");
    await expect(page.getByText("Document sharing is off", { exact: false })).toBeVisible();
    await page.locator(".gp-section-head").getByRole("button", { name: "Generate analysis" }).click();
    await expect(page.locator(".gp-report")).toBeVisible();
    await expect(page.locator(".gp-report")).toContainText("Program-calculated snapshot used in this report");
    await expect(page.locator(".gp-report")).toContainText("Course-by-course analysis");
    await expect(page.locator(".gp-report")).toContainText("Recommendations");
    await expect(page.getByRole("heading", { name: "Report history" })).toBeVisible();
    await expect(page.locator(".gp-report-item")).toHaveCount(1);
    await page.locator(".gp-section-head").getByRole("button", { name: "Generate analysis" }).click();
    await expect(page.locator(".gp-report-item")).toHaveCount(2);
    const after = await (await page.request.post("/api/gradepilot/load", { data: {} })).json();
    expect(after.assessments.length).toBe(before.assessments.length);
    expect(after.assessments.find((item: any) => item.name === "Midterm").score).toBe(90);
    expect(after.assessments.find((item: any) => item.name === "Final exam").score).toBeNull();
    expect(after.reports.length).toBe(2);
    expect(received.length).toBe(2);
    expect(received[0]).toContain("TASK: gradepilot-grade-analysis");
    expect(received[1]).toContain("TASK: gradepilot-grade-analysis");
    await page.screenshot({ path: info.outputPath("gradepilot-analysis.png"), fullPage: true });

    await page.goto("/gradepilot/history");
    await expect(page.locator("main h2")).toHaveText("Performance History");
    await expect(page.getByRole("heading", { name: "Assessment score timeline" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Assessment type performance" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Assessment score distribution" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "AI report history" })).toBeVisible();
    const savedReport = page.locator(".gp-report-link").first();
    await expect(savedReport).toBeVisible();
    expect(await savedReport.getAttribute("href")).toContain("/gradepilot/analysis?report=");
    await savedReport.click();
    await expect(page).toHaveURL(/\/gradepilot\/analysis\?report=/);
    await expect(page.locator(".gp-report")).toBeVisible();
    await page.goto("/gradepilot/history");
    await page.getByLabel("Filter performance history by course").selectOption(math.id);
    await expect(page.getByRole("heading", { name: "Course grade over time" })).toBeVisible();
    await expect(page.getByText("Earlier vs recent course phase")).toBeVisible();

    await page.goto("/gradepilot");
    await expect(page.locator("main h2")).toHaveText("Overview");
    await expect(page.getByRole("heading", { name: "Current grade vs target" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Current vs predicted final" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recent grade trend" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Grade distribution" })).toBeVisible();
    await expect(page.locator(".gp-chart-card svg").first()).toBeVisible();
    await expect(page.getByText("Courses needing attention")).toBeVisible();
    await page.screenshot({ path: info.outputPath("gradepilot-overview.png"), fullPage: true });

    await page.goto("/dashboard");
    await expect(page.locator(".gp-dash")).toBeVisible();
    await expect(page.locator(".gp-dash")).toContainText("Overall average");
    await expect(page.locator(".gp-dash")).toContainText("Recent trend");

    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/gradepilot");
    await expect(page.locator(".frame[aria-busy=false]")).toBeVisible();
    await expect(page.locator("main h2")).toHaveText("Overview");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await page.screenshot({ path: info.outputPath("gradepilot-overview-mobile.png"), fullPage: true });
  } finally {
    await page.request.post("/api/auth/delete").catch(() => {});
    provider.closeAllConnections?.();
    await new Promise<void>(resolve => provider.close(() => resolve()));
  }
});


test("GradePilot shows explicit empty and insufficient-data states and remains usable in light mode", async ({ page }, info) => {
  test.setTimeout(90_000);
  page.on("pageerror", error => expect.soft(error.message).toBe(""));
  try {
    await page.goto("/");
    await expect(page.locator(".frame[aria-busy=false]")).toBeVisible();
    const course = await api(page, "post", "/api/courses", { code: "ENG4U", name: "English", targetGrade: 80, gradingRules: "Tests 100%" });
    await page.goto("/gradepilot");
    await expect(page.getByText("No graded GradePilot assessments yet.", { exact: false })).toBeVisible();
    await expect(page.getByText("No graded courses yet")).toBeVisible();
    await expect(page.getByText("Not enough data for predictions")).toBeVisible();
    await expect(page.getByText("No graded assessments yet", { exact: true })).toBeVisible();
    await expect(page.getByText("No course grades to distribute")).toBeVisible();
    await expect(page.getByText("Add graded assessments to see courses that fall below target or are declining.")).toBeVisible();

    await page.goto(`/gradepilot/courses/${course.id}`);
    await expect(page.getByText("No assessments yet", { exact: true })).toBeVisible();
    await expect(page.locator(".gp-metrics")).toContainText("Insufficient Data");

    await page.goto("/gradepilot/calculator");
    await expect(page.locator(".gp-insufficient")).toContainText("Insufficient Data");
    await expect(page.locator(".gp-target-result")).toContainText("Add assessments to use the target calculator.");

    await page.goto("/gradepilot/goals");
    await expect(page.getByText("No university goals yet", { exact: true })).toBeVisible();

    await page.goto("/gradepilot/analysis");
    await expect(page.locator(".gp-section-head").getByRole("button", { name: "Generate analysis" })).toBeDisabled();
    await expect(page.getByText("No AI analysis yet", { exact: true })).toBeVisible();
    await expect(page.getByText("AI is off in Settings.", { exact: false })).toBeVisible();

    await api(page, "patch", "/api/profile", { theme: "light" });
    await page.goto("/gradepilot");
    await expect(page.locator("main h2")).toHaveText("Overview");
    await page.screenshot({ path: info.outputPath("gradepilot-empty-light.png"), fullPage: true });
  } finally {
    await page.request.post("/api/auth/delete").catch(() => {});
  }
});
