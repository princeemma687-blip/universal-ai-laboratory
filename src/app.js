// Universal AI Laboratory — V1 application wiring.
// Three.js 3D bench with 2D canvas fallback, MediaPipe hand-tracking with
// full touch fallback, procedure state machine, question builder, state-aware
// copilot (Worker route + local fallback), notebook/results/export.

import { createBenchController, PRESETS, PROCEDURE_STEPS, drawBench } from './bench.js';
import { SUBSTANCES, INDICATORS, SAFETY_REFUSAL } from './engine.js';
import { createOneEuroLandmarkSmoother, handCenter, handClosedAmount, handTiltDeg } from './gestures.js';
import { createGrabController, createHandGuide, createHandPredictor, handToBench, benchToScene, apparatusById } from './handcontrol.js';
import {
  RUBRIC_DIMENSIONS, defaultRubricWeights, validateRubricWeights, applyRubricWeights,
  mapBenchRubricToDimensions, createAssignment, parseAssignmentCode,
  importStudentSessions, scoreReflection, classificationLabels,
} from './teacher.js';
import { VOICE_COMMANDS, parseVoiceCommand, createVoiceControl, voiceSupportInfo, voiceErrorMessage } from './voice.js';
import { apparatusName, grabFeedback, releaseFeedback, sceneToBench, isOverFlask, dragDecision } from './pointer.js';
import { parseQuestion, buildSessionInput } from './parser.js';
import { buildStateSnapshot, askCopilot, fallbackHint, DEFAULT_COPILOT_ENDPOINT } from './copilot.js';
import {
  listCameras, startCamera, loadHandLandmarker, drawGhostHand, drawVirtualHand,
  measureMeanLuma, estimateLighting, trackingConfidence, createCalibration,
} from './handtracking.js';
import { initBench3D, meniscusRule } from './bench3d.js';
import { createIssueLog, APP_VERSION } from './report.js';
import {
  normalizeTheme, nextTheme, normalizeScreen, normalizeLayout,
  visiblePanelsFor, canvasPalette, THEME_META_COLORS,
} from './ui.js';
import {
  createCloudSync, serializeSessionForCloud, serializeResultForCloud, mergeSessionChoice,
  openExternalSignIn,
} from './firebase.js';

const $ = (id) => document.getElementById(id);
const issueLog = createIssueLog();
issueLog.event(`App started (version ${APP_VERSION})`);
let lastProblemNoticeMs = 0;
function showProblemNotice() {
  const now = Date.now();
  if (now - lastProblemNoticeMs < 20000) return;
  lastProblemNoticeMs = now;
  const notice = $('problem-notice');
  if (notice) notice.hidden = false;
}
window.addEventListener('error', (e) => {
  issueLog.error(e.error ?? e.message, 'window error');
  showProblemNotice();
});
window.addEventListener('unhandledrejection', (e) => {
  issueLog.error(e.reason, 'unhandled promise rejection');
  showProblemNotice();
});
// Hang detection: a long gap between animation frames while the page is
// visible means the app froze; log it and offer the report.
let lastFrameMs = performance.now();
const appStartMs = performance.now();
function hangMonitor(now) {
  const gap = now - lastFrameMs;
  lastFrameMs = now;
  // Startup (first paint + bench build) is legitimately slow on low-end
  // laptops; only count freezes after the app has settled.
  if (!document.hidden && gap > 1500 && now - appStartMs > 8000) {
    issueLog.log('hang', `App froze for about ${(gap / 1000).toFixed(1)} seconds (screen: ${document.body?.dataset?.screen ?? 'unknown'}, hand control: ${handLoopRunning ? 'on' : 'off'})`);
    showProblemNotice();
  }
  requestAnimationFrame(hangMonitor);
}
requestAnimationFrame(hangMonitor);

function buildProblemReport() {
  const vm = controller.viewModel();
  return issueLog.buildReport({
    version: APP_VERSION,
    device: {
      userAgent: navigator.userAgent,
      screen: `${window.screen?.width ?? '?'}x${window.screen?.height ?? '?'} (window ${window.innerWidth}x${window.innerHeight})`,
      language: navigator.language,
    },
    state: {
      screen: document.body?.dataset?.screen,
      layout: document.body?.dataset?.layout,
      'hand control': handLoopRunning ? 'on' : 'off',
      'tracking fps': handLoopRunning ? handFps : null,
      '3D fps': bench3d?.fps,
      'grabbed item': interaction.held?.id ?? 'none',
      'practical step': vm.currentStep ?? 'complete',
      'titrant added cm3': vm.state.volumeAddedCm3.toFixed(2),
      'endpoint reached': vm.state.endpointReached ? 'yes' : 'no',
      'titres recorded': vm.recordedTitres.length,
    },
  });
}

function openReportPanel() {
  const panel = $('report-panel');
  const text = $('report-text');
  if (!panel || !text) return;
  text.value = buildProblemReport();
  panel.hidden = false;
  panel.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
}

async function copyProblemReport() {
  const text = $('report-text');
  if (!text) return;
  text.value = buildProblemReport();
  let copied = false;
  try {
    await navigator.clipboard.writeText(text.value);
    copied = true;
  } catch {
    text.focus();
    text.select();
    try { copied = document.execCommand('copy'); } catch { copied = false; }
  }
  setText('report-copy-status', copied
    ? 'Report copied. Paste it in your message and send it.'
    : 'Copy did not work here. Long-press the report text, select all, and copy it.');
  issueLog.event(copied ? 'Problem report copied' : 'Problem report copy failed, manual select offered');
}

const controller = createBenchController(PRESETS[1]); // ethanoic default demo

let bench3d = null;
let use3D = false;
let interaction = { grabbed: false, flaskTarget: null, tiltDeg: 0, swirling: false, selected: null };
let pendingParsed = null;
let calibration = createCalibration();
let calibrationSamples = [];
let calibrating = false;
let landmarker = null;
let cameraStream = null;
let handLoopRunning = false;
let grabController = createGrabController();
let handGuide = null;
let handPredictor = createHandPredictor();
let landmarkSmoother = createOneEuroLandmarkSmoother();
let lastHandFeedback = '';
let detectIntervalMs = 40;
let lastFullRenderMs = 0;
let lastLumaMs = 0;
let lastDetectTs = 0;
let handWasSeen = false;
let smoothedLandmarks = null;
let lastVideoTime = -1;
let handFrames = 0;
let handFps = 0;
let handFpsStart = performance.now();
let streamTimer = null;
let sessionStartMs = null;
let sessionTimerId = null;
let lastTitreCount = 0;
let endpointWasReached = false;
let reflectionScore = null;
let currentWeights = defaultRubricWeights();
let sparkHistory = [];
let handTrail = [];
let pinchRipples = [];
let recording = null;
let voiceControl = null;
let heldByInput = null; // { id, source: 'voice' | 'pointer' }
let tapHoldTimer = null;
let companionSession = null;
let cloud = null;
let cloudUser = null;
let currentTheme = 'light';
let currentScreen = 'workbench';
let currentLayout = 'split';
let visiblePanelSet = new Set();
let fusionState = null;
let activeSources = [];
const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const SESSION_KEY = 'ual-session-v1';
const UI_KEY = 'ual-ui-v1';

function localSaveObject() {
  return {
    bench: controller.snapshot(),
    endpoint: $('copilot-endpoint')?.value ?? '',
    sensitivity: $('sensitivity-range')?.value ?? '1',
    savedAt: Date.now(),
  };
}

function readLocalSave() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null'); } catch { return null; }
}

function cloudSessionDoc(localObj) {
  return serializeSessionForCloud(localObj, {
    reflection: $('reflection-text')?.value ?? '',
    reflectionScore,
  });
}

function saveSession() {
  const localObj = localSaveObject();
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(localObj));
  } catch { /* storage unavailable: session simply will not persist */ }
  cloud?.saveSessionDebounced(cloudSessionDoc(localObj));
}

function setAccountStatus(text) { setText('account-status', text); }

async function onCloudAuthChange(user) {
  cloudUser = user;
  const signinBtn = $('btn-signin');
  const userBox = $('account-user');
  if (!user) {
    if (signinBtn) signinBtn.hidden = false;
    if (userBox) userBox.hidden = true;
    setAccountStatus('Signed out — your work saves on this device. Sign in to keep sessions and results in your own account.');
    return;
  }
  if (signinBtn) signinBtn.hidden = true;
  if (userBox) userBox.hidden = false;
  setText('account-name', user.displayName || user.email || 'Signed in');
  const avatar = $('account-avatar');
  if (avatar) {
    if (user.photoURL) { avatar.src = user.photoURL; avatar.hidden = false; } else avatar.hidden = true;
  }
  setAccountStatus('Signed in — syncing your laboratory…');
  try {
    const { session: cloudDoc, results } = await cloud.loadLatest();
    const choice = mergeSessionChoice(readLocalSave(), cloudDoc);
    if (choice.source === 'cloud') {
      const res = controller.restore(choice.bench);
      if (res.ok) {
        if (choice.endpoint) $('copilot-endpoint').value = choice.endpoint;
        if (choice.sensitivity) $('sensitivity-range').value = choice.sensitivity;
        lastTitreCount = controller.viewModel().recordedTitres.length;
        const bannerText = $('restore-banner-text');
        if (bannerText) bannerText.textContent = 'Session restored from your account (newest copy).';
        $('restore-banner').hidden = false;
        render();
        saveSession();
      }
    } else if (choice.pushLocalUp) {
      await cloud.saveSessionNow(cloudSessionDoc(localSaveObject()));
    }
    const when = cloudDoc?.savedAtIso ? new Date(cloudDoc.savedAtIso).toLocaleString() : null;
    setAccountStatus(`Signed in. ${results.length} saved result${results.length === 1 ? '' : 's'} in your account${when ? ` · cloud session saved ${when}` : ''}. New work syncs automatically.`);
  } catch {
    setAccountStatus('Signed in. Cloud sync is unavailable right now; your work keeps saving on this device.');
  }
}

function loadUiPrefs() {
  try { return JSON.parse(localStorage.getItem(UI_KEY) ?? '{}'); } catch { return {}; }
}
function saveUiPrefs(patch) {
  try { localStorage.setItem(UI_KEY, JSON.stringify({ ...loadUiPrefs(), ...patch })); } catch { /* ignore */ }
}

function setLed(id, cls) {
  const el = $(id);
  if (!el) return;
  el.classList.remove('on', 'warn', 'endpoint-on');
  if (cls) el.classList.add(cls);
}

function setText(id, text) { const el = $(id); if (el) el.textContent = text; }

function showIntervention(mistake) {
  const banner = $('intervention-banner');
  if (!banner || !mistake) return;
  banner.hidden = false;
  banner.textContent = `Technique note — ${mistake.feedback} Consequence: ${mistake.consequence} The mistake stays recorded on your rubric; correct it on the next aliquot.`;
}

