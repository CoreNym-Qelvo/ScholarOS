-- Local-development compatibility layer for the Supabase objects the schema expects.
-- Supabase provides auth, storage and the anon/authenticated roles itself. This
-- file is only applied to a new, project-managed local PostgreSQL database.
-- It is safe to run more than once; nothing already in the database is removed.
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

create schema if not exists auth;
create schema if not exists storage;

create table if not exists storage.buckets(
  id text primary key,
  name text,
  public boolean,
  file_size_limit bigint
);

create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

create table if not exists auth.users (
  id uuid primary key,
  email text unique,
  name text not null,
  password_hash text,
  created_at bigint not null,
  check (email = lower(email) and email <> ''),
  check ((email is null and password_hash is null) or email is not null)
);

create table if not exists auth.tokens (
  hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  purpose text not null check (purpose in ('session','reset')),
  expires bigint not null
);

create index if not exists tokens_by_user on auth.tokens(user_id);
create index if not exists tokens_by_expiry on auth.tokens(expires);

create table if not exists auth.attempts (
  key text primary key,
  attempts integer not null,
  expires bigint not null
);

create index if not exists attempts_by_expiry on auth.attempts(expires);

commit;
