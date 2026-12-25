// Universal AI Laboratory — hand control layer (v1.0.4).
// Pure logic, no DOM: apparatus zones in bench space, grab/release state
// machine, motion prediction, and the guided hand-only practical flow.
// The bench screen draws a small virtual hand at the hand's bench
// position; closing the real hand grabs the apparatus under it, opening
// releases it. Everything here is unit-tested in Node.

import { handClosedAmount } from './gestures.js';

export { handClosedAmount };

// Apparatus in bench space (0..1 across the bench view, y down). Positions
// match where the apparatus sits in the 3D scene on a phone screen.
export const APPARATUS = [
  { id: 'tap', name: 'burette tap', x: 0.42, y: 0.48, radius: 0.16, movable: false },
  { id: 'flask', name: 'conical flask', x: 0.42, y: 0.68, radius: 0.18, movable: true },
  { id: 'pipette', name: 'pipette', x: 0.68, y: 0.45, radius: 0.17, movable: true },
  { id: 'indicator', name: 'indicator bottle', x: 0.63, y: 0.72, radius: 0.16, movable: true },
];

export function apparatusById(id) {
  return APPARATUS.find((a) => a.id === id) ?? null;
}

// Mirror the camera x so the virtual hand moves the way the user's hand
// moves (front camera landmarks are unmirrored), then map the comfortable
// reach zone onto the bench.
export function handToBench(center, calibration = { xMin: 0.12, xMax: 0.88, yMin: 0.1, yMax: 0.92 }) {
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const xRange = Math.max(0.05, calibration.xMax - calibration.xMin);
  const yRange = Math.max(0.05, calibration.yMax - calibration.yMin);
  return {
    x: clamp01(1 - (center.x - calibration.xMin) / xRange),
    y: clamp01((center.y - calibration.yMin) / yRange),
  };
}

// Bench space -> 3D scene coordinates (flask home scene x -0.62 sits at
// bench x 0.42 on a phone screen; bench y 0.78 is the bench top, scene y 0).
export function benchToScene(pos) {
  return {
    x: (pos.x - 0.42) * 4.4 - 0.62,
    y: Math.max(0, Math.min(1.35, (0.78 - pos.y) * 2.6)),
  };
}

// Motion prediction: extrapolate the hand centre a short way ahead from
// its smoothed velocity so the virtual hand lands where the real hand
// already is, cancelling tracking pipeline delay. Capped so a sudden stop
// cannot overshoot wildly.
export function createHandPredictor({ aheadMs = 45, maxStep = 0.06 } = {}) {
  let last = null;
  let lastMs = null;
  let vel = { x: 0, y: 0 };
  return {
    reset() { last = null; lastMs = null; vel = { x: 0, y: 0 }; },
    update(pos, nowMs) {
      if (!pos) { this.reset(); return null; }
      if (last && lastMs != null) {
        const dt = Math.max(8, nowMs - lastMs) / 1000;
        const vx = (pos.x - last.x) / dt;
        const vy = (pos.y - last.y) / dt;
        vel = { x: vel.x * 0.55 + vx * 0.45, y: vel.y * 0.55 + vy * 0.45 };
      }
      last = { ...pos };
      lastMs = nowMs;
      const step = aheadMs / 1000;
      const clampStep = (v) => Math.max(-maxStep, Math.min(maxStep, v));
      return {
        x: Math.max(0, Math.min(1, pos.x + clampStep(vel.x * step))),
        y: Math.max(0, Math.min(1, pos.y + clampStep(vel.y * step))),
        speed: Math.hypot(vel.x, vel.y),
      };
    },
  };
}

