import { sql } from "drizzle-orm";
import type { AdminAuditLogResult, AdminAuditLogRow } from "@/lib/ai-admin";
import { assertSqliteAdmin, withAdmin } from "./admin-db";
import type { User } from "./config";
import { sqliteMode } from "./config";
import { sqlite } from "./db";

export type AdminAuditQuery = { action?: string; page?: number; pageSize?: number };

const iso = (value: unknown) => value instanceof Date ? value.toISOString() : String(value ?? "");

export async function getAdminAuditLogs(admin: User, query: AdminAuditQuery): Promise<AdminAuditLogResult> {
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
  const page = Math.max(1, query.page ?? 1);
  const action = query.action?.trim() || null;
  const offset = (page - 1) * pageSize;
  let rows: Record<string, unknown>[];
  let total: number;
  let actions: string[];
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    const db = sqlite();
    const where = action ? "WHERE action = ?" : "";
    const params = action ? [action] : [];
    total = Number((db.prepare(`SELECT count(*) AS count FROM admin_audit_logs ${where}`).get(...params) as { count: number }).count);
    rows = db.prepare(`SELECT id, admin_user_id, admin_email, action, target_type, target_id, metadata, created_at
      FROM admin_audit_logs ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset) as Record<string, unknown>[];
    actions = (db.prepare("SELECT DISTINCT action FROM admin_audit_logs ORDER BY action").all() as { action: string }[])
      .map(row => row.action);
  } else {
    const result = await withAdmin(admin, async tx => {
      const where = action ? sql`where action = ${action}` : sql``;
      const countRows = await tx.execute(sql`select count(*)::int as count from admin_audit_logs ${where}`);
      const listRows = await tx.execute(sql`select id, admin_user_id, admin_email, action, target_type, target_id, metadata, created_at
        from admin_audit_logs ${where} order by created_at desc, id desc limit ${pageSize} offset ${offset}`);
      const actionRows = await tx.execute(sql`select distinct action from admin_audit_logs order by action`);
      return { countRows, listRows, actionRows };
    });
    total = Number(result.countRows[0]?.count ?? 0);
    rows = result.listRows as Record<string, unknown>[];
    actions = result.actionRows.map(row => String(row.action));
  }
  const items: AdminAuditLogRow[] = rows.map(row => ({
    id: String(row.id), adminUserId: row.admin_user_id == null ? null : String(row.admin_user_id),
    adminEmail: String(row.admin_email ?? ""), action: String(row.action), targetType: String(row.target_type),
    targetId: row.target_id == null ? null : String(row.target_id),
    metadata: typeof row.metadata === "string" ? safeParse(row.metadata) : row.metadata ?? {},
    createdAt: iso(row.created_at),
  }));
  return { items, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)), options: { actions } };
}

function safeParse(value: string) {
  try { return JSON.parse(value); } catch { return {}; }
}
