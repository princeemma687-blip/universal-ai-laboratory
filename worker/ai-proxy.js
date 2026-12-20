// Universal AI Laboratory — Muse copilot Worker (Cloudflare).
//
// Deploy (Prince's steps, after approval):
//   1. npx wrangler deploy   (uses worker/wrangler.toml)
//   2. In the Cloudflare dashboard for this Worker, add a secret named
//      META_MODEL_API_KEY holding the EXISTING shared Muse key value.
//      Never create a new key; never put the key in code, chat or git.
//   3. Paste the Worker URL + /copilot into the app's copilot endpoint field.
//   4. Phone-companion signaling: create the KV namespace once with
//      `npx wrangler kv namespace create SIGNAL_KV` (or the dashboard KV
//      page), paste the returned id into worker/wrangler.toml, redeploy.
//      Until then the /signal routes return 503; /copilot is unaffected.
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
  '- Concordant titres in this app agree within 0.10 cm3 of each other; average only concordant titres. State this 0.10 cm3 rule when asked about concordance.',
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

// --- Phone-companion WebRTC signaling (KV-backed, short-lived) ---
//
// Routes (pairing code = 6 chars, unambiguous alphabet, 10-minute TTL):
//   POST /signal/:code/offer        GET /signal/:code/offer
//   POST /signal/:code/answer       GET /signal/:code/answer
//   POST /signal/:code/ice/:role    GET /signal/:code/ice/:role
//   (role: host = phone camera, guest = laptop)
// The laptop shows a QR + code; the phone opens companion.html, posts its
// offer, and the two exchange SDP/ICE through these routes. Video itself
// flows peer-to-peer over WebRTC and never touches this Worker. Requires
// the SIGNAL_KV KV binding; without it the signal routes return 503 and
// /copilot is unaffected.

export const SIGNAL_TTL_SECONDS = 600;
export const SIGNAL_ICE_CAP = 50;
export const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SIGNAL_ROLES = ['host', 'guest'];
const MAX_SDP_CHARS = 65536;
const MAX_CANDIDATE_CHARS = 2048;

export function isValidPairingCode(code) {
  if (typeof code !== 'string' || code.length !== 6) return false;
  for (const ch of code) if (!PAIRING_CODE_ALPHABET.includes(ch)) return false;
  return true;
}

function signalCorsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function signalJson(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...signalCorsHeaders() },
  });
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function kvGetJson(kv, key) {
  const raw = await kv.get(key);
  if (raw == null) return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// Handler factory: inject any KV-like store ({ get, put }) so Node tests
// can use a Map mock. Returns a Response for /signal/* routes and null
// for anything else (the caller falls through to the copilot route).
export function createSignalHandler(kv, { now = () => new Date().toISOString() } = {}) {
  return async function handleSignal(request) {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'signal') return null;
    if (request.method === 'OPTIONS') return new Response(null, { headers: signalCorsHeaders() });

    if (!kv || typeof kv.get !== 'function' || typeof kv.put !== 'function') {
      return signalJson({ error: 'SIGNAL_KV binding is not configured on this Worker' }, 503);
    }

    const code = parts[1] ?? '';
    if (!isValidPairingCode(code)) {
      return signalJson({ error: 'Pairing code must be exactly 6 characters from the unambiguous alphabet (A-Z, 2-9, no 0/O/1/I)' }, 400);
    }
    const kind = parts[2] ?? '';

    try {
      if (kind === 'offer' || kind === 'answer') {
        if (parts.length !== 3) return signalJson({ error: 'Unknown signal route' }, 404);
        const key = `signal:${code}:${kind}`;
        if (request.method === 'POST') {
          const body = await readJsonBody(request);
          if (!body || typeof body.sdp !== 'string' || !body.sdp.trim()) {
            return signalJson({ error: `POST /signal/:code/${kind} requires a JSON body with a non-empty "sdp" string` }, 400);
          }
          if (body.sdp.length > MAX_SDP_CHARS) return signalJson({ error: 'SDP payload too large' }, 413);
          if (body.type != null && body.type !== kind) {
            return signalJson({ error: `"type" must be "${kind}" for this route` }, 400);
          }
          const stored = { sdp: body.sdp, type: kind, createdAt: now() };
          await kv.put(key, JSON.stringify(stored), { expirationTtl: SIGNAL_TTL_SECONDS });
          return signalJson({ ok: true, code, kind }, 201);
        }
        if (request.method === 'GET') {
          const stored = await kvGetJson(kv, key);
          if (!stored) return signalJson({ error: `No ${kind} stored for this pairing code (it may have expired)` }, 404);
          return signalJson(stored);
        }
        return signalJson({ error: 'Method not allowed' }, 405);
      }

      if (kind === 'ice') {
        if (parts.length !== 4) return signalJson({ error: 'Unknown signal route' }, 404);
        const role = parts[3] ?? '';
        if (!SIGNAL_ROLES.includes(role)) {
          return signalJson({ error: 'ICE role must be "host" or "guest"' }, 400);
        }
        const key = `signal:${code}:ice:${role}`;
        if (request.method === 'POST') {
          const body = await readJsonBody(request);
          const candidate = typeof body?.candidate === 'string' ? body.candidate : '';
          if (!candidate) {
            return signalJson({ error: 'POST /signal/:code/ice/:role requires a JSON body with a non-empty "candidate" string' }, 400);
          }
          if (candidate.length > MAX_CANDIDATE_CHARS) return signalJson({ error: 'ICE candidate payload too large' }, 413);
          const existing = await kvGetJson(kv, key);
          const list = Array.isArray(existing?.candidates) ? existing.candidates : [];
          if (list.length >= SIGNAL_ICE_CAP) {
            return signalJson({ ok: true, code, role, count: list.length, capped: true });
          }
          list.push({
            candidate,
            sdpMid: body.sdpMid ?? null,
            sdpMLineIndex: body.sdpMLineIndex ?? null,
            usernameFragment: body.usernameFragment ?? null,
            createdAt: now(),
          });
          await kv.put(key, JSON.stringify({ candidates: list }), { expirationTtl: SIGNAL_TTL_SECONDS });
          return signalJson({ ok: true, code, role, count: list.length });
        }
        if (request.method === 'GET') {
          const stored = await kvGetJson(kv, key);
          if (!stored || !Array.isArray(stored.candidates)) {
            return signalJson({ error: 'No ICE candidates stored for this pairing code and role (they may have expired)' }, 404);
          }
          return signalJson({ candidates: stored.candidates });
        }
        return signalJson({ error: 'Method not allowed' }, 405);
      }

      return signalJson({ error: 'Unknown signal route' }, 404);
    } catch {
      return signalJson({ error: 'Signal store error' }, 500);
    }
  };
}

export default {
  async fetch(request, env) {
    const signalResponse = await createSignalHandler(env?.SIGNAL_KV)(request);
    if (signalResponse) return signalResponse;
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders() });
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/') {
      return json({ ok: true, service: 'universal-lab-ai', route: 'POST /copilot', signal: 'GET|POST /signal/:code/offer|answer|ice/:role' });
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