// Grab/release state machine. Close the hand (fist or pinch) while the
// virtual hand is over an apparatus to grab it; open the hand to release.
// Movable apparatus follows the hand and stays where it is released.
export function createGrabController({
  apparatus = APPARATUS,
  closeThreshold = 0.55,
  openThreshold = 0.35,
  debounceFrames = 2,
  handLossReleaseMs = 800,
} = {}) {
  const positions = new Map(apparatus.map((a) => [a.id, { x: a.x, y: a.y }]));
  let heldId = null;
  let grabOffset = { x: 0, y: 0 };
  let closedFrames = 0;
  let openFrames = 0;
  let missingSince = null;
  let lastPos = null;
  let lastMs = null;
  let speed = 0;
  const trail = [];
  let lastAngle = null;
  let swirlAccum = 0;

  function nearest(pos) {
    let best = null;
    let bestDist = Infinity;
    for (const a of apparatus) {
      const p = positions.get(a.id);
      const d = Math.hypot(pos.x - p.x, pos.y - p.y);
      if (d <= a.radius && d < bestDist) { best = a; bestDist = d; }
    }
    return best;
  }

  function release(events, reason) {
    if (!heldId) return;
    const a = apparatusById(heldId);
    const at = { ...positions.get(heldId) };
    events.push({ type: 'released', id: heldId, name: a?.name ?? heldId, at, reason });
    // Tools used over the flask (pipette, indicator) return to their rest
    // position instead of stacking on the flask, where the next grab
    // would be ambiguous.
    if ((heldId === 'pipette' || heldId === 'indicator') && reason === 'opened') {
      const flask = positions.get('flask');
      if (flask && Math.hypot(at.x - flask.x, at.y - flask.y) < 0.24) {
        positions.set(heldId, { x: a.x, y: a.y });
        events.push({ type: 'returned_home', id: heldId });
      }
    }
    heldId = null;
    lastAngle = null;
    swirlAccum = 0;
    trail.length = 0;
  }

  function update({ pos = null, closedAmount = 0, seen = false, nowMs = 0 } = {}) {
    const events = [];
    if (!seen || !pos) {
      if (missingSince == null) missingSince = nowMs;
      if (heldId && nowMs - missingSince >= handLossReleaseMs) release(events, 'hand_lost');
      closedFrames = 0; openFrames = 0;
      return { hoverId: null, heldId, heldPos: heldId ? { ...positions.get(heldId) } : null, events, speed: 0, positions };
    }
    missingSince = null;

    if (lastPos && lastMs != null) {
      const dt = Math.max(8, nowMs - lastMs) / 1000;
      speed = Math.hypot(pos.x - lastPos.x, pos.y - lastPos.y) / dt;
    }
    lastPos = { ...pos };
    lastMs = nowMs;

    if (closedAmount >= closeThreshold) { closedFrames += 1; openFrames = 0; }
    else if (closedAmount <= openThreshold) { openFrames += 1; closedFrames = 0; }
    else { closedFrames = 0; openFrames = 0; }

    const hover = heldId ? null : nearest(pos);

    if (!heldId && hover && closedFrames >= debounceFrames) {
      heldId = hover.id;
      const p = positions.get(heldId);
      grabOffset = { x: p.x - pos.x, y: p.y - pos.y };
      trail.length = 0; lastAngle = null; swirlAccum = 0;
      events.push({ type: 'grabbed', id: heldId, name: hover.name, at: { ...p } });
    } else if (heldId && openFrames >= debounceFrames) {
      release(events, 'opened');
    }

    if (heldId) {
      const a = apparatusById(heldId);
      if (a?.movable) {
        positions.set(heldId, {
          x: Math.max(0.04, Math.min(0.96, pos.x + grabOffset.x)),
          y: Math.max(0.08, Math.min(0.92, pos.y + grabOffset.y)),
        });
      }
      // Swirl: circular hand motion while holding the flask.
      if (heldId === 'flask') {
        trail.push({ ...pos });
        while (trail.length > 36) trail.shift();
        if (trail.length >= 8) {
          const c = trail.reduce((acc, p) => ({ x: acc.x + p.x / trail.length, y: acc.y + p.y / trail.length }), { x: 0, y: 0 });
          const radius = Math.hypot(pos.x - c.x, pos.y - c.y);
          const angle = Math.atan2(pos.y - c.y, pos.x - c.x);
          if (lastAngle != null && radius > 0.025) {
            let delta = angle - lastAngle;
            if (delta > Math.PI) delta -= 2 * Math.PI;
            if (delta < -Math.PI) delta += 2 * Math.PI;
            if (Math.abs(delta) > 0.05) {
              swirlAccum += delta;
              if (Math.abs(swirlAccum) >= Math.PI) {
                swirlAccum = 0;
                events.push({ type: 'swirled', id: 'flask' });
              }
            }
          }
          lastAngle = angle;
        }
      }
    }

    return {
      hoverId: hover?.id ?? null,
      heldId,
      heldPos: heldId ? { ...positions.get(heldId) } : null,
      events,
      speed,
      positions,
    };
  }

  return {
    update,
    get heldId() { return heldId; },
    positionOf(id) { return { ...positions.get(id) }; },
    reset() {
      heldId = null; closedFrames = 0; openFrames = 0; missingSince = null;
      for (const a of apparatus) positions.set(a.id, { x: a.x, y: a.y });
    },
  };
}

