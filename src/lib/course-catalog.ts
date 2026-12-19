import { courseFamilies, type Family } from "./course-families";
import { dualCourses } from "./dual-courses";
import { formerCourses } from "./former-courses";
import { alternativeCourses, transferCourses } from "./special-courses";
import { codeKey, gradeLevels } from "./model";

const special: Record<string, Family[]> = {
  "Dual Credits": dualCourses,
  "Transfer Courses": transferCourses,
  "Special Education": alternativeCourses,
};
const sources = [courseFamilies, formerCourses, special];
export const courseSubjects = [...new Set(sources.flatMap(source => Object.keys(source)))];
const grades = new Map(gradeLevels.map((grade, i) => [String(i + 1), grade]));

// Keep familiar choices at the top within each grade, ahead of specialist courses.
const featured = [
  "ENL1W", "MTH1W", "SNC1W", "CGC1W", "FSF1D", "PPL1O", "AVI1O", "TAS1O", "BEM1O",
  "ENG2D", "MPM2D", "SNC2D", "CHC2D", "CHV2O", "GLC2O", "FSF2D", "ICD2O", "TAS2O", "BEP2O", "ASM2O",
  "ENG3U", "NBE3U", "MCR3U", "MCF3M", "ICS3U", "SBI3U", "SCH3U", "SPH3U", "BAF3M", "HSP3U", "AVI3M",
  "ENG4U", "MHF4U", "ICS4U", "MCV4U", "MDM4U", "SBI4U", "SCH4U", "SPH4U", "BBB4M", "BOH4M", "HSB4U", "ENG4C",
];
const priority = new Map(featured.map((code, index) => [code, index]));
const formerCodes = new Set([
  "ENG1D", "ENG1P", "MPM1D", "MFM1P", "SNC1D", "SNC1P", "CGC1D", "CGC1P", "ICS2O", "BBI1O", "BBI2O", "BTT1O", "BTT2O",
  ...Object.values(formerCourses).flat().flatMap(([codes]) => codes.split(" ")),
]);
const pathways: Record<string, [string, string]> = {
  W: ["De-streamed", "不分流"], D: ["Academic", "学术型"], P: ["Applied", "应用型"],
  U: ["University", "大学预备"], M: ["University/College", "大学或学院预备"],
  C: ["College", "学院预备"], E: ["Workplace", "就业预备"], O: ["Open", "开放型"],
  T: ["Dual credit", "双学分"], Y: ["Apprenticeship dual credit", "学徒制双学分"],
  N: ["Non-credit", "非学分课程"], H: ["Academic transfer", "学术衔接"],
  K: ["University transfer", "大学预备衔接"], S: ["Workplace transfer", "就业衔接"],
};

export function coursePathway(code: string): [string, string] {
  if (formerCodes.has(code.slice(0, 5))) return ["Former code", "往年代码"];
  return pathways[code[4]] ?? ["Locally developed", "地方开发课程"];
}

function rank(code: string) {
  return priority.get(code) ?? featured.length + Number(formerCodes.has(code));
}

// Planning defaults only. A college can assign different values to the same dual-credit code.
// https://iject.ca/resources/docs/DCCC_2025-26_EL/DCC_2025_2026_Aug_21_ENG.pdf
const apprenticeshipCredits: Record<string, number> = {
  TCV4Y:3, TKA4Y:3, TKC4Y:4, TLA4Y:3, TNA4Y:2, TNC4Y:2, TON4Y:1,
  TRB4Y:2, TRC4Y:2, TRD4Y:3, TSA4Y:2, TSB4Y:2, TSY4Y:2, TSZ4Y:2,
  TTD4Y:2, TTE4Y:2, TTF4Y:2, TTO4Y:2, TTR4Y:2, TTV4Y:2, TUD4Y:3, TXF4Y:2, TZB4Y:2,
};
function defaultCredits(code: string, subject: string) {
  if (subject === "Special Education") return 0;
  if (subject === "Transfer Courses" || code === "CHV2O" || code === "GLC2O") return 0.5;
  return apprenticeshipCredits[code] ?? 1;
}

function aliases(code: string, name: string) {
  if (/^(FSF|FEF|FIF)/.test(code)) return "FSL French as a second language";
  if (name.includes("Chinese")) return "Mandarin Chinese 國語 普通話 中文";
  if (code.endsWith("4Y")) return "OYAP SCWI apprentice 学徒 技工 雙學分";
  if (code.endsWith("4T")) return "college SCWI 双学分 雙學分";
  if (code.endsWith("N")) return "alternative 无学分 特殊教育";
  return "";
}

export const courseCatalog = sources.flatMap(source => Object.entries(source)).flatMap(([subject, families]) =>
  families.flatMap(([codes, name, keywords]) => codes.split(" ").map(code => ({
    code, name, subject,
    // Letter-based levels and years of attendance do not indicate a grade.
    gradeLevel: grades.get(code[3]) ?? "By level",
    credits: defaultCredits(code, subject),
    keywords: `${keywords} ${coursePathway(code).join(" ")} ${aliases(code,name)}`.trim(),
  }))),
).sort((a,b) => rank(a.code) - rank(b.code));

export const catalogByCode = new Map(courseCatalog.map(c => [c.code, c]));

// The optional sixth character belongs to the school. Never strip it from a saved code.
export function lookupCourse(value: string) {
  const code = codeKey(value);
  const exact = catalogByCode.get(code);
  if (exact || !/^[A-Z0-9]{6}$/.test(code)) return exact;
  const base = catalogByCode.get(code.slice(0,5));
  return base && { ...base, code };
}

type SearchableCourse = { code: string; name: string; subject?: string; school?: string; keywords?: string };

function searchKey(value: string) {
  return codeKey(value.normalize("NFKD").replace(/[\p{M}\p{P}]/gu, ""));
}

export function matchesCourse(c: SearchableCourse, query: string) {
  if (!query) return true;
  const code = codeKey(c.code);
  const key = searchKey(query);
  if (!key) return false;
  // Match the program, not the shared subject label or words like "welding".
  if (key === "ESL" || key === "ELD") return code.startsWith(key) || c.name.toUpperCase().split(/\W+/).includes(key);
  return code.includes(key) || [c.name, c.subject, c.school, c.keywords ?? lookupCourse(code)?.keywords]
    .some(field => field && searchKey(field).includes(key));
}
