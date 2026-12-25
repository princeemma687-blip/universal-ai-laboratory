// Universal AI Laboratory — pure gesture recognizer (MediaPipe 21-landmark input).
// No DOM, no camera: fully testable in Node on synthetic landmark sequences
// and on real-video landmark fixtures (tests/video-fixtures.test.mjs).
//
// Tuning (2026-12-19 video corpus, see hidden checkpoint): scale-relative
// pinch (absolute thresholds false-grab on small/far hands), pour/point
// event throttling (per-frame events flooded the session log), hand-loss
// grace frames (single-frame dropouts released the flask), adaptive
// smoothing (less lag on fast motion, less jitter at rest), swirl decay.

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

// One Euro filter (Casiez et al.): adaptive low-pass that smooths jitter
// hard when the hand is still and follows fast motion with little lag.
// Pure and unit-tested; used for landmark smoothing on low-end phones.
export function oneEuroAlpha(cutoffHz, dtSeconds) {
  const tau = 1 / (2 * Math.PI * Math.max(0.01, cutoffHz));
  return 1 / (1 + tau / Math.max(0.001, dtSeconds));
}

export function createOneEuroLandmarkSmoother({ minCutoff = 1.4, beta = 0.9, derivativeCutoff = 1.0 } = {}) {
  let prev = null;       // filtered landmarks
  let prevRaw = null;    // last raw landmarks
  let prevDeriv = null;  // filtered derivative per landmark
  let lastMs = null;
  return {
    reset() { prev = null; prevRaw = null; prevDeriv = null; lastMs = null; },
    update(next, timeMs = 0) {
      if (!next) { this.reset(); return null; }
      if (!prev || prev.length !== next.length || lastMs == null) {
        prev = next.map((p) => ({ x: p.x, y: p.y, z: p.z ?? 0 }));
        prevRaw = prev.map((p) => ({ ...p }));
        prevDeriv = next.map(() => ({ x: 0, y: 0, z: 0 }));
        lastMs = timeMs;
        return prev.map((p) => ({ ...p }));
      }
      const dt = Math.min(0.1, Math.max(0.004, (timeMs - lastMs) / 1000 || 1 / 30));
      lastMs = timeMs;
      const aDeriv = oneEuroAlpha(derivativeCutoff, dt);
      const out = next.map((p, i) => {
        const raw = { x: p.x, y: p.y, z: p.z ?? 0 };
        const deriv = {
          x: prevDeriv[i].x + aDeriv * (((raw.x - prevRaw[i].x) / dt) - prevDeriv[i].x),
          y: prevDeriv[i].y + aDeriv * (((raw.y - prevRaw[i].y) / dt) - prevDeriv[i].y),
          z: prevDeriv[i].z + aDeriv * (((raw.z - prevRaw[i].z) / dt) - prevDeriv[i].z),
        };
        prevDeriv[i] = deriv;
        const speed = Math.hypot(deriv.x, deriv.y);
        const alpha = oneEuroAlpha(minCutoff + beta * speed, dt);
        return {
          x: prev[i].x + alpha * (raw.x - prev[i].x),
          y: prev[i].y + alpha * (raw.y - prev[i].y),
          z: prev[i].z + alpha * (raw.z - prev[i].z),
        };
      });
      prevRaw = next.map((p) => ({ x: p.x, y: p.y, z: p.z ?? 0 }));
      prev = out;
      return out.map((p) => ({ ...p }));
    },
  };
}

export function handCenter(landmarks) {
  const ids = [LANDMARK.wrist, LANDMARK.indexMcp, LANDMARK.middleMcp, 13, 17];
  const sum = ids.reduce((acc, id) => ({ x: acc.x + landmarks[id].x, y: acc.y + landmarks[id].y }), { x: 0, y: 0 });
  return { x: sum.x / ids.length, y: sum.y / ids.length };
}

export function pinchDistance(landmarks) {
  return distance(landmarks[LANDMARK.thumbTip], landmarks[LANDMARK.indexTip]);
}

// Wrist→middle-MCP length: the hand's apparent size. Pinch thresholds scale
// with it so a far/small hand behaves like a near/large one.
export function handScale(landmarks) {
  return distance(landmarks[LANDMARK.wrist], landmarks[LANDMARK.middleMcp]);
}

