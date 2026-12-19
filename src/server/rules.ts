import { sql } from "drizzle-orm";
import { z } from "zod";
import source from "@/lib/rules.json";
import { graduationRuleSchema } from "@/lib/graduation-policy";
import { sqliteMode, type User } from "./config";
import { withOwner } from "./db";

export const defaults = z.array(graduationRuleSchema).parse(source);

export async function getRules(user: User) {
  if (sqliteMode) return defaults;
  const records = await withOwner(user, async tx =>
    tx.execute(sql`select requirements from graduation_rules order by effective_from desc`));
  return records.length ? records.map(r => graduationRuleSchema.parse(r.requirements)) : defaults;
}
