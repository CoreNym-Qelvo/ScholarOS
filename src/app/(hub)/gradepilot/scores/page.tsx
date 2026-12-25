import type { Metadata } from "next";
import { GradePilotAllScores } from "@/features/gradepilot/all-scores";

export const metadata: Metadata = { title: "GradePilot · All scores" };

export default function Page() {
  return <GradePilotAllScores />;
}
