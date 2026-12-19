import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import {
  apiKeyPreview, decryptSecret, encryptSecret,
} from "../src/server/ai-secrets";
import {
  assertSafeNetworkTarget, validateAuthHeaderName, validateEndpointPath, validateHeaders, validateProviderUrl,
} from "../src/server/ai-security";
import { adapterAvailable, adapterFor, registerAiAdapter } from "../src/server/ai-adapters";
import type { RuntimeProvider } from "../src/server/ai-runtime";

function withEnv(vars: Record<string, string | undefined>, run: () => void | Promise<void>) {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(vars)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const restore = () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  try {
    const result = run();
    if (result instanceof Promise) return result.finally(restore);
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

test("provider API keys are encrypted with AES-256-GCM and never returned by preview helpers", () => {
  const key = randomBytes(32).toString("base64");
  withEnv({ AI_CONFIG_ENCRYPTION_KEY: key }, () => {
    const first = encryptSecret("sk-live-secret", "main_ai");
    const second = encryptSecret("sk-live-secret", "main_ai");
    assert.match(first, /^v1\./);
    assert.notEqual(first, second);
    assert.equal(first.includes("sk-live-secret"), false);
    assert.equal(decryptSecret(first, "main_ai"), "sk-live-secret");
    assert.throws(() => decryptSecret(first, "embedding"), /cannot be decrypted/);
    assert.throws(() => decryptSecret("v1.invalid.invalid.invalid", "main_ai"), /cannot be decrypted/);
    assert.equal(apiKeyPreview("sk-live-secret"), "••••••••cret");
  });
});

test("provider URL validation blocks SSRF, metadata, credentials and unsafe endpoints", async () => {
  await withEnv({ OSSD_AI_ALLOW_PRIVATE_ENDPOINTS: undefined }, async () => {
    for (const value of [
      "http://127.0.0.1:3219/v1", "http://10.0.0.1/v1", "http://172.16.0.1/v1", "http://192.168.1.10/v1",
      "http://169.254.169.254/latest/meta-data", "http://100.100.100.200/v1", "http://[::1]/v1",
      "http://localhost:11434/v1", "http://metadata.google.internal/v1", "http://service.internal/v1",
      "file:///etc/passwd", "ftp://example.com/v1", "https://user:pass@api.example.com/v1", "https://api.example.com/v1#x",
    ]) {
      assert.throws(() => validateProviderUrl(value), /base URL|provider URL|protocol|https/i, value);
    }
    assert.equal(validateProviderUrl("https://api.openai.com/v1").hostname, "api.openai.com");
    await assert.rejects(assertSafeNetworkTarget(new URL("http://127.0.0.1:3219/v1")), /private|loopback|metadata|local/i);
    // Public destinations and public IPv4-mapped IPv6 addresses must remain usable.
    await assertSafeNetworkTarget(new URL("https://8.8.8.8/v1"));
    await assertSafeNetworkTarget(new URL("https://[2606:4700:4700::1111]/v1"));
    await assertSafeNetworkTarget(new URL("https://[::ffff:8.8.8.8]/v1"));
    // A loopback address hidden inside an IPv4-mapped IPv6 address is still blocked.
    await assert.rejects(assertSafeNetworkTarget(new URL("https://[::ffff:127.0.0.1]/v1")), /private|loopback|metadata|local/i);
  });
  await withEnv({ OSSD_AI_ALLOW_PRIVATE_ENDPOINTS: "1" }, async () => {
    assert.equal(validateProviderUrl("http://127.0.0.1:3219/v1").hostname, "127.0.0.1");
    await assertSafeNetworkTarget(new URL("http://127.0.0.1:3219/v1"));
  });
});

test("custom headers and endpoint paths are restricted to safe values", () => {
  assert.equal(validateEndpointPath("/chat/completions", "Chat Endpoint", true), "/chat/completions");
  assert.equal(validateEndpointPath("/images/edits?api-version=1", "Edit Endpoint", true), "/images/edits?api-version=1");
  for (const value of ["https://evil.example/chat", "//evil.example/chat", "/../secret", "chat", "/a\\b", "/a b"]) {
    assert.throws(() => validateEndpointPath(value, "Chat Endpoint", true), /Endpoint|endpoint|required/i);
  }
  assert.deepEqual(validateHeaders({
    "X-API-Version": "2024-10-21", "anthropic-version": "2023-06-01",
  }), { "x-api-version": "2024-10-21", "anthropic-version": "2023-06-01" });
  for (const headers of [
    { authorization: "Bearer secret" }, { host: "evil" }, { cookie: "a=b" }, { "x-forwarded-for": "127.0.0.1" },
    { "proxy-connection": "keep-alive" }, { "bad header": "value" }, { "x-test": "line\nbreak" },
  ]) {
    assert.throws(() => validateHeaders(headers), /header|Header/i);
  }
  assert.equal(validateAuthHeaderName("X-Api-Key"), "x-api-key");
  assert.throws(() => validateAuthHeaderName("host"), /header/i);
});

test("custom provider adapters can be registered without changing the manager", async () => {
  registerAiAdapter("test-protocol", () => ({
    chat: async () => ({ text: "custom adapter reply", tokens: 7, httpStatus: 200 }),
  }));
  assert.equal(adapterAvailable("test-protocol"), true);
  assert.throws(() => registerAiAdapter("invalid name", () => ({})), /Invalid AI adapter name/);
  const provider: RuntimeProvider = {
    source: "admin", id: "provider-id", providerType: "main_ai", providerName: "Custom", displayName: "Custom",
    baseUrl: "https://example.invalid/v1", apiFormat: "custom_adapter", modelName: "custom-model", modelId: "model-id",
    apiKey: null, authMethod: "none", authHeaderName: "x-api-key", headers: {},
    endpoints: { chat: "/chat" }, capabilities: ["chat"], timeoutMs: 5000,
    adapterName: "test-protocol", trustedEnvironment: false,
  };
  const adapter = adapterFor(provider);
  const result = await adapter.chat?.({ messages: [{ role: "user", content: "Hello" }], stream: false }, new AbortController().signal);
  assert.equal(result?.text, "custom adapter reply");
  assert.equal(result?.tokens, 7);
  assert.throws(() => adapterFor({ ...provider, adapterName: "not-installed" }), /not installed/);
});
