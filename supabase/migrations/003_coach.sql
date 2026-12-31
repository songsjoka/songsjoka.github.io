-- 75 HARD DUO — migration 003
-- Rate limiting for the AI coach. The Gemini key lives in the Edge Function's
-- secrets, never in the client, so the only thing the database needs to do is
-- count calls per signed-in user.

create table if not exists public.coach_calls (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists coach_calls_user_time_idx on public.coach_calls (user_id, created_at desc);

alter table public.coach_calls enable row level security;
-- No policies on purpose: nothing but the SECURITY DEFINER function below
-- reads or writes this table, so a client cannot see or clear its own count.

create or replace function public.coach_allow()
returns boolean language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  per_hour int;
  per_day int;
begin
  if uid is null then raise exception 'not signed in'; end if;

  -- keep the table small without a cron job
  delete from public.coach_calls where created_at < now() - interval '2 days';

  select count(*) into per_hour from public.coach_calls
   where user_id = uid and created_at > now() - interval '1 hour';
  if per_hour >= 20 then return false; end if;

  select count(*) into per_day from public.coach_calls
   where user_id = uid and created_at > now() - interval '1 day';
  if per_day >= 120 then return false; end if;

  insert into public.coach_calls (user_id) values (uid);
  return true;
end $$;

revoke all on function public.coach_allow() from public, anon;
grant execute on function public.coach_allow() to authenticated;
