import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scheduleStudy, type Availability } from "../src/lib/calendar-planner";
import { emptyState, schemas } from "../src/lib/model";

const metadata = () => ({ id: randomUUID(), createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" });
const availability: Availability = { start: "16:00", end: "18:00", minutes: [60, 60, 60, 60, 60, 60, 60], days: 7 };

test("study planning respects local hours across DST, daily budgets, busy times and deadlines", () => {
  const state = emptyState();
  state.profile.timezone = "America/Toronto";
  const task = {
    ...schemas.assignments.parse({
      title: "Lab report", courseId: randomUUID(), dueDate: "2026-03-08T20:30:00Z", difficulty: "High", studyMinutes: 120,
    }), ...metadata(),
  };
  state.assignments = [task, { ...task, ...metadata(), status: "Submitted" }];
  state.calendar.push({
    ...schemas.calendar.parse({ title: "Practice", startAt: "2026-03-07T21:00:00Z", endAt: "2026-03-07T22:00:00Z" }),
    ...metadata(),
  });
  const from = "2026-03-07T15:00:00Z";
  const estimate = [{ key: `assignment:${task.id}`, minutes: 30 }];
  const result = scheduleStudy(state, availability, from, estimate);
  assert.deepEqual(result.blocks.map(b => [b.startAt, b.endAt]), [
    ["2026-03-07T22:00:00.000Z", "2026-03-07T23:00:00.000Z"],
    ["2026-03-08T20:00:00.000Z", "2026-03-08T20:30:00.000Z"],
  ]);
  assert.equal(result.remaining[0].minutes, 30);
  state.plans = result.blocks.map(b => ({ ...schemas.plans.parse(b), ...metadata() }));
  assert.deepEqual(scheduleStudy(state, availability, from, estimate), { blocks: [], remaining: result.remaining });
});

test("calendar estimates respect AI opt-in, Google copies reconcile and reminders deduplicate", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-03-07T12:00:00Z") });
  const root = mkdtempSync(join(tmpdir(), "scholaros-calendar-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [key, value] of Object.entries({
    OSSD_DATA_DIR: root, DATABASE_URL: "", OSSD_LOCAL_POSTGRES: "0", VERCEL: "",
    NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "", SUPABASE_SERVICE_ROLE_KEY: "",
    APP_URL: "http://localhost:3000", GOOGLE_CALENDAR_CLIENT_ID: "test", GOOGLE_CALENDAR_CLIENT_SECRET: "test",
    AI_BASE_URL: "https://calendar-ai.example.test/v1", AI_MODEL: "fixture", AI_API_KEY: "fake-ai-key",
    CALENDAR_RESEND_API_KEY: "fake", CALENDAR_EMAIL_FROM: "test@example.test",
    CALENDAR_JOB_SECRET: "test-only-calendar-reminder-secret", CALENDAR_LOCAL_RECIPIENTS: "student@example.test",
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const { sqlite } = await import("../src/server/db");
  const { writeState, getState } = await import("../src/server/store");
  const { encryptSecret } = await import("../src/server/ai-secrets");
  const { applyStudy, previewStudy } = await import("../src/server/calendar-planner");
  const { syncGoogle, syncDueGoogle } = await import("../src/server/calendar-google");
  const { sendCalendarReminders } = await import("../src/server/calendar-reminders");
  const user = { id: randomUUID(), name: "Student", email: "student@example.test", guest: false };
  sqlite().prepare("insert into accounts(id, email, name, created_at) values(?,?,?,?)").run(user.id, user.email, user.name, Date.now());
  sqlite().prepare("insert into user_access(user_id, created_at, updated_at) values(?,?,?)")
    .run(user.id, new Date().toISOString(), new Date().toISOString());
  const start = new Date(Date.now() + 5 * 60_000).toISOString();
  const end = new Date(Date.now() + 25 * 60_000).toISOString();
  await writeState(user, "test", state => {
    state.profile.emailReminders = true;
    state.profile.emailReminderMinutes = 15;
    state.profile.timezone = "UTC";
    state.calendar.push({
      ...schemas.calendar.parse({ title: "Application deadline", type: "University Application Deadline", startAt: start, endAt: end }),
      ...metadata(),
    });
    state.calendar.push({
      ...schemas.calendar.parse({
        title: "Math exam", type: "Exam", startAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
        endAt: new Date(Date.now() + 2 * 86_400_000 + 3_600_000).toISOString(),
      }),
      ...metadata(),
    });
  });
  const preview = await previewStudy(user, { availability }, new AbortController().signal);
  assert.ok(preview.blocks.length);
  await assert.rejects(previewStudy(user, { availability, ai: true }, new AbortController().signal), { status: 403 });
  const body = { ...preview, count: preview.blocks.length };
  assert.deepEqual(await applyStudy(user, body), { count: body.count });
  assert.deepEqual(await applyStudy(user, body), { count: body.count });

  sqlite().prepare("insert into calendar_google_connections(user_id, refresh_token, calendar_id, synced_at) values(?,?,?,?)")
    .run(user.id, encryptSecret("fake-token", `calendar-google-refresh:${user.id}`),"calendar-id",new Date().toISOString());
  const remote = new Map<string, Record<string, unknown>>();
  const changes: Record<string, unknown>[] = [];
  let expireCursor = false;
  let raceEvent = "";
  let loseCreateResponse = false;
  function changeGoogle(id: string, fields: Record<string, unknown> | null) {
    const next = fields ? { ...remote.get(id), ...fields, id, updated:new Date().toISOString(), etag:`"${changes.length+1}"` }
      : { id, status:"cancelled", etag:`"${changes.length+1}"` };
    remote.set(id,next);
    changes.push(next);
    return next;
  }
  const writes: string[] = [];
  const delivered: string[] = [];
  let aiRequests = 0;
  t.mock.method(globalThis, "fetch", async (input: string, options?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === "calendar-ai.example.test") {
      aiRequests++;
      const request = JSON.parse(String(options?.body));
      const context = JSON.parse(request.messages[1].content);
      assert.deepEqual(context.availability, availability);
      assert.ok(context.tasks.some((task: { difficulty: string; due: string }) => task.difficulty === "High" && task.due));
      const estimates = context.tasks.map((task: { key: string }) => ({ key: task.key, minutes: 180 }));
      return Response.json({ choices: [{ message: { content: JSON.stringify({ estimates, ...(context.goal && {steps:[{key:context.goal==="invalid"?"unknown":estimates[0].key, action:"Practice one problem"}]}) }) } }] });
    }
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "fake" });
    if (url.hostname === "api.resend.com") {
      const headers = new Headers(options?.headers);
      assert.match(headers.get("idempotency-key") ?? "", /^calendar\/[a-f0-9]{64}$/);
      const message = JSON.parse(String(options?.body));
      assert.deepEqual(message.to, [user.email]);
      delivered.push(message.subject);
      return Response.json({ id: "delivered" });
    }
    assert.equal(url.hostname, "www.googleapis.com");
    assert.ok(!url.pathname.endsWith("/calendars"),"The upgraded connection reuses its dedicated calendar");
    const path = url.pathname.split("/");
    const method = options?.method ?? "GET";
    const key = path.at(-1)!;
    if (method === "POST") {
      const event = JSON.parse(String(options?.body));
      if (remote.has(event.id)) return new Response(null,{status:409});
      writes.push("create");
      const created = changeGoogle(event.id,event);
      if (loseCreateResponse) {
        loseCreateResponse = false;
        throw new TypeError("Connection closed after Google accepted the event");
      }
      return Response.json(created);
    } else if (method === "PATCH") {
      if (raceEvent === key) {
        raceEvent = "";
        t.mock.timers.tick(3000);
        changeGoogle(key,{summary:"Changed in Google during sync"});
      }
      if (new Headers(options?.headers).get("if-match") !== remote.get(key)?.etag) return new Response(null,{status:412});
      writes.push("update");
      return Response.json(changeGoogle(key,JSON.parse(String(options?.body))));
    } else if (method === "DELETE") {
      if (new Headers(options?.headers).get("if-match") !== remote.get(key)?.etag) return new Response(null,{status:412});
      writes.push("delete");
      changeGoogle(key,null);
      return new Response(null,{status:204});
    } else if (key === "events") {
      const cursor = url.searchParams.get("syncToken");
      if (cursor && expireCursor) {
        expireCursor = false;
        return new Response(null,{status:410});
      }
      const items = cursor ? [...new Map(changes.slice(Number(cursor)).map(event => [event.id,event])).values()] : [...remote.values()];
      return Response.json({ items, nextSyncToken:String(changes.length) });
    }
    return remote.has(key) ? Response.json(remote.get(key)) : new Response(null,{status:404});
  });
  await writeState(user, "test", state => { state.profile.aiEnabled = true; });
  const aiPreview = await previewStudy(user, { availability, ai: true }, new AbortController().signal);
  assert.equal(aiRequests, 1);
  const agentInput = {availability,ai:true,goal:"Practice math",focus:{area:"exam"}};
  const agent = await previewStudy(user,agentInput,new AbortController().signal);
  assert.deepEqual(agent.steps.map(s=>s.title),["Math exam"]);
  assert.deepEqual(agent.focus.priority,agent.steps.map(s=>s.key));
  assert.ok(agent.remaining.every(task=>task.title==="Math exam"));
  await assert.rejects(previewStudy(user,{...agentInput,goal:"invalid"},new AbortController().signal));
  assert.equal(aiPreview.remaining.find(task => task.title === "Math exam")?.minutes, 60);

  const sync = () => syncGoogle(user, new AbortController().signal);
  const legacy = (await getState(user)).calendar.find(event => event.title === "Application deadline")!;
  const owner = createHash("sha256").update(user.id).digest("hex");
  const key = `calendar:${legacy.id}`;
  const oldId = createHash("sha256").update(`${owner}:${key}`).digest("hex");
  changeGoogle(oldId,{
    summary:legacy.title, start:{dateTime:start}, end:{dateTime:end},
    extendedProperties:{private:{scholarOSOwner:owner,scholarOSKey:key}},
  });
  const first = await sync();
  assert.equal(first.count, 2 + body.count);
  assert.equal(remote.size, first.count);
  writes.length = 0;
  await sync();
  assert.deepEqual(writes, []);
  await writeState(user, "test", state => { state.calendar[0].title = "Updated application deadline"; state.calendar.pop(); });
  await sync();
  assert.deepEqual(writes.sort(), ["delete", "update"]);

  const job = () => new Request("http://localhost/api/calendar-tools/reminders", {
    method: "POST", headers: { authorization: `Bearer ${process.env.CALENDAR_JOB_SECRET}` },
  });
  assert.deepEqual(await sendCalendarReminders(job()), { sent: 1, failed: 0 });
  assert.match(delivered[0], /Updated application deadline/);
  assert.deepEqual(await sendCalendarReminders(job()), { sent: 0, failed: 0 });
  assert.equal(delivered.length, 1);

  const examRemoval = [...remote.values()].find(event => event.status === "cancelled");
  assert.ok(examRemoval);
  const appDeadline = [...remote.values()].find(event => event.summary === "Updated application deadline");
  assert.ok(appDeadline);
  const appId = String(appDeadline.id);
  changeGoogle("native-id",{summary:"All-day appointment",start:{date:"2026-03-12"},end:{date:"2026-03-13"}});
  changeGoogle("repeat-id",{summary:"Recurring appointment",recurrence:["RRULE:FREQ=WEEKLY"],start:{date:"2026-03-12"},end:{date:"2026-03-13"}});
  changeGoogle(appId,{summary:"Moved in Google",start:{dateTime:"2026-03-10T12:00:00Z"},end:{dateTime:"2026-03-10T13:00:00Z"}});
  t.mock.timers.tick(60_000);
  assert.deepEqual(await syncDueGoogle(new AbortController().signal),{synced:1,pending:0,failed:0});
  assert.deepEqual(await syncDueGoogle(new AbortController().signal),{synced:0,pending:0,failed:0});
  const imported = await getState(user);
  assert.equal(imported.calendar.length,2);
  const native = imported.calendar.find(e => e.title === "All-day appointment")!;
  assert.deepEqual(native.allDay,{start:"2026-03-12",end:"2026-03-13"});
  const moved = imported.calendar.find(e => e.title === "Moved in Google")!;
  assert.equal(moved.startAt,"2026-03-10T12:00:00.000Z");
  assert.equal(moved.type,"University Application Deadline");

  await writeState(user,"test",state => {
    const event = state.calendar.find(e => e.id === moved.id)!;
    event.title = "Edited in ScholarOS";
    event.updatedAt = new Date().toISOString();
  });
  raceEvent = appId;
  assert.equal((await sync()).pending,true);
  assert.equal((await sync()).pending,false);
  assert.equal((await getState(user)).calendar.find(e => e.id === moved.id)?.title,"Changed in Google during sync");

  await writeState(user,"test",state => { state.calendar = state.calendar.filter(e => e.id !== native.id); });
  await sync();
  assert.equal(remote.get("native-id")?.status,"cancelled");
  changeGoogle(appId,null);
  expireCursor = true;
  await sync();
  await sync();
  assert.equal((await getState(user)).calendar.length,0);
  assert.equal(remote.get(appId)?.status,"cancelled");

  const course = { ...schemas.courses.parse({ code:"MHF4U",name:"Functions" }), ...metadata() };
  const assignment = { ...schemas.assignments.parse({
    title:"Graded assignment",courseId:course.id,dueDate:"2026-03-13T20:00:00Z", status:"Graded",score:96,
  }), ...metadata() };
  await writeState(user,"test",state => { state.courses.push(course); state.assignments.push(assignment); });
  loseCreateResponse = true;
  assert.equal((await sync()).pending,true);
  await sync();
  assert.equal([...remote.values()].filter(e => e.status !== "cancelled" && e.summary === "MHF4U · Graded assignment").length,1);
  const assignmentCopy = [...remote.values()].find(event => event.summary === "MHF4U · Graded assignment")!;
  changeGoogle(String(assignmentCopy.id),null);
  await sync();
  const hidden = (await getState(user)).assignments.find(a => a.id === assignment.id)!;
  assert.equal(hidden.calendarHidden,true);
  assert.equal(hidden.score,96);
  await writeState(user,"test",state => { state.assignments[0].calendarHidden = false; });
  await sync();
  await sync();
  assert.equal([...remote.values()].filter(e => e.status !== "cancelled" && e.summary === "MHF4U · Graded assignment").length,1);

  const upcoming = {...schemas.assignments.parse({
    title:"Functions exam",courseId:course.id,difficulty:"High",type:"Exam",dueDate:"2026-03-13T20:00:00Z",
  }), ...metadata()};
  await writeState(user,"test",state=>{state.assignments.push(upcoming);});
  const scoped = await previewStudy(user,{...agentInput,focus:{area:"exam",courseId:course.id}},new AbortController().signal);
  assert.ok(scoped.blocks.length);
  assert.ok(scoped.blocks.every(b=>b.sourceKey==="assignment:"+upcoming.id));
  const payload = {...scoped,count:scoped.blocks.length};
  await assert.rejects(applyStudy(user,{...payload,steps:[{...scoped.steps[0],action:"Changed"}]}),{status:409});
  await applyStudy(user,payload);
  await applyStudy(user,payload);
  const saved = (await getState(user)).plans.filter(p=>p.sourceKey==="assignment:"+upcoming.id);
  assert.equal(saved.length,scoped.blocks.length);
  assert.equal(saved.filter(p=>p.description==="AI · Practice one problem").length,1);
});
