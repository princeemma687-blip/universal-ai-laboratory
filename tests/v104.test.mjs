// v1.0.4 — Prince's device verdict fixes (24 Dec 2026): app hanging,
// hand moving nothing. Small virtual hand, close-to-grab / open-to-release,
// plain-language feedback, full practical completable by hand alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handClosedAmount, fingerCurls, LANDMARK } from '../src/gestures.js';
import {
  APPARATUS, apparatusById, handToBench, benchToScene,
  createHandPredictor, createGrabController, createHandGuide,
} from '../src/handcontrol.js';
import { createBenchController, PRESETS } from '../src/bench.js';

function makeHand({ fist = false, pinch = 0.12 } = {}) {
  const at = (along, across) => ({ x: 0.5 + across, y: 0.55 - along, z: 0 });
  const lm = Array.from({ length: 21 }, () => at(0, 0));
  lm[LANDMARK.wrist] = at(-0.09, 0);
  lm[LANDMARK.indexMcp] = at(0.02, -0.045);
  lm[LANDMARK.middleMcp] = at(0.03, 0);
  lm[13] = at(0.025, 0.015);
  lm[17] = at(0.02, 0.045);
  const finger = (pip, tip, across) => {
    lm[pip] = at(fist ? 0.05 : 0.10, across);
    lm[tip] = at(fist ? 0.02 : 0.17, across + (fist ? 0.01 : 0));
  };
  finger(LANDMARK.indexPip, LANDMARK.indexTip, -0.045);
  finger(LANDMARK.middlePip, LANDMARK.middleTip, 0);
  finger(13 + 1, LANDMARK.ringTip, 0.015);
  finger(LANDMARK.pinkyPip, LANDMARK.pinkyTip, 0.045);
  const idx = lm[LANDMARK.indexTip];
  lm[LANDMARK.thumbTip] = { x: idx.x - pinch, y: idx.y + pinch * 0.3, z: 0 };
  return lm;
}

test('v104 openness: open palm low, fist and pinch high', () => {
  assert.ok(handClosedAmount(makeHand()) < 0.35, `open=${handClosedAmount(makeHand())}`);
  assert.ok(handClosedAmount(makeHand({ fist: true, pinch: 0.03 })) > 0.6);
  assert.ok(handClosedAmount(makeHand({ pinch: 0.01 })) > 0.55, 'firm pinch grabs');
  assert.equal(fingerCurls(makeHand()).length, 4);
  assert.ok(fingerCurls(makeHand({ fist: true })).every((c) => c > 0.6));
});

test('v104 mapping: hand x is mirrored so virtual hand follows the user', () => {
  const left = handToBench({ x: 0.2, y: 0.5 });
  const right = handToBench({ x: 0.8, y: 0.5 });
  // Camera-left hand appears on the bench right (selfie mirror), and
  // moving the real hand across moves the virtual hand the same way.
  assert.ok(left.x > right.x);
  const scene = benchToScene({ x: apparatusById('flask').x, y: 0.78 });
  assert.ok(Math.abs(scene.x - -0.62) < 0.05, `flask scene x ${scene.x}`);
  assert.equal(scene.y, 0);
});

test('v104 predictor: extrapolates ahead but caps the step', () => {
  const pred = createHandPredictor();
  pred.update({ x: 0.4, y: 0.5 }, 0);
  const out = pred.update({ x: 0.5, y: 0.5 }, 50);
  assert.ok(out.x > 0.5, 'predicted ahead of last position');
  assert.ok(out.x <= 0.56, 'step capped');
  assert.ok(out.speed > 0);
});

test('v104 grab: close over flask grabs, apparatus follows, open releases in place', () => {
  const grab = createGrabController();
  const flask = apparatusById('flask');
  let g = grab.update({ pos: { x: flask.x, y: flask.y }, closedAmount: 0.1, seen: true, nowMs: 0 });
  assert.equal(g.hoverId, 'flask');
  assert.equal(g.heldId, null);
  grab.update({ pos: { x: flask.x, y: flask.y }, closedAmount: 0.9, seen: true, nowMs: 40 });
  g = grab.update({ pos: { x: flask.x, y: flask.y }, closedAmount: 0.9, seen: true, nowMs: 80 });
  assert.equal(g.heldId, 'flask');
  assert.ok(g.events.some((e) => e.type === 'grabbed' && e.name === 'conical flask'));
  g = grab.update({ pos: { x: 0.6, y: 0.5 }, closedAmount: 0.9, seen: true, nowMs: 120 });
  assert.ok(Math.abs(g.heldPos.x - 0.6) < 0.02 && Math.abs(g.heldPos.y - 0.5) < 0.02, 'flask follows hand');
  grab.update({ pos: { x: 0.6, y: 0.5 }, closedAmount: 0.05, seen: true, nowMs: 160 });
  g = grab.update({ pos: { x: 0.6, y: 0.5 }, closedAmount: 0.05, seen: true, nowMs: 200 });
  assert.equal(g.heldId, null);
  assert.ok(g.events.some((e) => e.type === 'released' && e.name === 'conical flask'));
  assert.ok(Math.abs(grab.positionOf('flask').x - 0.6) < 0.02, 'stays where released');
});

