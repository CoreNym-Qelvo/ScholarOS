"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft, BarChart3, Bot, Image as ImageIcon, Languages, LayoutDashboard, LogOut, Menu, Moon, PanelLeft, Route,
  ScrollText, Settings2, ShieldCheck, Sparkles, Sun, UsersRound, X,
} from "lucide-react";
import { api } from "@/lib/store";
import { appName, pageTitle } from "@/lib/brand";
import { syncLanguage } from "@/lib/language";
import { LocaleContext } from "@/components/ui";
import { AdminContext, type AdminContextValue, type AdminIdentity } from "./context";

const navigation = [
  {
    title: { en: "User Management", zh: "用户管理" },
    links: [{ href: "/admin/users", en: "All Users", zh: "所有用户", icon: UsersRound }],
  },
  {
    title: { en: "AI Management", zh: "AI 管理" },
    links: [
      { href: "/admin/ai/main-provider", en: "Main AI Provider", zh: "主 AI 服务商", icon: Bot },
      { href: "/admin/ai/embedding-provider", en: "Embedding Provider", zh: "Embedding 服务商", icon: Sparkles },
      { href: "/admin/ai/image-provider", en: "Image Generation Provider", zh: "生图服务商", icon: ImageIcon },
      { href: "/admin/ai/model-routing", en: "Model Routing", zh: "模型路由", icon: Route },
      { href: "/admin/ai/usage", en: "API Usage", zh: "API 使用统计", icon: BarChart3 },
    ],
  },
  {
    title: { en: "System", zh: "系统" },
    links: [
      { href: "/admin/settings", en: "General Settings", zh: "通用设置", icon: Settings2 },
      { href: "/admin/audit-logs", en: "Audit Logs", zh: "审计日志", icon: ScrollText },
    ],
  },
] as const;

function isActive(pathname: string, href: string) {
  if (href === "/admin/users") return pathname === href || pathname.startsWith(`${href}/`);
  return pathname === href;
}

export function pageLabel(pathname: string, locale: "en" | "zh") {
  const label = (en: string, zh: string) => locale === "zh" ? zh : en;
  if (pathname === "/admin") return label("Overview", "概览");
  if (pathname === "/admin/users") return label("All Users", "所有用户");
  if (pathname.startsWith("/admin/users/")) return label("User Details", "用户详情");
  if (pathname === "/admin/ai/main-provider") return label("Main AI Provider", "主 AI 服务商");
  if (pathname === "/admin/ai/embedding-provider") return label("Embedding Provider", "Embedding 服务商");
  if (pathname === "/admin/ai/image-provider") return label("Image Generation Provider", "生图服务商");
  if (pathname === "/admin/ai/model-routing") return label("Model Routing", "模型路由");
  if (pathname === "/admin/ai/usage") return label("API Usage", "API 使用统计");
  if (pathname === "/admin/settings") return label("General Settings", "通用设置");
  if (pathname === "/admin/audit-logs") return label("Audit Logs", "审计日志");
  return label("Admin Panel", "管理后台");
}

