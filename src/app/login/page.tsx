import { redirect } from "next/navigation";
import { currentUser } from "@/server/auth";
import { localMode } from "@/server/config";
import { requestLocale } from "@/app/language";
import AuthForm from "./auth-form";

export const metadata = { title: "Sign in" };

export default async function Login({ searchParams }: {
  searchParams: Promise<{ reset?: string; forgot?: string; lang?: string; expired?: string }>;
}) {
  const { reset, forgot, lang, expired } = await searchParams;
  const mode = reset === "1" ? "password" : forgot === "1" ? "reset" : "login";
  const user = await currentUser();
  if (user && !user.guest && mode === "login") redirect("/dashboard");
  return <AuthForm key={mode} mode={mode} local={localMode} initialLocale={await requestLocale(lang)}
    explicit={lang==="zh" || lang==="en"} guest={!!user?.guest} expired={expired === "1"} />;
}
