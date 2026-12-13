-- PulseTrack Phase 1 hardening
--  * trigger peak telemetry columns (scored by triage-incident)
--  * update_my_incident_location RPC (live location heartbeat)
--  * guard trigger + column-level UPDATE grants (victim can no longer rewrite status / duress / ack columns)
--  * flag_duress_incident: honest NOT_FOUND/NOT_OPEN results, no duplicate summary text, no anon access
--  * get_nearby_pulsetrack_pins: authenticated only, radius-bound, duress excluded, coordinates rounded, opaque ids
--  * Storage-first purge: hourly pg_cron -> purge-expired Edge Function (secret kept in Vault), orphan sweep RPC

-- 1. Trigger peak telemetry -------------------------------------------------
alter table public.incidents_public
  add column if not exists trigger_peak_ms2 double precision,
  add column if not exists trigger_peak_db double precision,
  add column if not exists location_updated_at timestamptz;

alter table public.incidents_public
  add constraint incidents_public_peak_ms2_chk
    check (trigger_peak_ms2 is null or (trigger_peak_ms2 >= 0 and trigger_peak_ms2 <= 400)),
  add constraint incidents_public_peak_db_chk
    check (trigger_peak_db is null or (trigger_peak_db >= 0 and trigger_peak_db <= 160));

-- 2. INSERT policy: a victim can never self-flag duress on insert ----------------
drop policy if exists incidents_public_insert on public.incidents_public;
create policy incidents_public_insert on public.incidents_public
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'active'
    and claim_version = 0
    and claimed_by_ai is null
    and acknowledged_by is null
    and acknowledged_at is null
    and rescued_at is null
    and resolved_at is null
    and duress_flag = false
  );

-- 3. UPDATE hardening: column-level grants + guard trigger ----------------------
revoke update on table public.incidents_public from authenticated, anon;
grant update (
  latitude, longitude, altitude, accuracy, battery_pct, impact_g, audio_db,
  network_state, route_planned, route_deviated, trapped_count, transmission_tier,
  location_updated_at
) on table public.incidents_public to authenticated;

create or replace function public.guard_incident_client_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- SECURITY DEFINER RPCs run as the function owner; direct PostgREST writes run as authenticated/anon.
  if current_user in ('authenticated', 'anon') then
    if new.id is distinct from old.id
       or new.user_id is distinct from old.user_id
       or new.status is distinct from old.status
       or new.claim_version is distinct from old.claim_version
       or new.claimed_by_ai is distinct from old.claimed_by_ai
       or new.acknowledged_by is distinct from old.acknowledged_by
       or new.acknowledged_at is distinct from old.acknowledged_at
       or new.rescued_at is distinct from old.rescued_at
       or new.resolved_at is distinct from old.resolved_at
       or new.duress_flag is distinct from old.duress_flag
       or new.mode is distinct from old.mode
       or new.trigger_reason is distinct from old.trigger_reason
       or new.trigger_peak_ms2 is distinct from old.trigger_peak_ms2
       or new.trigger_peak_db is distinct from old.trigger_peak_db
       or new.created_at is distinct from old.created_at then
      raise exception 'protected incident columns can only be changed through PulseTrack RPCs'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_incident_client_update() from public, anon, authenticated;

drop trigger if exists incidents_public_guard on public.incidents_public;
create trigger incidents_public_guard
  before update on public.incidents_public
  for each row execute function public.guard_incident_client_update();

