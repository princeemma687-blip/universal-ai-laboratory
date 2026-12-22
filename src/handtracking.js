// Universal AI Laboratory — camera centre + MediaPipe Hand Landmarker layer.
// MediaPipe Tasks Vision is a standard library (Apache-2.0), disclosed in the
// README. Runtime assets load from official CDNs and are cached by the
// service worker after first load; no model/wasm binaries live in the repo.
// Video is processed locally in the browser; frames never leave the device.

import { smoothLandmarks } from './gestures.js';

export const MEDIAPIPE_URLS = {
  bundle: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs',
  wasmBase: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
  model: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
};

// Packaged builds (Android APK, Windows app) ship the same runtime files
// under vendor/ next to index.html, so hand-tracking works offline with no
// first-load download. The web build has no vendor/ folder and falls back
// to the official CDNs above.
export function mediaPipeUrlCandidates(moduleUrl = import.meta.url) {
  const local = (p) => new URL(`../vendor/${p}`, moduleUrl).href;
  return [
    { source: 'local', bundle: local('vision_bundle.mjs'), wasmBase: local('wasm'), model: local('hand_landmarker.task') },
    { source: 'cdn', ...MEDIAPIPE_URLS },
  ];
}

export const MEDIAPIPE_SIZES = {
  bundleBytes: 136870,
  wasmBytes: 9423986,
  wasmJsBytes: 209826,
  modelBytes: 7819105,
};

export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

// --- Pure helpers (unit-tested) ---

export function estimateLighting(meanLuma) {
  if (!Number.isFinite(meanLuma)) return { level: 'unknown', message: 'Lighting not measured yet.' };
  if (meanLuma < 45) return { level: 'dark', message: 'Too dark — face a light source or add front light for reliable tracking.' };
  if (meanLuma < 90) return { level: 'dim', message: 'Dim light — tracking may jitter; brighter front light helps.' };
  if (meanLuma > 220) return { level: 'bright', message: 'Very bright/backlit — avoid a window directly behind you.' };
  return { level: 'good', message: 'Lighting looks good for hand-tracking.' };
}

export function trackingConfidence(landmarks, handednessScore = null) {
  if (!landmarks || landmarks.length < 21) return { score: 0, label: 'no hand' };
  const spread = Math.max(...landmarks.map((p) => p.x)) - Math.min(...landmarks.map((p) => p.x));
  const inFrame = landmarks.every((p) => p.x >= -0.05 && p.x <= 1.05 && p.y >= -0.05 && p.y <= 1.05);
  let score = inFrame ? 0.75 : 0.45;
  if (spread > 0.08 && spread < 0.7) score += 0.15;
  if (handednessScore != null) score = Math.min(1, score * 0.5 + handednessScore * 0.5);
  const label = score >= 0.8 ? 'high' : score >= 0.55 ? 'medium' : 'low';
  return { score: Number(score.toFixed(2)), label };
}

// Calibration-lite: the student sweeps their hand to the four corners of a
// comfortable reach zone; we store the bounds and map points into bench
// coordinates (0..1 across the zone). Sensitivity scales pinch threshold.
export function createCalibration(samples = []) {
  if (samples.length < 2) return { xMin: 0.15, xMax: 0.85, yMin: 0.15, yMax: 0.9, sensitivity: 1, calibrated: false };
  const xs = samples.map((s) => s.x);
  const ys = samples.map((s) => s.y);
  return {
    xMin: Math.min(...xs), xMax: Math.max(...xs),
    yMin: Math.min(...ys), yMax: Math.max(...ys),
    sensitivity: 1, calibrated: true,
  };
}

export function mapToBench(point, calibration) {
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const xRange = Math.max(0.05, calibration.xMax - calibration.xMin);
  const yRange = Math.max(0.05, calibration.yMax - calibration.yMin);
  return {
    x: clamp01((point.x - calibration.xMin) / xRange),
    y: clamp01((point.y - calibration.yMin) / yRange),
  };
}

// Bench-space flask offset from a mapped hand point (metres-ish scene units).
export function flaskOffsetFromHand(mapped) {
  return {
    x: (mapped.x - 0.5) * 1.6,
    y: Math.max(0, (0.72 - mapped.y)) * 1.1,
  };
}

// --- Browser layer (guarded; not exercised in Node) ---

export async function listCameras() {
  if (!navigator?.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'videoinput');
}

