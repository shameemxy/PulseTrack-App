-- Phase 3: Locked Pre-Alert / server-side Dead-Man's Switch + contact notifications.
-- Flow: the phone inserts a `pending_confirmation` incident at countdown t=0. If the user aborts -> `aborted`.
-- If the countdown expires the phone confirms -> `active`. If the phone vanishes (smashed / dead / offline),
-- pg_cron promotes the row after unlock_at (server clock, now()+12s) with device_lost = true.
-- Becoming `active` fires notify-contacts (Twilio WhatsApp -> SMS fallback) and triage-incident via pg_net.

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- 1. Columns + status constraint ------------------------------------------------------------------------------
alter table public.incidents_public
  add column if not exists unlock_at timestamptz,
  add column if not exists device_lost boolean not null default false,
  add column if not exists confirmed_at timestamptz,
  add column if not exists aborted_at timestamptz,
  add column if not exists contacts_notified_at timestamptz;

alter table public.incidents_public drop constraint if exists incidents_public_status_check;
alter table public.incidents_public add constraint incidents_public_status_check
  check (status in ('pending_confirmation','active','acknowledged','rescued','resolved','aborted'));

create index if not exists incidents_public_pending_unlock_idx
  on public.incidents_public (unlock_at) where status = 'pending_confirmation';

-- 2. Server-side unlock clock (clients can never choose it) -----------------------------------------------------
create or replace function public.set_pending_unlock_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'pending_confirmation' then
    new.unlock_at := now() + interval '12 seconds';
  end if;
  return new;
end $$;

drop trigger if exists incidents_public_unlock on public.incidents_public;
create trigger incidents_public_unlock before insert on public.incidents_public
  for each row execute function public.set_pending_unlock_at();

-- 3. Guard: new lifecycle columns are server-owned --------------------------------------------------------------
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
       or new.contacts_notified_at is distinct from old.contacts_notified_at then
      raise exception 'protected incident columns can only be changed through PulseTrack RPCs'
        using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

-- 4. RLS: insert may start pending; responders never see pending/aborted ----------------------------------------
drop policy if exists incidents_public_insert on public.incidents_public;
create policy incidents_public_insert on public.incidents_public for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status in ('active', 'pending_confirmation')
    and claim_version = 0 and claimed_by_ai is null and acknowledged_by is null
    and acknowledged_at is null and rescued_at is null and resolved_at is null
    and duress_flag = false
    and device_lost = false and confirmed_at is null and aborted_at is null and contacts_notified_at is null
  );

drop policy if exists incidents_public_select on public.incidents_public;
create policy incidents_public_select on public.incidents_public for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      exists (select 1 from public.responders r where r.user_id = (select auth.uid()))
      and status not in ('pending_confirmation', 'aborted')
    )
  );

drop policy if exists incidents_private_select on public.incidents_private;
create policy incidents_private_select on public.incidents_private for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      exists (select 1 from public.responders r where r.user_id = (select auth.uid()))
      and exists (
        select 1 from public.incidents_public p
        where p.id = incidents_private.incident_id and p.status not in ('pending_confirmation', 'aborted')
      )
    )
  );

drop policy if exists incident_media_select on public.incident_media;
create policy incident_media_select on public.incident_media for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      exists (select 1 from public.responders r where r.user_id = (select auth.uid()))
      and exists (
        select 1 from public.incidents_public p
        where p.id = incident_media.incident_id and p.status not in ('pending_confirmation', 'aborted')
      )
    )
  );

