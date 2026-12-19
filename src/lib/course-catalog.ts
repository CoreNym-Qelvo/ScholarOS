import { courseFamilies } from "./course-families";
import { codeKey, gradeLevels } from "./model";

export const courseSubjects = Object.keys(courseFamilies);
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
]);
const pathways: Record<string, [string, string]> = {
  W: ["De-streamed", "不分流"], D: ["Academic", "学术型"], P: ["Applied", "应用型"],
  U: ["University", "大学预备"], M: ["University/College", "大学或学院预备"],
  C: ["College", "学院预备"], E: ["Workplace", "就业预备"], O: ["Open", "开放型"],
};

export function coursePathway(code: string): [string, string] {
  if (formerCodes.has(code)) return ["Former code", "往年代码"];
  return pathways[code[4]] ?? ["Locally developed", "地方开发课程"];
}

function rank(code: string) {
  return priority.get(code) ?? featured.length + Number(formerCodes.has(code));
}

export const courseCatalog = Object.entries(courseFamilies).flatMap(([subject, families]) =>
  families.flatMap(([codes, name, keywords]) => codes.split(" ").map(code => ({
    code, name, subject,
    // The fourth character of ESL, ELD and language codes is a level, not a grade.
    gradeLevel: grades.get(code[3]) ?? "By level",
    credits: code === "CHV2O" || code === "GLC2O" ? 0.5 : 1,
    keywords: `${keywords} ${coursePathway(code).join(" ")}`,
  }))),
).sort((a,b) => rank(a.code) - rank(b.code));

export const catalogByCode = new Map(courseCatalog.map(c => [c.code, c]));

type SearchableCourse = { code: string; name: string; subject?: string; school?: string; keywords?: string };

export function matchesCourse(c: SearchableCourse, query: string) {
  if (!query) return true;
  const code = codeKey(c.code);
  // Match the program, not the shared subject label or words like "welding".
  if (query === "ESL" || query === "ELD") return code.startsWith(query) || c.name.toUpperCase().split(/\W+/).includes(query);
  return code.includes(query) || [c.name, c.subject, c.school, c.keywords ?? catalogByCode.get(code)?.keywords]
    .some(field => field && codeKey(field).includes(query));
}
