// Universal AI Laboratory — phone-companion WebRTC signaling client.
// No DOM at import: browser-specific pieces (RTCPeerConnection, fetch) are
// injected or lazily resolved, so Node tests drive the full handshake with
// mocks. The laptop (guest) generates a pairing code and shows a QR; the
// phone (host) opens companion.html, sends its camera as the WebRTC host
// stream, and the laptop receives it as a remote video track that feeds
// the same MediaPipe hand-tracking pipeline as a local camera.
// SDP/ICE exchange goes through the Worker /signal routes (10-minute TTL);
// video flows peer-to-peer and never touches the Worker.

export const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PAIRING_CODE_LENGTH = 6;
export const DEFAULT_SIGNAL_BASE_URL = 'https://universal-lab-ai.princeemma687.workers.dev';
export const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }];

function cryptoRng() {
  const c = globalThis.crypto;
  if (c?.getRandomValues) {
    const buf = new Uint8Array(1);
    c.getRandomValues(buf);
    return buf[0] / 256;
  }
  return Math.random();
}

export function generatePairingCode(rng = cryptoRng) {
  let code = '';
  for (let i = 0; i < PAIRING_CODE_LENGTH; i += 1) {
    const idx = Math.min(
      PAIRING_CODE_ALPHABET.length - 1,
      Math.max(0, Math.floor(rng() * PAIRING_CODE_ALPHABET.length)),
    );
    code += PAIRING_CODE_ALPHABET[idx];
  }
  return code;
}

// User-typed codes may arrive lowercase or spaced; normalize before the
// strict validation the Worker applies.
export function normalizePairingCode(code) {
  return String(code ?? '').trim().toUpperCase().replace(/[\s-]/g, '');
}

export function validatePairingCode(code) {
  if (typeof code !== 'string' || code.length !== PAIRING_CODE_LENGTH) return false;
  for (const ch of code) if (!PAIRING_CODE_ALPHABET.includes(ch)) return false;
  return true;
}

// Companion page URL for a lab page URL (subpath-safe: resolved relative
// to the page, so /app/index.html -> /app/companion.html?companion=CODE).
export function companionUrlFor(pageUrl, code) {
  const url = new URL('companion.html', pageUrl);
  url.search = '';
  url.hash = '';
  url.searchParams.set('companion', code);
  return url.toString();
}

export function parseCompanionCode(search) {
  const params = new URLSearchParams(String(search ?? ''));
  const code = normalizePairingCode(params.get('companion') ?? params.get('code') ?? '');
  return validatePairingCode(code) ? code : null;
}

