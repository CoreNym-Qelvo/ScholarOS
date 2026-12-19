import { ArrowLeft, ChevronLeft, ChevronRight, Search, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { useHub } from "@/lib/store";

type Translate = (english: string, chinese: string) => string;

const terms: Record<string, string> = {
  "Not Started": "未开始", "In Progress": "进行中", Completed: "已完成", Dropped: "已退课",
  Submitted: "已提交", Graded: "已评分", Overdue: "已逾期", Ungraded: "未评分",
  "Needs Verification": "待核实",
  Assignment: "作业", Essay: "论文", Quiz: "测验", Exam: "考试", Project: "项目",
  Presentation: "演示", Reading: "阅读", Other: "其他", Low: "低", Medium: "中", High: "高",
  "Assignment Deadline": "作业截止", "Study Session": "学习", "Personal Event": "个人事项",
  "University Application Deadline": "大学申请截止",
  "Study Task": "学习任务", "Weekly Goal": "每周目标", Study: "学习", Review: "复习", Daily: "每日计划", Weekly: "每周目标",
  Estimated: "预估", Official: "正式", English: "英语", Mathematics: "数学", Science: "科学",
  Arts: "艺术", Business: "商科", Technology: "技术", "Computer Science": "计算机科学",
  "Social Science": "社会科学", French: "法语", "Physical Education": "体育",
  Geography: "地理", History: "历史", "Career Studies": "职业规划", Civics: "公民教育",
  Languages: "其他语言", "ESL / ELD": "ESL / ELD", "By level": "按级别",
  "Interdisciplinary Studies": "跨学科研究", "Indigenous Studies": "原住民研究",
  "Dual Credits": "双学分课程", "Transfer Courses": "衔接课程", "Special Education": "特殊教育（非学分）",
};

export function term(t: Translate, value: string) {
  return t(value, terms[value] ?? value);
}

export function options(t: Translate, choices: readonly string[]) {
  return choices.map(value => <option key={value} value={value}>{term(t, value)}</option>);
}

type Tone = "mint" | "peach" | "blue" | "lilac" | "red" | "muted";

export function toneStyle(tone: Tone) {
  return { "--tone": `var(--${tone})` } as CSSProperties;
}

const tones: Record<string, Tone> = {
  Completed: "mint", Graded: "mint", Official: "mint", Submitted: "blue", "In Progress": "lilac",
  Overdue: "red", High: "red", Medium: "peach", Low: "mint", Estimated: "peach",
  "Needs Verification":"peach",
};

export function Tag({ value, tone }: { value: string; tone?: Tone }) {
  const { t } = useHub();
  return <span style={toneStyle(tone ?? tones[value] ?? "muted")} className="acad-tag">{term(t, value)}</span>;
}

export function Metric({ label, value, icon: Icon, tone, hint }: {
  label: string; value: ReactNode; icon: LucideIcon; tone: Tone; hint?: ReactNode;
}) {
  return <div className="acad-stat" style={toneStyle(tone)}>
    <span><Icon size={17} />{label}</span>
    <strong>{value}</strong>
    {hint && <small className="acad-stat-hint">{hint}</small>}
  </div>;
}

export function percent(value: number | null) {
  return value == null ? "\u2013" : `${Math.round(value * 100) / 100}%`;
}

export function Progress({ value, tone = "mint" }: { value: number; tone?: Tone }) {
  return <div className="acad-progress" aria-hidden="true" style={toneStyle(tone)}>
    <span style={{ width: `${Math.max(0, Math.min(value, 100))}%` }} />
  </div>;
}

export function Back({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="acad-back"><ArrowLeft size={15} />{children}</Link>;
}

export function SearchBox({ value, onChange, label }: { value: string; onChange: (s: string) => void; label: string }) {
  return <label className="acad-search"><Search size={16} />
    <input type="search" value={value} onChange={e => onChange(e.target.value)} placeholder={label} aria-label={label} />
  </label>;
}

export function Tabs<T extends string>({ items, active, onSelect }: {
  items: readonly (readonly [T, string, LucideIcon?])[];
  active: T;
  onSelect: (item: T) => void;
}) {
  return <div className="tabs acad-tabs">
    {items.map(([key, label, Icon]) => <button type="button" key={key} onClick={() => onSelect(key)}
      className={active === key ? "active" : ""} aria-pressed={active === key}>
      {Icon && <Icon size={15} />} {label}
    </button>)}
  </div>;
}

export function DateNav({ previous, next, reset }: { previous: () => void; next: () => void; reset: () => void }) {
  const { t } = useHub();
  return <div className="acad-tools">
    <button type="button" className="icon-btn" onClick={previous} aria-label={t("Previous", "上一页")} title={t("Previous", "上一页")}><ChevronLeft size={17} /></button>
    <button type="button" className="btn small" onClick={reset}>{t("Today", "今天")}</button>
    <button type="button" className="icon-btn" onClick={next} aria-label={t("Next", "下一页")} title={t("Next", "下一页")}><ChevronRight size={17} /></button>
  </div>;
}

export function CourseFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { data, t } = useHub();
  return <select value={value} onChange={e => onChange(e.target.value)} aria-label={t("Course", "课程")}>
    <option value="">{t("All courses", "全部课程")}</option>
    {data.courses.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
  </select>;
}
