"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { BookOpen, Calculator, History, Layers, LayoutDashboard, RefreshCw, Sparkles, Target, type LucideIcon } from "lucide-react";
import { PageHeader, Loading } from "@/components/ui";
import { api, useHub } from "@/lib/store";
import type { GradePilotBootstrap } from "@/lib/gradepilot";
import { EmptyPanel } from "./shared";
import "../academics/academics.css";
import "./gradepilot.css";

const emptyData: GradePilotBootstrap = { assessments: [], goals: [], history: [], reports: [] };

type GradePilotContextValue = {
  data: GradePilotBootstrap;
  ready: boolean;
  loading: boolean;
  error: string;
  request: <T>(action: string, body?: object) => Promise<T>;
  reload: () => Promise<void>;
};

const GradePilotContext = createContext<GradePilotContextValue | null>(null);

export function useGradePilot() {
  const value = useContext(GradePilotContext);
  if (!value) throw new Error("Missing GradePilot context");
  return value;
}

function TabIcon({ icon: Icon }: { icon: LucideIcon }) {
  return <Icon size={15} />;
}

export function GradePilotProvider({ children }: { children: ReactNode }) {
  const { user, t } = useHub();
  const pathname = usePathname();
  const [data, setData] = useState<GradePilotBootstrap>(emptyData);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    setBusy(true);
    try {
      const next = await api<GradePilotBootstrap>("gradepilot/load", {}, "POST", user.id);
      setData(next);
      setReady(true);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Unable to load GradePilot.", "无法加载 GradePilot。"));
    } finally {
      setBusy(false);
    }
  }, [t, user.id]);

  useEffect(() => { void reload(); }, [reload]);

  const request = useCallback(<T,>(action: string, body: object = {}) =>
    api<T>(`gradepilot/${action}`, body, "POST", user.id), [user.id]);

  const tabs = [
    { href: "/gradepilot", label: t("Overview", "总览"), icon: LayoutDashboard },
    { href: "/gradepilot/courses", label: t("My Grades", "我的成绩"), icon: BookOpen },
    { href: "/gradepilot/scores", label: t("All scores", "全部成绩"), icon: Layers },
    { href: "/gradepilot/calculator", label: t("Grade Calculator", "成绩计算器"), icon: Calculator },
    { href: "/gradepilot/goals", label: t("University Goals", "大学目标"), icon: Target },
    { href: "/gradepilot/analysis", label: t("AI Grade Analysis", "AI 成绩分析"), icon: Sparkles },
    { href: "/gradepilot/history", label: t("Performance History", "成绩历史"), icon: History },
  ];

  return <GradePilotContext.Provider value={{ data, ready, loading: busy, error, request, reload }}>
    <div className="gp-root acad stack">
      <PageHeader
        title="GradePilot"
        subtitle={t("Grade management, grade analytics and an AI academic advisor.", "成绩管理、成绩分析与 AI 学业顾问。")}
      >
        {ready && <button type="button" className="icon-btn" aria-label={t("Refresh GradePilot data", "刷新 GradePilot 数据")}
          title={t("Refresh GradePilot data", "刷新 GradePilot 数据")} disabled={busy} onClick={() => void reload()}>
          <RefreshCw size={16} />
        </button>}
      </PageHeader>
      <nav className="tabs gp-tabs" aria-label={t("GradePilot sections", "GradePilot 页面")}>
        {tabs.map(item => {
          const active = item.href === "/gradepilot" ? pathname === "/gradepilot" : pathname.startsWith(item.href);
          return <Link key={item.href} href={item.href} prefetch={false} aria-current={active ? "page" : undefined}>
            <TabIcon icon={item.icon} /><span>{item.label}</span>
          </Link>;
        })}
      </nav>
      {error && ready && <div className="gp-banner gp-banner-error" role="alert">
        <span>{error}</span>
        <button type="button" className="btn small" onClick={() => void reload()}>{t("Retry", "重试")}</button>
      </div>}
      {!ready ? (error
        ? <EmptyPanel title={t("Unable to load GradePilot.", "无法加载 GradePilot。")} description={error}>
          <button type="button" className="btn" onClick={() => void reload()}><RefreshCw size={15} />{t("Retry", "重试")}</button>
        </EmptyPanel>
        : <div className="panel gp-loading"><Loading /></div>)
        : children}
    </div>
  </GradePilotContext.Provider>;
}
