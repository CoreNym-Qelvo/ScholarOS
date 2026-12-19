import { catalogByCode, type lookupCourse } from "@/lib/course-catalog";
import { codeKey, type State } from "@/lib/model";
import { choiceDetails, creditSum, type SemesterDraft } from "../semester-options";
import { audit, type Rule } from "./requirements";

const builtInPathways = new Set(["on-2020", "on-2024", "on-2025"]);
const reviewSubjects = new Set(["Dual Credits", "Transfer Courses", "Special Education", "ESL / ELD"]);
type CatalogCourse = NonNullable<ReturnType<typeof lookupCourse>>;
type Candidate = { code: string; credits: number; earned: boolean; id?: string };

function primaryGroup(course: CatalogCourse, old: boolean) {
  const { subject, gradeLevel, code } = course;
  const grade = Number(gradeLevel);
  if (/^(ENL1|ENG[1-4]|NBE3)/.test(code)) return { name: "English", slot: gradeLevel };
  if (subject === "Mathematics" && grade >= 9 && grade <= 12) {
    // The earlier pathway requires three math credits, at least one at the senior level.
    const slot = old ? (grade >= 11 ? "senior" : "other") : (grade >= 11 ? "senior" : gradeLevel);
    return { name: "Mathematics", slot };
  }
  if (subject === "Science") return { name: "Science" };
  if (subject === "Technology" && (grade === 9 || grade === 10)) return { name: "Technological education (Grade 9 or 10)" };
  if (/^CHC2/.test(code)) return { name: "Canadian history" };
  if (/^CGC1/.test(code)) return { name: "Canadian geography" };
  if (subject === "Arts" || code === "NAC1O") return { name: "Arts" };
  if (subject === "Physical Education") return { name: "Health and physical education" };
  if (/^(FSF|FEF|FIF)/.test(code)) return { name: "French as a second language" };
  if (code === "GLC2O") return { name: "Career studies" };
  if (code === "CHV2O") return { name: "Civics and citizenship" };
}

type PreviewRow = {
  name: string;
  required: number;
  earned: number;
  planned: number;
  plannedCodes: string[];
  remaining: number;
};

function curriculum(code: string) {
  // School suffixes can identify different offerings of the same provincial course.
  return catalogByCode.get(code) ?? (code.length === 6 ? catalogByCode.get(code.slice(0, 5)) : undefined);
}

