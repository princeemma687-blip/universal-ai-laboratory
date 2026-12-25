// Universal AI Laboratory — touch + mouse pointer logic (v1.0.5).
// Pure helpers, no DOM: drag decisions, scene<->bench coordinate mapping
// and grab feedback wording shared by hand, voice, touch and mouse so
// every input mode behaves and speaks the same way.

export const MOVABLE_APPARATUS = ['flask', 'pipette', 'indicator', 'wash-bottle'];

export const APPARATUS_NAMES = {
  flask: 'conical flask',
  tap: 'burette tap',
  burette: 'burette',
  pipette: 'pipette',
  indicator: 'indicator bottle',
  'wash-bottle': 'wash bottle',
};

export function apparatusName(id) {
  return APPARATUS_NAMES[id] ?? id;
}

export function isMovable(id) {
  return MOVABLE_APPARATUS.includes(id);
}

// Same wording the hand layer uses, so feedback is identical however the
// apparatus was grabbed.
export function grabFeedback(id, source = 'pointer') {
  const releaseHint = source === 'voice'
    ? 'Say "release" to let go.'
    : source === 'hand'
      ? 'Open your hand to release it.'
      : 'Let go to release it.';
  return `You have grabbed the ${apparatusName(id)}. ${releaseHint}`;
}

export function releaseFeedback(id) {
  return `Released the ${apparatusName(id)}.`;
}

// Decide what a press-drag means. Mouse and pen drag apparatus in any
// direction. A finger drag that starts mostly vertical must keep
// scrolling the page (the bench tab scroll fix); a mostly sideways
// finger drag moves the apparatus. Small movements are a tap/click
// (select), not a drag.
export function dragDecision({ pointerType = 'mouse', dx = 0, dy = 0, thresholdPx = 7 } = {}) {
  const dist = Math.hypot(dx, dy);
  if (dist < thresholdPx) return 'pending';
  if (pointerType === 'touch' && Math.abs(dy) > Math.abs(dx) * 1.4) return 'scroll';
  return 'drag';
}

// 3D scene position -> bench space (0..1), inverse of handcontrol's
// benchToScene, so pointer releases can reuse the guided practical flow
// (pipette/indicator over the flask, flask under the tap).
export function sceneToBench(scene) {
  return {
    x: (scene.x + 0.62) / 4.4 + 0.42,
    y: 0.78 - scene.y / 2.6,
  };
}

export function isOverFlask(benchPos, flaskBenchPos, radius = 0.24) {
  if (!benchPos || !flaskBenchPos) return false;
  return Math.hypot(benchPos.x - flaskBenchPos.x, benchPos.y - flaskBenchPos.y) < radius;
}

// Keep dragged apparatus on the bench top, in front of the stand.
export function clampDragPosition(pos, home) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  return {
    x: clamp(pos.x, home.x - 1.7, home.x + 1.9),
    y: clamp(pos.y, 0, 1.15),
    z: clamp(pos.z ?? home.z, -0.9, 1.1),
  };
}

// Circular pointer motion while holding the flask counts as swirling,
// same rule as the hand layer (half a turn accumulates one swirl).
export function swirlDelta(lastAngle, angle) {
  if (lastAngle == null || angle == null) return 0;
  let delta = angle - lastAngle;
  if (delta > Math.PI) delta -= 2 * Math.PI;
  if (delta < -Math.PI) delta += 2 * Math.PI;
  return delta;
}