test('v104 grab: closing far from apparatus grabs nothing; hand loss releases', () => {
  const grab = createGrabController();
  let g;
  for (let i = 0; i < 4; i += 1) {
    g = grab.update({ pos: { x: 0.05, y: 0.08 }, closedAmount: 0.95, seen: true, nowMs: i * 40 });
  }
  assert.equal(g.heldId, null);
  const flask = apparatusById('flask');
  grab.update({ pos: { x: flask.x, y: flask.y }, closedAmount: 0.95, seen: true, nowMs: 200 });
  g = grab.update({ pos: { x: flask.x, y: flask.y }, closedAmount: 0.95, seen: true, nowMs: 240 });
  assert.equal(g.heldId, 'flask');
  g = grab.update({ seen: false, nowMs: 400 });
  assert.equal(g.heldId, 'flask', 'brief dropout holds');
  g = grab.update({ seen: false, nowMs: 1400 });
  assert.equal(g.heldId, null, 'long loss releases');
  assert.ok(g.events.some((e) => e.type === 'released' && e.reason === 'hand_lost'));
});

test('v104 swirl: circular hand motion while holding flask emits swirl', () => {
  const grab = createGrabController();
  const flask = apparatusById('flask');
  grab.update({ pos: { x: flask.x, y: flask.y }, closedAmount: 0.9, seen: true, nowMs: 0 });
  grab.update({ pos: { x: flask.x, y: flask.y }, closedAmount: 0.9, seen: true, nowMs: 40 });
  let swirled = false;
  for (let i = 0; i < 40; i += 1) {
    const a = (i / 40) * Math.PI * 4;
    const g = grab.update({
      pos: { x: flask.x + Math.cos(a) * 0.07, y: flask.y + Math.sin(a) * 0.07 },
      closedAmount: 0.9, seen: true, nowMs: 80 + i * 40,
    });
    swirled ||= g.events.some((e) => e.type === 'swirled');
  }
  assert.ok(swirled);
});

