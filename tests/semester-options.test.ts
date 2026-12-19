import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { catalogByCode, courseCatalog, coursePathway, courseSubjects, matchesCourse } from "../src/lib/course-catalog";
import { codeKey, emptyState, gradeLevels, schemas, semesterCourse } from "../src/lib/model";
import {
  choiceDetails, choiceId, courseOptions, creditSum, draftSchema, planDraft, type Choice,
} from "../src/features/semester-options";

const stamps = () => ({ id: randomUUID(), createdAt: "", updatedAt: "" });

test("catalog courses are unique, searchable in Chinese and valid for their grade", () => {
  const codes = new Set<string>();
  for (const course of courseCatalog) {
    assert.match(course.code, /^[A-Z]{3}[1-4A-E][CDELMOPUW1-8]$/);
    if (course.gradeLevel === "By level") {
      assert.match(course.code, /^(ESL|ELD|EAN|FFA|FFP|L[A-Z]{2})[A-E]/, course.code);
    } else {
      assert.equal(course.gradeLevel, String(Number(course.code[3]) + 8), course.code);
    }
    assert.ok(!codes.has(codeKey(course.code)), course.code);
    codes.add(codeKey(course.code));
    assert.match(course.keywords, /\p{Script=Han}/u, course.code);
    assert.ok(course.credits > 0 && courseSubjects.includes(course.subject), course.code);
    assert.ok(semesterCourse.safeParse({ kind: "new", ...course }).success, course.code);
  }
  for (const grade of gradeLevels) {
    const courses = courseCatalog.filter(c => c.gradeLevel === grade);
    assert.ok(new Set(courses.map(c => c.subject)).size >= 10, grade);
  }
  assert.ok(codes.size >= 1400);
  for (const code of ["ENG4U", "MHF4U", "ICS4U", "MCV4U", "MAT1L", "ENG2P", "SBI3C", "MEL4E", "NBE3C",
    "CHG38", "DCO3O", "OLC4O", "FIF4U", "PSK4U", "HFA4U", "SES4U", "BAT4M", "IDC4U", "TER4M", "AWQ2O", "LKBDU"]) {
    assert.ok(codes.has(code), code);
  }
  assert.deepEqual(courseCatalog.filter(c=>c.credits===0.5).map(c=>c.code), ["CHV2O", "GLC2O"]);
  for (const code of ["KALAN", "QAP99", "QEV1W", "LKBBH", "DEL3O"]) assert.ok(!codes.has(code), code);
  assert.equal(coursePathway("ICS2O")[0], "Former code");
  assert.equal(coursePathway("SBI3C")[0], "College");
});

test("search reaches specialized subjects and language levels without confusing ESL and ELD", () => {
  const {common} = courseOptions(emptyState(), []);
  const results = (query: string) => common.filter(c => matchesCourse(c,codeKey(query))).map(c => c.code);
  for (const prefix of ["ESL", "ELD"]) {
    const codes = [..."ABCDE"].map(level=>`${prefix}${level}O`);
    assert.deepEqual(results(prefix), codes);
    for (const code of codes) assert.equal(catalogByCode.get(code)?.gradeLevel, "By level");
  }
  for (const [query, code] of [["esl do", "ESLDO"], ["英语读写", "ELDEO"], ["机器人", "TER4M"], ["会计", "BAT4M"],
    ["kinEsIoLogy", "PSK4U"], ["简体中文", "LKBDU"], ["粤语", "LKCDU"], ["摄影", "AWQ4M"], ["天文", "SAT33"]]) {
    assert.ok(results(query).includes(code), query);
  }
  assert.equal(common[0].code, "ENL1W");
  assert.equal(common.find(c=>c.code==="ESLDO")?.choice.kind,"new");
});

test("existing courses take precedence over matching templates and catalog entries across code formats", () => {
  const state = emptyState();
  const owned = { ...stamps(), ...schemas.courses.parse({ code: "mh f4u", name: "My functions", status: "Completed" }) };
  const template = { ...stamps(), ...schemas.courseTemplates.parse({ code: "ics 4u", name: "Computing", school: "School" }) };
  state.courses.push(owned);
  state.courseTemplates.push(template, { ...template, ...stamps(), code: "MHF4U", name: "Other functions" });
  const { mine, templates, common } = courseOptions(state, []);
  assert.deepEqual(mine.map(c => choiceId(c.choice)), [owned.id]);
  assert.deepEqual(templates.map(c => choiceId(c.choice)), [template.id]);
  assert.ok(!common.some(c => codeKey(c.code) === "MHF4U"));
  assert.equal(choiceDetails(state, mine[0].choice)?.name, owned.name);
  assert.equal(choiceDetails(state, templates[0].choice)?.name, template.name);
  assert.ok(mine[0].keywords?.includes("函数"));
  assert.ok(templates[0].keywords?.includes("计算机"));
  assert.ok(common.some(c => c.code === "MCV4U" && c.keywords?.includes("微积分")));
  const restored = courseOptions(state, [{kind:"new",code:"MHF4U",name:"Old draft",credits:1}]);
  assert.ok(!restored.common.some(c => codeKey(c.code)==="MHF4U"));
});

