import { sql } from "drizzle-orm";
import type { User } from "./config";
import { sqliteMode } from "./config";
import { sqlite, withOwner, type Transaction } from "./db";
import { HttpError } from "./http";

export function assertSqliteAdmin(admin: Pick<User, "id">) {
  const row = sqlite().prepare("SELECT role, status FROM user_access WHERE user_id = ?").get(admin.id) as
    { role: string; status: string } | undefined;
  if (!row || row.role !== "admin" || row.status !== "active") {
    throw new HttpError(403, "Administrator access is required.");
  }
}

/** Server-side admin transaction for PostgreSQL; the database re-checks the role. */
export async function withAdmin<T>(
  admin: User, op: (tx: Transaction) => Promise<T>, write = false,
): Promise<T> {
  return withOwner(admin, async tx => {
    const rows = await tx.execute(sql`select ossd_is_admin() as admin`);
    if (rows[0]?.admin !== true) throw new HttpError(403, "Administrator access is required.");
    return op(tx);
  }, write);
}

export async function assertAdmin(admin: User) {
  if (sqliteMode) {
    assertSqliteAdmin(admin);
    return;
  }
  await withAdmin(admin, async () => undefined);
}
