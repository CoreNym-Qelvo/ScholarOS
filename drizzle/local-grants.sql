-- Local-development grants and triggers that mirror what Supabase's managed
-- services normally provide. Applied after the numbered Drizzle migrations.
-- Safe to run more than once.
begin;

-- The login has no direct access to academic records. SET LOCAL ROLE enables the owner policies.
grant ossd_app to ossd_server with inherit false;
grant select, insert, update, delete on student_push to ossd_server;
drop policy if exists push_worker on student_push;
create policy push_worker on student_push to ossd_server using (true) with check (true);
grant usage on schema auth to ossd_server;
grant select, insert, update, delete on auth.users, auth.tokens, auth.attempts to ossd_server;
-- Google sign-in runs before a workspace role is selected. Only the local
-- auth service can look up identities and link a verified account email.
grant select, insert, update on google_identities to ossd_server;
drop policy if exists google_identity_lookup on google_identities;
create policy google_identity_lookup on google_identities for select to ossd_server using (true);
drop policy if exists google_identity_link on google_identities;
create policy google_identity_link on google_identities for insert to ossd_server
  with check (exists (select 1 from auth.users u
    where u.id = google_identities.user_id and u.email = google_identities.email));
drop policy if exists google_identity_relink on google_identities;
create policy google_identity_relink on google_identities for update to ossd_server
  using (true) with check (exists (select 1 from auth.users u
    where u.id = google_identities.user_id and u.email = google_identities.email));
grant select, insert, delete on file_cleanup to ossd_server;
grant select, insert, delete on calendar_reminder_receipts to ossd_server;
grant execute on function ossd_calendar_reminder_candidates(timestamptz, text[]) to ossd_server;
grant execute on function ossd_google_calendar_due() to ossd_server;

drop policy if exists reminder_worker on calendar_reminder_receipts;
create policy reminder_worker on calendar_reminder_receipts to ossd_server using (true) with check (true);

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'file_cleanup' and policyname = 'cleanup_worker'
  ) then
    create policy cleanup_worker on file_cleanup to ossd_server using (true) with check (true);
  end if;
end $$;

create or replace function auth.queue_mailbox() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.file_cleanup(file_path) values ('mailbox/' || old.id || '.txt') on conflict do nothing;
  return old;
end $$;
revoke all on function auth.queue_mailbox() from public;

do $$
begin
  if not exists (
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where t.tgname = 'queue_removed_mailbox' and c.relname = 'users' and n.nspname = 'auth'
  ) then
    create trigger queue_removed_mailbox after delete on auth.users
      for each row execute function auth.queue_mailbox();
  end if;
end $$;

grant select, insert, update, delete on mobile_private to ossd_server;
drop policy if exists mobile_worker on mobile_private;
create policy mobile_worker on mobile_private to ossd_server using (true) with check (true);

commit;
