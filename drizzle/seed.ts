import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import { defaults } from "../src/server/rules";

async function seed() {
  if (!process.env.DATABASE_URL) throw new Error("Configure DATABASE_URL first.");
  const client = postgres(process.env.DATABASE_URL, { max: 1, prepare: false });
  try {
    const values = defaults.map(rule => sql`(
      ${rule.id}, ${rule.jurisdiction}, ${rule.version}, ${rule.pathway},
      ${rule.effectiveFrom}, ${rule.effectiveTo}, ${rule.source}, ${JSON.stringify(rule)}::jsonb
    )`);
    await drizzle(client).execute(sql`
      insert into graduation_rules(id,jurisdiction,rule_version,pathway,effective_from,effective_to,source_url,requirements)
      values ${sql.join(values, sql`, `)}
      on conflict(id) do update set jurisdiction = excluded.jurisdiction, rule_version = excluded.rule_version,
        pathway = excluded.pathway, effective_from = excluded.effective_from, effective_to = excluded.effective_to,
        source_url = excluded.source_url, requirements = excluded.requirements`);
  } finally {
    await client.end();
  }
}

seed().catch(error => {
  console.error("Could not seed graduation rules.", error instanceof Error ? error.name : "Database error");
  process.exitCode = 1;
});
