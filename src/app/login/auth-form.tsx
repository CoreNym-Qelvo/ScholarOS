"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff, LoaderCircle, UserRound } from "lucide-react";
import { z } from "zod";
import { Brand } from "@/components/brand";
import { Field, LanguageSwitch } from "@/components/ui";
import { syncLanguage, type Locale } from "@/lib/language";
import { api } from "@/lib/store";
import "./auth.css";

type Mode = "login" | "register" | "password" | "reset";
type AuthResult = { redirect?: string; message?: string };
export default function AuthForm({ mode, local, initialLocale, explicit, guest, expired }: {
  mode: Mode; local: boolean; initialLocale: Locale; explicit?: boolean; guest: boolean; expired?: boolean;
}) {
  const [chosen, setChosen] = useState<Locale | undefined>(explicit ? initialLocale : undefined);
  const locale = chosen ?? initialLocale;
  const chinese = locale === "zh";
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState<Mode | "guest">();
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const t = (en: string, cn: string) => chinese ? cn : en;
  const localized = (href: string) => `${href}${href.includes("?") ? "&" : "?"}lang=${locale}`;
  const titles = {
    login: t("Welcome back", "欢迎回来"), register: t("Create your account", "创建账户"),
    password: t("Choose a new password", "设置新密码"), reset: t("Reset your password", "重置密码"),
  };
  const commands = {
    login: t("Sign in", "登录"), register: t("Create account", "创建账户"),
    password: t("Save password", "保存密码"), reset: t("Send reset link", "发送重置链接"),
  };
  const title = titles[mode];
  useEffect(() => {
    syncLanguage(locale);
    document.title = `${title} | OSSD Hub`;
  }, [locale, title]);
  function switchLanguage(next: Locale) {
    setChosen(next);
    setError("");
    const url = new URL(location.href);
    url.searchParams.set("lang", next);
    window.history.replaceState(null, "", url);
  }
  async function authenticate(action: Mode | "guest", body: object) {
    if (pending) return;
    setPending(action);
    setError("");
    try {
      const preferred = action === "register" || (action === "guest" && !guest) ? locale : chosen;
      const result = await api<AuthResult>(`auth/${action}`, { ...body, locale: preferred });
      if (result.redirect) {
        location.replace(result.redirect === "/academic-setup" ? result.redirect : "/dashboard");
        return;
      }
      setSuccess(!!result.message);
    } catch (e) {
      const text = e instanceof Error ? e.message : t("Unable to continue. Try again.", "无法继续，请重试。");
      setError(text);
    }
    setPending(undefined);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const schema = z.object({
      name: z.string().trim().min(1, t("Enter your name.", "请输入姓名。")).max(180).optional(),
      email: z.string().trim().email(t("Enter a valid email address.", "请输入有效的邮箱地址。")).max(254).optional(),
      password: z.string().min(8, t("Use at least 8 characters.", "密码至少需要 8 个字符。")).max(256).optional(),
    });
    const result = schema.safeParse(Object.fromEntries(fields));
    if (!result.success) { setError(result.error.issues[0].message); return; }
    void authenticate(mode, result.data);
  }
  const back = <Link className="auth-back" href={localized("/login")}><ArrowLeft size={15} />{t("Back to sign in", "返回登录")}</Link>;
  return <main className="auth-screen" lang={chinese ? "zh-CN" : "en"}>
    <header className="between">
      <Brand />
      <LanguageSwitch locale={locale} onSwitch={switchLanguage} disabled={!!pending}/>
    </header>
    <section className="auth-content">
      {success ? <div className="stack" role="status">
        <CheckCircle2 size={30} color="var(--mint)" />
        <h1>{mode === "register" ? t("Confirm your email", "验证邮箱") : t("Check your inbox", "查看收件箱")}</h1>
        <p className="muted">{mode === "register"
          ? t("Check your email to confirm your account, then sign in.", "请通过邮件确认账户，然后登录。")
          : local ? t("For registered local accounts, the reset link is in .cache/ossd/mailbox on this computer.", "本地账户的重置链接位于此电脑的 .cache/ossd/mailbox 文件夹。")
          : t("If this account exists, a reset link will arrive by email.", "如果该账户已注册，你会收到重置密码的邮件。")}</p>
        {back}
      </div> : <>
        <h1>{titles[mode]}</h1>
        {expired && <p className="auth-error" role="alert">{mode === "reset"
          ? t("This link has expired or is invalid. Request a new reset link.", "链接无效或已过期，请重新申请重置密码。")
          : t("This link has expired or is invalid. Check your latest verification email.", "链接无效或已过期，请查看最新的验证邮件。")}</p>}
        {mode === "register" && guest && <p className="muted auth-preserve">
          {t("Your current courses and study history will stay with this account.", "现有课程和学习记录将保留在此账户中。")}
        </p>}
        <form className="stack" onSubmit={submit} noValidate>
          {mode === "register" && <Field label={t("Name", "姓名")}>
            <input name="name" autoComplete="name" required maxLength={180} />
          </Field>}
          {mode !== "password" && <Field label={t("Email", "邮箱")}>
            <input name="email" type="email" autoComplete="email" required maxLength={254} />
          </Field>}
          {mode !== "reset" && <div>
            <label className="field" htmlFor="auth-password">
              <span>{mode === "password" ? t("New password", "新密码") : t("Password", "密码")}</span>
            </label>
            <div className="auth-password">
              <input id="auth-password" name="password" required type={visible ? "text" : "password"}
                autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={8} maxLength={256}
                placeholder={mode === "login" ? undefined : t("8 or more characters", "至少 8 个字符")} />
              <button type="button" className="icon-btn" onClick={() => setVisible(!visible)}
                aria-label={visible ? t("Hide password", "隐藏密码") : t("Show password", "显示密码")}>
                {visible ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>}
          {mode === "login" && <Link className="auth-forgot" href={localized("/login?forgot=1")}>
            {t("Forgot password?", "忘记密码？")}
          </Link>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="btn primary" disabled={!!pending} type="submit">
            {commands[mode]}{pending === mode ? <LoaderCircle size={16} className="auth-spin" /> : <ArrowRight size={16} />}
          </button>
          {local && mode === "login" && <button type="button" disabled={!!pending} className="btn"
            onClick={() => authenticate("guest", {})}>
            {pending === "guest" ? <LoaderCircle size={16} className="auth-spin" /> : <UserRound size={16} />}
            {t("Continue as guest", "以访客身份继续")}
          </button>}
        </form>
        {mode === "reset" || mode === "password" ? back : <p className="muted auth-switch">
          {mode === "login" ? t("New to OSSD Hub?", "还没有账户？") : t("Already have an account?", "已有账户？")}{" "}
          <Link href={localized(mode === "login" ? "/register" : "/login")}>
            {mode === "login" ? t("Create account", "创建账户") : t("Sign in", "登录")}
          </Link>
        </p>}
      </>}
    </section>
  </main>;
}
