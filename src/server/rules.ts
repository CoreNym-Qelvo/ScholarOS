import { sql } from "drizzle-orm";
import { z } from "zod";
import source from "@/lib/rules.json";
import { sqliteMode, type User } from "./config";
import { withOwner } from "./db";

const schema = z.object({
  id: z.string().min(1), jurisdiction: z.string().min(1), version: z.string().min(1),
  pathway: z.string().min(1), effectiveFrom: z.iso.date(), effectiveTo: z.iso.date().nullable(),
  requiredCredits: z.number().positive(), electives: z.number().nonnegative(),
  groups: z.array(z.object({ name: z.string().min(1), credits: z.number().positive() })),
  other: z.array(z.string().min(1)), source: z.url({ protocol: /^https$/ }),
});
export const defaults = z.array(schema).parse(source);

export async function getRules(user: User) {
  if (sqliteMode) return defaults;
  const records = await withOwner(user, async tx =>
    tx.execute(sql`select requirements from graduation_rules order by effective_from desc`));
  return records.length ? records.map(r => schema.parse(r.requirements)) : defaults;
}
