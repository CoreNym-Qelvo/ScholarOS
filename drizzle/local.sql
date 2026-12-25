-- psql only, for a fresh dedicated local database. Supabase provides these objects itself.
-- Kept as the single-file manual equivalent of the steps run by scripts/dev-setup.ts:
-- local bootstrap, numbered migrations, then local grants/triggers. The managed
-- setup tracks applied migrations in public.ossd_schema_migrations.
\set ON_ERROR_STOP on
\ir local-bootstrap.sql
\ir 0000_ossd.sql
\ir 0001_course_templates.sql
\ir 0002_ai_learning.sql
\ir 0003_gradepilot.sql
\ir 0004_admin_ai.sql
\ir 0005_smart_calendar.sql
\ir 0006_google_calendar_sync.sql
\ir 0007_google_login.sql
\ir 0008_web_push.sql
\ir 0009_mobile_sync.sql
\ir 0010_assessment_sources.sql
\ir 0011_dual_google_accounts.sql
\ir local-grants.sql
