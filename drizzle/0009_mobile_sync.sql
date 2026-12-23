begin;
create table mobile_private (
  user_id uuid not null references auth.users(id) on delete cascade,
  slot text not null, payload text not null, expires bigint not null,
  primary key(user_id,slot)
);
create index mobile_expiry on mobile_private(expires);
alter table mobile_private enable row level security;
alter table mobile_private force row level security;
revoke all on mobile_private from public, anon, authenticated;
commit;