create or replace function public.get_nearby_pulsetrack_pins(
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_radius_km double precision default 5
)
returns table(id uuid, latitude double precision, longitude double precision, status text, mode text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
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
    and i.status not in ('pending_confirmation', 'aborted')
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

-- 5. Owner RPCs ---------------------------------------------------------------------------------------------------
create or replace function public.confirm_my_incident(p_incident_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_status text;
begin
  if v_uid is null then
    return jsonb_build_object('success', false, 'code', 'UNAUTHENTICATED');
  end if;

  update public.incidents_public
     set status = 'active', confirmed_at = now()
   where id = p_incident_id and user_id = v_uid and status = 'pending_confirmation'
  returning status into v_status;
  if found then
    return jsonb_build_object('success', true, 'status', v_status);
  end if;

  select status into v_status from public.incidents_public where id = p_incident_id and user_id = v_uid;
  if v_status is null then
    return jsonb_build_object('success', false, 'code', 'NOT_FOUND');
  end if;
  -- Already promoted (by the user's other flush or by the dead-man's switch): idempotent success.
  if v_status in ('active', 'acknowledged', 'rescued', 'resolved') then
    return jsonb_build_object('success', true, 'status', v_status, 'code', 'ALREADY_ACTIVE');
  end if;
  return jsonb_build_object('success', false, 'code', 'ABORTED');
end $$;

create or replace function public.abort_my_incident(p_incident_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_status text;
  v_lost boolean;
  v_confirmed timestamptz;
begin
  if v_uid is null then
    return jsonb_build_object('success', false, 'code', 'UNAUTHENTICATED');
  end if;

  update public.incidents_public
     set status = 'aborted', aborted_at = now()
   where id = p_incident_id and user_id = v_uid and status = 'pending_confirmation'
  returning status into v_status;
  if found then
    return jsonb_build_object('success', true, 'status', v_status);
  end if;

  select status, device_lost, confirmed_at into v_status, v_lost, v_confirmed
    from public.incidents_public where id = p_incident_id and user_id = v_uid;
  if v_status is null then
    return jsonb_build_object('success', false, 'code', 'NOT_FOUND');
  end if;
  if v_status = 'aborted' then
    return jsonb_build_object('success', true, 'status', v_status, 'code', 'ALREADY_ABORTED');
  end if;

  -- Grace window: the dead-man's switch fired while the phone was unreachable, but the owner is back within
  -- 120 s and says they are safe. Closing it fires the "False alarm, I am safe" follow-up to the contacts.
  if v_status = 'active' and v_lost and v_confirmed is not null and now() - v_confirmed < interval '120 seconds' then
    update public.incidents_public set status = 'aborted', aborted_at = now() where id = p_incident_id;
    return jsonb_build_object('success', true, 'status', 'aborted', 'code', 'GRACE_ABORT');
  end if;

  return jsonb_build_object('success', false, 'code', 'NOT_PENDING', 'status', v_status);
end $$;

revoke all on function public.confirm_my_incident(uuid) from public, anon;
revoke all on function public.abort_my_incident(uuid) from public, anon;
grant execute on function public.confirm_my_incident(uuid) to authenticated;
grant execute on function public.abort_my_incident(uuid) to authenticated;

-- 6. Dead-man's switch promotion -----------------------------------------------------------------------------------
create or replace function public.promote_expired_pending()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  with promoted as (
    update public.incidents_public
       set status = 'active',
           device_lost = true,
           confirmed_at = now(),
           trigger_reason = left('DEVICE_LOST_DURING_COUNTDOWN: ' || coalesce(trigger_reason, ''), 80)
     where status = 'pending_confirmation' and unlock_at is not null and unlock_at <= now()
    returning 1
  )
  select count(*) into v_count from promoted;
  return v_count;
end $$;

revoke all on function public.promote_expired_pending() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'dms-promote';
select cron.schedule('dms-promote', '5 seconds', $$select public.promote_expired_pending()$$);

-- 7. Notifications ledger -------------------------------------------------------------------------------------------
create table if not exists public.contact_notifications (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.incidents_public(id) on delete cascade,
  user_id uuid not null,
  contact_name text,
  contact_phone text,
  channel text not null check (channel in ('whatsapp', 'sms', 'none')),
  kind text not null default 'initial' check (kind in ('initial', 'false_alarm')),
  status text not null check (status in ('sent', 'failed', 'skipped')),
  provider_sid text,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists contact_notifications_incident_idx on public.contact_notifications (incident_id, created_at);
alter table public.contact_notifications enable row level security;

drop policy if exists contact_notifications_select_own on public.contact_notifications;
create policy contact_notifications_select_own on public.contact_notifications for select to authenticated
  using (user_id = (select auth.uid()));
-- No insert/update/delete policies: only the notify-contacts Edge Function (service role) writes here.
revoke insert, update, delete on public.contact_notifications from anon, authenticated;
revoke all on public.contact_notifications from anon;

do $$ begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'contact_notifications'
  ) then
    alter publication supabase_realtime add table public.contact_notifications;
  end if;
end $$;

-- 8. Internal secret (Vault) + pg_net trigger ----------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'pulsetrack_internal_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'pulsetrack_internal_secret',
      'Shared secret for DB -> Edge Function calls (x-pulsetrack-secret)'
    );
  end if;
end $$;

-- Edge Functions read the secret here (service_role only), so there is nothing to copy into the dashboard.
create or replace function public.get_internal_secret()
returns text language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'pulsetrack_internal_secret' limit 1;
$$;
revoke all on function public.get_internal_secret() from public, anon, authenticated;
grant execute on function public.get_internal_secret() to service_role;

create or replace function public.notify_on_incident_status()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_secret text;
  v_base constant text := 'https://uchskguarketvgzapvsb.supabase.co/functions/v1';
  v_headers jsonb;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'pulsetrack_internal_secret' limit 1;
  if v_secret is null then
    raise warning 'pulsetrack_internal_secret missing in Vault; contacts not notified for %', new.id;
    return new;
  end if;
  v_headers := jsonb_build_object('Content-Type', 'application/json', 'x-pulsetrack-secret', v_secret);

  if new.status = 'active' and new.contacts_notified_at is null
     and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    perform net.http_post(url := v_base || '/notify-contacts',
      body := jsonb_build_object('incident_id', new.id, 'kind', 'initial'),
      headers := v_headers, timeout_milliseconds := 15000);
    perform net.http_post(url := v_base || '/triage-incident',
      body := jsonb_build_object('incident_id', new.id),
      headers := v_headers, timeout_milliseconds := 15000);
  elsif tg_op = 'UPDATE' and new.status = 'aborted' and old.status = 'active'
        and new.contacts_notified_at is not null then
    perform net.http_post(url := v_base || '/notify-contacts',
      body := jsonb_build_object('incident_id', new.id, 'kind', 'false_alarm'),
      headers := v_headers, timeout_milliseconds := 15000);
  end if;
  return new;
exception when others then
  -- Never block the incident write because a notification call could not be queued.
  raise warning 'notify_on_incident_status failed for %: %', new.id, sqlerrm;
  return new;
end $$;

revoke all on function public.notify_on_incident_status() from public, anon, authenticated;

drop trigger if exists incidents_public_notify on public.incidents_public;
create trigger incidents_public_notify
  after insert or update of status on public.incidents_public
  for each row execute function public.notify_on_incident_status();
