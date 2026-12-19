import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createGestureRecognizer, smoothLandmarks, pinchDistance, handTiltDeg, isPointing, LANDMARK,
} from '../src/gestures.js';

// Synthetic 21-landmark hand. Base pose: upright open hand centred at (cx, cy).
function makeHand({ cx = 0.5, cy = 0.55, pinch = 0.12, tiltDeg = 0, pointing = false } = {}) {
  const rad = (tiltDeg * Math.PI) / 180;
  const up = { x: Math.sin(rad), y: -Math.cos(rad) }; // finger direction
  const side = { x: Math.cos(rad), y: Math.sin(rad) };
  const at = (along, across) => ({
    x: cx + up.x * along + side.x * across,
    y: cy + up.y * along + side.y * across,
    z: 0,
  });
  const lm = Array.from({ length: 21 }, () => at(0, 0));
  lm[LANDMARK.wrist] = at(-0.09, 0);
  lm[LANDMARK.indexMcp] = at(0.02, -0.045);
  lm[LANDMARK.middleMcp] = at(0.03, 0);
  lm[13] = at(0.025, 0.015);
  lm[17] = at(0.02, 0.045);
  const finger = (mcp, pip, tip, across, extended) => {
    lm[pip] = at(extended ? 0.10 : 0.05, across);
    lm[tip] = at(extended ? 0.17 : 0.03, across + (extended ? 0 : 0.01));
    void mcp;
  };
  finger(LANDMARK.indexMcp, LANDMARK.indexPip, LANDMARK.indexTip, -0.045, true);
  finger(LANDMARK.middleMcp, LANDMARK.middlePip, LANDMARK.middleTip, 0, !pointing);
  finger(13, LANDMARK.ringPip, LANDMARK.ringTip, 0.015, !pointing);
  finger(17, LANDMARK.pinkyPip, LANDMARK.pinkyTip, 0.045, !pointing);
  // Thumb tip placed `pinch` away from the index tip.
  const idx = lm[LANDMARK.indexTip];
  lm[LANDMARK.thumbTip] = { x: idx.x - pinch, y: idx.y + pinch * 0.3, z: 0 };
  return lm;
}

test('gestures: pinch distance and tilt primitives', () => {
  const open = makeHand({ pinch: 0.12 });
  const closed = makeHand({ pinch: 0.02 });
  assert.ok(pinchDistance(closed) < pinchDistance(open));
  assert.ok(handTiltDeg(makeHand({ tiltDeg: 0 })) < 5);
  assert.ok(handTiltDeg(makeHand({ tiltDeg: 60 })) > 45);
});

test('gestures: pinch grabs the flask in-zone and release lets go', () => {
  const rec = createGestureRecognizer();
  let g = rec.update(makeHand({ pinch: 0.12 }), 0);
  assert.equal(g.grabbed, false);
  // Smoothing converges over a few frames, as with a real held pinch.
  let grabbedEvent = false;
  for (let i = 1; i <= 5; i += 1) {
    g = rec.update(makeHand({ pinch: 0.02 }), i * 50);
    grabbedEvent ||= g.events.some((e) => e.type === 'flask_grabbed');
  }
  assert.equal(g.grabbed, true);
  assert.ok(grabbedEvent);
  assert.equal(g.gesture, 'grab');
  let releasedEvent = false;
  for (let i = 6; i <= 11; i += 1) {
    g = rec.update(makeHand({ pinch: 0.13 }), i * 50);
    releasedEvent ||= g.events.some((e) => e.type === 'flask_released');
  }
  assert.equal(g.grabbed, false);
  assert.ok(releasedEvent);
});

test('gestures: pinch outside the flask zone does not grab', () => {
  const rec = createGestureRecognizer();
  const g = rec.update(makeHand({ cx: 0.05, cy: 0.1, pinch: 0.02 }), 0);
  assert.equal(g.pinching, true);
  assert.equal(g.grabbed, false);
});

test('gestures: tilt while grabbed reads as pour', () => {
  const rec = createGestureRecognizer();
  let g;
  for (let i = 0; i < 5; i += 1) g = rec.update(makeHand({ pinch: 0.02, tiltDeg: 0 }), i * 50);
  assert.equal(g.grabbed, true);
  for (let i = 5; i < 12; i += 1) g = rec.update(makeHand({ pinch: 0.02, tiltDeg: 55 }), i * 50);
  assert.equal(g.pouring, true);
  assert.equal(g.gesture, 'pour');
  assert.ok(g.events.some((e) => e.type === 'flask_tilted_pour'));
});

test('gestures: circular hand motion accumulates swirl rotations', () => {
  const rec = createGestureRecognizer({ smoothing: 1 });
  let swirlEvents = 0;
  for (let i = 0; i < 90; i += 1) {
    const a = (i / 90) * Math.PI * 4; // two full circles
    const hand = makeHand({ cx: 0.5 + Math.cos(a) * 0.06, cy: 0.55 + Math.sin(a) * 0.06, pinch: 0.02 });
    const g = rec.update(hand, i * 33);
    swirlEvents += g.events.filter((e) => e.type === 'flask_swirled').length;
  }
  assert.ok(swirlEvents >= 2, `expected >=2 swirl events, got ${swirlEvents}`);
  assert.ok(rec.state.swirlRotations >= 1);
});

test('gestures: point-select pose is recognised', () => {
  const hand = makeHand({ pinch: 0.12, pointing: true });
  assert.equal(isPointing(hand), true);
  const rec = createGestureRecognizer();
  const g = rec.update(hand, 0);
  assert.equal(g.gesture, 'point');
  assert.ok(g.fingertip);
});

test('gestures: smoothing reduces landmark jitter', () => {
  const base = makeHand({});
  const jittered = base.map((p, i) => ({ x: p.x + (i % 2 ? 0.02 : -0.02), y: p.y + (i % 3 ? 0.015 : -0.015), z: 0 }));
  const smoothed = smoothLandmarks(base, jittered, 0.3);
  const err = (pts) => pts.reduce((s, p, i) => s + Math.abs(p.x - base[i].x) + Math.abs(p.y - base[i].y), 0);
  assert.ok(err(smoothed) < err(jittered), 'smoothed landmarks sit closer to the true pose');
});

test('gestures: hand loss releases the flask safely', () => {
  const rec = createGestureRecognizer();
  rec.update(makeHand({ pinch: 0.02 }), 0);
  const g = rec.update(null, 50);
  assert.equal(g.grabbed, false);
  assert.ok(g.events.some((e) => e.type === 'flask_released'));
});
