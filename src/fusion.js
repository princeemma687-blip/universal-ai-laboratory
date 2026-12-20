// Universal AI Laboratory — two-camera confidence fusion.
// Honest naming: this is per-frame source selection by tracking
// confidence, not geometric fusion of two landmark sets. Each camera
// (laptop webcam, phone companion) runs MediaPipe independently and
// reports { id, landmarks, confidence, timestampMs }; the fused hand is
// the valid hand with the highest confidence. If the active (primary)
// source loses the hand, the other source takes over (hand-loss
// fallback) and the switch is counted so the UI can show which camera
// is driving the bench.

import { createCalibration, mapToBench } from './handtracking.js';

export function isValidLandmarks(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length < 21) return false;
  return landmarks.every(
    (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.z == null || Number.isFinite(p.z)),
  );
}

function sourceConfidence(source) {
  const c = source?.confidence;
  return Number.isFinite(c) ? Math.max(0, Math.min(1, c)) : 0;
}

// Pick the fused hand from this frame's sources. Options:
// - lastSourceId: the currently active source; ties and near-ties keep
//   it (stickiness), and `switched` reports a change away from it.
// - switchMargin: a challenger must beat the incumbent's confidence by
//   more than this to take over (default 0 = highest confidence wins).
// - nowMs + maxAgeMs: sources older than maxAgeMs are treated as lost.
// Returns { sourceId, landmarks, confidence, switched, timestampMs };
// sourceId/landmarks are null when no source has a valid hand.
export function pickFusedHand(sources, {
  lastSourceId = null,
  switchMargin = 0,
  nowMs = null,
  maxAgeMs = null,
} = {}) {
  const valid = (Array.isArray(sources) ? sources : []).filter((s) => {
    if (!s || s.id == null || !isValidLandmarks(s.landmarks)) return false;
    if (maxAgeMs != null && nowMs != null && Number.isFinite(s.timestampMs) && nowMs - s.timestampMs > maxAgeMs) return false;
    return true;
  });
  if (!valid.length) {
    return { sourceId: null, landmarks: null, confidence: 0, switched: false, timestampMs: null };
  }

  let best = valid[0];
  for (const s of valid.slice(1)) {
    if (sourceConfidence(s) > sourceConfidence(best)) best = s;
  }
  const incumbent = valid.find((s) => s.id === lastSourceId);
  const chosen = incumbent && sourceConfidence(best) <= sourceConfidence(incumbent) + switchMargin
    ? incumbent
    : best;

  return {
    sourceId: chosen.id,
    landmarks: chosen.landmarks,
    confidence: sourceConfidence(chosen),
    switched: lastSourceId != null && chosen.id !== lastSourceId,
    timestampMs: Number.isFinite(chosen.timestampMs) ? chosen.timestampMs : null,
  };
}

// Stateful wrapper: tracks the active source and counts switches.
// Total hand loss (no valid source) keeps the last source, so
// reacquiring the same camera is not counted as a switch.
export function createFusionState({ switchMargin = 0 } = {}) {
  let lastSourceId = null;
  let switchCount = 0;
  let lastConfidence = 0;
  return {
    update(sources, options = {}) {
      const result = pickFusedHand(sources, { lastSourceId, switchMargin, ...options });
      if (result.sourceId != null) {
        if (lastSourceId != null && result.sourceId !== lastSourceId) switchCount += 1;
        lastSourceId = result.sourceId;
        lastConfidence = result.confidence;
      }
      return { ...result, switchCount };
    },
    reset() {
      lastSourceId = null;
      switchCount = 0;
      lastConfidence = 0;
    },
    get lastSourceId() { return lastSourceId; },
    get switchCount() { return switchCount; },
    get lastConfidence() { return lastConfidence; },
  };
}

// Per-source calibration passthrough: each camera keeps its own reach-
// zone calibration; points from a source are mapped with that source's
// calibration (the shared default until the source is calibrated).
export function createCalibrationMap() {
  const calibrations = new Map();
  const fallback = createCalibration();
  function get(id) {
    return calibrations.get(id) ?? fallback;
  }
  return {
    set(id, calibration) {
      calibrations.set(id, calibration);
    },
    get,
    has(id) {
      return calibrations.has(id);
    },
    mapPoint(id, point) {
      return mapToBench(point, get(id));
    },
  };
}

export function calibrationForSource(calibrationMap, sourceId) {
  return calibrationMap?.get(sourceId) ?? createCalibration();
}
