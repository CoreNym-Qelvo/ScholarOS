import { expect, test, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { registration } from "../registration-fixture";

type FakeCall = { method: string; url: string; auth?: string; json?: Record<string, unknown> | null };

const adminEmail = "admin@ossd.test";
const adminPassword = "AdminPass!2345";

async function account(page: Page, email: string, password: string) {
  const register = await page.request.post("/api/auth/register", {
    data: { email, password, ...registration("Admin", "E2E"), locale: "en" },
  });
  let fresh = register.ok();
  if (!register.ok()) {
    expect(register.status(), await register.text()).toBe(409);
    const login = await page.request.post("/api/auth/login", {
      data: { email, password, locale: "en" },
    });
    expect(login.ok(), await login.text()).toBe(true);
    fresh = false;
  }
  const state = await page.request.get("/api/state");
  expect(state.ok(), "account should have an authenticated session").toBe(true);
  return fresh;
}

async function cleanupProviders(request: APIRequestContext) {
  for (const type of ["main_ai", "embedding", "image_generation"]) {
    await request.delete(`/api/admin/ai/providers/${type}`).catch(() => undefined);
  }
  await request.patch("/api/admin/settings", {
    data: { ai_features_enabled: true, ai_provider_tests_enabled: true, ai_test_rate_limit_per_minute:10 },
  }).catch(() => undefined);
}

test("admin panel manages users, providers, routing, usage, settings and audit logs", async ({ page, browser, baseURL }, info) => {
  test.setTimeout(150_000);
  const base = baseURL || `http://127.0.0.1:${process.env.OSSD_E2E_PORT || 3218}`;
  page.setDefaultTimeout(15_000);
  const fakeCalls: FakeCall[] = [];
  const fake = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    let json: Record<string, unknown> | null = null;
    try { json = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>; } catch { json = null; }
    const url = request.url || "";
    fakeCalls.push({ method: request.method || "GET", url, auth: request.headers.authorization, json });
    if (url.endsWith("/models")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: ["chat-a", "chat-b", "embed-3", "image-a"].map(id => ({ id })) }));
      return;
    }
    if (url.endsWith("/chat/completions")) {
      if (json?.stream === true) {
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.end([
          `data: ${JSON.stringify({ choices: [{ delta: { content: "Dynamic route " } }] })}\n\n`,
          `data: ${JSON.stringify({ choices: [{ delta: { content: "OK" } }] })}\n\n`,
          `data: ${JSON.stringify({ choices: [{ finish_reason: "stop" }], usage: { total_tokens: 9, prompt_tokens: 5, completion_tokens: 4 } })}\n\n`,
          "data: [DONE]\n\n",
        ].join(""));
      } else {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({
          choices: [{ message: { content: "OK" } }], usage: { total_tokens: 5, prompt_tokens: 3, completion_tokens: 2 },
        }));
      }
      return;
    }
    if (url.endsWith("/embeddings")) {
      const count = Array.isArray(json?.input) ? json!.input.length : 1;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: Array.from({ length: count }, (_, index) => ({ embedding: [0.5, 0.25, 0.75], index })) }));
      return;
    }
    if (url.endsWith("/images/generations")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        data: [{ url: "https://example.test/generated.png", b64_json: null, revised_prompt: null }], usage: null,
      }));
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "unknown fake endpoint" }));
  });
  let adminReady = false;
  let normalContext: BrowserContext | undefined;
  try {
    fake.listen(0, "127.0.0.1");
    await once(fake, "listening");
    const address = fake.address();
    const port = typeof address === "object" && address ? address.port : 0;
    expect(port).toBeGreaterThan(0);
    const fakeUrl = `http://127.0.0.1:${port}/v1`;

    const freshAdmin = await account(page, adminEmail, adminPassword);
    const locale = await page.request.patch("/api/profile", { data: { locale: "en" } });
    expect(locale.ok()).toBe(true);
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Admin Overview", level: 1, exact: true })).toBeVisible();
    adminReady = true;
    await cleanupProviders(page.request);

    await page.locator(".admin-sidebar").getByText("Admin Panel", { exact: true }).waitFor();
    for (const label of ["User Management", "AI Management", "System"]) {
      await expect(page.locator(".admin-sidebar").getByText(label, { exact: true })).toBeVisible();
    }
    for (const label of ["Overview", "All Users", "Main AI Provider", "Embedding Provider", "Image Generation Provider", "Model Routing", "API Usage", "General Settings", "Audit Logs"]) {
      await expect(page.locator(".admin-sidebar").getByRole("link", { name: label, exact: true })).toBeVisible();
    }
    await page.screenshot({ path: info.outputPath("admin-overview.png"), fullPage: true });

    normalContext = await browser.newContext({ baseURL: base });
    const normalPage = await normalContext.newPage();
    normalPage.setDefaultTimeout(15_000);
    const normalEmail = `normal-${randomUUID()}@ossd.test`;
    const normalPassword = randomUUID();
    const normal = registration("Normal", `User ${randomUUID().slice(0, 6)}`);
    const normalName = `${normal.firstName} ${normal.lastName}`;
    const register = await normalPage.request.post("/api/auth/register", {
      data: { email: normalEmail, password: normalPassword, ...normal, locale: "en" },
    });
    expect(register.ok(), await register.text()).toBe(true);
    expect((await normalPage.request.get("/api/state")).ok()).toBe(true);

    await normalPage.goto("/admin");
    await expect(normalPage).not.toHaveURL(/\/admin(?:\/|$)/);
    expect((await normalPage.request.get("/api/admin/overview")).status()).toBe(403);
    expect((await normalPage.request.patch("/api/profile", { data: { role: "admin" } })).ok()).toBe(true);
    expect((await normalPage.request.get("/api/admin/overview")).status()).toBe(403);

    const directory = await page.request.get(`/api/admin/users?search=${encodeURIComponent(normalEmail)}`);
    expect(directory.ok()).toBe(true);
    const directoryJson = await directory.json() as { total: number; items: { id: string }[] };
    expect(directoryJson.total).toBe(1);
    const normalId = directoryJson.items[0].id;

    await page.goto("/admin/users");
    await expect(page.getByRole("heading", { name: "All Users", level: 1, exact: true })).toBeVisible();
    await page.getByPlaceholder("Username, email or user ID").fill(normalEmail);
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(page.locator(".admin-data-table tbody tr")).toHaveCount(1);
    await expect(page.locator(".admin-data-table tbody")).toContainText(normalEmail);
    await page.locator(".admin-data-table tbody tr").getByRole("link", { name: "View", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/users/${normalId}$`));
    await expect(page.getByRole("heading", { name: normalName, level: 1, exact: true })).toBeVisible();
    await expect(page.getByText("Account controls", { exact: true })).toBeVisible();
    await expect(page.locator(".admin-detail-meta").getByText(normalEmail, { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath("admin-user-detail.png"), fullPage: true });

    await page.getByRole("button", { name: "Disable account", exact: true }).click();
    const disableDialog = page.getByRole("dialog");
    await expect(disableDialog).toContainText("Disable account?");
    await disableDialog.getByRole("button", { name: "Disable account", exact: true }).click();
    await expect(page.getByRole("button", { name: "Restore account", exact: true })).toBeVisible();
    expect((await normalPage.request.get("/api/state")).status()).toBe(401);
    const deniedLogin = await normalPage.request.post("/api/auth/login", {
      data: { email: normalEmail, password: normalPassword, locale: "en" },
    });
    expect(deniedLogin.status()).toBe(403);

    await page.getByRole("button", { name: "Restore account", exact: true }).click();
    const restoreDialog = page.getByRole("dialog");
    await restoreDialog.getByRole("button", { name: "Restore account", exact: true }).click();
    await expect(page.getByRole("button", { name: "Disable account", exact: true })).toBeVisible();
    expect((await normalPage.request.post("/api/auth/login", {
      data: { email: normalEmail, password: normalPassword, locale: "en" },
    })).ok()).toBe(true);
    expect((await normalPage.request.get("/api/state")).ok()).toBe(true);

    await page.getByRole("combobox").selectOption("admin");
    await page.getByRole("button", { name: "Save role", exact: true }).click();
    const roleDialog = page.getByRole("dialog");
    await roleDialog.getByRole("button", { name: "Change role", exact: true }).click();
    await expect(page.getByRole("combobox")).toHaveValue("admin");
    expect((await normalPage.request.get("/api/admin/overview")).status()).toBe(200);
    await page.getByRole("combobox").selectOption("user");
    await page.getByRole("button", { name: "Save role", exact: true }).click();
    const demoteDialog = page.getByRole("dialog");
    await demoteDialog.getByRole("button", { name: "Change role", exact: true }).click();
    await expect(page.getByRole("combobox")).toHaveValue("user");
    expect((await normalPage.request.get("/api/admin/overview")).status()).toBe(403);

    await page.locator(".admin-sidebar").getByRole("link", { name: "Main AI Provider", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Main AI Provider", level: 1, exact: true })).toBeVisible();
    const mainForm = page.locator(".admin-provider-form");
    await expect(mainForm).toBeVisible();
    await mainForm.getByLabel("Provider Name").fill("E2E Main AI");
    await mainForm.getByLabel("Display Name").fill("E2E Main");
    await mainForm.getByLabel("Base URL").fill(fakeUrl);
    await mainForm.getByLabel("Model Name").fill("chat-a");
    await mainForm.getByLabel("Timeout (seconds)").fill("15");
    await mainForm.locator('input[type="password"]').fill("sk-main-e2e-key");
    const mainCheckboxes = mainForm.locator('input[type="checkbox"]');
    await expect(mainCheckboxes.first()).toBeChecked();
    await mainForm.getByRole("button", { name: "Save configuration", exact: true }).click();
    await expect(page.locator(".admin-model-row")).toContainText("chat-a");
    await expect(page.locator("body")).not.toContainText("sk-main-e2e-key");
    const providerDto = await (await page.request.get("/api/admin/ai/providers/main_ai")).json() as Record<string, unknown>;
    expect(JSON.stringify(providerDto)).not.toContain("sk-main-e2e-key");
    expect(providerDto.hasApiKey).toBe(true);
    expect(providerDto.source).toBe("admin");

    const testResult = page.locator(".admin-test-result");
    await page.getByRole("button", { name: "Test Connection", exact: true }).click();
    await expect(testResult.locator("h3")).toHaveText("Test Connection");
    await expect(testResult.locator(".admin-badge").first()).toHaveText("Success");
    await page.getByRole("button", { name: "Test Chat", exact: true }).click();
    await expect(testResult.locator("h3")).toHaveText("Test Chat");
    await expect(testResult.locator(".admin-badge").first()).toHaveText("Success");
    await page.getByRole("button", { name: "Test Vision", exact: true }).click();
    await expect(testResult.locator("h3")).toHaveText("Test Vision");
    await expect(testResult.locator(".admin-badge").first()).toHaveText("Success");
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath("admin-main-provider.png"), fullPage: true });

    await page.getByRole("button", { name: "Add model", exact: true }).click();
    const modelDialog = page.getByRole("dialog");
    await modelDialog.getByLabel("Model name").fill("chat-b");
    await modelDialog.getByLabel("Chat / text", { exact: true }).check();
    await modelDialog.getByRole("button", { name: "Save model", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".admin-model-row").filter({ hasText: "chat-b" })).toBeVisible();

    await page.locator(".admin-sidebar").getByRole("link", { name: "Embedding Provider", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Embedding Provider", level: 1, exact: true })).toBeVisible();
    const embedForm = page.locator(".admin-provider-form");
    await expect(embedForm).toBeVisible();
    await embedForm.getByLabel("Provider Name").fill("E2E Embedding");
    await embedForm.getByLabel("Display Name").fill("E2E Embedding");
    await embedForm.getByLabel("Base URL").fill(fakeUrl);
    await embedForm.getByLabel("Model Name").fill("embed-3");
    await embedForm.getByLabel(/Embedding Dimensions/).fill("3");
    await embedForm.locator('input[type="password"]').fill("sk-embed-e2e-key");
    await embedForm.locator('input[type="checkbox"]').first().check();
    await embedForm.getByRole("button", { name: "Save configuration", exact: true }).click();
    await expect(page.locator(".admin-model-row")).toContainText("embed-3");
    await page.getByRole("button", { name: "Test Embedding", exact: true }).click();
    await expect(testResult.locator("h3")).toHaveText("Test Embedding");
    await expect(testResult.locator(".admin-badge").first()).toHaveText("Success");

    await page.locator(".admin-sidebar").getByRole("link", { name: "Image Generation Provider", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Image Generation Provider", level: 1, exact: true })).toBeVisible();
    const imageForm = page.locator(".admin-provider-form");
    await imageForm.getByLabel("Provider Name").fill("E2E Image");
    await imageForm.getByLabel("Display Name").fill("E2E Image");
    await imageForm.getByLabel("Base URL").fill(fakeUrl);
    await imageForm.getByLabel("Model Name").fill("image-a");
    await imageForm.locator('input[type="password"]').fill("sk-image-e2e-key");
    await imageForm.locator('input[type="checkbox"]').first().check();
    await imageForm.getByRole("button", { name: "Save configuration", exact: true }).click();
    await expect(page.locator(".admin-model-row")).toContainText("image-a");
    await page.getByRole("button", { name: "Test Image Generation", exact: true }).click();
    const imageDialog = page.getByRole("dialog");
    await expect(imageDialog).toContainText("real image request");
    await imageDialog.getByRole("button", { name: "Run image generation test", exact: true }).click();
    await expect(testResult.locator("h3")).toHaveText("Test Image Generation");
    await expect(testResult.locator(".admin-badge").first()).toHaveText("Success");
    expect(fakeCalls.some(call => call.url.endsWith("/images/generations") && call.auth === "Bearer sk-image-e2e-key")).toBe(true);
    expect(fakeCalls.some(call => call.url.endsWith("/chat/completions") && call.auth === "Bearer sk-main-e2e-key")).toBe(true);
    expect(fakeCalls.some(call => call.url.endsWith("/embeddings") && call.auth === "Bearer sk-embed-e2e-key")).toBe(true);

    await page.locator(".admin-sidebar").getByRole("link", { name: "Model Routing", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Model Routing", level: 1, exact: true })).toBeVisible();
    const general = page.locator(".admin-route-row").filter({ hasText: "General Chat" });
    await expect(general).toBeVisible();
    await general.locator("select").selectOption({ label: "chat-b" });
    await general.getByRole("button", { name: "Save", exact: true }).click();
    await expect(general.locator(".admin-badge").first()).toHaveText("Custom");
    await page.screenshot({ path: info.outputPath("admin-model-routing.png"), fullPage: true });

    expect((await page.request.patch("/api/profile", { data: { aiEnabled: true, aiDocuments: true, aiGrades: true } })).ok()).toBe(true);
    const tutor = await page.request.post("/api/ai/chat", {
      data: { prompt: "What is a vector?", mode: "General Tutor", persist: false },
    });
    const tutorOk = tutor.ok();
    const tutorText = await tutor.text();
    expect(tutorOk, tutorText).toBe(true);
    expect(tutorText).toContain("Dynamic route OK");
    await expect.poll(() => fakeCalls.some(call =>
      call.url.endsWith("/chat/completions") && call.json?.stream === true && call.json?.model === "chat-b" &&
      call.auth === "Bearer sk-main-e2e-key")).toBe(true);

    await page.locator(".admin-sidebar").getByRole("link", { name: "API Usage", exact: true }).click();
    await expect(page.getByRole("heading", { name: "AI Usage", level: 1, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Provider Usage", exact: true })).toBeVisible();
    const usageResponse = await page.request.get("/api/admin/ai/usage?pageSize=100");
    expect(usageResponse.ok()).toBe(true);
    const usageJson = await usageResponse.json() as { totals: { requests: number }; logs: { items: { task: string }[] } };
    expect(usageJson.totals.requests).toBeGreaterThan(0);
    expect(usageJson.logs.items.some(entry => entry.task === "provider_test")).toBe(true);
    const usageText = await page.locator("body").innerText();
    for (const secret of ["sk-main-e2e-key", "sk-embed-e2e-key", "sk-image-e2e-key"]) expect(usageText).not.toContain(secret);

    await page.locator(".admin-sidebar").getByRole("link", { name: "General Settings", exact: true }).click();
    await expect(page.getByRole("heading", { name: "General Settings", level: 1, exact: true })).toBeVisible();
    const aiRow = page.locator(".admin-setting-row").filter({ hasText: "Enable AI features" });
    await expect(aiRow.locator('input[type="checkbox"]')).toBeChecked();
    await aiRow.locator('input[type="checkbox"]').uncheck();
    const settingsSaved = page.waitForResponse(response => response.url().includes("/api/admin/settings") && response.request().method() === "PATCH");
    await page.getByRole("button", { name: "Save settings", exact: true }).click();
    expect((await settingsSaved).ok()).toBe(true);
    expect((await (await page.request.get("/api/admin/settings")).json() as { settings: { ai_features_enabled: boolean } }).settings.ai_features_enabled).toBe(false);
    await aiRow.locator('input[type="checkbox"]').check();
    const settingsSavedAgain = page.waitForResponse(response => response.url().includes("/api/admin/settings") && response.request().method() === "PATCH");
    await page.getByRole("button", { name: "Save settings", exact: true }).click();
    expect((await settingsSavedAgain).ok()).toBe(true);
    expect((await (await page.request.get("/api/admin/settings")).json() as { settings: { ai_features_enabled: boolean } }).settings.ai_features_enabled).toBe(true);

    await page.locator(".admin-sidebar").getByRole("link", { name: "Audit Logs", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Audit Logs", level: 1, exact: true })).toBeVisible();
    await expect(page.locator(".admin-data-table tbody tr").first()).toBeVisible();
    const auditResponse = await page.request.get("/api/admin/audit-logs?pageSize=100");
    expect(auditResponse.ok()).toBe(true);
    const auditJson = await auditResponse.json() as { items: { action: string }[] };
    const expectedActions = ["user.update", "ai.provider.update", "ai.provider.test", "ai.route.update", "settings.update"];
    if (freshAdmin) expectedActions.push("admin.bootstrap");
    for (const action of expectedActions) {
      expect(auditJson.items.some(item => item.action === action), `audit should include ${action}`).toBe(true);
    }
    const auditText = await page.locator("body").innerText();
    for (const secret of ["sk-main-e2e-key", "sk-embed-e2e-key", "sk-image-e2e-key"]) expect(auditText).not.toContain(secret);

    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Admin Overview", level: 1, exact: true })).toBeVisible();
    await expect(page.locator(".admin-stat-grid")).toContainText("Total Users");
    await expect(page.locator(".admin-stat-grid")).toContainText("AI Success Rate");
    for (const label of ["Main AI Provider", "Embedding Provider", "Image Generation Provider", "Database", "Supabase Auth & RLS"]) {
      await expect(page.locator(".admin-service-grid").getByText(label, { exact: true })).toBeVisible();
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath("admin-overview-final.png"), fullPage: true });
  } finally {
    if (adminReady) await cleanupProviders(page.request);
    if (normalContext) await normalContext.close();
    if (fake.listening) {
      fake.closeAllConnections?.();
      await new Promise<void>(resolve => fake.close(() => resolve()));
    }
  }
});

test("admin sidebar collapses to icons and switches to a mobile drawer", async ({ page }, info) => {
  await account(page, adminEmail, adminPassword);
  await page.request.patch("/api/profile", { data: { locale: "en" } });
  const resize = (width: number) => page.setViewportSize({ width, height: 800 });
  const sidebar = page.locator(".admin-sidebar");
  const provider = sidebar.getByRole("link", { name: "Image Generation Provider" });
  const label = sidebar.getByText("Image Generation Provider", { exact: true });
  const toggle = page.getByRole("button", { name: "Toggle sidebar" });
  const open = page.getByRole("button", { name: "Open navigation" });

  await resize(1101);
  await page.goto("/admin");
  await expect(label).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await sidebar.screenshot({ path: info.outputPath("expanded.png") });
  await resize(1100);
  await expect(sidebar).toHaveCSS("width", "70px");
  await expect(sidebar.locator("nav span:visible, h4:visible, .admin-panel-label:visible, .admin-sidebar-user:visible")).toHaveCount(0);
  await expect(provider).toBeVisible();
  await expect(sidebar.getByRole("button", { name: "Sign out" })).toBeVisible();
  await sidebar.screenshot({ path: info.outputPath("collapsed.png") });
  await resize(761);
  expect(await sidebar.locator("nav, nav a, button.admin-signout").evaluateAll(elements =>
    elements.every(element => element.scrollWidth <= element.clientWidth))).toBe(true);
  await toggle.click();
  await expect(label).toBeVisible();
  await toggle.click();
  await expect(sidebar).toHaveCSS("width", "70px");

  await resize(760);
  await expect(sidebar).toBeHidden();
  await resize(390);
  await open.click();
  await expect(label).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sidebar).toBeHidden();
  await open.click();
  await resize(1280);
  await expect(page.locator(".admin-scrim")).toHaveCount(0);
  await expect(label).toBeVisible();
  await toggle.click();
  await expect(sidebar).toHaveCSS("width", "70px");
  await page.getByRole("button", { name: "Switch language" }).click();
  await expect(sidebar.getByRole("link", { name: "生图服务商" })).toHaveAttribute("title", "生图服务商");
  await resize(390);
  await page.getByRole("button", { name: "打开导航" }).click();
  await expect(sidebar.getByText("生图服务商")).toBeVisible();
  await page.screenshot({ path: info.outputPath("mobile-zh.png") });
  await sidebar.getByRole("button", { name: "关闭" }).click();
  await expect(sidebar).toBeHidden();
  await page.getByRole("button", { name: "切换语言" }).click();
  await expect(open).toBeVisible();
});
