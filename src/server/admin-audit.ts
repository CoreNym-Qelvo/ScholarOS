import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { User } from "./config";
import type { DatabaseSync } from "node:sqlite";
import type { Transaction } from "./db";

export type AuditEntry = {
  admin: User;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
};

const now = () => new Date().toISOString();

/** Writes the immutable server-side audit entry inside the caller's transaction. */
export async function audit(tx: Transaction, entry: AuditEntry) {
  await tx.execute(sql`insert into admin_audit_logs
    (id, admin_user_id, admin_email, action, target_type, target_id, metadata, created_at)
    values (${randomUUID()}, ${entry.admin.id}, ${entry.admin.email.toLowerCase()}, ${entry.action},
      ${entry.targetType}, ${entry.targetId ?? null}, ${JSON.stringify(entry.metadata ?? {})}::jsonb, ${now()}::timestamptz)`);
}

export function auditSqlite(db: DatabaseSync, entry: AuditEntry) {
  db.prepare(`insert into admin_audit_logs
    (id, admin_user_id, admin_email, action, target_type, target_id, metadata, created_at)
    values (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(randomUUID(), entry.admin.id, entry.admin.email.toLowerCase(), entry.action,
      entry.targetType, entry.targetId ?? null, JSON.stringify(entry.metadata ?? {}), now());
}
