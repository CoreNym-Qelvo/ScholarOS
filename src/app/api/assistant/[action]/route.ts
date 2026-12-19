import { requireUser } from "@/server/auth";
import { assistantAction } from "@/server/assistant";
import { errorResponse, HttpError, json, readBody, validOrigin } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    if (!validOrigin(request)) throw new HttpError(403, "Invalid request origin.");
    const user = await requireUser(request);
    const { action } = await params;
    return json(await assistantAction(user, action, await readBody(request), request.signal));
  } catch (error) {
    return errorResponse(error);
  }
}
