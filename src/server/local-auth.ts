import { sql } from "drizzle-orm";
import type { Profile } from "@/lib/model";
import type { RegistrationDetails } from "@/lib/registration";
import { localPostgres, type User } from "./config";
import { atomic, pg, sqlite, type Transaction } from "./db";
import { HttpError } from "./http";
import { initializeLocalProfile, initializePostgresProfile } from "./store";

type Account = { id: string; name: string; password_hash: string };
export type LocalSession = { hash: string; expires: number; previous?: string };
const duplicate = () => new HttpError(409, "This email is already registered.");
const converted = () => new HttpError(409, "Account has already been updated.");
export const invalidReset = () => new HttpError(400, "This password reset link is invalid or expired.");
export const invalidLogin = () => new HttpError(401, "Email or password is incorrect.");

export async function sessionUser(hash: string): Promise<User | null> {
  const now = Date.now();
  const row = localPostgres
    ? (await pg().execute(sql`select a.id, a.email, a.name from auth.users a join auth.tokens t on t.user_id = a.id
        where t.hash = ${hash} and t.purpose = 'session' and t.expires > ${now}`))[0]
    : sqlite().prepare(`SELECT a.id, a.email, a.name FROM accounts a JOIN tokens t ON t.user_id = a.id
        WHERE t.hash = ? AND t.purpose = 'session' AND t.expires > ?`).get(hash, now);
  return row ? { id: String(row.id), email: String(row.email || ""), name: String(row.name), guest: !row.email } : null;
}

export async function limitAttempts(key: string) {
  const now = Date.now(), expires = now + 15 * 60_000;
  let row;
  if (localPostgres) {
    const db = pg();
    await db.execute(sql`delete from auth.attempts where expires <= ${now}`);
    [row] = await db.execute(sql`insert into auth.attempts as a (key, attempts, expires)
      values (${key}, 1, ${expires}) on conflict (key) do update set attempts = a.attempts + 1 returning attempts`);
  } else {
    const db = sqlite();
    db.prepare("DELETE FROM attempts WHERE expires <= ?").run(now);
    row = db.prepare(`INSERT INTO attempts VALUES(?, 1, ?)
      ON CONFLICT(key) DO UPDATE SET attempts = attempts+1 RETURNING attempts`).get(key, expires);
  }
  if (Number(row?.attempts) > 15) throw new HttpError(429, "Please try again in 15 minutes.");
}

async function pgSession(tx: Transaction, id: string, session: LocalSession) {
  await tx.execute(sql`delete from auth.tokens where expires <= ${Date.now()}
    or (purpose = 'session' and hash = ${session.previous ?? ""})`);
  await tx.execute(sql`insert into auth.tokens (hash, user_id, purpose, expires)
    values (${session.hash}, ${id}, 'session', ${session.expires})`);
}

function sqliteSession(id: string, session: LocalSession) {
  const db = sqlite();
  db.prepare("DELETE FROM tokens WHERE expires <= ? OR (purpose = 'session' AND hash = ?)")
    .run(Date.now(), session.previous ?? "");
  db.prepare("INSERT INTO tokens VALUES (?, ?, 'session', ?)").run(session.hash, id, session.expires);
}

