-- GradePilot: course assessments, student-entered university goals, audit history
-- and AI analysis reports. Existing courses/grade_items/assignments and the
-- AI Learning/Quiz Center tables stay the source of truth for those modules.
begin;

create table grade_assessments (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 180),
  type text not null check (type in ('assignment','quiz','test','midterm','final','project','presentation','other')),
  status text not null check (status in ('graded','pending','upcoming')),
  score double precision,
  max_score double precision not null check (max_score > 0 and max_score <= 10000000),
  weight double precision not null default 0 check (weight >= 0 and weight <= 100),
  assessment_date text,
  notes text not null default '' check (char_length(notes) <= 4000),
  source text not null default 'manual' check (source in ('manual','assignment','grade','quiz_center')),
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (assessment_date is null or assessment_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  check (
    (status = 'graded' and score is not null and score >= 0 and score <= max_score)
    or (status <> 'graded' and score is null)
  ),
  check ((source = 'manual' and source_id is null) or (source <> 'manual' and source_id is not null)),
  check (source_id is null or char_length(source_id) <= 200),
  foreign key (user_id, course_id) references courses(user_id, id) on delete cascade
);
create index grade_assessments_by_course on grade_assessments(user_id, course_id, assessment_date, created_at);
create index grade_assessments_by_type on grade_assessments(user_id, course_id, type);
-- A source record can be synced into GradePilot at most once. Manual rows have
-- source_id IS NULL and are covered by the primary key only.
create unique index grade_assessments_source_unique on grade_assessments(user_id, source, source_id)
  where source_id is not null;

create table grade_targets (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  university_name text not null check (char_length(btrim(university_name)) between 1 and 160),
  program text not null check (char_length(btrim(program)) between 1 and 160),
  target_average double precision not null check (target_average >= 0 and target_average <= 100),
  target_course_ids jsonb not null default '[]'::jsonb check (jsonb_typeof(target_course_ids) = 'array'),
  application_year integer check (application_year is null or (application_year >= 2000 and application_year <= 2100)),
  notes text not null default '' check (char_length(notes) <= 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index grade_targets_by_user on grade_targets(user_id, created_at desc);

create table grade_history (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id uuid not null,
  assessment_id uuid not null,
  event text not null check (event in ('created','updated','deleted','synced','sync_updated')),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now(),
  foreign key (user_id, course_id) references courses(user_id, id) on delete cascade
);
create index grade_history_by_course on grade_history(user_id, course_id, created_at desc);
create index grade_history_by_user on grade_history(user_id, created_at desc);

create table grade_analysis_reports (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  scope_course_id uuid,
  title text not null check (char_length(title) between 1 and 200),
  model text not null check (char_length(model) between 1 and 160),
  locale text not null check (locale in ('en','zh')),
  prompt_version text not null default 'gradepilot-v1' check (char_length(prompt_version) between 1 and 80),
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  created_at timestamptz not null default now(),
  foreign key (user_id, scope_course_id) references courses(user_id, id) on delete cascade
);
create index grade_analysis_reports_by_user on grade_analysis_reports(user_id, created_at desc);
create index grade_analysis_reports_by_course on grade_analysis_reports(user_id, scope_course_id, created_at desc);

-- Remove a deleted course from every student goal in the same workspace. The
-- caller must be the authenticated owner; cascades from account deletion skip
-- this UPDATE because the goal rows are already removed by their FK.
create or replace function cleanup_gradepilot_target_courses() returns trigger language plpgsql as $$
begin
  update grade_targets
    set target_course_ids = coalesce((
      select jsonb_agg(value) from jsonb_array_elements(target_course_ids) value
      where value #>> '{}' <> old.id::text
    ), '[]'::jsonb),
    updated_at = now()
  where user_id = old.user_id
    and target_course_ids @> jsonb_build_array(old.id::text);
  return old;
end $$;
create trigger cleanup_gradepilot_target_courses after delete on courses for each row
  when (current_setting('request.jwt.claim.sub', true) = old.user_id::text)
  execute function cleanup_gradepilot_target_courses();

alter table grade_assessments enable row level security;
alter table grade_assessments force row level security;
revoke all on grade_assessments from public, anon, authenticated;
grant select, insert, update, delete on grade_assessments to ossd_app;
create policy own_records on grade_assessments for all to ossd_app
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

alter table grade_targets enable row level security;
alter table grade_targets force row level security;
revoke all on grade_targets from public, anon, authenticated;
grant select, insert, update, delete on grade_targets to ossd_app;
create policy own_records on grade_targets for all to ossd_app
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- The API never updates or deletes history/reports, but ordinary DML grants keep
-- owner-scoped cascades working under the application role, as in the other
-- owner-scoped tables.
alter table grade_history enable row level security;
alter table grade_history force row level security;
revoke all on grade_history from public, anon, authenticated;
grant select, insert, update, delete on grade_history to ossd_app;
create policy own_records on grade_history for all to ossd_app
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

alter table grade_analysis_reports enable row level security;
alter table grade_analysis_reports force row level security;
revoke all on grade_analysis_reports from public, anon, authenticated;
grant select, insert, update, delete on grade_analysis_reports to ossd_app;
create policy own_records on grade_analysis_reports for all to ossd_app
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

commit;