export async function startCamera(videoEl, deviceId = undefined) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      // 960x540 is plenty for hand landmarks and far kinder to low-end
      // phones than 720p: faster tracking, less heat, smoother gestures.
      width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 30, max: 30 },
      facingMode: 'user',
    },
    audio: false,
  });
  videoEl.srcObject = stream;
  await videoEl.play();
  const track = stream.getVideoTracks()[0];
  return { stream, settings: track?.getSettings?.() ?? {} };
}

export async function loadHandLandmarker() {
  let lastError = null;
  for (const urls of mediaPipeUrlCandidates()) {
    try {
      const vision = await import(/* @vite-ignore */ urls.bundle);
      const fileset = await vision.FilesetResolver.forVisionTasks(urls.wasmBase);
      return await createLandmarker(vision, fileset, urls.model);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error('Hand landmarker failed to load');
}

async function createLandmarker(vision, fileset, modelPath) {
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: modelPath, delegate },
    runningMode: 'VIDEO',
    numHands: 1,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  try {
    return await vision.HandLandmarker.createFromOptions(fileset, options('GPU'));
  } catch {
    // Some low-end phones cannot run the GPU path; CPU still tracks.
    return vision.HandLandmarker.createFromOptions(fileset, options('CPU'));
  }
}

// Privacy hand view: the ONLY camera-derived picture the app ever draws is
// the hand skeleton on a clean backdrop. Raw video frames (face, body,
// room) are never rendered to screen — the <video> element itself is kept
// invisible by CSS and used solely as the tracker's input.
export function drawPrivacyBackdrop(ctx, width, height, dark = false) {
  const grad = ctx.createLinearGradient(0, 0, width, height);
  if (dark) { grad.addColorStop(0, '#0d1f38'); grad.addColorStop(1, '#123a5c'); }
  else { grad.addColorStop(0, '#e8f3fb'); grad.addColorStop(1, '#cfe6f4'); }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = dark ? 'rgba(57,194,215,0.14)' : 'rgba(11,122,148,0.14)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= width; x += 32) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
  for (let y = 0; y <= height; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke(); }
}

export function drawGhostHand(ctx, landmarks, width, height, { grabbed = false, trail = [], ripples = [], nowMs = 0, dark = false } = {}) {
  drawPrivacyBackdrop(ctx, width, height, dark);
  // Mirror x so the overlay matches the mirrored selfie preview.
  const px = (p) => ({ x: (1 - p.x) * width, y: p.y * height });
  // Hand-cursor trail: recent fingertip positions fading out.
  if (trail.length > 1) {
    for (let i = 1; i < trail.length; i += 1) {
      const a = px(trail[i - 1]);
      const b = px(trail[i]);
      ctx.strokeStyle = `rgba(57,194,215,${(i / trail.length) * 0.55})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
  }
  // Pinch ripples: expanding rings from recent pinch starts.
  for (const r of ripples) {
    const age = (nowMs - r.atMs) / 600;
    if (age < 0 || age > 1) continue;
    const c = px(r.at);
    ctx.strokeStyle = `rgba(255,209,102,${(1 - age) * 0.9})`;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(c.x, c.y, 6 + age * 30, 0, Math.PI * 2); ctx.stroke();
  }
  if (!landmarks) {
    ctx.fillStyle = dark ? 'rgba(157,184,210,0.9)' : 'rgba(77,106,134,0.95)';
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Show your hand — only your hand is drawn here', width / 2, height / 2);
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText('Your face and body never appear on screen', width / 2, height / 2 + 18);
    ctx.textAlign = 'left';
    return;
  }
  ctx.strokeStyle = grabbed ? '#ffd166' : '#39c2d7';
  ctx.lineWidth = 2;
  for (const [a, b] of HAND_CONNECTIONS) {
    const pa = px(landmarks[a]);
    const pb = px(landmarks[b]);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
  }
  ctx.fillStyle = grabbed ? '#ffd166' : '#e8f4ff';
  for (const p of landmarks) {
    const q = px(p);
    ctx.beginPath();
    ctx.arc(q.x, q.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // Fingertip cursor ring.
  const tip = px(landmarks[8]);
  ctx.strokeStyle = grabbed ? '#ffd166' : '#7ee2a8';
  ctx.beginPath(); ctx.arc(tip.x, tip.y, grabbed ? 7 : 5, 0, Math.PI * 2); ctx.stroke();
}

export function measureMeanLuma(videoEl, sampleCanvas) {
  try {
    const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(videoEl, 0, 0, sampleCanvas.width, sampleCanvas.height);
    const data = ctx.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height).data;
    let sum = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 16) {
      sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      count += 1;
    }
    return count ? sum / count : null;
  } catch {
    return null;
  }
}

export { smoothLandmarks };
