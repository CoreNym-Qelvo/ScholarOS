import { cookies } from "next/headers";
import { languageCookie, type Locale } from "@/lib/language";

export async function requestLocale(lang?: string): Promise<Locale> {
  if (lang === "en" || lang === "zh") return lang;
  return (await cookies()).get(languageCookie)?.value === "zh" ? "zh" : "en";
}
