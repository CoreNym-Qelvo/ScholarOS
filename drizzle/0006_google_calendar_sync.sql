begin;

alter table calendar_google_connections
  add column event_state jsonb not null default '{}'::jsonb,
  add column last_attempt_at timestamptz,
  add column sync_error text;

create index calendar_google_due on calendar_google_connections(last_attempt_at)
  where refresh_token is not null;

-- The job can discover active workspace IDs without reading any credentials.
create function ossd_google_calendar_due()
returns table(user_id uuid)
language sql stable security definer set search_path = '' as $$
  select g.user_id
  from public.calendar_google_connections g
  join public.user_access a using(user_id)
  where a.status = 'active' and g.refresh_token is not null
    and coalesce(g.sync_error, '') not in ('reauth','calendar-missing')
    and (g.last_attempt_at is null or g.last_attempt_at <= now() - interval '55 seconds')
    and (g.lease_until is null or g.lease_until < now())
  order by g.last_attempt_at nulls first, g.user_id
  limit 12
$$;

revoke all on function ossd_google_calendar_due() from public, anon, authenticated;

commit;
