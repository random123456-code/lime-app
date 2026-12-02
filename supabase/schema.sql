create table if not exists public.lime_families (
  id uuid primary key default gen_random_uuid(),
  invite_code text not null unique check (invite_code ~ '^[0-9a-f]{32}$'),
  state jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.lime_family_members (
  family_id uuid not null references public.lime_families(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (family_id, user_id)
);

alter table public.lime_families enable row level security;
alter table public.lime_family_members enable row level security;

create or replace function public.is_lime_family_member(p_family_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.lime_family_members
    where family_id = p_family_id and user_id = auth.uid()
  );
$$;

revoke all on function public.is_lime_family_member(uuid) from public;
grant execute on function public.is_lime_family_member(uuid) to authenticated;

drop policy if exists "Members can read their family" on public.lime_families;
create policy "Members can read their family"
  on public.lime_families for select to authenticated
  using (public.is_lime_family_member(id));

drop policy if exists "Members can update their family" on public.lime_families;
create policy "Members can update their family"
  on public.lime_families for update to authenticated
  using (public.is_lime_family_member(id))
  with check (public.is_lime_family_member(id));

drop policy if exists "Members can see their memberships" on public.lime_family_members;
create policy "Members can see their memberships"
  on public.lime_family_members for select to authenticated
  using (user_id = auth.uid());

grant select on public.lime_families to authenticated;
grant update (state, updated_at) on public.lime_families to authenticated;
grant select on public.lime_family_members to authenticated;

create or replace function public.create_lime_family(p_invite_code text, p_state jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_family_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in is required.';
  end if;
  if p_invite_code !~ '^[0-9a-f]{32}$' then
    raise exception 'The invite code is invalid.';
  end if;
  if jsonb_typeof(p_state) <> 'object' then
    raise exception 'The family state is invalid.';
  end if;

  insert into public.lime_families (invite_code, state)
  values (p_invite_code, p_state)
  returning id into v_family_id;

  insert into public.lime_family_members (family_id, user_id)
  values (v_family_id, auth.uid());

  return v_family_id;
end;
$$;

create or replace function public.join_lime_family(p_invite_code text)
returns table (family_id uuid, state jsonb, updated_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_family_id uuid;
  v_state jsonb;
begin
  if auth.uid() is null then
    raise exception 'Sign in is required.';
  end if;
  if p_invite_code !~ '^[0-9a-f]{32}$' then
    raise exception 'The invite code is invalid.';
  end if;

  select f.id, f.state into v_family_id, v_state
  from public.lime_families as f
  where f.invite_code = p_invite_code;
  if not found then
    raise exception 'No family was found for that code.';
  end if;

  insert into public.lime_family_members (family_id, user_id)
  values (v_family_id, auth.uid())
  on conflict do nothing;

  return query
    select v_family_id, v_state, f.updated_at
    from public.lime_families as f
    where f.id = v_family_id;
end;
$$;

create or replace function public.leave_lime_family(p_family_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in is required.';
  end if;

  delete from public.lime_family_members
  where family_id = p_family_id and user_id = auth.uid();

  delete from public.lime_families as f
  where f.id = p_family_id
    and not exists (
      select 1 from public.lime_family_members as m where m.family_id = f.id
    );
end;
$$;

revoke all on function public.create_lime_family(text, jsonb) from public;
revoke all on function public.join_lime_family(text) from public;
revoke all on function public.leave_lime_family(uuid) from public;
grant execute on function public.create_lime_family(text, jsonb) to authenticated;
grant execute on function public.join_lime_family(text) to authenticated;
grant execute on function public.leave_lime_family(uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.lime_families;
  end if;
exception
  when duplicate_object then null;
end;
$$;
