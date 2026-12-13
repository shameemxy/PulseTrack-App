import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  clampFinalScore,
  computeBaseScore,
  labelForScore,
  routeDeviationM,
} from './scoring.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-pulsetrack-secret',
};

const GEMINI_MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const DURESS_MARKER = '[DURESS ALERT';
const DURESS_NOTE =
  ' [DURESS ALERT: Victim entered a wrong or coerced PIN while cancelling. Silent response required.]';

type GeminiResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; error: string };

/** Calls Gemini with a strict JSON schema. Never throws; always returns the real HTTP status on failure. */
async function callGemini(
  parts: Record<string, unknown>[],
  responseSchema: Record<string, unknown>,
  geminiKey: string
): Promise<GeminiResult> {
  try {
    const res = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: 'application/json', responseSchema },
      }),
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 500);
      console.error(`[triage-incident] Gemini ${GEMINI_MODEL} HTTP ${res.status}: ${body}`);
      return { ok: false, status: res.status, error: `Gemini HTTP ${res.status}: ${body}` };
    }
    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      const reason = json?.promptFeedback?.blockReason ?? json?.candidates?.[0]?.finishReason ?? 'empty';
      console.error(`[triage-incident] Gemini returned no content (${reason})`);
      return { ok: false, status: 502, error: `Gemini returned no content (${reason})` };
    }
    return { ok: true, data: JSON.parse(text) as Record<string, unknown> };
  } catch (err) {
    console.error('[triage-incident] Gemini call/parse failed:', err);
    return { ok: false, status: 502, error: `Gemini call failed: ${String(err).slice(0, 200)}` };
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

type AuthResult =
  | { ok: true; uid: string; isResponder: boolean }
  | { ok: false; status: number; error: string };

/**
 * verify_jwt is off at the gateway (publishable-key clients), so every call is authenticated here:
 * the Bearer token must be a real user session, and that user must be a responder or the incident owner.
 */
async function authorize(
  req: Request,
  admin: SupabaseClient,
  incidentOwnerId: string | null
): Promise<AuthResult> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return { ok: false, status: 401, error: 'Missing bearer token' };

  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return { ok: false, status: 401, error: 'Invalid or expired session' };
  const uid = data.user.id;

  const { data: responder } = await admin
    .from('responders')
    .select('user_id')
    .eq('user_id', uid)
    .maybeSingle();
  if (responder) return { ok: true, uid, isResponder: true };

  if (incidentOwnerId && incidentOwnerId === uid) return { ok: true, uid, isResponder: false };
  return { ok: false, status: 403, error: 'Not allowed to triage this incident' };
}

/** Constant-time string compare (both sides hashed first so length never leaks). */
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