export function createSignalingClient({
  baseUrl = DEFAULT_SIGNAL_BASE_URL,
  code,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!validatePairingCode(code)) throw new Error(`Invalid pairing code: ${code}`);
  if (typeof fetchImpl !== 'function') throw new Error('createSignalingClient requires a fetch implementation');
  const base = String(baseUrl).replace(/\/+$/, '');
  const root = `${base}/signal/${code}`;

  async function request(path, { method = 'GET', body } = {}) {
    const response = await fetchImpl(`${root}${path}`, {
      method,
      ...(body !== undefined
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
    });
    // A 404 on GET means "not posted yet" (or expired) — polling callers
    // treat it as empty. A 404 on POST is a real error.
    if (response.status === 404 && method === 'GET') return null;
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(data?.error ?? `Signaling request failed (HTTP ${response.status})`);
    }
    return data;
  }

  return {
    code,
    baseUrl: base,
    async postOffer(description) {
      return request('/offer', { method: 'POST', body: { sdp: description.sdp, type: 'offer' } });
    },
    async getOffer() {
      return request('/offer');
    },
    async postAnswer(description) {
      return request('/answer', { method: 'POST', body: { sdp: description.sdp, type: 'answer' } });
    },
    async getAnswer() {
      return request('/answer');
    },
    async postIce(role, candidate) {
      const init = typeof candidate?.toJSON === 'function' ? candidate.toJSON() : candidate ?? {};
      return request(`/ice/${role}`, {
        method: 'POST',
        body: {
          candidate: init.candidate ?? '',
          sdpMid: init.sdpMid ?? null,
          sdpMLineIndex: init.sdpMLineIndex ?? null,
          usernameFragment: init.usernameFragment ?? null,
        },
      });
    },
    async getIce(role) {
      const data = await request(`/ice/${role}`);
      return Array.isArray(data?.candidates) ? data.candidates : [];
    },
  };
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Poll fn until it returns a non-null, non-false value. Rejects with
// err.code === 'POLL_TIMEOUT' after timeoutMs.
export async function pollUntil(fn, {
  intervalMs = 1000,
  timeoutMs = 60000,
  sleepImpl = defaultSleep,
  nowImpl = () => Date.now(),
} = {}) {
  const started = nowImpl();
  for (;;) {
    const value = await fn();
    if (value != null && value !== false) return value;
    if (nowImpl() - started >= timeoutMs) {
      const err = new Error(`Timed out after ${timeoutMs} ms waiting for signaling data`);
      err.code = 'POLL_TIMEOUT';
      throw err;
    }
    await sleepImpl(intervalMs);
  }
}

// One WebRTC peer session. Host (phone): adds its camera stream, offers.
// Guest (laptop): answers, receives the stream via onRemoteStream.
// ICE candidates trickle through the signaling client both ways.
// rtcFactory is injectable so Node tests can substitute a mock
// RTCPeerConnection; in the browser it defaults to the real one.
export function createPeerSession({
  role,
  signaling,
  onRemoteStream = null,
  onStateChange = null,
  rtcFactory = null,
  pollIntervalMs = 1000,
  pollTimeoutMs = 120000,
  sleepImpl = defaultSleep,
} = {}) {
  if (role !== 'host' && role !== 'guest') throw new Error(`Peer role must be "host" or "guest", got: ${role}`);
  if (!signaling) throw new Error('createPeerSession requires a signaling client');
  const otherRole = role === 'host' ? 'guest' : 'host';
  const pc = rtcFactory
    ? rtcFactory({ iceServers: ICE_SERVERS })
    : new globalThis.RTCPeerConnection({ iceServers: ICE_SERVERS });

  let closed = false;
  let iceSendChain = Promise.resolve();
  let addedIceCount = 0;

  pc.onicecandidate = (event) => {
    const candidate = event?.candidate;
    if (!candidate?.candidate) return; // skip the end-of-candidates marker
    iceSendChain = iceSendChain.then(() => signaling.postIce(role, candidate)).catch(() => {});
  };
  pc.ontrack = (event) => {
    onRemoteStream?.(event?.streams?.[0] ?? null, event);
  };
  pc.onconnectionstatechange = () => onStateChange?.(pc.connectionState);

  async function drainRemoteIce() {
    const candidates = await signaling.getIce(otherRole);
    while (addedIceCount < candidates.length) {
      const c = candidates[addedIceCount];
      try {
        await pc.addIceCandidate({
          candidate: c.candidate,
          sdpMid: c.sdpMid ?? null,
          sdpMLineIndex: c.sdpMLineIndex ?? null,
          usernameFragment: c.usernameFragment ?? null,
        });
      } catch {
        break; // remote description not ready yet — retry next round
      }
      addedIceCount += 1;
    }
  }

  async function iceLoop() {
    const started = Date.now();
    while (!closed) {
      await drainRemoteIce().catch(() => {});
      const state = pc.connectionState;
      if (state === 'connected' || state === 'completed' || state === 'closed' || state === 'failed') break;
      if (Date.now() - started >= pollTimeoutMs) break;
      await sleepImpl(pollIntervalMs);
    }
    if (!closed) await drainRemoteIce().catch(() => {}); // late candidates
  }

  async function start(localStream = null) {
    if (role === 'host') {
      if (!localStream) throw new Error('Host peer session requires a local camera stream');
      for (const track of localStream.getTracks()) pc.addTrack(track, localStream);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await signaling.postOffer(pc.localDescription ?? offer);
      const answer = await pollUntil(() => signaling.getAnswer(), {
        intervalMs: pollIntervalMs, timeoutMs: pollTimeoutMs, sleepImpl,
      });
      await pc.setRemoteDescription({ type: answer.type ?? 'answer', sdp: answer.sdp });
    } else {
      const offer = await pollUntil(() => signaling.getOffer(), {
        intervalMs: pollIntervalMs, timeoutMs: pollTimeoutMs, sleepImpl,
      });
      await pc.setRemoteDescription({ type: offer.type ?? 'offer', sdp: offer.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await signaling.postAnswer(pc.localDescription ?? answer);
    }
    await iceLoop();
    return pc;
  }

  function close() {
    closed = true;
    try {
      pc.close();
    } catch {
      // already closed
    }
  }

  return {
    pc,
    role,
    start,
    close,
    get closed() { return closed; },
  };
}
