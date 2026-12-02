import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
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

    if (!incident_id) {
      return new Response(JSON.stringify({ error: 'incident_id required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const geminiKey = Deno.env.get('GEMINI_API_KEY');
    const supabase = createClient(supabaseUrl, serviceKey);

    await supabase
      .from('incidents_private')
      .update({ ai_status: 'processing' })
      .eq('incident_id', incident_id);

    const [{ data: pub }, { data: priv }, { data: allMedia }] = await Promise.all([
      supabase.from('incidents_public').select('*').eq('id', incident_id).single(),
      supabase.from('incidents_private').select('*').eq('incident_id', incident_id).single(),
      supabase
        .from('incident_media')
        .select('*')
        .eq('incident_id', incident_id)
        .order('captured_at', { ascending: false })
        .limit(12),
    ]);

    if (!pub || !priv) {
      return new Response(JSON.stringify({ error: 'Incident not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Step 1: If a specific audio or photo clip triggered this call, analyze it with Gemini multimodal
    if (geminiKey && media_id && storage_path) {
      try {
        const dl = await supabase.storage.from('emergency_media').download(storage_path);
        if (dl.data) {
          const bytes = new Uint8Array(await dl.data.arrayBuffer());
          // Keep payload safe under 4MB inline limit
          if (bytes.byteLength < 4_000_000) {
            const b64 = uint8ToBase64(bytes);
            if (kind === 'audio') {
              const audioPrompt = `Listen to this emergency audio clip. Return strict JSON:
{"transcript":"exact verbatim transcript in original spoken language (or 'No intelligible speech detected' if only ambient sound)","translated_transcript":"clear English translation (same as transcript if already English)","source_language":"detected language name e.g. English, Kannada, Hindi, Ambient"}`;
              const r = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`,
                {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    contents: [
                      {
                        parts: [
                          { text: audioPrompt },
                          { inlineData: { mimeType: 'audio/mp4', data: b64 } },
                        ],
                      },
                    ],
                    generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
                  }),
                }
              );
              if (r.ok) {
                const j = await r.json();
                const txt = j?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (txt) {
                  const parsed = JSON.parse(txt);
                  await supabase
                    .from('incident_media')
                    .update({
                      transcript: String(parsed.transcript ?? '').slice(0, 1000) || null,
                      translated_transcript: String(parsed.translated_transcript ?? '').slice(0, 1000) || null,
                      source_language: String(parsed.source_language ?? 'Unknown').slice(0, 40),
                      transcript_status: 'complete',
                    })
                    .eq('id', media_id);
                }
              }
            } else if (kind === 'photo') {
              const imgPrompt = `Analyze this emergency scene photo for first responders. Return strict JSON:
{"caption":"1-2 concise tactical sentences describing visible hazards, injuries, lighting, indoor/outdoor environment, or landmarks"}`;
              const r = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`,
                {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    contents: [
                      {
                        parts: [
                          { text: imgPrompt },
                          { inlineData: { mimeType: 'image/jpeg', data: b64 } },
                        ],
                      },
                    ],
                    generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
                  }),
                }
              );
              if (r.ok) {
                const j = await r.json();
                const txt = j?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (txt) {
                  const parsed = JSON.parse(txt);
                  await supabase
                    .from('incident_media')
                    .update({
                      ai_caption: String(parsed.caption ?? '').slice(0, 600) || null,
                      transcript_status: 'complete',
                    })
                    .eq('id', media_id);
                }
              }
            }
          }
        }
      } catch (mediaErr) {
        console.warn('[triage-incident] media analysis skipped:', mediaErr);
      }
    }

    // Re-fetch updated media list so triage includes the newly transcribed/captioned clip
    const { data: latestMedia } = await supabase
      .from('incident_media')
      .select('kind, category, transcript, translated_transcript, ai_caption, captured_at')
      .eq('incident_id', incident_id)
      .order('captured_at', { ascending: false })
      .limit(12);

    const mediaSummary = (latestMedia ?? allMedia ?? [])
      .map(
        (m: Record<string, unknown>) =>
          `[${m.category}/${m.kind}] transcript="${m.translated_transcript || m.transcript || ''}" visual="${m.ai_caption || ''}"`
      )
      .join(' | ');

    let priority: 'critical' | 'high' | 'medium' | 'low' = pub.duress_flag
      ? 'critical'
      : pub.mode === 'disaster'
      ? 'critical'
      : 'high';
    let priorityScore = pub.duress_flag ? 10 : pub.mode === 'disaster' ? 9 : 7;
    let summary = `${String(pub.mode).toUpperCase()} SOS (${pub.trigger_reason ?? 'Manual'}). Phone: ${priv.victim_phone ?? pub.victim_phone ?? 'Unknown'}. Battery: ${pub.battery_pct ?? '?'}%.`;

    if (geminiKey) {
      const triagePrompt = `You are PulseTrack Command Center AI performing real-time emergency triage in India.
Return STRICT JSON: {"priority":"critical|high|medium|low","priority_score":1..10,"summary":"2 concise tactical sentences for responders with recommended immediate dispatch action."}

LIVE INCIDENT CONTEXT:
- Victim: ${priv.victim_name} (${priv.victim_phone ?? pub.victim_phone ?? 'No phone'})
- Status: ${pub.status} | Duress Flag: ${pub.duress_flag ? 'YES — COERCED CANCEL' : 'No'}
- Mode: ${pub.mode} | Trigger: ${pub.trigger_reason ?? 'Manual'}
- Route Deviation: ${pub.route_start ? `${pub.route_start} -> ${pub.route_destination}` : 'None'}
- Telemetry: Impact=${pub.impact_g ?? 0}G, Audio=${pub.audio_db ?? 0}dB, Battery=${pub.battery_pct ?? '?'}%, Network=${pub.network_state ?? 'unknown'}
- Medical: Blood=${priv.blood_group ?? 'Unknown'}, Native=${priv.native_place ?? 'Unknown'}, Notes=${priv.medical_notes ?? 'None'}
- Evidence Clips: ${mediaSummary || 'None uploaded yet'}`;

      const aiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: triagePrompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
          }),
        }
      );

      if (aiRes.ok) {
        const aiJson = await aiRes.json();
        const rawText = aiJson?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (rawText) {
          const parsed = JSON.parse(rawText);
          if (['critical', 'high', 'medium', 'low'].includes(parsed.priority)) {
            priority = parsed.priority;
          }
          if (typeof parsed.priority_score === 'number') {
            priorityScore = Math.min(10, Math.max(1, Math.round(parsed.priority_score)));
          }
          if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
            summary = parsed.summary.trim().slice(0, 600);
          }
        }
      }
    }

    if (pub.duress_flag) {
      priority = 'critical';
      priorityScore = 10;
    }

    await supabase
      .from('incidents_private')
      .update({
        ai_status: 'complete',
        ai_summary: summary,
        ai_priority: priority,
        ai_priority_score: priorityScore,
        ai_updated_at: new Date().toISOString(),
      })
      .eq('incident_id', incident_id);

    return new Response(
      JSON.stringify({ ok: true, priority, priority_score: priorityScore, summary }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
