import { jsonb, pgTable, primaryKey, uuid } from "drizzle-orm/pg-core";
import type { Collection } from "@/lib/model";

export const tableNames = {
  courses: "courses", courseTemplates: "course_templates", assignments: "assignments", grades: "grade_items",
  calendar: "calendar_events",
  sessions: "study_sessions", plans: "study_plans", resources: "resources", notes: "notes",
  words: "vocabulary", reviews: "reviews", writing: "writing_samples", graduation: "graduation_records",
  conversations: "ai_conversations", messages: "ai_messages",
} as const satisfies Record<Collection, string>;

// SQL migrations add typed projections, secondary indexes and RLS to these write models.
function records(name: string) {
  return pgTable(name, {
    userId: uuid("user_id").notNull(), id: uuid("id").notNull(), data: jsonb("data").notNull(),
  }, t => [primaryKey({ columns: [t.userId, t.id] })]);
}

export const profiles = pgTable("profiles", {
  userId: uuid("user_id").primaryKey(), data: jsonb("data").notNull(),
});

export const tables = Object.fromEntries(Object.entries(tableNames).map(([key, name]) =>
  [key, records(name)]
)) as Record<Collection, ReturnType<typeof records>>;
