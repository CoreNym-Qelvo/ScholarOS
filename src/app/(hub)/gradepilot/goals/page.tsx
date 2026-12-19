import type { Metadata } from "next";
import { GradePilotGoals } from "@/features/gradepilot/goals";

export const metadata: Metadata = { title: "GradePilot · University Goals" };

export default function Page() {
  return <GradePilotGoals />;
}
