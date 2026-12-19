import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  type AdminDatabaseStatus, type AdminOverview, type AdminRole, type AdminStatus, type AdminSupabaseStatus,
  type AdminUserAcademic, type AdminUserDetail, type AdminUserListResult, type AdminUserRow, type AdminUserUsage,
} from "@/lib/ai-admin";
import type { State } from "@/lib/model";
import { activities } from "@/lib/metrics";
import { adminClient } from "./auth";
import { audit, auditSqlite } from "./admin-audit";
import { assertAdmin, assertSqliteAdmin, withAdmin } from "./admin-db";
import { listProviderSummaries } from "./ai-config-store";
import type { User } from "./config";
import { anonKey, localMode, localPostgres, serviceKey, sqliteMode, supabaseUrl } from "./config";
import { atomic, pg, sqlite, withOwner } from "./db";
import { HttpError } from "./http";

const ACTIVE_WINDOW_DAYS = 30;

export type AdminUserQuery = {
  search?: string;
  role?: AdminRole | "all";
  status?: AdminStatus | "all";
  from?: string;
  to?: string;
  sort?: "username" | "email" | "registrationDate" | "lastActive" | "role" | "status";
  order?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

const accessStatuses = ["active", "disabled"] as const;
const adminRoles = ["user", "admin"] as const;
export const updateAdminUserSchema = z.object({
  role: z.enum(adminRoles).optional(),
  status: z.enum(accessStatuses).optional(),
}).refine(value => value.role !== undefined || value.status !== undefined, "Choose a role or account status to update.");

type Identity = {
  id: string;
  email: string;
  name: string;
  createdAt: string;
  lastSignInAt: string | null;
};

type AccessRow = { role: AdminRole; status: AdminStatus; lastActiveAt: string | null; disabledAt: string | null };
type ProfileLite = { name: string; avatar: string };

const iso = (value: unknown): string | null => {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const text = (value: unknown) => value == null ? "" : String(value);
const dateMs = (value: string | null) => value ? Date.parse(value) || 0 : 0;

function lastActivity(identity: Identity, access: AccessRow | undefined) {
  const candidates = [access?.lastActiveAt, identity.lastSignInAt].filter((value): value is string => !!value);
  return candidates.sort((a, b) => dateMs(b) - dateMs(a))[0] ?? null;
}

function defaultAccess(): AccessRow {
  return { role: "user", status: "active", lastActiveAt: null, disabledAt: null };
}

// ---------------------------------------------------------------------------
// Identity readers (Supabase Admin API in hosted mode; local auth tables locally)
// ---------------------------------------------------------------------------
function cloudIdentity(user: {
  id: string; email?: string | null; created_at?: string | null; last_sign_in_at?: string | null;
  user_metadata?: Record<string, unknown> | null;
}): Identity {
  return {
    id: user.id, email: (user.email || "").trim().toLowerCase(),
    name: text(user.user_metadata?.name).trim(), createdAt: iso(user.created_at) || new Date(0).toISOString(),
    lastSignInAt: iso(user.last_sign_in_at),
  };
}

async function localIdentities(_admin: User): Promise<Identity[]> {
  if (localPostgres) {
    const rows = await pg().execute(sql`select id, email, name, created_at from auth.users
      where email is not null and email <> ''`);
    return rows.map(row => ({
      id: String(row.id), email: String(row.email), name: text(row.name).trim(),
      createdAt: new Date(Number(row.created_at)).toISOString(), lastSignInAt: null,
    }));
  }
  const rows = sqlite().prepare("SELECT id, email, name, created_at FROM accounts WHERE email IS NOT NULL AND email <> ''")
    .all() as { id: string; email: string; name: string; created_at: number }[];
  return rows.map(row => ({
    id: String(row.id), email: String(row.email), name: text(row.name).trim(),
    createdAt: new Date(Number(row.created_at)).toISOString(), lastSignInAt: null,
  }));
}

async function cloudIdentities(): Promise<Identity[]> {
  const client = adminClient();
  const identities: Identity[] = [];
  const perPage = 1000;
  for (let page = 1; ; page++) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage });
    if (error) throw new HttpError(503, "Could not load users from Supabase Auth.");
    const users = data?.users ?? [];
    for (const user of users) {
      const identity = cloudIdentity(user);
      if (identity.email) identities.push(identity);
    }
    if (users.length < perPage) break;
  }
  return identities;
}

