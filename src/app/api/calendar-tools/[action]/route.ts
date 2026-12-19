import { requireUser } from "@/server/auth";
import { timingSafeEqual } from "node:crypto";
import { aiTaskAvailable } from "@/server/ai-manager";
import { calendarJobSecret, disconnectGoogle, finishGoogle, googleStatus, startGoogle, syncConnectedGoogle, syncDueGoogle, syncGoogle } from "@/server/calendar-google";
import { applyStudy, previewStudy } from "@/server/calendar-planner";
import { emailReminderAvailable, sendCalendarReminders } from "@/server/calendar-reminders";
import { errorResponse, HttpError, json, readBody, validOrigin } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
type Route = { params: Promise<{ action: string }> };

function calendarRedirect(status: string) {
  return new Response(null, { status: 303, headers: {
    location: `/calendar?google=${status}`, "cache-control": "no-store, private", "referrer-policy": "no-referrer",
  } });
}

export async function GET(request: Request, route: Route) {
  const { action } = await route.params;
  if (action === "google-callback") {
    try {
      await finishGoogle(await requireUser(request), new URL(request.url));
      return calendarRedirect("connected");
    } catch {
      return calendarRedirect("failed");
    }
  }
  try {
    const user = await requireUser(request);
    if (action === "preview") return json({ aiAvailable: await aiTaskAvailable(user, "study_planning") });
    if (action === "settings") return json({ google: await googleStatus(user), emailAvailable: emailReminderAvailable(user) });
    throw new HttpError(404, "Record not found.");
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, route: Route) {
  try {
    const { action } = await route.params;
    if (action === "google-job") {
      const secret = calendarJobSecret();
      const supplied = Buffer.from(request.headers.get("authorization") ?? "");
      const expected = Buffer.from(`Bearer ${secret ?? ""}`);
      if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        throw new HttpError(401, "Calendar job authorization failed.");
      }
      return json(await syncDueGoogle(request.signal));
    }
    if (action === "reminders") {
      const result = await sendCalendarReminders(request);
      return json(result, result.failed ? 502 : 200);
    }
    if (!validOrigin(request)) throw new HttpError(403, "Invalid request origin.");
    const user = await requireUser(request);
    switch (action) {
      case "preview": return json(await previewStudy(user, await readBody(request), request.signal));
      case "apply": return json(await applyStudy(user, await readBody(request)));
      case "google-start": return json(await startGoogle(user));
      case "google-sync": return json(await syncGoogle(user, request.signal));
      case "google-refresh": return json(await syncConnectedGoogle(user, request.signal));
      case "google-disconnect": return json(await disconnectGoogle(user));
      default: throw new HttpError(404, "Record not found.");
    }
  } catch (error) {
    return errorResponse(error);
  }
}
