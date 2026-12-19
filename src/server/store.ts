import { and, eq, inArray, sql } from "drizzle-orm";
import type { DatabaseSync } from "node:sqlite";
import { emptyState, profileSchema, type State, type Collection, type Profile } from "@/lib/model";
import { activities } from "@/lib/metrics";
import type { RegistrationDetails } from "@/lib/registration";
import { sqliteMode, type User } from "./config";
import { atomic, setOwner, sqlite, withOwner, type Transaction as Tx } from "./db";
import { profiles, tables } from "./tables";

const keys = Object.keys(tables) as Collection[];

function localState(user: User): State {
  const row = sqlite().prepare("SELECT data FROM workspaces WHERE user_id = ?").get(user.id);
  if (!row) return emptyState(user.name);
  const stored: State = JSON.parse(String(row.data));
  return { ...emptyState(user.name), ...stored, profile: profileSchema.parse(stored.profile) };
}

// Called inside the same transaction as local account creation or guest conversion.
function initialProfile(user: User, locale?: Profile["locale"], details?: RegistrationDetails, existing?: unknown) {
  const profile = profileSchema.parse(existing ?? {});
  return profileSchema.parse({
    ...profile, ...details, name: user.name, academicSetupPending: !user.guest, locale: locale ?? profile.locale,
  });
}

export function initializeLocalProfile(user: User, locale?: Profile["locale"], details?: RegistrationDetails) {
  const state = localState(user);
  state.profile = initialProfile(user, locale, details, state.profile);
  persistLocal(user, state);
}

function persistLocal(user: User, state: State) {
  sqlite().prepare(`INSERT INTO workspaces(user_id,data) VALUES(?,?)
    ON CONFLICT(user_id) DO UPDATE SET data = excluded.data`).run(user.id, JSON.stringify(state));
}

function cloudProfile(user: User, stored: unknown) {
  // Registration metadata is useful across email verification, but never overrides a saved profile.
  return profileSchema.parse(stored ?? {
    name: user.name, locale: user.signupLocale, academicSetupPending: !!user.signupLocale,
  });
}

async function readProfile(tx: Tx, user: User) {
  const [row] = await tx.select({ data: profiles.data }).from(profiles).where(eq(profiles.userId, user.id));
  return row?.data;
}

async function persistProfile(tx: Tx, user: User, profile: Profile) {
  await tx.insert(profiles).values({ userId: user.id, data: profile })
    .onConflictDoUpdate({ target: profiles.userId, set: { data: profile } });
}

export async function createCloudProfile(user: User, details: RegistrationDetails) {
  const data = initialProfile(user, user.signupLocale, details);
  await withOwner(user, async tx => {
    await tx.insert(profiles).values({ userId: user.id, data }).onConflictDoNothing();
  }, true);
}

export async function initializePostgresProfile(tx: Tx, user: User, locale?: Profile["locale"], details?: RegistrationDetails) {
  await setOwner(tx, user, true);
  const profile = initialProfile(user, locale, details, await readProfile(tx, user));
  await persistProfile(tx, user, profile);
}

export async function signInProfile(user: User, locale?: Profile["locale"]) {
  if (sqliteMode) {
    if (!locale) return localState(user).profile;
    return writeState(user, "profile.locale", state => {
      state.profile.locale = locale;
      return state.profile;
    });
  }
  return withOwner(user, async tx => {
    const stored = await readProfile(tx, user);
    const profile = cloudProfile(user, stored);
    if (!stored || (locale && locale !== profile.locale)) {
      if (locale) profile.locale = locale;
      await persistProfile(tx, user, profile);
    }
    return profile;
  }, true);
}

async function postgresState(tx: Tx, user: User): Promise<State> {
  // A single SELECT also guarantees a consistent snapshot for cross-table reads.
  const projections = keys.map(key => {
    const t = tables[key];
    const order = key === "messages"
      ? sql`created_at asc, case when role = 'user' then 0 else 1 end`
      : sql`created_at desc`;
    return sql`(select coalesce(jsonb_agg(${t.data} order by ${order}), '[]'::jsonb)
      from ${t} where ${t.userId} = ${user.id}) as ${sql.identifier(key)}`;
  });
  const [row] = await tx.execute(sql`select
    (select ${profiles.data} from ${profiles} where ${profiles.userId} = ${user.id}) as profile,
    ${sql.join(projections, sql`, `)}`);
  const state = emptyState(user.name);
  return { ...state, ...row, profile: cloudProfile(user, row.profile) };
}

