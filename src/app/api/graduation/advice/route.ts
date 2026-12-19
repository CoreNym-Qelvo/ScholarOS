import { requireUser } from "@/server/auth";
import { generateGraduationAdvice } from "@/server/graduation-ai";
import { errorResponse, HttpError, json, validOrigin } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    if (!validOrigin(request)) throw new HttpError(403, "Invalid request origin.");
    const user = await requireUser(request);
    return json(await generateGraduationAdvice(user, request.signal));
  } catch (error) {
    return errorResponse(error);
  }
}
