-- 75 HARD DUO — migration 004
-- Body data per user, dated, so change over time can be read later.
-- Canonical units only: kilograms and centimetres. The app labels them; the
-- database never stores a unit string, so a value can never be ambiguous.

create table if not exists public.body_metrics (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  measured_on date not null default (now() at time zone 'Africa/Cairo')::date,
  weight_kg numeric(5,2) check (weight_kg is null or weight_kg between 20 and 400),
  height_cm numeric(5,1) check (height_cm is null or height_cm between 80 and 250),
  chest_cm  numeric(5,1) check (chest_cm  is null or chest_cm  between 10 and 200),
  waist_cm  numeric(5,1) check (waist_cm  is null or waist_cm  between 10 and 200),
  hips_cm   numeric(5,1) check (hips_cm   is null or hips_cm   between 10 and 200),
  arm_cm    numeric(4,1) check (arm_cm    is null or arm_cm    between 10 and 100),
  thigh_cm  numeric(4,1) check (thigh_cm  is null or thigh_cm  between 10 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, measured_on)
);

create index if not exists body_metrics_user_date_idx on public.body_metrics (user_id, measured_on desc);

alter table public.body_metrics enable row level security;

-- Owner only. Body measurements are private: the duo shares the daily weight
-- through daily_logs, not this table.
drop policy if exists "body metrics owner read" on public.body_metrics;
drop policy if exists "body metrics owner write" on public.body_metrics;

create policy "body metrics owner read" on public.body_metrics
  for select using (user_id = auth.uid());
create policy "body metrics owner write" on public.body_metrics
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- read: today's row plus recent history ----------
create or replace function public.body_metrics_state()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  today date := (now() at time zone 'Africa/Cairo')::date;
  current_row jsonb;
  history jsonb;
begin
  if uid is null then raise exception 'not signed in'; end if;

  select to_jsonb(b) into current_row from public.body_metrics b
   where b.user_id = uid and b.measured_on = today;

  select coalesce(jsonb_agg(to_jsonb(h) order by h.measured_on desc), '[]'::jsonb) into history
  from (
    select measured_on, weight_kg, height_cm, chest_cm, waist_cm, hips_cm, arm_cm, thigh_cm
    from public.body_metrics where user_id = uid
    order by measured_on desc limit 20
  ) h;

  return jsonb_build_object('today', today, 'current', current_row, 'history', history);
end $$;

-- ---------- write ----------
create or replace function public.save_body_metrics(
  p_weight numeric default null,
  p_height numeric default null,
  p_chest  numeric default null,
  p_waist  numeric default null,
  p_hips   numeric default null,
  p_arm    numeric default null,
  p_thigh  numeric default null
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  today date := (now() at time zone 'Africa/Cairo')::date;
  carried_height numeric;
begin
  if uid is null then raise exception 'not signed in'; end if;

  -- height is measured once in practice: carry the last known value onto a new day
  if p_height is null then
    select height_cm into carried_height from public.body_metrics
     where user_id = uid and height_cm is not null
     order by measured_on desc limit 1;
  end if;

  insert into public.body_metrics
    (user_id, measured_on, weight_kg, height_cm, chest_cm, waist_cm, hips_cm, arm_cm, thigh_cm)
  values (uid, today, p_weight, coalesce(p_height, carried_height), p_chest, p_waist, p_hips, p_arm, p_thigh)
  on conflict (user_id, measured_on) do update set
    weight_kg = coalesce(excluded.weight_kg, public.body_metrics.weight_kg),
    height_cm = coalesce(excluded.height_cm, public.body_metrics.height_cm),
    chest_cm  = coalesce(excluded.chest_cm,  public.body_metrics.chest_cm),
    waist_cm  = coalesce(excluded.waist_cm,  public.body_metrics.waist_cm),
    hips_cm   = coalesce(excluded.hips_cm,   public.body_metrics.hips_cm),
    arm_cm    = coalesce(excluded.arm_cm,    public.body_metrics.arm_cm),
    thigh_cm  = coalesce(excluded.thigh_cm,  public.body_metrics.thigh_cm),
    updated_at = now();

  return public.body_metrics_state();
end $$;

revoke all on function public.body_metrics_state() from public, anon;
revoke all on function public.save_body_metrics(numeric, numeric, numeric, numeric, numeric, numeric, numeric) from public, anon;
grant execute on function public.body_metrics_state() to authenticated;
grant execute on function public.save_body_metrics(numeric, numeric, numeric, numeric, numeric, numeric, numeric) to authenticated;