function drawMeniscus(vm) {
  const canvas = $('meniscus-canvas');
  if (!canvas) return;
  const pal = canvasPalette(currentTheme);
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, w, h);
  const rule = meniscusRule(vm.plan.family);
  const reading = vm.state.buretteReadingCm3;
  // Burette tube with liquid and curved meniscus.
  const tubeX = w * 0.38;
  const tubeW = w * 0.24;
  const top = 14;
  const bottom = h - 26;
  const frac = vm.state.buretteRemainingCm3 / 50;
  const menY = bottom - frac * (bottom - top);
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = 2;
  ctx.strokeRect(tubeX, top, tubeW, bottom - top);
  ctx.fillStyle = vm.plan.titrant === 'potassiumPermanganate' ? 'rgba(150,40,200,0.9)' : 'rgba(120,200,255,0.6)';
  ctx.fillRect(tubeX + 2, menY, tubeW - 4, bottom - menY);
  ctx.strokeStyle = pal.meniscus;
  ctx.beginPath();
  ctx.arc(tubeX + tubeW / 2, menY + (rule === 'top' ? -8 : 8), tubeW / 2, rule === 'top' ? 0.15 * Math.PI : 1.15 * Math.PI, rule === 'top' ? 0.85 * Math.PI : 1.85 * Math.PI);
  ctx.stroke();
  ctx.fillStyle = pal.text;
  ctx.font = '12px sans-serif';
  ctx.fillText(`Reading: ${reading.toFixed(2)} cm3`, 10, 18);
  ctx.fillText(rule === 'top' ? 'Read TOP of meniscus (dark KMnO4)' : 'Read BOTTOM of meniscus at eye level', 10, h - 8);
  ctx.fillText('to nearest 0.05 cm3', tubeX + tubeW + 10, menY + 4);
}

function drawPhCurve(vm) {
  const canvas = $('ph-canvas');
  if (!canvas) return;
  const pal = canvasPalette(currentTheme);
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = pal.muted;
  ctx.font = '11px sans-serif';
  const curveData = controller.phCurve();
  if (!curveData.valid || !curveData.curve.length) {
    ctx.fillText('Redox titration — no pH curve (endpoint is colour-based).', 10, 20);
    return;
  }
  const maxV = curveData.curve[curveData.curve.length - 1].volumeCm3;
  const x = (v) => 34 + (v / maxV) * (w - 48);
  const y = (pH) => h - 24 - (pH / 14) * (h - 44);
  ctx.strokeStyle = pal.grid;
  ctx.strokeRect(34, 10, w - 48, h - 34);
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  curveData.curve.forEach((p, i) => {
    if (p.pH == null) return;
    if (i === 0) ctx.moveTo(x(p.volumeCm3), y(p.pH));
    else ctx.lineTo(x(p.volumeCm3), y(p.pH));
  });
  ctx.stroke();
  // Current point
  if (vm.state.pH != null) {
    ctx.fillStyle = pal.amber;
    ctx.beginPath();
    ctx.arc(x(vm.state.volumeAddedCm3), y(vm.state.pH), 4, 0, Math.PI * 2);
    ctx.fill();
  }
  // Equivalence marker only after scoring (it would give the answer away).
  if (controller.scored) {
    ctx.strokeStyle = pal.amber;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x(curveData.equivalenceTitreCm3), 10);
    ctx.lineTo(x(curveData.equivalenceTitreCm3), h - 24);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = pal.amber;
    ctx.fillText(`eq ${curveData.equivalenceTitreCm3.toFixed(2)} cm3`, x(curveData.equivalenceTitreCm3) + 4, 22);
  }
  ctx.fillStyle = pal.muted;
  ctx.fillText('pH (learning overlay)', 36, 22);
  ctx.fillText('titrant cm3 →', w - 110, h - 8);
}

function renderTimeline(vm) {
  const list = $('timeline-list');
  if (!list) return;
  const mistakeCodes = new Set(vm.mistakes.map((m) => m.code));
  list.innerHTML = vm.timeline.slice(-40).map((e) => {
    const isMistake = e.type === 'mistake_recorded';
    const label = e.type.replaceAll('_', ' ');
    const detail = e.titreCm3 != null ? ` ${Number(e.titreCm3).toFixed(2)} cm3`
      : e.deltaCm3 != null ? ` +${e.deltaCm3} cm3`
        : e.stepId ? ` ${e.stepId}` : e.code ? ` ${e.code}` : '';
    return `<li class="${isMistake ? 'timeline-mistake' : 'timeline-ok'}">${label}${detail}</li>`;
  }).join('') || '<li>No events yet.</li>';
  void mistakeCodes;
}

function countUp(el, target, suffix = '%') {
  if (!el) return;
  if (reducedMotion) { el.textContent = `${target}${suffix}`; return; }
  const start = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - start) / 700);
    el.textContent = `${Math.round(target * (1 - (1 - p) ** 3))}${suffix}`;
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function renderWeightedRubric(res) {
  const host = $('weighted-rubric-list');
  if (!host) return;
  const mapped = mapBenchRubricToDimensions({ ...res, mistakes: controller.viewModel().mistakes }, { reflectionScore });
  const weighted = applyRubricWeights(mapped.dimensionScores, currentWeights);
  if (!weighted.ok) { host.innerHTML = `<p class="note">${(weighted.errors ?? []).join(' ')}</p>`; return weighted; }
  host.innerHTML = weighted.breakdown.map((r) => `
    <div class="rubric-row">
      <div class="rubric-head"><span>${r.label}</span><strong>${r.excluded ? 'excluded' : `${Math.round(r.score * 100)}% × ${r.effectiveWeight.toFixed(2)}`}</strong></div>
      <div class="rubric-bar"><div style="width:${r.excluded ? 0 : Math.round(r.score * 100)}%"></div></div>
      <p>${r.excluded ? 'No score yet for this dimension — excluded and weights re-normalized.' : `Weighted contribution ${r.contributionPercent.toFixed(1)} points.`}</p>
    </div>`).join('') + `<p class="note">Blueprint weighted total: <strong>${weighted.totalPercent}%</strong> (bench rubric above remains the primary grade).</p>`;
  return weighted;
}

function renderResults(res) {
  const card = $('results-card');
  if (!card) return;
  card.hidden = false;
  const emptyNote = $('results-empty-note');
  if (emptyNote) emptyNote.hidden = true;
  countUp($('results-total'), res.totalPercent);
  setText('results-grade', res.grade);
  const rubric = $('rubric-list');
  if (rubric) {
    rubric.innerHTML = res.rubric.map((r) => `
      <div class="rubric-row">
        <div class="rubric-head"><span>${r.label}</span><strong>${Math.round(r.score * 100)}%</strong></div>
        <div class="rubric-bar"><div style="width:${Math.round(r.score * 100)}%"></div></div>
        <p>${r.feedback}</p>
      </div>`).join('');
  }
  const walk = $('walkthrough-list');
  if (walk) walk.innerHTML = res.walkthrough.map((line) => `<li>${line}</li>`).join('');
  renderWeightedRubric(res);
}

function render() {
  const vm = controller.viewModel();
  if (use3D && bench3d) bench3d.update(vm, interaction);
  else {
    const canvas = $('bench-canvas');
    if (canvas) drawBench(canvas.getContext('2d'), vm, canvas.width, canvas.height, currentTheme, interaction.flaskOffset2d ?? { x: 0, y: 0 });
  }
  drawMeniscus(vm);
  drawPhCurve(vm);
  renderTimeline(vm);

  setText('readout-volume', `${vm.state.volumeAddedCm3.toFixed(2)} cm3`);
  setText('readout-colour', vm.state.flaskColour);
  setText('readout-endpoint', vm.state.endpointReached ? 'Endpoint colour reached' : 'Not yet');
  setText('readout-ph', vm.state.pH == null ? '— (redox)' : vm.state.pH.toFixed(2));
  setText('readout-burette', `${vm.state.buretteReadingCm3.toFixed(2)} cm3 (read ${meniscusRule(vm.plan.family)} of meniscus)`);
  setText('question-text', vm.preset.question ?? 'Custom question — see confirmation details.');
  const stepLabel = PROCEDURE_STEPS.find((st) => st.id === vm.currentStep)?.label;
  setText('status-line', `${SUBSTANCES[vm.plan.analyte].name} vs ${SUBSTANCES[vm.plan.titrant].name} · ${stepLabel ? `Now: ${stepLabel}` : 'Practical complete'}`);

  const tbody = $('notebook-body');
  if (tbody) {
    tbody.innerHTML = vm.recordedTitres.map((t, i) => {
      const concordant = vm.concordance.concordant.includes(t);
      const isNew = i >= lastTitreCount && vm.recordedTitres.length > lastTitreCount;
      return `<tr class="${concordant ? 'concordant' : ''}${isNew ? ' titre-new' : ''}"><td>${i + 1}</td><td>${t.toFixed(2)}</td><td>${concordant ? 'concordant' : '—'}</td></tr>`;
    }).join('');
    lastTitreCount = vm.recordedTitres.length;
  }
  setText('notebook-average', vm.concordance.average == null ? '—' : `${vm.concordance.average.toFixed(2)} cm3`);
  setText('notebook-result', vm.calculated ? `${vm.calculated.molDm3} mol/dm3 (${vm.calculated.gDm3} g/dm3)` : '—');

  document.querySelectorAll('[data-step]').forEach((el) => {
    const id = el.getAttribute('data-step');
    el.classList.toggle('done', vm.completedSteps.includes(id));
    el.classList.toggle('current', vm.currentStep === id);
  });
  const fill = $('step-progress-fill');
  if (fill) fill.style.width = `${(vm.completedSteps.length / PROCEDURE_STEPS.length) * 100}%`;

  // Endpoint celebration + LED, once per aliquot crossing.
  if (vm.state.endpointReached && !endpointWasReached) {
    const benchEl = $('bench');
    if (benchEl && !reducedMotion) {
      benchEl.classList.remove('endpoint-celebrate');
      void benchEl.offsetWidth;
      benchEl.classList.add('endpoint-celebrate');
    }
  }
  endpointWasReached = vm.state.endpointReached;
  setLed('led-endpoint', vm.state.endpointReached ? 'endpoint-on' : null);

  // Session timer starts on first bench action.
  if (sessionStartMs == null && vm.timeline.length > 1) {
    sessionStartMs = Date.now();
    sessionTimerId = setInterval(() => {
      const s = Math.floor((Date.now() - sessionStartMs) / 1000);
      setText('session-timer', `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`);
    }, 1000);
  }

  // Sparkline history (volume + pH), capped.
  const lastSpark = sparkHistory[sparkHistory.length - 1];
  if (!lastSpark || lastSpark.v !== vm.state.volumeAddedCm3) {
    sparkHistory.push({ v: vm.state.volumeAddedCm3, pH: vm.state.pH });
    if (sparkHistory.length > 240) sparkHistory.shift();
    drawSparkline();
  }
  return vm;
}

