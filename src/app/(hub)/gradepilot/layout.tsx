import type { Metadata } from "next";
import type { ReactNode } from "react";
import { GradePilotProvider } from "@/features/gradepilot/provider";

export const metadata: Metadata = { title: "GradePilot" };

export default function GradePilotLayout({ children }: { children: ReactNode }) {
  return <GradePilotProvider>{children}</GradePilotProvider>;
}