test("dropped courses and stale references cannot be selected as existing records", () => {
  const state = emptyState();
  const dropped = { ...stamps(), ...schemas.courses.parse({ code: "ENG4U", name: "English", status: "Dropped" }) };
  state.courses.push(dropped);
  const { mine, common } = courseOptions(state, []);
  assert.equal(mine.length, 0);
  assert.ok(common.some(c => c.code === dropped.code && c.choice.kind === "new"));
  assert.equal(choiceDetails(state, { kind: "existing", courseId: dropped.id }), undefined);
  assert.equal(choiceDetails(state, { kind: "existing", courseId: randomUUID() }), undefined);
  assert.equal(choiceDetails(state, { kind: "template", templateId: randomUUID() }), undefined);
});

test("current grade is shown first without hiding courses from other years", () => {
  const state = emptyState();
  for (const grade of gradeLevels) {
    state.profile.currentGrade = grade;
    const { common } = courseOptions(state, []);
    const count = courseCatalog.filter(c => c.gradeLevel === grade).length;
    assert.equal(common.length, courseCatalog.length);
    assert.ok(common.slice(0, count).every(c => c.gradeLevel === grade));
    assert.ok(common.slice(count).every(c => c.gradeLevel !== grade));
  }
});

test("unfilled targets stay blank while a saved zero and fractional targets round-trip", () => {
  const blank = planDraft(null);
  assert.ok(blank.every(term => term.target === "" && !term.courses.length));
  const courseId = randomUUID();
  const saved = blank.map(() => ({ targetCredits: 0, courseIds: [] as string[] }));
  saved[1] = { targetCredits: 0.5, courseIds: [courseId] };
  const draft = planDraft(saved);
  assert.equal(draft[0].target, "0");
  assert.deepEqual(draft[1], { target: "0.5", courses: [{ kind: "existing", courseId }] });
  draft[1].courses.pop();
  assert.deepEqual(saved[1].courseIds, [courseId]);
  assert.equal(creditSum([]), 0);
  assert.equal(creditSum([0.1, 0.2]), 0.3);
  assert.equal(creditSum([0.5, 0.5, 1]), 2);
});

test("a partially filled draft restores all choice types and keeps custom edits searchable", () => {
  const draft = planDraft(null);
  const custom: Choice = { kind: "new", code: "mcv 4u", name: "My calculus", credits: 0.5, gradeLevel: "12", subject: "Mathematics" };
  const extra: Choice = { kind: "new", code: "LOCAL", name: "自定义课程", credits: 1 };
  draft[0] = { target: "2.5", courses: [{ kind: "existing", courseId: randomUUID() }, custom, extra] };
  draft[1] = { target: "1", courses: [{ kind: "template", templateId: randomUUID() }] };
  draft[2].target = "0";
  const restored = draftSchema.parse(JSON.parse(JSON.stringify(draft)));
  assert.deepEqual(restored.map(term => term.target), draft.map(term => term.target));
  assert.deepEqual(restored[0].courses, [draft[0].courses[0], custom, { ...extra, subject: "", gradeLevel: "" }]);
  assert.deepEqual(restored[1].courses, draft[1].courses);
  const state = emptyState();
  const { common } = courseOptions(state, restored.flatMap(term => term.courses));
  const matches = common.filter(c => choiceId(c.choice) === "MCV4U");
  assert.equal(matches.length, 1);
  assert.deepEqual(choiceDetails(state, matches[0].choice), custom);
  assert.ok(matches[0].keywords?.includes("微积分"));
  assert.ok(common.some(c => c.code === extra.code && c.name === extra.name));
  assert.equal(courseCatalog.find(c => c.code === "MCV4U")?.name, "Calculus and Vectors");
  assert.ok(!draftSchema.safeParse(restored.slice(1)).success);
  restored[0].courses = [{ kind: "existing", courseId: "broken" }];
  assert.ok(!draftSchema.safeParse(restored).success);
});
