// Common Ontario choices for planning. Course availability varies by school.
// https://www.ontario.ca/page/earning-your-high-school-diploma
// https://www.tdsb.on.ca/High-School/Going-to-High-School/Beyond-8/Course-Selection
// https://schoolweb.tdsb.on.ca/Portals/cedarbraeci/docs/2026-2027%20%20Chart%20of%20All%20Courses.pdf
// https://www.wrdsb.ca/learning/programs/secondary-school-information/e-learning/online-courses/
// https://schoolweb.tdsb.on.ca/georgesvanier/Departments/Mathematics
// https://schoolweb.tdsb.on.ca/Portals/georgeshenry/docs/Courses/Business%20Courses.pdf
// https://schoolweb.tdsb.on.ca/Portals/georgeshenry/docs/Technology%20Courses.pdf
// https://schoolweb.tdsb.on.ca/etobicokeci/Departments-and-Programs/English-ESL/Grade-11-Courses
export const courseCatalog: {
  code: string; name: string; gradeLevel: string; credits: number; subject: string; keywords: string;
}[] = [
  { code: "ENL1W", name: "English", gradeLevel: "9", credits: 1, subject: "English", keywords: "英语 英文" },
  { code: "MTH1W", name: "Mathematics", gradeLevel: "9", credits: 1, subject: "Mathematics", keywords: "数学" },
  { code: "SNC1W", name: "Science", gradeLevel: "9", credits: 1, subject: "Science", keywords: "综合科学 理科" },
  { code: "CGC1W", name: "Exploring Canadian Geography", gradeLevel: "9", credits: 1, subject: "Geography", keywords: "加拿大地理" },
  { code: "FSF1D", name: "Core French", gradeLevel: "9", credits: 1, subject: "French", keywords: "核心法语 法文" },
  { code: "PPL1O", name: "Healthy Active Living Education", gradeLevel: "9", credits: 1, subject: "Physical Education", keywords: "体育 健康与运动" },
  { code: "AVI1O", name: "Visual Arts", gradeLevel: "9", credits: 1, subject: "Arts", keywords: "视觉艺术 美术" },
  { code: "TAS1O", name: "Technology and the Skilled Trades", gradeLevel: "9", credits: 1, subject: "Technology", keywords: "技术教育 技工" },
  { code: "BEM1O", name: "Building the Entrepreneurial Mindset", gradeLevel: "9", credits: 1, subject: "Business", keywords: "创业思维 商科" },

  { code: "ENG2D", name: "English", gradeLevel: "10", credits: 1, subject: "English", keywords: "英语 英文" },
  { code: "MPM2D", name: "Principles of Mathematics", gradeLevel: "10", credits: 1, subject: "Mathematics", keywords: "数学原理" },
  { code: "SNC2D", name: "Science", gradeLevel: "10", credits: 1, subject: "Science", keywords: "综合科学 理科" },
  { code: "CHC2D", name: "Canadian History since World War I", gradeLevel: "10", credits: 1, subject: "History", keywords: "加拿大历史 一战" },
  { code: "CHV2O", name: "Civics and Citizenship", gradeLevel: "10", credits: 0.5, subject: "Civics", keywords: "公民教育 公民与公民身份" },
  { code: "GLC2O", name: "Career Studies", gradeLevel: "10", credits: 0.5, subject: "Career Studies", keywords: "职业规划 生涯规划" },
  { code: "FSF2D", name: "Core French", gradeLevel: "10", credits: 1, subject: "French", keywords: "核心法语 法文" },
  { code: "ICD2O", name: "Digital Technology and Innovations in the Changing World", gradeLevel: "10", credits: 1, subject: "Computer Science", keywords: "数字技术与创新 计算机 编程" },
  { code: "TAS2O", name: "Technology and the Skilled Trades", gradeLevel: "10", credits: 1, subject: "Technology", keywords: "技术教育 技工" },
  { code: "BEP2O", name: "Launching and Leading a Business", gradeLevel: "10", credits: 1, subject: "Business", keywords: "创业与经营 企业管理 商科" },
  { code: "ASM2O", name: "Media Arts", gradeLevel: "10", credits: 1, subject: "Arts", keywords: "媒体艺术 数字艺术" },

  { code: "ENG3U", name: "English", gradeLevel: "11", credits: 1, subject: "English", keywords: "英语 英文 大学预备" },
  { code: "NBE3U", name: "English: Understanding Contemporary First Nations, Métis, and Inuit Voices", gradeLevel: "11", credits: 1, subject: "English", keywords: "英语 英文 加拿大原住民文学" },
  { code: "MCR3U", name: "Functions", gradeLevel: "11", credits: 1, subject: "Mathematics", keywords: "函数 数学" },
  { code: "MCF3M", name: "Functions and Applications", gradeLevel: "11", credits: 1, subject: "Mathematics", keywords: "函数与应用 数学" },
  { code: "ICS3U", name: "Introduction to Computer Science", gradeLevel: "11", credits: 1, subject: "Computer Science", keywords: "计算机科学导论 编程入门" },
  { code: "SBI3U", name: "Biology", gradeLevel: "11", credits: 1, subject: "Science", keywords: "生物 科学" },
  { code: "SCH3U", name: "Chemistry", gradeLevel: "11", credits: 1, subject: "Science", keywords: "化学 科学" },
  { code: "SPH3U", name: "Physics", gradeLevel: "11", credits: 1, subject: "Science", keywords: "物理 科学" },
  { code: "BAF3M", name: "Financial Accounting Fundamentals", gradeLevel: "11", credits: 1, subject: "Business", keywords: "财务会计基础 商科" },
  { code: "HSP3U", name: "Introduction to Anthropology, Psychology, and Sociology", gradeLevel: "11", credits: 1, subject: "Social Science", keywords: "人类学 心理学 社会学 社会科学" },
  { code: "AVI3M", name: "Visual Arts", gradeLevel: "11", credits: 1, subject: "Arts", keywords: "视觉艺术 美术" },

  { code: "ENG4U", name: "English", gradeLevel: "12", credits: 1, subject: "English", keywords: "英语 英文 大学预备" },
  { code: "MHF4U", name: "Advanced Functions", gradeLevel: "12", credits: 1, subject: "Mathematics", keywords: "高等函数 高级函数 数学" },
  { code: "ICS4U", name: "Computer Science", gradeLevel: "12", credits: 1, subject: "Computer Science", keywords: "计算机科学 编程" },
  { code: "MCV4U", name: "Calculus and Vectors", gradeLevel: "12", credits: 1, subject: "Mathematics", keywords: "微积分与向量 矢量 数学" },
  { code: "MDM4U", name: "Mathematics of Data Management", gradeLevel: "12", credits: 1, subject: "Mathematics", keywords: "数据管理 概率统计 数学" },
  { code: "SBI4U", name: "Biology", gradeLevel: "12", credits: 1, subject: "Science", keywords: "生物 科学" },
  { code: "SCH4U", name: "Chemistry", gradeLevel: "12", credits: 1, subject: "Science", keywords: "化学 科学" },
  { code: "SPH4U", name: "Physics", gradeLevel: "12", credits: 1, subject: "Science", keywords: "物理 科学" },
  { code: "BBB4M", name: "International Business Fundamentals", gradeLevel: "12", credits: 1, subject: "Business", keywords: "国际商务 国际贸易 商科" },
  { code: "BOH4M", name: "Business Leadership: Management Fundamentals", gradeLevel: "12", credits: 1, subject: "Business", keywords: "商业领导力 企业管理 商科" },
  { code: "HSB4U", name: "Challenge and Change in Society", gradeLevel: "12", credits: 1, subject: "Social Science", keywords: "社会挑战与变迁 社会科学" },
  { code: "ENG4C", name: "English", gradeLevel: "12", credits: 1, subject: "English", keywords: "英语 英文 学院预备" },
];