function drawSparkline() {
  const canvas = $('spark-canvas');
  if (!canvas) return;
  const pal = canvasPalette(currentTheme);
  const ctx = canvas.getContext('2d');
  const w = canvas.width; const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, w, h);
  if (sparkHistory.length < 2) { ctx.fillStyle = pal.muted; ctx.font = '11px sans-serif'; ctx.fillText('Add titrant to see the live trace', 8, 16); return; }
  const maxV = Math.max(10, ...sparkHistory.map((p) => p.v));
  const x = (i) => 6 + (i / (sparkHistory.length - 1)) * (w - 12);
  ctx.strokeStyle = pal.accent; ctx.lineWidth = 2; ctx.beginPath();
  sparkHistory.forEach((p, i) => { const y = h - 6 - (p.v / maxV) * (h - 16); if (i === 0) ctx.moveTo(x(i), y); else ctx.lineTo(x(i), y); });
  ctx.stroke();
  if (sparkHistory.some((p) => p.pH != null)) {
    ctx.strokeStyle = pal.amber; ctx.beginPath();
    let started = false;
    sparkHistory.forEach((p, i) => { if (p.pH == null) return; const y = h - 6 - (p.pH / 14) * (h - 16); if (!started) { ctx.moveTo(x(i), y); started = true; } else ctx.lineTo(x(i), y); });
    ctx.stroke();
  }
}

function afterAction(result) {
  const vmAfter = controller.viewModel();
  issueLog.event(`Practical: step=${vmAfter.currentStep ?? 'complete'}, titrant=${vmAfter.state.volumeAddedCm3.toFixed(2)} cm3, endpoint=${vmAfter.state.endpointReached ? 'yes' : 'no'}, titres=${vmAfter.recordedTitres.length}`);
  const interventions = [];
  if (result?.intervention) interventions.push(result.intervention);
  if (result?.interventions) interventions.push(...result.interventions);
  interventions.filter(Boolean).forEach(showIntervention);
  render();
  saveSession();
  return result;
}

// --- Question builder ---
function fillSubstanceSelects() {
  const options = Object.values(SUBSTANCES)
    .map((s) => `<option value="${s.id}">${s.name} (${s.formula})</option>`).join('');
  for (const id of ['cf-analyte', 'cf-titrant']) {
    const el = $(id);
    if (el) el.innerHTML = options;
  }
  // Sensible supported defaults so the builder/teacher form works first tap.
  const cfA = $('cf-analyte'); if (cfA) cfA.value = 'ethanoicAcid';
  const cfT = $('cf-titrant'); if (cfT) cfT.value = 'sodiumHydroxide';
  const ind = $('cf-indicator');
  if (ind) ind.innerHTML = Object.values(INDICATORS).map((i) => `<option value="${i.id}">${i.name}</option>`).join('');
  const benchInd = $('indicator-select');
  if (benchInd) benchInd.innerHTML = Object.values(INDICATORS).map((i) => `<option value="${i.id}">${i.name}</option>`).join('');
}

function showConfirmation(parsed, sourceText = '') {
  pendingParsed = parsed;
  const panel = $('confirm-panel');
  if (!panel) return;
  panel.hidden = false;
  const labels = classificationLabels(parsed);
  const labelHost = $('confirm-labels');
  if (labelHost) {
    labelHost.innerHTML = [labels.family, labels.aim, ...(labels.techniqueTags ?? [])]
      .filter(Boolean).map((t) => `<span class="chip-label">${t}</span>`).join('');
  }
  const lines = $('confirm-lines');
  if (lines) lines.innerHTML = (parsed.interpretation ?? []).map((l) => `<li>${l}</li>`).join('');
  const assumptions = $('confirm-assumptions');
  if (assumptions) {
    assumptions.innerHTML = (parsed.assumptions ?? []).map((a) => `<li>${a}</li>`).join('')
      + (parsed.questions ?? []).map((q) => `<li class="clarify">${q}</li>`).join('');
  }
  setText('builder-message', parsed.status === 'confirm'
    ? 'Check the interpretation, correct anything wrong in the form, then build the bench.'
    : 'More detail is needed before the bench can assemble.');
  panel.dataset.sourceText = sourceText;
}

function handleParsed(parsed, sourceText) {
  if (parsed.status === 'blocked') {
    setText('builder-message', SAFETY_REFUSAL);
    $('confirm-panel').hidden = true;
    return;
  }
  if (parsed.status === 'unsupported') {
    setText('builder-message', parsed.explanation);
    $('confirm-panel').hidden = true;
    return;
  }
  showConfirmation(parsed, sourceText);
}

function buildFromParsed() {
  if (!pendingParsed?.plan) return;
  const teacherTruthRaw = $('cf-teacher-truth')?.value;
  const teacherTruth = teacherTruthRaw === '' || teacherTruthRaw == null ? null : Number(teacherTruthRaw);
  const input = buildSessionInput(pendingParsed, {
    teacherTrueConcentration: Number.isFinite(teacherTruth) ? teacherTruth : null,
    requestText: $('confirm-panel')?.dataset.sourceText ?? '',
  });
  const custom = {
    id: 'custom', label: 'Custom question', ...input,
    question: `Custom: determine ${SUBSTANCES[input.analyte].name} using ${SUBSTANCES[input.titrant].name} (${input.titrantConcentration} ${input.concentrationUnit ?? 'mol/dm3'}), ${input.analyteVolumeCm3} cm3 pipette, ${INDICATORS[input.indicator].name}.`,
  };
  const result = controller.loadPreset(custom);
  if (!result.ok) {
    setText('builder-message', `Could not build: ${(result.errors ?? []).join(' ')}`);
    return;
  }
  $('confirm-panel').hidden = true;
  setText('builder-message', input.truthSource === 'teacher'
    ? 'Bench assembled with the teacher hidden value.'
    : 'Bench assembled in practice mode (hidden value generated for this question; a teacher can override it in the form).');
  const indSel = $('indicator-select');
  if (indSel) indSel.value = input.indicator;
  lastTitreCount = 0; endpointWasReached = false; sparkHistory = []; reflectionScore = null;
  render();
  saveSession();
}

// --- Copilot ---
async function copilotAsk(useQuestion) {
  const vm = controller.viewModel();
  const snapshot = buildStateSnapshot(vm, { currentStep: vm.currentStep, mistakes: vm.mistakes, technique: vm.technique });
  const question = useQuestion ? ($('copilot-question')?.value ?? '') : '';
  const endpoint = $('copilot-endpoint')?.value?.trim() || DEFAULT_COPILOT_ENDPOINT;
  const answerEl = $('copilot-answer');
  if (answerEl) { answerEl.textContent = 'Thinking'; answerEl.classList.add('typing-dots'); }
  const result = await askCopilot({ endpoint, snapshot, question });
  if (answerEl) answerEl.classList.remove('typing-dots');
  setText('copilot-answer', result.answer);
  setText('copilot-source', result.source === 'worker'
    ? 'Answered by your AI copilot from your session so far. The marking rubric still does the grading.'
    : result.source === 'safety-gate'
      ? 'That request is outside what this laboratory can help with.'
      : 'Answered by the built-in tutor on this device.');
}

// --- Hand tracking ---
async function refreshCameras() {
  const select = $('camera-select');
  if (!select) return;
  const cameras = await listCameras();
  select.innerHTML = cameras.length
    ? cameras.map((c, i) => `<option value="${c.deviceId}">${c.label || `Camera ${i + 1}`}</option>`).join('')
    : '<option value="">Default camera</option>';
}

async function ensureLandmarker() {
  if (landmarker) return landmarker;
  setText('hand-status', 'Preparing hand tracking…');
  landmarker = await loadHandLandmarker();
  return landmarker;
}

async function buildSources(mode) {
  const primary = $('camera-video');
  const secondary = $('camera-video-2');
  const sources = [];
  const addDevice = async (videoEl, id) => {
    const { stream, settings } = await startCamera(videoEl, $('camera-select')?.value || undefined);
    cameraStream = stream;
    setText('cam-settings', `${settings.width ?? '?'}×${settings.height ?? '?'} @ ${settings.frameRate ?? '?'} fps`);
    await refreshCameras();
    sources.push({ id, video: videoEl, kind: 'device', lastTime: -1 });
  };
  const addFile = async (videoEl, id) => {
    const file = $('video-file-input')?.files?.[0];
    if (!file) throw new Error('Choose a hand video file first');
    videoEl.srcObject = null;
    videoEl.src = URL.createObjectURL(file);
    videoEl.loop = true;
    await videoEl.play();
    setText('cam-settings', `video file ${videoEl.videoWidth}×${videoEl.videoHeight}`);
    sources.push({ id, video: videoEl, kind: 'file', lastTime: -1 });
  };
  const addCompanion = async (videoEl, id) => {
    if (!companionSession?.stream) throw new Error('Phone not connected yet — start pairing and join from the phone first');
    videoEl.srcObject = companionSession.stream;
    await videoEl.play();
    sources.push({ id, video: videoEl, kind: 'companion', lastTime: -1 });
  };

  if (mode === 'device') await addDevice(primary, 'primary');
  else if (mode === 'file') await addFile(primary, 'primary');
  else if (mode === 'companion') await addCompanion(primary, 'primary');
  else if (mode === 'fusion') {
    await addDevice(primary, 'primary');
    secondary.hidden = false;
    if (($('fusion-source')?.value ?? 'file') === 'file') await addFile(secondary, 'secondary');
    else await addCompanion(secondary, 'secondary');
    const fusion = await import('./fusion.js');
    fusionState = fusion.createFusionState({ switchMargin: 0.05 });
  }
  return sources;
}

async function startHandTracking() {
  try {
    const mode = $('source-mode')?.value ?? 'device';
    setText('hand-status', mode === 'device' ? 'Starting camera…' : 'Starting tracking source…');
    activeSources = await buildSources(mode);
    await ensureLandmarker();
    grabController = createGrabController({ closeThreshold: Math.max(0.38, Math.min(0.72, 0.62 - 0.12 * Number($('sensitivity-range')?.value ?? 1))) });
    handPredictor = createHandPredictor();
    landmarkSmoother = createOneEuroLandmarkSmoother();
    ensureGuide();
    handTrail = []; pinchRipples = [];
    handLoopRunning = true;
    setLed('led-camera', 'on');
    setText('hand-status', 'Hand control live. A small hand on the bench follows your hand: close your hand to grab apparatus, open it to release. No video of you is shown. Touch always works too.');
    handGuide.sayPrompt();
    updateGesturePill(true);
    handLoop();
  } catch (err) {
    setLed('led-camera', 'warn');
    setText('hand-status', 'Gesture control could not start (camera permission or connection). Touch controls remain fully available.');
    updateGesturePill(false);
  }
}

