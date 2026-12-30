-- 75 HARD DUO — schema v1
-- All writes that matter go through SECURITY DEFINER functions below, so the
-- client can never invent a day, a date, or a membership.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Player',
  created_at timestamptz not null default now()
);

create table if not exists public.challenges (
  id uuid primary key default gen_random_uuid(),
  title text not null default '75 HARD DUO',
  start_date date not null,
  timezone text not null default 'Africa/Cairo',
  duration int not null default 75 check (duration = 75),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.challenge_members (
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active','failed','completed','left')),
  joined_at timestamptz not null default now(),
  primary key (challenge_id, user_id)
);

create table if not exists public.daily_logs (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  challenge_day int not null check (challenge_day between 1 and 75),
  log_date date not null,
  created_at timestamptz not null default now(),
  unique (challenge_id, user_id, challenge_day),
  unique (challenge_id, user_id, log_date)
);

create table if not exists public.daily_tasks (
  id uuid primary key default gen_random_uuid(),
  log_id uuid not null references public.daily_logs(id) on delete cascade,
  task_key text not null check (task_key in ('workout_1','outdoor_workout','diet','water','reading','photo')),
  is_completed boolean not null default false,
  completed_at timestamptz,
  unique (log_id, task_key)
);

create table if not exists public.invitations (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  invited_by uuid not null references auth.users(id) on delete cascade,
  invite_code text not null unique,
  expires_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists daily_logs_challenge_idx on public.daily_logs(challenge_id, log_date);
create index if not exists daily_tasks_log_idx on public.daily_tasks(log_id);
create index if not exists invitations_code_idx on public.invitations(invite_code);

-- membership test, bypasses RLS so policies can use it without recursion
create or replace function public.is_challenge_member(target_challenge uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.challenge_members m
    where m.challenge_id = target_challenge and m.user_id = auth.uid() and m.status = 'active'
  )
$$;

create or replace function public.shares_challenge_with(target_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.challenge_members mine
    join public.challenge_members theirs on theirs.challenge_id = mine.challenge_id
    where mine.user_id = auth.uid() and mine.status = 'active'
      and theirs.user_id = target_user and theirs.status = 'active'
  )
$$;

alter table public.profiles enable row level security;
alter table public.challenges enable row level security;
alter table public.challenge_members enable row level security;
alter table public.daily_logs enable row level security;
alter table public.daily_tasks enable row level security;
alter table public.invitations enable row level security;

-- profiles: you always see yourself; you see the people you share a challenge with
drop policy if exists "profiles visible to self or shared challenge members" on public.profiles;
create policy "profiles visible to self or shared challenge members" on public.profiles
  for select using (id = auth.uid() or public.shares_challenge_with(id));
drop policy if exists "users create own profile" on public.profiles;
create policy "users create own profile" on public.profiles for insert with check (id = auth.uid());
drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile" on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

-- challenges: readable by their members only, created through create_challenge()
drop policy if exists "members read their challenges" on public.challenges;
create policy "members read their challenges" on public.challenges
  for select using (public.is_challenge_member(id));

-- members: readable by the challenge's members; rows are written only by the functions below
drop policy if exists "members see challenge roster" on public.challenge_members;
create policy "members see challenge roster" on public.challenge_members
  for select using (public.is_challenge_member(challenge_id));

-- logs and tasks: readable by members (that is the point of a duo), written only by set_task()
drop policy if exists "members read daily logs" on public.daily_logs;
create policy "members read daily logs" on public.daily_logs
  for select using (public.is_challenge_member(challenge_id));
drop policy if exists "members read daily tasks" on public.daily_tasks;
create policy "members read daily tasks" on public.daily_tasks
  for select using (exists (
    select 1 from public.daily_logs l where l.id = log_id and public.is_challenge_member(l.challenge_id)
  ));

-- invitations: members can read their challenge's codes; redemption goes through join_challenge()
drop policy if exists "members see invitations for their challenge" on public.invitations;
create policy "members see invitations for their challenge" on public.invitations
  for select using (public.is_challenge_member(challenge_id));

-- ---------- helpers ----------

create or replace function public.challenge_today(p_timezone text)
returns date language sql stable
as $$ select (now() at time zone coalesce(p_timezone, 'Africa/Cairo'))::date $$;

create or replace function public.random_code()
returns text language sql volatile
as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (floor(random()*32)+1)::int, 1), '')
  from generate_series(1, 8)
$$;

-- ---------- read ----------

create or replace function public.my_challenge()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  cid uuid;
begin
  if uid is null then return null; end if;
  select m.challenge_id into cid
  from public.challenge_members m
  where m.user_id = uid and m.status = 'active'
  order by m.joined_at desc
  limit 1;
  if cid is null then return null; end if;
  return public.challenge_state(cid);
end $$;

