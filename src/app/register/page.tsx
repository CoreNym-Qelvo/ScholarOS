import { redirect } from "next/navigation";
import { currentUser } from "@/server/auth";
import { localMode } from "@/server/config";
import { googleLoginAvailable, pendingGoogleEmail } from "@/server/google-login";
import { requestLocale } from "@/app/language";
import { authTitles } from "@/lib/navigation";
import AuthForm from "../login/auth-form";

type Props = { searchParams: Promise<{ lang?: string; google?: string }> };

export async function generateMetadata({ searchParams }: Props) {
  return { title: authTitles.register[await requestLocale((await searchParams).lang)] };
}

export default async function Register({ searchParams }: Props) {
  const user = await currentUser();
  if (user && !user.guest) redirect("/dashboard");
  const { lang, google } = await searchParams;
  const googleEmail = google === "1" ? await pendingGoogleEmail() : null;
  if (google === "1" && !googleEmail) redirect("/login?google=expired");
  return <AuthForm mode="register" local={localMode} initialLocale={await requestLocale(lang)} guest={!!user?.guest}
    google={googleLoginAvailable()} googleEmail={googleEmail ?? undefined} />;
}
