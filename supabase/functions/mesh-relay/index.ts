import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { meshKey, parseRelayRequest } from './validate.ts';

/**
 * mesh-relay: a phone that heard a PulseTrack BLE distress beacon and has internet forwards the decoded packet here.
 * - JWT required (verify_jwt on, plus getUser() so only real sessions pass). Rate limited per relaying account.
 * - Creates ONE active incident per (originHash + incidentPrefix), marked source = 'mesh_relay' and unverified.
 * - Tries originHash -> user_profiles; if it resolves, the victim's profile/contacts are attached. Otherwise the
 *   incident has no owner and is shown as "UNVERIFIED MESH RELAY".
 * - Contacts are notified by the incidents_public activation trigger (notify-contacts), not by this function.
 */

const MAX_PER_MINUTE = 10;
const MAX_PER_HOUR = 60;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const uuidBounds = (prefix: string) => ({
  lo: `${prefix}-0000-0000-0000-000000000000`,
  hi: `${prefix}-ffff-ffff-ffff-ffffffffffff`,
});

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return json({ error: 'Missing bearer token' }, 401);
  const { data: auth, error: authErr } = await admin.auth.getUser(token);
  if (authErr || !auth.user) return json({ error: 'Invalid or expired session' }, 401);
  const relayer = auth.user.id;

  let parsed;
  try {
    parsed = parseRelayRequest(await req.json());
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  const r = parsed.value;
  const key = meshKey(r);

  try {
    // --- rate limit (counts every accepted call, including duplicates) ---
    const now = Date.now();
    const [{ count: lastMinute }, { count: lastHour }] = await Promise.all([
      admin.from('mesh_relay_events').select('id', { count: 'exact', head: true })
        .eq('relayed_by', relayer).gte('created_at', new Date(now - 60_000).toISOString()),
      admin.from('mesh_relay_events').select('id', { count: 'exact', head: true })
        .eq('relayed_by', relayer).gte('created_at', new Date(now - 3_600_000).toISOString()),
    ]);
    if ((lastMinute ?? 0) >= MAX_PER_MINUTE || (lastHour ?? 0) >= MAX_PER_HOUR) {
      return json({ error: 'Rate limit exceeded' }, 429);
    }
    const log = (outcome: string) =>
      admin.from('mesh_relay_events').insert({ relayed_by: relayer, mesh_origin_key: key, outcome });

    // --- already relayed by someone: refresh position only ---
    const { data: existingRelay } = await admin
      .from('incidents_public').select('id, status').eq('mesh_origin_key', key).maybeSingle();
    if (existingRelay) {
      if (r.latitude !== null && existingRelay.status === 'active') {
        await admin.from('incidents_public').update({
          latitude: r.latitude, longitude: r.longitude, battery_pct: r.battery,
          location_updated_at: new Date().toISOString(),
        }).eq('id', existingRelay.id);
      }
      await log('duplicate');
      return json({ ok: true, status: 'duplicate', incident_id: existingRelay.id });
    }

    // --- originHash -> victim profile (null when unknown or ambiguous) ---
    const { data: matches } = await admin.rpc('resolve_origin_hash', { p_hash: r.originHash });
    const profile = Array.isArray(matches) && matches.length === 1 ? matches[0] : null;

    // --- the victim's own phone already reported this incident over the internet / SMS: nothing to add ---
    if (profile) {
      const { lo, hi } = uuidBounds(r.incidentPrefix);
      const { data: own } = await admin.from('incidents_public').select('id')
        .eq('user_id', profile.user_id).gte('id', lo).lte('id', hi).limit(1);
      if (own && own.length > 0) {
        await log('already_known');
        return json({ ok: true, status: 'already_known', incident_id: own[0].id });
      }
    }

    const duress = (r.flags & 2) !== 0;
    const createdAt = new Date(now - r.minutesSinceTrigger * 60_000).toISOString();
    const incidentId = crypto.randomUUID();
    const victimName = profile?.full_name?.trim()
      ? `${profile.full_name.trim()} (UNVERIFIED MESH RELAY)`
      : 'UNVERIFIED MESH RELAY';

    const { error: insErr } = await admin.from('incidents_public').insert({
      id: incidentId,
      user_id: profile?.user_id ?? null,
      latitude: r.latitude,
      longitude: r.longitude,
      battery_pct: r.battery,
      mode: 'default',
      trigger_reason: 'MESH_RELAY_UNVERIFIED',
      status: 'active',
      transmission_tier: 'tier3_ble',
      network_state: 'mesh',
      duress_flag: duress,
      victim_name: victimName,
      victim_phone: profile?.phone ?? null,
      source: 'mesh_relay',
      relayed_by: relayer,
      mesh_origin_key: key,
      created_at: createdAt,
      location_updated_at: r.latitude !== null ? new Date().toISOString() : null,
    });
    if (insErr) {
      if (insErr.code === '23505') {
        await log('duplicate');
        return json({ ok: true, status: 'duplicate' });
      }
      console.error('[mesh-relay] incident insert failed:', insErr.message);
      return json({ error: 'Could not record incident' }, 500);
    }

    if (profile) {
      const { data: contacts } = await admin.from('emergency_contacts').select('name, relationship, phone')
        .eq('user_id', profile.user_id).limit(5);
      const { error: privErr } = await admin.from('incidents_private').insert({
        incident_id: incidentId,
        user_id: profile.user_id,
        victim_name: profile.full_name?.trim() || 'Name not provided',
        victim_phone: profile.phone,
        blood_group: profile.blood_group,
        medical_notes: profile.medical_notes,
        native_place: profile.native_place,
        ice_contacts: contacts ?? [],
      });
      if (privErr) console.error('[mesh-relay] incidents_private insert failed:', privErr.message);
    }

    await log('created');
    return json({
      ok: true,
      status: 'created',
      incident_id: incidentId,
      origin_resolved: Boolean(profile),
      contacts_notification: profile ? 'queued by incident activation trigger' : 'skipped: origin unknown',
    });
  } catch (err) {
    console.error('[mesh-relay] unhandled error:', err);
    return json({ error: String(err).slice(0, 300) }, 500);
  }
});