async function identitiesForAdmin(admin: User): Promise<Identity[]> {
  await assertAdmin(admin);
  return localMode ? localIdentities(admin) : cloudIdentities();
}

async function identityById(_admin: User, id: string): Promise<Identity | null> {
  if (localPostgres) {
    const rows = await pg().execute(sql`select id, email, name, created_at from auth.users
      where id = ${id} and email is not null and email <> ''`);
    const row = rows[0];
    return row ? {
      id: String(row.id), email: String(row.email), name: text(row.name).trim(),
      createdAt: new Date(Number(row.created_at)).toISOString(), lastSignInAt: null,
    } : null;
  }
  if (sqliteMode) {
    const row = sqlite().prepare("SELECT id, email, name, created_at FROM accounts WHERE id = ? AND email IS NOT NULL AND email <> ''")
      .get(id) as { id: string; email: string; name: string; created_at: number } | undefined;
    return row ? {
      id: String(row.id), email: String(row.email), name: text(row.name).trim(),
      createdAt: new Date(Number(row.created_at)).toISOString(), lastSignInAt: null,
    } : null;
  }
  const { data, error } = await adminClient().auth.admin.getUserById(id);
  if (error || !data?.user) return null;
  const identity = cloudIdentity(data.user);
  return identity.email ? identity : null;
}

// ---------------------------------------------------------------------------
// Access / profile helpers
// ---------------------------------------------------------------------------
async function accessRows(admin: User): Promise<Map<string, AccessRow>> {
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    const rows = sqlite().prepare("SELECT user_id, role, status, last_active_at, disabled_at FROM user_access")
      .all() as { user_id: string; role: AdminRole; status: AdminStatus; last_active_at: string | null; disabled_at: string | null }[];
    return new Map(rows.map(row => [row.user_id, {
      role: row.role, status: row.status, lastActiveAt: row.last_active_at, disabledAt: row.disabled_at,
    }]));
  }
  return withAdmin(admin, async tx => {
    const rows = await tx.execute(sql`select user_id, role, status, last_active_at, disabled_at from user_access`);
    return new Map(rows.map(row => [String(row.user_id), {
      role: String(row.role) as AdminRole, status: String(row.status) as AdminStatus,
      lastActiveAt: iso(row.last_active_at), disabledAt: iso(row.disabled_at),
    }]));
  });
}

async function profileMap(admin: User): Promise<Map<string, ProfileLite>> {
  if (sqliteMode) {
    const rows = sqlite().prepare(`SELECT w.user_id AS user_id,
      json_extract(w.data, '$.profile.name') AS name, json_extract(w.data, '$.profile.avatar') AS avatar
      FROM workspaces w JOIN accounts a ON a.id = w.user_id
      WHERE a.email IS NOT NULL AND a.email <> ''`).all() as { user_id: string; name: string | null; avatar: string | null }[];
    return new Map(rows.map(row => [String(row.user_id), {
      name: row.name ? String(row.name) : "", avatar: row.avatar ? String(row.avatar) : "",
    }]));
  }
  return withAdmin(admin, async tx => {
    const rows = await tx.execute(sql`select user_id, display_name, avatar_url from profiles`);
    return new Map(rows.map(row => [String(row.user_id), {
      name: row.display_name == null ? "" : String(row.display_name),
      avatar: row.avatar_url == null ? "" : String(row.avatar_url),
    }]));
  });
}

