import { credits } from "@/lib/metrics";
import { trackedGraduationRequirements, type GraduationRule } from "@/lib/graduation-policy";
import { codeKey, type Course, type GraduationRecord, type State } from "@/lib/model";

export type Rule = GraduationRule;
export type Requirement = {
  name: string;
  required: number | null;
  earned: number;
  courses: Course[];
  status: GraduationRecord["status"];
  record?: GraduationRecord;
};

export function creditStatus(courses: Course[], required: number): GraduationRecord["status"] {
  const earned = courses.filter(c => c.status === "Completed").reduce((n,c) => n+c.credits,0);
  if (earned + 1e-8 >= required) return "Completed";
  return earned > 0 || courses.some(c => c.status === "In Progress") ? "In Progress" : "Not Started";
}

export function otherRequirementStatus(
  name: string, rule: Rule, record?: GraduationRecord, courses: Course[] = [],
): GraduationRecord["status"] {
  const tracked = trackedGraduationRequirements(rule);
  if (record?.status === "Needs Verification") return record.status;
  if (name === tracked.community?.requirement && record?.communityHours != null) {
    return record.communityHours >= tracked.community.hours ? "Completed" : record.communityHours > 0 ? "In Progress" : "Not Started";
  }
  if (name === tracked.online?.requirement) {
    if (record?.onlineOptOut) return "Completed";
    if (record?.onlineCredits != null) {
      return record.onlineCredits >= tracked.online.credits ? "Completed" : record.onlineCredits > 0 ? "In Progress" : "Not Started";
    }
  }
  if (name === tracked.literacy?.requirement && !record &&
      courses.some(course => /^OLC4O[A-Z0-9]?$/.test(codeKey(course.code)) && course.status === "Completed" && course.credits > 0)) {
    return "Completed";
  }
  return record?.status ?? "Not Started";
}

export function audit(data: State, rule: Rule) {
  const records = data.graduation.filter(r => r.ruleId === rule.id);
  const assignments = new Map<string,string>();
  function requirement(name:string, required:number | null): Requirement {
    const record = records.find(r => r.requirementKey === name);
    const courses = required == null ? [] : data.courses.filter(c =>
      !assignments.has(c.id) && record?.courseIds.includes(c.id));
    for (const course of courses) assignments.set(course.id,name);
    const earned = courses.filter(c => c.status === "Completed").reduce((n,c) => n+c.credits,0);
    const stored = record?.status ?? "Not Started";
    const status = required === null ? otherRequirementStatus(name,rule,record,data.courses)
      : stored === "Needs Verification" ? stored : creditStatus(courses,required);
    return { name, required, earned, courses, status, record };
  }
  const mandatory = rule.groups.map(g=>requirement(g.name,g.credits));
  const electives = requirement("Electives",rule.electives);
  const other = rule.other.map(name=>requirement(name,null));
  const compulsory = mandatory.reduce((n,g) => n + Math.min(g.earned,g.required!),0);
  const completed = credits(data);
  const assigned = compulsory + Math.min(electives.earned,rule.electives);
  return { mandatory, electives, other, assignments, compulsory, completed, remaining:Math.max(0,rule.requiredCredits-assigned) };
}