export async function createLocalAccount(
  user: User, passwordHash: string | null, upgrade: boolean, session: LocalSession, locale?: Profile["locale"],
  details?: RegistrationDetails,
) {
  const { id, name } = user;
  const email = user.email || null;
  if (localPostgres) {
    return pg().transaction(async tx => {
      try {
        if (upgrade) {
          const [row] = await tx.execute(sql`update auth.users set email = ${email}, password_hash = ${passwordHash},
            name = ${name} where id = ${id} and email is null returning id`);
          if (!row) throw converted();
          await tx.execute(sql`delete from auth.tokens where user_id = ${id}`);
        } else {
          await tx.execute(sql`insert into auth.users (id, email, name, password_hash, created_at)
            values (${id}, ${email}, ${name}, ${passwordHash}, ${Date.now()})`);
        }
      } catch (error) {
        const cause = error instanceof Error && error.cause ? error.cause : error;
        if ((cause as { code?: string })?.code === "23505") throw duplicate();
        throw error;
      }
      await pgSession(tx, id, session);
      // Profile initialization switches to the restricted workspace role for the rest of this transaction.
      await initializePostgresProfile(tx, user, locale, details);
    });
  }
  atomic(db => {
    if (email && db.prepare("SELECT 1 FROM accounts WHERE email = ?").get(email)) throw duplicate();
    if (upgrade) {
      const result = db.prepare("UPDATE accounts SET email = ?, password_hash = ?, name = ? WHERE id = ? AND email IS NULL")
        .run(email, passwordHash, name, id);
      if (!result.changes) throw converted();
      db.prepare("DELETE FROM tokens WHERE user_id = ?").run(id);
    } else {
      db.prepare("INSERT INTO accounts(id, email, name, password_hash, created_at) VALUES(?,?,?,?,?)")
        .run(id, email, name, passwordHash, Date.now());
    }
    sqliteSession(id, session);
    initializeLocalProfile(user, locale, details);
  });
}

export async function accountByEmail(email: string): Promise<Account | null> {
  const row = await accountRecordByEmail(email);
  return row?.password_hash ? { id: row.id, name: row.name, password_hash: row.password_hash } : null;
}

export async function accountRecordByEmail(email: string) {
  const row = localPostgres
    ? (await pg().execute(sql`select id, name, email, password_hash from auth.users where email = ${email}`))[0]
    : sqlite().prepare("SELECT id, name, email, password_hash FROM accounts WHERE email = ?").get(email);
  return row ? {
    id: String(row.id), name: String(row.name), email: String(row.email || ""),
    password_hash: row.password_hash ? String(row.password_hash) : null,
  } : null;
}

export async function accountRecordById(id: string) {
  const row = localPostgres
    ? (await pg().execute(sql`select id, name, email from auth.users where id = ${id}`))[0]
    : sqlite().prepare("SELECT id, name, email FROM accounts WHERE id = ?").get(id);
  return row ? {
    id: String(row.id), name: String(row.name), email: String(row.email || ""),
  } : null;
}

export async function accountByGoogleSub(googleSub: string) {
  const row = localPostgres
    ? (await pg().execute(sql`select u.id, u.name, u.email from google_identities g
        join auth.users u on u.id = g.user_id where g.google_sub = ${googleSub}`))[0]
    : sqlite().prepare(`SELECT a.id, a.name, a.email FROM google_identities g
        JOIN accounts a ON a.id = g.user_id WHERE g.google_sub = ?`).get(googleSub);
  return row ? { id: String(row.id), name: String(row.name), email: String(row.email || "") } : null;
}

export async function googleIdentityForUser(userId: string) {
  const row = localPostgres
    ? (await pg().execute(sql`select google_sub, email from google_identities where user_id = ${userId}`))[0]
    : sqlite().prepare("SELECT google_sub, email FROM google_identities WHERE user_id = ?").get(userId);
  return row ? { googleSub: String(row.google_sub), email: String(row.email || "").toLowerCase() } : null;
}

export async function linkGoogleIdentity(userId: string, googleSub: string, email: string) {
  if (localPostgres) {
    await pg().execute(sql`insert into google_identities (user_id, google_sub, email)
      values (${userId}, ${googleSub}, ${email})
      on conflict (user_id) do update set google_sub = excluded.google_sub, email = excluded.email`);
    return;
  }
  sqlite().prepare(`INSERT INTO google_identities(user_id, google_sub, email) VALUES(?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET google_sub = excluded.google_sub, email = excluded.email`)
    .run(userId, googleSub, email);
}

export async function startLocalSessionById(id: string, session: LocalSession) {
  if (localPostgres) {
    return pg().transaction(async tx => {
      const [row] = await tx.execute(sql`select id from auth.users where id = ${id} and email is not null for update`);
      if (!row) throw invalidLogin();
      await pgSession(tx, id, session);
    });
  }
  atomic(db => {
    if (!db.prepare("SELECT 1 FROM accounts WHERE id = ? AND email IS NOT NULL").get(id)) throw invalidLogin();
    sqliteSession(id, session);
  });
}

