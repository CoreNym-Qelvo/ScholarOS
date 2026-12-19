import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { catalogByCode, courseCatalog, coursePathway, courseSubjects, lookupCourse, matchesCourse } from "../src/lib/course-catalog";
import { codeKey, emptyState, gradeLevels, schemas, semesterCourse, semesterDraftSchema as draftSchema } from "../src/lib/model";
import {
  choiceDetails, choiceId, courseCodeIndex, courseOptions, creditSum, planDraft, readCourseCodes, type Choice,
} from "../src/features/semester-options";

const stamps = () => ({ id: randomUUID(), createdAt: "", updatedAt: "" });

test("bulk entry preserves line numbers and order and only counts valid courses once", () => {
  const index = courseCodeIndex(courseOptions(emptyState(), []), []);
  const rows = readCourseCodes(" chv2o \r\n\r\nMHF 4u\nCHV2O\neng4u\nUNKNOWN\n", index, new Map([["ENG4U", 3]]));
  assert.deepEqual(rows.map(row => [row.line, row.option?.code, row.issue]), [
    [1, "CHV2O", undefined], [3, "MHF4U", undefined], [4, undefined, "duplicate"],
    [5, undefined, "other"], [6, undefined, "unknown"],
  ]);
  assert.equal(rows[3].other, 3);
  assert.equal(creditSum(rows.map(row => row.option?.credits ?? 0)), 1.5);
});

test("bulk entry respects existing courses, template choices and custom credits", () => {
  const state = emptyState();
  state.courses.push({ ...stamps(), ...schemas.courses.parse({ code: "ENG4U", name: "English" }) });
  const school = { ...stamps(), ...schemas.courseTemplates.parse({ code: "MCV4U", school: "A", name: "Calculus" }) };
  state.courseTemplates.push(school);
  const index = courseCodeIndex(courseOptions(state, []), []);
  assert.equal(index.get("ENG4U")?.choice.kind, "existing");
  assert.equal(index.get("MCV4U")?.choice.kind, "template");
  state.courseTemplates.push({ ...school, ...stamps(), school: "B" });
  const options = courseOptions(state, []);
  assert.equal(readCourseCodes("MCV4U", courseCodeIndex(options, []), new Map())[0].issue, "ambiguous");
  assert.equal(courseCodeIndex(options, [options.templates[1].choice]).get("MCV4U")?.school, "B");
  const custom: Choice[] = [{ kind:"new", code:"MCV4U", name:"Short calculus", credits:0.5 }];
  assert.equal(courseCodeIndex(courseOptions(state, custom), custom).get("MCV4U")?.credits, 0.5);
});

