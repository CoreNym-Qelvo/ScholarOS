import {studentFields} from "./student";
import { z } from "zod";
import { literacyMethods } from "./graduation-policy";
import { today } from "./dates";
import { defaultTimezone } from "./registration";

const title = z.string().trim().min(1).max(180);
const text = z.string().max(16000).default("");
const label = z.string().trim().max(160).default("");
const iso = z.iso.datetime({ offset: true });
const date = z.iso.date().or(z.literal("")).default("");
const link = z.uuid().or(z.literal("")).default("");
const tags = z.array(z.string().trim().max(60)).max(40).default([]);
const percent = z.number().min(0).max(100);
const common = { title, courseId: link };
const scores = {
  maxScore: z.number().positive().max(1e7).default(100),
  score: z.number().nonnegative().nullable().default(null),
  weight: percent.default(0),
  estimated: z.boolean().default(false),
};
const classroomSubmissionSchema = z.object({
  state: z.string().max(40).default("NEW"),
  late: z.boolean().default(false),
  assignedGrade: z.number().nonnegative().nullable().default(null),
  maxPoints: z.number().nonnegative().nullable().default(null),
  workType: z.string().max(64).optional(),
});
export const courseStatuses = ["Not Started","In Progress","Completed","Dropped"] as const;
export const courseColors = ["#c7acfc", "#8be2c2", "#ffbd91", "#a5cdf8", "#f5afca", "#eada83"] as const;
export const codeKey = (code: string) => code.replace(/\s/g, "").toUpperCase();
export const assignmentStatuses = ["Not Started","In Progress","Submitted","Graded"] as const;
export const assignmentTypes = ["Assignment","Essay","Quiz","Exam","Project","Presentation","Reading","Other"] as const;
export const eventTypes = ["Personal Event","Study Session","Exam","Quiz","Assignment Deadline","University Application Deadline"] as const;
export const studyDifficulties = ["Low","Medium","High"] as const;
export const emailReminderLeads = [15, 60, 1440] as const;
const wallTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const availabilitySchema = z.object({
  start: wallTime,
  end: wallTime,
  minutes: z.array(z.number().int().min(0).max(1440)).length(7),
  days: z.literal([7, 14, 30]),
}).refine(value => value.end > value.start, "Study hours must end after they begin.");
export const schoolTypes = ["online","physical","other"] as const;
export const gradeLevels = ["9","10","11","12"] as const;
const schoolWebsite = z.string().trim().max(2048).refine(value => {
  if (!value) return true;
  if (!/^https?:\/\/[^\s/\\]/i.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return !!url.hostname && !url.username && !url.password;
}, "Enter a school website starting with http:// or https://.").default("");
const courseFields = {
  code: title.max(24), name: title, subject: label, gradeLevel: label,
  credits: z.number().min(0).max(30).default(1), startDate: date, endDate: date,
};
const validCourseDates = (course: {startDate:string;endDate:string}) =>
  !course.startDate || !course.endDate || course.endDate >= course.startDate;
const targetCredits = z.number().min(0).max(30);
export const semesterCourse = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("existing"), courseId: z.uuid() }),
  z.object({ kind: z.literal("template"), templateId: z.uuid() }),
  z.object({
    kind: z.literal("new"), code: courseFields.code, name: courseFields.name, credits: z.number().min(0).max(30),
    subject: label.optional(), gradeLevel: label.optional(),
  }),
]);
export const semesterInputSchema = z.object({
  targetCredits, courses: z.array(semesterCourse),
}).refine(s => s.targetCredits === 0 || s.courses.length > 0,
  "Choose at least one course for each semester with a credit target.")
  .refine(s => s.targetCredits !== 0 || s.courses.every(c => c.kind !== "new" || c.credits === 0),
    "A semester with zero target credits can only include non-credit courses.");
