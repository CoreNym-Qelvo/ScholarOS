import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { enterAsGuest } from "./guest";
import { registration } from "../registration-fixture";
import { createServer } from "node:http";
import type { State } from "../../src/lib/model";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function semester(page: Page, number: number) {
  return page.locator(".semester-item").nth(number - 1);
}

async function selectCourses(page: Page, number: number, ...codes: string[]) {
  await semester(page, number).getByRole("button", {name:/Choose courses|选择课程/}).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", {name:/^Search$|逐个搜索/}).click();
  for (const code of codes) {
    await dialog.getByRole("searchbox").fill(code);
    await dialog.getByRole("checkbox", {name: new RegExp(code)}).first().check();
  }
  await dialog.getByRole("button", {name:/^Done$|确定/}).click();
  await expect(dialog).toBeHidden();
}

async function workspace(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator(".frame[aria-busy=false]")).toBeVisible();
  await expect(page.locator("main h1")).toBeVisible();
}

async function state(page: Page): Promise<State> {
  const response = await page.request.get("/api/state");
  expect(response.ok()).toBe(true);
  return response.json();
}

test.beforeEach(async ({ page }) => {
  page.on("pageerror", error => expect.soft(error.message).toBe(""));
});
test.afterEach(async ({ page }) => {
  await page.request.post("/api/auth/delete");
});