create or replace function public.challenge_state(p_challenge_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  ch public.challenges%rowtype;
  today date;
  day_no int;
  members jsonb;
  invite text;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if not public.is_challenge_member(p_challenge_id) then raise exception 'not a member'; end if;

  select * into ch from public.challenges where id = p_challenge_id;
  if ch.id is null then raise exception 'challenge not found'; end if;

  today := public.challenge_today(ch.timezone);
  day_no := (today - ch.start_date) + 1;

  select coalesce(jsonb_agg(member order by member->>'joined_at'), '[]'::jsonb) into members
  from (
    select jsonb_build_object(
      'user_id', cm.user_id,
      'display_name', coalesce(p.display_name, 'Player'),
      'status', cm.status,
      'joined_at', cm.joined_at,
      'is_me', cm.user_id = uid,
      'tasks', coalesce((
        select jsonb_object_agg(dt.task_key, dt.is_completed)
        from public.daily_logs dl
        join public.daily_tasks dt on dt.log_id = dl.id
        where dl.challenge_id = ch.id and dl.user_id = cm.user_id and dl.challenge_day = greatest(day_no, 0)
      ), '{}'::jsonb)
    ) as member
    from public.challenge_members cm
    left join public.profiles p on p.id = cm.user_id
    where cm.challenge_id = ch.id and cm.status <> 'left'
  ) s;

  select i.invite_code into invite
  from public.invitations i
  where i.challenge_id = ch.id and i.accepted_by is null
  order by i.created_at desc limit 1;

  return jsonb_build_object(
    'id', ch.id,
    'title', ch.title,
    'start_date', ch.start_date,
    'today', today,
    'day', day_no,
    'duration', ch.duration,
    'invite_code', invite,
    'members', members
  );
end $$;

-- ---------- write ----------

create or replace function public.create_challenge(p_start_date date default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  start_date date := coalesce(p_start_date, public.challenge_today('Africa/Cairo'));
  cid uuid;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if start_date < public.challenge_today('Africa/Cairo') then raise exception 'start date is in the past'; end if;
  if start_date > public.challenge_today('Africa/Cairo') + 30 then raise exception 'start date is too far away'; end if;

  insert into public.challenges (title, start_date, created_by)
  values ('75 HARD DUO', start_date, uid)
  returning id into cid;

  insert into public.challenge_members (challenge_id, user_id) values (cid, uid);

  insert into public.invitations (challenge_id, invited_by, invite_code)
  values (cid, uid, public.random_code());

  return public.challenge_state(cid);
end $$;

create or replace function public.join_challenge(p_code text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  inv public.invitations%rowtype;
  member_count int;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if p_code is null or length(trim(p_code)) = 0 then raise exception 'no code'; end if;

  select * into inv from public.invitations
  where invite_code = upper(trim(p_code)) and (expires_at is null or expires_at > now())
  limit 1;
  if inv.id is null then raise exception 'code not found'; end if;

  if exists (select 1 from public.challenge_members where challenge_id = inv.challenge_id and user_id = uid) then
    return public.challenge_state(inv.challenge_id);
  end if;

  select count(*) into member_count from public.challenge_members
  where challenge_id = inv.challenge_id and status <> 'left';
  if member_count >= 2 then raise exception 'challenge is full'; end if;

  insert into public.challenge_members (challenge_id, user_id) values (inv.challenge_id, uid);
  update public.invitations set accepted_by = uid where id = inv.id;

  return public.challenge_state(inv.challenge_id);
end $$;

create or replace function public.set_task(p_challenge_id uuid, p_task_key text, p_done boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  ch public.challenges%rowtype;
  today date;
  day_no int;
  log_id uuid;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if not public.is_challenge_member(p_challenge_id) then raise exception 'not a member'; end if;
  if p_task_key not in ('workout_1','outdoor_workout','diet','water','reading','photo') then
    raise exception 'unknown task';
  end if;

  select * into ch from public.challenges where id = p_challenge_id;
  today := public.challenge_today(ch.timezone);
  day_no := (today - ch.start_date) + 1;

  if day_no < 1 then raise exception 'challenge has not started yet'; end if;
  if day_no > ch.duration then raise exception 'challenge is over'; end if;

  insert into public.daily_logs (challenge_id, user_id, challenge_day, log_date)
  values (ch.id, uid, day_no, today)
  on conflict (challenge_id, user_id, challenge_day) do update set log_date = excluded.log_date
  returning id into log_id;

  insert into public.daily_tasks (log_id, task_key, is_completed, completed_at)
  values (log_id, p_task_key, p_done, case when p_done then now() else null end)
  on conflict (log_id, task_key) do update
    set is_completed = excluded.is_completed, completed_at = excluded.completed_at;

  return public.challenge_state(ch.id);
end $$;

create or replace function public.leave_challenge(p_challenge_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  update public.challenge_members set status = 'left'
  where challenge_id = p_challenge_id and user_id = uid;
end $$;

-- only signed-in users may call these
revoke execute on function public.my_challenge() from public, anon;
revoke execute on function public.challenge_state(uuid) from public, anon;
revoke execute on function public.create_challenge(date) from public, anon;
revoke execute on function public.join_challenge(text) from public, anon;
revoke execute on function public.set_task(uuid, text, boolean) from public, anon;
revoke execute on function public.leave_challenge(uuid) from public, anon;
grant execute on function public.my_challenge() to authenticated;
grant execute on function public.challenge_state(uuid) to authenticated;
grant execute on function public.create_challenge(date) to authenticated;
grant execute on function public.join_challenge(text) to authenticated;
grant execute on function public.set_task(uuid, text, boolean) to authenticated;
grant execute on function public.leave_challenge(uuid) to authenticated;
