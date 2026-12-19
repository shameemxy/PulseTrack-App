import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { normalizePhone } from './phone.ts';

/**
 * notify-contacts: tells a victim's emergency contacts about an SOS (WhatsApp first, SMS fallback) and, if the
 * victim aborts during the 120 s dead-man's-switch grace window, sends a "False alarm, I am safe" follow-up.
 *
 * Called ONLY by the database (pg_net trigger on incidents_public) with the x-pulsetrack-secret header.
 * Every delivery attempt, success or real Twilio error, is written to contact_notifications. Nothing is faked:
 * when Twilio secrets are missing the function records a 'skipped' row saying so and still returns 200.
 */

type Kind = 'initial' | 'false_alarm';
interface Contact {
  name: string;
  phone: string;
}
interface SendResult {
  ok: boolean;
  sid?: string;
  error?: string;
}

const MAX_CONTACTS = 5;
const DEFAULT_WA_SANDBOX_FROM = 'whatsapp:+14155238886';
const NAME_NOT_PROVIDED = 'Name not provided';
const MEDICAL_MAX_CHARS_CHAT = 160;
const MEDICAL_MAX_CHARS_SMS = 80;

interface MessageFields {
  name: string;
  age: number | null;
  blood: string | null;
  medical: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  batteryPct: number | null;
  notes: string[];
  link: string;
}

function trimMedical(notes: string, max: number): string {
  const flat = notes.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Same fields and order as the app's shareMessage.ts (Name, Age, Blood, Medical, Location +/- accuracy, Battery,
 * link); empty fields are omitted. `notes` carry the server-only facts (phone went silent, Bluetooth relay).
 */
function buildSosMessage(f: MessageFields): string {
  const lines = ['URGENT: PulseTrack SOS'];
  const identity: string[] = [];
  if (f.name) identity.push(`Name: ${f.name}`);
  if (f.age !== null) identity.push(`Age: ${f.age}`);
  if (f.blood) identity.push(`Blood: ${f.blood}`);
  if (identity.length) lines.push(identity.join(' · '));
  lines.push(...f.notes);
  if (f.medical) lines.push(`Medical: ${f.medical}`);
  if (f.latitude !== null && f.longitude !== null) {
    const acc = f.accuracyM !== null && f.accuracyM > 0 ? ` (±${Math.round(f.accuracyM)} m)` : '';
    lines.push(`Location: ${f.latitude.toFixed(5)}, ${f.longitude.toFixed(5)}${acc}`);
  }
  if (f.batteryPct !== null) lines.push(`Battery: ${Math.round(f.batteryPct)}%`);
  if (f.link) lines.push(`Track live: ${f.link}`);
  return lines.join('\n');
}

const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Constant-time compare: both sides are hashed to equal length first, then XOR-folded. */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

