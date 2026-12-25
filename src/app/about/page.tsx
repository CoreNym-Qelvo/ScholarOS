import { BookOpen, CalendarDays, ClipboardCheck } from "lucide-react";
import { Brand } from "@/components/brand";
import styles from "../home.module.css";
import about from "./about.module.css";

export const metadata = {
  title: { absolute: "ScholarOS" },
  description: "ScholarOS is a study planner and academic workspace for high school students. It organizes courses, assignments, grades and study plans, and syncs deadlines with Google Calendar and Google Classroom.",
  alternates: {
    canonical: "https://scholaros.thisiswang.me/about",
    languages: {
      en: "https://scholaros.thisiswang.me/about",
      zh: "https://scholaros.thisiswang.me/about?lang=zh",
    },
  },
  openGraph: {
    title: "ScholarOS",
    siteName: "ScholarOS",
    type: "website",
    url: "https://scholaros.thisiswang.me/about",
    description: "A study planner and academic workspace for high school students.",
  },
};

export default async function About({ searchParams }: { searchParams: Promise<{ lang?: string }> }) {
  const lang = (await searchParams).lang;
  const zh = lang === "zh";
  const t = (en: string, cn: string) => zh ? cn : en;
  const privacyUrl = "https://scholaros.thisiswang.me/privacy-policy?lang=" + (zh ? "zh" : "en");
  const termsUrl = "https://scholaros.thisiswang.me/terms?lang=" + (zh ? "zh" : "en");
  return <main className={`${styles.home} ${about.page}`} lang={zh ? "zh-CN" : "en"}>
    <header>
      <Brand/>
      <nav>
        <a href={privacyUrl}>{t("Privacy Policy", "隐私协议")}</a>
        <a href={termsUrl}>{t("Terms of Use", "用户协议")}</a>
        <a href={zh ? "/about?lang=en" : "/about?lang=zh"}>{zh ? "English" : "简体中文"}</a>
        <a href={"/login?lang=" + (zh ? "zh" : "en")}>{t("Sign in", "登录")}</a>
      </nav>
    </header>

    <div className={styles.hero}>
      <section>
        <h1>ScholarOS</h1>
        <h2>{t("A study planner and academic workspace for high school students.", "为高中生设计的学习规划与学业工作区。")}</h2>
        <p>{t("ScholarOS helps students plan assignments, organize course notes, track grades, calculate averages and follow graduation requirements in one weekly plan. It works on the web and on iPhone.", "ScholarOS 帮助高中生整理作业、课程笔记和成绩，计算平均分，并在一份每周计划中跟进毕业要求。它提供网页版和 iPhone 应用。")}</p>
        <nav>
          <a href={"/register?lang=" + (zh ? "zh" : "en")}>{t("Create account", "创建账户")}</a>
          <a href={"/dashboard?lang=" + (zh ? "zh" : "en")}>{t("Open workspace", "进入工作区")}</a>
        </nav>
      </section>
      <aside>
        <strong>{t("What students can do", "学生可以使用")}</strong>
        <div><BookOpen/>{t("Plan courses, homework and study sessions", "规划课程、作业和学习时段")}</div>
        <div><ClipboardCheck/>{t("Track grades and graduation progress", "跟进成绩和毕业进度")}</div>
        <div><CalendarDays/>{t("Sync deadlines with Google Calendar and Classroom", "将截止日期同步到 Google 日历和课堂")}</div>
      </aside>
    </div>

    <section className={about.details}>
      <h2>{t("What ScholarOS does", "ScholarOS 的功能")}</h2>
      <p>{t("ScholarOS is a study planner and academic workspace built for high-school students. Students keep their courses, assignments, grades, notes and study plans in one place. The app can calculate course averages, run graduation checks, schedule study sessions and import deadlines and coursework from Google Classroom. Optional AI learning tools can explain selected notes or analyze grades only after the student turns them on.", "ScholarOS 是面向高中生的学习规划与学业工作区。学生可以在一处管理课程、作业、成绩、笔记和学习计划。应用可以计算课程平均分、检查毕业要求、安排学习时段，并从 Google 课堂导入截止日期和作业。可选的 AI 学习工具只有在学生开启后，才会讲解选定的笔记或分析成绩。")}</p>

      <h2>{t("How ScholarOS uses Google services", "ScholarOS 如何使用 Google 服务")}</h2>
      <p>{t("You can use ScholarOS without a Google account. Google features are optional and requested only when you choose to use them.", "无需 Google 账户也能使用 ScholarOS。Google 功能均为可选，仅在你选择使用相关功能时才会申请授权。")}</p>
      <p><b>Google Sign-In</b> · {t("ScholarOS requests your Google account identifier and verified email address to create or link your ScholarOS account and sign you in. It does not copy your Google name into your profile without confirmation.", "ScholarOS 申请读取 Google 账户标识和经验证的邮箱地址，用于创建或关联 ScholarOS 账户并登录。未经你确认，我们不会把 Google 账户上的名字写入资料。")}</p>
      <p><b>Google Calendar</b> · {t("With calendar.app.created, ScholarOS creates a dedicated ScholarOS calendar and reads, adds, updates and removes events on that calendar. It syncs assignment deadlines and study plans you choose. This permission does not give access to your primary calendar or other calendars.", "通过 calendar.app.created，ScholarOS 会创建专用的 ScholarOS 日历，并读取、新增、更新和删除该日历中的活动，用于同步你选择的作业截止日期和学习计划。此权限无法访问你的主日历或其他日历。")}</p>
      <p><b>Google Classroom</b> · {t("When you connect Classroom separately, ScholarOS requests read-only access to list your active courses, read coursework assigned to you and read course materials. It imports titles, descriptions, links and due dates for the courses you select. ScholarOS does not modify Classroom, does not request Google Drive access and does not import grades.", "另行连接 Google 课堂时，ScholarOS 申请只读权限来列出在读课程、读取分配给你的课程作业和课程材料，并为你选择的课程导入标题、说明、链接和截止日期。ScholarOS 不会修改 Google 课堂，不申请 Google 云端硬盘权限，也不导入成绩。")}</p>
      <p>{t("The ScholarOS privacy policy explains how Google user data is accessed, used, stored, shared, retained and deleted, including how to disconnect Google services, revoke access and enroll in Google's Limited Use requirements.", "ScholarOS 隐私协议说明如何访问、使用、存储、共享、保留和删除 Google 用户数据，包括如何断开 Google 服务、撤销授权，以及我们如何遵守 Google 的有限使用要求。")}</p>

      <h2>{t("Privacy, security and student data", "隐私、安全和学生数据")}</h2>
      <p>{t("Account and academic records are stored on the ScholarOS server with per-account access checks. Sessions use HTTPS. Google refresh tokens and AI provider keys are encrypted at rest. The iPhone app keeps session credentials in the device Keychain and can store an encrypted workspace copy for offline viewing. Students can delete individual records, disconnect Google services, revoke ScholarOS access in their Google Account and delete their account from Settings → Profile.", "账户和学业记录保存在 ScholarOS 服务器上，并按账户校验访问权限。传输使用 HTTPS。Google 刷新令牌和 AI 服务商密钥会加密保存。iPhone 应用在设备钥匙串中保存会话凭据，并可保存加密的工作区副本供离线查看。学生可以删除单条记录、断开 Google 服务、在 Google 账户中撤销 ScholarOS 的访问权限，或在“设置 → 个人资料”中删除账户。")}</p>

      <h2>{t("Student privacy and AI safety", "学生隐私与 AI 安全")}</h2>
      <p>{t("AI features are off by default. When a student enables the relevant consent, selected questions, notes, materials or grade data are sent to the AI provider configured by the administrator. ScholarOS does not use Google user data to train general-purpose AI models, does not sell Google user data and does not use it for advertising or credit decisions.", "AI 功能默认关闭。学生开启相应授权后，选定的问题、笔记、资料或成绩数据会发送给管理员配置的 AI 服务商。ScholarOS 不使用 Google 用户数据训练通用 AI 模型，不出售 Google 用户数据，也不将其用于广告或信用决策。")}</p>
      <p>{t("ScholarOS does not use Google APIs or Google user data to create, edit or distribute non-consensual intimate imagery (AI NCII). We prohibit this use. Report abuse to dannio.nex@hotmail.com.", "ScholarOS 不使用 Google API 或 Google 用户数据生成、编辑或传播未经当事人同意的私密影像（AI NCII）。我们禁止此类行为。如需举报滥用，请发送邮件至 dannio.nex@hotmail.com。")}</p>

      <h2>{t("Contact ScholarOS", "联系 ScholarOS")}</h2>
      <p>{t("For privacy questions, data requests or reports of misuse, email dannio.nex@hotmail.com. Read the full Privacy Policy at ", "如对隐私有疑问、需要处理数据或举报滥用，请发送邮件至 dannio.nex@hotmail.com。完整隐私协议请见 ")}
        <a href={privacyUrl}>{privacyUrl}</a>{t(".", "。")}
      </p>
    </section>

    <footer>
      <a href="/">{t("Home", "首页")}</a>
      <a href={privacyUrl}>{t("Privacy Policy", "隐私协议")}</a>
      <a href={termsUrl}>{t("Terms of Use", "用户协议")}</a>
      <a href="mailto:dannio.nex@hotmail.com">{t("Contact ScholarOS", "联系 ScholarOS")}</a>
    </footer>
  </main>;
}
