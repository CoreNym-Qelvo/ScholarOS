-- Admin panel, role/account status, AI provider configuration, task routing,
-- usage accounting and audit logs. All outbound provider configuration is
-- server-only; API keys are stored as AES-256-GCM ciphertext by the server.
begin;

-- ---------------------------------------------------------------------------
-- Account access (role + disabled status), independent from user-editable profiles.
-- ---------------------------------------------------------------------------
create table user_access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'user' check (role in ('user','admin')),
  status text not null default 'active' check (status in ('active','disabled')),
  last_active_at timestamptz,
  disabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index user_access_role_status on user_access(role, status);
create index user_access_last_active on user_access(last_active_at desc);

-- The helper is SECURITY DEFINER so policies on user_access itself, and
-- policies that reference it, cannot recurse through RLS.
create function ossd_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from user_access
    where user_id = auth.uid() and role = 'admin' and status = 'active'
  )
$$;
revoke all on function ossd_is_admin() from public;
grant execute on function ossd_is_admin() to ossd_app;

-- First-admin bootstrap is invoked by the server only after the authenticated
-- email matches the server-side OSSD_ADMIN_EMAILS allow-list. The last active
-- administrator can never be removed through the admin API.
create function ossd_bootstrap_admin() returns boolean
language plpgsql security definer set search_path = public as $$
declare
  admin_email text;
begin
  if auth.uid() is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('ossd-bootstrap-admin', 0));
  if exists (select 1 from user_access where role = 'admin' and status = 'active') then
    return false;
  end if;
  select email into admin_email from auth.users where id = auth.uid();
  insert into user_access(user_id, role, status, updated_at)
  values (auth.uid(), 'admin', 'active', now())
  on conflict (user_id) do update set role = 'admin', status = 'active', disabled_at = null, updated_at = now();
  insert into admin_audit_logs(id, admin_user_id, admin_email, action, target_type, target_id, metadata)
  values (gen_random_uuid(), auth.uid(), coalesce(admin_email, ''), 'admin.bootstrap', 'user', auth.uid()::text,
    jsonb_build_object('source', 'environment'));
  return true;
end $$;
revoke all on function ossd_bootstrap_admin() from public;
grant execute on function ossd_bootstrap_admin() to ossd_app;

create function ossd_touch_activity() returns void
language sql security definer set search_path = public as $$
  update user_access
    set last_active_at = now(), updated_at = now()
  where user_id = auth.uid() and status = 'active'
    and (last_active_at is null or last_active_at < now() - interval '1 minute')
$$;
revoke all on function ossd_touch_activity() from public;
grant execute on function ossd_touch_activity() to ossd_app;

alter table user_access enable row level security;
alter table user_access force row level security;
revoke all on user_access from public, anon, authenticated;
grant select, insert, update, delete on user_access to ossd_app;
create policy own_read on user_access for select to ossd_app using (user_id = (select auth.uid()));
create policy own_insert on user_access for insert to ossd_app
  with check (user_id = (select auth.uid()) and role = 'user' and status = 'active');
create policy admin_all on user_access for all to ossd_app
  using (ossd_is_admin()) with check (ossd_is_admin());

-- ---------------------------------------------------------------------------
-- Existing owner-scoped tables: administrators get limited read-only aggregates.
-- Private files, notes, AI conversations/messages, grade data and learning bodies
-- deliberately get no admin policy.
-- ---------------------------------------------------------------------------
create policy admin_read_profiles on profiles for select to ossd_app using (ossd_is_admin());
create policy admin_read_courses on courses for select to ossd_app using (ossd_is_admin());
create policy admin_read_assignments on assignments for select to ossd_app using (ossd_is_admin());
create policy admin_read_activities on study_activities for select to ossd_app using (ossd_is_admin());

