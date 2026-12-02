const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { query, language = 'English', contextProtocols = [] } = await req.json();
    const geminiKey = Deno.env.get('GEMINI_API_KEY');
    if (!geminiKey || !query) {
      return new Response(JSON.stringify({ answer: null }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const prompt = `You are PulseTrack's emergency survival assistant in India (112 national, 108 ambulance, 101 fire, 100 police).
Respond in ${language}. Give calm, concise, numbered first-aid or survival steps (max 5 short steps). Do not prescribe drug dosages.
Ground your guidance in these verified protocols when applicable:
${JSON.stringify(contextProtocols)}

User question: ${String(query).slice(0, 350)}`;

    const aiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
        }),
      }
    );

    const aiJson = await aiRes.json();
    const answer = aiJson?.candidates?.[0]?.content?.parts?.[0]?.text ?? null;

    return new Response(JSON.stringify({ answer }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