test("catalog courses are unique, searchable in Chinese and valid for their grade", () => {
  const codes = new Set<string>();
  for (const course of courseCatalog) {
    if (course.subject === "Special Education") assert.match(course.code, /^K[A-Z]{2}[A-P]N$/);
    else if (course.subject === "Transfer Courses") assert.match(course.code, /^(L[A-Z]{2}(BH|CK)|MPM1H|SCH3K|FRA3S)$/);
    else if (course.subject === "Dual Credits") assert.match(course.code, /^[A-Z]{3}4[TY]$/);
    else assert.match(course.code, /^[A-Z]{3}[1-4A-E][CDELMOPUW1-8]$/);
    if (course.gradeLevel === "By level") {
      assert.match(course.code, /^(K[A-Z]{2}[A-P]|(ESL|ELD|EAN|FFA|FFP|L[A-Z]{2})[A-E])/, course.code);
    } else {
      assert.equal(course.gradeLevel, String(Number(course.code[3]) + 8), course.code);
    }
    assert.ok(!codes.has(codeKey(course.code)), course.code);
    codes.add(codeKey(course.code));
    assert.match(course.keywords, /\p{Script=Han}/u, course.code);
    assert.ok(courseSubjects.includes(course.subject), course.code);
    assert.equal(course.credits === 0, course.subject === "Special Education", course.code);
    assert.ok(course.credits >= 0 && course.credits <= 4, course.code);
    assert.ok(semesterCourse.safeParse({ kind: "new", ...course }).success, course.code);
  }
  for (const grade of gradeLevels) {
    const courses = courseCatalog.filter(c => c.gradeLevel === grade);
    assert.ok(new Set(courses.map(c => c.subject)).size >= 10, grade);
  }
  assert.ok(codes.size >= 2634);
  for (const code of ["ENG4U", "MHF4U", "ICS4U", "MCV4U", "MAT1L", "ENG2P", "SBI3C", "MEL4E", "NBE3C",
    "CHG38", "DCO3O", "OLC4O", "FIF4U", "PSK4U", "HFA4U", "SES4U", "BAT4M", "IDC4U", "TER4M", "AWQ2O", "LKBDU"]) {
    assert.ok(codes.has(code), code);
  }
  assert.deepEqual(courseCatalog.filter(c=>c.credits===0.5 && c.subject!=="Transfer Courses").map(c=>c.code), ["CHV2O", "GLC2O"]);
  for (const code of ["PLE99", "QAP99", "QEE99", "QEV1W", "QMA99", "QSE99", "DEL3O"]) assert.ok(!codes.has(code), code);
  assert.equal(coursePathway("ICS2O")[0], "Former code");
  assert.equal(coursePathway("SBI3C")[0], "College");
});

test("special programs preserve credit defaults, level distinctions and transcript codes", () => {
  assert.equal(courseCatalog.filter(c=>c.subject==="Special Education").length, 256);
  assert.equal(courseCatalog.filter(c=>c.subject==="Transfer Courses").length, 299);
  assert.ok(courseCatalog.filter(c=>c.subject==="Dual Credits").length >= 597);
  assert.equal(lookupCourse("KALAN")?.credits, 0);
  assert.equal(lookupCourse("KTTPN")?.gradeLevel, "By level");
  assert.equal(lookupCourse("LKBBH")?.credits, 0.5);
  assert.equal(lookupCourse("TNA4Y")?.credits, 2);
  assert.equal(coursePathway("MCB4U")[0], "Former code");
  assert.equal(coursePathway("IBU4T")[0], "Dual credit");
  const index = courseCodeIndex(courseOptions(emptyState(), []), []);
  const choices = readCourseCodes(courseCatalog.map(c=>c.code).join("\n"), index, new Map());
  assert.deepEqual(choices.map(c=>c.option?.code),courseCatalog.map(c=>c.code));
});

test("school suffixes survive lookup and bulk selection, and exact records take precedence", () => {
  const state = emptyState();
  const owned = { ...stamps(), ...schemas.courses.parse({ code: "ENG4U1", name: "My English" }) };
  state.courses.push(owned);
  const index = courseCodeIndex(courseOptions(state, []), []);
  const rows = readCourseCodes("eng4u1\nENG4U2\nTNA4YV\nZXX9U1\nENG4U11", index, new Map());
  assert.deepEqual(rows[0].option?.choice,{kind:"existing",courseId:owned.id});
  assert.equal(rows[1].option?.code,"ENG4U2");
  assert.equal(rows[1].option?.name,"English");
  assert.equal(rows[2].option?.credits,2);
  assert.equal(rows[3].issue,"unknown");
  assert.equal(rows[4].issue,"unknown");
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
    ["kinEsIoLogy", "PSK4U"], ["简体中文", "LKBDU"], ["粤语", "LKCDU"], ["摄影", "AWQ4M"], ["天文", "SAT33"],
    ["游戏开发", "IBU4T"], ["metis", "NBE3U"], ["The Writer’s Craft", "EWC4U"], ["Mandarin Chinese","LKBDU"],
    ["financial literacy", "GLC2O"], ["FSL","FSF1D"], ["学徒","TNA4Y"], ["电脑","KTTAN"], ["焊接","TLA4Y"]]) {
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
