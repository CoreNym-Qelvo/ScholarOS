begin;

alter table ai_task_routes drop constraint ai_task_routes_task_check;
alter table ai_task_routes add constraint ai_task_routes_task_check check (task in (
  'general_chat','course_analysis','vision_ocr','translation','quiz_generation','grade_analysis',
  'study_planning','embedding','image_generation','image_edit'
));

create table calendar_google_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  refresh_token text,
  calendar_id text,
  synced_at timestamptz,
  lease_id uuid,
  lease_until timestamptz
);

alter table calendar_google_connections enable row level security;
alter table calendar_google_connections force row level security;
revoke all on calendar_google_connections from public, anon, authenticated;
grant select, insert, update on calendar_google_connections to ossd_app;
create policy own_records on calendar_google_connections for all to ossd_app
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create table calendar_reminder_receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  source_kind text not null,
  source_id uuid not null,
  starts_at timestamptz not null,
  lead_minutes integer not null,
  primary key (user_id, source_kind, source_id, starts_at, lead_minutes)
);
create index calendar_reminder_receipts_expiry on calendar_reminder_receipts(starts_at);

alter table calendar_reminder_receipts enable row level security;
revoke all on calendar_reminder_receipts from public, anon, authenticated;

create index calendar_reminder_assignment_due on assignments(due_date) where status in ('Not Started','In Progress');
create index calendar_reminder_event_start on calendar_events(start_at);
create index calendar_reminder_plan_start on study_plans(start_at) where status = 'Not Started';

-- Execute is granted only to the trusted job role. OSSd app sessions cannot enumerate recipients.
create function ossd_calendar_reminder_candidates(run_at timestamptz, local_recipients text[])
returns table (
  user_id uuid, source_kind text, source_id uuid, starts_at text, lead_minutes integer,
  title text, timezone text, locale text, email text
)
language sql stable security definer set search_path = '' as $$
  with upcoming as (
    select a.user_id, 'assignment'::text as kind, a.id, a.title, a.due_date as starts_at
    from public.assignments a
    where a.status in ('Not Started','In Progress') and a.due_date > run_at and a.due_date <= run_at + interval '24 hours'
    union all
    select e.user_id, 'calendar', e.id, e.title, e.start_at
    from public.calendar_events e
    where e.start_at > run_at and e.start_at <= run_at + interval '24 hours'
    union all
    select p.user_id, 'plan', p.id, p.title, p.start_at
    from public.study_plans p
    where p.status = 'Not Started' and p.data->>'type' <> 'Weekly Goal'
      and p.start_at > run_at and p.start_at <= run_at + interval '24 hours'
  )
  select e.user_id, e.kind, e.id, e.starts_at::text, lead.minutes, e.title,
    p.data->>'timezone', p.data->>'locale', u.email::text
  from upcoming e
  join public.profiles p using(user_id)
  join public.user_access access using(user_id)
  join auth.users u on u.id = e.user_id
  cross join lateral (
    select case p.data->>'emailReminderMinutes' when '15' then 15 when '60' then 60 else 1440 end as minutes
  ) lead
  where p.data->'emailReminders' = 'true'::jsonb and access.status = 'active'
    and u.email <> '' and (
      (to_jsonb(u) ? 'password_hash' and lower(u.email) = any(local_recipients)) or
      to_jsonb(u)->>'email_confirmed_at' is not null
    )
    and e.starts_at <= run_at + make_interval(mins => lead.minutes)
    and not exists (
      select 1 from public.calendar_reminder_receipts r
      where (r.user_id, r.source_kind, r.source_id, r.starts_at, r.lead_minutes) =
        (e.user_id, e.kind, e.id, e.starts_at, lead.minutes)
    )
  order by e.starts_at, e.user_id, e.kind, e.id
  limit 30
$$;

revoke all on function ossd_calendar_reminder_candidates(timestamptz, text[]) from public, anon, authenticated;

commit;
