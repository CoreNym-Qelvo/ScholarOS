import { randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";

const port = Number(process.env.OSSD_E2E_PORT || 3218);
if (!Number.isInteger(port) || port < 1024 || port > 65534) throw new Error("Invalid test port.");
const baseURL = `http://127.0.0.1:${port}`;
const testDatabase = process.env.OSSD_TEST_DATABASE_URL || "";
if (testDatabase) {
  const url = URL.parse(testDatabase);
  if (!url || !["postgres:", "postgresql:"].includes(url.protocol) || url.hostname !== "127.0.0.1" ||
      url.username !== "ossd_server" || url.pathname !== "/ossd_hub_test" || url.search || url.hash) {
    throw new Error("Playwright requires the isolated local ossd_hub_test database.");
  }
}
export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  timeout: 45000,
  use: {
    baseURL,
    channel: process.platform === "win32" ? "msedge" : undefined,
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `npm run start -- --hostname 127.0.0.1 --port ${port}`,
    url: `${baseURL}/login`,
    reuseExistingServer: false,
    env: {
      APP_URL: baseURL, OSSD_DATA_DIR: testDatabase ? ".cache/ossd-e2e-pg" : ".cache/ossd-e2e",
      NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
      SUPABASE_SERVICE_ROLE_KEY: "", DATABASE_URL: testDatabase, VERCEL: "",
      OSSD_LOCAL_POSTGRES: testDatabase ? "1" : "0", OSSD_PG_AUTOSTART: "0",
      AI_MODEL: "test-tutor", AI_BASE_URL: `http://127.0.0.1:${port + 1}/v1`,
      AI_API_KEY: "test-only", AI_EMBEDDING_MODEL: "",
      OSSD_ADMIN_EMAILS: "admin@ossd.test",
      OSSD_AI_ALLOW_PRIVATE_ENDPOINTS: "1",
      AI_CONFIG_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    },
  },
});
