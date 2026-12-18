-- psql only, for a fresh dedicated local database. Supabase provides these objects itself.
\set ON_ERROR_STOP on
begin;
do $$
begin
  if not exists(select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists(select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
end $$;

create schema auth;
create schema storage;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create table auth.users (
  id uuid primary key, email text unique, name text not null,
  password_hash text, created_at bigint not null,
  check (email = lower(email) and email <> ''),
  check ((email is null) = (password_hash is null))
);
create table auth.tokens (
  hash text primary key, user_id uuid not null references auth.users(id) on delete cascade,
  purpose text not null check (purpose in ('session','reset')), expires bigint not null
);
create index tokens_by_user on auth.tokens(user_id);
create index tokens_by_expiry on auth.tokens(expires);
create table auth.attempts (key text primary key, attempts integer not null, expires bigint not null);
create index attempts_by_expiry on auth.attempts(expires);
commit;

\ir 0000_ossd.sql
\ir 0001_course_templates.sql

begin;
-- The login has no direct access to academic records. SET LOCAL ROLE enables the owner policies.
grant ossd_app to ossd_server with inherit false;
grant usage on schema auth to ossd_server;
grant select, insert, update, delete on auth.users, auth.tokens, auth.attempts to ossd_server;
grant select, insert, delete on file_cleanup to ossd_server;
create policy cleanup_worker on file_cleanup to ossd_server using (true) with check (true);
create function auth.queue_mailbox() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.file_cleanup(file_path) values ('mailbox/' || old.id || '.txt') on conflict do nothing;
  return old;
end $$;
revoke all on function auth.queue_mailbox() from public;
create trigger queue_removed_mailbox after delete on auth.users
  for each row execute function auth.queue_mailbox();
commit;
