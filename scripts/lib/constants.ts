// Shared constants for the zero-configuration development environment.

export const PRODUCT = "OSSD Hub";
export const MIN_NODE_VERSION = "22.16.0";

// Local PostgreSQL roles and databases use the same names as the existing managed setup.
export const LOCAL_DATABASE = "ossd_hub";
export const LOCAL_APP_USER = "ossd_server";
export const LOCAL_RLS_ROLE = "ossd_app";
export const LOCAL_ADMIN_USER = "postgres";
export const LOCAL_ADMIN_DATABASE = "postgres";

export const MIGRATION_TRACKER = "ossd_schema_migrations";
export const MIGRATION_LOCK_ID = "761122334455667788";

// Marker lines for the block in .env.local that this tool owns.
export const ENV_BLOCK_START = "# >>> OSSD Hub local development (managed automatically; do not commit) >>>";
export const ENV_BLOCK_END = "# <<< OSSD Hub local development <<<";
export const MANAGED_ENV_KEYS = [
  "OSSD_LOCAL_POSTGRES",
  "OSSD_PG_AUTOSTART",
  "OSSD_PG_ENGINE",
  "DATABASE_URL",
] as const;

export const HOSTED_SUPABASE_KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;

export const DOCKER_COMPOSE_PROJECT = "ossd-hub-local";
export const DOCKER_IMAGE = "pgvector/pgvector:0.8.7-pg18";
export const DOCKER_COMPOSE_FILE = "docker-compose.yml";

// Pinned, official pg0 release (https://github.com/hindsightai/pg0). The embedded
// runtime bundles PostgreSQL 18.7 with pgvector, so no compiler, package
// manager, administrator account or Docker daemon is required for the native path.
export const PG0_VERSION = "0.18.1";
export const PG0_INSTANCE = "ossd-hub";

export type Pg0Asset = {
  name: string;
  url: string;
  sha256: string;
  size: number;
};

const pg0Base = `https://github.com/hindsightai/pg0/releases/download/v${PG0_VERSION}`;
const pg0Asset = (name: string, sha256: string, size: number): Pg0Asset => ({
  name,
  url: `${pg0Base}/${name}`,
  sha256,
  size,
});

// SHA-256 digests are the ones published with the GitHub release assets.
export const PG0_ASSETS = {
  "win32-x64": pg0Asset("pg0-windows-x86_64.exe", "a31cdd3eeaeb6a877b06aa264b304d3074dc93e352ae49a3bd1b01ab04b60510", 57_932_288),
  "darwin-arm64": pg0Asset("pg0-darwin-aarch64", "c0d933ff67a53132f94a3bf9eca796111adfb6c1bb3c11251ff35469b2305003", 36_767_600),
  "darwin-x64": pg0Asset("pg0-darwin-x86_64", "4ca5a99a6251a281dbb2b625d798f2ce29b5468a308de24dcac054df04f1b036", 37_719_776),
  "linux-x64-gnu": pg0Asset("pg0-linux-x86_64-gnu", "bdcad70fc450c1c09157fa019a7f0a80279dc17c0a4ef2423b30108865e202d8", 42_134_296),
  "linux-arm64-gnu": pg0Asset("pg0-linux-aarch64-gnu", "2feddcd4f38860af1729c9aeaf9acf67e794c91e9d32712e60366dc90a320b18", 40_708_960),
  "linux-x64-musl": pg0Asset("pg0-linux-x86_64-musl", "c9179176bdb2c976f3a35b7142abbff987efb6c88de7ab107af812f4ee54393a", 40_627_048),
  "linux-arm64-musl": pg0Asset("pg0-linux-aarch64-musl", "4142dc137a9a9e4978fef3db7d649088e76282ba399f55f0737d6097becdb965", 39_463_216),
} as const satisfies Record<string, Pg0Asset>;

export type Pg0AssetKey = keyof typeof PG0_ASSETS;

export const REQUIRED_TABLES = [
  "profiles",
  "courses",
  "assignments",
  "grade_items",
  "study_sessions",
  "study_plans",
  "resources",
  "notes",
  "calendar_events",
  "graduation_records",
  "ai_conversations",
  "ai_messages",
  "reviews",
  "writing_samples",
  "vocabulary",
  "file_cleanup",
  "graduation_rules",
  "document_chunks",
  "study_activities",
  "audit_log",
  "course_templates",
  "learning_materials",
  "learning_courses",
  "grade_assessments",
  "grade_targets",
  "grade_history",
  "grade_analysis_reports",
  "user_access",
  "ai_providers",
  "ai_model_configs",
  "ai_task_routes",
  "ai_usage_logs",
  "admin_audit_logs",
  "system_settings",
  "document_embeddings",
] as const;

// Tables protected by ENABLE + FORCE ROW LEVEL SECURITY. The two remaining
// tables in 0000_ossd.sql (file_cleanup and graduation_rules) enable RLS
// without forcing it.
export const FORCED_RLS_TABLES = [
  "profiles",
  "courses",
  "assignments",
  "grade_items",
  "study_sessions",
  "study_plans",
  "resources",
  "notes",
  "calendar_events",
  "graduation_records",
  "ai_conversations",
  "ai_messages",
  "reviews",
  "writing_samples",
  "vocabulary",
  "document_chunks",
  "study_activities",
  "audit_log",
  "course_templates",
  "learning_materials",
  "learning_courses",
  "grade_assessments",
  "grade_targets",
  "grade_history",
  "grade_analysis_reports",
  "user_access",
  "ai_providers",
  "ai_model_configs",
  "ai_task_routes",
  "ai_usage_logs",
  "admin_audit_logs",
  "system_settings",
  "document_embeddings",
] as const;

export const RLS_ENABLED_TABLES = [...FORCED_RLS_TABLES, "file_cleanup", "graduation_rules"] as const;

export const TABLE_POLICIES: Record<string, string> = {
  ...Object.fromEntries(FORCED_RLS_TABLES.map(table => [table, "own_records"])),
  file_cleanup: "cleanup_worker",
  graduation_rules: "read_rules",
  user_access: "own_read",
  ai_providers: "admin_all",
  ai_model_configs: "admin_all",
  ai_task_routes: "admin_all",
  ai_usage_logs: "admin_usage_read",
  admin_audit_logs: "admin_all",
  system_settings: "admin_all",
};

export const REQUIRED_INDEXES = [
  "assignments_due",
  "one_active_session",
  "activities_date",
  "messages_by_conversation",
  "course_templates_by_school",
  "learning_by_course",
  "grade_assessments_by_course",
  "grade_assessments_by_type",
  "grade_assessments_source_unique",
  "grade_targets_by_user",
  "grade_history_by_course",
  "grade_history_by_user",
  "grade_analysis_reports_by_user",
  "grade_analysis_reports_by_course",
  "user_access_role_status",
  "user_access_last_active",
  "ai_model_configs_one_default",
  "ai_model_configs_by_provider",
  "ai_usage_by_time",
  "ai_usage_by_user",
  "ai_usage_by_provider",
  "ai_usage_by_model",
  "ai_usage_by_task",
  "ai_usage_by_status",
  "admin_audit_by_time",
  "admin_audit_by_actor",
  "admin_audit_by_action",
  "document_embeddings_by_resource",
] as const;

export const REQUIRED_AUTH_TABLES = ["auth.users", "auth.tokens", "auth.attempts", "storage.buckets"] as const;
