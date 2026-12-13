import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const GEMINI_MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/** CCAI exposes live victim telemetry, so only signed-in responders may call it. */
async function requireResponder(req: Request): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return { ok: false, status: 401, error: 'Missing bearer token' };

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return { ok: false, status: 401, error: 'Invalid or expired session' };

  const { data: responder } = await admin
    .from('responders')
    .select('user_id')
    .eq('user_id', data.user.id)
    .maybeSingle();
  if (!responder) return { ok: false, status: 403, error: 'Responder access required' };
  return { ok: true };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const auth = await requireResponder(req);
    if (!auth.ok) return json({ answer: null, error: auth.error }, auth.status);

    const { query, incidents = [], focusIncident = null } = await req.json();
    const geminiKey = Deno.env.get('GEMINI_API_KEY');

    if (!query || !String(query).trim()) {
      return json({ answer: 'Please enter a question for CCAI.' });
    }

    if (!geminiKey) {
      console.error('[ccai-copilot] GEMINI_API_KEY is not configured');
      return json({ answer: null, error: 'GEMINI_API_KEY is not configured on Supabase Edge Functions.' }, 503);
    }

    const prompt = `You are CCAI, the PulseTrack Emergency Command Center AI Copilot in India.
Answer the commander's question concisely, factually, and tactically using ONLY the live incident telemetry below.
Always refer to victims by their Name and Phone Number. Highlight critical priorities, low battery (<20%), duress flags, and route deviations.
Use the transcripts (already translated to English), photo captions and AI summaries when present.

FOCUS INCIDENT (if viewing a single victim):
${focusIncident ? JSON.stringify(focusIncident) : 'None (Global Dashboard View)'}

ALL LIVE INCIDENTS:
${JSON.stringify(incidents).slice(0, 14000)}

COMMANDER QUESTION:
${String(query).slice(0, 500)}`;

    const aiRes = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    });

    if (!aiRes.ok) {
      const detail = (await aiRes.text()).slice(0, 500);
      console.error(`[ccai-copilot] Gemini ${GEMINI_MODEL} HTTP ${aiRes.status}: ${detail}`);
      return json({ answer: null, error: `Gemini HTTP ${aiRes.status}: ${detail}` }, 502);
    }

    const aiJson = await aiRes.json();
    const answer = aiJson?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!answer) {
      const reason = aiJson?.promptFeedback?.blockReason ?? aiJson?.candidates?.[0]?.finishReason ?? 'empty';
      console.error(`[ccai-copilot] Gemini returned no content (${reason})`);
      return json({ answer: null, error: `Gemini returned no content (${reason})` }, 502);
    }

    return json({ answer });
  } catch (err) {
    console.error('[ccai-copilot] unhandled error:', err);
    return json({ error: String(err) }, 500);
  }
});