test('v104 full practical by hand alone: pipette, indicator, tap, swirl, record, results', () => {
  const controller = createBenchController(PRESETS[1]); // ethanoic vs NaOH
  const messages = [];
  let results = null;
  const guide = createHandGuide(controller, {
    feedback: (m) => messages.push(m),
    onResults: (r) => { results = r; },
  });
  const grab = createGrabController();
  let now = 100000;
  const frame = (pos, closedAmount) => {
    now += 40;
    const g = grab.update({ pos, closedAmount, seen: true, nowMs: now });
    for (const e of g.events) {
      if (e.type === 'grabbed') { messages.push(`You have grabbed the ${e.name}`); guide.handleGrab(e.id); }
      if (e.type === 'released') guide.handleRelease(e.id, e.at, grab.positionOf('flask'));
      if (e.type === 'swirled') guide.handleSwirl();
    }
    guide.tick({ heldId: g.heldId, speed: g.speed, nowMs: now, flaskPos: grab.positionOf('flask') });
    return g;
  };
  const closeOn = (id) => { const p = grab.positionOf(id); frame(p, 0.1); frame(p, 0.95); return frame(p, 0.95); };
  const openAt = (pos) => { frame(pos, 0.05); return frame(pos, 0.05); };
  const carryToFlask = (id) => {
    assert.equal(closeOn(id).heldId, id, `grabbed ${id}`);
    const flask = grab.positionOf('flask');
    frame(flask, 0.95);
    openAt(flask);
  };

  for (let aliquot = 0; aliquot < 4 && !guide.finished; aliquot += 1) {
    carryToFlask('pipette');
    assert.ok(guide.aliquotReady, 'aliquot ready after pipette release over flask');
    // Move pipette back out of the way is unnecessary; indicator next.
    carryToFlask('indicator');
    // Flask must be under the tap: carry it home if it drifted.
    const flaskPos = grab.positionOf('flask');
    if (Math.abs(flaskPos.x - apparatusById('tap').x) > 0.15) {
      closeOn('flask');
      frame({ x: apparatusById('tap').x, y: apparatusById('flask').y }, 0.95);
      openAt({ x: apparatusById('tap').x, y: apparatusById('flask').y });
    }
    assert.equal(closeOn('tap').heldId, 'tap');
    let guard = 0;
    while (!controller.viewModel().state.endpointReached && guard < 400) {
      now += 320;
      guide.tick({ heldId: 'tap', speed: 0, nowMs: now, flaskPos: grab.positionOf('flask') });
      guard += 1;
      if (guard % 25 === 0) guide.handleSwirl();
    }
    assert.ok(controller.viewModel().state.endpointReached, 'endpoint reached by tap flow');
    openAt(apparatusById('tap'));
    // Grab flask, swirl once, then hold still to record.
    assert.equal(closeOn('flask').heldId, 'flask');
    guide.handleSwirl();
    const holdPos = grab.positionOf('flask');
    for (let i = 0; i < 40 && !guide.finished; i += 1) {
      now += 100;
      guide.tick({ heldId: 'flask', speed: 0, nowMs: now, flaskPos: holdPos });
    }
    openAt(holdPos);
  }

  assert.ok(guide.finished, 'hand-only practical finished');
  assert.ok(results, 'results produced');
  assert.ok(controller.viewModel().recordedTitres.length >= 2);
  assert.ok(controller.viewModel().concordance.isConcordant);
  assert.ok(results.totalPercent > 0);
  assert.ok(messages.some((m) => m.includes('grabbed the conical flask')));
  assert.ok(messages.some((m) => m.includes('Practical complete')));
  void APPARATUS;
});

import { createIssueLog, redactSensitive, APP_VERSION } from '../src/report.js';

test('v104 report: bounded log, dedupe, errors counted', () => {
  let t = 1000000;
  const log = createIssueLog({ maxEntries: 5, now: () => t });
  log.event('App started');
  log.event('App started'); // consecutive duplicate dropped
  for (let i = 0; i < 8; i += 1) { t += 1000; log.event(`step ${i}`); }
  assert.equal(log.entries.length, 5, 'log stays bounded');
  log.error(new Error('boom'), 'hand control');
  assert.equal(log.errorCount, 1);
  assert.ok(log.entries.some((e) => e.kind === 'error' && e.message.includes('boom')));
});

test('v104 report: tokens and keys are redacted', () => {
  const dirty = 'api_key=sk-1234567890abcdef failed with token abcdefghijklmnopqrstuvwxyz0123456789 and eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart';
  const clean = redactSensitive(dirty);
  assert.ok(!clean.includes('sk-1234567890abcdef'));
  assert.ok(!clean.includes('abcdefghijklmnopqrstuvwxyz0123456789'));
  assert.ok(!clean.includes('eyJhbGciOiJIUzI1NiJ9'));
});

test('v104 report: formatted report has version, device, state, log, errors', () => {
  let t = 2000000;
  const log = createIssueLog({ now: () => t });
  log.event('App started (version 1.0.4)');
  t += 5000; log.event('Hand: You have grabbed the conical flask');
  t += 2000; log.log('hang', 'App froze for about 2.1 seconds');
  log.error(new Error('camera busy'), 'hand control start failed');
  const report = log.buildReport({
    device: { userAgent: 'Mozilla/5.0 (Linux; Android 16; Infinix X6840)', screen: '720x1612 (window 390x844)', language: 'en-NG' },
    state: { screen: 'workbench', 'grabbed item': 'flask', 'tracking fps': 18, 'practical step': 'accurate' },
  });
  assert.ok(report.includes(`App version: ${APP_VERSION}`));
  assert.ok(report.includes('Infinix X6840'));
  assert.ok(report.includes('grabbed item: flask'));
  assert.ok(report.includes('grabbed the conical flask'));
  assert.ok(report.includes('HANG: App froze'));
  assert.ok(report.includes('ERROR: hand control start failed: camera busy'));
  assert.ok(report.includes('no passwords or keys'));
});
