"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff, LoaderCircle, UserRound } from "lucide-react";
import { z } from "zod";
import { Brand } from "@/components/brand";
import { GoogleLoginButton } from "@/components/google-login-button";
import { PersonalFields } from "@/components/personal-fields";
import { Field, LanguageSwitch } from "@/components/ui";
import { LegalLinks } from "@/features/legal";
import { appName, pageTitle } from "@/lib/brand";
import { syncLanguage, type Locale } from "@/lib/language";
import { authTitles } from "@/lib/navigation";
import { registrationSchema } from "@/lib/registration";
import { api } from "@/lib/store";
import "./auth.css";

type Mode = keyof typeof authTitles;
type AuthResult = { redirect?: string; message?: string };
export default function AuthForm({ mode, local, initialLocale, explicit, guest, expired, google, googleEmail, googleError }: {
  mode: Mode; local: boolean; initialLocale: Locale; explicit?: boolean; guest: boolean; expired?: boolean;
  google?: boolean; googleEmail?: string; googleError?: string;
}) {
  const [chosen, setChosen] = useState<Locale | undefined>(explicit ? initialLocale : undefined);
  const locale = chosen ?? initialLocale;
  const chinese = locale === "zh";
  const [visible, setVisible] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [personal, setPersonal] = useState({ firstName: "", lastName: "", birthDate: "" });
  const [pending, setPending] = useState<Mode | "guest" | "google-register">();
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const t = (en: string, cn: string) => chinese ? cn : en;
  const localized = (href: string) => `${href}${href.includes("?") ? "&" : "?"}lang=${locale}`;
  const commands = {
    login: t("Sign in", "登录"), register: t("Create account", "创建账户"),
    password: t("Save password", "保存密码"), reset: t("Send reset link", "发送重置链接"),
  };
  const title = authTitles[mode][locale];
  useEffect(() => {
    syncLanguage(locale);
    document.title = pageTitle(title);
  }, [locale, title]);
  function switchLanguage(next: Locale) {
    setChosen(next);
    setError("");
    const url = new URL(location.href);
    url.searchParams.set("lang", next);
    window.history.replaceState(null, "", url);
  }
  async function authenticate(action: Mode | "guest" | "google-register", body: object) {
    if (pending) return;
    setPending(action);
    setError("");
    try {
      const preferred = action === "register" || (action === "guest" && !guest) ? locale : chosen;
      const result = await api<AuthResult>(`auth/${action}`, { ...body, locale: preferred });
      if (result.redirect) {
        if(action==="google-register"&&result.redirect.startsWith("https://")){location.replace(result.redirect);return;}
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
    if (mode === "register" && !agreed) {
      setError(t("Agree to the Terms of Use and Privacy Policy to create an account.", "请先阅读并同意用户协议和隐私协议。"));
      return;
    }
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const credentials = z.object({
      email: z.string().trim().email(t("Enter a valid email address.", "请输入有效的邮箱地址。")).max(254).optional(),
      password: z.string().min(8, t("Use at least 8 characters.", "密码至少需要 8 个字符。")).max(256).optional(),
    });
    const schema = mode === "register"
      ? (googleEmail ? registrationSchema(locale).safeExtend({ email: credentials.shape.email }) : registrationSchema(locale).safeExtend(credentials.shape))
      : credentials;
    const result = schema.safeParse(fields);
    if (!result.success) {
      const issue = result.error.issues[0];
      setError(issue.message);
      const field = event.currentTarget.elements.namedItem(String(issue.path[0]));
      if (field instanceof HTMLInputElement) field.focus();
      return;
    }
    void authenticate(googleEmail ? "google-register" : mode, googleEmail ? { ...result.data, email: googleEmail } : result.data);
  }
  const back = <Link className="auth-back" href={localized("/login")}><ArrowLeft size={15} />{t("Back to sign in", "返回登录")}</Link>;
  return <main className="auth-screen" lang={chinese ? "zh-CN" : "en"}>
    <header className="between">
      <Brand />
      <LanguageSwitch locale={locale} onSwitch={switchLanguage} disabled={!!pending}/>
    </header>
    <section className={mode === "register" && !success ? "auth-content auth-register" : "auth-content"}>
      {success ? <div className="stack" role="status">
        <CheckCircle2 size={30} color="var(--mint)" />
        <h1>{mode === "register" ? t("Confirm your email", "验证邮箱") : t("Check your inbox", "查看收件箱")}</h1>
        <p className="muted">{mode === "register"
          ? t("Check your email to confirm your account, then sign in.", "请通过邮件确认账户，然后登录。")
          : local ? t("For registered local accounts, the reset link is in .cache/ossd/mailbox on this computer.", "本地账户的重置链接位于此电脑的 .cache/ossd/mailbox 文件夹。")
          : t("If this account exists, a reset link will arrive by email.", "如果该账户已注册，你会收到重置密码的邮件。")}</p>
        {back}
      </div> : <>
        <h1>{title}</h1>
        {googleError && mode === "login" && <p className="auth-error" role="alert">{
          googleError === "unavailable" ? t("Google sign-in is not configured.", "尚未配置谷歌登录。")
          : googleError === "unverified" ? t("Verify the email on your Google account, then try again.", "请先验证谷歌账户邮箱后再试。")
          : googleError === "expired" ? t("Google sign-in expired. Start again.", "谷歌登录已过期，请重新开始。")
          : t("Google sign-in was cancelled or failed. Try again.", "谷歌登录已取消或失败，请重试。")
        }</p>}
        {expired && <p className="auth-error" role="alert">{mode === "reset"
          ? t("This link has expired or is invalid. Request a new reset link.", "链接无效或已过期，请重新申请重置密码。")
          : t("This link has expired or is invalid. Check your latest verification email.", "链接无效或已过期，请查看最新的验证邮件。")}</p>}
        {mode === "register" && guest && <p className="muted auth-preserve">
          {t("Your current courses and study history will stay with this account.", "现有课程和学习记录将保留在此账户中。")}
        </p>}
        {mode === "register" && googleEmail && <p className="muted auth-preserve">
          {t("This Google account is new here. Enter your own name to finish registration. The Google account name is not used.",
            "这个谷歌账户还没有注册。请填写你自己的姓名完成注册，不会直接使用谷歌账户上的名字。")}
        </p>}
        <form className="stack" onSubmit={submit} noValidate>
          {mode === "register" && <>
            <PersonalFields locale={locale} value={personal} registration
              change={patch => setPersonal(previous => ({ ...previous, ...patch }))}/>
            <Field label={t("Enrollment date", "入学日期")}>
              <input name="enrollmentDate" type="date" required min={personal.birthDate || undefined}/>
            </Field>
          </>}
          {mode !== "password" && <Field label={t("Email", "邮箱")}>
            <input name="email" type="email" autoComplete="email" required maxLength={254}
              defaultValue={googleEmail} readOnly={!!googleEmail} />
          </Field>}
          {mode !== "reset" && !googleEmail && <div>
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
          {mode === "register" && <label className="auth-agree">
            <input type="checkbox" checked={agreed} onChange={event => { setAgreed(event.target.checked); setError(""); }}/>
            <span>
              {t("I have read and agree to the ", "我已阅读并同意")}
              <Link href={localized("/terms")}>{t("Terms of Use", "《用户协议》")}</Link>
              {t(" and ", "和")}
              <Link href={localized("/privacy")}>{t("Privacy Policy", "《隐私协议》")}</Link>
            </span>
          </label>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="btn primary" disabled={!!pending || (mode === "register" && !agreed)} type="submit">
            {commands[mode]}{(pending === mode || pending === "google-register") ? <LoaderCircle size={16} className="auth-spin" /> : <ArrowRight size={16} />}
          </button>
          {google && !googleEmail && (mode === "login" || mode === "register") && <div className="auth-google">
            <p className="muted text-xs">{t("Use your personal Google account. It signs you in and connects Google Calendar. You can connect a Google Classroom account separately later; it can be the same account or a different one.", "请使用个人 Google 账号登录并连接 Google 日历。Google 课堂可在之后单独连接，可以继续使用同一个账号，也可以使用其他 Google 账号。")}</p>
            <GoogleLoginButton href={`/api/auth/google?lang=${locale}`} disabled={!!pending}
              label={t("Continue with personal Google account", "使用个人 Google 账号继续")}/>
          </div>}
          {local && mode === "login" && <button type="button" disabled={!!pending} className="btn"
            onClick={() => authenticate("guest", {})}>
            {pending === "guest" ? <LoaderCircle size={16} className="auth-spin" /> : <UserRound size={16} />}
            {t("Continue as guest", "以访客身份继续")}
          </button>}
        </form>
        {mode === "reset" || mode === "password" ? back : <p className="muted auth-switch">
          {mode === "login" ? t(`New to ${appName}?`, "还没有账户？") : t("Already have an account?", "已有账户？")}{" "}
          <Link href={localized(mode === "login" ? "/register" : "/login")}>
            {mode === "login" ? t("Create account", "创建账户") : t("Sign in", "登录")}
          </Link>
        </p>}
      </>}
    </section>
    <LegalLinks locale={locale} className="auth-legal"/>
  </main>;
}
