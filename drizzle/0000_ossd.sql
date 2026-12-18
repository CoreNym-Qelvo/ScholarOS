-- Apply as the Supabase postgres role. The app always assumes a dedicated, non-login RLS role.
begin;
create schema if not exists extensions;
create extension if not exists vector with schema extensions;

do $$
begin
  if not exists(select 1 from pg_roles where rolname = 'ossd_app') then
    create role ossd_app nologin noinherit nobypassrls;
  end if;
end $$;
grant ossd_app to postgres;
grant usage on schema public, auth, extensions to ossd_app;
grant execute on function auth.uid() to ossd_app;

create table profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null check(jsonb_typeof(data) = 'object'),
  display_name text generated always as (data->>'name') stored,
  avatar_url text generated always as (data->>'avatar') stored,
  timezone text generated always as (data->>'timezone') stored,
  locale text generated always as (data->>'locale') stored,
  created_at timestamptz not null default now()
);

-- Keep Zod-validated entities lossless, with relational columns for queries and constraints.
create function ossd_timestamps() returns trigger
language plpgsql set search_path = public as $$
begin
  new.created_at := (new.data->>'createdAt')::timestamptz;
  new.updated_at := (new.data->>'updatedAt')::timestamptz;
  case tg_table_name
    when 'courses' then
      new.start_date := nullif(new.data->>'startDate','')::date;
      new.end_date := nullif(new.data->>'endDate','')::date;
    when 'assignments' then
      new.due_date := (new.data->>'dueDate')::timestamptz;
      new.submitted_at := (new.data->>'submittedAt')::timestamptz;
    when 'grade_items' then new.graded_at := (new.data->>'gradedAt')::timestamptz;
    when 'study_sessions' then
      new.started_at := (new.data->>'startedAt')::timestamptz;
      new.ended_at := (new.data->>'endedAt')::timestamptz;
    when 'study_plans', 'calendar_events' then
      new.start_at := (new.data->>'startAt')::timestamptz;
      new.end_at := (new.data->>'endAt')::timestamptz;
    else null;
  end case;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['courses','assignments','grade_items','study_sessions','study_plans','resources','notes',
    'calendar_events','graduation_records','ai_conversations','ai_messages','reviews','writing_samples','vocabulary']
  loop
    execute format('create table %I (
      user_id uuid not null references auth.users(id) on delete cascade,
      id uuid not null,
      data jsonb not null check(jsonb_typeof(data) = ''object'' and (data->>''id'')::uuid = id),
      title text generated always as (data->>''title'') stored,
      status text generated always as (data->>''status'') stored,
      created_at timestamptz not null,
      updated_at timestamptz not null,
      primary key(user_id,id)
    )', t);
    execute format('create trigger ossd_set_timestamps before insert or update on %I
      for each row execute function ossd_timestamps()', t);
    if t not in ('courses','graduation_records','ai_messages') then
      execute format('alter table %I
        add column course_id uuid generated always as (nullif(data->>''courseId'','''')::uuid) stored,
        add foreign key (user_id,course_id) references courses(user_id,id) deferrable initially deferred', t);
      execute format('create index on %I(user_id,course_id)', t);
    end if;
  end loop;
end $$;

alter table courses
  add column course_code text generated always as (data->>'code') stored,
  add column course_name text generated always as (data->>'name') stored,
  add column credits numeric generated always as ((data->>'credits')::numeric) stored,
  add column grade_level text generated always as (data->>'gradeLevel') stored,
  add column target_grade numeric generated always as ((data->>'targetGrade')::numeric) stored,
  add column start_date date, add column end_date date;
alter table assignments
  add column description text generated always as (data->>'description') stored,
  add column type text generated always as (data->>'type') stored,
  add column priority text generated always as (data->>'priority') stored,
  add column due_date timestamptz not null, add column submitted_at timestamptz,
  add column max_score numeric generated always as ((data->>'maxScore')::numeric) stored,
  add column obtained_score numeric generated always as ((data->>'score')::numeric) stored,
  add column weight numeric generated always as ((data->>'weight')::numeric) stored,
  add check(max_score > 0 and weight between 0 and 100 and
    (obtained_score between 0 and max_score or (obtained_score is null and status <> 'Graded')));
create index assignments_due on assignments(user_id, due_date);
alter table grade_items
  add column graded_at timestamptz,
  add column score numeric generated always as ((data->>'score')::numeric) stored,
  add column max_score numeric generated always as ((data->>'maxScore')::numeric) stored,
  add column weight numeric generated always as ((data->>'weight')::numeric) stored,
  add check(max_score > 0 and weight between 0 and 100 and
    (score between 0 and max_score or (score is null and status <> 'Graded')));
alter table study_sessions
  add column started_at timestamptz not null, add column ended_at timestamptz,
  add column duration_seconds integer generated always as ((data->>'durationSeconds')::integer) stored,
  add check(duration_seconds >= 0 and (status <> 'Completed' or
    (ended_at is not null and duration_seconds between 1 and ceil(extract(epoch from ended_at - started_at)))));
create unique index one_active_session on study_sessions(user_id) where status <> 'Completed';
alter table study_plans
  add column start_at timestamptz not null, add column end_at timestamptz not null,
  add column description text generated always as (data->>'description') stored, add check(end_at > start_at);
alter table calendar_events
  add column start_at timestamptz not null, add column end_at timestamptz not null,
  add column event_type text generated always as (data->>'type') stored,
  add column description text generated always as (data->>'description') stored, add check(end_at > start_at);
alter table resources
  add column file_path text generated always as (data->>'filePath') stored,
  add column mime_type text generated always as (data->>'mimeType') stored,
  add column file_size bigint generated always as ((data->>'fileSize')::bigint) stored,
  add check(split_part(file_path,'/',1) = user_id::text);

-- A storage outage must not leave deleted resources accessible or lose live file contents.
-- The worker runs as the database owner; the application role cannot queue arbitrary paths.
create table file_cleanup (
  file_path text primary key, created_at timestamptz not null default now()
);
alter table file_cleanup enable row level security;
revoke all on file_cleanup from public,anon,authenticated,ossd_app;
create function ossd_queue_file() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.file_cleanup(file_path) values(old.file_path) on conflict do nothing;
  return old;
end $$;
revoke all on function ossd_queue_file() from public,anon,authenticated,ossd_app;
create trigger queue_removed_file after delete on resources
  for each row execute function ossd_queue_file();

alter table notes add column content jsonb generated always as (data->'content') stored;
alter table ai_messages
  add column conversation_id uuid generated always as ((data->>'conversationId')::uuid) stored,
  add column role text generated always as (data->>'role') stored,
  add column content text generated always as (data->>'content') stored,
  add column model text generated always as (data->>'model') stored,
  add foreign key(user_id,conversation_id) references ai_conversations(user_id,id) on delete cascade;
create index messages_by_conversation on ai_messages(user_id,conversation_id,created_at);

create table graduation_rules (
  id text primary key, jurisdiction text not null, rule_version text not null, pathway text not null,
  effective_from date not null, effective_to date, source_url text not null,
  requirements jsonb not null check(jsonb_typeof(requirements) = 'object')
);
alter table graduation_rules enable row level security;
revoke all on graduation_rules from public, anon, authenticated;
grant select on graduation_rules to ossd_app;
create policy read_rules on graduation_rules for select to ossd_app using (auth.uid() is not null);
alter table graduation_records
  add column rule_id text generated always as (data->>'ruleId') stored,
  add column requirement_key text generated always as (data->>'requirementKey') stored,
  add column verified boolean generated always as ((data->>'verified')::boolean) stored,
  add column notes text generated always as (data->>'notes') stored,
  add unique(user_id,rule_id,requirement_key);

create table document_chunks (
  user_id uuid not null, resource_id uuid not null, chunk_index integer not null,
  source text not null, content text not null, embedding extensions.vector(1536) not null,
  primary key(user_id,resource_id,chunk_index),
  foreign key(user_id,resource_id) references resources(user_id,id) on delete cascade
);
create table study_activities (
  id uuid default gen_random_uuid() primary key, user_id uuid not null references auth.users(id) on delete cascade,
  source_id uuid not null, course_id uuid, activity_type text not null,
  title text not null, activity_date date not null, occurred_at timestamptz not null,
  duration_seconds integer not null default 0 check(duration_seconds >= 0),
  contribution_value integer not null default 1 check(contribution_value = 1),
  created_at timestamptz not null default now(),
  unique(user_id,activity_type,source_id),
  check(activity_type in ('study_session','assignment_completed','quiz_completed','note_created','review_completed'))
);
create index activities_date on study_activities(user_id,activity_date);
create table audit_log (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  action text not null, created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['profiles','courses','assignments','grade_items','study_sessions','study_plans','resources',
    'notes','calendar_events','graduation_records','ai_conversations','ai_messages','reviews','writing_samples',
    'vocabulary','document_chunks','study_activities','audit_log']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
    execute format('grant select,insert,update,delete on %I to ossd_app', t);
    execute format('create policy own_records on %I for all to ossd_app
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;
revoke update,delete on audit_log from ossd_app;

-- Views recompute at read time, so deletions and timezone changes cannot leave stale totals.
create view daily_contributions with (security_invoker = true) as
select user_id, activity_date, sum(duration_seconds)/60.0 as study_minutes,
  count(*) filter(where activity_type = 'study_session') as session_count,
  count(*) filter(where activity_type = 'assignment_completed') as assignments_completed,
  count(*) filter(where activity_type = 'quiz_completed') as quizzes_completed,
  count(*) filter(where activity_type = 'note_created') as notes_created,
  count(*) filter(where activity_type = 'review_completed') as reviews_completed,
  sum(contribution_value) as contribution_count
from study_activities group by user_id,activity_date;
create view notifications with (security_invoker = true) as
select a.user_id, a.id, a.title, a.due_date, a.type,
  (p.data->'readNotifications') ? (a.id::text || ':' || d.day::text) as is_read
from assignments a join profiles p using(user_id)
cross join lateral (select (now() at time zone p.timezone)::date as day) d
where a.status not in ('Submitted','Graded') and (p.data->>'reminders')::boolean
  and (a.due_date at time zone p.timezone)::date - d.day in (0,1,3);
revoke all on daily_contributions,notifications from public,anon,authenticated;
grant select on daily_contributions,notifications to ossd_app;

-- Only the server's storage client accesses the bucket. No client write or read policy.
insert into storage.buckets(id, name, public, file_size_limit)
  values('ossd-materials', 'ossd-materials', false, 20971520)
  on conflict(id) do update set public = false, file_size_limit = excluded.file_size_limit;
commit;
