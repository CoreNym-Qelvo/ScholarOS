import { redirect } from "next/navigation";
import { currentUser } from "@/server/auth";
import { localMode } from "@/server/config";
import { googleLoginAvailable } from "@/server/google-login";
import { requestLocale } from "@/app/language";
import { authTitles } from "@/lib/navigation";
import AuthForm from "./auth-form";

type Params = { reset?: string; forgot?: string; lang?: string; expired?: string; google?: string };
type Props = { searchParams: Promise<Params> };

function loginMode({ reset, forgot }: Params) {
  return reset === "1" ? "password" : forgot === "1" ? "reset" : "login";
}

export async function generateMetadata({ searchParams }: Props) {
  const params = await searchParams;
  return { title: authTitles[loginMode(params)][await requestLocale(params.lang)] };
}

export default async function Login({ searchParams }: Props) {
  const params = await searchParams;
  const { lang, expired } = params;
  const mode = loginMode(params);
  const user = await currentUser();
  if (user && !user.guest && mode === "login") redirect("/dashboard");
  return <AuthForm key={mode} mode={mode} local={localMode} initialLocale={await requestLocale(lang)}
    explicit={lang==="zh" || lang==="en"} guest={!!user?.guest} expired={expired === "1"}
    google={googleLoginAvailable()} googleError={params.google} />;
}