export function pinchRatio(landmarks) {
  const scale = handScale(landmarks);
  return scale > 0 ? pinchDistance(landmarks) / scale : Infinity;
}

// How closed the hand is, 0 (open palm) to 1 (tight fist / firm pinch).
// Combines finger curl (fingertips drawn toward the wrist) with pinch
// (thumb tip to index tip), so either a fist or a pinch reads as "grab"
// and an open palm reads as "release" (Prince's v1.0.4 spec).
export function fingerCurls(landmarks) {
  const wrist = landmarks[LANDMARK.wrist];
  const scale = handScale(landmarks) || 1;
  const fingers = [
    [LANDMARK.indexTip, LANDMARK.indexMcp],
    [LANDMARK.middleTip, LANDMARK.middleMcp],
    [LANDMARK.ringTip, 13],
    [LANDMARK.pinkyTip, 17],
  ];
  return fingers.map(([tip, mcp]) => {
    const reach = (distance(wrist, landmarks[tip]) - distance(wrist, landmarks[mcp])) / scale;
    // Extended finger reach ~1.0-1.3 hand-scales past the knuckle;
    // curled fingertip folds back to ~0 or below.
    return Math.max(0, Math.min(1, 1 - reach / 1.05));
  });
}

export function handClosedAmount(landmarks) {
  if (!landmarks || landmarks.length < 21) return 0;
  const curls = fingerCurls(landmarks);
  const curlMean = curls.reduce((a, b) => a + b, 0) / curls.length;
  const pinchClosed = Math.max(0, Math.min(1, 1 - pinchRatio(landmarks) / 0.75));
  return Math.max(curlMean, pinchClosed * 0.92);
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

// Options the app ships with (video-tuned). Sensitivity slider scales the
// relative pinch threshold: higher sensitivity = easier pinch.
export function gestureOptionsForSensitivity(sensitivity = 1) {
  return {
    pinchMode: 'relative',
    pinchRelative: 0.38 * (0.7 + 0.3 * sensitivity),
    pinchHysteresis: 1.6,
    minHandScale: 0.04,
    smoothing: 0.5,
    adaptiveSmoothing: true,
    smoothingMode: 'oneeuro',
    pourTiltDeg: 35,
    pinchDebounceFrames: 2,
    pourDebounceFrames: 3,
    pourEventIntervalMs: 1500,
    pointEventMove: 0.05,
    handLossGraceFrames: 4,
    minConfidence: 0.35,
    swirlDecay: 0.92,
    swirlMinRadius: 0.02,
  };
}
export const TUNED_GESTURE_OPTIONS = gestureOptionsForSensitivity(1);

export function createGestureRecognizer(options = {}) {
  const pinchMode = options.pinchMode ?? (options.pinchThreshold != null ? 'absolute' : 'relative');
  const pinchOnAbs = options.pinchThreshold ?? 0.045;
  const pinchOnRel = options.pinchRelative ?? 0.38;
  const hysteresis = options.pinchHysteresis ?? 1.7;
  const minHandScale = options.minHandScale ?? 0;
  const smoothing = options.smoothing ?? 0.45;
  const adaptive = options.adaptiveSmoothing ?? false;
  const smoothingMode = options.smoothingMode ?? 'ema';
  const oneEuro = createOneEuroLandmarkSmoother(options.oneEuro ?? {});
  const pourTiltDeg = options.pourTiltDeg ?? 35;
  const pinchDebounceFrames = options.pinchDebounceFrames ?? 0;
  const pourDebounceFrames = options.pourDebounceFrames ?? 0;
  const pourEventIntervalMs = options.pourEventIntervalMs ?? 0;
  const pointEventMove = options.pointEventMove ?? 0;
  const handLossGraceFrames = options.handLossGraceFrames ?? 0;
  const minConfidence = options.minConfidence ?? 0;
  const swirlDecay = options.swirlDecay ?? 1;
  const swirlMinRadius = options.swirlMinRadius ?? 0.012;
  const flaskZone = options.flaskZone ?? { xMin: 0.2, xMax: 0.8, yMin: 0.35, yMax: 0.95 };

  let smoothed = null;
  let pinching = false;
  let grabbed = false;
  let lastCenter = null;
  let lastAngle = null;
  let swirlAngleAccum = 0;
  let swirlRotations = 0;
  let lastTimeMs = null;
  let missingFrames = 0;
  let tiltFrames = 0;
  let pinchBelowFrames = 0;
  let pinchAboveFrames = 0;
  let pouringNow = false;
  let lastPourEventMs = -Infinity;
  let lastPointAt = null;
  let wasPointing = false;
  const centerTrail = [];

  function inFlaskZone(c) {
    return c.x >= flaskZone.xMin && c.x <= flaskZone.xMax && c.y >= flaskZone.yMin && c.y <= flaskZone.yMax;
  }

  function emptyResult(events) {
    return { gesture: 'none', pinching: false, grabbed: false, events, handCenter: null, tiltDeg: 0, pouring: false, swirling: false, swirlRotations, pointing: false, fingertip: null, landmarks: null, pinchDistance: null, pinchRatio: null, handScale: null };
  }

  function handleMissing(events) {
    missingFrames += 1;
    if (missingFrames <= handLossGraceFrames) {
      // Brief dropout: hold state (flask stays grabbed), emit nothing.
      return {
        gesture: grabbed ? 'grab' : 'none', pinching, grabbed, events,
        handCenter: lastCenter, tiltDeg: 0, pouring: false, swirling: false,
        swirlRotations, pointing: false, fingertip: null, landmarks: smoothed,
        pinchDistance: null, pinchRatio: null, handScale: null, handLost: true,
      };
    }
    if (grabbed) events.push({ type: 'flask_released', reason: 'hand_lost' });
    pinching = false;
    grabbed = false;
    pouringNow = false;
    tiltFrames = 0;
    smoothed = null;
    oneEuro.reset();
    lastAngle = null;
    swirlAngleAccum = 0;
    centerTrail.length = 0;
    return emptyResult(events);
  }

  function update(landmarks, timeMs = 0, confidence = null) {
    const events = [];
    const lowConfidence = confidence != null && confidence < minConfidence;
    if (!landmarks || landmarks.length < 21 || lowConfidence) {
      return handleMissing(events);
    }
    missingFrames = 0;

    if (smoothingMode === 'oneeuro') {
      // One Euro: still hands are smoothed hard (no jitter), fast hands are
      // followed closely (little lag) — smoother feel on low-end phones.
      smoothed = oneEuro.update(landmarks, timeMs);
    } else {
      // Adaptive EMA smoothing: follow fast motion, smooth hard at rest.
      let alpha = smoothing;
      if (adaptive && smoothed) {
        const speed = distance(handCenter(landmarks), handCenter(smoothed));
        alpha = Math.max(0.22, Math.min(0.62, 0.22 + speed * 4.5));
      }
      smoothed = smoothLandmarks(smoothed, landmarks, alpha);
    }
    const center = handCenter(smoothed);
    const pinch = pinchDistance(smoothed);
    const scale = handScale(smoothed);
    const ratio = scale > 0 ? pinch / scale : Infinity;
    const tilt = handTiltDeg(smoothed);
    const pointing = !pinching && isPointing(smoothed);

    const pinchOn = pinchMode === 'relative' ? pinchOnRel : pinchOnAbs;
    const pinchOff = pinchOn * hysteresis;
    const pinchValue = pinchMode === 'relative' ? ratio : pinch;
    const scaleOk = scale >= minHandScale;

    // Pinch debounce: the threshold crossing must hold for consecutive
    // frames, so single-frame landmark flicker cannot start/end a pinch.
    if (scaleOk && pinchValue <= pinchOn) { pinchBelowFrames += 1; pinchAboveFrames = 0; }
    else if (pinchValue >= pinchOff) { pinchAboveFrames += 1; pinchBelowFrames = 0; }
    else { pinchBelowFrames = 0; pinchAboveFrames = 0; }

    if (!pinching && pinchBelowFrames > pinchDebounceFrames) {
      pinching = true;
      events.push({ type: 'pinch_start', pinchDistance: pinch, pinchRatio: Number(ratio.toFixed(3)) });
      if (inFlaskZone(center)) {
        grabbed = true;
        events.push({ type: 'flask_grabbed', at: { ...center } });
      }
    } else if (pinching && !grabbed && inFlaskZone(center)) {
      // Pinch started outside the zone, then the hand carried it in: grab now.
      grabbed = true;
      events.push({ type: 'flask_grabbed', at: { ...center } });
    } else if (pinching && pinchAboveFrames > pinchDebounceFrames) {
      pinching = false;
      events.push({ type: 'pinch_end', pinchDistance: pinch, pinchRatio: Number(ratio.toFixed(3)) });
      if (grabbed) {
        grabbed = false;
        events.push({ type: 'flask_released', at: { ...center } });
      }
    }

    // Swirl: accumulate signed angular motion of the hand centre around the
    // recent trail centroid while the flask is grabbed; stale partial
    // rotations decay so separated wiggles cannot sum into a swirl.
    centerTrail.push({ ...center, t: timeMs });
    while (centerTrail.length > 40) centerTrail.shift();
    let swirling = false;
    if (grabbed && centerTrail.length >= 6) {
      const centroid = centerTrail.reduce((a, p) => ({ x: a.x + p.x / centerTrail.length, y: a.y + p.y / centerTrail.length }), { x: 0, y: 0 });
      const angle = Math.atan2(center.y - centroid.y, center.x - centroid.x);
      const radius = Math.hypot(center.x - centroid.x, center.y - centroid.y);
      if (lastAngle != null && radius > swirlMinRadius) {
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
        } else {
          swirlAngleAccum *= swirlDecay;
        }
      } else {
        swirlAngleAccum *= swirlDecay;
      }
      lastAngle = angle;
    } else {
      lastAngle = null;
      swirlAngleAccum = 0;
    }

    // Pour: tilt must be sustained (debounce) and the event is throttled so
    // a held pour does not flood the session log once per frame.
    if (grabbed && tilt >= pourTiltDeg) tiltFrames += 1;
    else tiltFrames = 0;
    const pouring = tiltFrames > pourDebounceFrames;
    if (pouring && (!pouringNow || timeMs - lastPourEventMs >= pourEventIntervalMs)) {
      events.push({ type: 'flask_tilted_pour', tiltDeg: Number(tilt.toFixed(1)) });
      lastPourEventMs = timeMs;
    }
    pouringNow = pouring;

    // Point: emit on entering the pose or moving to a new target area.
    if (pointing) {
      const at = { x: smoothed[LANDMARK.indexTip].x, y: smoothed[LANDMARK.indexTip].y };
      const moved = !lastPointAt || Math.hypot(at.x - lastPointAt.x, at.y - lastPointAt.y) > pointEventMove;
      if (!wasPointing || moved) {
        events.push({ type: 'point_select', at });
        lastPointAt = at;
      }
    } else {
      lastPointAt = null;
    }
    wasPointing = pointing;

    const gesture = grabbed
      ? (pouring ? 'pour' : swirling ? 'swirl' : 'grab')
      : pointing ? 'point' : pinching ? 'pinch' : 'none';

    lastCenter = center;
    lastTimeMs = timeMs;
    return {
      gesture, pinching, grabbed, events,
      handCenter: center, pinchDistance: pinch, pinchRatio: Number(ratio.toFixed(3)), handScale: Number(scale.toFixed(4)),
      tiltDeg: tilt, pouring, swirling, swirlRotations: Number(swirlRotations.toFixed(2)),
      pointing, fingertip: pointing ? { x: smoothed[LANDMARK.indexTip].x, y: smoothed[LANDMARK.indexTip].y } : null,
      landmarks: smoothed, lastTimeMs,
    };
  }

  return {
    update,
    reset() {
      smoothed = null; oneEuro.reset(); pinching = false; grabbed = false;
      lastCenter = null; lastAngle = null; swirlAngleAccum = 0; swirlRotations = 0;
      missingFrames = 0; tiltFrames = 0; pouringNow = false; lastPointAt = null; wasPointing = false;
      centerTrail.length = 0;
    },
    get state() { return { pinching, grabbed, swirlRotations, lastCenter }; },
  };
}