/** True when the request carries the DB-side internal secret (pg_net trigger on incident activation). */
async function isInternalCall(req: Request, admin: SupabaseClient): Promise<boolean> {
  const provided = req.headers.get('x-pulsetrack-secret');
  if (!provided) return false;
  const { data } = await admin.rpc('get_internal_secret');
  return typeof data === 'string' && data.length >= 32 && (await safeEqual(provided, data));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const { incident_id, media_id, storage_path, kind } = body as {
      incident_id?: string;
      media_id?: string;
      storage_path?: string;
      kind?: 'audio' | 'photo' | 'video';
    };

    if (!incident_id) return json({ error: 'incident_id required' }, 400);

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const geminiKey = Deno.env.get('GEMINI_API_KEY');
    const supabase = createClient(supabaseUrl, serviceKey);

    const { data: owner } = await supabase
      .from('incidents_public')
      .select('user_id')
      .eq('id', incident_id)
      .maybeSingle();
    const internal = await isInternalCall(req, supabase);
    if (!internal) {
      const auth = await authorize(req, supabase, (owner?.user_id as string | undefined) ?? null);
      if (!auth.ok) return json({ error: auth.error }, auth.status);
    }
    if (!owner) return json({ error: 'Incident not found' }, 404);

    if (internal) {
      // The activation trigger can fire a moment before the client writes incidents_private; wait briefly.
      for (let i = 0; i < 8; i++) {
        const { data: row } = await supabase
          .from('incidents_private')
          .select('incident_id')
          .eq('incident_id', incident_id)
          .maybeSingle();
        if (row) break;
        await new Promise((r) => setTimeout(r, 750));
      }
    }

    const runStartedAt = new Date().toISOString();

    await supabase.from('incidents_private').update({ ai_status: 'processing' }).eq('incident_id', incident_id);

    const [{ data: pub }, { data: priv }] = await Promise.all([
      supabase.from('incidents_public').select('*').eq('id', incident_id).single(),
      supabase.from('incidents_private').select('*').eq('incident_id', incident_id).single(),
    ]);

    if (!pub || !priv) return json({ error: 'Incident not found' }, 404);

    const aiErrors: string[] = [];

    // Step 1: analyse the specific clip that triggered this run, natively (audio/image bytes -> Gemini).
    // The clip must belong to this incident: the service role can read any bucket path, so never trust the caller's path.
    let clipAllowed = false;
    if (media_id && storage_path) {
      const expectedPrefix = `${pub.user_id}/${incident_id}/`;
      if (storage_path.startsWith(expectedPrefix) && !storage_path.includes('..')) {
        const { data: mediaRow } = await supabase
          .from('incident_media')
          .select('id')
          .eq('id', media_id)
          .eq('incident_id', incident_id)
          .eq('storage_path', storage_path)
          .maybeSingle();
        clipAllowed = Boolean(mediaRow);
      }
      if (!clipAllowed) aiErrors.push('Media reference rejected: not part of this incident');
    }

    if (clipAllowed && media_id && storage_path && (kind === 'audio' || kind === 'photo')) {
      if (!geminiKey) {
        aiErrors.push('GEMINI_API_KEY is not configured');
      } else {
        try {
          const dl = await supabase.storage.from('emergency_media').download(storage_path);
          if (dl.error || !dl.data) {
            aiErrors.push(`Storage download failed: ${dl.error?.message ?? 'no data'}`);
          } else {
            const bytes = new Uint8Array(await dl.data.arrayBuffer());
            if (bytes.byteLength >= 4_000_000) {
              aiErrors.push('Media larger than 4MB inline limit; skipped');
            } else {
              const b64 = uint8ToBase64(bytes);
              if (kind === 'audio') {
                const r = await callGemini(
                  [
                    {
                      text:
                        "Listen to this emergency audio clip. Return the exact verbatim transcript in the original spoken language (use 'No intelligible speech detected' if there is only ambient sound), a clear English translation (identical if already English), and the detected language name (e.g. English, Kannada, Hindi, Ambient).",
                    },
                    { inlineData: { mimeType: 'audio/mp4', data: b64 } },
                  ],
                  {
                    type: 'OBJECT',
                    properties: {
                      transcript: { type: 'STRING' },
                      translated_transcript: { type: 'STRING' },
                      source_language: { type: 'STRING' },
                    },
                    required: ['transcript', 'translated_transcript', 'source_language'],
                  },
                  geminiKey
                );
                if (r.ok) {
                  await supabase
                    .from('incident_media')
                    .update({
                      transcript: String(r.data.transcript ?? '').slice(0, 1000) || null,
                      translated_transcript: String(r.data.translated_transcript ?? '').slice(0, 1000) || null,
                      source_language: String(r.data.source_language ?? 'Unknown').slice(0, 40),
                      transcript_status: 'complete',
                    })
                    .eq('id', media_id);
                } else {
                  aiErrors.push(`Audio: ${r.error}`);
                  await supabase.from('incident_media').update({ transcript_status: 'failed' }).eq('id', media_id);
                }
              } else {
                const r = await callGemini(
                  [
                    {
                      text:
                        'Analyze this emergency scene photo for first responders. Describe visible hazards, injuries, lighting, indoor/outdoor environment, or landmarks in 1-2 concise tactical sentences. If the frame is black, extremely dark, blurred, or obstructed (e.g. phone in a pocket or face-down), set usable=false and say so briefly instead of guessing.',
                    },
                    { inlineData: { mimeType: 'image/jpeg', data: b64 } },
                  ],
                  {
                    type: 'OBJECT',
                    properties: { caption: { type: 'STRING' }, usable: { type: 'BOOLEAN' } },
                    required: ['caption', 'usable'],
                  },
                  geminiKey
                );
                if (r.ok) {
                  const caption =
                    r.data.usable === false
                      ? 'No usable scene detail (frame dark or obstructed).'
                      : String(r.data.caption ?? '').slice(0, 600);
                  await supabase
                    .from('incident_media')
                    .update({ ai_caption: caption || null, transcript_status: 'complete' })
                    .eq('id', media_id);
                } else {
                  aiErrors.push(`Photo: ${r.error}`);
                  await supabase.from('incident_media').update({ transcript_status: 'failed' }).eq('id', media_id);
                }
              }
            }
          }
        } catch (mediaErr) {
          console.error('[triage-incident] media analysis error:', mediaErr);
          aiErrors.push(`Media analysis error: ${String(mediaErr).slice(0, 200)}`);
        }
      }
    }

    // Re-read all media (includes the clip just analysed)
    const { data: latestMedia } = await supabase
      .from('incident_media')
      .select('kind, category, transcript, translated_transcript, ai_caption, captured_at')
      .eq('incident_id', incident_id)
      .order('captured_at', { ascending: false })
      .limit(12);

    const mediaList = (latestMedia ?? []) as Record<string, unknown>[];
    const signature = (list: Record<string, unknown>[]) =>
      `${list.length}:${list.filter((m) => m.transcript || m.ai_caption).length}`;
    const mediaSignature = signature(mediaList);
    const mediaSummary = mediaList
      .map(
        (m) =>
          `[${m.category}/${m.kind}] transcript="${m.translated_transcript || m.transcript || ''}" visual="${m.ai_caption || ''}"`
      )
      .join(' | ');

    // ---- Deterministic base score (peak telemetry captured at trigger time, not the later dispatch reading) ----
    const deviationM = routeDeviationM(pub.route_planned, pub.route_deviated);
    const base = computeBaseScore({
      peakMs2: pub.trigger_peak_ms2 as number | null,
      impactG: pub.impact_g as number | null,
      peakDb: pub.trigger_peak_db as number | null,
      audioDb: pub.audio_db as number | null,
      battery: pub.battery_pct as number | null,
      deviationM,
      duress: Boolean(pub.duress_flag),
    });
    const baseScore = base.score;
    const factors = base.factors;

    let adjustment = 0;
    let aiSummary: string | null = null;
    let priorityReason: string | null = null;
    let aiOk = false;

    // ---- Gemini adjustment (-2..+3) ----
    if (!geminiKey) {
      aiErrors.push('GEMINI_API_KEY is not configured');
    } else {
      const triagePrompt = `You are PulseTrack Command Center AI performing real-time emergency triage in India.
Return: "summary" (2 concise tactical sentences for responders with a recommended immediate dispatch action), "priority_adjustment" (integer from -2 to +3 added to the deterministic base score, based ONLY on distress evidence in the transcripts/photo captions: bleeding, screaming, fire, trapped, medical emergency raise it; evidence of a false alarm lowers it; use 0 if there is no evidence), and "priority_reason" (one short line).

LIVE INCIDENT CONTEXT:
- Victim: ${priv.victim_name} (${priv.victim_phone ?? pub.victim_phone ?? 'No phone'})
- Status: ${pub.status} | Duress Flag: ${pub.duress_flag ? 'YES — COERCED CANCEL' : 'No'}
- Mode: ${pub.mode} | Trigger: ${pub.trigger_reason ?? 'Manual'}
- Route Deviation: ${pub.route_start ? `${pub.route_start} -> ${pub.route_destination} (${Math.round(deviationM)} m off route)` : 'None'}
- Telemetry (peak around trigger): Impact=${base.impactMs2.toFixed(1)} m/s², Audio=${Math.round(base.audioDb)}dB, Battery=${pub.battery_pct ?? '?'}%, Network=${pub.network_state ?? 'unknown'}
- Deterministic base score: ${baseScore}/10 (${factors.join(', ') || 'no elevated telemetry'})
- Medical: Blood=${priv.blood_group ?? 'Unknown'}, Native=${priv.native_place ?? 'Unknown'}, Notes=${priv.medical_notes ?? 'None'}
- Evidence Clips (ignore dark/obstructed photo frames): ${mediaSummary || 'None uploaded yet'}`;

      const r = await callGemini(
        [{ text: triagePrompt }],
        {
          type: 'OBJECT',
          properties: {
            summary: { type: 'STRING' },
            priority_adjustment: { type: 'INTEGER' },
            priority_reason: { type: 'STRING' },
          },
          required: ['summary', 'priority_adjustment', 'priority_reason'],
        },
        geminiKey
      );
      if (r.ok) {
        aiOk = true;
        const adj = Number(r.data.priority_adjustment);
        adjustment = Number.isFinite(adj) ? Math.max(-2, Math.min(3, Math.round(adj))) : 0;
        aiSummary = String(r.data.summary ?? '').trim().slice(0, 500) || null;
        priorityReason = String(r.data.priority_reason ?? '').trim().slice(0, 160) || null;
      } else {
        aiErrors.push(`Triage: ${r.error}`);
      }
    }

    const finalScore = clampFinalScore(baseScore, adjustment, Boolean(pub.duress_flag));
    const priority = labelForScore(finalScore);

    const basis = `Base ${baseScore}${adjustment ? ` ${adjustment > 0 ? '+' : ''}${adjustment} AI` : ''}`;
    let summary =
      aiOk && aiSummary
        ? `${aiSummary}${priorityReason ? ` Priority: ${priorityReason}` : ''} [${basis}${factors.length ? `; ${factors.join(', ')}` : ''}]`
        : `AI triage unavailable — deterministic score only (${basis}${factors.length ? `; ${factors.join(', ')}` : ''}). ${String(pub.mode).toUpperCase()} SOS (${pub.trigger_reason ?? 'Manual'}).`;

    // A re-triage must never erase the silent duress explanation.
    if (pub.duress_flag && !summary.includes(DURESS_MARKER)) summary += DURESS_NOTE;

    // Skip the write if media changed while we were thinking: a newer run (triggered by that media) owns the result.
    const { data: freshMedia } = await supabase
      .from('incident_media')
      .select('transcript, ai_caption')
      .eq('incident_id', incident_id)
      .limit(12);
    if (signature((freshMedia ?? []) as Record<string, unknown>[]) !== mediaSignature) {
      const { data: cur } = await supabase
        .from('incidents_private')
        .select('ai_updated_at')
        .eq('incident_id', incident_id)
        .single();
      if (cur?.ai_updated_at && cur.ai_updated_at > runStartedAt) {
        return json({ ok: true, skipped: 'superseded by newer triage run' });
      }
    }

    await supabase
      .from('incidents_private')
      .update({
        ai_status: aiOk ? 'complete' : 'failed',
        ai_summary: summary,
        ai_priority: priority,
        ai_priority_score: finalScore,
        ai_updated_at: new Date().toISOString(),
      })
      .eq('incident_id', incident_id);

    return json({
      ok: aiOk,
      priority,
      priority_score: finalScore,
      base_score: baseScore,
      adjustment,
      summary,
      ...(aiErrors.length ? { ai_errors: aiErrors } : {}),
    });
  } catch (err) {
    console.error('[triage-incident] unhandled error:', err);
    return json({ error: String(err) }, 500);
  }
});
