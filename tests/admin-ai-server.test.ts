import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import path from "node:path";
import test from "node:test";

type FakeCall = { method: string; url: string; auth?: string; json?: Record<string, unknown> | null };

test("admin panel, provider manager, routing, usage and privacy work end to end", async () => {
  const root = path.resolve(".cache");
  mkdirSync(root, { recursive: true });
  const temp = mkdtempSync(path.join(root, "ossd-admin-"));
  const envKeys = [
    "OSSD_DATA_DIR", "OSSD_LOCAL_POSTGRES", "DATABASE_URL", "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "VERCEL", "AI_API_KEY", "AI_MODEL",
    "AI_BASE_URL", "AI_EMBEDDING_MODEL", "AI_CONFIG_ENCRYPTION_KEY", "OSSD_ADMIN_EMAILS",
    "OSSD_AI_ALLOW_PRIVATE_ENDPOINTS",
  ];
  const previousEnv = new Map(envKeys.map(key => [key, process.env[key]]));
  const restoreEnv = () => {
    for (const [key, value] of previousEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };

  const calls: FakeCall[] = [];
  const fake = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const body = Buffer.concat(chunks);
    let json: Record<string, unknown> | null = null;
    try { json = JSON.parse(body.toString("utf8")) as Record<string, unknown>; } catch { json = null; }
    const url = request.url || "";
    calls.push({ method: request.method || "GET", url, auth: request.headers.authorization, json });
    if (url.endsWith("/models")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: ["chat-a", "chat-b", "embed-3", "image-a"].map(id => ({ id })) }));
      return;
    }
    if (url.endsWith("/embeddings")) {
      const input = Array.isArray(json?.input) ? json!.input : [];
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        data: input.map((item, index) => ({ embedding: [0.5, 0.25, 0.75], index })),
        usage: { total_tokens: 4, prompt_tokens: 4 },
      }));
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
    if (url.endsWith("/images/generations")) {
      response.writeHead(200, { "content-type": "application/json" });
      if (json?.prompt === "A blue circle") {
        response.end(JSON.stringify({
          images: [{ url: "https://example.test/generated.png", b64_json: null, revised_prompt: null }],
          usage: { input_tokens: 2, output_tokens: 3, total_tokens: null, input_tokens_details: { text_tokens: 1, image_tokens: 1 } },
        }));
      } else if (json?.prompt === "A base64 circle") {
        response.end(JSON.stringify({
          data: [{ url: null, b64_json: "aGVsbG8=", revised_prompt: null }], usage: null,
        }));
      } else {
        response.end(JSON.stringify({
          data: [{ url: "https://example.test/generated.png", b64_json: null, revised_prompt: null }], usage: null,
        }));
      }
      return;
    }
    if (url.endsWith("/images/edits")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        id: "img_resp_test", status: "completed",
        output: [{ type: "image_generation_call", status: "completed", result: "aGVsbG8=" }],
        usage: { input_tokens: 1, output_tokens: 2 },
      }));
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "unknown fake endpoint" }));
  });

  let db: DatabaseSync | undefined;
  let admin: { id: string; email: string; name: string; guest: boolean } | undefined;
  let normal: { id: string; email: string; name: string; guest: boolean } | undefined;
  try {
    fake.listen(0, "127.0.0.1");
    await once(fake, "listening");
    const address = fake.address();
    const port = typeof address === "object" && address ? address.port : 0;
    assert.ok(port > 0, "fake provider should listen");

    const adminEmail = `admin-${randomUUID()}@example.test`;
    const encryptionKey = randomBytes(32).toString("base64");
    for (const key of ["DATABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "VERCEL", "AI_API_KEY", "AI_MODEL", "AI_BASE_URL", "AI_EMBEDDING_MODEL"]) {
      process.env[key] = "";
    }
    process.env.OSSD_DATA_DIR = temp;
    process.env.OSSD_LOCAL_POSTGRES = "0";
    process.env.AI_CONFIG_ENCRYPTION_KEY = encryptionKey;
    process.env.OSSD_ADMIN_EMAILS = adminEmail;
    process.env.OSSD_AI_ALLOW_PRIVATE_ENDPOINTS = "1";

    const { sqlite } = await import("../src/server/db");
    db = sqlite();
    const { ensureUserAccess } = await import("../src/server/user-access");
    const { writeState } = await import("../src/server/store");
    const { saveRecord, updateProfile } = await import("../src/server/mutations");
    const configStore = await import("../src/server/ai-config-store");
    const manager = await import("../src/server/ai-manager");
    const users = await import("../src/server/admin-users");
    const usage = await import("../src/server/admin-usage");
    const auditLogs = await import("../src/server/admin-audit-log");
    const { upload } = await import("../src/server/files");
    const { storeDocumentEmbeddings, searchDocumentEmbeddings } = await import("../src/server/chunks");

    const adminId = randomUUID();
    const normalId = randomUUID();
    const guestId = randomUUID();
    const insertAccount = db.prepare("INSERT INTO accounts(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)");
    insertAccount.run(adminId, adminEmail, "Admin User", "hash", Date.now());
    insertAccount.run(normalId, `normal-${randomUUID()}@example.test`, "Normal User", "hash", Date.now());
    db.prepare("INSERT INTO accounts(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)")
      .run(guestId, null, "Guest User", null, Date.now());
    admin = { id: adminId, email: adminEmail, name: "Admin User", guest: false };
    normal = {
      id: normalId,
      email: String((db.prepare("SELECT email FROM accounts WHERE id = ?").get(normalId) as { email: string }).email),
      name: "Normal User", guest: false,
    };
    const access = await ensureUserAccess(admin);
    assert.equal(access.role, "admin");
    assert.equal((await ensureUserAccess(normal)).role, "user");
    await ensureUserAccess({ id: guestId, email: "", name: "Guest User", guest: true });

    await assert.rejects(users.listAdminUsers(normal, {}), /Administrator access is required/);
    await assert.rejects(users.updateAdminUser(admin, adminId, { status: "disabled" }), /active administrator/);

    db.prepare("INSERT INTO tokens(hash,user_id,purpose,expires) VALUES(?,?,?,?)")
      .run("admin-test-token", normalId, "session", Date.now() + 60_000);
    const disabled = await users.updateAdminUser(admin, normalId, { status: "disabled" });
    assert.equal(disabled.status, "disabled");
    assert.equal((db.prepare("SELECT count(*) AS count FROM tokens WHERE user_id = ?").get(normalId) as { count: number }).count, 0);
    assert.equal((await ensureUserAccess(normal)).status, "disabled");
    assert.equal((await users.listAdminUsers(admin, { search: normal.email, status: "disabled" })).total, 1);
    await users.updateAdminUser(admin, normalId, { status: "active" });
    assert.equal((await ensureUserAccess(normal)).status, "active");

    await users.updateAdminUser(admin, normalId, { role: "admin" });
    assert.equal((await users.listAdminUsers(normal, {})).total, 2);
    await assert.rejects(users.updateAdminUser(admin, adminId, { role: "user" }), /own administrator role/);
    await users.updateAdminUser(admin, normalId, { role: "user" });
    await assert.rejects(users.listAdminUsers(normal, {}), /Administrator access is required/);
    assert.equal((await users.listAdminUsers(admin, { role: "user" })).total, 1);
    assert.equal((await users.listAdminUsers(admin, { role: "admin" })).total, 1);
    assert.equal((await users.listAdminUsers(admin, { from: "2000-01-01", to: "2099-12-31" })).total, 2);
    const firstPage = await users.listAdminUsers(admin, { sort: "email", order: "asc", pageSize: 1, page: 1 });
    assert.equal(firstPage.items.length, 1);
    assert.equal(firstPage.pages, 2);
    assert.equal((await users.listAdminUsers(admin, { sort: "email", order: "asc", pageSize: 1, page: 2 })).items.length, 1);

    const courseId = randomUUID();
    const noteId = randomUUID();
    const assignmentId = randomUUID();
    await writeState(normal, "admin.test.setup", state => {
      saveRecord(state, "courses", courseId, {
        name: "Advanced Functions", code: "MHF4U", credits: 1, status: "In Progress",
      }, true);
      saveRecord(state, "assignments", assignmentId, {
        title: "Unit 1", courseId, dueDate: "2026-12-31T12:00:00.000Z", status: "Submitted",
        type: "Assignment", score: 80, maxScore: 100, weight: 10,
      }, true);
      saveRecord(state, "notes", noteId, { title: "Private note", content: "PRIVATE-NOTE-CONTENT" }, true);
      updateProfile(state, {
        schoolName: "Admin Test High School", currentGrade: "12", expectedGraduation: "2027-06-01",
        aiEnabled: true, aiDocuments: true, aiGrades: true,
      });
    });
    const uploadForm = new FormData();
    uploadForm.set("courseId", courseId);
    uploadForm.set("file", new File(["Versioned embeddings source"], "embeddings.txt"));
    const resource = await upload(normal, new Request("http://localhost/api/uploads", { method: "POST", body: uploadForm }));
    await storeDocumentEmbeddings(normal, resource.id, "versioned-model", 2, [
      { source: "Section 1", text: "Two dims", embedding: [1, 0] },
      { source: "Section 2", text: "Second section", embedding: [0, 1] },
    ]);
    await storeDocumentEmbeddings(normal, resource.id, "versioned-model", 3, [
      { source: "Section 1", text: "Three dims", embedding: [1, 0, 0] },
    ]);
    assert.equal((db.prepare(`SELECT count(*) AS count FROM document_embeddings
      WHERE user_id = ? AND resource_id = ? AND model = ?`).get(normal.id, resource.id, "versioned-model") as { count: number }).count, 3);
    assert.deepEqual(await searchDocumentEmbeddings(normal, resource.id, [1, 0], "versioned-model", 2, 1),
      [{ source: "Section 1", text: "Two dims" }]);
    assert.deepEqual(await searchDocumentEmbeddings(normal, resource.id, [1, 0, 0], "versioned-model", 3, 1),
      [{ source: "Section 1", text: "Three dims" }]);

    const fakeUrl = `http://127.0.0.1:${port}/v1`;
    const mainInput = {
      providerName: "E2E Main", displayName: "E2E Main AI", baseUrl: fakeUrl, apiFormat: "openai_compatible",
      modelName: "chat-a", endpointConfig: { chat: "/chat/completions", vision: "/chat/completions" },
      additionalConfig: { authMethod: "bearer" }, timeoutMs: 5000, enabled: true, apiKey: "sk-main-e2e-key",
    } as const;

    delete process.env.OSSD_AI_ALLOW_PRIVATE_ENDPOINTS;
    await assert.rejects(configStore.saveAdminProvider(admin, "main_ai", mainInput), /private|loopback|metadata|local/i);
    await assert.rejects(configStore.saveAdminProvider(admin, "main_ai", {
      ...mainInput, baseUrl: "https://api.example.com/v1", endpointConfig: { chat: "https://evil.example/chat" },
    }), /Endpoint|endpoint|relative/i);
    process.env.OSSD_AI_ALLOW_PRIVATE_ENDPOINTS = "1";
    await assert.rejects(configStore.saveAdminProvider(admin, "main_ai", {
      ...mainInput, additionalConfig: { authMethod: "bearer", headers: { authorization: "Bearer nope" } },
    }), /header|Header/i);
    const { apiKey: _unusedKey, ...withoutKey } = mainInput;
    await assert.rejects(configStore.saveAdminProvider(admin, "main_ai", withoutKey), /API key/i);

    const main = await configStore.saveAdminProvider(admin, "main_ai", mainInput);
    assert.equal(main.source, "admin");
    assert.ok(main.id);
    const stored = db.prepare("SELECT encrypted_api_key FROM ai_providers WHERE provider_type = 'main_ai'")
      .get() as { encrypted_api_key: string };
    assert.match(stored.encrypted_api_key, /^v1\./);
    assert.equal(stored.encrypted_api_key.includes("sk-main-e2e-key"), false);
    assert.equal(JSON.stringify(main).includes("sk-main-e2e-key"), false);
    assert.equal(main.hasApiKey, true);
    assert.match(main.apiKeyPreview, /^••/);
    const chatA = main.models.find(model => model.modelName === "chat-a");
    assert.ok(chatA?.isDefault);

    const chatB = await configStore.createAdminModel(admin, "main_ai", {
      modelName: "chat-b", displayName: "Fast chat", capabilities: ["chat"], enabled: true,
    });
    await assert.rejects(configStore.createAdminModel(admin, "main_ai", {
      modelName: "bad-capability", capabilities: ["embeddings"], enabled: true,
    }), /does not apply/);
    await assert.rejects(configStore.setAdminRoute(admin, "vision_ocr", chatB.id), /vision/i);
    await assert.rejects(configStore.setAdminRoute(admin, "embedding", chatB.id), /provider type/i);
    await assert.rejects(configStore.saveAdminProvider(admin, "main_ai", {
      providerName: main.providerName, displayName: main.displayName, baseUrl: main.baseUrl, apiFormat: main.apiFormat,
      modelName: main.modelName, endpointConfig: { chat: "/chat/completions", vision: "" },
      additionalConfig: { authMethod: "bearer" }, timeoutMs: 5000, enabled: true,
    }), /vision/);

    await configStore.setAdminRoute(admin, "general_chat", chatB.id);
    const routed = await manager.aiChat({
      user: normal, task: "general_chat", messages: [{ role: "user", content: "SECRET-PROMPT-STRING" }], stream: false,
    });
    assert.equal(routed.model, "chat-b");
    const routedCall = [...calls].reverse().find(call => call.url.endsWith("/chat/completions"));
    assert.equal(routedCall?.json?.model, "chat-b");
    assert.equal(routedCall?.auth, "Bearer sk-main-e2e-key");
    await configStore.resetAdminRoute(admin, "general_chat");
    const defaultRouted = await manager.aiChat({
      user: normal, task: "general_chat", messages: [{ role: "user", content: "Hello default route" }], stream: false,
    });
    assert.equal(defaultRouted.model, "chat-a");

    const embedding = await configStore.saveAdminProvider(admin, "embedding", {
      providerName: "E2E Embedding", displayName: "E2E Embedding", baseUrl: fakeUrl, apiFormat: "openai_compatible",
      modelName: "embed-3", endpointConfig: { embedding: "/embeddings" },
      additionalConfig: { authMethod: "bearer", embeddingDimensions: 3 }, timeoutMs: 5000, enabled: true,
      apiKey: "sk-embed-e2e-key",
    });
    const embedded = await manager.aiEmbed({ user: normal, texts: ["first", "second"] });
    assert.equal(embedded.model, "embed-3");
    assert.equal(embedded.dimensions, 3);
    assert.equal(embedded.vectors.length, 2);
    assert.deepEqual(embedded.vectors[0], [0.5, 0.25, 0.75]);
    const embeddingCall = [...calls].reverse().find(call => call.url.endsWith("/embeddings"));
    assert.equal(embeddingCall?.auth, "Bearer sk-embed-e2e-key");

    await configStore.saveAdminProvider(admin, "embedding", {
      providerName: embedding.providerName, displayName: embedding.displayName, baseUrl: embedding.baseUrl,
      apiFormat: embedding.apiFormat, modelName: embedding.modelName, endpointConfig: embedding.endpointConfig,
      additionalConfig: { authMethod: "bearer", embeddingDimensions: 4 }, timeoutMs: 5000, enabled: true,
    });
    await assert.rejects(manager.aiEmbed({ user: normal, texts: ["dimension check"] }));
    const failedEmbedding = await usage.getAdminUsage(admin, { task: "embedding" });
    assert.ok(failedEmbedding.logs.items.some(entry => entry.status === "failed" && entry.errorCode === "dimension_mismatch"));
    await configStore.saveAdminProvider(admin, "embedding", {
      providerName: embedding.providerName, displayName: embedding.displayName, baseUrl: embedding.baseUrl,
      apiFormat: embedding.apiFormat, modelName: embedding.modelName, endpointConfig: embedding.endpointConfig,
      additionalConfig: { authMethod: "bearer", embeddingDimensions: 3 }, timeoutMs: 5000, enabled: true,
    });

    const image = await configStore.saveAdminProvider(admin, "image_generation", {
      providerName: "E2E Image", displayName: "E2E Image", baseUrl: fakeUrl, apiFormat: "openai_compatible",
      modelName: "image-a", endpointConfig: { imageGeneration: "/images/generations", imageEdit: "/images/edits" },
      additionalConfig: { authMethod: "bearer", imageResponseFormat: "url", defaultImageSize: "512x512", supportedAspectRatios: ["1:1", "16:9"] },
      timeoutMs: 5000, enabled: true, apiKey: "sk-image-e2e-key",
    });
    const imageDefault = image.models.find(model => model.isDefault);
    assert.ok(imageDefault);
    const generated = await manager.aiGenerateImage({ user: normal, prompt: "A blue circle" });
    assert.equal(generated.images.length, 1);
    assert.equal(generated.tokens, 5);
    const b64Generated = await manager.aiGenerateImage({ user: normal, prompt: "A base64 circle" });
    assert.equal(b64Generated.images.length, 1);
    assert.equal(b64Generated.images[0].b64, "aGVsbG8=");
    const imageCall = [...calls].reverse().find(call => call.url.endsWith("/images/generations"));
    assert.equal(imageCall?.auth, "Bearer sk-image-e2e-key");
    assert.equal(imageCall?.json?.model, "image-a");
    assert.equal(imageCall?.auth.includes("sk-main-e2e-key"), false);
    await assert.rejects(manager.runProviderTest(admin, "image_generation", {
      test: "image_generation", modelConfigId: imageDefault.id,
    }), /Confirm/i);
    const imageTest = await manager.runProviderTest(admin, "image_generation", {
      test: "image_generation", modelConfigId: imageDefault.id, confirm: true,
    });
    assert.equal(imageTest.status, "success");
    const imageEditTest = await manager.runProviderTest(admin, "image_generation", {
      test: "image_edit", modelConfigId: imageDefault.id, confirm: true,
    });
    assert.equal(imageEditTest.status, "success");

    const authFailBefore = calls.length;
    const unsupported = await manager.runProviderTest(admin, "main_ai", {
      test: "vision", modelConfigId: chatB.id,
    });
    assert.equal(unsupported.status, "not_supported");
    assert.equal(calls.length, authFailBefore);
    const connection = await manager.runProviderTest(admin, "main_ai", {
      test: "connection", modelConfigId: chatA.id,
    });
    assert.equal(connection.status, "success");
    const chatTest = await manager.runProviderTest(admin, "main_ai", { test: "chat", modelConfigId: chatA.id });
    assert.equal(chatTest.status, "success");
    const visionTest = await manager.runProviderTest(admin, "main_ai", { test: "vision", modelConfigId: chatA.id });
    assert.equal(visionTest.status, "success");
    const embedConnection = await manager.runProviderTest(admin, "embedding", { test: "connection" });
    assert.equal(embedConnection.status, "success");
    const embedTest = await manager.runProviderTest(admin, "embedding", { test: "embedding" });
    assert.equal(embedTest.status, "success");
    const tested = await configStore.getAdminProvider(admin, "main_ai");
    assert.equal(tested.lastTest?.test, "vision");
    assert.equal(tested.lastTest?.ok, true);

    await assert.rejects(users.updateAdminUser(normal, normalId, { role: "admin" }), /Administrator access is required/);
    const list = await users.listAdminUsers(admin, { search: normal.email });
    assert.equal(list.total, 1);
    assert.equal(list.items[0].id, normalId);
    assert.equal(list.items[0].role, "user");
    const allUsers = await users.listAdminUsers(admin, {});
    assert.equal(allUsers.total, 2);
    const detail = await users.getAdminUserDetail(admin, normalId);
    assert.equal(detail.account.email, normal.email);
    assert.equal(detail.academic.schoolName, "Admin Test High School");
    assert.equal(detail.academic.currentGrade, "12");
    assert.equal(detail.usage.courseCount, 1);
    assert.equal(detail.usage.assignmentCount, 1);
    assert.ok(detail.usage.aiRequestCount > 0);
    assert.ok(detail.usage.aiTokenCount > 0);
    assert.equal(JSON.stringify(detail).includes("PRIVATE-NOTE-CONTENT"), false);

    const allUsage = await usage.getAdminUsage(admin, {});
    assert.ok(allUsage.totals.requests > 0);
    assert.ok(allUsage.totals.tokens > 0);
    assert.ok(allUsage.providers.some(group => group.providerId === main.id));
    assert.ok(allUsage.models.some(group => group.modelName === "chat-b"));
    assert.ok(allUsage.logs.items.some(entry => entry.task === "provider_test"));
    const serializedUsage = JSON.stringify(allUsage);
    for (const secret of ["sk-main-e2e-key", "sk-embed-e2e-key", "sk-image-e2e-key", "SECRET-PROMPT-STRING", "A blue circle"]) {
      assert.equal(serializedUsage.includes(secret), false, `usage must not contain ${secret}`);
    }
    const filtered = await usage.getAdminUsage(admin, {
      provider: main.id, model: "chat-b", task: "general_chat",
    });
    assert.ok(filtered.logs.items.length >= 1);
    assert.ok(filtered.logs.items.every(entry => entry.modelName === "chat-b" && entry.task === "general_chat"));

    const overview = await users.getAdminOverview(admin);
    assert.equal(overview.stats.totalUsers, 2);
    assert.equal(overview.stats.totalCourses, 1);
    assert.ok(overview.stats.totalAiRequests > 0);
    assert.equal(overview.database.connected, true);
    assert.equal(overview.supabase.configured, false);
    assert.equal(overview.providers.filter(provider => provider.source === "admin").length, 3);

    const audit = await auditLogs.getAdminAuditLogs(admin, {});
    assert.ok(audit.options.actions.includes("ai.provider.update"));
    assert.ok(audit.options.actions.includes("ai.provider.test"));
    assert.ok(audit.options.actions.includes("user.update"));
    assert.equal(audit.options.actions.includes("admin.bootstrap"), true);
    assert.equal(JSON.stringify(audit).includes("sk-main-e2e-key"), false);

    await configStore.saveAdminSettings(admin, { ai_features_enabled: false });
    const beforeDisabled = calls.length;
    await assert.rejects(manager.aiChat({
      user: normal, task: "general_chat", messages: [{ role: "user", content: "blocked" }], stream: false,
    }), /disabled/i);
    assert.equal(calls.length, beforeDisabled);
    const disabledLog = db.prepare(`SELECT error_code FROM ai_usage_logs
      WHERE task = 'general_chat' AND status = 'failed' ORDER BY created_at DESC LIMIT 1`).get() as { error_code: string } | undefined;
    assert.equal(disabledLog?.error_code, "ai_disabled");
    await configStore.saveAdminSettings(admin, { ai_features_enabled: true });

    await configStore.saveAdminSettings(admin, { ai_provider_tests_enabled: false });
    await assert.rejects(manager.runProviderTest(admin, "main_ai", { test: "connection" }), /disabled/i);
    await configStore.saveAdminSettings(admin, { ai_provider_tests_enabled: true });

    await configStore.saveAdminSettings(admin, { ai_test_rate_limit_per_minute: 1 });
    await assert.rejects(manager.runProviderTest(admin, "main_ai", { test: "connection" }), /Too many provider tests/i);
    await configStore.saveAdminSettings(admin, { ai_test_rate_limit_per_minute: 10 });

    await configStore.deleteAdminProvider(admin, "main_ai");
    const deletedProvider = await configStore.getAdminProvider(admin, "main_ai");
    assert.equal(deletedProvider.source, "none");
    assert.equal((db.prepare("SELECT count(*) AS count FROM ai_task_routes").get() as { count: number }).count, 0);
    await assert.rejects(manager.aiChat({
      user: normal, task: "general_chat", messages: [{ role: "user", content: "no provider" }], stream: false,
    }), /not configured/i);
    const unconfiguredLog = db.prepare(`SELECT error_code FROM ai_usage_logs
      WHERE task = 'general_chat' AND status = 'failed' ORDER BY created_at DESC LIMIT 1`).get() as { error_code: string } | undefined;
    assert.equal(unconfiguredLog?.error_code, "not_configured");

    const blockedEmail = `blocked-${randomUUID()}@example.test`;
    const blockedId = randomUUID();
    db.prepare("INSERT INTO accounts(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)")
      .run(blockedId, blockedEmail, "Blocked User", "hash", Date.now());
    const blocked = { id: blockedId, email: blockedEmail, name: "Blocked User", guest: false };
    assert.equal((await ensureUserAccess(blocked)).status, "active");
    const now = new Date().toISOString();
    db.prepare("UPDATE user_access SET status = 'disabled', disabled_at = ?, updated_at = ? WHERE user_id = ?")
      .run(now, now, blockedId);
    process.env.OSSD_ADMIN_EMAILS = `${adminEmail},${blockedEmail}`;
    db.prepare("UPDATE user_access SET status = 'disabled', disabled_at = ?, updated_at = ? WHERE user_id = ?")
      .run(now, now, adminId);
    const notPromoted = await ensureUserAccess(blocked);
    assert.equal(notPromoted.role, "user");
    assert.equal(notPromoted.status, "disabled");
    db.prepare("UPDATE user_access SET status = 'active', disabled_at = NULL, updated_at = ? WHERE user_id = ?")
      .run(now, adminId);
  } finally {
    restoreEnv();
    if (db) { try { db.close(); } catch { /* already closed */ } }
    if (fake.listening) {
      fake.closeAllConnections?.();
      await new Promise<void>(resolve => fake.close(() => resolve()));
    }
    if (path.dirname(temp) === root && path.basename(temp).startsWith("ossd-admin-")) rmSync(temp, { recursive: true, force: true });
  }
});