function stopHandTracking() {
  handLoopRunning = false;
  issueLog.event('Hand control stopped');
  cameraStream?.getTracks().forEach((t) => t.stop());
  cameraStream = null;
  for (const s of activeSources) { try { s.video.pause(); } catch { /* ignore */ } }
  activeSources = [];
  interaction = { grabbed: false, flaskTarget: null, tiltDeg: 0, swirling: false, selected: interaction.selected };
  setLed('led-camera', null); setLed('led-hand', null);
  setText('hand-status', 'Gesture control stopped. Touch controls active.');
  updateGesturePill(false);
  const ghost = $('ghost-canvas');
  if (ghost) drawGhostHand(ghost.getContext('2d'), null, ghost.width, ghost.height, { dark: currentTheme === 'dark' });
  clearHandOverlay();
  setHandFeedback('');
  interaction = { grabbed: false, flaskTarget: null, tiltDeg: 0, swirling: false, selected: interaction.selected, held: null, hoverId: null };
  render();
}

let lastDetectMs = 0;

function setHandFeedback(message) {
  if (message === lastHandFeedback) return;
  lastHandFeedback = message;
  if (message) issueLog.event(`Hand: ${message}`);
  const el = $('hand-feedback');
  if (el) { el.textContent = message; el.hidden = !message; }
  setText('gesture-pill-text', message || 'Hand control live');
}

function clearHandOverlay() {
  const overlay = $('hand-overlay');
  if (overlay) overlay.getContext('2d').clearRect(0, 0, overlay.width, overlay.height);
}

function drawHandOverlay(landmarks, benchPos, { grabbed = false, hoverId = null } = {}) {
  const overlay = $('hand-overlay');
  const stage = $('bench-stage');
  if (!overlay || !stage) return;
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  if (!w || !h) return;
  if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
  const ctx = overlay.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  if (!landmarks || !benchPos) return;
  // Hover ring + name so the user sees what closing the hand will grab.
  if (hoverId && !grabbed) {
    const a = apparatusById(hoverId);
    const pos = grabController.positionOf(hoverId);
    ctx.strokeStyle = 'rgba(255,209,102,0.95)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(pos.x * w, pos.y * h, Math.min(w, h) * 0.11, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = 'rgba(8,24,44,0.85)';
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    const label = a?.name ?? hoverId;
    const tw = ctx.measureText(label).width + 16;
    ctx.beginPath(); ctx.roundRect(pos.x * w - tw / 2, pos.y * h - Math.min(w, h) * 0.11 - 30, tw, 22, 11); ctx.fill();
    ctx.fillStyle = '#ffd166';
    ctx.fillText(label, pos.x * w, pos.y * h - Math.min(w, h) * 0.11 - 15);
    ctx.textAlign = 'left';
  }
  drawVirtualHand(ctx, landmarks, benchPos.x * w, benchPos.y * h, Math.min(w, h) * 0.34, { grabbed });
}

// Hand loop (v1.0.4 performance): inference is the expensive step, so it
// runs at an adaptive rate (about 25 fps, slower if the phone struggles),
// frames are skipped never queued, and a tracking frame no longer
// triggers a full app render - only the bench scene, the virtual hand
// and changed feedback text update. Full render happens on actions.
function handLoop() {
  if (!handLoopRunning || !landmarker) return;
  const now = performance.now();
  if (now - lastDetectMs < detectIntervalMs) { requestAnimationFrame(handLoop); return; }
  lastDetectMs = now;
  const source = activeSources[0];
  const video = source?.video;
  if (!video || video.readyState < 2 || video.currentTime === source.lastTime) {
    requestAnimationFrame(handLoop);
    return;
  }
  source.lastTime = video.currentTime;
  const ts = Math.max(now, lastDetectTs + 1);
  lastDetectTs = ts;
  const detectStart = performance.now();
  let landmarks = null;
  let handedness = null;
  try {
    const result = landmarker.detectForVideo(video, ts);
    landmarks = result?.landmarks?.[0] ?? null;
    handedness = result?.handedness?.[0]?.[0]?.score ?? null;
  } catch { landmarks = null; }
  const detectMs = performance.now() - detectStart;
  // Adapt: keep inference under half the frame budget on slow phones.
  detectIntervalMs = Math.max(40, Math.min(90, detectMs * 1.8));

  const smoothed = landmarks ? landmarkSmoother.update(landmarks, ts) : (landmarkSmoother.reset(), null);
  smoothedLandmarks = smoothed;
  const seen = Boolean(smoothed);
  const benchPos = seen ? handPredictor.update(handToBench(handCenter(smoothed), calibration), ts) : (handPredictor.reset(), null);
  const closedAmount = seen ? handClosedAmount(smoothed) : 0;
  const tiltDeg = seen ? handTiltDeg(smoothed) : 0;

  if (seen !== handWasSeen) {
    handWasSeen = seen;
    issueLog.event(seen ? 'Hand seen by camera' : 'Hand lost from camera view');
  }
  const g = grabController.update({ pos: benchPos, closedAmount, seen, nowMs: ts });
  for (const event of g.events) {
    if (event.type === 'grabbed') {
      setHandFeedback(`You have grabbed the ${event.name}. Open your hand to release it.`);
      handGuide?.handleGrab(event.id);
      bench3d?.setSelectedByName(event.id === 'tap' ? 'burette' : event.id);
    } else if (event.type === 'released') {
      setHandFeedback(event.reason === 'hand_lost'
        ? `Hand not seen - released the ${event.name}. Bring your hand back into view.`
        : `Released the ${event.name}.`);
      handGuide?.handleRelease(event.id, event.at, grabController.positionOf('flask'));
    } else if (event.type === 'returned_home') {
      bench3d?.setApparatusHome(event.id);
    } else if (event.type === 'swirled') {
      bench3d?.pulseSwirl();
      handGuide?.handleSwirl();
    }
  }
  handGuide?.tick({
    heldId: g.heldId,
    speed: benchPos?.speed ?? g.speed,
    nowMs: ts,
    flaskPos: grabController.positionOf('flask'),
  });

  if (!seen && !g.heldId) setHandFeedback('Hand not seen - bring your hand into view, palm facing the camera.');
  else if (seen && !g.heldId && g.hoverId) {
    setHandFeedback(`Close your hand to grab the ${apparatusById(g.hoverId)?.name ?? g.hoverId}.`);
  } else if (seen && !g.heldId && !g.hoverId && lastHandFeedback.startsWith('Hand not seen')) {
    handGuide?.sayPrompt();
  }

  interaction = {
    grabbed: Boolean(g.heldId),
    flaskTarget: null,
    tiltDeg,
    swirling: false,
    selected: g.heldId === 'tap' ? 'burette' : (g.heldId ?? g.hoverId ?? interaction.selected),
    held: g.heldId ? { id: g.heldId, scene: benchToScene(g.heldPos) } : null,
    hoverId: g.hoverId,
  };
  if (use3D && bench3d) bench3d.update(controller.viewModel(), interaction);
  drawHandOverlay(smoothed, benchPos, { grabbed: Boolean(g.heldId), hoverId: g.hoverId });

  // Camera-centre ghost view + stats only when that panel is on screen,
  // and lighting only every 2 seconds (pixel readback is expensive).
  const ghost = $('ghost-canvas');
  if (ghost && ghost.offsetParent !== null) {
    drawGhostHand(ghost.getContext('2d'), smoothed, ghost.width, ghost.height, { grabbed: Boolean(g.heldId), trail: [], ripples: [], nowMs: ts, dark: currentTheme === 'dark' });
    const conf = trackingConfidence(smoothed, handedness);
    setText('cam-confidence', `${conf.label} (${conf.score})`);
    setLed('led-hand', seen ? (conf.score >= 0.55 ? 'on' : 'warn') : null);
    if (ts - lastLumaMs > 2000) {
      lastLumaMs = ts;
      setText('cam-lighting', estimateLighting(measureMeanLuma(video, $('luma-canvas'))).message);
    }
  }
  handFrames += 1;
  if (ts - handFpsStart >= 1000) {
    handFps = handFrames;
    handFrames = 0;
    handFpsStart = ts;
    setText('cam-fps', `${handFps} fps tracking${bench3d ? ` - ${bench3d.fps} fps 3D` : ''}`);
  }
  if (ts - lastFullRenderMs > 1000) { lastFullRenderMs = ts; render(); }
  requestAnimationFrame(handLoop);
}

// Bench gesture pill: the ONLY tracking indicator on the bench screen.
// No self-video anywhere during a practical - gestures apply directly.
function updateGesturePill(live) {
  const pill = $('gesture-pill');
  const btn = $('btn-bench-gesture');
  if (pill) pill.hidden = !live;
  if (btn) btn.textContent = live ? '✋ Hand control on - tap to stop' : '✋ Start hand control';
}

// Phone companion (laptop side): pairing code + QR + guest peer session.
async function startCompanionPairing() {
  const status = (m) => setText('companion-status', m);
  try {
    const signaling = await import('./signaling.js');
    const code = signaling.generatePairingCode();
    setText('companion-code', code);
    const url = signaling.companionUrlFor(location.href, code);
    setText('companion-url', url);
    const qr = await import('./qr.js');
    await qr.renderPairingQr($('companion-qr'), url, { code });
    const client = signaling.createSignalingClient({ code });
    companionSession = { code, stream: null, session: null };
    const session = signaling.createPeerSession({
      role: 'guest', signaling: client,
      onRemoteStream: (stream) => {
        companionSession.stream = stream;
        status('Phone camera connected. Press Start hand-tracking to use it.');
        setLed('led-camera', 'on');
      },
      onStateChange: (state) => status(`Phone link: ${state}`),
    });
    companionSession.session = session;
    status('Waiting for the phone to join with this code (10-minute window)…');
    await session.start();
  } catch (err) {
    status(`Pairing failed: ${err.message}. Check the phone and laptop are online, then retry. Touch and video-file sources still work.`);
  }
}

// --- Shared action layer: hand, voice, typed, touch and mouse all drive
// the same practical actions with the same feedback wording (v1.0.5). ---
function ensureGuide() {
  if (!handGuide) {
    handGuide = createHandGuide(controller, {
      feedback: setHandFeedback,
      onAction: () => { render(); saveSession(); },
      onResults: (res) => { renderResults(res); render(); saveSession(); },
    });
  }
  return handGuide;
}

function finishAndScore() {
  renderResults(controller.results());
  render();
  saveSession();
  void cloud?.saveResult(serializeResultForCloud(controller.exportSession()));
  applyScreen('results');
}

function grabByInput(id, source) {
  const guide = ensureGuide();
  heldByInput = { id, source };
  interaction = { ...interaction, grabbed: true, selected: id === 'tap' ? 'burette' : id, hoverId: id };
  bench3d?.setSelectedByName(id === 'tap' ? 'burette' : id);
  setHandFeedback(grabFeedback(id, source));
  guide.handleGrab(id);
  if (id === 'tap' && guide.aliquotReady && !streamTimer) toggleStream();
  render();
}

