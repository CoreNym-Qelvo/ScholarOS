import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/tables.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL || "" },
  strict: true,
});
