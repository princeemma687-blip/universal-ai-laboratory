// Universal AI Laboratory — pure gesture recognizer (MediaPipe 21-landmark input).
// No DOM, no camera: fully testable in Node on synthetic landmark sequences.
// The browser hand-tracking layer feeds smoothed landmarks in; the bench
// consumes the same semantic events as touch (flask_swirled, flask_grabbed…).

export const LANDMARK = {
  wrist: 0, thumbTip: 4, indexMcp: 5, indexPip: 6, indexTip: 8,
  middleMcp: 9, middlePip: 10, middleTip: 12,
  ringPip: 14, ringTip: 16, pinkyPip: 18, pinkyTip: 20,
};

export function distance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.hypot(dx, dy, dz);
}

export function smoothLandmarks(previous, next, alpha = 0.45) {
  if (!previous || previous.length !== next.length) {
    return next.map((p) => ({ x: p.x, y: p.y, z: p.z ?? 0 }));
  }
  return next.map((p, i) => ({
    x: previous[i].x + alpha * (p.x - previous[i].x),
    y: previous[i].y + alpha * (p.y - previous[i].y),
    z: (previous[i].z ?? 0) + alpha * ((p.z ?? 0) - (previous[i].z ?? 0)),
  }));
}

export function handCenter(landmarks) {
  const ids = [LANDMARK.wrist, LANDMARK.indexMcp, LANDMARK.middleMcp, 13, 17];
  const sum = ids.reduce((acc, id) => ({ x: acc.x + landmarks[id].x, y: acc.y + landmarks[id].y }), { x: 0, y: 0 });
  return { x: sum.x / ids.length, y: sum.y / ids.length };
}

export function pinchDistance(landmarks) {
  return distance(landmarks[LANDMARK.thumbTip], landmarks[LANDMARK.indexTip]);
}

// Hand tilt: angle of wrist→middle-MCP against straight up (image y is down,
// so an upright hand points to smaller y). 0° = fingers up, 90° = sideways.
export function handTiltDeg(landmarks) {
  const w = landmarks[LANDMARK.wrist];
  const m = landmarks[LANDMARK.middleMcp];
  const dx = m.x - w.x;
  const dy = m.y - w.y;
  const angle = Math.atan2(Math.abs(dx), -dy) * (180 / Math.PI);
  return Number.isFinite(angle) ? angle : 0;
}

export function isPointing(landmarks) {
  const wrist = landmarks[LANDMARK.wrist];
  const indexExtended = distance(wrist, landmarks[LANDMARK.indexTip]) > distance(wrist, landmarks[LANDMARK.indexPip]) * 1.15;
  const othersCurled = [LANDMARK.middleTip, LANDMARK.ringTip, LANDMARK.pinkyTip].every((tip) => {
    const pip = tip === LANDMARK.middleTip ? LANDMARK.middlePip : tip === LANDMARK.ringTip ? LANDMARK.ringPip : LANDMARK.pinkyPip;
    return distance(wrist, landmarks[tip]) < distance(wrist, landmarks[pip]) * 1.05;
  });
  return indexExtended && othersCurled;
}

