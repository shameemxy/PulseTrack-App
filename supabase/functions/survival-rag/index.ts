import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const GEMINI_MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const MAX_QUERY = 1000;
const MAX_TURN = 600;
const MAX_PROTOCOLS = 6;
const PHONE_RE = /^(?:\d{3,6}|1800\d{6,7})$/;
const BLOCKED_FINISH = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION']);

const SYSTEM_INSTRUCTION = `You are PulseTrack's emergency survival assistant for people in India.
Indian helplines: 112 national emergency, 108 ambulance, 102 maternity transport, 101 fire, 100 police, 181 women helpline, 1091 police women helpline, 1098 Childline, 1930 cyber fraud, 14416 Tele-MANAS mental health, 1078 NDMA disaster control room, 1906 LPG emergency, 1800-116-117 AIIMS poison information.

Policy:
1. When the retrieved protocols cover the question, follow them, set source_type "protocol" and list the ids you used in grounded_protocol_ids. Mention protocol titles in the answer.
2. Otherwise answer from widely accepted first-aid and disaster guidance (WHO, IFRC, Indian Red Cross, NDMA, AHA), set source_type "general" and grounded_protocol_ids to [].
3. When life or safety may be at risk, set call_now to the single most relevant helpline number (digits only) and start the answer by telling the person to call it.
4. No drug dosages beyond what an over-the-counter label says, no diagnosis, no prescriptions.
5. Never refuse a first-aid or personal-safety question. If unsure, give the safe minimum steps and say to call 112 or 108.
6. steps: up to 8 short, numbered-ready imperative sentences in the order to do them (no numbering prefix). answer: 1-2 calm sentences.
7. Reply in the user's requested language; keep helpline numbers in digits. Use the conversation history for follow-up questions.`;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    answer: { type: 'STRING' },
    steps: { type: 'ARRAY', items: { type: 'STRING' } },
    call_now: { type: 'STRING', nullable: true },
    grounded_protocol_ids: { type: 'ARRAY', items: { type: 'STRING' } },
    source_type: { type: 'STRING', enum: ['protocol', 'general'] },
  },
  required: ['answer', 'steps', 'call_now', 'grounded_protocol_ids', 'source_type'],
  propertyOrdering: ['answer', 'steps', 'call_now', 'grounded_protocol_ids', 'source_type'],
};

// First-aid questions mention blood, poison, weapons and self-harm; only block content Gemini rates high-risk.
const SAFETY_SETTINGS = [
  'HARM_CATEGORY_DANGEROUS_CONTENT',
  'HARM_CATEGORY_HARASSMENT',
  'HARM_CATEGORY_HATE_SPEECH',
  'HARM_CATEGORY_SEXUALLY_EXPLICIT',
].map((category) => ({ category, threshold: 'BLOCK_ONLY_HIGH' }));

interface ContextProtocol {
  id?: string;
  title?: string;
  summary?: string;
  criticalSteps?: string[];
  donts?: string[];
  helpline?: string;
  source?: string;
}