function releaseByInput(source, scenePos = null) {
  if (!heldByInput) {
    setHandFeedback('Nothing is being held right now.');
    return false;
  }
  const { id } = heldByInput;
  heldByInput = null;
  if (id === 'tap' && streamTimer) toggleStream();
  interaction = { ...interaction, grabbed: false, hoverId: null };
  const guide = ensureGuide();
  const at = scenePos ? sceneToBench(scenePos) : { x: 0.42, y: 0.68 };
  const flaskPos = grabController.positionOf('flask');
  if ((id === 'pipette' || id === 'indicator') && isOverFlask(at, flaskPos)) {
    guide.handleRelease(id, at, flaskPos);
    bench3d?.setApparatusHome(id);
  } else {
    guide.handleRelease(id, at, flaskPos);
    setHandFeedback(releaseFeedback(id));
  }
  render();
  saveSession();
  return true;
}

function performNextStep() {
  const vm = controller.viewModel();
  const step = vm.currentStep;
  const guide = ensureGuide();
  if (!step) { setHandFeedback('All procedure steps are complete. Say "finish and score" when you are ready.'); return true; }
  if (step === 'rinse-burette') { afterAction(controller.chooseBuretteRinse('titrant')); setHandFeedback('Burette rinsed with titrant. Next: fill the burette.'); }
  else if (step === 'fill-burette') { afterAction(controller.fillBurette({ funnelRemoved: true, bubbleExpelled: true })); setHandFeedback('Burette filled. Next: pipette the aliquot.'); }
  else if (step === 'pipette') { afterAction(controller.choosePipetteRinse('analyte')); setHandFeedback('Aliquot added to the flask. Next: add the indicator.'); }
  else if (step === 'indicator') { afterAction(controller.addIndicator(vm.plan.indicator)); setHandFeedback('Indicator added. Next: rough titre — stream, swirl, watch for the colour change.'); }
  else if (step === 'rough') { setHandFeedback('Rough titre: stream titrant while swirling until the colour just changes, then say "record titre".'); }
  else if (step === 'accurate') { setHandFeedback('Accurate titres: add drop by drop near the endpoint, swirling continuously. Say "drop", "swirl", then "record titre".'); }
  else if (step === 'read') { setHandFeedback('Read the meniscus at eye level to the nearest 0.05 cm3 and enter it in the Notebook.'); }
  else if (step === 'concordant') { setHandFeedback('Repeat until two titres agree within 0.10 cm3. Say "new aliquot" to go again.'); }
  else if (step === 'calculate') { setHandFeedback('Average the concordant titres and calculate in the Notebook, then say "finish and score".'); }
  void guide;
  return true;
}

// One entry point for spoken and typed commands. Returns true when a
// command was understood and acted on.
function performCommand(parsed, source = 'voice') {
  if (!parsed?.command) return false;
  document.body.dataset.lastCommand = parsed.command;
  issueLog.event(`Command (${source}): ${parsed.command}${parsed.target ? ` ${parsed.target}` : ''}`);
  switch (parsed.command) {
    case 'grab': grabByInput(parsed.target ?? 'flask', source); return true;
    case 'release': return releaseByInput(source);
    case 'select': {
      const id = parsed.target ?? 'flask';
      interaction = { ...interaction, selected: id, hoverId: id };
      bench3d?.setSelectedByName(id);
      setHandFeedback(`Selected: ${apparatusName(id)}.`);
      render();
      return true;
    }
    case 'rinseBurette': afterAction(controller.chooseBuretteRinse('titrant')); setHandFeedback('Burette rinsed with titrant.'); return true;
    case 'fillBurette': afterAction(controller.fillBurette({ funnelRemoved: true, bubbleExpelled: true })); setHandFeedback('Burette filled.'); return true;
    case 'pipetteAliquot': afterAction(controller.choosePipetteRinse('analyte')); setHandFeedback('Aliquot added to the flask.'); return true;
    case 'addIndicator': afterAction(controller.addIndicator(controller.viewModel().plan.indicator)); setHandFeedback('Indicator added.'); return true;
    case 'nextStep': return performNextStep();
    case 'finishScore': finishAndScore(); setHandFeedback('Practical finished. Your results are on the Results tab.'); return true;
    case 'drop': afterAction(controller.drop(source)); return true;
    case 'singleDrop': afterAction(controller.singleDrop(source)); return true;
    case 'streamStart': if (!streamTimer) toggleStream(); return true;
    case 'streamStop': if (streamTimer) toggleStream(); return true;
    case 'swirl': bench3d?.pulseSwirl(); afterAction(controller.swirl(source)); return true;
    case 'recordTitre': afterAction(controller.recordTitre()); return true;
    case 'hint': copilotAsk(false); return true;
    case 'reset': afterAction(controller.resetAliquot()); ensureGuide().reset(); return true;
    default: return false;
  }
}

// --- Techie UI: tabs, bench layouts, themes, micro-interactions ---
const PANEL_SELECTORS = {
  builder: 'section[data-panel-name="builder"]',
  procedure: 'section[data-panel-name="procedure"]',
  bench: '#bench',
  camera: 'section[data-panel-name="camera"]',
  copilot: 'section[data-panel-name="copilot"]',
  notebook: '#notebook',
  teacher: '#teacher',
};

function panelElement(key) {
  return document.querySelector(PANEL_SELECTORS[key]);
}

function applyTabVisibility(animate = true) {
  const { panels, notebookMode } = visiblePanelsFor(currentScreen, currentLayout);
  const next = new Set(panels);
  for (const [key, selector] of Object.entries(PANEL_SELECTORS)) {
    const el = document.querySelector(selector);
    if (!el) continue;
    const visible = next.has(key);
    el.dataset.tabVisible = visible ? 'true' : 'false';
    if (visible && animate && !visiblePanelSet.has(key) && !reducedMotion) {
      el.classList.remove('tab-enter');
      void el.offsetWidth; // restart the enter animation
      el.classList.add('tab-enter');
      el.addEventListener('animationend', () => el.classList.remove('tab-enter'), { once: true });
    }
  }
  const leftRail = $('left-rail');
  if (leftRail) leftRail.dataset.tabVisible = (next.has('builder') || next.has('procedure')) ? 'true' : 'false';
  const rightRail = $('right-rail');
  if (rightRail) rightRail.dataset.tabVisible = (next.has('camera') || next.has('copilot')) ? 'true' : 'false';
  const notebook = $('notebook');
  if (notebook) notebook.dataset.notebookMode = notebookMode;
  visiblePanelSet = next;
}

