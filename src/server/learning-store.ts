import { sql } from "drizzle-orm";
import type { Concept, Material, Passage, Turn } from "@/lib/assistant";
import type { PracticeState } from "@/lib/practice";
import { sqliteMode, type User } from "./config";
import { atomic, sqlite, withOwner } from "./db";
import { HttpError } from "./http";
import { missing } from "./mutations";

export type LearningData = {
  turns: Turn[];
  practice: PracticeState;
  marks: Record<string, Pick<Concept,"status" | "updatedAt">>;
};
export type Document = {
  job: string;
  info: Material;
  passages: Passage[];
  concepts: Concept[];
};
export type Scope = { user: User; courseId: string };
const conflict = () => new HttpError(409, "Learning data changed. Refresh and retry.");

// Read only metadata and knowledge nodes for the course view. The source reader
// requests one file, and only course-wide retrieval needs all the original text.
export async function documents({ user, courseId }: Scope, text: false | "all" | string = false): Promise<Document[]> {
  const single = text && text !== "all" ? text : "";
  if (sqliteMode) {
    const rows = sqlite().prepare(`SELECT job_id, info, concepts, ${text ? "passages" : "'[]'"} AS body
      FROM learning_materials WHERE user_id = ? AND course_id = ? AND (? = '' OR resource_id = ?)`)
      .all(user.id, courseId, single, single);
    return rows.map(row => ({
      job: String(row.job_id), info: JSON.parse(String(row.info)), concepts: JSON.parse(String(row.concepts)),
      passages: JSON.parse(String(row.body)),
    }));
  }
  return withOwner(user, async tx => {
    const rows = await tx.execute(sql`select job_id, info, concepts, ${text ? sql`passages` : sql`'[]'::jsonb`} as body
      from learning_materials where user_id = ${user.id} and course_id = ${courseId}
      ${single ? sql`and resource_id = ${single}` : sql``}`);
    return rows.map(row => ({
      job: String(row.job_id), info: row.info as Material, concepts: row.concepts as Concept[],
      passages: row.body as Passage[],
    }));
  });
}

// One pass over a workspace's learning data for the dashboard summary. Course-scoped
// views continue to use documents/readLearning, which never load the whole workspace.
export async function allLearningRows(user: User) {
  if (sqliteMode) {
    const db = sqlite();
    const materials = db.prepare("SELECT course_id, info, concepts FROM learning_materials WHERE user_id = ?").all(user.id);
    const courses = db.prepare("SELECT course_id, data FROM learning_courses WHERE user_id = ?").all(user.id);
    return {
      materials: materials.map(row => ({
        courseId: String(row.course_id), info: JSON.parse(String(row.info)) as Material,
        concepts: JSON.parse(String(row.concepts)) as Concept[],
      })),
      courses: courses.map(row => ({
        courseId: String(row.course_id), data: JSON.parse(String(row.data)) as LearningData,
      })),
    };
  }
  return withOwner(user, async tx => {
    const materials = await tx.execute(sql`select course_id, info, concepts from learning_materials
      where user_id = ${user.id}`);
    const courses = await tx.execute(sql`select course_id, data from learning_courses
      where user_id = ${user.id}`);
    return {
      materials: materials.map(row => ({
        courseId: String(row.course_id), info: row.info as Material, concepts: row.concepts as Concept[],
      })),
      courses: courses.map(row => ({ courseId: String(row.course_id), data: row.data as LearningData })),
    };
  });
}

export async function readLearning({ user, courseId }: Scope) {
  if (sqliteMode) {
    const row = sqlite().prepare("SELECT revision,data FROM learning_courses WHERE user_id = ? AND course_id = ?")
      .get(user.id, courseId);
    return row && { revision: String(row.revision), data: JSON.parse(String(row.data)) as LearningData };
  }
  return withOwner(user, async tx => {
    const [row] = await tx.execute(sql`select revision,data from learning_courses
      where user_id = ${user.id} and course_id = ${courseId}`);
    return row && { revision: String(row.revision), data: row.data as LearningData };
  });
}