export function AdminShell({ user, initialTheme, initialLocale, timezone, children }: {
  user: AdminIdentity;
  initialTheme: "light" | "dark";
  initialLocale: "en" | "zh";
  timezone: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [mini, setMini] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [theme, setThemeState] = useState(initialTheme);
  const [locale, setLocaleState] = useState(initialLocale);
  const [message, setMessage] = useState("");
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const current = pageLabel(pathname, locale);
  const t = useCallback((en: string, zh: string) => locale === "zh" ? zh : en, [locale]);

  const toast = useCallback((text: string) => {
    clearTimeout(timeout.current);
    setMessage(text);
    timeout.current = setTimeout(() => setMessage(""), 4400);
  }, []);

  useEffect(() => {
    setDrawer(false);
    document.title = pageTitle(`${current} · ${t("Admin Panel", "管理后台")}`);
  }, [pathname, current, t]);

  useEffect(() => () => clearTimeout(timeout.current), []);

  useEffect(() => {
    if (!drawer) return;
    const mobile = window.matchMedia("(max-width: 760px)");
    const close = () => setDrawer(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    mobile.addEventListener("change", close);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      mobile.removeEventListener("change", close);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [drawer]);

  const request = useMemo(() => {
    return function request<T>(path: string, body?: object, method?: string): Promise<T> {
      return api<T>(`admin/${path}`, body, method ?? (body ? "POST" : "GET"), user.id);
    };
  }, [user.id]);

  const setTheme = useCallback(async (next: "light" | "dark") => {
    const previous = theme;
    setThemeState(next);
    try {
      await api("profile", { theme: next }, "PATCH", user.id);
    } catch (error) {
      setThemeState(previous);
      toast(error instanceof Error ? error.message : t("Could not save the theme.", "无法保存主题。"));
    }
  }, [theme, t, toast, user.id]);

  const toggleLocale = useCallback(async () => {
    const next = locale === "en" ? "zh" : "en";
    try {
      await api("profile", { locale: next }, "PATCH", user.id);
      setLocaleState(next);
      syncLanguage(next);
    } catch (error) {
      toast(error instanceof Error ? error.message : t("Could not save the language.", "无法保存语言。"));
    }
  }, [locale, t, toast, user.id]);

  const signOut = useCallback(async () => {
    try { await api("auth/logout", {}, "POST", user.id); } catch { /* the server clears the session */ }
    location.replace("/login");
  }, [user.id]);

  const context = useMemo<AdminContextValue>(() => ({
    user, locale, timezone, theme, t, request, toast, setTheme, toggleLocale,
  }), [user, locale, timezone, theme, t, request, toast, setTheme, toggleLocale]);

  return <LocaleContext.Provider value={locale}>
    <AdminContext.Provider value={context}>
      <div className={`frame admin-frame ${mini ? "mini" : ""} ${drawer ? "drawer" : ""}`} data-theme={theme}>
        {drawer && <button className="scrim admin-scrim" aria-label={t("Close navigation", "关闭导航")} onClick={() => setDrawer(false)} />}
        <aside className="sidebar admin-sidebar">
          <div className="admin-brand">
            <Link href="/admin" className="brand" aria-label={appName} onClick={() => setDrawer(false)}>
              <span className="brand-mark"><i /><i /><i /><i /></span>
              <span>{appName}</span>
            </Link>
            <span className="admin-role-tag"><ShieldCheck size={13} />{t("Admin", "管理")}</span>
            <button className="icon-btn mobile-only" aria-label={t("Close", "关闭")} onClick={() => setDrawer(false)}>
              <X size={18} />
            </button>
          </div>
          <span className="admin-panel-label">{t("Admin Panel", "管理后台")}</span>
          <nav aria-label={t("Admin navigation", "管理导航")}>
            <Link href="/admin" title={t("Overview", "概览")} aria-label={t("Overview", "概览")}
              aria-current={pathname === "/admin" ? "page" : undefined} onClick={() => setDrawer(false)}>
              <LayoutDashboard size={18} /><span>{t("Overview", "概览")}</span>
            </Link>
            {navigation.map(group => <div key={group.title.en}>
              <h4>{locale === "zh" ? group.title.zh : group.title.en}</h4>
              {group.links.map(link => {
                const Icon = link.icon;
                const active = isActive(pathname, link.href);
                const label = link[locale];
                return <Link key={link.href} href={link.href} title={label} aria-label={label} aria-current={active ? "page" : undefined}
                  onClick={() => setDrawer(false)}>
                  <Icon size={18} /><span>{label}</span>
                </Link>;
              })}
            </div>)}
          </nav>
          <div className="admin-sidebar-footer">
            <span className="admin-sidebar-user">
              <span className="avatar admin-avatar">{user.name.trim().slice(0, 1).toUpperCase() || "A"}</span>
              <span><strong>{user.name}</strong><small>{user.email}</small></span>
            </span>
            <button className="btn small admin-signout" title={t("Sign out", "退出登录")} aria-label={t("Sign out", "退出登录")} onClick={signOut}>
              <LogOut size={15} /><span>{t("Sign out", "退出登录")}</span>
            </button>
          </div>
        </aside>
        <div className="workspace-body">
          <header className="topbar admin-topbar">
            <div className="row">
              <button className="icon-btn desktop-only" title={t("Toggle sidebar", "切换侧栏")} aria-label={t("Toggle sidebar", "切换侧栏")}
                onClick={() => setMini(value => !value)}>
                <PanelLeft size={19} />
              </button>
              <button className="icon-btn mobile-only" aria-label={t("Open navigation", "打开导航")} onClick={() => setDrawer(true)}>
                <Menu size={21} />
              </button>
              <strong>{current}</strong>
            </div>
            <div className="row tools">
              <Link href="/dashboard" className="btn small admin-workspace-link" title={t("Back to workspace", "返回学习空间")}>
                <ArrowLeft size={15} /><span>{t("Workspace", "学习空间")}</span>
              </Link>
              <button className="icon-btn" aria-label={t("Switch language", "切换语言")} title={t("Switch language", "切换语言")}
                onClick={toggleLocale}><Languages size={18} /></button>
              <button className="icon-btn" aria-label={t("Switch theme", "切换主题")} title={t("Switch theme", "切换主题")}
                onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
                {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
              </button>
              <span className="admin-identity"><ShieldCheck size={16} /><span>{t("Administrator", "管理员")}</span></span>
            </div>
          </header>
          <main className="content">{children}</main>
        </div>
        {message && <div className="toast admin-toast" role="status">{message}<button className="icon-btn" aria-label={t("Dismiss", "关闭")} onClick={() => setMessage("")}><X size={16} /></button></div>}
      </div>
    </AdminContext.Provider>
  </LocaleContext.Provider>;
}
