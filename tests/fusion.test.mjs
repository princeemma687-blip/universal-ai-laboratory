import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pickFusedHand, createFusionState, isValidLandmarks,
  createCalibrationMap, calibrationForSource,
} from '../src/fusion.js';
import { createCalibration } from '../src/handtracking.js';

function makeLandmarks(base = 0.5) {
  return Array.from({ length: 21 }, (_, i) => ({
    x: base + (i % 5) * 0.02,
    y: base + Math.floor(i / 5) * 0.02,
    z: 0,
  }));
}

const laptop = (confidence, landmarks = makeLandmarks(0.4)) => ({
  id: 'laptop', landmarks, confidence, timestampMs: 1000,
});
const phone = (confidence, landmarks = makeLandmarks(0.6)) => ({
  id: 'phone', landmarks, confidence, timestampMs: 1000,
});

test('fusion: higher-confidence hand wins', () => {
  const result = pickFusedHand([laptop(0.6), phone(0.9)]);
  assert.equal(result.sourceId, 'phone');
  assert.equal(result.confidence, 0.9);
  assert.equal(result.switched, false);
  assert.equal(result.landmarks.length, 21);

  const flipped = pickFusedHand([phone(0.5), laptop(0.75)]);
  assert.equal(flipped.sourceId, 'laptop');
});

test('fusion: hand-loss fallback switches to the surviving camera', () => {
  const state = createFusionState();
  const first = state.update([laptop(0.9), phone(0.6)]);
  assert.equal(first.sourceId, 'laptop');

  // Laptop loses the hand (no landmarks); phone takes over.
  const second = state.update([laptop(0, null), phone(0.6)]);
  assert.equal(second.sourceId, 'phone');
  assert.equal(second.switched, true);
  assert.equal(second.switchCount, 1);

  // Laptop reacquires with higher confidence: switch back is counted.
  const third = state.update([laptop(0.95), phone(0.6)]);
  assert.equal(third.sourceId, 'laptop');
  assert.equal(third.switched, true);
  assert.equal(third.switchCount, 2);
});

test('fusion: invalid landmarks are rejected', () => {
  assert.equal(isValidLandmarks(makeLandmarks()), true);
  assert.equal(isValidLandmarks(makeLandmarks().slice(0, 20)), false);
  assert.equal(isValidLandmarks(null), false);
  assert.equal(isValidLandmarks(undefined), false);
  const nanHand = makeLandmarks();
  nanHand[8] = { x: Number.NaN, y: 0.5, z: 0 };
  assert.equal(isValidLandmarks(nanHand), false);

  // A high-confidence but invalid hand never wins.
  const result = pickFusedHand([laptop(0.99, nanHand), phone(0.4)]);
  assert.equal(result.sourceId, 'phone');

  const none = pickFusedHand([laptop(0.9, null), phone(0.9, [])]);
  assert.equal(none.sourceId, null);
  assert.equal(none.landmarks, null);
  assert.equal(none.confidence, 0);

  assert.equal(pickFusedHand([]).sourceId, null);
  assert.equal(pickFusedHand(null).sourceId, null);
});

test('fusion: switch counting ignores total loss and same-source reacquire', () => {
  const state = createFusionState();
  state.update([laptop(0.8), phone(0.5)]);
  const lost = state.update([laptop(0, null), phone(0, null)]);
  assert.equal(lost.sourceId, null);
  assert.equal(lost.switchCount, 0);
  assert.equal(state.lastSourceId, 'laptop', 'last source survives total loss');

  const back = state.update([laptop(0.7), phone(0.5)]);
  assert.equal(back.sourceId, 'laptop');
  assert.equal(back.switched, false);
  assert.equal(back.switchCount, 0);

  const swapped = state.update([laptop(0.4), phone(0.9)]);
  assert.equal(swapped.switchCount, 1);
  state.reset();
  assert.equal(state.switchCount, 0);
  assert.equal(state.lastSourceId, null);
});

test('fusion: ties keep the incumbent; switch margin adds stickiness', () => {
  const tie = pickFusedHand([phone(0.8), laptop(0.8)], { lastSourceId: 'laptop' });
  assert.equal(tie.sourceId, 'laptop');
  assert.equal(tie.switched, false);

  const sticky = pickFusedHand([laptop(0.7), phone(0.74)], { lastSourceId: 'laptop', switchMargin: 0.05 });
  assert.equal(sticky.sourceId, 'laptop', 'challenger inside the margin does not take over');

  const decisive = pickFusedHand([laptop(0.7), phone(0.8)], { lastSourceId: 'laptop', switchMargin: 0.05 });
  assert.equal(decisive.sourceId, 'phone');
  assert.equal(decisive.switched, true);
});

test('fusion: stale sources are treated as lost', () => {
  const stale = { ...phone(0.95), timestampMs: 100 };
  const fresh = { ...laptop(0.6), timestampMs: 1000 };
  const result = pickFusedHand([stale, fresh], { nowMs: 1000, maxAgeMs: 500 });
  assert.equal(result.sourceId, 'laptop');

  const noStaleness = pickFusedHand([stale, fresh]);
  assert.equal(noStaleness.sourceId, 'phone', 'without a staleness window the stale hand still wins');
});

test('fusion: per-source calibration map passes points through per camera', () => {
  const map = createCalibrationMap();
  const phoneCalibration = createCalibration([
    { x: 0.2, y: 0.2 }, { x: 0.8, y: 0.9 },
  ]);
  map.set('phone', phoneCalibration);
  assert.equal(map.has('phone'), true);
  assert.equal(map.has('laptop'), false);

  // Phone point at its calibrated centre maps to bench centre.
  const mapped = map.mapPoint('phone', { x: 0.5, y: 0.55 });
  assert.ok(Math.abs(mapped.x - 0.5) < 1e-9);
  assert.ok(Math.abs(mapped.y - 0.5) < 1e-9);

  // Uncalibrated source falls back to the shared default calibration.
  const fallback = calibrationForSource(map, 'laptop');
  assert.equal(fallback.calibrated, false);
  assert.deepEqual(map.get('laptop'), fallback);
  const defaultMapped = map.mapPoint('laptop', { x: 0.5, y: 0.525 });
  assert.ok(Math.abs(defaultMapped.x - 0.5) < 1e-9);
});
