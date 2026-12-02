-- PulseTrack v2 Canonical Upgrade Migration (Idempotent — safe to run multiple times)
-- Adds phone-number identity, native place, route deviation telemetry, duress flag,
-- multimodal media captions/translations, and Command Center -> Victim helpline dispatch.

-- 1. user_profiles extensions
alter table public.user_profiles
  add column if not exists phone text,
  add column if not exists native_place text,
  add column if not exists preferred_language text default 'English';

-- 2. incidents_public extensions
alter table public.incidents_public
  add column if not exists victim_phone text,
  add column if not exists victim_name text,
  add column if not exists network_state text default 'online',
  add column if not exists duress_flag boolean not null default false,
  add column if not exists route_start text,
  add column if not exists route_destination text,
  add column if not exists route_planned jsonb,
  add column if not exists route_deviated jsonb;

-- 3. incidents_private extensions
alter table public.incidents_private
  add column if not exists victim_phone text,
  add column if not exists native_place text,
  add column if not exists ai_priority_score integer,
  add column if not exists ai_updated_at timestamptz;

-- 4. incident_media extensions (categorized personal evidence + translation + vision caption)
alter table public.incident_media
  add column if not exists translated_transcript text,
  add column if not exists source_language text,
  add column if not exists category text not null default 'auto_sos',
  add column if not exists ai_caption text;

