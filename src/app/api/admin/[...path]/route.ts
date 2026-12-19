import { z } from "zod";
import { requireAdmin } from "@/server/auth";
import { getAdminOverview, getAdminUserDetail, listAdminUsers, updateAdminUser } from "@/server/admin-users";
import { getAdminAuditLogs } from "@/server/admin-audit-log";
import { getAdminUsage } from "@/server/admin-usage";
import {
  createAdminModel, deleteAdminModel, deleteAdminProvider, getAdminProvider, getAdminRouting, getAdminSettings,
  listProviderSummaries, resetAdminRoute, saveAdminProvider, saveAdminSettings, setAdminRoute, updateAdminModel,
} from "@/server/ai-config-store";
import { runProviderTest } from "@/server/ai-manager";
import { providerTypes, type ProviderType } from "@/lib/ai-admin";
import { errorResponse, HttpError, json, readBody, validOrigin } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 300;

const userQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  role: z.enum(["user", "admin", "all"]).optional(),
  status: z.enum(["active", "disabled", "all"]).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sort: z.enum(["username", "email", "registrationDate", "lastActive", "role", "status"]).optional(),
  order: z.enum(["asc", "desc"]).optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});
const usageQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  provider: z.string().max(200).optional(),
  model: z.string().max(200).optional(),
  task: z.string().max(80).optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});
const auditQuerySchema = z.object({
  action: z.string().max(120).optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});
const routeInputSchema = z.object({ modelConfigId: z.string().uuid() });
const uid = z.string().uuid();
const task = z.string().trim().min(1).max(80);

function queryObject(request: Request) {
  const url = new URL(request.url);
  return Object.fromEntries(url.searchParams.entries()) as Record<string, string>;
}

function providerType(value: string): ProviderType {
  if (!providerTypes.includes(value as ProviderType)) throw new HttpError(404, "Unknown AI provider type.");
  return value as ProviderType;
}

function method(actual: string, ...allowed: string[]) {
  if (!allowed.includes(actual)) throw new HttpError(405, "Method not allowed.");
}

export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const admin = await requireAdmin(request);
    const path = (await params).path;
    if (path.length === 1 && path[0] === "overview") return json(await getAdminOverview(admin));
    if (path.length === 1 && path[0] === "users") {
      return json(await listAdminUsers(admin, userQuerySchema.parse(queryObject(request))));
    }
    if (path.length === 2 && path[0] === "users") {
      return json(await getAdminUserDetail(admin, uid.parse(path[1])));
    }
    if (path.length === 2 && path[0] === "ai" && path[1] === "providers") {
      return json({ providers: await listProviderSummaries(admin) });
    }
    if (path.length === 2 && path[0] === "ai" && path[1] === "routing") {
      return json(await getAdminRouting(admin));
    }
    if (path.length === 2 && path[0] === "ai" && path[1] === "usage") {
      return json(await getAdminUsage(admin, usageQuerySchema.parse(queryObject(request))));
    }
    if (path.length === 3 && path[0] === "ai" && path[1] === "providers") {
      return json(await getAdminProvider(admin, providerType(path[2])));
    }
    if (path.length === 1 && path[0] === "settings") {
      return json({ settings: await getAdminSettings(admin) });
    }
    if (path.length === 1 && path[0] === "audit-logs") {
      return json(await getAdminAuditLogs(admin, auditQuerySchema.parse(queryObject(request))));
    }
    throw new HttpError(404, "Record not found.");
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    if (!validOrigin(request)) throw new HttpError(403, "Invalid request origin.");
    const admin = await requireAdmin(request);
    const path = (await params).path;
    const body = await readBody(request);
    method(request.method, "POST");
    if (path.length === 4 && path[0] === "ai" && path[1] === "providers" && path[3] === "test") {
      return json(await runProviderTest(admin, providerType(path[2]), body));
    }
    if (path.length === 4 && path[0] === "ai" && path[1] === "providers" && path[3] === "models") {
      return json(await createAdminModel(admin, providerType(path[2]), body));
    }
    throw new HttpError(404, "Record not found.");
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    if (!validOrigin(request)) throw new HttpError(403, "Invalid request origin.");
    const admin = await requireAdmin(request);
    const path = (await params).path;
    const body = await readBody(request);
    method(request.method, "PUT");
    if (path.length === 3 && path[0] === "ai" && path[1] === "providers") {
      return json(await saveAdminProvider(admin, providerType(path[2]), body));
    }
    if (path.length === 3 && path[0] === "ai" && path[1] === "routing") {
      const input = routeInputSchema.parse(body);
      await setAdminRoute(admin, task.parse(path[2]) as never, input.modelConfigId);
      return json(await getAdminRouting(admin));
    }
    throw new HttpError(404, "Record not found.");
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    if (!validOrigin(request)) throw new HttpError(403, "Invalid request origin.");
    const admin = await requireAdmin(request);
    const path = (await params).path;
    const body = await readBody(request);
    method(request.method, "PATCH");
    if (path.length === 2 && path[0] === "users") {
      return json(await updateAdminUser(admin, uid.parse(path[1]), body));
    }
    if (path.length === 1 && path[0] === "settings") {
      return json({ settings: await saveAdminSettings(admin, body) });
    }
    if (path.length === 5 && path[0] === "ai" && path[1] === "providers" && path[3] === "models") {
      return json(await updateAdminModel(admin, providerType(path[2]), uid.parse(path[4]), body));
    }
    throw new HttpError(404, "Record not found.");
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    if (!validOrigin(request)) throw new HttpError(403, "Invalid request origin.");
    const admin = await requireAdmin(request);
    const path = (await params).path;
    method(request.method, "DELETE");
    if (path.length === 3 && path[0] === "ai" && path[1] === "providers") {
      await deleteAdminProvider(admin, providerType(path[2]));
      return json({ ok: true });
    }
    if (path.length === 5 && path[0] === "ai" && path[1] === "providers" && path[3] === "models") {
      await deleteAdminModel(admin, providerType(path[2]), uid.parse(path[4]));
      return json({ ok: true });
    }
    if (path.length === 3 && path[0] === "ai" && path[1] === "routing") {
      await resetAdminRoute(admin, task.parse(path[2]) as never);
      return json(await getAdminRouting(admin));
    }
    throw new HttpError(404, "Record not found.");
  } catch (error) {
    return errorResponse(error);
  }
}
