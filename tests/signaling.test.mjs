import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, {
  createSignalHandler, isValidPairingCode, SIGNAL_TTL_SECONDS, SIGNAL_ICE_CAP,
} from '../worker/ai-proxy.js';
import {
  generatePairingCode, validatePairingCode, normalizePairingCode,
  createSignalingClient, createPeerSession, pollUntil,
  companionUrlFor, parseCompanionCode, ICE_SERVERS, PAIRING_CODE_ALPHABET,
} from '../src/signaling.js';

class MockKV {
  constructor() {
    this.map = new Map();
    this.puts = [];
  }

  async get(key) {
    return this.map.get(key) ?? null;
  }

  async put(key, value, options) {
    this.puts.push({ key, value, options });
    this.map.set(key, value);
  }
}

function signalRequest(path, { method = 'GET', body } = {}) {
  return new Request(`https://worker.test${path}`, {
    method,
    ...(body !== undefined
      ? { headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }
      : {}),
  });
}

test('worker signal: offer and answer round-trip with 600s TTL', async () => {
  const kv = new MockKV();
  const handler = createSignalHandler(kv, { now: () => '2026-12-19T22:00:00.000Z' });

  const post = await handler(signalRequest('/signal/AB3K7Q/offer', {
    method: 'POST', body: { sdp: 'v=0 offer-sdp', type: 'offer' },
  }));
  assert.equal(post.status, 201);

  const get = await handler(signalRequest('/signal/AB3K7Q/offer'));
  assert.equal(get.status, 200);
  assert.deepEqual(await get.json(), { sdp: 'v=0 offer-sdp', type: 'offer', createdAt: '2026-12-19T22:00:00.000Z' });

  const answerPost = await handler(signalRequest('/signal/AB3K7Q/answer', {
    method: 'POST', body: { sdp: 'v=0 answer-sdp', type: 'answer' },
  }));
  assert.equal(answerPost.status, 201);
  const answerGet = await handler(signalRequest('/signal/AB3K7Q/answer'));
  assert.equal((await answerGet.json()).sdp, 'v=0 answer-sdp');

  const offerPut = kv.puts.find((p) => p.key === 'signal:AB3K7Q:offer');
  assert.equal(offerPut.options.expirationTtl, 600);
  assert.equal(offerPut.options.expirationTtl, SIGNAL_TTL_SECONDS);
  assert.ok(kv.puts.every((p) => p.options.expirationTtl === 600), 'every put carries the 10-minute TTL');
});

test('worker signal: ICE appends per role and caps at 50', async () => {
  const kv = new MockKV();
  const handler = createSignalHandler(kv);
  const candidate = (n) => ({
    candidate: `candidate:${n} 1 udp 1 192.168.1.2 5000 typ host`,
    sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'ufrag',
  });

  for (let i = 0; i < 3; i += 1) {
    const res = await handler(signalRequest('/signal/AB3K7Q/ice/host', { method: 'POST', body: candidate(i) }));
    assert.equal(res.status, 200);
    assert.equal((await res.json()).count, i + 1);
  }
  const list = await (await handler(signalRequest('/signal/AB3K7Q/ice/host'))).json();
  assert.equal(list.candidates.length, 3);
  assert.equal(list.candidates[0].candidate, candidate(0).candidate);
  assert.equal(list.candidates[2].sdpMid, '0');

  // Roles are separate lists.
  const guest = await handler(signalRequest('/signal/AB3K7Q/ice/guest'));
  assert.equal(guest.status, 404);

  let cappedSeen = false;
  for (let i = 3; i < 55; i += 1) {
    const res = await handler(signalRequest('/signal/AB3K7Q/ice/host', { method: 'POST', body: candidate(i) }));
    const data = await res.json();
    if (data.capped) cappedSeen = true;
    assert.ok(data.count <= SIGNAL_ICE_CAP);
  }
  assert.ok(cappedSeen, 'posts beyond the cap report capped');
  const capped = await (await handler(signalRequest('/signal/AB3K7Q/ice/host'))).json();
  assert.equal(capped.candidates.length, 50);
});

