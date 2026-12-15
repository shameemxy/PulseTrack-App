-- Real PulseTrack Live Share Tracking.
-- Owner (authenticated, incl. anonymous sign-in) writes its own row; the public reads ONLY through
-- get_live_share(share_id, token), which checks the SHA-256 token hash and expiry. No anon table access.

create table if not exists public.live_shares (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  token_hash         text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  display_name       text,
  victim_phone       text,
  latitude           double precision,
  longitude          double precision,
  accuracy           double precision,
  battery_pct        int check (battery_pct is null or battery_pct between 0 and 100),
  network_state      text,
  protection_armed   boolean,
  planned_route      jsonb,
  status             text not null default 'active' check (status in ('active','ended')),
  active_incident_id uuid,
  updated_at         timestamptz not null default now(),
  expires_at         timestamptz not null default now() + interval '12 hours'
);
create index if not exists live_shares_user_idx on public.live_shares (user_id, status);
create index if not exists live_shares_expiry_idx on public.live_shares (expires_at);

revoke all on public.live_shares from anon, authenticated;
grant select, insert on public.live_shares to authenticated;
grant update (display_name, victim_phone, latitude, longitude, accuracy, battery_pct, network_state,
              protection_armed, planned_route, status, active_incident_id, updated_at)
  on public.live_shares to authenticated;

alter table public.live_shares enable row level security;

create policy live_shares_select on public.live_shares
  for select to authenticated using (user_id = (select auth.uid()));
create policy live_shares_insert on public.live_shares
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy live_shares_update on public.live_shares
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create or replace function public.get_live_share(p_share_id uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row public.live_shares%rowtype;
  v_inc_status text;
begin
  if p_share_id is null or p_token is null or length(p_token) < 16 then
    return null;
  end if;

  select * into v_row from public.live_shares
   where id = p_share_id
     and token_hash = encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex')
     and expires_at > now();
  if not found then
    return null;
  end if;

  if v_row.active_incident_id is not null then
    select status into v_inc_status from public.incidents_public where id = v_row.active_incident_id;
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'display_name', v_row.display_name,
    'victim_phone', v_row.victim_phone,
    'latitude', v_row.latitude,
    'longitude', v_row.longitude,
    'accuracy', v_row.accuracy,
    'battery_pct', v_row.battery_pct,
    'network_state', v_row.network_state,
    'protection_armed', v_row.protection_armed,
    'planned_route', v_row.planned_route,
    'status', v_row.status,
    'active_incident_id', v_row.active_incident_id,
    'incident_status', v_inc_status,
    'updated_at', v_row.updated_at,
    'expires_at', v_row.expires_at
  );
end;
$$;
revoke all on function public.get_live_share(uuid, text) from public;
grant execute on function public.get_live_share(uuid, text) to anon, authenticated;

-- Retention: called by purge-expired (service role only).
create or replace function public.purge_expired_live_shares()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare n integer;
begin
  delete from public.live_shares where expires_at < now() or (status = 'ended' and updated_at < now() - interval '1 hour');
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.purge_expired_live_shares() from public, anon, authenticated;
grant execute on function public.purge_expired_live_shares() to service_role;
