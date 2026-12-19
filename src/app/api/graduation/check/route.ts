import { graduationCenter } from "@/features/academics/graduation-center";
import { addDays, today } from "@/lib/dates";
import { requireUser } from "@/server/auth";
import { errorResponse, json } from "@/server/http";
import { getRules } from "@/server/rules";
import { getState } from "@/server/store";

export async function GET(request: Request) {
  try {
    const user = await requireUser(request);
    const state = await getState(user);
    const { profile } = state;
    if (!profile.reminders || !profile.expectedGraduation ||
        profile.expectedGraduation > addDays(today(profile.timezone), 30)) {
      return json({ needsAttention: false });
    }
    const rule = (await getRules(user)).find(item => item.id === profile.ruleId);
    return json({ needsAttention: !rule || !graduationCenter(state, rule).ready });
  } catch (error) {
    return errorResponse(error);
  }
}