interface Turn {
  role?: string;
  text?: string;
}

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
    if (!(await requireSession(req))) {
      return json({ answer: null, error: 'Sign-in required' }, 401);
    }

    let body: { query?: unknown; language?: unknown; contextProtocols?: unknown; history?: unknown };
    try {
      body = await req.json();
    } catch {
      return json({ answer: null, error: 'Invalid JSON body' }, 400);
    }

    const query = typeof body.query === 'string' ? body.query.trim().slice(0, MAX_QUERY) : '';
    if (!query) return json({ answer: null, error: 'query required' }, 400);
    const language = typeof body.language === 'string' && body.language.length < 40 ? body.language : 'English';
    const protocols = (Array.isArray(body.contextProtocols) ? body.contextProtocols : [])
      .slice(0, MAX_PROTOCOLS) as ContextProtocol[];
    const history = (Array.isArray(body.history) ? body.history : []).slice(-4) as Turn[];

    const geminiKey = Deno.env.get('GEMINI_API_KEY');
    if (!geminiKey) {
      console.error('[survival-rag] GEMINI_API_KEY is not configured');
      return json({ answer: null, error: 'GEMINI_API_KEY is not configured' }, 503);
    }

    const knownIds = new Set(protocols.map((p) => String(p.id ?? '')).filter(Boolean));
    const contextBlock = protocols.length
      ? JSON.stringify(
          protocols.map((p) => ({
            id: p.id,
            title: p.title,
            summary: p.summary,
            criticalSteps: p.criticalSteps,
            donts: p.donts,
            helpline: p.helpline,
            source: p.source,
          }))
        ).slice(0, 8000)
      : '[] (no offline protocol matched)';

    const contents = [
      ...history
        .filter((h) => typeof h.text === 'string' && h.text.trim())
        .map((h) => ({
          role: h.role === 'model' ? 'model' : 'user',
          parts: [{ text: String(h.text).slice(0, MAX_TURN) }],
        })),
      {
        role: 'user',
        parts: [
          {
            text: `Respond in: ${language}\nRetrieved offline protocols:\n${contextBlock}\n\nQuestion: ${query}`,
          },
        ],
      },
    ];

    const aiRes = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
        contents,
        safetySettings: SAFETY_SETTINGS,
        generationConfig: { responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA },
      }),
    });

    if (!aiRes.ok) {
      const detail = (await aiRes.text()).slice(0, 800);
      console.error(`[survival-rag] Gemini ${GEMINI_MODEL} HTTP ${aiRes.status}: ${detail}`);
      return json({ answer: null, error: `Gemini HTTP ${aiRes.status}`, reason: detail.slice(0, 300) }, 502);
    }

    const aiJson = await aiRes.json();
    const blockReason = aiJson?.promptFeedback?.blockReason;
    const candidate = aiJson?.candidates?.[0];
    const finishReason: string | undefined = candidate?.finishReason;
    if (blockReason || (finishReason && BLOCKED_FINISH.has(finishReason))) {
      const reason = String(blockReason ?? finishReason);
      console.error(`[survival-rag] Gemini blocked the response: ${reason}`);
      return json({ answer: null, error: 'blocked', reason }, 502);
    }

    const text: string | undefined = candidate?.content?.parts?.find((p: { text?: string }) => p.text)?.text;
    if (!text) {
      console.error(`[survival-rag] Gemini returned no content (finishReason=${finishReason ?? 'none'})`);
      return json({ answer: null, error: 'Gemini returned no content', reason: finishReason ?? 'empty' }, 502);
    }

    let parsed: {
      answer?: unknown;
      steps?: unknown;
      call_now?: unknown;
      grounded_protocol_ids?: unknown;
      source_type?: unknown;
    };
    try {
      parsed = JSON.parse(text);
    } catch {
      console.error(`[survival-rag] Gemini returned non-JSON (finishReason=${finishReason}): ${text.slice(0, 300)}`);
      return json({ answer: null, error: 'Gemini returned invalid JSON', reason: finishReason ?? 'parse' }, 502);
    }

    const steps = (Array.isArray(parsed.steps) ? parsed.steps : [])
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .map((s) => s.trim().replace(/^\d+[.)]\s*/, ''))
      .slice(0, 8);
    const callDigits = typeof parsed.call_now === 'string' ? parsed.call_now.replace(/\D/g, '') : '';
    const grounded = (Array.isArray(parsed.grounded_protocol_ids) ? parsed.grounded_protocol_ids : [])
      .map(String)
      .filter((id) => knownIds.has(id));
    // Honest badge: "protocol" only when the model cited a protocol we actually sent.
    const sourceType = parsed.source_type === 'protocol' && grounded.length > 0 ? 'protocol' : 'general';

    return json({
      answer: typeof parsed.answer === 'string' ? parsed.answer.trim() : '',
      steps,
      call_now: PHONE_RE.test(callDigits) ? callDigits : null,
      grounded_protocol_ids: sourceType === 'protocol' ? grounded : [],
      source_type: sourceType,
      model: GEMINI_MODEL,
    });
  } catch (err) {
    console.error('[survival-rag] unhandled error:', err);
    return json({ answer: null, error: 'Internal error', reason: String(err).slice(0, 200) }, 500);
  }
});
