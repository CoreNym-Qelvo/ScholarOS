import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { AdminRole } from "@/lib/ai-admin";
import type { User } from "./config";
import { sqliteMode } from "./config";
import { atomic, sqlite, withOwner } from "./db";

export type UserAccess = {
  role: AdminRole;
  status: "active" | "disabled";
  lastActiveAt: string | null;
};

export function bootstrapAdminEmails(): Set<string> {
  return new Set((process.env.OSSD_ADMIN_EMAILS || "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean));
}

export function canBootstrapAdmin(user: Pick<User, "email">) {
  return !!user.email && bootstrapAdminEmails().has(user.email.trim().toLowerCase());
}

const iso = (value: unknown): string | null => {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

/**
 * Reads the server-controlled access row, creates a default user row on first
 * access, applies the trusted first-admin allow-list, and updates last activity.
 * A disabled result must be treated as an unauthenticated user by callers.
 */
export async function ensureUserAccess(user: User): Promise<UserAccess> {
  const email = user.email.trim().toLowerCase();
  const bootstrap = canBootstrapAdmin(user);
  if (sqliteMode) {
    return atomic(db => {
      const now = new Date().toISOString();
      let row = db.prepare("SELECT role, status, last_active_at FROM user_access WHERE user_id = ?")
        .get(user.id) as { role: AdminRole; status: "active" | "disabled"; last_active_at: string | null } | undefined;
      if (!row) {
        db.prepare(`INSERT INTO user_access(user_id, role, status, last_active_at, created_at, updated_at)
          VALUES (?, 'user', 'active', ?, ?, ?)`).run(user.id, now, now, now);
        row = { role: "user", status: "active", last_active_at: now };
      }
      if (bootstrap && row.role !== "admin" && row.status === "active") {
        const admins = db.prepare("SELECT COUNT(*) AS count FROM user_access WHERE role = 'admin' AND status = 'active'")
          .get() as { count: number };
        if (!admins.count) {
          db.prepare(`UPDATE user_access SET role = 'admin', status = 'active', disabled_at = NULL, updated_at = ?`
            + ` WHERE user_id = ?`).run(now, user.id);
          db.prepare(`INSERT INTO admin_audit_logs(id, admin_user_id, admin_email, action, target_type, target_id, metadata, created_at)
            VALUES (?, ?, ?, 'admin.bootstrap', 'user', ?, ?, ?)`)
            .run(randomUUID(), user.id, email, user.id, JSON.stringify({ source: "environment" }), now);
          row = { ...row, role: "admin", status: "active" };
        }
      }
      if (row.status === "active") {
        const activeAt = row.last_active_at ? Date.parse(row.last_active_at) : 0;
        if (!activeAt || Date.now() - activeAt > 60_000) {
          const updated = new Date().toISOString();
          db.prepare("UPDATE user_access SET last_active_at = ?, updated_at = ? WHERE user_id = ?")
            .run(updated, updated, user.id);
          row = { ...row, last_active_at: updated };
        }
      }
      return { role: row.role, status: row.status, lastActiveAt: row.last_active_at };
    });
  }
  return withOwner(user, async tx => {
    const now = new Date().toISOString();
    const read = async () => {
      const rows = await tx.execute(sql`select role, status, last_active_at from user_access where user_id = ${user.id} limit 1`);
      const row = rows[0];
      return row ? {
        role: String(row.role) as AdminRole,
        status: String(row.status) as "active" | "disabled",
        last_active_at: iso(row.last_active_at),
      } : null;
    };
    let row = await read();
    if (!row) {
      await tx.execute(sql`insert into user_access(user_id, role, status, last_active_at, created_at, updated_at)
        values (${user.id}, 'user', 'active', ${now}::timestamptz, ${now}::timestamptz, ${now}::timestamptz)
        on conflict (user_id) do nothing`);
      row = await read();
    }
    if (!row) throw new Error("Could not create account access record.");
    if (bootstrap && row.role !== "admin" && row.status === "active") {
      const promoted = await tx.execute(sql`select ossd_bootstrap_admin() as promoted`);
      if (promoted[0]?.promoted === true) {
        row = { ...row, role: "admin", status: "active" };
      }
    }
    if (row.status === "active") {
      const activeAt = row.last_active_at ? Date.parse(row.last_active_at) : 0;
      if (!activeAt || Date.now() - activeAt > 60_000) {
        await tx.execute(sql`select ossd_touch_activity()`);
        row = { ...row, last_active_at: new Date().toISOString() };
      }
    }
    return { role: row.role, status: row.status, lastActiveAt: row.last_active_at };
  }, true);
}

/** Reads an access row without creating a new one (used by admin listings). */
export async function readUserAccess(user: Pick<User, "id">): Promise<UserAccess | null> {
  if (sqliteMode) {
    const row = sqlite().prepare("SELECT role, status, last_active_at FROM user_access WHERE user_id = ?")
      .get(user.id) as { role: AdminRole; status: "active" | "disabled"; last_active_at: string | null } | undefined;
    return row ? { role: row.role, status: row.status, lastActiveAt: row.last_active_at } : null;
  }
  const rows = await withOwner({ id: user.id, email: "", name: "", guest: false }, tx =>
    tx.execute(sql`select role, status, last_active_at from user_access where user_id = ${user.id} limit 1`));
  const row = rows[0];
  return row ? {
    role: String(row.role) as AdminRole,
    status: String(row.status) as "active" | "disabled",
    lastActiveAt: iso(row.last_active_at),
  } : null;
}
