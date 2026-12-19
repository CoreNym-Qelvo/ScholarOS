begin;

create table google_identities (
  user_id uuid primary key references auth.users(id) on delete cascade,
  google_sub text not null unique,
  email text not null check (email = lower(email) and email <> '')
);

alter table google_identities enable row level security;
alter table google_identities force row level security;

-- Local auth stores password hashes on auth.users. Hosted Supabase does not, so
-- this credential check is updated only when that local column exists.
do $$
declare constraint_name text;
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'auth' and table_name = 'users' and column_name = 'password_hash'
  ) then
    for constraint_name in
      select con.conname
      from pg_constraint con
      where con.conrelid = 'auth.users'::regclass and con.contype = 'c'
        and pg_get_constraintdef(con.oid) like '%password_hash%'
    loop
      execute format('alter table auth.users drop constraint %I', constraint_name);
    end loop;
    alter table auth.users add constraint auth_users_credentials check (
      (email is null and password_hash is null) or email is not null
    );
  end if;
end $$;

commit;