function makeRow(identity: Identity, access: AccessRow | undefined, profile: ProfileLite | undefined): AdminUserRow {
  const role = access?.role ?? "user";
  const status = access?.status ?? "active";
  const username = profile?.name?.trim() || identity.name.trim() || identity.email.split("@")[0] || "Student";
  return {
    id: identity.id, username, email: identity.email, avatarUrl: profile?.avatar ?? "",
    role, status, registrationDate: identity.createdAt, lastActive: lastActivity(identity, access),
  };
}

// ---------------------------------------------------------------------------
// User list
// ---------------------------------------------------------------------------
export async function listAdminUsers(admin: User, query: AdminUserQuery): Promise<AdminUserListResult> {
  await assertAdmin(admin);
  const [identities, access, profiles] = await Promise.all([
    localMode ? localIdentities(admin) : cloudIdentities(),
    accessRows(admin), profileMap(admin),
  ]);
  const search = (query.search || "").trim().toLowerCase();
  const from = query.from ? parsedDate(query.from, false) : null;
  const to = query.to ? parsedDate(query.to, true) : null;
  const rows = identities.filter(identity => {
    const accessRow = access.get(identity.id);
    const role = accessRow?.role ?? "user";
    const status = accessRow?.status ?? "active";
    const row = makeRow(identity, accessRow, profiles.get(identity.id));
    if (query.role && query.role !== "all" && role !== query.role) return false;
    if (query.status && query.status !== "all" && status !== query.status) return false;
    const created = dateMs(identity.createdAt);
    if (from !== null && created < from) return false;
    if (to !== null && created > to) return false;
    if (search) {
      return identity.id.toLowerCase().includes(search) || identity.email.toLowerCase().includes(search) ||
        row.username.toLowerCase().includes(search) || identity.name.toLowerCase().includes(search);
    }
    return true;
  }).map(identity => makeRow(identity, access.get(identity.id), profiles.get(identity.id)));

  const sort = query.sort ?? "registrationDate";
  const direction = query.order === "asc" ? 1 : query.order === "desc" ? -1 : 0;
  const compare = (a: AdminUserRow, b: AdminUserRow) => {
    if (sort === "lastActive") {
      return ((dateMs(a.lastActive) - dateMs(b.lastActive)) || a.username.localeCompare(b.username, undefined, { sensitivity: "base" })) * (direction || -1);
    }
    const left = sort === "email" ? a.email : sort === "role" ? a.role : sort === "status" ? a.status : sort === "username" ? a.username : a.registrationDate;
    const right = sort === "email" ? b.email : sort === "role" ? b.role : sort === "status" ? b.status : sort === "username" ? b.username : b.registrationDate;
    if (sort === "registrationDate") return ((dateMs(left) - dateMs(right)) || a.username.localeCompare(b.username, undefined, { sensitivity: "base" })) * (direction || -1);
    return (String(left).localeCompare(String(right), undefined, { sensitivity: "base" }) ||
      a.username.localeCompare(b.username, undefined, { sensitivity: "base" })) * (direction || 1);
  };
  rows.sort(compare);
  const total = rows.length;
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
  const page = Math.max(1, query.page ?? 1);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return { items: rows.slice((page - 1) * pageSize, page * pageSize), total, page, pageSize, pages };
}

function parsedDate(value: string, endOfDay: boolean) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return Date.parse(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  }
  return Date.parse(value);
}

// ---------------------------------------------------------------------------
// User detail
// ---------------------------------------------------------------------------
function academicFromProfile(profile: unknown, courseCount: number): AdminUserAcademic {
  const data = profile && typeof profile === "object" ? profile as Record<string, unknown> : {};
  const field = (key: string) => typeof data[key] === "string" ? String(data[key]) : "";
  return {
    schoolName: field("schoolName"), currentGrade: field("currentGrade"), expectedGraduation: field("expectedGraduation"),
    ossdCourseCount: courseCount,
  };
}

