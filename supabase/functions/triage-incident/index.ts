import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const GEMINI_MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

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

interface LatLng {
  latitude: number;
  longitude: number;
}

function haversineM(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function isPoint(p: unknown): p is LatLng {
  const o = p as LatLng | null;
  return !!o && typeof o.latitude === 'number' && typeof o.longitude === 'number';
}

/** Max distance (m) from any deviated point to the nearest planned-route point. 0 if unknown. */
function routeDeviationM(planned: unknown, deviated: unknown): number {
  if (!Array.isArray(planned) || !Array.isArray(deviated)) return 0;
  const plan = planned.filter(isPoint);
  const dev = deviated.filter(isPoint);
  if (plan.length === 0 || dev.length === 0) return 0;
  let worst = 0;
  for (const d of dev) {
    let nearest = Infinity;
    for (const p of plan) nearest = Math.min(nearest, haversineM(d, p));
    worst = Math.max(worst, nearest);
  }
  return worst;
}

function labelForScore(score: number): 'critical' | 'high' | 'medium' | 'low' {
  if (score >= 9) return 'critical';
  if (score >= 7) return 'high';
  if (score >= 4) return 'medium';
  return 'low';
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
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
    const runStartedAt = new Date().toISOString();

    await supabase.from('incidents_private').update({ ai_status: 'processing' }).eq('incident_id', incident_id);

    const [{ data: pub }, { data: priv }] = await Promise.all([
      supabase.from('incidents_public').select('*').eq('id', incident_id).single(),
      supabase.from('incidents_private').select('*').eq('incident_id', incident_id).single(),
    ]);

    if (!pub || !priv) return json({ error: 'Incident not found' }, 404);

    const aiErrors: string[] = [];

    // Step 1: analyse the specific clip that triggered this run, natively (audio/image bytes -> Gemini)
    if (media_id && storage_path && (kind === 'audio' || kind === 'photo')) {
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

    // ---- Deterministic base score ----
    const impactMs2 = Math.abs((Number(pub.impact_g ?? 1) || 1) - 1) * 9.81;
    const audioDb = Number(pub.audio_db ?? 0) || 0;
    const battery = pub.battery_pct as number | null;
    const deviationM = routeDeviationM(pub.route_planned, pub.route_deviated);
    const factors: string[] = [];
    let baseScore = 3;
    if (impactMs2 > 15) {
      baseScore += 2;
      factors.push(`impact ${impactMs2.toFixed(1)} m/s²`);
    }
    if (audioDb >= 85) {
      baseScore += 2;
      factors.push(`audio ${Math.round(audioDb)} dB`);
    }
    if (battery !== null && battery !== undefined && battery < 20) {
      baseScore += 1;
      factors.push(`battery ${battery}%`);
    }
    if (deviationM > 300) {
      baseScore += 2;
      factors.push(`route deviation ${Math.round(deviationM)} m`);
    }
    if (pub.duress_flag) {
      baseScore = 10;
      factors.push('duress');
    }
    baseScore = Math.min(10, baseScore);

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
- Telemetry: Impact=${impactMs2.toFixed(1)} m/s², Audio=${audioDb}dB, Battery=${pub.battery_pct ?? '?'}%, Network=${pub.network_state ?? 'unknown'}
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

    const finalScore = pub.duress_flag ? 10 : Math.max(1, Math.min(10, baseScore + adjustment));
    const priority = labelForScore(finalScore);

    const basis = `Base ${baseScore}${adjustment ? ` ${adjustment > 0 ? '+' : ''}${adjustment} AI` : ''}`;
    const summary = aiOk && aiSummary
      ? `${aiSummary}${priorityReason ? ` Priority: ${priorityReason}` : ''} [${basis}${factors.length ? `; ${factors.join(', ')}` : ''}]`
      : `AI triage unavailable — deterministic score only (${basis}${factors.length ? `; ${factors.join(', ')}` : ''}). ${String(pub.mode).toUpperCase()} SOS (${pub.trigger_reason ?? 'Manual'}).`;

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
