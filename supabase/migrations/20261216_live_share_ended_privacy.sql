-- An ended live share must not expose the last location, phone, route or battery to anyone holding the old link.
-- The phone also wipes these columns when it ends the share; this makes the public RPC safe even if that write
-- never reached the server (offline / app killed).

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

  if v_row.status = 'ended' then
    return jsonb_build_object(
      'id', v_row.id,
      'display_name', v_row.display_name,
      'status', 'ended',
      'updated_at', v_row.updated_at,
      'expires_at', v_row.expires_at
    );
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