function localCourseCounts(state: State | null): { courses: number; assignments: number; activities: number } {
  if (!state) return { courses: 0, assignments: 0, activities: 0 };
  let activityCount = 0;
  try { activityCount = activities(state).length; } catch { activityCount = 0; }
  return { courses: Array.isArray(state.courses) ? state.courses.length : 0,
    assignments: Array.isArray(state.assignments) ? state.assignments.length : 0, activities: activityCount };
}

type AiUsageCounts = { requests: number; tokens: number; success: number; failed: number; lastAt: string | null };

function usageCounts(row: Record<string, unknown> | undefined): AiUsageCounts {
  return {
    requests: Number(row?.requests ?? 0), tokens: Number(row?.tokens ?? 0), success: Number(row?.success ?? 0),
    failed: Number(row?.failed ?? 0), lastAt: iso(row?.last_at),
  };
}

function sqliteUsage(userId: string): AiUsageCounts {
  const row = sqlite().prepare(`SELECT count(*) AS requests, coalesce(sum(total_tokens),0) AS tokens,
    sum(CASE WHEN status='success' THEN 1 ELSE 0 END) AS success, sum(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
    max(created_at) AS last_at FROM ai_usage_logs WHERE user_id = ?`).get(userId) as Record<string, unknown> | undefined;
  return usageCounts(row);
}

async function postgresUsage(admin: User, userId: string): Promise<AiUsageCounts> {
  return withAdmin(admin, async tx => {
    const rows = await tx.execute(sql`select count(*)::int as requests, coalesce(sum(total_tokens),0)::bigint as tokens,
      count(*) filter (where status = 'success')::int as success, count(*) filter (where status = 'failed')::int as failed,
      max(created_at) as last_at from ai_usage_logs where user_id = ${userId}`);
    return usageCounts(rows[0] as Record<string, unknown> | undefined);
  });
}

export async function getAdminUserDetail(admin: User, userId: string): Promise<AdminUserDetail> {
  await assertAdmin(admin);
  const identity = await identityById(admin, userId);
  if (!identity) throw new HttpError(404, "User not found.");
  const access = (await accessRows(admin)).get(identity.id) ?? defaultAccess();
  const profiles = await profileMap(admin);
  const row = makeRow(identity, access, profiles.get(identity.id));
  let profileData: unknown = null;
  let courseCount = 0;
  let assignmentCount = 0;
  let learningActivityCount = 0;
  if (sqliteMode) {
    const workspace = sqlite().prepare("SELECT data FROM workspaces WHERE user_id = ?").get(identity.id) as { data: string } | undefined;
    let state: State | null = null;
    if (workspace) {
      try { state = JSON.parse(workspace.data) as State; profileData = state.profile; } catch { state = null; }
    }
    const counts = localCourseCounts(state);
    courseCount = counts.courses; assignmentCount = counts.assignments; learningActivityCount = counts.activities;
    const usage = sqliteUsage(identity.id);
    return {
      account: { ...row, guest: false },
      academic: academicFromProfile(profileData, courseCount),
      usage: usageDetail(courseCount, assignmentCount, learningActivityCount, usage),
    };
  }
  const counts = await withAdmin(admin, async tx => {
    const profileRows = await tx.execute(sql`select data from profiles where user_id = ${identity.id}`);
    const rows = await tx.execute(sql`select
      (select count(*)::int from courses where user_id = ${identity.id}) as course_count,
      (select count(*)::int from assignments where user_id = ${identity.id}) as assignment_count,
      (select count(*)::int from study_activities where user_id = ${identity.id}) as activity_count`);
    const usage = await tx.execute(sql`select count(*)::int as requests, coalesce(sum(total_tokens),0)::bigint as tokens,
      count(*) filter (where status = 'success')::int as success, count(*) filter (where status = 'failed')::int as failed,
      max(created_at) as last_at from ai_usage_logs where user_id = ${identity.id}`);
    return { profileData: profileRows[0]?.data ?? null, counts: rows[0], usage: usageCounts(usage[0] as Record<string, unknown> | undefined) };
  });
  profileData = counts.profileData;
  courseCount = Number(counts.counts?.course_count ?? 0);
  assignmentCount = Number(counts.counts?.assignment_count ?? 0);
  learningActivityCount = Number(counts.counts?.activity_count ?? 0);
  return {
    account: { ...row, guest: false },
    academic: academicFromProfile(profileData, courseCount),
    usage: usageDetail(courseCount, assignmentCount, learningActivityCount, counts.usage),
  };
}

