import { randomUUID } from "node:crypto";
import { strict as assert } from "node:assert";
import test from "node:test";
import { emptyState, schemas } from "../src/lib/model";
import { courseDefaults } from "../src/features/academics/course-defaults";
import { reportFor } from "../src/features/academics/report";
import { semesterSummaries } from "../src/features/academics/semesters";
import { weekSummary } from "../src/features/academics/week";
import { audit } from "../src/features/academics/requirements";
import rules from "../src/lib/rules.json";

const startedAt = "2026-12-31T15:30:00.000Z";
const endedAt = "2026-12-31T16:30:00.000Z";
const stamps = () => ({ id:randomUUID(), createdAt:startedAt, updatedAt:endedAt });

test("New courses copy the current school and grade without changing previous courses", () => {
  const state = emptyState();
  state.profile.schoolName = "North School";
  state.profile.schoolWebsite = "https://north.example";
  state.profile.currentGrade = "11";
  const first = schemas.courses.parse({code:"ENG3U",name:"English",...courseDefaults(state.profile)});
  state.profile.schoolName = "South School";
  state.profile.schoolWebsite = "https://south.example";
  state.profile.currentGrade = "12";
  assert.deepEqual(courseDefaults(state.profile),{
    school:"South School",schoolWebsite:"https://south.example",gradeLevel:"12",
  });
  assert.equal(first.school,"North School");
  assert.equal(first.schoolWebsite,"https://north.example");
  assert.equal(first.gradeLevel,"11");
});

test("Course templates copy all editable course fields without identities or later changes", () => {
  const state = emptyState();
  state.profile.schoolName = "Current School";
  const template = {...stamps(),...schemas.courseTemplates.parse({
    school:"Other School",schoolWebsite:"https://other.example",code:"ENG4U",name:"English",
    credits:0.5,subject:"English",gradeLevel:"12",description:"Essay writing",
    gradingRules:"Portfolio 70%, exam 30%",semesterSchedule:"Fall",
    startDate:"2026-09-01",endDate:"2026-12-31",
  })};
  state.courseTemplates.push(template);
  const draft = courseDefaults(state.profile,template);
  assert.equal("id" in draft,false);
  assert.equal("createdAt" in draft,false);
  assert.equal(draft.credits,"0.5");
  const course = schemas.courses.parse({...draft,credits:Number(draft.credits),name:"English: Writing"});
  assert.equal(template.name,"English");
  template.gradingRules = "Exam 100%";
  state.courseTemplates.length = 0;
  assert.equal(course.school,"Other School");
  assert.equal(course.schoolWebsite,"https://other.example");
  assert.equal(course.name,"English: Writing");
  assert.equal(course.subject,"English");
  assert.equal(course.gradeLevel,"12");
  assert.equal(course.credits,0.5);
  assert.equal(course.description,"Essay writing");
  assert.equal(course.gradingRules,"Portfolio 70%, exam 30%");
  assert.equal(course.semesterSchedule,"Fall");
  assert.equal(course.startDate,"2026-09-01");
  assert.equal(course.endDate,"2026-12-31");
});

test("Semester summaries count each course once, ignore stale links and follow status changes", () => {
  const data = emptyState();
  assert.deepEqual(semesterSummaries(data.profile.semesterPlan,data.courses),[]);
  const courses = [
    {code:"CHV2O",name:"Civics",status:"Completed",credits:0.5},
    {code:"ENG4U",name:"English",status:"Not Started"},
    {code:"MHF4U",name:"Advanced Functions",status:"In Progress"},
    {code:"ICS4U",name:"Computer Science",status:"Dropped"},
  ].map(fields => ({...stamps(),...schemas.courses.parse(fields)}));
  const [completed,upcoming,started,dropped] = courses;
  const plan = [
    {targetCredits:3,courseIds:[completed.id,completed.id,upcoming.id,randomUUID(),dropped.id]},
    {targetCredits:1,courseIds:[completed.id,started.id]},
    {targetCredits:0,courseIds:[]},
    {targetCredits:2,courseIds:[]},
  ];
  assert.deepEqual(semesterSummaries(plan,courses),[
    {semester:1,targetCredits:3,selected:1.5,completed:0.5,courses:[completed,upcoming,dropped]},
    {semester:2,targetCredits:1,selected:1,completed:0,courses:[started]},
    {semester:3,targetCredits:0,selected:0,completed:0,courses:[]},
    {semester:4,targetCredits:2,selected:0,completed:0,courses:[]},
  ]);
  completed.status = "Dropped";
  started.status = "Completed";
  const totals = semesterSummaries(plan,courses).map(term => [term.selected,term.completed]);
  assert.deepEqual(totals,[[1,0],[1,1],[0,0],[0,0]]);
});

