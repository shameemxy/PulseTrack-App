const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { query, incidents = [], focusIncident = null } = await req.json();
    const geminiKey = Deno.env.get('GEMINI_API_KEY');

    if (!query || !String(query).trim()) {
      return new Response(JSON.stringify({ answer: 'Please enter a question for CCAI.' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!geminiKey) {
      return new Response(
        JSON.stringify({ answer: 'GEMINI_API_KEY is not configured on Supabase Edge Functions.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const prompt = `You are CCAI, the PulseTrack Emergency Command Center AI Copilot in India.
Answer the commander's question concisely, factually, and tactically using ONLY the live incident telemetry below.
Always refer to victims by their Name and Phone Number. Highlight critical priorities, low battery (<20%), duress flags, and route deviations.

FOCUS INCIDENT (if viewing a single victim):
${focusIncident ? JSON.stringify(focusIncident) : 'None (Global Dashboard View)'}

ALL LIVE INCIDENTS:
${JSON.stringify(incidents).slice(0, 14000)}

COMMANDER QUESTION:
${String(query).slice(0, 500)}`;

    const aiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.25 },
        }),
      }
    );

    const aiJson = await aiRes.json();
    const answer =
      aiJson?.candidates?.[0]?.content?.parts?.[0]?.text ??
      'Unable to generate a response right now. Please retry.';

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