-- ---------------------------------------------------------------------------
-- AI provider configuration (exactly one configurable provider per type).
-- ---------------------------------------------------------------------------
create table ai_providers (
  id uuid primary key,
  provider_type text not null unique check (provider_type in ('main_ai','embedding','image_generation')),
  provider_name text not null check (char_length(btrim(provider_name)) between 1 and 160),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 160),
  base_url text not null check (char_length(base_url) <= 2048),
  api_format text not null check (api_format in ('openai_compatible','custom_openai_compatible','custom_adapter')),
  model_name text not null check (char_length(btrim(model_name)) between 1 and 200),
  encrypted_api_key text,
  api_key_last4 text check (api_key_last4 is null or char_length(api_key_last4) <= 8),
  endpoint_config jsonb not null default '{}'::jsonb check (jsonb_typeof(endpoint_config) = 'object'),
  additional_config jsonb not null default '{}'::jsonb check (jsonb_typeof(additional_config) = 'object'),
  capabilities jsonb not null default '[]'::jsonb check (jsonb_typeof(capabilities) = 'array'),
  enabled boolean not null default false,
  timeout_ms integer not null default 60000 check (timeout_ms between 1000 and 300000),
  last_test jsonb check (last_test is null or jsonb_typeof(last_test) = 'object'),
  last_test_at timestamptz,
  last_test_ok boolean,
  last_error text check (last_error is null or char_length(last_error) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table ai_model_configs (
  id uuid primary key,
  provider_id uuid not null references ai_providers(id) on delete cascade,
  model_name text not null check (char_length(btrim(model_name)) between 1 and 200),
  display_name text not null default '' check (char_length(display_name) <= 200),
  capabilities jsonb not null default '[]'::jsonb check (jsonb_typeof(capabilities) = 'array'),
  is_default boolean not null default false,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider_id, model_name),
  unique (provider_id, id)
);
create unique index ai_model_configs_one_default on ai_model_configs(provider_id) where is_default;
create index ai_model_configs_by_provider on ai_model_configs(provider_id, model_name);

create table ai_task_routes (
  task text primary key check (task in (
    'general_chat','course_analysis','vision_ocr','translation','quiz_generation','grade_analysis',
    'embedding','image_generation','image_edit'
  )),
  provider_id uuid not null,
  model_config_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (provider_id, model_config_id) references ai_model_configs(provider_id, id) on delete cascade
);

alter table ai_providers enable row level security;
alter table ai_providers force row level security;
revoke all on ai_providers from public, anon, authenticated;
grant select, insert, update, delete on ai_providers to ossd_app;
create policy admin_all on ai_providers for all to ossd_app
  using (ossd_is_admin()) with check (ossd_is_admin());

alter table ai_model_configs enable row level security;
alter table ai_model_configs force row level security;
revoke all on ai_model_configs from public, anon, authenticated;
grant select, insert, update, delete on ai_model_configs to ossd_app;
create policy admin_all on ai_model_configs for all to ossd_app
  using (ossd_is_admin()) with check (ossd_is_admin());

alter table ai_task_routes enable row level security;
alter table ai_task_routes force row level security;
revoke all on ai_task_routes from public, anon, authenticated;
grant select, insert, update, delete on ai_task_routes to ossd_app;
create policy admin_all on ai_task_routes for all to ossd_app
  using (ossd_is_admin()) with check (ossd_is_admin());

-- ---------------------------------------------------------------------------
-- AI usage logs: users can append their own call metadata; only admins read.
-- No prompt, source document, model output or API key is stored here.
-- ---------------------------------------------------------------------------
create table ai_usage_logs (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_id uuid references ai_providers(id) on delete set null,
  provider_type text not null check (provider_type in ('main_ai','embedding','image_generation')),
  model_name text not null check (char_length(model_name) <= 200),
  task text not null check (char_length(task) <= 80),
  status text not null check (status in ('success','failed')),
  http_status integer check (http_status is null or http_status between 100 and 599),
  latency_ms integer not null default 0 check (latency_ms between 0 and 3600000),
  total_tokens integer check (total_tokens is null or total_tokens >= 0),
  prompt_tokens integer check (prompt_tokens is null or prompt_tokens >= 0),
  completion_tokens integer check (completion_tokens is null or completion_tokens >= 0),
  error_code text check (error_code is null or char_length(error_code) <= 120),
  error_message text check (error_message is null or char_length(error_message) <= 1000),
  created_at timestamptz not null default now()
);
create index ai_usage_by_time on ai_usage_logs(created_at desc);
create index ai_usage_by_user on ai_usage_logs(user_id, created_at desc);
create index ai_usage_by_provider on ai_usage_logs(provider_id, created_at desc);
create index ai_usage_by_model on ai_usage_logs(model_name, created_at desc);
create index ai_usage_by_task on ai_usage_logs(task, created_at desc);
create index ai_usage_by_status on ai_usage_logs(status, created_at desc);

