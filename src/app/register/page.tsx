import { redirect } from "next/navigation";
import { currentUser } from "@/server/auth";
import { localMode } from "@/server/config";
import { requestLocale } from "@/app/language";
import AuthForm from "../login/auth-form";

export const metadata = { title: "Create account" };

export default async function Register({ searchParams }: { searchParams: Promise<{ lang?: string }> }) {
  const user = await currentUser();
  if (user && !user.guest) redirect("/dashboard");
  const { lang } = await searchParams;
  return <AuthForm mode="register" local={localMode} initialLocale={await requestLocale(lang)} guest={!!user?.guest} />;
}