-- 4. Live location heartbeat RPC ------------------------------------------------
create or replace function public.update_my_incident_location(
  p_incident_id uuid,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy double precision default null,
  p_altitude double precision default null,
  p_battery integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_status text;
begin
  if v_uid is null then
    return jsonb_build_object('success', false, 'code', 'UNAUTHENTICATED');
  end if;
  if p_latitude is null or p_longitude is null
     or p_latitude < -90 or p_latitude > 90
     or p_longitude < -180 or p_longitude > 180 then
    return jsonb_build_object('success', false, 'code', 'INVALID_COORDS');
  end if;

  update public.incidents_public
     set latitude = p_latitude,
         longitude = p_longitude,
         accuracy = p_accuracy,
         altitude = p_altitude,
         battery_pct = case when p_battery is null then battery_pct else least(greatest(p_battery, 0), 100) end,
         location_updated_at = now()
   where id = p_incident_id
     and user_id = v_uid
     and status in ('active', 'acknowledged')
  returning status into v_status;

  if not found then
    if exists (select 1 from public.incidents_public where id = p_incident_id and user_id = v_uid) then
      return jsonb_build_object('success', false, 'code', 'NOT_OPEN');
    end if;
    return jsonb_build_object('success', false, 'code', 'NOT_FOUND');
  end if;

  return jsonb_build_object('success', true, 'status', v_status);
end;
$$;

revoke all on function public.update_my_incident_location(uuid, double precision, double precision, double precision, double precision, integer) from public, anon;
grant execute on function public.update_my_incident_location(uuid, double precision, double precision, double precision, double precision, integer) to authenticated;

-- 5. Duress flag: honest results, idempotent summary, no anon access -------------
create or replace function public.flag_duress_incident(p_incident_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_rows integer;
begin
  if v_uid is null then
    return jsonb_build_object('success', false, 'code', 'UNAUTHENTICATED');
  end if;

  update public.incidents_public
     set duress_flag = true,
         trigger_reason = 'DURESS_COERCED_CANCEL',
         status = 'active',
         updated_at = now()
   where id = p_incident_id
     and user_id = v_uid
     and status in ('active', 'acknowledged');
  get diagnostics v_rows = row_count;

  if v_rows = 0 then
    if exists (select 1 from public.incidents_public where id = p_incident_id and user_id = v_uid) then
      return jsonb_build_object('success', false, 'code', 'NOT_OPEN');
    end if;
    return jsonb_build_object('success', false, 'code', 'NOT_FOUND');
  end if;

  update public.incidents_private
     set ai_priority = 'critical',
         ai_priority_score = 10,
         ai_summary = case
           when coalesce(ai_summary, '') like '%[DURESS ALERT%' then ai_summary
           else coalesce(ai_summary, '') || ' [DURESS ALERT: Victim entered a wrong or coerced PIN while cancelling. Silent response required.]'
         end,
         ai_updated_at = now()
   where incident_id = p_incident_id
     and user_id = v_uid;

  return jsonb_build_object('success', true);
end;
$$;

revoke all on function public.flag_duress_incident(uuid) from public, anon;
grant execute on function public.flag_duress_incident(uuid) to authenticated;

revoke all on function public.resolve_incident_responder(uuid) from public, anon;
grant execute on function public.resolve_incident_responder(uuid) to authenticated;

revoke all on function public.touch_updated_at() from public, anon, authenticated;

-- 6. Nearby pins: privacy-preserving -----------------------------------------------
drop function if exists public.get_nearby_pulsetrack_pins();

create or replace function public.get_nearby_pulsetrack_pins(
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_radius_km double precision default 5
)
returns table (
  id uuid,
  latitude double precision,
  longitude double precision,
  status text,
  mode text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    md5(i.id::text || ':pin')::uuid,
    round(i.latitude::numeric, 3)::double precision,
    round(i.longitude::numeric, 3)::double precision,
    i.status,
    i.mode,
    date_trunc('minute', i.created_at)
  from public.incidents_public i
  where (select auth.uid()) is not null
    and p_latitude is not null
    and p_longitude is not null
    and i.status in ('active', 'acknowledged')
    and i.duress_flag = false
    and i.user_id <> (select auth.uid())
    and i.latitude is not null
    and i.longitude is not null
    and i.created_at > now() - interval '24 hours'
    and (
      6371 * 2 * asin(sqrt(
        power(sin(radians(i.latitude - p_latitude) / 2), 2)
        + cos(radians(p_latitude)) * cos(radians(i.latitude))
          * power(sin(radians(i.longitude - p_longitude) / 2), 2)
      ))
    ) <= least(greatest(coalesce(p_radius_km, 5), 0.5), 25)
  order by i.created_at desc
  limit 40;
$$;

revoke all on function public.get_nearby_pulsetrack_pins(double precision, double precision, double precision) from public, anon;
grant execute on function public.get_nearby_pulsetrack_pins(double precision, double precision, double precision) to authenticated;

-- 7. Storage-first purge ---------------------------------------------------------------
create extension if not exists pg_net with schema extensions;

select vault.create_secret(
  encode(extensions.gen_random_bytes(32), 'hex'),
  'purge_cron_secret',
  'Shared secret: pg_cron -> purge-expired Edge Function'
)
where not exists (select 1 from vault.secrets where name = 'purge_cron_secret');

create or replace function public.verify_purge_cron_secret(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_secret is not null
     and length(p_secret) >= 32
     and exists (
       select 1 from vault.decrypted_secrets
        where name = 'purge_cron_secret' and decrypted_secret = p_secret
     );
$$;

revoke all on function public.verify_purge_cron_secret(text) from public, anon, authenticated;
grant execute on function public.verify_purge_cron_secret(text) to service_role;

-- Storage objects whose incident_media row no longer exists (left behind by the old raw DELETE job).
create or replace function public.list_orphan_media_objects(p_hours integer default 72, p_limit integer default 500)
returns table (object_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'emergency_media'
     and o.created_at < now() - make_interval(hours => p_hours)
     and not exists (select 1 from public.incident_media m where m.storage_path = o.name)
   limit greatest(1, least(coalesce(p_limit, 500), 1000));
$$;

revoke all on function public.list_orphan_media_objects(integer, integer) from public, anon, authenticated;
grant execute on function public.list_orphan_media_objects(integer, integer) to service_role;

revoke all on function public.list_expired_media(integer) from public, anon, authenticated;
grant execute on function public.list_expired_media(integer) to service_role;
revoke all on function public.purge_expired_emergency_data(integer) from public, anon, authenticated;
grant execute on function public.purge_expired_emergency_data(integer) to service_role;

-- Hourly: delete Storage files first (Edge Function), then rows.
select cron.schedule(
  'purge-expired-media',
  '17 * * * *',
  $cron$
  select net.http_post(
    url := 'https://uchskguarketvgzapvsb.supabase.co/functions/v1/purge-expired',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-purge-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'purge_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $cron$
);

-- Daily: only delete incidents whose Storage files are already gone (never orphan media).
select cron.schedule(
  'purge-old-incidents',
  '0 0 * * *',
  $cron$ select public.purge_expired_emergency_data(72); $cron$
);