export async function startLocalSession(account: Account, attemptKey: string, session: LocalSession) {
  // Recheck the password under a lock after scrypt, in case the account was reset meanwhile.
  if (localPostgres) {
    return pg().transaction(async tx => {
      const [row] = await tx.execute(sql`select id from auth.users where id = ${account.id}
        and password_hash = ${account.password_hash} for update`);
      if (!row) throw invalidLogin();
      await tx.execute(sql`delete from auth.attempts where key = ${attemptKey}`);
      await pgSession(tx, account.id, session);
    });
  }
  atomic(db => {
    if (!db.prepare("SELECT 1 FROM accounts WHERE id = ? AND password_hash = ?").get(account.id, account.password_hash)) {
      throw invalidLogin();
    }
    db.prepare("DELETE FROM attempts WHERE key = ?").run(attemptKey);
    sqliteSession(account.id, session);
  });
}

export async function endLocalSession(hash: string) {
  if (localPostgres) await pg().execute(sql`delete from auth.tokens where hash = ${hash} and purpose = 'session'`);
  else sqlite().prepare("DELETE FROM tokens WHERE hash = ? AND purpose = 'session'").run(hash);
}

export async function deleteLocalAccount(id: string) {
  if (localPostgres) await pg().execute(sql`delete from auth.users where id = ${id}`);
  else sqlite().prepare("DELETE FROM accounts WHERE id = ?").run(id);
}

export async function issueReset(email: string, hash: string, expires: number) {
  if (localPostgres) {
    return pg().transaction(async tx => {
      const [row] = await tx.execute(sql`select id from auth.users where email = ${email} for update`);
      if (!row) return;
      await tx.execute(sql`delete from auth.tokens where purpose = 'reset' and user_id = ${row.id}`);
      await tx.execute(sql`insert into auth.tokens (hash, user_id, purpose, expires)
        values (${hash}, ${row.id}, 'reset', ${expires})`);
      return String(row.id);
    });
  }
  return atomic(db => {
    const row = db.prepare("SELECT id FROM accounts WHERE email = ?").get(email);
    if (!row) return;
    db.prepare("DELETE FROM tokens WHERE purpose = 'reset' AND user_id = ?").run(row.id);
    db.prepare("INSERT INTO tokens VALUES (?, ?, 'reset', ?)").run(hash, row.id, expires);
    return String(row.id);
  });
}

export async function validReset(hash: string) {
  const now = Date.now();
  const row = localPostgres
    ? (await pg().execute(sql`select 1 from auth.tokens where hash = ${hash} and purpose = 'reset' and expires > ${now}`))[0]
    : sqlite().prepare("SELECT 1 FROM tokens WHERE hash = ? AND purpose = 'reset' AND expires > ?").get(hash, now);
  return !!row;
}

export async function changePassword(hash: string, passwordHash: string, session: LocalSession) {
  if (localPostgres) {
    return pg().transaction(async tx => {
      const [user] = await tx.execute(sql`select u.id from auth.users u join auth.tokens t on t.user_id = u.id
        where t.hash = ${hash} and t.purpose = 'reset' for update of u`);
      if (!user) throw invalidReset();
      // A previous request may have consumed the token while this one waited on the account.
      const [token] = await tx.execute(sql`delete from auth.tokens where hash = ${hash} and purpose = 'reset'
        and user_id = ${user.id} and expires > ${Date.now()} returning user_id`);
      if (!token) throw invalidReset();
      await tx.execute(sql`update auth.users set password_hash = ${passwordHash} where id = ${user.id}`);
      await tx.execute(sql`delete from auth.tokens where user_id = ${user.id}`);
      await pgSession(tx, String(user.id), session);
    });
  }
  atomic(db => {
    const row = db.prepare("SELECT user_id FROM tokens WHERE hash = ? AND purpose='reset' AND expires > ?")
      .get(hash, Date.now());
    if (!row) throw invalidReset();
    db.prepare("UPDATE accounts SET password_hash = ? WHERE id = ?").run(passwordHash, row.user_id);
    db.prepare("DELETE FROM tokens WHERE user_id = ?").run(row.user_id);
    sqliteSession(String(row.user_id), session);
  });
}