async function sha256Hex(text: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

async function twilioSend(
  accountSid: string,
  authToken: string,
  params: Record<string, string>
): Promise<SendResult> {
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(`${accountSid}:${authToken}`)}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params),
    });
    const text = await res.text();
    let body: { sid?: string; code?: number; message?: string } = {};
    try {
      body = JSON.parse(text);
    } catch {
      /* non-JSON error body */
    }
    if (!res.ok) {
      const error = `Twilio HTTP ${res.status}${body.code ? ` (code ${body.code})` : ''}: ${
        body.message ?? text.slice(0, 200)
      }`;
      console.error(`[notify-contacts] ${error}`);
      return { ok: false, error: error.slice(0, 400) };
    }
    return { ok: true, sid: body.sid };
  } catch (err) {
    const error = `Twilio request failed: ${String(err).slice(0, 200)}`;
    console.error(`[notify-contacts] ${error}`);
    return { ok: false, error };
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const supabase: SupabaseClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  // --- Auth: internal secret only, constant-time ---
  const provided = req.headers.get('x-pulsetrack-secret') ?? '';
  const { data: expected } = await supabase.rpc('get_internal_secret');
  if (
    !provided ||
    typeof expected !== 'string' ||
    expected.length < 32 ||
    !(await safeEqual(provided, expected))
  ) {
    return json({ error: 'Unauthorized' }, 401);
  }

  try {
    const body = (await req.json()) as { incident_id?: string; kind?: Kind };
    const incidentId = body.incident_id;
    const kind: Kind = body.kind === 'false_alarm' ? 'false_alarm' : 'initial';
    if (!incidentId) return json({ error: 'incident_id required' }, 400);

    const sid = Deno.env.get('TWILIO_ACCOUNT_SID');
    const token = Deno.env.get('TWILIO_AUTH_TOKEN');
    const waFrom = Deno.env.get('TWILIO_WHATSAPP_FROM') ?? DEFAULT_WA_SANDBOX_FROM;
    const waContentSid =
      kind === 'false_alarm'
        ? Deno.env.get('TWILIO_WHATSAPP_FALSE_ALARM_CONTENT_SID')
        : Deno.env.get('TWILIO_WHATSAPP_CONTENT_SID');
    const smsFrom = Deno.env.get('TWILIO_SMS_FROM');
    const smsService = Deno.env.get('TWILIO_MESSAGING_SERVICE_SID');
    const webBase = (Deno.env.get('PULSETRACK_WEB_BASE_URL') ?? '').replace(/\/+$/, '');

    const { data: pub } = await supabase
      .from('incidents_public')
      .select(
        'id, user_id, status, victim_name, device_lost, contacts_notified_at, source, latitude, longitude, accuracy, battery_pct'
      )
      .eq('id', incidentId)
      .maybeSingle();
    if (!pub) return json({ error: 'Incident not found' }, 404);
    // Unverified mesh relay whose origin phone could not be identified: there are no contacts to tell.
    if (!pub.user_id) return json({ ok: true, skipped: 'incident has no known owner (unverified mesh relay)' });
    const isMeshRelay = pub.source === 'mesh_relay';
    const userId = pub.user_id as string;

    const record = async (row: {
      contact_name: string | null;
      contact_phone: string | null;
      channel: 'whatsapp' | 'sms' | 'none';
      status: 'sent' | 'failed' | 'skipped';
      provider_sid?: string;
      error?: string;
    }) => {
      const { error } = await supabase
        .from('contact_notifications')
        .insert({ incident_id: incidentId, user_id: userId, kind, ...row });
      if (error) console.error('[notify-contacts] ledger insert failed:', error.message);
    };

    let contacts: Contact[] = [];
    let medicalProfile: { age: number | null; blood: string | null; notes: string } = { age: null, blood: null, notes: '' };

    if (kind === 'initial') {
      // Idempotent claim: only the call that flips contacts_notified_at null -> now() proceeds.
      const { data: claimed } = await supabase
        .from('incidents_public')
        .update({ contacts_notified_at: new Date().toISOString() })
        .eq('id', incidentId)
        .eq('status', 'active')
        .is('contacts_notified_at', null)
        .select('id');
      if (!claimed || claimed.length === 0) {
        return json({ ok: true, skipped: 'not active or already notified' });
      }

      // The activation trigger can fire a moment before the phone writes incidents_private; wait briefly.
      let priv: {
        victim_name?: string;
        ice_contacts?: unknown;
        age?: number | null;
        blood_group?: string | null;
        medical_notes?: string | null;
      } | null = null;
      for (let i = 0; i < 8; i++) {
        const { data } = await supabase
          .from('incidents_private')
          .select('victim_name, ice_contacts, age, blood_group, medical_notes')
          .eq('incident_id', incidentId)
          .maybeSingle();
        if (data) {
          priv = data;
          break;
        }
        await new Promise((r) => setTimeout(r, 750));
      }

      const fromIce = Array.isArray(priv?.ice_contacts) ? (priv!.ice_contacts as Record<string, unknown>[]) : [];
      let raw = fromIce.map((c) => ({ name: String(c?.name ?? ''), phone: String(c?.phone ?? '') }));
      if (raw.filter((c) => c.phone).length === 0) {
        const { data: saved } = await supabase
          .from('emergency_contacts')
          .select('name, phone')
          .eq('user_id', userId);
        raw = (saved ?? []).map((c) => ({ name: String(c.name ?? ''), phone: String(c.phone ?? '') }));
      }
      contacts = raw.slice(0, MAX_CONTACTS);
      medicalProfile = {
        age: numOrNull(priv?.age),
        blood: priv?.blood_group?.trim() || null,
        notes: String(priv?.medical_notes ?? ''),
      };
      (pub as Record<string, unknown>).victim_name =
        priv?.victim_name || (pub.victim_name as string | null) || null;
    } else {
      // Follow-up goes to exactly the people who were told about the SOS.
      if (!pub.contacts_notified_at) return json({ ok: true, skipped: 'contacts were never notified' });
      const { data: prior } = await supabase
        .from('contact_notifications')
        .select('contact_name, contact_phone, kind, status')
        .eq('incident_id', incidentId);
      const rows = prior ?? [];
      if (rows.some((r) => r.kind === 'false_alarm')) return json({ ok: true, skipped: 'follow-up already sent' });
      const seen = new Set<string>();
      for (const r of rows) {
        if (r.kind === 'initial' && r.status === 'sent' && r.contact_phone && !seen.has(r.contact_phone)) {
          seen.add(r.contact_phone);
          contacts.push({ name: String(r.contact_name ?? ''), phone: String(r.contact_phone) });
        }
      }
    }

    const victim = String(pub.victim_name ?? '').trim() || 'A PulseTrack user';
    const knownName = String(pub.victim_name ?? '').trim();
    const messageFields = (medicalMax: number, link: string): MessageFields => {
      const notes: string[] = [];
      if (pub.device_lost) notes.push('Their phone stopped responding during the safety countdown.');
      if (isMeshRelay) notes.push('Relayed over Bluetooth by a nearby phone; unverified, location may be approximate.');
      return {
        name: knownName && knownName !== NAME_NOT_PROVIDED ? knownName : '',
        age: medicalProfile.age,
        blood: medicalProfile.blood,
        medical: trimMedical(medicalProfile.notes, medicalMax),
        latitude: numOrNull(pub.latitude),
        longitude: numOrNull(pub.longitude),
        accuracyM: numOrNull(pub.accuracy),
        batteryPct: numOrNull(pub.battery_pct),
        notes,
        link,
      };
    };

    if (contacts.length === 0) {
      await record({
        contact_name: null,
        contact_phone: null,
        channel: 'none',
        status: 'skipped',
        error: kind === 'initial' ? 'No emergency contacts on file' : 'No contacts had received the alert',
      });
      return json({ ok: true, notified: 0, note: 'no contacts' });
    }

    const twilioReady = Boolean(sid && token);
    const waReady = twilioReady && Boolean(waFrom);
    const smsReady = twilioReady && Boolean(smsFrom || smsService);
    const warnings: string[] = [];
    if (!twilioReady) warnings.push('TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN not set');
    if (kind === 'initial' && !webBase) warnings.push('PULSETRACK_WEB_BASE_URL not set; message sent without tracking link');

    const results = await Promise.all(
      contacts.map(async (c) => {
        const phone = normalizePhone(c.phone);
        const name = c.name || null;
        if (!phone) {
          await record({ contact_name: name, contact_phone: c.phone || null, channel: 'none', status: 'failed', error: 'Invalid phone number' });
          return 'invalid';
        }
        if (!twilioReady) {
          await record({
            contact_name: name,
            contact_phone: phone,
            channel: 'none',
            status: 'skipped',
            error: 'Twilio is not configured on the server (no message was sent)',
          });
          return 'skipped';
        }

        // --- compose message ---
        let link = '';
        if (kind === 'initial') {
          const raw = new Uint8Array(32);
          crypto.getRandomValues(raw);
          const familyToken = toHex(raw);
          const { error: linkErr } = await supabase.from('family_links').insert({
            incident_id: incidentId,
            user_id: userId,
            token_hash: await sha256Hex(familyToken),
          });
          if (linkErr) {
            console.error('[notify-contacts] family_links insert failed:', linkErr.message);
          } else if (webBase) {
            link = `${webBase}/alert/${incidentId}?token=${familyToken}`;
          }
        }
        const falseAlarmText = `PulseTrack update: False alarm, I am safe. - ${victim}`;
        // WhatsApp carries the longer medical excerpt; SMS stays short (every extra segment costs more).
        const chatText = kind === 'initial' ? buildSosMessage(messageFields(MEDICAL_MAX_CHARS_CHAT, link)) : falseAlarmText;
        const smsText = kind === 'initial' ? buildSosMessage(messageFields(MEDICAL_MAX_CHARS_SMS, link)) : falseAlarmText;

        // --- WhatsApp first ---
        let waError: string | null = null;
        if (waReady) {
          const params: Record<string, string> = { To: `whatsapp:${phone}`, From: waFrom };
          if (waContentSid) {
            params.ContentSid = waContentSid;
            params.ContentVariables = JSON.stringify({ '1': victim, '2': link || 'n/a' });
          } else {
            params.Body = chatText;
          }
          const wa = await twilioSend(sid!, token!, params);
          if (wa.ok) {
            await record({ contact_name: name, contact_phone: phone, channel: 'whatsapp', status: 'sent', provider_sid: wa.sid });
            return 'whatsapp';
          }
          waError = wa.error ?? 'WhatsApp send failed';
          await record({ contact_name: name, contact_phone: phone, channel: 'whatsapp', status: 'failed', error: waError });
        }

        // --- SMS fallback ---
        if (!smsReady) {
          if (!waReady) {
            await record({
              contact_name: name,
              contact_phone: phone,
              channel: 'none',
              status: 'skipped',
              error: 'No Twilio sender configured',
            });
          } else {
            await record({
              contact_name: name,
              contact_phone: phone,
              channel: 'sms',
              status: 'skipped',
              error: 'SMS fallback not configured (TWILIO_SMS_FROM or TWILIO_MESSAGING_SERVICE_SID)',
            });
          }
          return 'failed';
        }
        const smsParams: Record<string, string> = { To: phone, Body: smsText };
        if (smsService) smsParams.MessagingServiceSid = smsService;
        else smsParams.From = smsFrom!;
        const sms = await twilioSend(sid!, token!, smsParams);
        if (sms.ok) {
          await record({ contact_name: name, contact_phone: phone, channel: 'sms', status: 'sent', provider_sid: sms.sid });
          return 'sms';
        }
        await record({ contact_name: name, contact_phone: phone, channel: 'sms', status: 'failed', error: sms.error });
        return 'failed';
      })
    );

    return json({
      ok: true,
      kind,
      whatsapp: results.filter((r) => r === 'whatsapp').length,
      sms: results.filter((r) => r === 'sms').length,
      failed: results.filter((r) => r === 'failed' || r === 'invalid').length,
      skipped: results.filter((r) => r === 'skipped').length,
      ...(warnings.length ? { warnings } : {}),
    });
  } catch (err) {
    console.error('[notify-contacts] unhandled error:', err);
    return json({ error: String(err).slice(0, 300) }, 500);
  }
});
