-- Apply after 0000_ossd.sql. Existing profiles keep their stored preferences and skip setup.
begin;

-- A template is a reusable snapshot. Neither changing schools nor deleting a course
-- should invalidate a template, or change courses previously created from it.
create table course_templates (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  data jsonb not null check(jsonb_typeof(data) = 'object' and (data->>'id')::uuid = id),
  school text generated always as (data->>'school') stored not null check(length(trim(school)) > 0),
  course_code text generated always as (data->>'code') stored not null check(length(trim(course_code)) > 0),
  course_name text generated always as (data->>'name') stored not null check(length(trim(course_name)) > 0),
  credits numeric generated always as ((data->>'credits')::numeric) stored not null check(credits between 0 and 30),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key(user_id,id)
);
create trigger ossd_set_timestamps before insert or update on course_templates
  for each row execute function ossd_timestamps();
create index course_templates_by_school on course_templates(user_id,school,course_code);
alter table course_templates enable row level security;
alter table course_templates force row level security;
revoke all on course_templates from public,anon,authenticated;
grant select,insert,update,delete on course_templates to ossd_app;
create policy own_records on course_templates for all to ossd_app
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

commit;
