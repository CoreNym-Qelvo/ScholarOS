export const authTitles = {
  login: { en: "Welcome back", zh: "欢迎回来" },
  register: { en: "Create your account", zh: "创建账户" },
  password: { en: "Choose a new password", zh: "设置新密码" },
  reset: { en: "Reset your password", zh: "重置密码" },
};

export function setupTitle(planning: boolean, locale: "en" | "zh") {
  if (planning) return locale === "zh" ? "四学期规划" : "Four-semester plan";
  return locale === "zh" ? "学业设置" : "Academic Setup";
}

export const navItems=[
  {key:"dashboard",en:"Dashboard",zh:"概览"},
  {key:"courses",en:"My Courses",zh:"我的课程"},
  {key:"assignments",en:"Assignments",zh:"作业"},
  {key:"calendar",en:"Calendar",zh:"日历"},
  {key:"gradebook",en:"Gradebook",zh:"成绩册"},
  {key:"gradepilot",en:"GradePilot",zh:"GradePilot"},
  {key:"study",en:"Study Tracker",zh:"学习计时"},
  {key:"planner",en:"Study Planner",zh:"学习计划"},
  {key:"resources",en:"Resources",zh:"资料库"},
  {key:"ai-learning",en:"AI Learning",zh:"AI 学习"},
  {key:"tutor",en:"AI Tutor",zh:"AI 导师"},
  {key:"notes",en:"Notes",zh:"笔记"},
  {key:"esl",en:"ESL Center",zh:"英语中心"},
  {key:"contributions",en:"Contributions",zh:"学习贡献"},
  {key:"graduation",en:"Graduation Center",zh:"毕业管理中心"},
  {key:"analytics",en:"Analytics",zh:"数据分析"},
  {key:"applications",en:"University applications",zh:"大学申请中心"},
  {key:"classroom",en:"Google Classroom",zh:"Google 课堂"},
  {key:"student",en:"Student tools",zh:"学生工具箱"},
  {key:"settings",en:"Settings",zh:"设置"},
] as const;
