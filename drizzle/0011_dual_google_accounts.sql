begin;

-- The personal Google identity belongs to google_identities and is used for
-- sign-in and Calendar. The optional school Workspace identity lives only
-- here (for Classroom) and can be replaced without changing the platform user.
create table google_service_accounts (
  user_id uuid not null references auth.users(id) on delete cascade,
  service text not null check (service in ('calendar','classroom')),
  google_sub text not null check (google_sub <> ''),
  email text not null check (email = lower(email) and email <> ''),
  hosted_domain text,
  connected_at timestamptz not null default now(),
  last_synced_at timestamptz,
  sync_error text,
  primary key (user_id, service)
);

create index google_service_accounts_service on google_service_accounts(service, google_sub);

alter table google_service_accounts enable row level security;
alter table google_service_accounts force row level security;
revoke all on google_service_accounts from public, anon, authenticated;
grant select, insert, update, delete on google_service_accounts to ossd_app;
create policy own_records on google_service_accounts for all to ossd_app
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Google sign-in connects Calendar with the same personal account. Backfill
-- that known identity so the Settings cards can show it without reconnecting.
insert into google_service_accounts(user_id, service, google_sub, email, connected_at)
select g.user_id, 'calendar', g.google_sub, lower(g.email), now()
from google_identities g
join calendar_google_connections c on c.user_id = g.user_id
where c.refresh_token is not null
on conflict (user_id, service) do nothing;

commit;
