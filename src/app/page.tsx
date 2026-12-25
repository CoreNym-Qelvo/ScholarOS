import { BookOpen, CalendarDays, ClipboardCheck, ArrowRight } from "lucide-react";
import { Brand } from "@/components/brand";
import { requestLocale } from "./language";
import styles from "./home.module.css";

export const metadata = {
  title: { absolute: "ScholarOS" },
  alternates: { canonical: "https://scholaros.thisiswang.me/", languages: {
    en: "https://scholaros.thisiswang.me/", zh: "https://scholaros.thisiswang.me/?lang=zh",
  } },
  openGraph: { title: "ScholarOS", siteName: "ScholarOS", type: "website", url: "https://scholaros.thisiswang.me/" },
  description: "ScholarOS helps high school students plan assignments, organize course notes, track grades and sync deadlines with Google Calendar and Google Classroom.",
};

export default async function Home({ searchParams }: { searchParams: Promise<{ lang?: string }> }) {
  const locale = await requestLocale((await searchParams).lang);
  const zh = locale === "zh";
  const t = (en: string, cn: string) => zh ? cn : en;
  const url = (path: string) => path + "?lang=" + locale;
  return <main className={styles.home} lang={locale}>
    <header><Brand/><nav><a href={url("/privacy")}>{t("Privacy Policy","隐私协议")}</a><a href={zh ? "/?lang=en" : "/?lang=zh"}>{t("简体中文", "English")}</a></nav></header>
    <div className={styles.hero}>
      <section>
        <h1>ScholarOS</h1>
        <h2>{t("A study planner for high school students.", "为高中生设计的学习规划工具。")}</h2>
        <p>{t("ScholarOS brings your courses, notes, assignments and grades into one weekly plan. Check what’s due, schedule study sessions, calculate your course averages and track graduation requirements on the web or iPhone.", "ScholarOS 帮助高中生整理课程笔记、跟进作业截止日期、计算各科成绩并查看毕业进度。")}</p>
        <nav><a href={url("/login")}>{t("Sign in","登录")} <ArrowRight size={17}/></a>
          <a href={url("/register")}>{t("Create account","创建账户")}</a></nav>
      </section>
      <aside>
        <strong>{t("Sample study plan","学习计划示例")}</strong>
        <div><BookOpen/>{t("Review biology notes","复习生物笔记")}<small>{t("Mon","周一")}</small></div>
        <div><ClipboardCheck/>{t("Submit history essay","提交历史论文")}<small>{t("Wed","周三")}</small></div>
        <div><CalendarDays/>{t("Algebra quiz","代数测验")}<small>{t("Fri","周五")}</small></div>
      </aside>
    </div>
    <section className={styles.google}>
      <h2>{t("How ScholarOS works with Google","ScholarOS 如何使用 Google 服务")}</h2>
      <p>{t("You can use ScholarOS without a Google account. Use your personal Google account to sign in and sync Calendar. Google Classroom has its own connection and can use any Google account, including the same account.", "无需 Google 账户也能使用 ScholarOS。个人 Google 账号用于登录和同步日历；Google 课堂需单独连接，可使用任意 Google 账号，也可以与个人账号相同。")}</p>
      <p><b>Google Classroom</b> · {t("Import assignments, due dates and material descriptions from courses you select. Access is read-only.", "以只读方式从选定课程导入作业、截止日期和材料说明。")}</p>
      <p><b>Google Calendar</b> · {t("Sync deadlines and events in a dedicated calendar created by ScholarOS. Your other calendars stay private.", "在 ScholarOS 创建的专用日历中同步截止日期和活动，不读取其他日历。")}</p>
      <p>{t("For example, when you import a history essay from Classroom, ScholarOS adds the due date to your assignments. With calendar sync enabled, you can see that deadline in Google Calendar alongside your study sessions.", "例如，从 Google 课堂导入历史论文作业后，ScholarOS 会记录交稿日期。开启日历同步后，即可在 Google 日历中同时查看截止日期和学习安排。")}</p>
      <h2>{t("Student privacy and AI safety","学生隐私与 AI 安全")}</h2>
      <p>{t("You control which courses to import and can disconnect Google services. Optional AI study tools can explain selected notes and analyze grades with your permission. ScholarOS does not use Google user data to train general-purpose AI models.", "你可以选择要导入的课程，也可以断开 Google 服务。经你授权，可选的 AI 学习工具可以讲解选定的笔记并分析成绩。ScholarOS 不使用 Google 用户数据训练通用 AI 模型。")}</p>
      <p>{t("ScholarOS does not use Google APIs or Google user data to create, edit or distribute non-consensual intimate imagery (AI NCII). We prohibit this use and accept abuse reports at dannio.nex@hotmail.com.", "ScholarOS 不使用 Google API 或 Google 用户数据生成、编辑或传播未经当事人同意的私密影像（AI NCII）。我们禁止此类行为，举报邮箱为 dannio.nex@hotmail.com。")}</p>
    </section>
    <footer><a href="/dashboard">{t("Open workspace","进入工作区")}</a>
      <a href={url("/terms")}>{t("Terms of Use","用户协议")}</a>
      <a href="mailto:dannio.nex@hotmail.com">{t("Contact ScholarOS","联系 ScholarOS")}</a></footer>
  </main>;
}
