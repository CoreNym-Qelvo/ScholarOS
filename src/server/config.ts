import path from "node:path";
import type { AdminRole } from "@/lib/ai-admin";

// Read the server's runtime environment even when the build was created on another host.
const env = process.env;
export const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL;
export const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
export const databaseUrl = process.env.DATABASE_URL;
const cloud = !!(supabaseUrl || anonKey || serviceKey || env.VERCEL);
export const localPostgres = env.OSSD_LOCAL_POSTGRES === "1";
if (localPostgres) {
  const url = URL.parse(databaseUrl || "");
  if (cloud || !url || !["postgres:", "postgresql:"].includes(url.protocol) ||
      !["127.0.0.1", "localhost"].includes(url.hostname) || url.search || url.hash ||
      url.username !== "ossd_server" || !url.password || url.pathname.length <= 1) {
    throw new Error("Local PostgreSQL requires a loopback ossd_server DATABASE_URL without Supabase or Vercel.");
  }
}
export const sqliteMode = !cloud && !databaseUrl && !localPostgres;
// Local authentication and private files work with either local database.
export const localMode = sqliteMode || localPostgres;
export const dataRoot = path.resolve(process.env.OSSD_DATA_DIR || ".cache/ossd");
export const uploadLimit = (process.env.VERCEL ? 4 : 20) * 1024 * 1024;
export const bucket = "ossd-materials";

export type User = {
  id: string; email: string; name: string; guest: boolean; signupLocale?: "en" | "zh";
  // Populated by the server access layer. It is never accepted from a client.
  role?: AdminRole;
};