export const semesterPlanInputSchema = z.object({ semesters: z.array(semesterInputSchema).length(4) });
export const semesterDraftSchema = z.array(z.object({
  target: z.string().max(32), courses: z.array(semesterCourse).max(200),
})).length(4);
export type SemesterInput = z.infer<typeof semesterInputSchema>;
export const profileSchema = z.object({
  ...studentFields,
  synced: z.record(z.string(), z.object({
    revision:z.int().positive(), updatedAt:z.string(), value:z.unknown()
  })).default({}),
  revisions:z.record(z.string(),z.int().nonnegative()).default({}),
  name: title.default("Student"),
  firstName: z.string().trim().max(180).default(""),
  lastName: z.string().trim().max(180).default(""),
  birthDate: date.refine(value => !value || value <= today(defaultTimezone), "Date of birth cannot be in the future."),
  avatar: z.string().max(200).regex(/^(|\/api\/uploads\/[0-9a-f-]+)$/).default(""),
  timezone: z.string().max(80).refine(value => {
    try { new Intl.DateTimeFormat("en",{ timeZone:value }); return true; } catch { return false; }
  }).default(defaultTimezone),
  locale: z.enum(["en","zh"]).default("en"),
  theme: z.enum(["light","dark"]).default("dark"),
  // Only registration opts a workspace into onboarding. Old profiles and guests go straight to the hub.
  academicSetupPending: z.boolean().default(false),
  semesterSetupStarted: z.boolean().default(false),
  // Removing a course can leave a target temporarily unfilled.
  semesterPlan: z.array(z.object({ targetCredits, courseIds: z.array(z.uuid()) })).length(4).nullable().default(null),
  semesterDraft: semesterDraftSchema.nullable().default(null),
  schoolName: label,
  schoolType: z.enum(["",...schoolTypes]).default(""),
  schoolWebsite,
  program: z.string().trim().max(160).default("OSSD"),
  currentGrade: z.enum(["",...gradeLevels]).default(""),
  enrollmentDate: date,
  expectedGraduation: date,
  schoolRequirements: text,
  semester: label,
  dailyGoal: z.number().int().min(1).max(1440).default(120),
  weeklyGoal: z.number().min(0).max(168).default(10),
  aiEnabled: z.boolean().default(false),
  aiDocuments: z.boolean().default(false),
  aiGrades: z.boolean().default(false),
  aiGraduation: z.boolean().default(false),
  aiLanguage: z.enum(["Standard English","Beginner English","Chinese Explanation"]).default("Standard English"),
  reminders: z.boolean().default(true),
  emailReminders: z.boolean().default(false),
  emailReminderMinutes: z.literal(emailReminderLeads).default(1440),
  studyAvailability: availabilitySchema.optional(),
  readNotifications: z.array(z.string().max(150)).max(2000).default([]),
  ruleId: label,
}).refine(p => !p.enrollmentDate || p.enrollmentDate >= p.birthDate, {
  path:["enrollmentDate"], message:"Enrollment cannot be before birth.",
}).refine(p => !p.enrollmentDate || !p.expectedGraduation || p.expectedGraduation >= p.enrollmentDate, {
  path:["expectedGraduation"], message:"Expected graduation cannot be before enrollment.",
});
export const schemas = {
  courseTemplates: z.object({
    ...courseFields, school: title.max(160), schoolWebsite, description: text, gradingRules: text, semesterSchedule: text,
  }).refine(validCourseDates,"Check course dates"),
  courses: z.object({
    ...courseFields, teacher: label, school: label, status:z.enum(courseStatuses).default("In Progress"),
    schoolWebsite:schoolWebsite.optional(), description:text.optional(), gradingRules:text.optional(), semesterSchedule:text.optional(),
    targetGrade:percent.nullable().default(null), color:z.string().regex(/^#[0-9a-f]{6}$/i).default("#b7a0fc"),
  }).refine(validCourseDates,"Check course dates"),
  assignments: z.object({
    ...common, courseId:z.uuid(), description:text, type:z.enum(assignmentTypes).default("Assignment"),
    dueDate:iso, priority:z.enum(["Low","Medium","High"]).default("Medium"),
    difficulty:z.enum(studyDifficulties).nullable().optional(),
    studyMinutes:z.number().int().min(15).max(1440).nullable().optional(),
    calendarHidden:z.boolean().optional(),
    status:z.enum(assignmentStatuses).default("Not Started"), ...scores,
    submittedAt:iso.nullable().default(null), feedback:text, attachmentId:link,
    classroom:classroomSubmissionSchema.optional(),
  }).refine(a=>a.score===null ? a.status!=="Graded" : a.score<=a.maxScore,"Check the score and maximum"),
  grades: z.object({
    ...common,courseId:z.uuid(), category:label, ...scores, status:z.enum(["Ungraded","Graded"]).default("Graded"),
    gradedAt:iso.nullable().default(null),
  }).refine(g=>g.score===null ? g.status!=="Graded" : g.score<=g.maxScore,"Check the score and maximum"),
  calendar:z.object({
    ...common, type:z.enum(eventTypes).default("Personal Event"), startAt:iso,endAt:iso,description:text,
    allDay:z.object({ start:z.iso.date(), end:z.iso.date() }).refine(d => d.end > d.start).nullable().optional(),
  })
    .refine(e=>Date.parse(e.endAt)>Date.parse(e.startAt),"End time must follow start time"),
  plans:z.object({ ...common, startAt:iso,endAt:iso,description:text,status:z.enum(["Not Started","Completed"]).default("Not Started"),
    type:z.enum(["Study","Review","Weekly Goal"]).default("Study"),completedAt:iso.nullable().default(null),
    sourceKey:z.string().regex(/^(assignment|calendar|concept):[0-9a-f-]{36}$/).optional() })
    .refine(e=>Date.parse(e.endAt)>Date.parse(e.startAt),"End time must follow start time"),
  sessions:z.object({ courseId:link,startedAt:iso,endedAt:iso.nullable().default(null),
    durationSeconds:z.number().int().nonnegative().default(0), status:z.enum(["Running","Paused","Completed"]),
    resumedAt:iso.nullable().default(null),manual:z.boolean().default(false),notes:text }),
  resources:z.object({ ...common,category:label,tags,mimeType:title,fileSize:z.number().int().nonnegative(),filePath:title }),
  notes:z.object({ ...common,classroomHash:z.string().length(64).optional(),chapter:label,tags,favorite:z.boolean().default(false),content:z.string().max(250000).default(""),parentId:link }),
  words:z.object({ word:title,definition:text,example:text,favorite:z.boolean().default(false),level:z.number().int().min(0).max(10).default(0),
    nextReview:iso.nullable().default(null),courseId:link }),
  reviews:z.object({ ...common,wordId:link,success:z.boolean().default(true) }),
  writing:z.object({ ...common,original:text,revision:text,mode:label }),
  conversations:z.object({ ...common }),
  messages:z.object({ conversationId:z.uuid(),materialId:link.optional(),role:z.enum(["user","assistant"]),content:z.string().max(100000),
    model:label,tokens:z.number().int().nonnegative().default(0),citations:z.array(z.object({
      resourceId:z.uuid().optional(),noteId:z.uuid().optional(),title,location:label,
    })).default([]) }),
  graduation:z.object({
    ruleId:title,requirementKey:title,status:z.enum(["Not Started","In Progress","Completed","Needs Verification"]),
    verified:z.boolean().default(false),notes:text,courseIds:z.array(z.uuid()).default([]),
    communityHours:z.number().min(0).max(10000).nullable().optional(),
    literacyMethod:z.enum(literacyMethods).nullable().optional(),
    onlineCredits:z.number().min(0).max(30).nullable().optional(),
    onlineOptOut:z.boolean().optional(),
  }),
};
export type Profile = z.infer<typeof profileSchema>;
export type Collection = keyof typeof schemas;
export type Entity<K extends Collection> = z.infer<(typeof schemas)[K]> & { id:string; createdAt:string; updatedAt:string };
export type State = { profile:Profile } & { [K in Collection]: Entity<K>[] };
export type Course = Entity<"courses">;
export type CourseTemplate = Entity<"courseTemplates">;
export type Assignment = Entity<"assignments">;
export type Grade = Entity<"grades">;
export type CalendarEvent = Entity<"calendar">;
export type Plan = Entity<"plans">;
export type Session = Entity<"sessions">;
export type Resource = Entity<"resources">;
export type Note = Entity<"notes">;
export type Word = Entity<"words">;
export type Review = Entity<"reviews">;
export type Writing = Entity<"writing">;
export type Conversation = Entity<"conversations">;
export type Message = Entity<"messages">;
export type GraduationRecord = Entity<"graduation">;
export function emptyState(name = "Student"):State {
  return Object.assign(Object.fromEntries(Object.keys(schemas).map(k=>[k,[]])),{profile:profileSchema.parse({name})}) as unknown as State;
}
