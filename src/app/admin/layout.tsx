import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@/server/auth";
import { getState } from "@/server/store";
import { AdminShell } from "@/features/admin/shell";
import "@/features/admin/admin.css";

export const metadata: Metadata = { title: "Admin Panel" };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/dashboard");
  const state = await getState(user);
  return <AdminShell
    user={{ id: user.id, name: user.name, email: user.email }}
    initialTheme={state.profile.theme}
    initialLocale={state.profile.locale}
    timezone={state.profile.timezone}
  >{children}</AdminShell>;
}