function usageDetail(courseCount: number, assignmentCount: number, learningActivityCount: number, usage: AiUsageCounts): AdminUserUsage {
  return {
    courseCount, assignmentCount, learningActivityCount,
    aiRequestCount: usage.requests, aiTokenCount: usage.tokens,
    aiSuccessCount: usage.success, aiFailedCount: usage.failed, lastAiRequestAt: usage.lastAt,
  };
}

// ---------------------------------------------------------------------------
// Role / status updates
// ---------------------------------------------------------------------------
export async function updateAdminUser(
  admin: User, userId: string, rawInput: unknown,
): Promise<{ ok: true; role: AdminRole; status: AdminStatus }> {
  const input = updateAdminUserSchema.parse(rawInput);
  await assertAdmin(admin);
  const identity = await identityById(admin, userId);
  if (!identity) throw new HttpError(404, "User not found.");
  const now = new Date().toISOString();
  if (sqliteMode) {
    let result: { role: AdminRole; status: AdminStatus } = { role: "user", status: "active" };
    atomic(db => {
      assertSqliteAdmin(admin);
      const current = db.prepare("SELECT role, status, disabled_at FROM user_access WHERE user_id = ?").get(userId) as
        { role: AdminRole; status: AdminStatus; disabled_at: string | null } | undefined;
      const beforeRole = current?.role ?? "user";
      const beforeStatus = current?.status ?? "active";
      const role = input.role ?? beforeRole;
      const status = input.status ?? beforeStatus;
      const roleChanged = role !== beforeRole;
      const statusChanged = status !== beforeStatus;
      if (!roleChanged && !statusChanged) {
        result = { role, status };
        return;
      }
      if (roleChanged && admin.id === userId) throw new HttpError(422, "You cannot change your own administrator role.");
      if (beforeRole === "admin" && beforeStatus === "active" && (role !== "admin" || status !== "active")) {
        const admins = db.prepare("SELECT COUNT(*) AS count FROM user_access WHERE role = 'admin' AND status = 'active'").get() as { count: number };
        if (admins.count <= 1) throw new HttpError(422, "At least one active administrator is required.");
      }
      const changes: Record<string, { from: string; to: string }> = {};
      if (roleChanged) changes.role = { from: beforeRole, to: role };
      if (statusChanged) changes.status = { from: beforeStatus, to: status };
      auditSqlite(db, { admin, action: "user.update", targetType: "user", targetId: userId, metadata: { changes } });
      if (current) {
        db.prepare("UPDATE user_access SET role = ?, status = ?, disabled_at = ?, updated_at = ? WHERE user_id = ?")
          .run(role, status, status === "disabled" ? (current.disabled_at ?? now) : null, now, userId);
      } else {
        db.prepare("INSERT INTO user_access(user_id, role, status, disabled_at, created_at, updated_at) VALUES (?,?,?,?,?,?)")
          .run(userId, role, status, status === "disabled" ? now : null, now, now);
      }
      if (status === "disabled") db.prepare("DELETE FROM tokens WHERE user_id = ?").run(userId);
      if (status === "active" && statusChanged) db.prepare("DELETE FROM tokens WHERE user_id = ?").run(userId);
      result = { role, status };
    });
    return { ok: true, ...result };
  }
  let statusChangedForRevocation = false;
  const result = await withAdmin(admin, async tx => {
    const currentRows = await tx.execute(sql`select role, status, disabled_at from user_access where user_id = ${userId} for update`);
    const current = currentRows[0];
    const beforeRole = (current?.role ?? "user") as AdminRole;
    const beforeStatus = (current?.status ?? "active") as AdminStatus;
    const role = input.role ?? beforeRole;
    const status = input.status ?? beforeStatus;
    const roleChanged = role !== beforeRole;
    const statusChanged = status !== beforeStatus;
    if (!roleChanged && !statusChanged) return { role, status };
    if (roleChanged && admin.id === userId) throw new HttpError(422, "You cannot change your own administrator role.");
    statusChangedForRevocation = statusChanged;
    if (beforeRole === "admin" && beforeStatus === "active" && (role !== "admin" || status !== "active")) {
      const admins = await tx.execute(sql`select user_id from user_access where role = 'admin' and status = 'active' for update`);
      if (admins.length <= 1) throw new HttpError(422, "At least one active administrator is required.");
    }
    const changes: Record<string, { from: string; to: string }> = {};
    if (roleChanged) changes.role = { from: beforeRole, to: role };
    if (statusChanged) changes.status = { from: beforeStatus, to: status };
    // The audit row is inserted before a possible self-demotion so the admin
    // RLS policy still recognizes the caller.
    await audit(tx, { admin, action: "user.update", targetType: "user", targetId: userId, metadata: { changes } });
    if (current) {
      await tx.execute(sql`update user_access set role = ${role}, status = ${status},
        disabled_at = ${status === "disabled" ? (iso(current.disabled_at) ?? now) : null}::timestamptz, updated_at = ${now}::timestamptz
        where user_id = ${userId}`);
    } else {
      await tx.execute(sql`insert into user_access(user_id, role, status, disabled_at, created_at, updated_at)
        values (${userId}, ${role}, ${status}, ${status === "disabled" ? now : null}::timestamptz, ${now}::timestamptz, ${now}::timestamptz)`);
    }
    return { role, status };
  }, true);
  // Local login sessions are immediately invalidated on disable. The access row
  // remains the authoritative check for every request in every deployment.
  if (localMode && statusChangedForRevocation) {
    try { await pg().execute(sql`delete from auth.tokens where user_id = ${userId}`); }
    catch { /* token expiry and the access check still block the account */ }
  }
  return { ok: true, ...result };
}

