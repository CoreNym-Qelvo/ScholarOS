begin;

-- The binary stays in private storage. Keep extraction and AI results out of /api/state.
create table learning_materials (
  user_id uuid not null,
  course_id uuid not null,
  resource_id uuid not null,
  job_id uuid not null,
  info jsonb not null check (jsonb_typeof(info) = 'object'),
  passages jsonb not null default '[]' check (jsonb_typeof(passages) = 'array'),
  concepts jsonb not null default '[]' check (jsonb_typeof(concepts) = 'array'),
  primary key (user_id,resource_id),
  foreign key (user_id,course_id) references courses(user_id,id) on delete cascade,
  foreign key (user_id,resource_id) references resources(user_id,id) on delete cascade
);
create index learning_by_course on learning_materials(user_id,course_id);

-- Quiz keys, attempts, review schedules and course threads share a revision.
create table learning_courses (
  user_id uuid not null,
  course_id uuid not null,
  revision uuid not null,
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  primary key (user_id,course_id),
  foreign key (user_id,course_id) references courses(user_id,id) on delete cascade
);

do $$
declare t text;
begin
  foreach t in array array['learning_courses','learning_materials'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
    execute format('grant select,insert,update,delete on %I to ossd_app', t);
    execute format('create policy own_records on %I for all to ossd_app
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

create function invalidate_learning_material() returns trigger
language plpgsql set search_path = public as $$
begin
  delete from learning_materials where user_id = old.user_id and resource_id = old.id;
  delete from document_chunks where user_id = old.user_id and resource_id = old.id;
  return new;
end $$;
create trigger invalidate_moved_material after update on resources
  for each row when (old.course_id is distinct from new.course_id)
  execute function invalidate_learning_material();
commit;
