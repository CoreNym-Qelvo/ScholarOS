import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { registration } from "./registration-fixture";

test("isolated SQLite workspaces, rollback, private file content and local vector search", async t => {
  const root = path.resolve(".cache");
  mkdirSync(root, { recursive: true });
  const temp = mkdtempSync(path.join(root, "ossd-test-"));
  process.env.OSSD_DATA_DIR = temp;
  for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "DATABASE_URL", "OSSD_LOCAL_POSTGRES", "VERCEL"]) {
    delete process.env[key];
  }
  const { sqlite, pendingFiles } = await import("../src/server/db");
  const { writeState, getState } = await import("../src/server/store");
  const { saveRecord, updateProfile } = await import("../src/server/mutations");
  const { upload, readFileBytes, removeFile, flushDeletedFiles } = await import("../src/server/files");
  const { storeChunks, searchChunks } = await import("../src/server/chunks");
  const db = sqlite();
  t.after(() => {
    db.close();
    if (path.dirname(temp) === root && path.basename(temp).startsWith("ossd-test-")) {
      rmSync(temp, { recursive: true, force: true });
    }
  });
  const accounts = ["A", "B"].map(name => ({ id: randomUUID(), email: "", guest: true, name }));
  for (const user of accounts) {
    db.prepare("INSERT INTO accounts(id,name,created_at) VALUES(?,?,?)").run(user.id, user.name, Date.now());
  }
  const [owner, other] = accounts;
  const courseId = randomUUID();
  await writeState(owner, "courses.create", state => {
    saveRecord(state, "courses", courseId, { name: "Study", code: "ENG4U" }, true);
  });
  await assert.rejects(writeState(owner, "mixed", state => {
    state.courses = [];
    throw new Error("Aborted");
  }), /Aborted/);
  assert.equal((await getState(owner)).courses[0].id, courseId);
  assert.deepEqual((await getState(other)).courses, []);
  const form = new FormData();
  form.set("file", new File(["Intro\nText"], "Test.txt"));
  form.set("courseId", courseId);
  const request = () => new Request("http://localhost/api/uploads", { method: "POST", body: form });
  await assert.rejects(upload(other, request()), /not found/);
  const resource = await upload(owner, request());
  assert.equal((await readFileBytes(owner, resource.id)).toString(), "Intro\nText");
  await assert.rejects(readFileBytes(other, resource.id), /not found/);
  const vector = (index: number) => Array.from({ length: 1536 }, (_, i) => Number(i === index));
  const chunks = [0, 1].map(i => ({ text: i ? "Text" : "Intro", source: `Paragraph ${i + 1}`, embedding: vector(i) }));
  await storeChunks(owner, resource.id, chunks);
  await assert.rejects(storeChunks(other, resource.id, chunks), /not found/);
  assert.deepEqual(await searchChunks(other, resource.id, vector(1), 1), []);
  assert.deepEqual(await searchChunks(owner, resource.id, vector(1), 1), [{ text: "Text", source: "Paragraph 2" }]);
  db.exec(`CREATE TEMP TRIGGER abort_update BEFORE UPDATE ON workspaces BEGIN
    SELECT RAISE(ABORT, 'Simulated write failure');
  END`);
  await assert.rejects(removeFile(owner, resource.id), /Simulated write failure/);
  db.exec("DROP TRIGGER abort_update");
  assert.deepEqual(await pendingFiles(), []);
  assert.equal((await readFileBytes(owner, resource.id)).toString(), "Intro\nText");
  assert.equal((await searchChunks(owner, resource.id, vector(1), 1)).length, 1);
  await removeFile(owner, resource.id);
  assert.equal(existsSync(path.join(temp, "files", resource.filePath)), false);
  await assert.rejects(readFileBytes(owner, resource.id), /not found/);
  assert.deepEqual(await searchChunks(owner, resource.id, vector(1), 1), []);
  const next = await upload(owner, request());
  db.prepare("DELETE FROM accounts WHERE id = ?").run(owner.id);
  assert.ok((await pendingFiles()).includes(next.filePath));
  await flushDeletedFiles();
  assert.deepEqual(await pendingFiles(), []);
  assert.equal(existsSync(path.join(temp, "files", next.filePath)), false);

  await t.test("guest upgrades retain courses and resume the semester step until an atomic save", async t => {
    const next = createRequire(import.meta.url)("next/headers");
    const jar = new Map<string, string>();
    t.mock.method(next, "headers", async () => new Headers());
    t.mock.method(next, "cookies", async () => ({
      get: (name: string) => ({ value: jar.get(name) }), set: jar.set.bind(jar), delete: jar.delete.bind(jar),
    }));
    const { authenticate, currentUser } = await import("../src/server/auth");
    const { POST } = await import("../src/app/api/[...path]/route");
    const auth = (action: string, input: Record<string, unknown> = {}) =>
      authenticate(action, input, new URL("http://localhost/api/auth/" + action));
    const plan = (semesters: unknown[], key = randomUUID()) => POST(new Request("http://localhost/api/semester-plan", {
      method: "POST", body: JSON.stringify({ semesters }), headers: { "Idempotency-Key": key },
    }), { params: Promise.resolve({ path: ["semester-plan"] }) });
    const empty = { targetCredits: 0, courses: [] };
    const math = { targetCredits: 1, courses: [{ kind: "new", name: "Calculus", code: "MCV4U", credits: 1 }] };
    assert.equal((await plan([math, empty, empty, empty])).status, 401);
    const login = { email: "student@example.test", password: randomUUID() };
    await auth("guest", { locale: "zh" });
    await auth("guest");
    const guest = (await currentUser())!;
    assert.equal(guest.guest, true);
    const initial = await getState(guest);
    assert.equal(initial.profile.locale, "zh");
    assert.equal(initial.profile.academicSetupPending, false);
    await writeState(guest, "sample", state => {
      saveRecord(state, "courses", randomUUID(), { name: "Study", code: "ENG4U" }, true);
      saveRecord(state, "courseTemplates", randomUUID(), { name: "Study", code: "ENG4U", school: "First" }, true);
    });
    const existing = (await getState(guest)).courses[0];
    const english = { targetCredits: 1, courses: [{ kind: "existing", courseId: existing.id }] };
    assert.equal((await plan([english, empty, empty, empty])).status, 200);
    const details = registration("Alex", "Stone");
    await assert.rejects(auth("register", { ...login, name: "Alex" }));
    await assert.rejects(auth("register", { ...login, ...details, age: details.age + 1 }), /Age must match/);
    assert.equal((await currentUser())!.guest, true);
    assert.deepEqual(await auth("register", { ...login, ...details }), { redirect: "/academic-setup" });
    const student = (await currentUser())!;
    assert.equal(student.guest, false);
    assert.equal(student.id, guest.id);
    const converted = await getState(student);
    assert.equal(converted.profile.locale, "zh");
    assert.equal(converted.profile.name, "Alex Stone");
    assert.equal(converted.profile.firstName, "Alex");
    assert.equal(converted.profile.lastName, "Stone");
    assert.equal(converted.profile.birthDate, details.birthDate);
    assert.equal(converted.profile.enrollmentDate, details.enrollmentDate);
    assert.equal(Object.hasOwn(converted.profile, "age"), false);
    assert.equal(converted.profile.academicSetupPending, true);
    assert.equal(converted.courses.length, 1);
    assert.equal(converted.courseTemplates[0].school, "First");
    assert.deepEqual((await getState(other)).courseTemplates, []);
    assert.equal((await plan([english, math, empty, empty])).status, 422);
    await writeState(student, "profile.update", state => updateProfile(state, {
      semesterSetupStarted: true, schoolName: "Second",
    }));
    await auth("logout");
    assert.deepEqual(await auth("login", login), { redirect: "/academic-setup" });
    const pending = await getState(student);
    assert.equal(pending.profile.semesterSetupStarted, true);
    assert.deepEqual(pending.profile.semesterPlan?.[0].courseIds, [existing.id]);
    assert.equal((await plan([english, math, math, empty])).status, 422);
    assert.deepEqual(await getState(student), pending);
    const saved = await Promise.all([plan([english, math, empty, empty]), plan([english, math, empty, empty])]);
    assert.deepEqual(saved.map(res => res.status), [200, 200]);
    const done = await getState(student);
    assert.equal(done.courses.length, 2);
    assert.equal(done.courses[0].school, "Second");
    assert.deepEqual(done.profile.semesterPlan?.[1].courseIds, [done.courses[0].id]);
    assert.equal(done.profile.semesterSetupStarted, false);
    assert.equal(done.profile.academicSetupPending, false);
    await auth("logout");
    assert.deepEqual(await auth("login", login), { redirect: "/dashboard" });
    assert.equal((await getState(student)).profile.locale, "zh");
    await auth("logout");
    assert.deepEqual(await auth("login", { ...login, locale: "en" }), { redirect: "/dashboard" });
    assert.equal((await getState(student)).profile.locale, "en");
    await auth("logout");
    const fresh = { email: "new@example.test", password: randomUUID(), locale: "zh", ...registration("明", "林") };
    assert.deepEqual(await auth("register", fresh), { redirect: "/academic-setup" });
    const setup = await getState((await currentUser())!);
    assert.equal(setup.profile.locale, "zh");
    assert.equal(setup.profile.name, "林明");
    assert.equal(setup.profile.academicSetupPending, true);
    assert.deepEqual(setup.courses, []);
    await writeState((await currentUser())!, "profile.update", state => updateProfile(state, { semesterSetupStarted: true }));
    assert.equal((await plan([math, english, empty, empty])).status, 404);
    assert.deepEqual((await getState((await currentUser())!)).courses, []);
  });
});
