import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { sql } from "drizzle-orm";

const url = URL.parse(process.env.DATABASE_URL || "");
const enabled = process.env.OSSD_LOCAL_POSTGRES === "1" && url &&
  ["postgres:", "postgresql:"].includes(url.protocol) && url.hostname === "127.0.0.1" &&
  url.pathname === "/ossd_hub_test" && !url.search && !url.hash && url.href === process.env.DATABASE_URL;

test("local PostgreSQL registration, RLS, rollback, pgvector and file cascade", { skip: !enabled }, async t => {
  const root = path.resolve(".cache");
  await mkdir(root, { recursive: true });
  const temp = await mkdtemp(path.join(root, "ossd-pg-test-"));
  const priorRoot = process.env.OSSD_DATA_DIR;
  process.env.OSSD_DATA_DIR = temp;
  t.after(async () => {
    if (priorRoot === undefined) delete process.env.OSSD_DATA_DIR;
    else process.env.OSSD_DATA_DIR = priorRoot;
    if (path.dirname(temp) === root && path.basename(temp).startsWith("ossd-pg-test-")) {
      await rm(temp, { recursive: true, force: true });
    }
  });

  const { pg, withOwner, acknowledgeFiles } = await import("../src/server/db");
  const {
    createLocalAccount, accountByEmail, sessionUser, deleteLocalAccount, issueReset, validReset, changePassword,
  } = await import("../src/server/local-auth");
  const { writeState, getState } = await import("../src/server/store");
  const { saveRecord } = await import("../src/server/mutations");
  const { upload, readFileBytes } = await import("../src/server/files");
  const { storeChunks, searchChunks } = await import("../src/server/chunks");
  const { documents, readLearning, saveDocument, saveLearning, allLearningRows } = await import("../src/server/learning-store");
  const user = (name: string) => ({ id: randomUUID(), email: `${randomUUID()}@example.test`, name, guest: false });
  const session = () => ({ hash: randomBytes(32).toString("hex"), expires: Date.now() + 600_000 });
  const other = user("Other");
  const owner = user("Owner");
  const guest = { ...owner, name: "Guest", email: "", guest: true };
  const paths = [owner, other].map(u => `mailbox/${u.id}.txt`);

  try {
    const original = session(), converted = session();
    const previous = session(), updated = session(), reset = session();
    await createLocalAccount(other, randomUUID(), false, previous);
    assert.equal((await accountByEmail(other.email))?.id, other.id);
    await issueReset(other.email, reset.hash, reset.expires);
    assert.equal(await validReset(reset.hash), true);
    const newHash = randomUUID();
    await changePassword(reset.hash, newHash, updated);
    assert.equal((await accountByEmail(other.email))?.password_hash, newHash);
    assert.equal(await sessionUser(previous.hash), null);
    assert.deepEqual(await sessionUser(updated.hash), other);
    assert.equal(await validReset(reset.hash), false);
    await assert.rejects(changePassword(reset.hash, randomUUID(), session()), { status: 400 });
    await createLocalAccount(guest, null, false, original, "zh");
    const courseId = randomUUID();
    await writeState(guest, "courses.create", state => {
      saveRecord(state, "courses", courseId, { name: "English", code: "ENG4U" }, true);
    });
    await assert.rejects(createLocalAccount({ ...owner, email: other.email }, randomUUID(), true, session()),
      { status: 409, message: "This email is already registered." });
    assert.deepEqual(await sessionUser(original.hash), guest);
    await createLocalAccount(owner, randomUUID(), true, converted);
    assert.equal(await sessionUser(original.hash), null);
    assert.deepEqual(await sessionUser(converted.hash), owner);
    const state = await getState(owner);
    assert.equal(state.profile.locale, "zh");
    assert.equal(state.profile.academicSetupPending, true);
    assert.equal(state.courses[0].id, courseId);

    // Exercise the database policies directly, without the application-level ownership filters.
    await withOwner(other, async tx => {
      assert.equal((await tx.execute(sql`select id from courses where id = ${courseId}`)).length, 0);
      assert.equal((await tx.execute(sql`delete from courses where id = ${courseId} returning id`)).length, 0);
    }, true);
    await assert.rejects(withOwner(other, tx => tx.execute(sql`insert into audit_log(user_id, action)
      values (${owner.id}, 'invalid-owner')`), true), (error: Error) =>
      (error.cause as { code?: string })?.code === "42501");
    await assert.rejects(withOwner(owner, async tx => {
      const rows = await tx.execute(sql`delete from courses where id = ${courseId} returning id`);
      assert.equal(rows[0].id, courseId);
      throw new Error("Rollback test");
    }, true), /Rollback test/);
    assert.equal((await getState(owner)).courses[0].id, courseId);

    const form = new FormData();
    form.set("courseId", courseId);
    form.set("file", new File(["Intro\nText"], "document.txt"));
    const resource = await upload(owner, new Request("http://localhost/api/uploads", { method: "POST", body: form }));
    paths.push(resource.filePath);
    assert.equal((await readFileBytes(owner, resource.id)).toString(), "Intro\nText");
    await assert.rejects(readFileBytes(other, resource.id), /not found/);
    const vector = (n: number) => Array.from({ length: 1536 }, (_, i) => Number(i === n));
    await storeChunks(owner, resource.id, ["Intro", "Text"].map((text, i) =>
      ({ text, source: `Section ${i}`, embedding: vector(i) })));
    await assert.rejects(storeChunks(other, resource.id, []), /not found/);
    assert.deepEqual(await searchChunks(owner, resource.id, vector(1), 1), [{ text: "Text", source: "Section 1" }]);
    assert.deepEqual(await searchChunks(other, resource.id, vector(1), 1), []);

    const scope = { user: owner, courseId };
    const job = randomUUID();
    const info = { resourceId:resource.id, progress:0, count:0, warnings:[], error:"", updatedAt:"",
      status:"extracting" as const, embedded:false };
    await saveDocument(scope, job, info, undefined);
    const passages = [{ source:"Paragraph 1", text:"Intro" }];
    await saveDocument(scope, job, { ...info, count:1, status:"extracted", progress:100 }, job, { passages, concepts:[] });
    assert.deepEqual((await documents(scope))[0].passages, []);
    assert.deepEqual((await documents(scope, resource.id))[0].passages, passages);
    const study = { turns:[], practice:{ active:null, reviews:[], history:[] }, marks:{} };
    await saveLearning(scope, study);
    const revision = (await readLearning(scope))!.revision;
    await saveLearning(scope, study, revision);
    const summary = await allLearningRows(owner);
    assert.equal(summary.materials.length, 1);
    assert.equal(summary.materials[0].info.resourceId, resource.id);
    assert.deepEqual(summary.courses.map(row => row.courseId), [courseId]);
    assert.deepEqual(await allLearningRows(other), { materials: [], courses: [] });
    await assert.rejects(saveLearning(scope, study, revision), { status:409 });
    await withOwner(other, async tx => {
      const rows = await tx.execute(sql`select course_id from learning_courses where course_id = ${courseId}
        union all select course_id from learning_materials where resource_id = ${resource.id}`);
      assert.equal(rows.length, 0);
    });

    await deleteLocalAccount(owner.id);
    assert.equal(await sessionUser(converted.hash), null);
    const deleted = await getState(owner);
    assert.deepEqual(deleted.courses, []);
    assert.deepEqual(deleted.resources, []);
    assert.deepEqual(await documents(scope, "all"), []);
    assert.equal(await readLearning(scope), undefined);
    assert.deepEqual(await searchChunks(owner, resource.id, vector(1), 1), []);
    const queued = await pg().execute(sql`select file_path from file_cleanup where file_path = ${resource.filePath}`);
    assert.equal(queued[0]?.file_path, resource.filePath);
    assert.equal((await accountByEmail(other.email))?.id, other.id);
  } finally {
    try {
      // The global cleanup worker may have unrelated files waiting. Only acknowledge this test's paths.
      await pg().execute(sql`delete from auth.users where id in (${owner.id}, ${other.id})`);
      await acknowledgeFiles(paths);
      const ids = sql`${owner.id}, ${other.id}`;
      const files = sql.join(paths.map(file => sql`${file}`), sql`, `);
      const remaining = await pg().execute(sql`select 1 from auth.users where id in (${ids})
        union all select 1 from auth.tokens where user_id in (${ids})
        union all select 1 from file_cleanup where file_path in (${files})`);
      assert.equal(remaining.length, 0);
    } finally {
      await pg().$client.end();
    }
  }
});