// Guided hand-only practical: pipette -> indicator -> tap flow -> swirl ->
// endpoint -> hold flask still to record -> repeat until concordant ->
// reading + calculation + results. Hooks: feedback(message),
// onAction() after any controller change, onResults(results).
export function createHandGuide(controller, hooks = {}) {
  const feedback = hooks.feedback ?? (() => {});
  const onAction = hooks.onAction ?? (() => {});
  const onResults = hooks.onResults ?? (() => {});
  let aliquotReady = false;
  let indicatorReady = false;
  let lastFlowMs = 0;
  let stillSince = null;
  let finished = false;

  const vm = () => controller.viewModel();
  const needsIndicator = () => vm().plan.family !== 'permanganateRedox';

  function prompt() {
    if (finished) return 'Practical complete. Your results are below.';
    if (!aliquotReady) return 'Grab the pipette, bring it over the conical flask, then open your hand.';
    if (needsIndicator() && !indicatorReady) return 'Grab the indicator bottle, bring it over the flask, then open your hand.';
    const s = vm().state;
    if (s.endpointReached) return 'Endpoint colour reached. Grab the conical flask and hold it still to record the titre.';
    if (s.volumeAddedCm3 > 0) return 'Close your hand on the burette tap for more titrant. Grab the flask and circle your hand to swirl.';
    return 'Put the flask under the burette, then close your hand on the burette tap to start the titrant.';
  }

  function sayPrompt() { feedback(prompt()); }

  function handleGrab(id) {
    if (finished) return;
    if (id === 'tap') {
      if (!aliquotReady) { feedback('Add the aliquot first: grab the pipette and bring it over the flask.'); return; }
      if (needsIndicator() && !indicatorReady) { feedback('Add the indicator first: grab the indicator bottle and bring it over the flask.'); return; }
      const steps = vm().completedSteps;
      if (!steps.includes('rinse-burette')) { controller.chooseBuretteRinse('titrant'); onAction(); }
      if (!steps.includes('fill-burette')) { controller.fillBurette({ funnelRemoved: true, bubbleExpelled: true }); onAction(); }
      feedback('Burette tap open - titrant is flowing. Open your hand to stop.');
    }
  }

  function handleRelease(id, at, flaskPos) {
    if (finished) return;
    const overFlask = at && flaskPos && Math.hypot(at.x - flaskPos.x, at.y - flaskPos.y) < 0.24;
    if (id === 'pipette' && overFlask && !aliquotReady) {
      aliquotReady = true;
      if (!vm().completedSteps.includes('pipette')) controller.choosePipetteRinse('analyte');
      onAction();
      feedback('Aliquot added to the flask. ' + prompt());
      return;
    }
    if (id === 'indicator' && overFlask && !indicatorReady) {
      indicatorReady = true;
      if (!vm().completedSteps.includes('indicator')) controller.addIndicator(vm().plan.indicator);
      onAction();
      feedback('Indicator added. ' + prompt());
      return;
    }
    if (id === 'tap') { feedback('Tap closed. ' + prompt()); return; }
    sayPrompt();
  }

  function handleSwirl() {
    controller.swirl('hand');
    onAction();
  }

  // Called every tracking frame while hand control is live.
  function tick({ heldId = null, speed = 0, nowMs = 0, flaskPos = null } = {}) {
    if (finished) return;
    const s = vm().state;

    // Titrant flow while the hand stays closed on the tap.
    if (heldId === 'tap' && aliquotReady && (!needsIndicator() || indicatorReady)) {
      const flaskUnderTap = !flaskPos || Math.abs(flaskPos.x - apparatusById('tap').x) < 0.2;
      if (!flaskUnderTap) {
        if (nowMs - lastFlowMs > 1500) { lastFlowMs = nowMs; feedback('Move the conical flask under the burette first, then hold the tap.'); }
      } else if (s.endpointReached) {
        if (nowMs - lastFlowMs > 1500) { lastFlowMs = nowMs; feedback(prompt()); }
      } else {
        const titres = vm().recordedTitres;
        const lastTitre = titres.length ? titres[titres.length - 1] : null;
        const nearExpected = lastTitre != null && s.volumeAddedCm3 > lastTitre - 2;
        const interval = nearExpected ? 260 : 320;
        if (nowMs - lastFlowMs >= interval) {
          lastFlowMs = nowMs;
          if (nearExpected) controller.singleDrop('hand');
          else controller.streamTick('hand');
          onAction();
          if (vm().state.endpointReached) feedback(prompt());
        }
      }
    }

    // Record the titre: endpoint reached + flask held still.
    if (s.endpointReached && heldId === 'flask' && speed < 0.1) {
      if (stillSince == null) stillSince = nowMs;
      if (nowMs - stillSince >= 1200) {
        stillSince = null;
        const result = controller.recordTitre();
        onAction();
        const after = vm();
        const titre = after.recordedTitres[after.recordedTitres.length - 1];
        if (after.concordance.isConcordant) {
          finish();
        } else {
          controller.resetAliquot();
          aliquotReady = false;
          indicatorReady = false;
          onAction();
          feedback(`Titre recorded: ${titre.toFixed(2)} cm3. New aliquot - grab the pipette again.`);
        }
        void result;
      }
    } else {
      stillSince = null;
    }
  }

  function finish() {
    const before = vm();
    const actual = before.state.buretteReadingCm3;
    const reading = Math.round(actual * 20) / 20; // nearest 0.05 cm3
    controller.submitReading(reading, { meniscusRule: before.plan.family === 'permanganateRedox' ? 'top' : 'bottom' });
    const after = vm();
    if (after.calculated && after.concordance.average != null) {
      controller.submitCalculation({
        averageCm3: after.concordance.average,
        concentrationMolDm3: after.calculated.molDm3,
      });
    }
    finished = true;
    const res = controller.results();
    onAction();
    onResults(res);
    feedback(`Practical complete. Average titre ${after.concordance.average?.toFixed(2)} cm3, concentration ${after.calculated?.molDm3} mol/dm3. Score ${res.totalPercent}% - ${res.grade}.`);
  }

  return {
    prompt, sayPrompt, handleGrab, handleRelease, handleSwirl, tick,
    get finished() { return finished; },
    get aliquotReady() { return aliquotReady; },
    reset() { aliquotReady = false; indicatorReady = false; finished = false; stillSince = null; lastFlowMs = 0; },
  };
}
