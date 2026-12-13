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

/** Any signed-in session (anonymous sign-in included) may ask; the bare publishable key may not. */
async function requireSession(req: Request): Promise<boolean> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data, error } = await admin.auth.getUser(token);
  return !error && Boolean(data.user);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    // The client falls back to the offline protocol corpus when answer is null.
    if (!(await requireSession(req))) {
      return json({ answer: null, error: 'Sign-in required' }, 401);
    }

    const { query, language = 'English', contextProtocols = [] } = await req.json();
    const geminiKey = Deno.env.get('GEMINI_API_KEY');
    if (!geminiKey || !query) {
      if (!geminiKey) console.error('[survival-rag] GEMINI_API_KEY is not configured');
      return json({ answer: null, error: !geminiKey ? 'GEMINI_API_KEY is not configured' : 'query required' });
    }

    const prompt = `You are PulseTrack's emergency survival assistant in India (112 national, 108 ambulance, 101 fire, 100 police).
Respond in ${language}. Give calm, concise, numbered first-aid or survival steps (max 5 short steps). Do not prescribe drug dosages.
Ground your guidance in these verified protocols when applicable:
${JSON.stringify(contextProtocols).slice(0, 6000)}

User question: ${String(query).slice(0, 350)}`;

    const aiRes = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    });

    if (!aiRes.ok) {
      const detail = (await aiRes.text()).slice(0, 500);
      console.error(`[survival-rag] Gemini ${GEMINI_MODEL} HTTP ${aiRes.status}: ${detail}`);
      return json({ answer: null, error: `Gemini HTTP ${aiRes.status}: ${detail}` });
    }

    const aiJson = await aiRes.json();
    const answer = aiJson?.candidates?.[0]?.content?.parts?.[0]?.text ?? null;
    if (!answer) console.error('[survival-rag] Gemini returned no content');

    return json({ answer });
  } catch (err) {
    console.error('[survival-rag] unhandled error:', err);
    return json({ error: String(err) }, 500);
  }
});
