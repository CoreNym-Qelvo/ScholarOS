"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Brand } from "@/components/brand";
import { LanguageSwitch } from "@/components/ui";
import { pageTitle } from "@/lib/brand";
import { legalDocument, legalTitles, legalUpdated, type LegalKind } from "@/lib/legal";
import { syncLanguage, type Locale } from "@/lib/language";
import "@/app/legal.css";

export function LegalLinks({ locale, className }: { locale: Locale; className?: string }) {
  const chinese = locale === "zh";
  const href = (path: string) => `${path}?lang=${locale}`;
  return <nav className={className ?? "legal-links"} aria-label={chinese ? "法律信息" : "Legal"}>
    <Link href={href("/privacy")}>{chinese ? "隐私协议" : "Privacy Policy"}</Link>
    <span aria-hidden="true">·</span>
    <Link href={href("/terms")}>{chinese ? "用户协议" : "Terms of Use"}</Link>
  </nav>;
}

export default function LegalPage({ kind, initialLocale, explicit }: {
  kind: LegalKind; initialLocale: Locale; explicit?: boolean;
}) {
  const [chosen, setChosen] = useState<Locale | undefined>(explicit ? initialLocale : undefined);
  const locale = chosen ?? initialLocale;
  const chinese = locale === "zh";
  const title = legalTitles[kind][locale];
  const other = kind === "privacy" ? "terms" : "privacy";
  useEffect(() => {
    syncLanguage(locale);
    document.title = pageTitle(title);
  }, [locale, title]);
  function switchLanguage(next: Locale) {
    setChosen(next);
    const url = new URL(location.href);
    url.searchParams.set("lang", next);
    window.history.replaceState(null, "", url);
  }
  return <main className="legal-screen" lang={chinese ? "zh-CN" : "en"}>
    <header className="between">
      <Brand/>
      <LanguageSwitch locale={locale} onSwitch={switchLanguage}/>
    </header>
    <article className="legal-content">
      <p className="legal-kicker">{chinese ? "ScholarOS 法律信息" : "ScholarOS legal"}</p>
      <h1>{title}</h1>
      <p className="muted">{chinese ? `最近更新：${legalUpdated.zh}` : `Last updated: ${legalUpdated.en}`}</p>
      {legalDocument(kind, locale).map(section => <section key={section.title}>
        <h2>{section.title}</h2>
        {section.paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
        {section.items && <ul>{section.items.map(item => <li key={item}>{item}</li>)}</ul>}
      </section>)}
      <p className="legal-switch">
        {chinese ? "另请阅读" : "Also read"}{" "}
        <Link href={`/${other}?lang=${locale}`}>{legalTitles[other][locale]}</Link>
      </p>
    </article>
    <footer>
      <LegalLinks locale={locale}/>
      <Link href="/">{chinese ? "返回 ScholarOS" : "Back to ScholarOS"}</Link>
    </footer>
  </main>;
}
