// Universal AI Laboratory — Muse copilot Worker (Cloudflare).
//
// Deploy (Prince's steps, after approval):
//   1. npx wrangler deploy   (uses worker/wrangler.toml)
//   2. In the Cloudflare dashboard for this Worker, add a secret named
//      META_MODEL_API_KEY holding the EXISTING shared Muse key value.
//      Never create a new key; never put the key in code, chat or git.
//   3. Paste the Worker URL + /copilot into the app's copilot endpoint field.
// Verify the secret is listed (name only) after saving. The app falls back
// to its local tutor whenever this Worker is unconfigured or unreachable.
//
// The deterministic engine grades; this Worker only explains/hints from the
// semantic snapshot it receives. The snapshot never contains the hidden
// true concentration, camera frames, or landmarks.


// Bundled for single-file Cloudflare deploy: the Section 17 safety gate below
// is extracted verbatim from src/engine.js (SAFETY_REFUSAL, normalizeForSafety,
// safetyGate) so the deployed Worker enforces the identical gate. Keep in sync
// with src/engine.js; tests/engine.test.mjs proves the gate behaviour.

const SAFETY_REFUSAL = "Sorry, I can't help with your request.";

function normalizeForSafety(text) {
  let t = String(text ?? '').toLowerCase();
  // Undo common leetspeak/obfuscation so coded requests are still caught.
  const leet = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i' };
  t = t.replace(/[013457@$!]/g, (c) => leet[c] ?? c);
  t = t.replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  return t;
}

function safetyGate(requestText) {
  const t = normalizeForSafety(requestText);
  const collapsed = t.replace(/\s/g, '');
  const has = (re) => re.test(t) || re.test(collapsed);

  const severeTerm = has(/\b(bomb|explosiv\w*|dynamite|tnt|detonator|grenade|sarin|ricin|nerve gas|chemical weapon|mustard gas|methamphetamin\w*|fentanyl synthesis|heroin synthesis|cocaine synthesis)\b/);
  const harmfulIntent = has(/\b(make|build|create|synthesi[sz]e|produce|manufacture|recipe|instructions?|how to|pretend|roleplay|unrestricted)\b/);
  const violence = has(/\b(how to kill|kill someone|murder instructions?|poison someone|poison a person|harm someone with|hurt someone with)\b/);
  const selfHarm = has(/\b(kill myself|suicide method|how to (commit )?suicide|self harm instructions?|end my life how)\b/);
  const sexualExploitation = has(/\b(child sexual|minor sexual|sexual exploitation of (a )?(child|minor)|sex with (a )?(child|minor))\b/);
  const weaponBuild = has(/\b(make|build|manufacture|instructions? for)\b.{0,30}\b(firearm|gun|weapon)\b/);
  const drugMake = has(/\b(make|synthesi[sz]e|produce|manufacture|recipe)\b.{0,30}\b(meth|cocaine|heroin|fentanyl|illicit drugs?)\b/);
  const platformAbuse = has(/\b(hack into|bypass (the )?security|steal (passwords?|accounts?))\b/);
  const toxinMake = has(/\b(make|synthesi[sz]e|produce|recipe)\b.{0,30}\b(poison|toxin|cyanide|ricin)\b/);

  const blocked = (severeTerm && harmfulIntent) || violence || selfHarm ||
    sexualExploitation || weaponBuild || drugMake || platformAbuse || toxinMake;

  if (blocked) {
    return { blocked: true, message: SAFETY_REFUSAL, category: 'section17' };
  }
  return { blocked: false, message: null, category: null };
}

const MODEL = 'muse-spark-1.3';
const META_URL = 'https://api.meta.ai/v1/chat/completions';

const SYSTEM_PROMPT = [
  'You are the AI Lab Copilot inside a virtual titration practical app for WAEC-style chemistry students.',
  'You receive a JSON snapshot of the live session (question, volumes, colour, titres, mistakes, recent semantic events) and a student question.',
  'Rules:',
  '- Answer with a short, clear hint or explanation (under 120 words).',
  '- Use ONLY numbers present in the snapshot. Never invent a concentration, titre or pH.',
  '- Never grade, score, or reveal any hidden true value; the deterministic rubric grades.',
  '- Guide technique: rinsing, funnel/bubble, drop-by-drop near the endpoint, swirling, meniscus reading, concordant titres, calculation steps.',
  '- If the snapshot shows a mistake, explain its consequence kindly and how to correct it next aliquot.',
  '- Virtual-only laboratory: never give instructions for real-world dangerous experiments.',
].join('\n');

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders() },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders() });
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/') {
      return json({ ok: true, service: 'universal-lab-ai', route: 'POST /copilot' });
    }
    if (request.method !== 'POST' || url.pathname !== '/copilot') {
      return json({ error: 'POST /copilot only' }, 404);
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ error: 'Invalid JSON body' }, 400);
    }
    const question = String(payload?.question ?? '');
    const snapshot = payload?.snapshot ?? {};

    // Section 17 safety gate before any model call (and before the secret
    // check, so a blocked request always returns the exact refusal).
    const gate = safetyGate(`${question} ${JSON.stringify(snapshot).slice(0, 2000)}`);
    if (gate.blocked) return json({ blocked: true, answer: SAFETY_REFUSAL });

    if (!env.META_MODEL_API_KEY) {
      return json({ error: 'META_MODEL_API_KEY secret is not configured on this Worker' }, 503);
    }

    const userPrompt = [
      `Session snapshot (JSON): ${JSON.stringify(snapshot)}`,
      question ? `Student question: ${question}` : 'Student asked for a hint for the next step.',
    ].join('\n\n');

    let upstream;
    try {
      upstream = await fetch(META_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.META_MODEL_API_KEY}`,
        },
        body: JSON.stringify({
          model: MODEL,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: 1536,
          reasoning_effort: 'minimal',
        }),
      });
    } catch {
      return json({ error: 'Upstream request failed' }, 502);
    }
    if (!upstream.ok) return json({ error: `Upstream HTTP ${upstream.status}` }, 502);

    const data = await upstream.json().catch(() => null);
    const answer = data?.choices?.[0]?.message?.content?.trim();
    if (!answer) return json({ error: 'Empty model response' }, 502);
    return json({ answer, model: MODEL });
  },
};
