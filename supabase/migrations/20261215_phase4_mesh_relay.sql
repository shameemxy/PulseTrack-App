-- Phase 4: BLE mesh relay. A nearby online phone forwards a victim's BLE distress packet to the `mesh-relay`
-- Edge Function, which inserts an ACTIVE, UNVERIFIED incident (transmission_tier = 'tier3_ble').

-- 1. originHash -> user lookup. originHash = first 6 bytes of SHA-256('pulsetrack-origin:' || normalized phone). -----
alter table public.user_profiles add column if not exists origin_hash bytea;

create or replace function public.compute_origin_hash(p_phone text)
returns bytea language sql immutable set search_path = '' as $$
  select case
    when p_phone is null or regexp_replace(p_phone, '[\s\-().]', '', 'g') !~ '^\+?[0-9]{5,15}$' then null
    else substring(
      sha256(convert_to('pulsetrack-origin:' || regexp_replace(p_phone, '[\s\-().]', '', 'g'), 'UTF8'))
      from 1 for 6)
  end;
$$;

create or replace function public.set_origin_hash()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.origin_hash := public.compute_origin_hash(new.phone);
  return new;
end $$;

drop trigger if exists user_profiles_origin_hash on public.user_profiles;
create trigger user_profiles_origin_hash before insert or update of phone on public.user_profiles
  for each row execute function public.set_origin_hash();

update public.user_profiles set origin_hash = public.compute_origin_hash(phone) where phone is not null;
create index if not exists user_profiles_origin_hash_idx on public.user_profiles (origin_hash) where origin_hash is not null;

-- 2. Incident columns -------------------------------------------------------------------------------------------
alter table public.incidents_public alter column user_id drop not null; -- unverified relays may have no known owner
alter table public.incidents_public
  add column if not exists source text not null default 'device',
  add column if not exists relayed_by uuid references auth.users (id) on delete set null,
  add column if not exists mesh_origin_key text;

alter table public.incidents_public drop constraint if exists incidents_public_source_check;
alter table public.incidents_public add constraint incidents_public_source_check check (source in ('device', 'mesh_relay'));
alter table public.incidents_public drop constraint if exists incidents_public_owner_check;
alter table public.incidents_public add constraint incidents_public_owner_check
  check (user_id is not null or source = 'mesh_relay');

create unique index if not exists incidents_public_mesh_origin_key_uq
  on public.incidents_public (mesh_origin_key) where mesh_origin_key is not null;

-- 3. Guard + RLS: the new columns are server-owned; clients can never insert a mesh_relay row ------------------------
create or replace function public.guard_incident_client_update()
returns trigger language plpgsql set search_path = '' as $$
begin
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
       or new.created_at is distinct from old.created_at
       or new.unlock_at is distinct from old.unlock_at
       or new.device_lost is distinct from old.device_lost
       or new.confirmed_at is distinct from old.confirmed_at
       or new.aborted_at is distinct from old.aborted_at
       or new.contacts_notified_at is distinct from old.contacts_notified_at
       or new.source is distinct from old.source
       or new.relayed_by is distinct from old.relayed_by
       or new.mesh_origin_key is distinct from old.mesh_origin_key then
      raise exception 'protected incident columns can only be changed through PulseTrack RPCs'
        using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop policy if exists incidents_public_insert on public.incidents_public;
create policy incidents_public_insert on public.incidents_public for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status in ('active', 'pending_confirmation')
    and claim_version = 0 and claimed_by_ai is null and acknowledged_by is null
    and acknowledged_at is null and rescued_at is null and resolved_at is null
    and duress_flag = false
    and device_lost = false and confirmed_at is null and aborted_at is null and contacts_notified_at is null
    and source = 'device' and relayed_by is null and mesh_origin_key is null
  );

-- A relaying phone may see the incident it forwarded (receipt), nothing more.
drop policy if exists incidents_public_select on public.incidents_public;
create policy incidents_public_select on public.incidents_public for select to authenticated
  using (
    user_id = (select auth.uid())
    or relayed_by = (select auth.uid())
    or (
      exists (select 1 from public.responders r where r.user_id = (select auth.uid()))
      and status not in ('pending_confirmation', 'aborted')
    )
  );

-- 4. Relay ledger used for rate limiting (service role only) ---------------------------------------------------------
create table if not exists public.mesh_relay_events (
  id uuid primary key default gen_random_uuid(),
  relayed_by uuid not null references auth.users (id) on delete cascade,
  mesh_origin_key text not null,
  outcome text not null,
  created_at timestamptz not null default now()
);
create index if not exists mesh_relay_events_rate_idx on public.mesh_relay_events (relayed_by, created_at desc);
alter table public.mesh_relay_events enable row level security; -- no policies: service role only
revoke all on public.mesh_relay_events from anon, authenticated;

-- 5. Lookup RPC (service role only): ambiguous or unknown hashes resolve to nothing -----------------------------------
create or replace function public.resolve_origin_hash(p_hash text)
returns table (user_id uuid, full_name text, phone text, blood_group text, medical_notes text, native_place text)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.full_name, p.phone, p.blood_group, p.medical_notes, p.native_place
  from public.user_profiles p
  where p.origin_hash = decode(p_hash, 'hex')
    and (select count(*) from public.user_profiles q where q.origin_hash = decode(p_hash, 'hex')) = 1;
$$;
revoke all on function public.resolve_origin_hash(text) from public, anon, authenticated;
grant execute on function public.resolve_origin_hash(text) to service_role;
