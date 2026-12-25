import type { z } from "zod";
import { requireUser } from "@/server/auth";
import { errorResponse, HttpError, json, readBody, validOrigin } from "@/server/http";
import {
  assessmentInputSchema,
  deleteInputSchema,
  getGradeAnalysisReport,
  goalInputSchema,
  loadGradePilot,
  saveAssessment,
  saveGoal,
  deleteAssessment,
  deleteGoal,
} from "@/server/gradepilot-store";
import { syncApply, syncApplySchema, syncPreview } from "@/server/gradepilot-sync";
import { generateGradeAnalysis } from "@/server/gradepilot-ai";
import { loadAssessmentCore } from "@/server/assessment-core";

export const runtime = "nodejs";
export const maxDuration = 300;

function parse<T extends z.ZodType>(schema: T, body: unknown, message: string): z.infer<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new HttpError(422, message);
  return parsed.data;
}

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    if (!validOrigin(request)) throw new HttpError(403, "Invalid request origin.");
    const user = await requireUser(request);
    const { action } = await params;
    const body = await readBody(request);
    switch (action) {
      case "load":
        return json(await loadGradePilot(user));
      case "assessment.save":
        return json(await saveAssessment(user, parse(assessmentInputSchema, body, "Check the assessment details.")));
      case "assessment.delete":
        return json(await deleteAssessment(user, parse(deleteInputSchema, body, "Choose an assessment to delete.").id));
      case "goal.save":
        return json(await saveGoal(user, parse(goalInputSchema, body, "Check the goal details.")));
      case "goal.delete":
        return json(await deleteGoal(user, parse(deleteInputSchema, body, "Choose a goal to delete.").id));
      case "sync.preview":
        return json(await syncPreview(user));
      case "sync.apply":
        return json(await syncApply(user, parse(syncApplySchema, body, "Check the selected sync items.")));
      case "core.load":
        return json(await loadAssessmentCore(user));
      case "analysis.generate":
        return json(await generateGradeAnalysis(user, request.signal));
      case "analysis.report":
        return json(await getGradeAnalysisReport(user, parse(deleteInputSchema, body, "Choose a report to open.").id));
      default:
        throw new HttpError(404, "Record not found.");
    }
  } catch (error) {
    return errorResponse(error);
  }
}