function applyLayout(layout) {
  currentLayout = normalizeLayout(layout);
  document.body.dataset.layout = currentLayout;
  document.querySelectorAll('[data-layout-btn]').forEach((b) => {
    const active = b.dataset.layoutBtn === currentLayout;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  saveUiPrefs({ layout: currentLayout });
  applyTabVisibility();
}

function applyScreen(screen, { scroll = true } = {}) {
  currentScreen = normalizeScreen(screen);
  issueLog.event(`Screen: ${currentScreen}`);
  document.body.dataset.screen = currentScreen;
  document.querySelectorAll('[data-screen-btn]').forEach((b) => {
    const active = b.dataset.screenBtn === currentScreen;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  saveUiPrefs({ screen: currentScreen });
  applyTabVisibility();
  if (scroll) {
    if (currentScreen === 'results' && !$('results-card')?.hidden) {
      $('results-card')?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
    } else {
      globalThis.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
    }
  }
}

function applyTheme(theme) {
  currentTheme = normalizeTheme(theme);
  document.documentElement.dataset.theme = currentTheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_META_COLORS[currentTheme]);
  const label = $('theme-toggle-label');
  if (label) label.textContent = currentTheme === 'dark' ? 'Light' : 'Dark';
  $('btn-theme-toggle')?.setAttribute('aria-label', currentTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  saveUiPrefs({ theme: currentTheme });
  try { globalThis.AndroidBridge?.setTheme?.(currentTheme === 'dark'); } catch { /* web build */ }
  bench3d?.setTheme?.(currentTheme);
  render();
  drawSparkline();
}

function toggleStream() {
  if (streamTimer) {
    clearInterval(streamTimer); streamTimer = null;
    $('btn-stream')?.classList.remove('streaming');
    $('dock-stream')?.classList.remove('streaming');
    return false;
  }
  streamTimer = setInterval(() => {
    afterAction(controller.streamTick());
    if (controller.viewModel().state.endpointReached) toggleStream();
  }, 260);
  $('btn-stream')?.classList.add('streaming');
  $('dock-stream')?.classList.add('streaming');
  return true;
}

function evaluateCalc(expr) {
  // Safe arithmetic parser: numbers, + - * / ( ), log10(), sqrt(), ^ . No eval.
  const tokens = String(expr).toLowerCase().replace(/log10/g, 'log').match(/\d*\.?\d+(?:e[+-]?\d+)?|[a-z]+|[+\-*/()^]/g);
  if (!tokens) throw new Error('Enter an expression like 0.1*21.25/25');
  let pos = 0;
  const peek = () => tokens[pos];
  function parseExpr() {
    let v = parseTerm();
    while (peek() === '+' || peek() === '-') { const op = tokens[pos++]; const r = parseTerm(); v = op === '+' ? v + r : v - r; }
    return v;
  }
  function parseTerm() {
    let v = parseFactor();
    while (peek() === '*' || peek() === '/') { const op = tokens[pos++]; const r = parseFactor(); v = op === '*' ? v * r : v / r; }
    return v;
  }
  function parseFactor() {
    let v = parseUnary();
    while (peek() === '^') { pos += 1; v = v ** parseUnary(); }
    return v;
  }
  function parseUnary() {
    if (peek() === '-') { pos += 1; return -parseUnary(); }
    if (peek() === '+') { pos += 1; return parseUnary(); }
    return parseAtom();
  }
  function parseAtom() {
    const t = tokens[pos++];
    if (t === '(') { const v = parseExpr(); if (tokens[pos++] !== ')') throw new Error('Missing closing bracket'); return v; }
    if (t === 'log') { if (tokens[pos++] !== '(') throw new Error('log10 needs brackets'); const v = parseExpr(); if (tokens[pos++] !== ')') throw new Error('Missing closing bracket'); return Math.log10(v); }
    if (t === 'sqrt') { if (tokens[pos++] !== '(') throw new Error('sqrt needs brackets'); const v = parseExpr(); if (tokens[pos++] !== ')') throw new Error('Missing closing bracket'); return Math.sqrt(v); }
    const n = Number(t);
    if (!Number.isFinite(n)) throw new Error(`Cannot read "${t}"`);
    return n;
  }
  const value = parseExpr();
  if (pos !== tokens.length) throw new Error('Unexpected extra input');
  if (!Number.isFinite(value)) throw new Error('Result is not a finite number');
  return value;
}

function renderIndicatorChart() {
  const body = $('indicator-chart-body');
  if (!body) return;
  body.innerHTML = Object.values(INDICATORS).map((i) => `
    <tr><td>${i.name}</td><td>${i.transition ? `${i.transition[0]}–${i.transition[1]}` : 'redox / self'}</td>
    <td>${i.acidColour ? `${i.acidColour} → ${i.alkalineColour}` : (i.note ? 'see note' : '—')}</td></tr>`).join('');
}

function startRecording() {
  const status = (m) => setText('record-status', m);
  const sourceCanvas = (use3D && bench3d?.canvas) ? bench3d.canvas : $('bench-canvas');
  if (!sourceCanvas?.captureStream || typeof MediaRecorder === 'undefined') {
    status('Recording is not supported here. Exporting your session file still works.');
    return;
  }
  const composite = document.createElement('canvas');
  composite.width = 760; composite.height = 480;
  const cctx = composite.getContext('2d');
  let raf = 0;
  const drawFrame = () => {
    cctx.fillStyle = canvasPalette(currentTheme).bg; cctx.fillRect(0, 0, composite.width, composite.height);
    try { cctx.drawImage(sourceCanvas, 0, 0, composite.width, 440); } catch { /* tainted frame skip */ }
    const vm = controller.viewModel();
    cctx.fillStyle = canvasPalette(currentTheme).text; cctx.font = '14px monospace';
    cctx.fillText(`Universal AI Laboratory · ${vm.state.volumeAddedCm3.toFixed(2)} cm3 · ${vm.state.flaskColour} · titres: ${vm.recordedTitres.join(', ') || '—'}`, 10, 462);
    raf = requestAnimationFrame(drawFrame);
  };
  drawFrame();
  const stream = composite.captureStream(30);
  const chunks = [];
  const mime = ['video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? '';
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = () => {
    cancelAnimationFrame(raf);
    const blob = new Blob(chunks, { type: 'video/webm' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'universal-ai-laboratory-session.webm'; a.click();
    URL.revokeObjectURL(url);
    status(`Recording saved (${(blob.size / 1024).toFixed(0)} KB video, on this device only). Export the session file too for the full record.`);
    recording = null;
    const btn = $('btn-record-session'); if (btn) btn.textContent = '● Start recording';
  };
  recorder.start(250);
  recording = recorder;
  const btn = $('btn-record-session'); if (btn) btn.textContent = '■ Stop recording';
  status('Recording… bench view + event overlay, stored only on this device.');
}

function readWeightsFromForm() {
  const weights = {};
  for (const d of RUBRIC_DIMENSIONS) weights[d.id] = Number($(`rubric-weight-${d.id}`)?.value);
  return weights;
}

function refreshWeightMessage() {
  const weights = readWeightsFromForm();
  const auto = $('rubric-normalize')?.checked ?? true;
  const v = validateRubricWeights(weights, { autoNormalize: auto });
  if (v.ok) {
    currentWeights = v.normalized;
    setText('rubric-weight-message', `Weights valid${v.notes?.length ? `: ${v.notes.join(' ')}` : ''}. Sum of normalized weights = 1.00.`);
  } else {
    setText('rubric-weight-message', `Weights problem: ${v.errors.join(' ')}`);
  }
  return v;
}

function wireExtras() {
  document.querySelectorAll('[data-layout-btn]').forEach((b) => b.addEventListener('click', () => applyLayout(b.dataset.layoutBtn)));
  document.querySelectorAll('[data-screen-btn]').forEach((b) => b.addEventListener('click', () => applyScreen(b.dataset.screenBtn)));
  $('btn-theme-toggle')?.addEventListener('click', () => applyTheme(nextTheme(currentTheme)));
  $('btn-signin')?.addEventListener('click', () => {
    if (cloud) { void cloud.signIn(); return; }
    // Android app: open browser sign-in immediately, even before the
    // account layer has finished starting up.
    if (!openExternalSignIn({ onStatus: setAccountStatus })) {
      setAccountStatus('Sign-in is starting up — try again in a moment. Your work keeps saving on this device.');
    }
  });
  $('btn-report-problem')?.addEventListener('click', openReportPanel);
  $('btn-report-problem-bench')?.addEventListener('click', openReportPanel);
  $('btn-problem-notice-report')?.addEventListener('click', () => { openReportPanel(); void copyProblemReport(); });
  $('btn-copy-report')?.addEventListener('click', () => void copyProblemReport());
  $('btn-close-report')?.addEventListener('click', () => { const panel = $('report-panel'); if (panel) panel.hidden = true; });
  $('btn-bench-gesture')?.addEventListener('click', () => {
    if (handLoopRunning) { stopHandTracking(); return; }
    const chk = $('chk-hand'); if (chk) chk.checked = true;
    void startHandTracking();
  });
  $('btn-signout')?.addEventListener('click', () => { void cloud?.signOut(); });
  document.querySelectorAll('[data-collapse]').forEach((b) => b.addEventListener('click', () => {
    const panel = document.querySelector(`[data-panel-name="${b.dataset.collapse}"]`);
    panel?.classList.toggle('collapsed');
    b.textContent = panel?.classList.contains('collapsed') ? '+' : '–';
  }));

  // Button ripple micro-interaction (delegated).
  document.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest?.('button');
    if (!btn || reducedMotion) return;
    const rect = btn.getBoundingClientRect();
    const ripple = document.createElement('span');
    ripple.className = 'ripple';
    const size = Math.max(rect.width, rect.height);
    ripple.style.width = ripple.style.height = `${size}px`;
    ripple.style.left = `${e.clientX - rect.left}px`;
    ripple.style.top = `${e.clientY - rect.top}px`;
    btn.appendChild(ripple);
    setTimeout(() => ripple.remove(), 500);
  });

  // Bottom dock mirrors bench controls.
  $('dock-stream')?.addEventListener('click', () => toggleStream());
  $('dock-drop')?.addEventListener('click', () => afterAction(controller.drop()));
  $('dock-swirl')?.addEventListener('click', () => { bench3d?.pulseSwirl(); afterAction(controller.swirl()); });
  $('dock-record')?.addEventListener('click', () => afterAction(controller.recordTitre()));

  // Keyboard shortcuts (ignored while typing).
  document.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    if (e.code === 'Space') { e.preventDefault(); bench3d?.pulseSwirl(); afterAction(controller.swirl()); }
    else if (e.key === 'ArrowDown' && e.shiftKey) { e.preventDefault(); toggleStream(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); afterAction(controller.drop()); }
    else if (e.key === 'Enter') {
      const vm = controller.viewModel();
      if (vm.state.volumeAddedCm3 > 0) { e.preventDefault(); afterAction(controller.recordTitre()); }
    }
  });

  // Copilot quick-question chips.
  document.querySelectorAll('[data-chip]').forEach((chip) => chip.addEventListener('click', () => {
    const input = $('copilot-question');
    if (input) input.value = chip.dataset.chip;
    copilotAsk(true);
  }));
  $('copilot-endpoint')?.addEventListener('change', saveSession);

  // Instrument dock.
  $('chk-ph-overlay')?.addEventListener('change', (e) => {
    const c = $('ph-canvas');
    if (c) c.style.display = e.target.checked ? '' : 'none';
    saveUiPrefs({ phOverlay: e.target.checked });
  });
  const doCalc = () => {
    try { setText('calc-result', `= ${evaluateCalc($('calc-expr')?.value ?? '')}`); }
    catch (err) { setText('calc-result', `Calculator: ${err.message}`); }
  };
  $('btn-calc-eval')?.addEventListener('click', doCalc);
  $('calc-expr')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') doCalc(); });
  $('btn-record-session')?.addEventListener('click', () => {
    if (recording) recording.stop();
    else startRecording();
  });

  // Reflection scoring feeds the weighted rubric.
  $('btn-reflection')?.addEventListener('click', () => {
    const scoredReflection = scoreReflection($('reflection-text')?.value ?? '');
    reflectionScore = scoredReflection.score;
    setText('reflection-feedback', `Reflection score ${Math.round(scoredReflection.score * 100)}% (keyword-based, light scoring). ${scoredReflection.feedback}`);
    if (controller.scored) renderWeightedRubric(controller.results());
    saveSession();
  });

  // Teacher studio.
  RUBRIC_DIMENSIONS.forEach((d) => {
    const input = $(`rubric-weight-${d.id}`);
    if (input) { input.value = currentWeights[d.id]; input.addEventListener('input', refreshWeightMessage); }
  });
  $('rubric-normalize')?.addEventListener('change', refreshWeightMessage);
  refreshWeightMessage();
  $('btn-create-assignment')?.addEventListener('click', () => {
    const plan = {
      analyte: $('cf-analyte')?.value, titrant: $('cf-titrant')?.value,
      titrantConcentration: Number($('cf-conc')?.value), concentrationUnit: $('cf-unit')?.value ?? 'mol/dm3',
      analyteVolumeCm3: Number($('cf-volume')?.value), indicator: $('cf-indicator')?.value,
      aim: $('cf-aim')?.value ?? 'determineConcentration',
    };
    const truthRaw = $('teacher-true-concentration')?.value;
    const result = createAssignment({
      title: $('teacher-title')?.value ?? '', plan, rubricWeights: readWeightsFromForm(),
      teacherTrueConcentration: truthRaw === '' || truthRaw == null ? null : Number(truthRaw),
      dueNote: $('teacher-due')?.value ?? '',
    });
    if (!result.ok) { setText('assignment-message', `Could not create assignment: ${result.errors.join(' ')}`); return; }
    const out = $('assignment-code-output');
    if (out) out.value = result.code;
    setText('assignment-message', `Assignment "${result.assignment.title}" created. Give students the code below${result.assignment.dueNote ? ` (${result.assignment.dueNote})` : ''}.`);
  });
  $('btn-copy-assignment')?.addEventListener('click', async () => {
    const code = $('assignment-code-output')?.value ?? '';
    if (!code) { setText('assignment-message', 'Create an assignment code first.'); return; }
    try { await navigator.clipboard.writeText(code); setText('assignment-message', 'Assignment code copied.'); }
    catch { $('assignment-code-output')?.select(); setText('assignment-message', 'Code selected — copy it with Ctrl+C.'); }
  });
  $('btn-load-assignment')?.addEventListener('click', () => {
    const parsed = parseAssignmentCode($('assignment-load-input')?.value ?? '');
    if (!parsed.ok) { setText('assignment-message', `Assignment not loaded: ${parsed.errors.join(' ')}`); return; }
    const a = parsed.assignment;
    currentWeights = a.rubricWeights;
    RUBRIC_DIMENSIONS.forEach((d) => { const i = $(`rubric-weight-${d.id}`); if (i) i.value = a.rubricWeights[d.id]; });
    refreshWeightMessage();
    const text = `Determine the concentration of ${SUBSTANCES[a.plan.analyte].name} using ${a.plan.titrantConcentration} ${a.plan.concentrationUnit} ${SUBSTANCES[a.plan.titrant].name}, pipette ${a.plan.analyteVolumeCm3} cm3, indicator ${INDICATORS[a.plan.indicator].name}.`;
    const parsedQ = parseQuestion(text);
    if (parsedQ.status === 'confirm') {
      parsedQ.plan = { ...parsedQ.plan, ...a.plan };
      showConfirmation(parsedQ, text);
      const truthInput = $('cf-teacher-truth');
      if (truthInput && a.teacherTrueConcentration != null) truthInput.value = a.teacherTrueConcentration;
      setText('assignment-message', `Assignment "${a.title}" loaded${a.dueNote ? ` — ${a.dueNote}` : ''}. Check the interpretation in Practical Studio, then Build bench.`);
      applyScreen('studio');
    } else {
      setText('assignment-message', `Assignment plan could not be assembled: ${parsedQ.explanation ?? parsedQ.status}`);
    }
  });
  $('class-session-files')?.addEventListener('change', async (e) => {
    const files = [...(e.target.files ?? [])];
    if (!files.length) return;
    const texts = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
    const imported = importStudentSessions(texts.map((t) => t.text));
    const body = $('class-table-body');
    if (body) {
      body.innerHTML = imported.rows.map((r, i) => `<tr><td>${texts[r.index ?? i]?.name ?? `file ${i + 1}`}</td><td>${r.scored ? r.totalPercent : 'unscored'}</td><td>${r.grade ?? '—'}</td><td>${r.dimensionScores?.result != null ? Math.round(r.dimensionScores.result * 100) + '%' : '—'}</td><td>${r.dimensionScores?.procedure != null ? Math.round(r.dimensionScores.procedure * 100) + '%' : '—'}</td></tr>`).join('');
    }
    const s = imported.summary;
    setText('class-summary', `Imported ${s.importedCount}/${s.submittedCount} files (${s.scoredCount} scored). Class mean ${s.classMeanTotal ?? '—'}%, median ${s.classMedianTotal ?? '—'}%. Per-dimension averages: ${Object.entries(s.perDimensionAverages).map(([k, v]) => `${k} ${v == null ? '—' : Math.round(v * 100) + '%'}`).join(' · ')}`);
    const errList = $('class-errors');
    if (errList) errList.innerHTML = imported.errors.map((er) => `<li>${texts[er.index]?.name ?? `file ${er.index + 1}`}: ${er.errors.join(' ')}</li>`).join('');
  });

  // Voice + typed commands (v1.0.5). Spoken recognition where the
  // browser truly supports it; honest plain-language fallback plus a
  // typed command box everywhere else, including the installed app.
  setText('voice-commands', '"grab the flask" · "release" · "rinse burette" · "fill burette" · "next step" · "stream" · "drop" · "stop" · "swirl" · "record titre" · "finish and score"');
  let voiceOn = false;
  const setVoiceListening = (on) => {
    voiceOn = on;
    const btn = $('btn-voice');
    if (btn) {
      btn.textContent = on ? '🎤 Stop voice control' : '🎤 Start voice control';
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const pill = $('voice-listening');
    if (pill) pill.hidden = !on;
  };
  const voiceInfo = voiceSupportInfo();
  if (!voiceInfo.supported) {
    setText('voice-status', voiceInfo.message);
    const btn = $('btn-voice');
    if (btn) { btn.disabled = true; btn.textContent = '🎤 Voice unavailable here'; }
  }
  $('btn-voice')?.addEventListener('click', () => {
    if (voiceOn && voiceControl) {
      voiceControl.stop();
      setVoiceListening(false);
      setText('voice-status', 'Voice off. Typed commands still work below.');
      return;
    }
    voiceControl = createVoiceControl({
      onCommand: (parsed) => {
        const label = parsed.command ? parsed.command : 'no command matched';
        setText('voice-status', `Heard: "${parsed.rawTranscript || parsed.transcript}" \u2192 ${label}. Listening…`);
        performCommand(parsed, 'voice');
      },
      onError: (err) => {
        const message = voiceErrorMessage(err);
        setText('voice-status', message);
        if (!/nothing was heard/i.test(message)) setVoiceListening(false);
      },
    });
    if (!voiceControl.supported) {
      setText('voice-status', voiceControl.message);
      return;
    }
    // Recognition is single-utterance; restart while voice mode is on.
    if (voiceControl.recognition) {
      voiceControl.recognition.onend = () => { if (voiceOn) { try { voiceControl.recognition.start(); } catch { /* restart race */ } } };
    }
    if (voiceControl.start()) {
      setVoiceListening(true);
      setText('voice-status', voiceControl.message);
    }
  });
  $('voice-typed-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('voice-typed-input');
    const text = input?.value?.trim() ?? '';
    if (!text) return;
    const parsed = parseVoiceCommand(text);
    if (!parsed.command) {
      setText('voice-status', `Typed: "${text}" \u2192 no command matched. Try "grab the flask", "stream", "drop", "swirl", "record titre" or "next step".`);
      return;
    }
    setText('voice-status', `Typed: "${text}" \u2192 ${parsed.command}.`);
    performCommand(parsed, 'typed');
    if (input) input.value = '';
  });

  // 2D fallback bench: drag the flask with finger or mouse. Vertical
  // finger drags still scroll the page; sideways drags move the flask.
  const benchCanvas = $('bench-canvas');
  if (benchCanvas) {
    let canvasDrag = null;
    benchCanvas.addEventListener('pointerdown', (e) => {
      const rect = benchCanvas.getBoundingClientRect();
      const fx = (e.clientX - rect.left) / rect.width;
      const fy = (e.clientY - rect.top) / rect.height;
      const off = interaction.flaskOffset2d ?? { x: 0, y: 0 };
      if (fx >= 0.30 + off.x && fx <= 0.52 + off.x && fy >= 0.55 + off.y && fy <= 0.85 + off.y) {
        canvasDrag = {
          pointerId: e.pointerId, pointerType: e.pointerType || 'mouse',
          startX: e.clientX, startY: e.clientY, active: false,
          baseOffset: { ...off }, lastAngle: null, angleAccum: 0,
        };
      }
    });
    benchCanvas.addEventListener('pointermove', (e) => {
      if (!canvasDrag || e.pointerId !== canvasDrag.pointerId) return;
      const dx = e.clientX - canvasDrag.startX;
      const dy = e.clientY - canvasDrag.startY;
      if (!canvasDrag.active) {
        const decision = dragDecision({ pointerType: canvasDrag.pointerType, dx, dy });
        if (decision === 'scroll') { canvasDrag = null; return; }
        if (decision !== 'drag') return;
        canvasDrag.active = true;
        heldByInput = { id: 'flask', source: 'pointer' };
        interaction = { ...interaction, grabbed: true, selected: 'flask', hoverId: 'flask' };
        setHandFeedback(grabFeedback('flask', 'pointer'));
        benchCanvas.setPointerCapture?.(e.pointerId);
      }
      const rect = benchCanvas.getBoundingClientRect();
      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      interaction.flaskOffset2d = {
        x: clamp(canvasDrag.baseOffset.x + dx / rect.width, -0.24, 0.42),
        y: clamp(canvasDrag.baseOffset.y + dy / rect.height, -0.45, 0.12),
      };
      const angle = Math.atan2(dy, dx);
      if (canvasDrag.lastAngle != null) {
        let delta = angle - canvasDrag.lastAngle;
        if (delta > Math.PI) delta -= 2 * Math.PI;
        if (delta < -Math.PI) delta += 2 * Math.PI;
        canvasDrag.angleAccum += delta;
        if (Math.abs(canvasDrag.angleAccum) >= Math.PI) {
          canvasDrag.angleAccum = 0;
          afterAction(controller.swirl('pointer'));
        }
      }
      canvasDrag.lastAngle = angle;
      render();
    });
    const endCanvasDrag = (e) => {
      if (!canvasDrag || e.pointerId !== canvasDrag.pointerId) return;
      const wasActive = canvasDrag.active;
      canvasDrag = null;
      if (wasActive) releaseByInput('pointer');
    };
    benchCanvas.addEventListener('pointerup', endCanvasDrag);
    benchCanvas.addEventListener('pointercancel', endCanvasDrag);
  }

  $('btn-clear-session')?.addEventListener('click', () => {
    try { localStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
    $('restore-banner').hidden = true;
    controller.loadPreset(PRESETS[1]);
    sparkHistory = [];
    render();
  });
}

// --- Wiring ---
function wire() {
  const presetSelect = $('preset-select');
  if (presetSelect) {
    presetSelect.innerHTML = PRESETS.map((p) => `<option value="${p.id}">${p.label}</option>`).join('');
    presetSelect.value = controller.viewModel().preset.id;
    presetSelect.addEventListener('change', () => {
      const next = PRESETS.find((p) => p.id === presetSelect.value);
      if (next) {
        controller.loadPreset(next);
        const indSel = $('indicator-select');
        if (indSel) indSel.value = next.indicator;
        $('results-card').hidden = true;
        const emptyNote = $('results-empty-note');
        if (emptyNote) emptyNote.hidden = false;
        lastTitreCount = 0; endpointWasReached = false; sparkHistory = []; reflectionScore = null;
        render();
        saveSession();
      }
    });
  }

  const bind = (id, fn) => $(id)?.addEventListener('click', () => afterAction(fn()));
  bind('btn-stream', () => controller.streamTick());
  bind('btn-drop', () => controller.drop());
  bind('btn-single-drop', () => controller.singleDrop());
  bind('btn-swirl', () => controller.swirl());
  bind('btn-record', () => controller.recordTitre());
  bind('btn-reset', () => controller.resetAliquot());
  bind('btn-rinse-titrant', () => controller.chooseBuretteRinse('titrant'));
  bind('btn-rinse-water', () => controller.chooseBuretteRinse('water'));
  bind('btn-fill', () => controller.fillBurette({
    funnelRemoved: $('chk-funnel')?.checked ?? true,
    bubbleExpelled: $('chk-bubble')?.checked ?? true,
  }));
  bind('btn-pipette-analyte', () => controller.choosePipetteRinse('analyte'));
  bind('btn-pipette-water', () => controller.choosePipetteRinse('water'));
  bind('btn-add-indicator', () => controller.addIndicator($('indicator-select')?.value ?? 'phenolphthalein'));
  bind('btn-rough-done', () => controller.markRoughDone());
  bind('btn-submit-reading', () => {
    const value = Number($('reading-input')?.value);
    if (!Number.isFinite(value)) { setText('reading-feedback', 'Enter your meniscus reading in cm3 first.'); return null; }
    const result = controller.submitReading(value, { meniscusRule: $('meniscus-rule')?.value ?? 'bottom' });
    setText('reading-feedback', `Your reading ${value.toFixed(2)} cm3 vs bench ${result.reading.actual.toFixed(2)} cm3 (difference ${result.reading.error.toFixed(2)} cm3)${result.reading.precise ? '' : ' — not to 0.05 cm3 precision'}.`);
    return result;
  });
  bind('btn-submit-calc', () => {
    const averageCm3 = Number($('calc-average-input')?.value);
    const concentrationMolDm3 = Number($('calc-conc-input')?.value);
    if (!Number.isFinite(averageCm3) || !Number.isFinite(concentrationMolDm3)) {
      setText('builder-message', 'Enter both your average titre and calculated concentration.');
      return null;
    }
    return controller.submitCalculation({ averageCm3, concentrationMolDm3 });
  });
  $('btn-finish-score')?.addEventListener('click', finishAndScore);
  $('btn-export')?.addEventListener('click', () => {
    const data = controller.exportSession();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'universal-ai-laboratory-session.json';
    a.click();
    URL.revokeObjectURL(url);
    setText('export-note', 'Session file exported (question, titres, timeline, mistakes and rubric; the hidden answer appears only in the scored results).');
  });
  $('btn-print')?.addEventListener('click', () => window.print());

  document.querySelectorAll('[data-step]').forEach((el) => {
    el.addEventListener('click', () => { controller.completeStep(el.getAttribute('data-step')); render(); });
  });

  $('btn-nl-parse')?.addEventListener('click', () => {
    const text = $('nl-input')?.value ?? '';
    handleParsed(parseQuestion(text), text);
  });
  $('btn-custom-build')?.addEventListener('click', () => {
    const plan = {
      analyte: $('cf-analyte')?.value, titrant: $('cf-titrant')?.value,
      titrantConcentration: Number($('cf-conc')?.value),
      concentrationUnit: $('cf-unit')?.value ?? 'mol/dm3',
      analyteVolumeCm3: Number($('cf-volume')?.value),
      indicator: $('cf-indicator')?.value, aim: $('cf-aim')?.value ?? 'determineConcentration',
    };
    const text = `Determine the concentration of ${SUBSTANCES[plan.analyte]?.name} using ${plan.titrantConcentration} ${plan.concentrationUnit} ${SUBSTANCES[plan.titrant]?.name}, pipette ${plan.analyteVolumeCm3} cm3, indicator ${INDICATORS[plan.indicator]?.name}.`;
    const parsed = parseQuestion(text);
    if (parsed.status === 'confirm') {
      parsed.plan = { ...parsed.plan, ...plan };
      parsed.interpretation = [
        `Analyte (flask, unknown): ${SUBSTANCES[plan.analyte].name}, ${plan.analyteVolumeCm3} cm3 pipette volume`,
        `Titrant (burette, standard): ${SUBSTANCES[plan.titrant].name}, ${plan.titrantConcentration} ${plan.concentrationUnit}`,
        `Indicator: ${INDICATORS[plan.indicator].name}`,
        `Aim: ${plan.aim}`,
      ];
      parsed.assumptions = [];
    }
    handleParsed(parsed, text);
  });
  $('btn-confirm-build')?.addEventListener('click', buildFromParsed);
  $('btn-cancel-build')?.addEventListener('click', () => { $('confirm-panel').hidden = true; pendingParsed = null; });

  $('btn-copilot-ask')?.addEventListener('click', () => copilotAsk(true));
  $('btn-copilot-hint')?.addEventListener('click', () => copilotAsk(false));

  $('btn-camera-start')?.addEventListener('click', startHandTracking);
  $('btn-camera-stop')?.addEventListener('click', stopHandTracking);
  $('sensitivity-range')?.addEventListener('input', (e) => {
    // Higher sensitivity = hand needs to close less to grab.
    const v = Number(e.target.value ?? 1);
    grabController = createGrabController({ closeThreshold: Math.max(0.38, Math.min(0.72, 0.62 - 0.12 * v)) });
    saveSession();
  });
  $('source-mode')?.addEventListener('change', (e) => {
    const mode = e.target.value;
    $('file-source-panel').hidden = mode !== 'file' && mode !== 'fusion';
    $('companion-panel').hidden = mode !== 'companion' && mode !== 'fusion';
    $('fusion-panel').hidden = mode !== 'fusion';
    $('camera-video-2').hidden = mode !== 'fusion';
    saveUiPrefs({ sourceMode: mode });
  });
  $('btn-companion-start')?.addEventListener('click', startCompanionPairing);
  $('btn-companion-join')?.addEventListener('click', () => {
    const code = $('companion-code')?.textContent?.trim();
    const target = code && code !== '------' ? `companion.html?companion=${code}` : 'companion.html';
    location.href = target;
  });
  wireExtras();
  $('btn-calibrate')?.addEventListener('click', () => {
    if (!calibrating) {
      calibrating = true;
      calibrationSamples = [];
      setText('calibration-status', 'Calibrating… sweep your hand to the four corners of your comfortable reach, then tap Finish calibration.');
      $('btn-calibrate').textContent = 'Finish calibration';
    } else {
      calibrating = false;
      calibration = createCalibration(calibrationSamples);
      setText('calibration-status', calibration.calibrated
        ? `Calibrated reach zone x ${calibration.xMin.toFixed(2)}–${calibration.xMax.toFixed(2)}, y ${calibration.yMin.toFixed(2)}–${calibration.yMax.toFixed(2)}.`
        : 'Not enough samples — default reach zone kept.');
      $('btn-calibrate').textContent = 'Calibrate reach zone';
    }
  });
  $('chk-hand')?.addEventListener('change', (e) => {
    if (!e.target.checked) stopHandTracking();
  });
}

async function init() {
  fillSubstanceSelects();
  wire();
  renderIndicatorChart();

  // Restore UI prefs + any saved mid-titration session (device-local).
  // Theme first (light is the default), then tab + bench layout.
  const prefs = loadUiPrefs();
  applyTheme(normalizeTheme(prefs.theme));
  applyLayout(normalizeLayout(prefs.layout));
  applyScreen(normalizeScreen(prefs.screen), { scroll: false });
  if (prefs.phOverlay === false) { const c = $('ph-canvas'); if (c) c.style.display = 'none'; const chk = $('chk-ph-overlay'); if (chk) chk.checked = false; }
  if (prefs.sourceMode) {
    const sel = $('source-mode');
    if (sel) { sel.value = prefs.sourceMode; sel.dispatchEvent(new Event('change')); }
  }
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null');
    if (saved?.bench) {
      const res = controller.restore(saved.bench);
      if (res.ok) {
        $('restore-banner').hidden = false;
        if (saved.endpoint) $('copilot-endpoint').value = saved.endpoint;
        if (saved.sensitivity) $('sensitivity-range').value = saved.sensitivity;
        lastTitreCount = controller.viewModel().recordedTitres.length;
      }
    }
  } catch { /* corrupted save: fresh session stands */ }

  const indSel = $('indicator-select');
  if (indSel) indSel.value = controller.viewModel().plan.indicator;
  render();

  const container = $('bench3d-container');
  if (container) {
    bench3d = await initBench3D(container, {
      reducedMotion,
      onApparatusDrag: (dragEvent) => {
        if (dragEvent.phase === 'start') {
          heldByInput = { id: dragEvent.id, source: 'pointer' };
          interaction = { ...interaction, grabbed: true, selected: dragEvent.id, hoverId: dragEvent.id };
          setHandFeedback(grabFeedback(dragEvent.id, 'pointer'));
          ensureGuide().handleGrab(dragEvent.id);
        } else if (dragEvent.phase === 'swirl') {
          bench3d?.pulseSwirl();
          afterAction(controller.swirl('pointer'));
        } else if (dragEvent.phase === 'move') {
          interaction = { ...interaction, grabbed: true, hoverId: dragEvent.id };
        } else if (dragEvent.phase === 'end') {
          releaseByInput('pointer', dragEvent.scene);
          return;
        }
        render();
      },
      onTapHold: (holdEvent) => {
        if (holdEvent.phase === 'start') {
          // Press-and-hold the burette runs titrant; a quick tap only
          // selects it. Letting go stops the stream.
          clearTimeout(tapHoldTimer);
          tapHoldTimer = setTimeout(() => {
            heldByInput = { id: 'tap', source: 'pointer' };
            interaction = { ...interaction, grabbed: true, selected: 'burette', hoverId: 'tap' };
            setHandFeedback('Burette tap open - titrant is flowing. Let go to stop.');
            ensureGuide().handleGrab('tap');
            if (!streamTimer) toggleStream();
            render();
          }, 250);
        } else {
          clearTimeout(tapHoldTimer);
          if (heldByInput?.id === 'tap' && heldByInput.source === 'pointer') releaseByInput('pointer');
        }
      },
      onSelect: (name) => {
        interaction.selected = name;
        setText('gesture-status', name ? `Selected: ${apparatusName(name)}. Drag it to move it${name === 'burette' ? '; press and hold to run titrant' : ''}.` : '');
      },
      onError: () => {
        use3D = false;
        container.hidden = true;
        $('bench-canvas').hidden = false;
        setText('bench-mode', 'Simple bench · drag the flask with finger or mouse · touch, voice and gesture controls fully active');
        render();
      },
    });
    if (bench3d) {
      use3D = true;
      $('bench-canvas').hidden = true;
      setText('bench-mode', 'Drag apparatus with finger or mouse · hold the burette to run titrant · sideways drag on empty bench looks around · swipe up or down to scroll');
      render();
    }
  }

  const ghostInit = $('ghost-canvas');
  if (ghostInit) drawGhostHand(ghostInit.getContext('2d'), null, ghostInit.width, ghostInit.height, { dark: currentTheme === 'dark' });
  refreshCameras().catch(() => {});
  setText('copilot-answer', fallbackHint(buildStateSnapshot(controller.viewModel(), { currentStep: controller.viewModel().currentStep }), ''));
  setText('copilot-source', 'Your AI copilot is ready. The built-in tutor answers if the connection drops.');

  // Copilot route LED: health-check the Worker (local tutor covers failures).
  try {
    const endpoint = $('copilot-endpoint')?.value?.trim() || DEFAULT_COPILOT_ENDPOINT;
    const healthUrl = endpoint.replace(/\/copilot\/?$/, '/');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(healthUrl, { signal: ctrl.signal });
    clearTimeout(timer);
    setLed('led-copilot', res.ok ? 'on' : 'warn');
    if (res.ok) setText('copilot-source', 'Your AI copilot is connected. The built-in tutor answers if a call ever fails.');
  } catch {
    setLed('led-copilot', 'warn');
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // Account sync (Google sign-in + per-user cloud storage). Fail-soft: the lab
  // is fully usable signed-out, and local saves remain the safety net.
  createCloudSync({
    onAuthChange: (user) => { void onCloudAuthChange(user); },
    onStatus: (text) => setAccountStatus(text),
  }).then((sync) => {
    cloud = sync;
    if (!sync.configured) {
      setAccountStatus('Signed out — your work saves on this device. Sign in to keep sessions and results in your own account.');
    }
  }).catch(() => { cloud = null; });
}

document.addEventListener('DOMContentLoaded', init);