// ---------------------------------------------------------------------------
// Dashboard overview
// ---------------------------------------------------------------------------
function idList(ids: string[]) {
  return ids.length ? sql`(${sql.join(ids.map(id => sql`${id}::uuid`), sql`, `)})` : sql`(null::uuid)`;
}

async function overviewTotals(admin: User, ids: string[]) {
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    const courses = sqlite().prepare(`SELECT count(*) AS count FROM workspaces w
      JOIN accounts a ON a.id = w.user_id, json_each(w.data, '$.courses') c
      WHERE a.email IS NOT NULL AND a.email <> ''`).get() as { count: number };
    const usage = sqlite().prepare(`SELECT count(*) AS requests,
      coalesce(sum(CASE WHEN l.status='success' THEN 1 ELSE 0 END),0) AS success,
      coalesce(sum(CASE WHEN l.status='failed' THEN 1 ELSE 0 END),0) AS failed,
      coalesce(sum(l.total_tokens),0) AS tokens, avg(l.latency_ms) AS avg_ms
      FROM ai_usage_logs l JOIN accounts a ON a.id = l.user_id
      WHERE a.email IS NOT NULL AND a.email <> ''`).get() as Record<string, unknown>;
    return { courses: Number(courses.count), usage: {
      requests: Number(usage.requests), success: Number(usage.success), failed: Number(usage.failed),
      tokens: Number(usage.tokens), averageMs: usage.avg_ms == null ? null : Number(usage.avg_ms),
    } };
  }
  if (!ids.length) return { courses: 0, usage: { requests: 0, success: 0, failed: 0, tokens: 0, averageMs: null } };
  return withAdmin(admin, async tx => {
    const filters = idList(ids);
    const courses = await tx.execute(sql`select count(*)::int as count from courses where user_id in ${filters}`);
    const usage = await tx.execute(sql`select count(*)::int as requests,
      count(*) filter (where status = 'success')::int as success,
      count(*) filter (where status = 'failed')::int as failed,
      coalesce(sum(total_tokens),0)::bigint as tokens, avg(latency_ms)::double precision as avg_ms
      from ai_usage_logs where user_id in ${filters}`);
    const row = usage[0];
    return { courses: Number(courses[0]?.count ?? 0), usage: {
      requests: Number(row?.requests ?? 0), success: Number(row?.success ?? 0), failed: Number(row?.failed ?? 0),
      tokens: Number(row?.tokens ?? 0), averageMs: row?.avg_ms == null ? null : Number(row.avg_ms),
    } };
  });
}