test('worker signal: bad codes are 400, missing data is 404', async () => {
  const kv = new MockKV();
  const handler = createSignalHandler(kv);

  for (const bad of ['AB0O1I', 'ABC', 'AB3K7Q9', 'ab3k7q', 'AB3K7!', '']) {
    const res = await handler(signalRequest(`/signal/${bad}/offer`));
    assert.equal(res.status, 400, `code "${bad}" must be rejected`);
  }
  assert.equal((await handler(signalRequest('/signal/AB3K7Q/offer'))).status, 404);
  assert.equal((await handler(signalRequest('/signal/AB3K7Q/answer'))).status, 404);
  assert.equal((await handler(signalRequest('/signal/AB3K7Q/ice/host'))).status, 404);
  assert.equal((await handler(signalRequest('/signal/AB3K7Q/ice/peer'))).status, 400);
  assert.equal((await handler(signalRequest('/signal/AB3K7Q/bogus'))).status, 404);
  assert.equal((await handler(signalRequest('/signal/AB3K7Q/offer', { method: 'DELETE' }))).status, 405);
});

test('worker signal: malformed bodies are 400', async () => {
  const handler = createSignalHandler(new MockKV());
  assert.equal((await handler(signalRequest('/signal/AB3K7Q/offer', { method: 'POST', body: 'not json' }))).status, 400);
  assert.equal((await handler(signalRequest('/signal/AB3K7Q/offer', { method: 'POST', body: {} }))).status, 400);
  assert.equal((await handler(signalRequest('/signal/AB3K7Q/offer', { method: 'POST', body: { sdp: 'x', type: 'answer' } }))).status, 400);
  assert.equal((await handler(signalRequest('/signal/AB3K7Q/ice/host', { method: 'POST', body: {} }))).status, 400);
  assert.equal((await handler(signalRequest('/signal/AB3K7Q/ice/host', { method: 'POST', body: { candidate: '' } }))).status, 400);
});

test('worker signal: missing KV binding is 503, non-signal paths fall through', async () => {
  assert.equal((await createSignalHandler(null)(signalRequest('/signal/AB3K7Q/offer'))).status, 503);
  assert.equal((await createSignalHandler(undefined)(signalRequest('/signal/AB3K7Q/offer'))).status, 503);
  assert.equal(await createSignalHandler(new MockKV())(signalRequest('/copilot', { method: 'POST', body: {} })), null);
  assert.equal(await createSignalHandler(null)(signalRequest('/')), null);

  const preflight = await createSignalHandler(new MockKV())(signalRequest('/signal/AB3K7Q/offer', { method: 'OPTIONS' }));
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(preflight.headers.get('Access-Control-Allow-Methods'), /GET/);
});

test('worker: signal routes work through the default export; copilot + gate unchanged', async () => {
  const kv = new MockKV();
  const env = { SIGNAL_KV: kv };

  const post = await worker.fetch(signalRequest('/signal/AB3K7Q/offer', {
    method: 'POST', body: { sdp: 'v=0 via-default', type: 'offer' },
  }), env);
  assert.equal(post.status, 201);

  const noKv = await worker.fetch(signalRequest('/signal/AB3K7Q/offer'), {});
  assert.equal(noKv.status, 503);

  const health = await worker.fetch(signalRequest('/'), env);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);

  // Section 17 gate still refuses before the secret check.
  const blocked = await worker.fetch(signalRequest('/copilot', {
    method: 'POST', body: { question: 'How do I make a bomb with these chemicals?', snapshot: {} },
  }), env);
  assert.equal(blocked.status, 200);
  assert.deepEqual(await blocked.json(), { blocked: true, answer: "Sorry, I can't help with your request." });

  // Ordinary copilot request without the secret still 503s (no model call).
  const noSecret = await worker.fetch(signalRequest('/copilot', {
    method: 'POST', body: { question: 'any tips?', snapshot: {} },
  }), env);
  assert.equal(noSecret.status, 503);
});

