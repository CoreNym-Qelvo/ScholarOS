import { requestLocale } from "@/app/language";
import LegalPage from "@/features/legal";
import { legalTitles } from "@/lib/legal";

type Props = { searchParams: Promise<{ lang?: string }> };

export async function generateMetadata({ searchParams }: Props) {
  return { title: legalTitles.terms[await requestLocale((await searchParams).lang)] };
}

export default async function Terms({ searchParams }: Props) {
  const { lang } = await searchParams;
  return <LegalPage kind="terms" initialLocale={await requestLocale(lang)} explicit={lang === "zh" || lang === "en"} />;
}