async function databaseStatus(): Promise<AdminDatabaseStatus> {
  const checkedAt = new Date().toISOString();
  const start = Date.now();
  try {
    if (sqliteMode) sqlite().prepare("SELECT 1").get();
    else await pg().execute(sql`select 1`);
    return {
      engine: sqliteMode ? "sqlite" : "postgresql", mode: localMode ? "local" : "cloud",
      connected: true, latencyMs: Date.now() - start, error: null, checkedAt,
    };
  } catch {
    return {
      engine: sqliteMode ? "sqlite" : "postgresql", mode: localMode ? "local" : "cloud",
      connected: false, latencyMs: null, error: "Database health check failed.", checkedAt,
    };
  }
}

async function supabaseStatus(): Promise<AdminSupabaseStatus> {
  const checkedAt = new Date().toISOString();
  if (localMode) return { configured: false, connected: false, message: "Local authentication mode", checkedAt };
  const configured = !!(supabaseUrl && anonKey && serviceKey);
  if (!configured) return { configured: false, connected: false, message: "Supabase Auth is not fully configured.", checkedAt };
  try {
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 5000));
    const { error } = await Promise.race([adminClient().auth.admin.listUsers({ page: 1, perPage: 1 }), timeout]);
    if (error) return { configured, connected: false, message: "Supabase Auth rejected the service check.", checkedAt };
    return { configured, connected: true, message: "Connected", checkedAt };
  } catch {
    return { configured, connected: false, message: "Supabase Auth is not reachable.", checkedAt };
  }
}

export async function getAdminOverview(admin: User): Promise<AdminOverview> {
  await assertAdmin(admin);
  const [identities, access, providers] = await Promise.all([
    localMode ? localIdentities(admin) : cloudIdentities(),
    accessRows(admin),
    listProviderSummaries(admin),
  ]);
  const cutoff = Date.now() - ACTIVE_WINDOW_DAYS * 86400_000;
  let activeUsers = 0, newUsers = 0;
  for (const identity of identities) {
    const accessRow = access.get(identity.id);
    const status = accessRow?.status ?? "active";
    const activity = lastActivity(identity, accessRow);
    if (status === "active" && activity && dateMs(activity) >= cutoff) activeUsers++;
    if (dateMs(identity.createdAt) >= cutoff) newUsers++;
  }
  const ids = identities.map(identity => identity.id);
  const [totals, database, supabase] = await Promise.all([overviewTotals(admin, ids), databaseStatus(), supabaseStatus()]);
  const requests = totals.usage.requests;
  return {
    stats: {
      totalUsers: identities.length, activeUsers, newUsers, totalCourses: totals.courses,
      totalAiRequests: requests, successfulAiRequests: totals.usage.success, failedAiRequests: totals.usage.failed,
      aiSuccessRate: requests ? Math.round((totals.usage.success / requests) * 1000) / 10 : null,
      totalTokens: totals.usage.tokens, averageResponseMs: totals.usage.averageMs == null ? null : Math.round(totals.usage.averageMs),
      activeWindowDays: ACTIVE_WINDOW_DAYS,
    },
    providers, database, supabase,
  };
}