export function previewGraduation(data: State, draft: SemesterDraft[], rule: Rule) {
  const { assignments, mandatory, electives, other } = audit(data, rule);
  const automatic = rule.jurisdiction === "Ontario" && builtInPathways.has(rule.id);
  const old = rule.id === "on-2020";
  const requirements = [...mandatory, electives];
  const rows = new Map(requirements.map(({ name, required }) => [
    name, { name, required: required!, earned: 0, planned: 0, plannedCodes: [], remaining: required! } as PreviewRow,
  ]));
  const needsReview = new Set(requirements.filter(row => row.status === "Needs Verification").map(row => row.name));
  const candidates: Candidate[] = [];
  const activeCodes = new Set(data.courses.filter(course => course.status !== "Dropped").map(course => codeKey(course.code)));
  const seen = new Set<string>();
  const review = new Set<string>();
  const assigned = new Set<Candidate>();
  const slots = new Map<string, number>();

  function add(course: Candidate) {
    if (course.credits <= 0) return;
    const code = codeKey(course.code);
    const key = curriculum(code)?.code ?? code;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ ...course, code });
  }

  const completed = data.courses.filter(course => course.status === "Completed");
  // Prefer the recorded match if the same course appears more than once on the transcript.
  completed.sort((a, b) => Number(assignments.has(b.id)) - Number(assignments.has(a.id)));
  for (const course of completed) add({ ...course, earned: true });
  for (const { courses } of draft) {
    for (const choice of courses) {
      const course = choiceDetails(data, choice);
      if (course && (choice.kind === "existing" || !activeCodes.has(codeKey(course.code)))) {
        add({ ...course, earned: false, id: choice.kind === "existing" ? choice.courseId : undefined });
      }
    }
  }

  function apply(course: Candidate, name: string, limit = course.credits) {
    const row = rows.get(name);
    if (!row || assigned.has(course)) return 0;
    const used = Math.min(course.credits, Math.max(0, limit), row.remaining);
    if (used <= 0) return 0;
    assigned.add(course);
    if (course.earned) row.earned = creditSum([row.earned, used]);
    else {
      row.planned = creditSum([row.planned, used]);
      row.plannedCodes.push(course.code);
    }
    row.remaining = creditSum([row.remaining, -used]);
    return used;
  }

  for (const course of candidates) {
    const explicit = course.id && assignments.get(course.id);
    if (!explicit) continue;
    if (needsReview.has(explicit)) review.add(course.code);
    else {
      const known = curriculum(course.code);
      const match = automatic && known ? primaryGroup(known, old) : undefined;
      const used = apply(course, explicit);
      if (match?.slot && match.name === explicit) {
        const key = explicit + match.slot;
        slots.set(key, creditSum([slots.get(key) ?? 0, used]));
      }
    }
    // An explicit assignment stays with the requirement the student selected.
    assigned.add(course);
  }

  const standard = candidates.flatMap(course => {
    if (assigned.has(course)) return [];
    const known = curriculum(course.code);
    if (!automatic || !known || reviewSubjects.has(known.subject) || /^OLC|^COOP|^COP/.test(known.code)) {
      review.add(course.code);
      return [];
    }
    return [{ course, known }];
  });

  for (const { course, known } of standard) {
    const match = primaryGroup(known, old);
    if (!match) continue;
    if (!match.slot) {
      apply(course, match.name);
      continue;
    }
    const key = match.name + match.slot;
    const used = slots.get(key) ?? 0;
    const cap = match.slot === "other" ? 2 : 1;
    slots.set(key, creditSum([used, apply(course, match.name, cap - used)]));
  }
  if (old) {
    for (const { course, known } of standard) {
      // Once the senior slot is covered, additional senior math can fill the remaining math credits.
      if (known.subject === "Mathematics" && Number(known.gradeLevel) >= 11) apply(course, "Mathematics");
    }
  }

  // Earlier options overlap. Give the less flexible groups first choice, with
  // extra FSL, co-op and school exceptions left to the recorded school decision.
  const flexible = old ? ["Group 3", "Group 2", "Group 1"] : ["STEM-related course group"];
  for (const name of flexible) {
    for (const { course, known } of standard) {
      const { subject, gradeLevel } = known;
      const eligible = name === "Group 3" ? subject === "Technology" || subject === "Computer Science" ||
          (subject === "Science" && Number(gradeLevel) >= 11)
        : name === "Group 2" ? ["Physical Education", "Arts", "Business"].includes(subject)
        : name === "Group 1" ? ["English", "Languages", "Social Science", "Indigenous Studies", "History", "Geography", "Career Studies", "Civics"].includes(subject)
        : ["Business", "Computer Science"].includes(subject) ||
          (["Mathematics", "Science", "Technology"].includes(subject) &&
            rows.get(subject === "Technology" ? "Technological education (Grade 9 or 10)" : subject)?.remaining === 0);
      if (eligible) apply(course, name);
    }
  }

  for (const { course, known } of standard) {
    if (assigned.has(course)) continue;
    const match = primaryGroup(known, old);
    if (old && match?.name === "French as a second language") {
      review.add(course.code);
    } else {
      apply(course, "Electives");
    }
  }

  const creditsByRequirement = [...rows.values()];
  const applied = creditSum(creditsByRequirement.map(row => row.earned + row.planned));
  return {
    earned: creditSum(candidates.filter(course => course.earned).map(course => course.credits)),
    selected: creditSum(candidates.filter(course => !course.earned).map(course => course.credits)),
    remaining: Math.max(
      creditSum(creditsByRequirement.map(row => row.remaining)),
      creditSum([rule.requiredCredits, -applied]),
    ),
    rows: creditsByRequirement,
    other,
    review: [...review],
  };
}
