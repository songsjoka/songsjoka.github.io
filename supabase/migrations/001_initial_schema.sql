create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Player',
  created_at timestamptz not null default now()
);

create table if not exists public.challenges (
  id uuid primary key default gen_random_uuid(),
  title text not null default '75 HARD DUO',
  start_date date not null default date '2027-01-01',
  duration int not null default 75 check (duration = 75),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.challenge_members (
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active','failed','completed','left')),
  joined_at timestamptz not null default now(),
  primary key (challenge_id,user_id)
);

create table if not exists public.daily_logs (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  challenge_day int not null check (challenge_day between 1 and 75),
  log_date date not null,
  created_at timestamptz not null default now(),
  unique (challenge_id,user_id,challenge_day),
  unique (challenge_id,user_id,log_date)
);

create table if not exists public.daily_tasks (
  id uuid primary key default gen_random_uuid(),
  log_id uuid not null references public.daily_logs(id) on delete cascade,
  task_key text not null check (task_key in ('workout_1','outdoor_workout','diet','water','reading','photo')),
  is_completed boolean not null default false,
  completed_at timestamptz,
  unique (log_id,task_key)
);

create table if not exists public.invitations (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  invited_by uuid not null references auth.users(id),
  invite_code text not null unique default upper(substr(encode(gen_random_bytes(12),'hex'),1,12)),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create index if not exists daily_logs_challenge_idx on public.daily_logs(challenge_id, log_date);
create index if not exists daily_tasks_log_idx on public.daily_tasks(log_id);

create or replace function public.is_challenge_member(target_challenge uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.challenge_members m where m.challenge_id = target_challenge and m.user_id = auth.uid() and m.status = 'active') $$;

alter table public.profiles enable row level security;
alter table public.challenges enable row level security;
alter table public.challenge_members enable row level security;
alter table public.daily_logs enable row level security;
alter table public.daily_tasks enable row level security;
alter table public.invitations enable row level security;

create policy "profiles visible to self or shared challenge members" on public.profiles for select using (
  id = auth.uid() or exists (
    select 1 from public.challenge_members mine
    join public.challenge_members theirs on theirs.challenge_id = mine.challenge_id
    where mine.user_id = auth.uid() and mine.status = 'active' and theirs.user_id = profiles.id and theirs.status = 'active'
  )
);
create policy "users create own profile" on public.profiles for insert with check (id = auth.uid());
create policy "users update own profile" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

create policy "members or creator read their challenges" on public.challenges for select using (created_by = auth.uid() or public.is_challenge_member(id));
create policy "authenticated users create challenges" on public.challenges for insert with check (created_by = auth.uid());
create policy "creator updates challenge" on public.challenges for update using (created_by = auth.uid()) with check (created_by = auth.uid());

create policy "members see challenge roster" on public.challenge_members for select using (public.is_challenge_member(challenge_id));
create policy "users join themselves when creating challenge" on public.challenge_members for insert with check (user_id = auth.uid() and exists (select 1 from public.challenges c where c.id = challenge_id and c.created_by = auth.uid()));
create policy "users leave or update own membership" on public.challenge_members for update using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "members read daily logs" on public.daily_logs for select using (public.is_challenge_member(challenge_id));
create policy "users create own daily logs" on public.daily_logs for insert with check (user_id = auth.uid() and public.is_challenge_member(challenge_id));
create policy "users update own daily logs" on public.daily_logs for update using (user_id = auth.uid() and public.is_challenge_member(challenge_id)) with check (user_id = auth.uid() and public.is_challenge_member(challenge_id));

create policy "members read daily tasks" on public.daily_tasks for select using (
  exists (select 1 from public.daily_logs l where l.id = log_id and public.is_challenge_member(l.challenge_id))
);
create policy "users insert tasks on own logs" on public.daily_tasks for insert with check (
  exists (select 1 from public.daily_logs l where l.id = log_id and l.user_id = auth.uid() and public.is_challenge_member(l.challenge_id))
);
create policy "users update tasks on own logs" on public.daily_tasks for update using (
  exists (select 1 from public.daily_logs l where l.id = log_id and l.user_id = auth.uid() and public.is_challenge_member(l.challenge_id))
) with check (
  exists (select 1 from public.daily_logs l where l.id = log_id and l.user_id = auth.uid() and public.is_challenge_member(l.challenge_id))
);

create policy "members see invitations for their challenge" on public.invitations for select using (public.is_challenge_member(challenge_id));
create policy "members create invitations" on public.invitations for insert with check (invited_by = auth.uid() and public.is_challenge_member(challenge_id));

-- Enable Realtime for cross-device updates (safe to run once; ignore duplicate publication membership).
do $$ begin
  alter publication supabase_realtime add table public.daily_logs;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.daily_tasks;
exception when duplicate_object then null; when undefined_object then null; end $$;
