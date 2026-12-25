import { requestLocale } from "@/app/language";
import LegalPage from "@/features/legal";
import { legalTitles } from "@/lib/legal";

type Props = { searchParams: Promise<{ lang?: string }> };

export async function generateMetadata({ searchParams }: Props) {
  const locale = await requestLocale((await searchParams).lang);
  return {
    title: { absolute: "ScholarOS " + legalTitles.privacy[locale] },
    description: locale === "zh" ? "ScholarOS 如何收集、使用、共享、存储和删除 Google 用户数据及学习记录。" :
      "How ScholarOS accesses, uses, shares, protects and deletes Google Account, Calendar, Classroom and student data.",
    alternates: { canonical: "https://scholaros.thisiswang.me/privacy-policy?lang=" + locale },
  };
}

export default async function PrivacyPolicy({ searchParams }: Props) {
  const { lang } = await searchParams;
  return <LegalPage kind="privacy" initialLocale={await requestLocale(lang)} explicit={lang === "zh" || lang === "en"} />;
}