-- 5. incident_dispatches: Command Center -> Victim nearby helpline delivery & service alerts
create table if not exists public.incident_dispatches (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.incidents_public(id) on delete cascade,
  dispatched_by uuid,
  service_name text not null,
  service_type text not null default 'helpline',
  phone text,
  address text,
  distance_km double precision,
  latitude double precision,
  longitude double precision,
  message text,
  sent_to_victim boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.incident_dispatches enable row level security;

drop policy if exists "responders_manage_dispatches" on public.incident_dispatches;
create policy "responders_manage_dispatches"
  on public.incident_dispatches
  for all
  to authenticated
  using (exists (select 1 from public.responders r where r.user_id = auth.uid()))
  with check (exists (select 1 from public.responders r where r.user_id = auth.uid()));

drop policy if exists "victim_reads_own_dispatches" on public.incident_dispatches;
create policy "victim_reads_own_dispatches"
  on public.incident_dispatches
  for select
  to authenticated
  using (
    exists (
      select 1 from public.incidents_public ip
      where ip.id = incident_dispatches.incident_id
        and ip.user_id = auth.uid()
    )
  );

-- 6. Ensure Realtime publication includes all operational tables
do $$
begin
  begin
    alter publication supabase_realtime add table public.incidents_public;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.incidents_private;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.incident_media;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.incident_dispatches;
  exception when duplicate_object then null;
  end;
end $$;

-- 7. RPC: Silent Duress Escalation (keeps victim screen calm while alerting Command Center)
create or replace function public.flag_duress_incident(p_incident_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.incidents_public
  set
    duress_flag = true,
    trigger_reason = 'DURESS_COERCED_CANCEL',
    status = 'active',
    updated_at = now()
  where id = p_incident_id
    and user_id = auth.uid();

  update public.incidents_private
  set
    ai_priority = 'critical',
    ai_priority_score = 10,
    ai_summary = coalesce(ai_summary, '') || ' [DURESS ALERT: Victim entered secret Duress PIN during forced cancellation. Silent response required.]',
    ai_updated_at = now()
  where incident_id = p_incident_id
    and user_id = auth.uid();

  return jsonb_build_object('success', true);
end;
$$;
grant execute on function public.flag_duress_incident(uuid) to authenticated;

-- 8. RPC: Nearby PulseTrack pins (for live map visibility on both Android and iOS)
create or replace function public.get_nearby_pulsetrack_pins()
returns table (
  id uuid,
  latitude double precision,
  longitude double precision,
  status text,
  mode text,
  created_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select id, latitude, longitude, status, mode, created_at
  from public.incidents_public
  where status in ('active', 'acknowledged')
    and latitude is not null
    and longitude is not null
    and created_at > now() - interval '24 hours'
  order by created_at desc
  limit 40;
$$;
grant execute on function public.get_nearby_pulsetrack_pins() to anon, authenticated;

-- 9. Updated RPC: get_family_alert (includes phone, native_place, routes, translated media, helplines)
create or replace function public.get_family_alert(p_incident_id uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_valid boolean;
  v_pub public.incidents_public%rowtype;
  v_priv public.incidents_private%rowtype;
  v_media jsonb;
  v_helplines jsonb;
begin
  if p_incident_id is null or p_token is null or length(p_token) < 16 then
    return null;
  end if;

  v_hash := encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex');

  select exists (
    select 1 from public.family_links
    where incident_id = p_incident_id
      and token_hash = v_hash
      and revoked_at is null
      and expires_at > now()
  ) into v_valid;

  if not v_valid then
    return null;
  end if;

  select * into v_pub from public.incidents_public where id = p_incident_id;
  if not found then
    return null;
  end if;

  select * into v_priv from public.incidents_private where incident_id = p_incident_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id,
    'kind', m.kind,
    'category', m.category,
    'storage_path', m.storage_path,
    'transcript', m.transcript,
    'translated_transcript', m.translated_transcript,
    'ai_caption', m.ai_caption,
    'transcript_status', m.transcript_status,
    'captured_at', m.captured_at
  ) order by m.captured_at desc), '[]'::jsonb)
  into v_media
  from public.incident_media m
  where m.incident_id = p_incident_id
    and m.storage_removed_at is null;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id,
    'service_name', d.service_name,
    'service_type', d.service_type,
    'phone', d.phone,
    'distance_km', d.distance_km,
    'message', d.message,
    'created_at', d.created_at
  ) order by d.created_at desc), '[]'::jsonb)
  into v_helplines
  from public.incident_dispatches d
  where d.incident_id = p_incident_id;

  return jsonb_build_object(
    'incident', jsonb_build_object(
      'id', v_pub.id,
      'status', v_pub.status,
      'mode', v_pub.mode,
      'victim_phone', v_pub.victim_phone,
      'network_state', v_pub.network_state,
      'duress_flag', v_pub.duress_flag,
      'latitude', v_pub.latitude,
      'longitude', v_pub.longitude,
      'accuracy', v_pub.accuracy,
      'battery_pct', v_pub.battery_pct,
      'impact_g', v_pub.impact_g,
      'audio_db', v_pub.audio_db,
      'trigger_reason', v_pub.trigger_reason,
      'transmission_tier', v_pub.transmission_tier,
      'route_start', v_pub.route_start,
      'route_destination', v_pub.route_destination,
      'route_planned', v_pub.route_planned,
      'route_deviated', v_pub.route_deviated,
      'created_at', v_pub.created_at,
      'updated_at', v_pub.updated_at,
      'acknowledged_at', v_pub.acknowledged_at,
      'rescued_at', v_pub.rescued_at
    ),
    'victim', jsonb_build_object(
      'name', coalesce(v_priv.victim_name, v_pub.victim_name, 'Name not provided'),
      'phone', coalesce(v_priv.victim_phone, v_pub.victim_phone),
      'blood_group', v_priv.blood_group,
      'native_place', v_priv.native_place,
      'medical_notes', v_priv.medical_notes
    ),
    'triage', jsonb_build_object(
      'priority', v_priv.ai_priority,
      'priority_score', v_priv.ai_priority_score,
      'summary', v_priv.ai_summary
    ),
    'media', v_media,
    'helplines', v_helplines
  );
end;
$$;
grant execute on function public.get_family_alert(uuid, text) to anon, authenticated;

-- 10. Ensure responder can also mark an incident resolved cleanly from Command Center
create or replace function public.resolve_incident_responder(p_incident_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.responders where user_id = auth.uid()) then
    return jsonb_build_object('success', false, 'code', 'FORBIDDEN');
  end if;
  update public.incidents_public
  set status = 'resolved', resolved_at = now(), updated_at = now()
  where id = p_incident_id;
  return jsonb_build_object('success', true);
end;
$$;
grant execute on function public.resolve_incident_responder(uuid) to authenticated;