alter table ai_usage_logs enable row level security;
alter table ai_usage_logs force row level security;
revoke all on ai_usage_logs from public, anon, authenticated;
grant select, insert, update, delete on ai_usage_logs to ossd_app;
create policy admin_usage_read on ai_usage_logs for select to ossd_app using (ossd_is_admin());
create policy own_usage_insert on ai_usage_logs for insert to ossd_app with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Admin audit log and system settings.
-- ---------------------------------------------------------------------------
create table admin_audit_logs (
  id uuid primary key,
  admin_user_id uuid references auth.users(id) on delete set null,
  admin_email text not null default '' check (char_length(admin_email) <= 254),
  action text not null check (char_length(action) between 1 and 120),
  target_type text not null check (char_length(target_type) between 1 and 80),
  target_id text check (target_id is null or char_length(target_id) <= 200),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);
create index admin_audit_by_time on admin_audit_logs(created_at desc);
create index admin_audit_by_actor on admin_audit_logs(admin_user_id, created_at desc);
create index admin_audit_by_action on admin_audit_logs(action, created_at desc);

alter table admin_audit_logs enable row level security;
alter table admin_audit_logs force row level security;
revoke all on admin_audit_logs from public, anon, authenticated;
grant select, insert on admin_audit_logs to ossd_app;
create policy admin_all on admin_audit_logs for all to ossd_app
  using (ossd_is_admin()) with check (ossd_is_admin());

create table system_settings (
  key text primary key check (char_length(key) <= 80),
  value jsonb not null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table system_settings enable row level security;
alter table system_settings force row level security;
revoke all on system_settings from public, anon, authenticated;
grant select, insert, update, delete on system_settings to ossd_app;
create policy admin_all on system_settings for all to ossd_app
  using (ossd_is_admin()) with check (ossd_is_admin());

insert into system_settings(key, value) values
  ('ai_features_enabled', 'true'::jsonb),
  ('ai_provider_tests_enabled', 'true'::jsonb),
  ('ai_test_rate_limit_per_minute', '10'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Versioned embeddings. The existing document_chunks.vector(1536) index is kept
-- untouched for historical materials. New provider output (any validated
-- dimension) is stored with its model name and dimension in this separate table,
-- so changing the provider dimension never overwrites existing vectors. The
-- admin panel can request re-generation; until then lexical retrieval remains.
-- ---------------------------------------------------------------------------
create table document_embeddings (
  user_id uuid not null references auth.users(id) on delete cascade,
  resource_id uuid not null,
  model text not null check (char_length(btrim(model)) between 1 and 200),
  dimensions integer not null check (dimensions between 1 and 8192),
  chunk_index integer not null check (chunk_index >= 0),
  source text not null,
  content text not null,
  embedding jsonb not null check (jsonb_typeof(embedding) = 'array'),
  created_at timestamptz not null default now(),
  primary key (user_id, resource_id, model, dimensions, chunk_index),
  foreign key (user_id, resource_id) references resources(user_id, id) on delete cascade
);
create index document_embeddings_by_resource on document_embeddings(user_id, resource_id, model, dimensions);

alter table document_embeddings enable row level security;
alter table document_embeddings force row level security;
revoke all on document_embeddings from public, anon, authenticated;
grant select, insert, update, delete on document_embeddings to ossd_app;
create policy own_records on document_embeddings for all to ossd_app
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create or replace function invalidate_learning_material() returns trigger
language plpgsql set search_path = public as $$
begin
  delete from learning_materials where user_id = old.user_id and resource_id = old.id;
  delete from document_chunks where user_id = old.user_id and resource_id = old.id;
  delete from document_embeddings where user_id = old.user_id and resource_id = old.id;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Runtime configuration loader. Normal AI requests need the currently enabled
-- provider settings without exposing provider tables to ordinary users. The
-- function returns ciphertext only for the server to decrypt; RLS on
-- ai_providers remains admin-only.
-- ---------------------------------------------------------------------------
create function ossd_ai_runtime_state() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'settings', coalesce((select jsonb_object_agg(key, value) from system_settings), '{}'::jsonb),
    'providers', coalesce((select jsonb_agg(to_jsonb(p) order by p.provider_type) from ai_providers p), '[]'::jsonb),
    'models', coalesce((select jsonb_agg(to_jsonb(m) order by m.created_at, m.model_name) from ai_model_configs m), '[]'::jsonb),
    'routes', coalesce((select jsonb_agg(jsonb_build_object(
      'task', r.task, 'provider_id', r.provider_id, 'model_config_id', r.model_config_id,
      'created_at', r.created_at, 'updated_at', r.updated_at
    ) order by r.task) from ai_task_routes r), '[]'::jsonb)
  )
$$;
revoke all on function ossd_ai_runtime_state() from public;
grant execute on function ossd_ai_runtime_state() to ossd_app;

commit;