export function createGestureRecognizer(options = {}) {
  const pinchOn = options.pinchThreshold ?? 0.045;
  const pinchOff = pinchOn * 1.7; // hysteresis so a held pinch does not flicker
  const smoothing = options.smoothing ?? 0.45;
  const pourTiltDeg = options.pourTiltDeg ?? 35;
  const flaskZone = options.flaskZone ?? { xMin: 0.2, xMax: 0.8, yMin: 0.35, yMax: 0.95 };

  let smoothed = null;
  let pinching = false;
  let grabbed = false;
  let lastCenter = null;
  let lastAngle = null;
  let swirlAngleAccum = 0; // radians accumulated in the current circular motion
  let swirlRotations = 0;
  let lastTimeMs = null;
  const centerTrail = [];

  function inFlaskZone(c) {
    return c.x >= flaskZone.xMin && c.x <= flaskZone.xMax && c.y >= flaskZone.yMin && c.y <= flaskZone.yMax;
  }

  function update(landmarks, timeMs = 0) {
    const events = [];
    if (!landmarks || landmarks.length < 21) {
      if (grabbed) events.push({ type: 'flask_released', reason: 'hand_lost' });
      pinching = false;
      grabbed = false;
      smoothed = null;
      return { gesture: 'none', pinching: false, grabbed: false, events, handCenter: null, tiltDeg: 0, pouring: false, swirling: false, swirlRotations, pointing: false, fingertip: null, landmarks: null };
    }

    smoothed = smoothLandmarks(smoothed, landmarks, smoothing);
    const center = handCenter(smoothed);
    const pinch = pinchDistance(smoothed);
    const tilt = handTiltDeg(smoothed);
    const pointing = !pinching && isPointing(smoothed);

    // Pinch with hysteresis.
    if (!pinching && pinch <= pinchOn) {
      pinching = true;
      events.push({ type: 'pinch_start', pinchDistance: pinch });
      if (inFlaskZone(center)) {
        grabbed = true;
        events.push({ type: 'flask_grabbed', at: { ...center } });
      }
    } else if (pinching && pinch >= pinchOff) {
      pinching = false;
      events.push({ type: 'pinch_end', pinchDistance: pinch });
      if (grabbed) {
        grabbed = false;
        events.push({ type: 'flask_released', at: { ...center } });
      }
    }

    // Swirl: accumulate signed angular motion of the hand centre around the
    // recent trail centroid while the flask is grabbed.
    centerTrail.push({ ...center, t: timeMs });
    while (centerTrail.length > 40) centerTrail.shift();
    let swirling = false;
    if (grabbed && centerTrail.length >= 6) {
      const centroid = centerTrail.reduce((a, p) => ({ x: a.x + p.x / centerTrail.length, y: a.y + p.y / centerTrail.length }), { x: 0, y: 0 });
      const angle = Math.atan2(center.y - centroid.y, center.x - centroid.x);
      const radius = Math.hypot(center.x - centroid.x, center.y - centroid.y);
      if (lastAngle != null && radius > 0.012) {
        let delta = angle - lastAngle;
        if (delta > Math.PI) delta -= 2 * Math.PI;
        if (delta < -Math.PI) delta += 2 * Math.PI;
        if (Math.abs(delta) > 0.04) {
          swirlAngleAccum += delta;
          swirling = true;
          if (Math.abs(swirlAngleAccum) >= Math.PI) {
            swirlRotations += Math.abs(swirlAngleAccum) / (2 * Math.PI);
            events.push({ type: 'flask_swirled', source: 'hand', rotations: Number(swirlRotations.toFixed(2)) });
            swirlAngleAccum = 0;
          }
        }
      }
      lastAngle = angle;
    } else {
      lastAngle = null;
      swirlAngleAccum = 0;
    }

    const pouring = grabbed && tilt >= pourTiltDeg;
    if (pouring) events.push({ type: 'flask_tilted_pour', tiltDeg: Number(tilt.toFixed(1)) });
    if (pointing) events.push({ type: 'point_select', at: { x: smoothed[LANDMARK.indexTip].x, y: smoothed[LANDMARK.indexTip].y } });

    const gesture = grabbed
      ? (pouring ? 'pour' : swirling ? 'swirl' : 'grab')
      : pointing ? 'point' : pinching ? 'pinch' : 'none';

    lastCenter = center;
    lastTimeMs = timeMs;
    return {
      gesture, pinching, grabbed, events,
      handCenter: center, pinchDistance: pinch, tiltDeg: tilt,
      pouring, swirling, swirlRotations: Number(swirlRotations.toFixed(2)),
      pointing, fingertip: pointing ? { x: smoothed[LANDMARK.indexTip].x, y: smoothed[LANDMARK.indexTip].y } : null,
      landmarks: smoothed, lastTimeMs,
    };
  }

  return {
    update,
    reset() {
      smoothed = null; pinching = false; grabbed = false;
      lastCenter = null; lastAngle = null; swirlAngleAccum = 0; swirlRotations = 0;
      centerTrail.length = 0;
    },
    get state() { return { pinching, grabbed, swirlRotations, lastCenter }; },
  };
}