export async function getState(user: User): Promise<State> {
  return sqliteMode ? localState(user) : withOwner(user, tx => postgresState(tx, user));
}

export async function syncActivities(tx: Tx, user: User, state: State) {
  const rows = activities(state).map(a => ({
    source_id: a.sourceId, course_id: a.courseId || null, activity_type: a.type, title: a.title,
    activity_date: a.date, occurred_at: a.at, duration_seconds: a.seconds,
  }));
  // Reconcile a user's source records only. Retain IDs for events whose details change.
  await tx.execute(sql`with source as (
    select * from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as r(
      source_id uuid, course_id uuid, activity_type text, title text, activity_date date,
      occurred_at timestamptz, duration_seconds integer
    )
  ), removed as (
    delete from study_activities a where a.user_id = ${user.id}
    and not exists(select 1 from source s where s.source_id = a.source_id and s.activity_type = a.activity_type)
  )
  insert into study_activities as a (user_id, source_id, course_id, activity_type, title, activity_date, occurred_at, duration_seconds)
    select ${user.id}::uuid, source_id, course_id, activity_type, title, activity_date, occurred_at, duration_seconds from source
    on conflict(user_id,activity_type,source_id) do update set course_id = excluded.course_id, title = excluded.title,
      activity_date = excluded.activity_date, occurred_at = excluded.occurred_at, duration_seconds = excluded.duration_seconds
    where (a.course_id, a.title, a.activity_date, a.occurred_at, a.duration_seconds) is distinct from
          (excluded.course_id, excluded.title, excluded.activity_date, excluded.occurred_at, excluded.duration_seconds)`);
}

async function persist(tx: Tx, user: User, before: State, state: State) {
  await persistProfile(tx, user, state.profile);
  let refresh = before.profile.timezone !== state.profile.timezone;
  for (const key of keys) {
    const table = tables[key];
    const old = new Map(before[key].map(item => [item.id, JSON.stringify(item)]));
    const changes = state[key].filter(item => {
      const changed = old.get(item.id) !== JSON.stringify(item);
      old.delete(item.id);
      return changed;
    });
    if (!old.size && !changes.length) continue;
    if (["assignments", "reviews", "notes", "sessions", "plans"].includes(key)) refresh = true;
    if (old.size) {
      await tx.delete(table).where(and(eq(table.userId, user.id), inArray(table.id, [...old.keys()])));
    }
    if (changes.length) {
      await tx.insert(table).values(changes.map(item => ({ userId: user.id, id: item.id, data: item })))
        .onConflictDoUpdate({ target: [table.userId, table.id], set: { data: sql`excluded.data` } });
    }
  }
  if (refresh) await syncActivities(tx, user, state);
}

// Callers only receive their authenticated user's state. Mutators run under a writer lock.
export async function writeState<T>(user: User, action: string, mutate: (state: State) => T, related?: {
  sqlite: (db: DatabaseSync, result: T) => void;
  postgres: (tx: Tx, result: T) => Promise<void>;
}): Promise<T> {
  if (sqliteMode) {
    return atomic(db => {
      const state = localState(user);
      const result = mutate(state);
      persistLocal(user, state);
      related?.sqlite(db, result);
      db.prepare("INSERT INTO audit_log(user_id,action,created_at) VALUES(?,?,?)").run(user.id, action, Date.now());
      return result;
    });
  }
  return withOwner(user, async tx => {
    const before = await postgresState(tx, user);
    const state = structuredClone(before);
    const result = mutate(state);
    if (result instanceof Promise) throw new Error("Async workspace mutator");
    await persist(tx, user, before, state);
    await related?.postgres(tx, result);
    await tx.execute(sql`insert into audit_log(user_id,action) values(${user.id},${action})`);
    return result;
  }, true);
}