// No network requests inside a transaction. A quiz or answer completed against
// an obsolete course revision must not overwrite another tab's saved work.
export async function saveLearning({ user, courseId }: Scope, data: LearningData, expected?: string) {
  const next = crypto.randomUUID();
  const json = JSON.stringify(data);
  if (sqliteMode) {
    atomic(db => {
      const hasCourse = db.prepare(`SELECT 1 FROM workspaces,json_each(data,'$.courses') c
        WHERE user_id = ? AND c.value ->> 'id' = ?`).get(user.id, courseId);
      if (!hasCourse) throw missing();
      const result = expected
        ? db.prepare("UPDATE learning_courses SET revision=?, data=? WHERE user_id=? AND course_id=? AND revision=?")
          .run(next, json, user.id, courseId, expected)
        : db.prepare("INSERT OR IGNORE INTO learning_courses VALUES(?,?,?,?)").run(user.id, courseId, next, json);
      if (!result.changes) throw conflict();
    });
    return;
  }
  await withOwner(user, async tx => {
    const result = expected
      ? await tx.execute(sql`update learning_courses set revision = ${next}, data = ${json}::jsonb
        where user_id = ${user.id} and course_id = ${courseId} and revision = ${expected} returning revision`)
      : await tx.execute(sql`insert into learning_courses(user_id,course_id,revision,data)
        select ${user.id}::uuid,id,${next}::uuid,${json}::jsonb from courses
        where user_id = ${user.id} and id = ${courseId} on conflict do nothing returning revision`);
    if (!result.length) throw conflict();
  }, true);
}

// A job can replace only its own earlier progress. If a resource is deleted or
// reassigned while OCR is running, the old job cannot recreate its data.
export async function saveDocument(
  { user, courseId }: Scope, job: string, info: Material, expected: string | undefined,
  result?: { passages: Passage[]; concepts: Concept[] },
) {
  const id = info.resourceId;
  info.updatedAt = new Date().toISOString();
  const meta = JSON.stringify(info);
  const text = result ? JSON.stringify(result.passages) : null;
  const nodes = result ? JSON.stringify(result.concepts) : null;
  if (sqliteMode) {
    atomic(db => {
      const owned = db.prepare(`SELECT 1 FROM workspaces,json_each(data,'$.resources') r
        WHERE user_id = ? AND r.value ->> 'id' = ? AND r.value ->> 'courseId' = ?`).get(user.id, id, courseId);
      if (!owned) throw missing();
      const changed = expected
        ? db.prepare(`UPDATE learning_materials SET job_id=?,info=?,passages=coalesce(?,passages),concepts=coalesce(?,concepts)
            WHERE user_id=? AND course_id=? AND resource_id=? AND job_id=?`)
          .run(job, meta, text, nodes, user.id, courseId, id, expected)
        : db.prepare(`INSERT OR IGNORE INTO learning_materials(user_id,course_id,resource_id,job_id,info)
            VALUES(?,?,?,?,?)`).run(user.id, courseId, id, job, meta);
      if (!changed.changes) throw conflict();
    });
    return;
  }
  await withOwner(user, async tx => {
    const changed = expected
      ? await tx.execute(sql`update learning_materials set job_id = ${job}, info = ${meta}::jsonb
          ${result ? sql`, passages = ${text}::jsonb, concepts = ${nodes}::jsonb` : sql``}
          where user_id = ${user.id} and course_id = ${courseId} and resource_id = ${id} and job_id = ${expected}
          returning resource_id`)
      : await tx.execute(sql`insert into learning_materials(user_id,course_id,resource_id,job_id,info)
          select user_id,course_id,id,${job}::uuid,${meta}::jsonb from resources
          where user_id = ${user.id} and id = ${id} and course_id = ${courseId}
          on conflict do nothing returning resource_id`);
    if (!changed.length) throw conflict();
  }, true);
}