function fixture() {
  const state = emptyState();
  const course = { ...stamps(), ...schemas.courses.parse({name:"English", code:"ENG4U", targetGrade:90}) };
  state.courses.push(course);
  const courseId = course.id;
  state.sessions.push({...stamps(),...schemas.sessions.parse({
    startedAt, endedAt, durationSeconds:3600, courseId, status:"Completed",
  })});
  state.assignments.push({...stamps(),...schemas.assignments.parse({
    title:"Essay", courseId, status:"Graded", score:40, maxScore:50, weight:25, dueDate:endedAt, submittedAt:endedAt,
  })});
  state.assignments.push({...stamps(),...schemas.assignments.parse({
    title:"Pending", courseId, status:"Not Started", weight:25, dueDate:endedAt,
  })});
  state.grades.push({...stamps(),...schemas.grades.parse({
    title:"Earlier", courseId, score:90, weight:50, gradedAt:startedAt,
  })});
  state.plans.push({...stamps(),...schemas.plans.parse({
    title:"Review", type:"Review", courseId, status:"Completed", startAt:startedAt, endAt:endedAt, completedAt:endedAt,
  })});
  return state;
}

test("Analytics uses local dates for due work, submitted marks and the same activities as planner", () => {
  const state = fixture();
  const report = reportFor(state,"2027-01-01","2027-01-01");
  assert.equal(report.stats.total,3);
  assert.equal(report.stats.seconds,3600);
  assert.equal(report.due,2);
  assert.equal(report.done,1);
  assert.equal(report.average,80);
  assert.equal(report.performance[0].grade,80);
  assert.equal(report.distribution[0].seconds,3600);
  assert.equal(report.series[0].hours,1);
  state.profile.timezone = "America/Toronto";
  const shifted = reportFor(state,"2027-01-01","2027-01-01");
  assert.equal(shifted.stats.total,0);
  assert.equal(shifted.due,0);
  assert.equal(shifted.average,null);
  const previous = reportFor(state,"2026-12-31","2026-12-31");
  assert.equal(previous.stats.total,3);
  assert.equal(previous.average, (80*25 + 90*50)/75);
});

test("Planner week starts Monday and includes Sunday across year boundaries", () => {
  const state = fixture();
  const week = weekSummary(state,"2027-01-03");
  assert.equal(week.days[0],"2026-12-28");
  assert.equal(week.days[6],"2027-01-03");
  assert.equal(week.total,3600);
  assert.equal(week.byDay.get("2027-01-01"),3600);
  assert.equal(week.byCourse.get(state.courses[0].id),3600);
  assert.equal(week.completed,1);
  assert.equal(weekSummary(state,"2027-01-04").total,0);
});

test("Partial end weeks remain visible and invalid sessions never add time", () => {
  const state = fixture();
  state.sessions.push({...state.sessions[0],...stamps(),durationSeconds:3601});
  const report = reportFor(state,"2026-12-25","2027-01-01");
  assert.equal(report.series.length,2);
  assert.deepEqual(report.series[1], { date:"2027-01-01", until:"2027-01-01", hours:1 });
  assert.equal(weekSummary(state,"2027-01-01").total,3600);
});

test("Graduation allocations stay within the selected rule and track course changes without double counting", () => {
  const data = fixture();
  const rule = rules[0];
  const course = data.courses[0];
  for (const requirementKey of [rule.groups[0].name, "Electives"]) {
    data.graduation.push({...stamps(),...schemas.graduation.parse({
      ruleId:rule.id, requirementKey, courseIds:[course.id], status:"Completed",
    })});
  }
  assert.equal(audit(data,rule).mandatory[0].status,"In Progress");
  course.status = "Completed";
  const result = audit(data,rule);
  assert.equal(result.compulsory,course.credits);
  assert.equal(result.electives.earned,0);
  assert.equal(result.remaining,rule.requiredCredits - course.credits);
  assert.equal(audit(data,rules[1]).compulsory,0);
  course.status = "Dropped";
  assert.equal(audit(data,rule).mandatory[0].status,"Not Started");
});