test("home offers sign-in and registration before starting or resuming a guest workspace", async ({ page }) => {
  await page.goto("/?lang=en");
  await expect(page.getByRole("heading", { name: "ScholarOS", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy?lang=en");
  await expect(page.getByText("Google Classroom", { exact: true })).toBeVisible();
  for (const path of ["/login", "/api/auth/guest"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
    await expect(button(page, "Sign in")).toBeVisible();
    await expect(page.getByRole("link", { name: "Create account" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Privacy Policy" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Terms of Use" })).toBeVisible();
    expect((await page.request.get("/api/state")).status()).toBe(401);
  }
  await page.getByRole("link", { name: "Privacy Policy" }).click();
  await expect(page).toHaveURL(/\/privacy/);
  await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
  await page.getByRole("link", { name: "Terms of Use" }).first().click();
  await expect(page).toHaveURL(/\/terms/);
  await expect(page.getByRole("heading", { name: "Terms of Use" })).toBeVisible();
  await page.getByRole("button", { name: "简体中文" }).click();
  await expect(page.getByRole("heading", { name: "用户协议" })).toBeVisible();
  await page.goto("/privacy?lang=zh");
  await expect(page.getByRole("heading", { name: "隐私协议" })).toBeVisible();
  await page.goto("/login?lang=en");
  await enterAsGuest(page);
  expect((await page.request.post("/api/notes", { data: { title: "My draft", content: "Saved" } })).ok()).toBe(true);
  await enterAsGuest(page);
  expect((await state(page)).notes[0].title).toBe("My draft");
});

test("a new student can save an incomplete semester draft and continue after signing in again", async ({ page }) => {
  const credentials = { email: `${randomUUID()}@example.test`, password: randomUUID(), locale: "en" };
  const response = await page.request.post("/api/auth/register", {
    data: { ...credentials, ...registration("Draft", "Student") },
  });
  expect(response.ok()).toBe(true);
  await page.goto("/academic-setup");
  await button(page, "Skip for now").click();
  await semester(page, 1).getByRole("spinbutton").fill("1");
  await selectCourses(page, 1, "ENG4U");
  await button(page, "Save draft and continue").click();
  await expect(page).toHaveURL(/\/dashboard$/);
  const saved = await state(page);
  expect(saved.courses).toHaveLength(0);
  expect(saved.profile).toMatchObject({ academicSetupPending: false, semesterPlan: null });
  expect(saved.profile.semesterDraft?.map(term => term.target)).toEqual(["1", "", "", ""]);
  expect(saved.profile.semesterDraft?.[0].courses[0]).toMatchObject({ code: "ENG4U" });
  await page.request.post("/api/auth/logout");
  await page.evaluate(() => sessionStorage.clear());
  const login = await page.request.post("/api/auth/login", { data: credentials });
  expect(await login.json()).toEqual({ redirect: "/dashboard" });
  await workspace(page, "/dashboard");
  await page.getByRole("link", { name: "Continue semester draft" }).click();
  await expect(semester(page, 1)).toContainText("ENG4U");
  await expect(semester(page, 2).getByRole("spinbutton")).toHaveValue("");
  await semester(page, 2).getByRole("spinbutton").fill("1");
  await button(page, "Save draft").click();
  await expect(page.getByText("Draft saved.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(semester(page, 2).getByRole("spinbutton")).toHaveValue("1");
  for (const i of [2, 3, 4]) await semester(page, i).getByRole("spinbutton").fill("0");
  await button(page, "Save plan").click();
  await expect(page.getByText("Semester plan saved.", { exact: true })).toBeVisible();
  expect((await state(page)).profile.semesterDraft).toBeNull();
  expect((await state(page)).courses[0]).toMatchObject({ code: "ENG4U", status: "Not Started" });
});

test("completed course imports preview grades and credits and skip existing records on retry", async ({ page }) => {
  await enterAsGuest(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await workspace(page, "/courses");
  await button(page, "Import completed courses").click();
  const dialog = page.getByRole("dialog");
  const paste = dialog.getByLabel("Paste completed courses");
  const text = 'Course code\tGrade\tCredits\nENG4U1\t88.5%\t1\nCHV2O\t0\t0.5\nLOCAL1,,,';
  await paste.fill(text);
  await expect(dialog.getByText("Enter credits from 0 to 30.")).toBeVisible();
  await expect(button(page, "Import 2 course(s)")).toBeDisabled();
  const rejected = await page.request.post("/api/courses/import", { data: { text } });
  expect(rejected.status()).toBe(422);
  expect((await state(page)).courses).toHaveLength(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await paste.fill(text.replace("LOCAL1,,,", 'LOCAL1,,1,"School course, part A"'));
  await expect(dialog).toContainText("School course, part A");
  await button(page, "Import 3 course(s)").click();
  await expect(dialog).toBeHidden();
  const imported = await state(page);
  const english = imported.courses.find(course => course.code === "ENG4U1")!;
  const civics = imported.courses.find(course => course.code === "CHV2O")!;
  expect(english).toMatchObject({ status: "Completed", credits: 1 });
  expect(civics).toMatchObject({ status: "Completed", credits: 0.5 });
  expect(imported.grades.find(grade => grade.courseId === english.id)?.score).toBe(88.5);
  expect(imported.grades.find(grade => grade.courseId === civics.id)?.score).toBe(0);
  await button(page, "Import completed courses").click();
  await paste.fill("ENG4U1,95,2");
  await expect(dialog.getByText(/Already in My Courses/)).toBeVisible();
  await expect(button(page, "Import 0 course(s)")).toBeDisabled();
  const retry = await page.request.post("/api/courses/import", { data: { text: "ENG4U1,95,2" } });
  expect(await retry.json()).toEqual({ imported: 0, skipped: 1 });
  expect((await state(page)).grades).toEqual(imported.grades);
});

test("the calendar downloads due dates and timed exams as a filtered iCalendar file", async ({ page }) => {
  await enterAsGuest(page);
  const course = async (code: string) => (await page.request.post("/api/courses", {
    data: { code, name: code },
  })).json();
  const english = await course("ENG4U"), math = await course("MHF4U");
  for (const [id, title] of [[english.id, "作文, 草稿; revision"], [math.id, "Math assignment"]]) {
    expect((await page.request.post("/api/assignments", {
      data: { courseId: id, title, dueDate: "2026-12-22T14:30:00-05:00" },
    })).ok()).toBe(true);
  }
  for (const type of ["Exam", "Personal Event"]) {
    expect((await page.request.post("/api/calendar", {
      data: { courseId: english.id, title: type, type, startAt: "2026-12-23T10:00:00-05:00", endAt: "2026-12-23T11:30:00-05:00" },
    })).ok()).toBe(true);
  }
  await workspace(page, "/calendar");
  await page.getByLabel("Course", { exact: true }).selectOption(english.id);
  const exportButton = button(page, "Export deadlines (.ics)");
  const [download] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
  expect(download.suggestedFilename()).toBe("ScholarOS-deadlines.ics");
  const ics = await readFile(await download.path(), "utf8");
  expect(ics).toContain("BEGIN:VCALENDAR\r\n");
  expect(ics).toContain("SUMMARY:ENG4U · 作文\\, 草稿\\; revision");
  expect(ics).toContain("DTSTART:20261222T193000Z");
  expect(ics).toContain("DTSTART:20261223T150000Z\r\nDTEND:20261223T163000Z\r\nSUMMARY:ENG4U · Exam");
  expect(ics).not.toMatch(/Math assignment|Personal Event/);
  await page.getByLabel("Event type").selectOption("Personal Event");
  await expect(exportButton).toBeDisabled();
});

test("the smart calendar previews a study plan and saves it from the mobile calendar", async ({ page }) => {
  await enterAsGuest(page);
  await page.setViewportSize({ width: 360, height: 800 });
  const course = await (await page.request.post("/api/courses", {
    data: { code: "MHF4U", name: "Advanced Functions" },
  })).json();
  const dueDate = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const task = await page.request.post("/api/assignments", {
    data: { courseId: course.id, title: "Functions practice", difficulty: "High", studyMinutes: 90, dueDate },
  });
  expect(task.ok()).toBe(true);
  await workspace(page, "/calendar");
  await button(page, "Calendar settings").click();
  await page.getByLabel("Calendar time zone").selectOption("Asia/Shanghai");
  await expect(page.locator("main")).toContainText("Asia/Shanghai");
  await button(page, "Close").click();
  await button(page, "Generate study plan").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Preview plan" }).click();
  await expect(dialog.getByText("Functions practice").first()).toBeVisible();
  expect((await state(page)).plans).toHaveLength(0);
  await dialog.getByRole("button", { name: /Add \d+ blocks/ }).click();
  await expect(dialog).toBeHidden();
  const saved = await state(page);
  expect(saved.plans.length).toBeGreaterThan(0);
  expect(saved.plans.every(plan => plan.title === "Functions practice" && Date.parse(plan.endAt) <= Date.parse(dueDate))).toBe(true);
  expect(saved.plans.reduce((sum, plan) => sum + (Date.parse(plan.endAt) - Date.parse(plan.startAt)) / 60_000, 0)).toBe(90);
});

test("all-day calendar events use date-only fields and retain an exclusive end date", async ({ page }) => {
  await enterAsGuest(page);
  await workspace(page,"/calendar");
  await button(page,"Add event").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Title", { exact:true }).fill("Conference");
  await dialog.getByRole("checkbox",{ name:"All day" }).check();
  await expect(dialog.getByLabel("Starts",{exact:true})).toHaveAttribute("type","date");
  await dialog.getByLabel("Starts",{exact:true}).fill("2027-02-10");
  await dialog.getByLabel("End date (exclusive)",{exact:true}).fill("2027-02-12");
  await dialog.getByRole("button",{name:"Add event",exact:true}).click();
  await expect(dialog).toBeHidden();
  const event = (await state(page)).calendar.find(event => event.title === "Conference");
  expect(event?.allDay).toEqual({start:"2027-02-10",end:"2027-02-12"});
});

test("semester planning previews earned credits, coverage and gaps before saving", async ({ page }, info) => {
  await enterAsGuest(page);
  const imported = await page.request.post("/api/courses/import", {
    data: { text: "ENG4U,90,1\nCHV2O,,0.5" },
  });
  expect(imported.ok()).toBe(true);
  await page.setViewportSize({ width: 360, height: 800 });
  await workspace(page, "/settings?tab=semesters");
  const preview = page.getByRole("region", { name: "Graduation requirements preview" });
  await expect(preview).toContainText("1.5 / 30");
  await selectCourses(page, 1, "ICS4U", "GLC2O", "MHF4U");
  await expect(preview).toContainText("2.5 credits");
  await expect(preview).toContainText("26 credits");
  await expect(preview.locator(".semester-graduation-covered-by-plan")).toContainText("STEM-related course group");
  await preview.getByText("See course coverage and remaining requirements").click();
  await expect(preview.getByRole("listitem").filter({ hasText: "ICS4U" })).toContainText("Covered by plan");
  await expect(preview.getByRole("listitem").filter({ hasText: "MHF4U" })).toContainText("2 credits still needed");
  await expect(preview).toContainText("40 hours of community involvement");
  await button(page, "简体中文").click();
  const chinese = page.getByRole("region", { name: "毕业要求预览" });
  await expect(chinese).toContainText("STEM 课程组");
  await page.screenshot({ path: info.outputPath("graduation-preview-mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await button(page, "从规划移除 ICS4U").click();
  await expect(chinese).toContainText("27 学分");
  expect((await state(page)).profile.semesterPlan).toBeNull();
  expect((await state(page)).courses).toHaveLength(2);
});

test("guest registration preserves records and requires four explicit targets after skipping school", async ({ page }, info) => {
  await page.goto("/courses");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("link", { name: "ScholarOS", exact: true })).toHaveText("ScholarOS");
  await expect(page).toHaveTitle("Welcome back | ScholarOS");
  expect((await page.request.get("/api/state")).status()).toBe(401);
  await page.goto("/api/auth/callback?reset=1&token=expired");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("expired");
  await enterAsGuest(page);
  expect((await page.request.post("/api/notes", { data: { title: "Preserved", content: "First draft" } })).ok()).toBe(true);
  const email = `${randomUUID()}@example.test`;
  const password = randomUUID();
  await page.goto("/register");
  const details = registration("Test", "student");
  await page.getByLabel("First name").fill(details.firstName);
  await page.getByLabel("Last name").fill(details.lastName);
  await page.getByLabel("Date of birth").fill(details.birthDate);
  await expect(page.getByLabel("Age", {exact:true})).toHaveValue(String(details.age));
  await page.getByLabel("Enrollment date").fill(details.enrollmentDate);
  await page.screenshot({path:info.outputPath("register-en.png"),fullPage:true});
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await expect(button(page, "Create account")).toBeDisabled();
  await page.getByRole("checkbox", { name: /Terms of Use/ }).check();
  await button(page, "Create account").click();
  await expect(page).toHaveURL(/\/academic-setup$/);
  await expect(page.getByRole("heading", {name:"Academic Setup"})).toBeVisible();
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/academic-setup$/);
  await page.getByLabel("School Name").fill("Unsaved");
  await button(page, "Skip for now").click();
  await expect(page.locator("h1")).toHaveText("Four-semester plan");
  await expect(page.getByRole("region", { name: "Graduation requirements preview" })).toContainText("0 / 30");
  await expect(page.getByRole("spinbutton")).toHaveCount(4);
  await page.screenshot({path:info.outputPath("semester-setup.png"),fullPage:true});
  await button(page,"Finish setup").click();
  await expect(page.locator(".semester-grid").getByRole("alert")).toHaveCount(4);
  expect((await state(page)).profile).toMatchObject({ schoolName:"", academicSetupPending:true, semesterSetupStarted:true });
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/academic-setup$/);
  await expect(page.locator("h1")).toHaveText("Four-semester plan");
  const first = semester(page,1);
  await first.getByRole("button",{name:"Increase target"}).click();
  await expect(first.getByRole("spinbutton")).toHaveValue("1");
  await button(page,"Finish setup").click();
  await expect(first.getByRole("alert")).toHaveText("Choose at least one course.");
  await first.getByRole("button", { name: "Choose courses" }).click();
  const codes = page.getByRole("textbox", { name: "Course codes" });
  await codes.fill("eng4u\n\nEng4U\nUNKNOWN");
  await expect(button(page, "Done")).toBeDisabled();
  await expect(page.getByText("Line 3")).toBeVisible();
  await expect(page.getByText("Line 4")).toBeVisible();
  await codes.fill("eng4u");
  await page.screenshot({path:info.outputPath("semester-codes.png")});
  await button(page,"Done").click();
  await first.getByRole("spinbutton").fill("0");
  await expect(first.getByRole("alert")).toContainText("Remove these courses");
  await first.getByRole("spinbutton").fill("1");
  await button(page,"Back").click();
  await expect(page.getByLabel("School Name")).toHaveValue("");
  await button(page, "Skip for now").click();
  await expect(first).toContainText("ENG4U");
  await page.reload();
  await expect(first.getByRole("spinbutton")).toHaveValue("1");
  await expect(first).toContainText("ENG4U");
  await button(page,"简体中文").click();
  await expect(first).toContainText("已选 1 学分");
  await button(page,"English").click();
  await expect(first).toContainText("1 credit selected");
  for (const n of [2,3,4]) await semester(page,n).getByRole("spinbutton").fill("0");
  await button(page,"Finish setup").click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator(".sidebar .wordmark").getByText("ScholarOS", { exact: true })).toBeVisible();
  await expect(page).toHaveTitle("Dashboard | ScholarOS");
  expect((await state(page)).profile).toMatchObject({ schoolName: "", academicSetupPending: false });
  expect((await state(page)).profile.semesterPlan?.map(s=>s.targetCredits)).toEqual([1,0,0,0]);
  expect((await state(page)).notes[0].title).toBe("Preserved");
  const otherTab = await page.context().newPage();
  await workspace(otherTab, "/notes");
  await expect(button(otherTab, "Preserved")).toBeVisible();
  await button(page, "Account").click();
  await button(page, "Sign out").click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(otherTab).toHaveURL(/\/login$/);
  await otherTab.close();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await button(page, "Sign in").click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "ScholarOS", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Open workspace" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator("main h1")).toContainText("Test student");
  const stale = { "X-OSSD-Workspace": randomUUID() };
  const write = await page.request.post("/api/notes", { headers: stale, data: { title: "Unrelated draft" } });
  expect(write.status()).toBe(401);
  expect((await state(page)).notes).toHaveLength(1);
});

test("Chinese setup saves all four semesters, fractional and custom courses, then preserves the plan in Settings", async ({ page }, info) => {
  const email = `${randomUUID()}@example.test`, password = randomUUID();
  await page.goto("/academic-setup");
  await expect(page).toHaveURL(/\/login$/);
  await button(page, "简体中文").click();
  await page.getByRole("link", {name:"创建账户"}).click();
  await page.setViewportSize({width:360,height:800});
  const details = registration("明", "林");
  await page.getByLabel("姓", {exact:true}).fill(details.lastName);
  await page.getByLabel("名", {exact:true}).fill(details.firstName);
  await page.getByLabel("出生日期").fill(details.birthDate);
  await page.getByLabel("入学日期").fill(details.enrollmentDate);
  await expect(page.getByLabel("年龄")).toHaveValue(String(details.age));
  await page.screenshot({path:info.outputPath("register-zh-mobile.png"),fullPage:true});
  await button(page,"English").click();
  await expect(page.getByLabel("First name")).toHaveValue(details.firstName);
  await expect(page.getByLabel("Last name")).toHaveValue(details.lastName);
  await button(page,"简体中文").click();
  await page.getByLabel("年龄").fill(String(details.age + 1));
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码", {exact:true}).fill(password);
  await expect(button(page,"创建账户")).toBeDisabled();
  await page.getByRole("checkbox", { name: /用户协议/ }).check();
  await button(page,"创建账户").click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("年龄与出生日期不符");
  await page.getByLabel("年龄").fill(String(details.age));
  await page.getByLabel("入学日期").fill("2007-09-01");
  await button(page,"创建账户").click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("入学日期不能早于出生日期");
  await page.getByLabel("入学日期").fill(details.enrollmentDate);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
  await button(page,"创建账户").click();
  await expect(page).toHaveURL(/\/academic-setup$/);
  await page.setViewportSize({width:1280,height:900});
  await expect(page.locator("h1")).toHaveText("学业设置");
  await expect(page).toHaveTitle("学业设置 | ScholarOS");
  await expect(page.locator("form [required]")).toHaveCount(0);
  await expect(page.getByLabel("学习项目")).toHaveValue("OSSD");
  await page.screenshot({path:info.outputPath("academic-setup.png"),fullPage:true});
  await page.getByLabel("学校名称").fill("North School");
  await page.getByLabel("学校类型").selectOption("online");
  await page.getByLabel("当前年级").selectOption("11");
  await page.getByLabel("预计毕业日期").fill("2029-06-30");
  await button(page, "English").click();
  await expect(page.getByLabel("School Name")).toHaveValue("North School");
  await expect(page.getByLabel("School Type")).toHaveValue("online");
  await expect(page.getByLabel("Current Grade")).toHaveValue("11");
  await page.setViewportSize({width:360,height:800});
  await button(page,"简体中文").click();
  await expect(page.getByLabel("预计毕业日期")).toHaveValue("2029-06-30");
  await page.screenshot({path:info.outputPath("academic-setup-mobile.png"),fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
  await button(page,"保存并继续").click();
  await expect(page.locator("h1")).toHaveText("四学期规划");
  await expect(page).toHaveTitle("四学期规划 | ScholarOS");
  for (const [i,target] of ["2","1","0.5","1"].entries()) {
    await semester(page,i+1).getByRole("spinbutton").fill(target);
  }
  await semester(page,1).getByRole("button",{name:"选择课程"}).click();
  const picker = page.getByRole("dialog");
  const codes = picker.getByRole("textbox",{name:"课程代码"});
  await codes.fill("ENG4U");
  await codes.press("Enter");
  await codes.pressSequentially("mhf4u");
  await expect(codes).toHaveValue("ENG4U\nmhf4u");
  await expect(picker).toContainText("已选 2 / 2 学分");
  await expect.poll(()=>picker.evaluate(el=>el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({path:info.outputPath("semester-codes-mobile.png")});
  await button(page,"逐个搜索").click();
  await picker.getByRole("searchbox").fill("MHF4U");
  const functions = picker.getByRole("checkbox",{name:/MHF4U/});
  await expect(functions).toBeChecked();
  await functions.uncheck();
  await button(page,"批量输入").click();
  await expect(codes).toHaveValue("ENG4U");
  await button(page,"逐个搜索").click();
  await functions.check();
  await button(page,"批量输入").click();
  await expect(codes).toHaveValue("ENG4U\nMHF4U");
  await button(page,"确定").click();
  await expect(semester(page,1)).toContainText("符合目标");
  await semester(page,2).getByRole("button",{name:"选择课程"}).click();
  await codes.fill("ENG4U");
  await expect(picker).toContainText("已在第 1 学期");
  await expect(button(page,"确定")).toBeDisabled();
  await codes.clear();
  await button(page,"逐个搜索").click();
  await picker.getByRole("searchbox").fill("英语");
  await expect(picker.getByRole("checkbox",{name:/ENG4U/})).toBeDisabled();
  await picker.getByRole("searchbox").fill("计算机");
  await picker.getByLabel("按年级筛选").selectOption("12");
  await picker.getByRole("checkbox",{name:/ICS4U/}).check();
  await page.screenshot({path:info.outputPath("semester-picker-mobile.png"),fullPage:false});
  await button(page,"确定").click();
  await selectCourses(page,3,"CHV2O");
  await semester(page,4).getByRole("button",{name:"选择课程"}).click();
  await button(page,"批量输入").click();
  await codes.fill("local");
  await button(page,"自定义课程").click();
  await expect(picker.getByLabel("课程代码")).toHaveValue("LOCAL");
  await picker.getByLabel("课程代码").fill("Eng4u");
  await picker.getByLabel("课程名称").fill("Local elective");
  await button(page,"加入本学期").click();
  await expect(picker.getByRole("alert")).toContainText("已加入规划");
  await picker.getByLabel("课程代码").fill("LOCAL");
  await button(page,"加入本学期").click();
  await expect(picker).toContainText("Local elective");
  await button(page,"确定").click();
  await expect(page.locator(".semester-totals")).toContainText("4.5 学分");
  expect((await state(page)).courses).toHaveLength(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
  await page.screenshot({path:info.outputPath("semester-plan-mobile.png"),fullPage:true});
  await page.setViewportSize({width:1280,height:900});
  await page.screenshot({path:info.outputPath("semester-plan-zh.png"),fullPage:true});
  await button(page,"完成设置").click();
  await expect(page).toHaveURL(/\/dashboard$/);
  const initialPlan = await state(page);
  expect(initialPlan.courses).toHaveLength(5);
  expect(initialPlan.courses.every(c=>c.status==="Not Started" && c.school==="North School")).toBe(true);
  expect(initialPlan.profile.semesterPlan?.map(s=>s.targetCredits)).toEqual([2,1,0.5,1]);
  expect(initialPlan.profile.semesterPlan?.map(s=>s.courseIds.map(id=>initialPlan.courses.find(c=>c.id===id)?.code)))
    .toEqual([["ENG4U","MHF4U"],["ICS4U"],["CHV2O"],["LOCAL"]]);
  await expect(page.locator(".metric-tile").nth(2).locator("strong")).toHaveText("0");
  await page.setViewportSize({width:360,height:800});
  await workspace(page,"/academic-setup");
  await expect(page).toHaveURL(/\/dashboard$/);
  expect((await state(page)).profile).toMatchObject({
    schoolName:"North School",schoolType:"online",currentGrade:"11",expectedGraduation:"2029-06-30",
    program:"OSSD",locale:"zh",academicSetupPending:false, name:"林明", firstName:"明", lastName:"林",
    birthDate:details.birthDate, enrollmentDate:details.enrollmentDate,
  });
  await workspace(page,"/courses");
  await expect(page.locator(".acad-profile")).toContainText("North School");
  await page.getByRole("link",{name:"我的学业资料"}).click();
  await page.getByLabel("学校官网").fill("ftp://school.example");
  await page.getByLabel("入学日期").fill("2030-09-01");
  await button(page,"保存更改").click();
  await expect(page.getByText(/学校官网请输入/)).toBeVisible();
  await expect(page.getByText("预计毕业日期不能早于入学日期。")).toBeVisible();
  expect((await state(page)).profile.enrollmentDate).toBe(details.enrollmentDate);
  await page.getByLabel("学校官网",{exact:true}).fill("https://north.example");
  await page.getByLabel("入学日期").fill("2026-09-01");
  await page.getByLabel("学校课程要求").fill("完成毕业项目");
  await button(page,"保存更改").click();
  await expect(page.getByRole("status")).toHaveText("设置已保存。");
  expect((await state(page)).profile.semesterPlan).toEqual(initialPlan.profile.semesterPlan);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
  await page.screenshot({path:info.outputPath("settings-mobile.png"),fullPage:true});
  await page.getByRole("link",{name:"毕业要求",exact:true}).click();
  await expect(page.locator(".acad-profile")).toContainText("完成毕业项目");
  await expect(page.locator(".acad-profile")).toContainText("2029年6月30日");
  await button(page,"账户").click();
  await button(page,"退出登录").click();
  await expect(page.getByRole("heading",{name:"欢迎回来"})).toBeVisible();
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码",{exact:true}).fill(password);
  await button(page,"登录").click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator("html")).toHaveAttribute("lang","zh-CN");
  await button(page,"English").click();
  await expect(page.locator("html")).toHaveAttribute("lang","en");
  await workspace(page,"/settings");
  await expect(page.getByLabel("First name")).toHaveValue("明");
  await expect(page.getByLabel("Last name")).toHaveValue("林");
  await expect(page.getByLabel("Date of birth")).toHaveValue(details.birthDate);
  await expect(page.getByLabel("Age", {exact:true})).toHaveValue(String(details.age));
  await page.getByLabel("Date of birth").fill("2008-01-01");
  await expect(page.getByLabel("Age", {exact:true})).toHaveValue(String(details.age + 1));
  await button(page,"Save changes").click();
  await expect(page.getByRole("status")).toHaveText("Settings saved.");
  expect((await state(page)).profile.birthDate).toBe("2008-01-01");
  await workspace(page,"/settings?tab=academic");
  await expect(page.getByLabel("School Website")).toHaveValue("https://north.example");
  await page.getByLabel("School Website").fill("");
  await page.getByLabel("Current Grade").selectOption("");
  await button(page,"Save changes").click();
  await expect(page.getByRole("status")).toHaveText("Settings saved.");
  expect((await state(page)).profile).toMatchObject({locale:"en",schoolWebsite:"",currentGrade:"",schoolRequirements:"完成毕业项目"});
});

test("signup saves specialist courses, school suffixes and a non-credit semester", async ({page}, info) => {
  const signup = await page.request.post("/api/auth/register", {data:{
    email:`${randomUUID()}@example.test`, password:randomUUID(), ...registration("Catalog", "student"), locale:"en",
  }});
  expect(signup.ok()).toBe(true);
  await page.goto("/academic-setup");
  await button(page, "Skip for now").click();
  for (const [i, target] of ["5.5","0","0","0"].entries()) {
    await semester(page,i+1).getByRole("spinbutton").fill(target);
  }
  const dialog = page.getByRole("dialog");
  await semester(page,1).getByRole("button",{name:"Choose courses"}).click();
  await dialog.getByLabel("Course codes").fill("IBU4T\nTNA4Y\nLKBBH");
  await expect(dialog).toContainText("Introduction to Game Program/Design");
  await button(page,"Search").click();
  const search = dialog.getByRole("searchbox");
  await search.fill("游戏开发");
  await expect(dialog.getByRole("checkbox",{name:/IBU4T/})).toBeChecked();
  await dialog.getByLabel("Filter by subject").selectOption("Dual Credits");
  await search.fill("ENG4U1");
  await button(page,"Clear filters").click();
  await dialog.getByRole("checkbox",{name:/ENG4U1/}).check();
  await button(page,"Enter codes").click();
  await expect(dialog.getByLabel("Course codes")).toHaveValue("IBU4T\nTNA4Y\nLKBBH\nENG4U1");
  await expect(dialog).toContainText("Apprenticeship dual credit");
  await page.screenshot({path:info.outputPath("special-courses.png"), animations:"disabled"});
  await button(page,"Done").click();
  await page.setViewportSize({width:360,height:800});
  await page.getByLabel("Credits for TNA4Y").selectOption("3");
  await expect(semester(page,1)).toContainText("Matches target");
  await semester(page,2).getByRole("button",{name:"Choose courses"}).click();
  await dialog.getByLabel("Course codes").fill("KTTAN");
  await expect(dialog).toContainText("0 credits");
  await button(page,"Done").click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
  await page.screenshot({path:info.outputPath("special-plan-mobile.png"),fullPage:true});
  await button(page,"Finish setup").click();
  await expect(page).toHaveURL(/\/dashboard$/);
  const saved = await state(page);
  expect(Object.fromEntries(saved.courses.map(c=>[c.code,c.credits]))).toEqual({
    IBU4T:1, TNA4Y:3, LKBBH:0.5, ENG4U1:1, KTTAN:0,
  });
  await workspace(page, "/settings?tab=semesters");
  await expect(semester(page,2)).toContainText("KTTAN");
  await button(page,"Save plan").click();
  await expect(page.getByRole("status")).toHaveText("Semester plan saved.");
});

test("the expanded catalog filters levels and subjects, preserves selections and fills new courses", async ({page}, info) => {
  await enterAsGuest(page);
  await workspace(page, "/settings?tab=semesters");
  await page.setViewportSize({width:360,height:800});
  for (const [i, target] of ["2", "0", "0", "0"].entries()) {
    await semester(page,i+1).getByRole("spinbutton").fill(target);
  }
  await semester(page,1).getByRole("button",{name:"Choose courses"}).click();
  const dialog = page.getByRole("dialog");
  const grade = dialog.getByLabel("Filter by grade");
  const subject = dialog.getByLabel("Filter by subject");
  const search = dialog.getByRole("searchbox");
  const rows = dialog.getByRole("checkbox");
  const initial = await rows.count();
  await button(page,"Show more courses").click();
  await expect.poll(()=>rows.count()).toBeGreaterThan(initial);
  await grade.selectOption("By level");
  await subject.selectOption("ESL / ELD");
  await expect(rows).toHaveCount(10);
  await dialog.getByRole("checkbox",{name:/ESLDO/}).check();
  await grade.selectOption("12");
  await subject.selectOption("Technology");
  await search.fill("机器人");
  await expect(dialog.getByRole("checkbox",{name:/TER3M/})).toHaveCount(0);
  await dialog.getByRole("checkbox",{name:/TER4M/}).check();
  expect(await dialog.evaluate(el=>el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({path:info.outputPath("catalog-mobile.png")});
  await button(page,"Done").click();
  await button(page,"Save plan").click();
  await expect(page.getByRole("status")).toHaveText("Semester plan saved.");
  const saved = await state(page);
  expect(saved.courses.find(c=>c.code==="ESLDO")).toMatchObject({gradeLevel:"By level",subject:"ESL / ELD",credits:1});
  expect(saved.courses.find(c=>c.code==="TER4M")).toMatchObject({gradeLevel:"12",subject:"Technology",credits:1});

  await page.setViewportSize({width:1280, height:900});
  await workspace(page,"/courses");
  await page.getByLabel("Search courses").fill("机器人");
  await expect(page.locator(".acad-course")).toHaveCount(1);
  await button(page,"Add course").click();
  const field = (name: string) => dialog.locator(`[name="${name}"]`);
  await field("code").fill("TIC4T1");
  await expect(field("name")).toHaveValue("Introduction to Robotics");
  await expect(field("subject")).toHaveValue("Dual Credits");
  await field("code").fill("KTTAN");
  await expect(field("credits")).toHaveValue("0");
  await field("code").fill("CHV2O");
  await expect(field("name")).toHaveValue("Civics and Citizenship");
  await expect(field("credits")).toHaveValue("0.5");
  await field("name").fill("School accounting");
  await field("code").fill("BAT4M");
  await expect(field("name")).toHaveValue("School accounting");
  await expect(field("credits")).toHaveValue("1");
  await expect(field("subject")).toHaveValue("Business");
  await expect(field("gradeLevel")).toHaveValue("12");
  await dialog.locator("button[type=submit]").click();
  await expect(dialog).toBeHidden();
  expect((await state(page)).courses.find(c=>c.code==="BAT4M")).toMatchObject({name:"School accounting",credits:1});
});

test("a returning student plans around completed courses and school templates without duplicating history", async ({page}, info) => {
  await enterAsGuest(page);
  const course = await page.request.post("/api/courses",{data:{
    code:"ENG4U",name:"English",status:"Completed",school:"First School",
  }}).then(res=>res.json());
  await page.request.post("/api/grades",{data:{title:"Essay",courseId:course.id,score:92,weight:100}});
  await page.request.post("/api/courseTemplates",{data:{
    school:"Next School",code:"MCV4U",name:"School calculus",gradingRules:"Final 30%",gradeLevel:"12",
  }});
  await workspace(page,"/dashboard");
  await page.getByRole("link",{name:"Plan four semesters"}).click();
  await expect(page).toHaveURL(/settings\?tab=semesters/);
  for (const [index,target] of ["1","1.5","0","0"].entries()) {
    await semester(page,index+1).getByRole("spinbutton").fill(target);
  }
  await selectCourses(page,1,"ENG4U");
  await semester(page,2).getByRole("button",{name:"Choose courses"}).click();
  const picker = page.getByRole("dialog");
  await picker.getByRole("checkbox",{name:/School calculus/}).check();
  await page.screenshot({path:info.outputPath("semester-picker.png")});
  await button(page,"Done").click();
  await expect(semester(page,2)).toContainText("0.5 credits short");
  await button(page,"Save plan").click();
  await expect(page.getByRole("status")).toHaveText("Semester plan saved.");
  const saved = await state(page);
  expect(saved.courses).toHaveLength(2);
  expect(saved.courses.find(c=>c.id!==course.id)).toMatchObject({school:"Next School",gradingRules:"Final 30%",status:"Not Started"});
  expect(saved.courses.find(c=>c.id===course.id)).toEqual(course);
  await page.getByRole("link",{name:"View plan"}).click();
  const summaries = page.locator(".acad-semesters section");
  await expect(summaries).toHaveCount(4);
  await expect(summaries.first().locator("dd")).toHaveText(["1","1","1"]);
  await expect(summaries.nth(1).locator("dd")).toHaveText(["1.5","1","0"]);
  await summaries.nth(1).getByRole("link",{name:/MCV4U/}).click();
  await expect(page.locator(".acad-outline")).toContainText("Final 30%");
  await page.getByRole("link",{name:"Semester plan",exact:true}).click();
  await page.getByRole("link",{name:"Edit plan"}).click();
  await semester(page,1).getByRole("button",{name:"Remove ENG4U from plan"}).click();
  await semester(page,1).getByRole("spinbutton").fill("0");
  await semester(page,3).getByRole("spinbutton").fill("1");
  await selectCourses(page,3,"ENG4U");
  await button(page,"Save plan").click();
  await expect(page.getByRole("status")).toHaveText("Semester plan saved.");
  await page.reload();
  await expect(semester(page,3)).toContainText("ENG4U");
  const updated = await state(page);
  expect(updated.courses).toEqual(saved.courses);
  expect(updated.grades).toHaveLength(1);
  expect(updated.grades[0].score).toBe(92);
  expect(updated.profile.semesterPlan?.[2].courseIds).toEqual([course.id]);
  await button(page,"Switch theme").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme","light");
  await page.screenshot({path:info.outputPath("semester-light.png"),fullPage:true});
  await page.setViewportSize({width:320,height:740});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await workspace(page,"/graduation");
  await expect(page.locator(".acad-graduation-plan")).toContainText("1 / 2.5 planned credits completed");
  await page.getByRole("link",{name:"Personal semester plan"}).click();
  await expect(summaries).toHaveCount(4);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await page.screenshot({path:info.outputPath("semester-overview-mobile.png"),fullPage:true});
});

test("school templates create independent courses and changing schools preserves the complete study history", async ({page},info) => {
  await enterAsGuest(page);
  await button(page,"简体中文").click();
  await expect(page.locator("html")).toHaveAttribute("lang","zh-CN");
  await workspace(page,"/settings?tab=academic");
  await page.getByLabel("学校名称").fill("North School");
  await page.getByLabel("学校官网").fill("https://north.example");
  await page.getByLabel("当前年级").selectOption("12");
  await button(page,"保存更改").click();
  await expect(page.getByRole("status")).toHaveText("设置已保存。");
  await page.getByRole("link",{name:"学校课程模板"}).click();
  await button(page,"添加模板").click();
  const dialog = page.getByRole("dialog");
  const field = (name: string) => dialog.locator(`[name="${name}"]`);
  const submit = async () => {
    await dialog.locator("button[type=submit]").click();
    await expect(dialog).toBeHidden();
  };
  await expect(field("school")).toHaveValue("North School");
  await expect(field("schoolWebsite")).toHaveValue("https://north.example");
  await expect(field("gradeLevel")).toHaveValue("12");
  await field("code").fill("ENG4U");
  await field("name").fill("English");
  await field("description").fill("Literature");
  await field("gradingRules").fill("Essay 40%");
  await field("semesterSchedule").fill("秋季");
  await submit();
  await expect(button(page,"使用模板")).toBeVisible();
  await page.screenshot({path:info.outputPath("school-templates.png"),fullPage:true});
  await button(page,"使用模板").click();
  await expect(field("description")).toHaveValue("Literature");
  await expect(field("semesterSchedule")).toHaveValue("秋季");
  await field("teacher").fill("A. Smith");
  await submit();
  await expect(page.locator(".acad-course")).toContainText("North School");
  const course = (await state(page)).courses[0];
  const courseId = course.id;
  for (const [api, data] of Object.entries({
    notes:{title:"Draft"}, assignments:{title:"Essay", dueDate:"2026-12-31T00:00:00Z"},
    grades:{title:"Paper",score:89,weight:40},
    "study/manual":{startedAt:"2025-09-01T00:00:00Z",endedAt:"2025-09-01T01:00:00Z"},
  })) {
    expect((await page.request.post(`/api/${api}`,{data:{courseId,...data}})).ok()).toBe(true);
  }
  const before=await state(page);
  await button(page,"学校课程模板").click();
  await button(page,"编辑模板").click();
  await field("gradingRules").fill("New rules");
  await submit();
  await expect(page.locator(".acad-template")).toContainText("New rules");
  await button(page,"删除模板").click();
  await button(page,"确认").click();
  await expect(button(page,"使用模板")).toBeHidden();
  await page.getByRole("link",{name:"我的学业资料"}).click();
  await page.getByLabel("学校名称").fill("South School");
  await page.getByLabel("学校官网").fill("https://south.example");
  await button(page,"保存更改").click();
  await expect(page.getByRole("status")).toHaveText("设置已保存。");
  await workspace(page,"/courses");
  await expect(page.locator(".acad-profile")).toContainText("South School");
  await expect(page.locator(".acad-course")).toContainText("North School");
  await button(page,"添加课程").click();
  await expect(field("school")).toHaveValue("South School");
  await button(page,"取消").click();
  await page.getByRole("link",{name:"ENG4U",exact:true}).click();
  await expect(page.locator(".acad-outline")).toContainText("Essay 40%");
  await expect(page.getByRole("link",{name:"https://north.example"})).toBeVisible();
  const after=await state(page);
  expect(after.courseTemplates).toHaveLength(0);
  for (const key of ["courses","assignments","grades","notes","sessions"] as const) {
    expect(after[key]).toHaveLength(1);
    expect(after[key]).toEqual(before[key]);
  }
});

test("one graded assignment updates course, calendar, marks and contribution totals", async ({ page }) => {
  await enterAsGuest(page);
  const dialog = page.getByRole("dialog");
  const input = (name: string) => dialog.locator(`[name="${name}"]`);
  const submit = async () => {
    await dialog.locator("button[type=submit]").click();
    await expect(dialog).toBeHidden();
  };
  await button(page, "Quick add").click();
  await button(page, "Add course").click();
  await input("code").fill("ENG4U");
  await input("name").fill("English");
  await input("targetGrade").fill("85");
  await submit();
  await page.locator(".course-line").click();
  await button(page, "Assignments").click();
  await button(page, "Add assignment").click();
  await input("title").fill("Essay");
  await input("score").fill("80");
  await input("weight").fill("60");
  await submit();
  await button(page, "Board").click();
  await expect(page.getByRole("link", { name: "Essay", exact: true })).toBeVisible();
  await button(page, "Calendar").click();
  await expect(page.locator(".fc-daygrid-event")).toHaveCount(1);
  await workspace(page, "/gradebook");
  await expect(page.locator(".acad-calc output")).toContainText("92.5%");
  await workspace(page, "/dashboard");
  await expect(page.locator(".day-cell.is-today")).toHaveAttribute("data-level", "1");
  await expect(page.locator(".metric-tile").nth(1)).toContainText("80%");
  await workspace(page, "/analytics");
  await expect(page.locator(".recharts-pie").first()).toBeVisible();
});

test("pause, reload, resume and finish once, then remove the contribution", async ({ page }) => {
  await enterAsGuest(page);
  await page.getByRole("link", { name: "Start studying" }).click();
  await button(page, "Start studying").click();
  await expect(button(page, "Finish")).toBeEnabled();
  await button(page, "Pause").click();
  await expect(button(page, "Resume")).toBeEnabled();
  const elapsed = await page.locator("output").innerText();
  await page.reload();
  await expect(button(page, "Resume")).toBeEnabled();
  await expect(page.locator("output")).toHaveText(elapsed);
  await button(page, "Resume").click();
  await expect(button(page, "Pause")).toBeEnabled();
  await button(page, "Finish").click();
  await expect(page.locator(".history-entry")).toHaveCount(1);
  await workspace(page, "/contributions");
  await expect(page.locator(".day-cell")).toHaveCount(365);
  const today = page.locator(".day-cell.is-today");
  await today.hover();
  await expect(page.getByRole("tooltip")).toContainText("Study session");
  await today.click();
  await page.getByRole("dialog").locator(".activity-items button").click();
  await button(page, "Delete session").click();
  await button(page, "Confirm").click();
  await expect(page.locator(".history-entry")).toHaveCount(0);
  await workspace(page, "/contributions");
  await expect(today).toHaveAttribute("data-level", "0");
});

test("a mobile student sees the most recent week, can open a date and change preferences", async ({ page }) => {
  await enterAsGuest(page);
  await page.setViewportSize({ width: 360, height: 780 });
  const today = page.locator(".day-cell.is-today");
  await expect(today).toBeInViewport({ ratio: 0.95 });
  await today.click();
  await expect(page.getByRole("dialog")).toContainText("No activity recorded");
  await button(page, "Close").click();
  await button(page, "Menu").click();
  await page.locator("aside a[href='/settings']").click();
  await button(page, "Preferences").click();
  await page.getByLabel("Language").selectOption("zh");
  await button(page, "Light").click();
  await button(page, "Save changes").click();
  await expect(page.getByRole("status")).toHaveText("设置已保存。");
  await workspace(page, "/dashboard");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator(".heat-heading h2")).toHaveText("学习贡献");
  await expect(today).toBeInViewport({ ratio: 0.95 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

test("a private upload needs consent and produces a traceable answer with a local AI provider", async ({ page }) => {
  const calls: string[] = [];
  const service = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push(body);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write('data: {"choices":[{"delta":{"content":"A vector has direction"}}]}\n\n');
    res.end('data: {"choices":[{"delta":{"content":" [1]."}}],"usage":{"total_tokens":21}}\n\ndata: [DONE]\n\n');
  });
  service.listen(Number(process.env.OSSD_E2E_PORT || 3218) + 1, "127.0.0.1");
  await once(service, "listening");
  try {
    await enterAsGuest(page);
    await workspace(page, "/resources");
    await button(page, "Upload file").click();
    await page.locator("input[type=file]").setInputFiles({
      name: "Physics.txt", mimeType: "text/plain", buffer: Buffer.from("Vectors have both magnitude and direction."),
    });
    await button(page, "Upload").click();
    await expect(page.getByRole("link", { name: "Physics.txt" })).toBeVisible();
    const resourceId = (await state(page)).resources[0].id;
    const data = { prompt: "What is a vector?", resourceId };
    expect((await page.request.post("/api/ai/chat", { data })).status()).toBe(403);
    await page.request.patch("/api/profile", { data: { aiEnabled: true } });
    expect((await page.request.post("/api/ai/chat", { data })).status()).toBe(403);
    expect(calls).toHaveLength(0);
    await page.request.patch("/api/profile", { data: { aiDocuments: true } });
    await workspace(page, "/tutor");
    await page.getByLabel("Mode", { exact: true }).selectOption("Document Tutor");
    await page.getByLabel("Source", { exact: true }).selectOption(resourceId);
    await page.getByLabel("Question").fill(data.prompt);
    await button(page, "Send").click();
    await expect(page.locator(".learn-message.assistant")).toContainText("A vector has direction");
    await expect(page.locator(".learn-source")).toContainText("Physics.txt · Paragraph 1");
    expect(calls[0]).toContain("Vectors have both magnitude and direction.");
    expect((await state(page)).messages[1].tokens).toBe(21);
    await workspace(page, "/resources");
    await button(page, "Study with AI").click();
    await button(page, "Generate").click();
    await button(page, "Save as new note").click();
    await expect(page.getByRole("dialog")).toBeHidden();
    expect((await state(page)).notes[0].content).toContain(`/api/uploads/${resourceId}`);
    await button(page,"Quick tutor").click();
    const quick=page.getByRole("dialog",{name:"Quick tutor"});
    await quick.getByLabel("Question").fill("Explain vectors in one sentence.");
    await quick.getByRole("button",{name:"Send"}).click();
    await expect(quick.locator('article[data-role="assistant"]')).toContainText("A vector has direction");
    expect(calls.at(-1)).not.toContain("Vectors have both magnitude and direction.");
  } finally {
    service.close();
    service.closeAllConnections();
  }
});