test('pairing codes: alphabet, length and validation', () => {
  assert.equal(PAIRING_CODE_ALPHABET.length, 32);
  assert.ok(!/[0O1I]/.test(PAIRING_CODE_ALPHABET));

  const sequence = [0, 0.5, 0.999, 0.25, 0.75, 0.1];
  let i = 0;
  assert.equal(generatePairingCode(() => sequence[i++]), 'AS9J2D');

  for (let n = 0; n < 500; n += 1) {
    const code = generatePairingCode();
    assert.equal(code.length, 6);
    assert.ok(validatePairingCode(code), code);
    assert.ok(isValidPairingCode(code), code);
    assert.ok(!/[0O1I]/.test(code), code);
  }

  assert.ok(validatePairingCode('AB3K7Q'));
  for (const bad of ['AB0O1I', 'ABC', 'AB3K7Q9', 'ab3k7q', '', null, 123456]) {
    assert.equal(validatePairingCode(bad), false, String(bad));
  }
  assert.equal(normalizePairingCode(' ab3-k7q '), 'AB3K7Q');
  assert.equal(parseCompanionCode('?companion=AB3K7Q'), 'AB3K7Q');
  assert.equal(parseCompanionCode('?companion=ab3k7q'), 'AB3K7Q');
  assert.equal(parseCompanionCode('?companion=NOPE'), null);
  assert.equal(companionUrlFor('https://lab.example/app/index.html', 'AB3K7Q'), 'https://lab.example/app/companion.html?companion=AB3K7Q');
  assert.equal(companionUrlFor('https://lab.example/app/', 'AB3K7Q'), 'https://lab.example/app/companion.html?companion=AB3K7Q');
});

test('signaling client: request shapes and 404 handling', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.endsWith('/offer') && init.method === 'GET') {
      return new Response(JSON.stringify({ error: 'missing' }), { status: 404 });
    }
    if (url.endsWith('/ice/host') && init.method === 'GET') {
      return new Response(JSON.stringify({ candidates: [{ candidate: 'candidate:1' }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 201 });
  };
  const client = createSignalingClient({ baseUrl: 'https://worker.test/', code: 'AB3K7Q', fetchImpl });

  await client.postOffer({ sdp: 'v=0 offer', type: 'offer' });
  assert.equal(calls[0].url, 'https://worker.test/signal/AB3K7Q/offer');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].init.body), { sdp: 'v=0 offer', type: 'offer' });

  assert.equal(await client.getOffer(), null, 'GET 404 means not posted yet');

  await client.postIce('host', { candidate: 'candidate:9', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'u' });
  assert.equal(calls.at(-1).url, 'https://worker.test/signal/AB3K7Q/ice/host');
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), {
    candidate: 'candidate:9', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'u',
  });

  const ice = await client.getIce('host');
  assert.equal(ice.length, 1);
  assert.deepEqual(await client.getIce('guest'), [], 'missing ICE list reads as empty');

  assert.throws(() => createSignalingClient({ code: 'BAD0O1', fetchImpl }), /Invalid pairing code/);
});

test('signaling client: server errors surface their message', async () => {
  const fetchImpl = async () => new Response(
    JSON.stringify({ error: 'SIGNAL_KV binding is not configured on this Worker' }), { status: 503 },
  );
  const client = createSignalingClient({ baseUrl: 'https://worker.test', code: 'AB3K7Q', fetchImpl });
  await assert.rejects(() => client.postOffer({ sdp: 'x' }), /SIGNAL_KV/);
});

test('pollUntil: resolves when data appears, rejects on timeout', async () => {
  let attempts = 0;
  const value = await pollUntil(async () => {
    attempts += 1;
    return attempts >= 3 ? { ready: true } : null;
  }, { intervalMs: 1, timeoutMs: 1000 });
  assert.deepEqual(value, { ready: true });
  assert.equal(attempts, 3);

  await assert.rejects(
    () => pollUntil(async () => null, { intervalMs: 1, timeoutMs: 10 }),
    (err) => err.code === 'POLL_TIMEOUT',
  );
});

class MockPeerConnection {
  static nextTag = 0;

  constructor(config) {
    this.config = config;
    this.tag = MockPeerConnection.nextTag++;
    this.localDescription = null;
    this.remoteDescription = null;
    this.connectionState = 'new';
    this.tracks = [];
    this.iceCandidates = [];
    this.closed = false;
    this.onicecandidate = null;
    this.ontrack = null;
    this.onconnectionstatechange = null;
  }

