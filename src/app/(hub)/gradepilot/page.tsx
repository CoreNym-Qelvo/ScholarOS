import type { Metadata } from "next";
import { GradePilotOverview } from "@/features/gradepilot/overview";

export const metadata: Metadata = { title: "GradePilot Overview" };

export default function Page() {
  return <GradePilotOverview />;
}
