-- Run once in Supabase SQL Editor. Workspaces intentionally have no role hierarchy:
-- every member can read and edit shared research; membership controls access.
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 80),
  kind text not null check (kind in ('personal', 'shared')),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table if not exists public.workspace_data (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  data jsonb not null default '{"projects":[],"reports":[],"academic":[]}'::jsonb,
  revision bigint not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

create table if not exists public.workspace_invites (
  code text primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_workspace_member(p_workspace_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = auth.uid()
  );
$$;

create or replace function public.create_workspace(p_name text, p_kind text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  new_id uuid;
  new_code text;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '28000'; end if;
  if p_kind not in ('personal', 'shared') then raise exception 'Choose a personal or shared workspace.'; end if;
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 80 then
    raise exception 'Workspace name must be 1 to 80 characters.';
  end if;
  insert into public.workspaces(name, kind, created_by)
  values (trim(p_name), p_kind, auth.uid()) returning id into new_id;
  insert into public.workspace_members(workspace_id, user_id) values (new_id, auth.uid());
  insert into public.workspace_data(workspace_id, updated_by) values (new_id, auth.uid());
  if p_kind = 'shared' then
    new_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));
    insert into public.workspace_invites(code, workspace_id, created_by)
    values (new_code, new_id, auth.uid());
  end if;
  return jsonb_build_object('workspace_id', new_id, 'invite_code', new_code);
end;
$$;

create or replace function public.join_workspace(p_code text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  target_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '28000'; end if;
  select i.workspace_id into target_id
  from public.workspace_invites i
  join public.workspaces w on w.id = i.workspace_id and w.kind = 'shared'
  where i.code = upper(trim(coalesce(p_code, '')));
  if target_id is null then raise exception 'That invite code is not valid.' using errcode = '22023'; end if;
  insert into public.workspace_members(workspace_id, user_id)
  values (target_id, auth.uid()) on conflict do nothing;
  return target_id;
end;
$$;

create or replace function public.create_workspace_invite(p_workspace_id uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  new_code text;
begin
  if auth.uid() is null or not public.is_workspace_member(p_workspace_id) then
    raise exception 'You are not a member of this workspace.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.workspaces where id = p_workspace_id and kind = 'shared') then
    raise exception 'Invite codes are available for shared workspaces only.' using errcode = '22023';
  end if;
  new_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));
  insert into public.workspace_invites(code, workspace_id, created_by) values (new_code, p_workspace_id, auth.uid());
  return new_code;
end;
$$;

create or replace function public.save_workspace_state(
  p_workspace_id uuid,
  p_expected_revision bigint,
  p_data jsonb
)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  current_revision bigint;
begin
  if auth.uid() is null or not public.is_workspace_member(p_workspace_id) then
    raise exception 'You are not a member of this workspace.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'Workspace data must be an object.'; end if;
  select revision into current_revision
  from public.workspace_data where workspace_id = p_workspace_id for update;
  if current_revision is null then raise exception 'Workspace data is unavailable.' using errcode = 'P0002'; end if;
  if current_revision <> p_expected_revision then
    raise exception 'Someone else updated this workspace. Your local changes were kept; refresh before trying again.'
      using errcode = '40001';
  end if;
  update public.workspace_data
  set data = p_data, revision = current_revision + 1, updated_at = now(), updated_by = auth.uid()
  where workspace_id = p_workspace_id;
  return current_revision + 1;
end;
$$;

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_data enable row level security;
alter table public.workspace_invites enable row level security;

drop policy if exists workspace_members_can_read_workspaces on public.workspaces;
create policy workspace_members_can_read_workspaces on public.workspaces
  for select to authenticated using (public.is_workspace_member(id));

drop policy if exists workspace_members_can_read_members on public.workspace_members;
create policy workspace_members_can_read_members on public.workspace_members
  for select to authenticated using (public.is_workspace_member(workspace_id));

drop policy if exists workspace_members_can_read_data on public.workspace_data;
create policy workspace_members_can_read_data on public.workspace_data
  for select to authenticated using (public.is_workspace_member(workspace_id));

revoke all on public.workspaces, public.workspace_members, public.workspace_data, public.workspace_invites from anon, authenticated;
grant select on public.workspaces, public.workspace_members, public.workspace_data to authenticated;

revoke all on function public.is_workspace_member(uuid) from public, anon;
revoke all on function public.create_workspace(text, text) from public, anon;
revoke all on function public.join_workspace(text) from public, anon;
revoke all on function public.create_workspace_invite(uuid) from public, anon;
revoke all on function public.save_workspace_state(uuid, bigint, jsonb) from public, anon;
grant execute on function public.is_workspace_member(uuid) to authenticated;
grant execute on function public.create_workspace(text, text) to authenticated;
grant execute on function public.join_workspace(text) to authenticated;
grant execute on function public.create_workspace_invite(uuid) to authenticated;
grant execute on function public.save_workspace_state(uuid, bigint, jsonb) to authenticated;
