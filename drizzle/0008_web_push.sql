begin;
create table student_push (
  user_id uuid primary key references auth.users(id) on delete cascade,
  subscription text not null,
  last_slot text not null default ''
);
alter table student_push enable row level security;
alter table student_push force row level security;
revoke all on student_push from public, anon, authenticated;
commit;
