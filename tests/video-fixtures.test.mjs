import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGestureRecognizer, TUNED_GESTURE_OPTIONS } from '../src/gestures.js';

// Real-video landmark fixtures: MediaPipe output recorded from freely
// licensed Wikimedia Commons videos (see fixture `source` fields and the
// video-tuning checkpoint). The tuned recognizer must fire the right
// gestures on real landmarks and stay quiet on jitter/occlusion.
function loadFixture(name) {
  const data = JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
  return data.frames.map((f) => ({
    t: f.t, hs: f.hs,
    lm: f.lm ? f.lm.map(([x, y, z]) => ({ x, y, z })) : null,
  }));
}

function runFixture(name) {
  const frames = loadFixture(name);
  const rec = createGestureRecognizer(TUNED_GESTURE_OPTIONS);
  const events = [];
  let detected = 0;
  let grabbedFrames = 0;
  let last = null;
  for (const f of frames) {
    if (f.lm) detected += 1;
    last = rec.update(f.lm, Math.round(f.t * 1000), f.hs);
    if (last.grabbed) grabbedFrames += 1;
    events.push(...last.events);
  }
  const counts = {};
  for (const e of events) counts[e.type] = (counts[e.type] ?? 0) + 1;
  return { frames, detected, grabbedFrames, counts, last };
}

test('video fixture: Ghanaian sign alphabet — grab and swirl fire on real landmarks', () => {
  const r = runFixture('ghanaian-grab-swirl.json');
  assert.ok(r.detected >= 25, `expected detected frames through the segment, got ${r.detected}`);
  assert.ok((r.counts.flask_grabbed ?? 0) >= 1, `expected flask_grabbed, got ${JSON.stringify(r.counts)}`);
  assert.ok((r.counts.flask_swirled ?? 0) >= 1, `expected flask_swirled, got ${JSON.stringify(r.counts)}`);
});

test('video fixture: Nigerian sign (phone video) — grab fires', () => {
  const r = runFixture('nigerian-grab.json');
  assert.ok((r.counts.flask_grabbed ?? 0) >= 1, `expected flask_grabbed, got ${JSON.stringify(r.counts)}`);
  assert.ok(r.grabbedFrames >= 3, `grab should hold across frames, got ${r.grabbedFrames}`);
});

test('video fixture: piano pour — pour fires but throttled, not per-frame', () => {
  const r = runFixture('piano-pour.json');
  const pours = r.counts.flask_tilted_pour ?? 0;
  assert.ok(pours >= 1, `expected pour events, got ${JSON.stringify(r.counts)}`);
  assert.ok(pours <= 4, `pour events must be throttled in a 5.5s segment, got ${pours}`);
});

test('video fixture: small far hand stays quiet (no false grab)', () => {
  const r = runFixture('always-wash-quiet.json');
  assert.ok(r.detected >= 30, `hand should be detected, got ${r.detected}`);
  assert.equal(r.counts.pinch_start ?? 0, 0, `no pinch expected, got ${JSON.stringify(r.counts)}`);
  assert.equal(r.counts.flask_grabbed ?? 0, 0);
  assert.equal(r.counts.flask_tilted_pour ?? 0, 0);
});

test('video fixture: circular rubbing without pinch does not swirl', () => {
  const r = runFixture('wash-circular-quiet.json');
  assert.ok(r.detected >= 25, `expected detected frames, got ${r.detected}`);
  assert.equal(r.counts.flask_swirled ?? 0, 0, `swirl requires a grabbed flask, got ${JSON.stringify(r.counts)}`);
  assert.equal(r.counts.flask_grabbed ?? 0, 0);
});

test('video fixture: kneading occlusion — grab fires, dropout frames do not spam events', () => {
  const r = runFixture('kneading-occlusion.json');
  assert.ok((r.counts.flask_grabbed ?? 0) >= 1, `expected grab on dough grip, got ${JSON.stringify(r.counts)}`);
  const totalEvents = Object.values(r.counts).reduce((a, b) => a + b, 0);
  assert.ok(totalEvents <= 12, `event count should stay bounded under occlusion, got ${totalEvents} ${JSON.stringify(r.counts)}`);
});

test('video fixture: tuned recognizer output jitter is bounded on real streams', () => {
  // Replaying the Ghanaian stream, the smoothed fingertip must move less
  // frame-to-frame than the raw MediaPipe fingertip on average.
  const frames = loadFixture('ghanaian-grab-swirl.json');
  const rec = createGestureRecognizer(TUNED_GESTURE_OPTIONS);
  let rawPrev = null; let smPrev = null; let rawSum = 0; let smSum = 0; let n = 0;
  for (const f of frames) {
    const g = rec.update(f.lm, Math.round(f.t * 1000), f.hs);
    if (f.lm && g.landmarks) {
      const rawTip = f.lm[8]; const smTip = g.landmarks[8];
      if (rawPrev && smPrev) {
        rawSum += Math.hypot(rawTip.x - rawPrev.x, rawTip.y - rawPrev.y);
        smSum += Math.hypot(smTip.x - smPrev.x, smTip.y - smPrev.y);
        n += 1;
      }
      rawPrev = rawTip; smPrev = smTip;
    } else { rawPrev = null; smPrev = null; }
  }
  assert.ok(n >= 20);
  assert.ok(smSum < rawSum, `smoothed fingertip travel ${smSum.toFixed(3)} should be < raw ${rawSum.toFixed(3)}`);
});