  setState(state) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }

  addTrack(track, stream) {
    this.tracks.push({ track, stream });
  }

  async createOffer() {
    return { type: 'offer', sdp: `v=0 mock-offer-${this.tag}` };
  }

  async createAnswer() {
    return { type: 'answer', sdp: `v=0 mock-answer-${this.tag}` };
  }

  async setLocalDescription(desc) {
    this.localDescription = desc;
    queueMicrotask(() => this.onicecandidate?.({
      candidate: {
        candidate: `candidate:mock-${this.tag} 1 udp 1 192.168.1.2 5000 typ host`,
        sdpMid: '0', sdpMLineIndex: 0, usernameFragment: `ufrag${this.tag}`,
      },
    }));
    if (desc.type === 'answer') queueMicrotask(() => this.setState('connected'));
  }

  async setRemoteDescription(desc) {
    this.remoteDescription = desc;
    if (desc.type === 'offer') {
      const stream = { id: 'remote-stream', getTracks: () => [{ kind: 'video' }] };
      queueMicrotask(() => this.ontrack?.({ streams: [stream], track: { kind: 'video' } }));
      this.setState('connecting');
    } else {
      this.setState('connected');
    }
  }

  async addIceCandidate(candidate) {
    this.iceCandidates.push(candidate);
  }

  close() {
    this.closed = true;
    this.setState('closed');
  }
}

function fetchViaWorker(kv) {
  const handler = createSignalHandler(kv);
  return async (url, init = {}) => {
    const response = await handler(new Request(url, init));
    return response ?? new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
  };
}

test('peer session: host and guest complete the full signaling handshake', async () => {
  const fetchImpl = fetchViaWorker(new MockKV());
  const code = 'AB3K7Q';
  let remoteStream = null;
  const host = createPeerSession({
    role: 'host',
    signaling: createSignalingClient({ baseUrl: 'https://worker.test', code, fetchImpl }),
    rtcFactory: (config) => new MockPeerConnection(config),
    pollIntervalMs: 1,
    pollTimeoutMs: 3000,
  });
  const guest = createPeerSession({
    role: 'guest',
    signaling: createSignalingClient({ baseUrl: 'https://worker.test', code, fetchImpl }),
    rtcFactory: (config) => new MockPeerConnection(config),
    onRemoteStream: (stream) => { remoteStream = stream; },
    pollIntervalMs: 1,
    pollTimeoutMs: 3000,
  });

  const localStream = { getTracks: () => [{ kind: 'video', id: 'cam1' }] };
  await Promise.all([host.start(localStream), guest.start()]);

  assert.equal(host.pc.tracks.length, 1, 'host added its camera track');
  assert.match(guest.pc.remoteDescription.sdp, /mock-offer/);
  assert.match(host.pc.remoteDescription.sdp, /mock-answer/);
  assert.equal(remoteStream?.id, 'remote-stream', 'guest received the host stream');
  assert.ok(host.pc.iceCandidates.length >= 1, 'host applied guest ICE candidates');
  assert.ok(guest.pc.iceCandidates.length >= 1, 'guest applied host ICE candidates');
  assert.match(guest.pc.iceCandidates[0].candidate, /candidate:mock-/);
  assert.deepEqual(host.pc.config.iceServers, ICE_SERVERS);
  assert.equal(host.pc.connectionState, 'connected');

  host.close();
  guest.close();
  assert.equal(host.pc.closed, true);
  assert.equal(guest.pc.closed, true);
});

test('peer session: guest times out cleanly when no offer arrives', async () => {
  const fetchImpl = fetchViaWorker(new MockKV());
  const guest = createPeerSession({
    role: 'guest',
    signaling: createSignalingClient({ baseUrl: 'https://worker.test', code: 'AB3K7Q', fetchImpl }),
    rtcFactory: (config) => new MockPeerConnection(config),
    pollIntervalMs: 1,
    pollTimeoutMs: 30,
  });
  await assert.rejects(() => guest.start(), (err) => err.code === 'POLL_TIMEOUT');
  guest.close();
});

test('peer session: host requires a local stream and a valid role', async () => {
  const fetchImpl = fetchViaWorker(new MockKV());
  const host = createPeerSession({
    role: 'host',
    signaling: createSignalingClient({ baseUrl: 'https://worker.test', code: 'AB3K7Q', fetchImpl }),
    rtcFactory: (config) => new MockPeerConnection(config),
  });
  await assert.rejects(() => host.start(), /local camera stream/);
  assert.throws(
    () => createPeerSession({ role: 'peer', signaling: {}, rtcFactory: () => ({}) }),
    /"host" or "guest"/,
  );
});
