-- 75 HARD DUO — migration 002
-- Adds the parts of v2.1 that v1 was missing: water, weight, notes, daily photo,
-- a private photo bucket, and the reads/writes that go with them.
-- Additive only: no table is dropped, so existing accounts keep working.

-- ---------- columns ----------
alter table public.daily_logs add column if not exists water_cups int not null default 0;
alter table public.daily_logs add column if not exists weight_kg numeric(5,2);
alter table public.daily_logs add column if not exists notes text;
alter table public.daily_logs add column if not exists photo_path text;
alter table public.daily_logs add column if not exists updated_at timestamptz not null default now();

do $$ begin
  alter table public.daily_logs add constraint daily_logs_water_range check (water_cups between 0 and 40);
exception when duplicate_object then null; end $$;

-- ---------- one place that knows what "today" means ----------
create or replace function public.today_log_id(p_challenge_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp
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
  select * into ch from public.challenges where id = p_challenge_id;
  if ch.id is null then raise exception 'challenge not found'; end if;
  today := public.challenge_today(ch.timezone);
  day_no := (today - ch.start_date) + 1;
  if day_no < 1 then raise exception 'challenge has not started yet'; end if;
  if day_no > ch.duration then raise exception 'challenge is over'; end if;

  insert into public.daily_logs (challenge_id, user_id, challenge_day, log_date)
  values (ch.id, uid, day_no, today)
  on conflict (challenge_id, user_id, challenge_day) do update set log_date = excluded.log_date
  returning id into log_id;
  return log_id;
end $$;

-- ---------- state: same shape as before, plus the new fields ----------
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
        from public.daily_tasks dt where dt.log_id = dl.id
      ), '{}'::jsonb),
      'water_cups', coalesce(dl.water_cups, 0),
      'weight_kg', dl.weight_kg,
      'notes', dl.notes,
      'photo_path', dl.photo_path
    ) as member
    from public.challenge_members cm
    left join public.profiles p on p.id = cm.user_id
    left join public.daily_logs dl
      on dl.challenge_id = ch.id and dl.user_id = cm.user_id and dl.challenge_day = greatest(day_no, 0)
    where cm.challenge_id = ch.id and cm.status <> 'left'
  ) s;

  select i.invite_code into invite
  from public.invitations i
  where i.challenge_id = ch.id and i.accepted_by is null
  order by i.created_at desc limit 1;

  return jsonb_build_object(
    'id', ch.id, 'title', ch.title, 'start_date', ch.start_date,
    'today', today, 'day', day_no, 'duration', ch.duration,
    'invite_code', invite, 'members', members
  );
end $$;

-- ---------- writes ----------
create or replace function public.set_water(p_challenge_id uuid, p_cups int)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare log_id uuid; uid uuid := auth.uid();
begin
  if p_cups is null or p_cups < 0 or p_cups > 40 then raise exception 'cups out of range'; end if;
  log_id := public.today_log_id(p_challenge_id);
  update public.daily_logs set water_cups = p_cups, updated_at = now() where id = log_id and user_id = uid;
  return public.challenge_state(p_challenge_id);
end $$;

create or replace function public.set_measurements(p_challenge_id uuid, p_weight numeric, p_notes text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare log_id uuid; uid uuid := auth.uid();
begin
  if p_weight is not null and (p_weight < 20 or p_weight > 400) then raise exception 'weight out of range'; end if;
  log_id := public.today_log_id(p_challenge_id);
  update public.daily_logs
     set weight_kg = p_weight,
         notes = nullif(btrim(coalesce(p_notes, '')), ''),
         updated_at = now()
   where id = log_id and user_id = uid;
  return public.challenge_state(p_challenge_id);
end $$;

create or replace function public.set_photo(p_challenge_id uuid, p_path text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare log_id uuid; uid uuid := auth.uid();
begin
  -- a photo path may only point inside the caller's own folder in the bucket
  if p_path is not null and split_part(p_path, '/', 1) <> uid::text then
    raise exception 'not your photo';
  end if;
  log_id := public.today_log_id(p_challenge_id);
  update public.daily_logs set photo_path = p_path, updated_at = now() where id = log_id and user_id = uid;
  return public.challenge_state(p_challenge_id);
end $$;

create or replace function public.set_display_name(p_name text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare uid uuid := auth.uid(); clean text;
begin
  if uid is null then raise exception 'not signed in'; end if;
  clean := nullif(btrim(coalesce(p_name, '')), '');
  if clean is not null and length(clean) > 40 then raise exception 'name too long'; end if;
  insert into public.profiles (id, display_name) values (uid, coalesce(clean, 'Player'))
  on conflict (id) do update set display_name = coalesce(clean, 'Player');
end $$;

revoke execute on function public.today_log_id(uuid) from public, anon;
revoke execute on function public.set_water(uuid, int) from public, anon;
revoke execute on function public.set_measurements(uuid, numeric, text) from public, anon;
revoke execute on function public.set_photo(uuid, text) from public, anon;
revoke execute on function public.set_display_name(text) from public, anon;
grant execute on function public.today_log_id(uuid) to authenticated;
grant execute on function public.set_water(uuid, int) to authenticated;
grant execute on function public.set_measurements(uuid, numeric, text) to authenticated;
grant execute on function public.set_photo(uuid, text) to authenticated;
grant execute on function public.set_display_name(text) to authenticated;

-- ---------- private bucket for the daily photo ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('progress-photos', 'progress-photos', false, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = 10485760,
      allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists "progress photo owner write" on storage.objects;
drop policy if exists "progress photo owner update" on storage.objects;
drop policy if exists "progress photo owner delete" on storage.objects;
drop policy if exists "progress photo owner or mate read" on storage.objects;

create policy "progress photo owner write" on storage.objects for insert to authenticated
with check (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "progress photo owner update" on storage.objects for update to authenticated
using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "progress photo owner delete" on storage.objects for delete to authenticated
using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- the regex guard keeps a non-uuid folder name from blowing up the cast
create policy "progress photo owner or mate read" on storage.objects for select to authenticated
using (
  bucket_id = 'progress-photos' and (
    (storage.foldername(name))[1] = auth.uid()::text
    or (
      (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-'
      and public.shares_challenge_with(((storage.foldername(name))[1])::uuid)
    )
  )
);

-- ---------- realtime so the partner's day updates live ----------
do $$ begin
  alter publication supabase_realtime add table public.daily_logs;
exception when duplicate_object then null; when others then null; end $$;
