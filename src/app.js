// Universal AI Laboratory — V1 application wiring.
// Three.js 3D bench with 2D canvas fallback, MediaPipe hand-tracking with
// full touch fallback, procedure state machine, question builder, state-aware
// copilot (Worker route + local fallback), notebook/results/export.

import { createBenchController, PRESETS, PROCEDURE_STEPS, drawBench } from './bench.js';
import { SUBSTANCES, INDICATORS, SAFETY_REFUSAL } from './engine.js';
import { createGestureRecognizer } from './gestures.js';
import { parseQuestion, buildSessionInput } from './parser.js';
import { buildStateSnapshot, askCopilot, fallbackHint, DEFAULT_COPILOT_ENDPOINT } from './copilot.js';
import {
  MEDIAPIPE_URLS, listCameras, startCamera, loadHandLandmarker, drawGhostHand,
  measureMeanLuma, estimateLighting, trackingConfidence, createCalibration,
  mapToBench, flaskOffsetFromHand, smoothLandmarks,
} from './handtracking.js';
import { initBench3D, meniscusRule } from './bench3d.js';

const $ = (id) => document.getElementById(id);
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
let recognizer = createGestureRecognizer();
let smoothedLandmarks = null;
let lastVideoTime = -1;
let handFrames = 0;
let handFps = 0;
let handFpsStart = performance.now();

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
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0d1f38';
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
  ctx.strokeStyle = '#cfe8ff';
  ctx.lineWidth = 2;
  ctx.strokeRect(tubeX, top, tubeW, bottom - top);
  ctx.fillStyle = vm.plan.titrant === 'potassiumPermanganate' ? 'rgba(150,40,200,0.9)' : 'rgba(120,200,255,0.6)';
  ctx.fillRect(tubeX + 2, menY, tubeW - 4, bottom - menY);
  ctx.strokeStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(tubeX + tubeW / 2, menY + (rule === 'top' ? -8 : 8), tubeW / 2, rule === 'top' ? 0.15 * Math.PI : 1.15 * Math.PI, rule === 'top' ? 0.85 * Math.PI : 1.85 * Math.PI);
  ctx.stroke();
  ctx.fillStyle = '#e8f4ff';
  ctx.font = '12px sans-serif';
  ctx.fillText(`Reading: ${reading.toFixed(2)} cm3`, 10, 18);
  ctx.fillText(rule === 'top' ? 'Read TOP of meniscus (dark KMnO4)' : 'Read BOTTOM of meniscus at eye level', 10, h - 8);
  ctx.fillText('to nearest 0.05 cm3', tubeX + tubeW + 10, menY + 4);
}

function drawPhCurve(vm) {
  const canvas = $('ph-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0d1f38';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#9db8d2';
  ctx.font = '11px sans-serif';
  const curveData = controller.phCurve();
  if (!curveData.valid || !curveData.curve.length) {
    ctx.fillText('Redox titration — no pH curve (endpoint is colour-based).', 10, 20);
    return;
  }
  const maxV = curveData.curve[curveData.curve.length - 1].volumeCm3;
  const x = (v) => 34 + (v / maxV) * (w - 48);
  const y = (pH) => h - 24 - (pH / 14) * (h - 44);
  ctx.strokeStyle = '#1e3a5c';
  ctx.strokeRect(34, 10, w - 48, h - 34);
  ctx.strokeStyle = '#39c2d7';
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
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(x(vm.state.volumeAddedCm3), y(vm.state.pH), 4, 0, Math.PI * 2);
    ctx.fill();
  }
  // Equivalence marker only after scoring (it would give the answer away).
  if (controller.scored) {
    ctx.strokeStyle = '#ffd166';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x(curveData.equivalenceTitreCm3), 10);
    ctx.lineTo(x(curveData.equivalenceTitreCm3), h - 24);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffd166';
    ctx.fillText(`eq ${curveData.equivalenceTitreCm3.toFixed(2)} cm3`, x(curveData.equivalenceTitreCm3) + 4, 22);
  }
  ctx.fillStyle = '#9db8d2';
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

function renderResults(res) {
  const card = $('results-card');
  if (!card) return;
  card.hidden = false;
  setText('results-total', `${res.totalPercent}%`);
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
}

function render() {
  const vm = controller.viewModel();
  if (use3D && bench3d) bench3d.update(vm, interaction);
  else {
    const canvas = $('bench-canvas');
    if (canvas) drawBench(canvas.getContext('2d'), vm, canvas.width, canvas.height);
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
  setText('status-line', `${SUBSTANCES[vm.plan.analyte].name} vs ${SUBSTANCES[vm.plan.titrant].name} · ${vm.plan.family} · step: ${vm.currentStep ?? 'complete'}`);

  const tbody = $('notebook-body');
  if (tbody) {
    tbody.innerHTML = vm.recordedTitres.map((t, i) => {
      const concordant = vm.concordance.concordant.includes(t);
      return `<tr class="${concordant ? 'concordant' : ''}"><td>${i + 1}</td><td>${t.toFixed(2)}</td><td>${concordant ? 'concordant' : '—'}</td></tr>`;
    }).join('');
  }
  setText('notebook-average', vm.concordance.average == null ? '—' : `${vm.concordance.average.toFixed(2)} cm3`);
  setText('notebook-result', vm.calculated ? `${vm.calculated.molDm3} mol/dm3 (${vm.calculated.gDm3} g/dm3)` : '—');

  document.querySelectorAll('[data-step]').forEach((el) => {
    const id = el.getAttribute('data-step');
    el.classList.toggle('done', vm.completedSteps.includes(id));
    el.classList.toggle('current', vm.currentStep === id);
  });
  return vm;
}

function afterAction(result) {
  const interventions = [];
  if (result?.intervention) interventions.push(result.intervention);
  if (result?.interventions) interventions.push(...result.interventions);
  interventions.filter(Boolean).forEach(showIntervention);
  render();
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
  render();
}

// --- Copilot ---
async function copilotAsk(useQuestion) {
  const vm = controller.viewModel();
  const snapshot = buildStateSnapshot(vm, { currentStep: vm.currentStep, mistakes: vm.mistakes, technique: vm.technique });
  const question = useQuestion ? ($('copilot-question')?.value ?? '') : '';
  const endpoint = $('copilot-endpoint')?.value?.trim() || DEFAULT_COPILOT_ENDPOINT;
  setText('copilot-answer', 'Thinking…');
  const result = await askCopilot({ endpoint, snapshot, question });
  setText('copilot-answer', result.answer);
  setText('copilot-source', result.source === 'worker'
    ? 'Answered by the Muse copilot Worker from the session snapshot. The deterministic rubric still grades.'
    : result.source === 'safety-gate'
      ? 'Blocked by the Section 17 safety gate before any model call.'
      : 'Answered by the local fallback tutor (Worker not configured or unreachable).');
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

async function startHandTracking() {
  const video = $('camera-video');
  if (!video) return;
  try {
    setText('hand-status', 'Starting camera…');
    const { stream, settings } = await startCamera(video, $('camera-select')?.value || undefined);
    cameraStream = stream;
    setText('cam-settings', `${settings.width ?? '?'}×${settings.height ?? '?'} @ ${settings.frameRate ?? '?'} fps (negotiated)`);
    await refreshCameras();
    setText('hand-status', 'Loading MediaPipe Hand Landmarker (first load ~18 MB total runtime, then cached)…');
    landmarker = await loadHandLandmarker();
    recognizer = createGestureRecognizer({ pinchThreshold: 0.045 / Number($('sensitivity-range')?.value ?? 1) });
    handLoopRunning = true;
    setText('hand-status', 'Hand-tracking live. Pinch to grab the flask, circle to swirl, tilt to pour, point to select. Touch always works too.');
    handLoop();
  } catch (err) {
    setText('hand-status', `Hand-tracking unavailable (${err.message}). Touch controls remain fully available.`);
  }
}

function stopHandTracking() {
  handLoopRunning = false;
  cameraStream?.getTracks().forEach((t) => t.stop());
  cameraStream = null;
  interaction = { grabbed: false, flaskTarget: null, tiltDeg: 0, swirling: false, selected: interaction.selected };
  setText('hand-status', 'Hand-tracking stopped. Touch controls active.');
  render();
}

function handLoop() {
  if (!handLoopRunning || !landmarker) return;
  const video = $('camera-video');
  const ghost = $('ghost-canvas');
  const now = performance.now();
  if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const result = landmarker.detectForVideo(video, now);
    const landmarks = result?.landmarks?.[0] ?? null;
    const handedness = result?.handedness?.[0]?.[0]?.score ?? null;
    smoothedLandmarks = landmarks ? smoothLandmarks(smoothedLandmarks, landmarks, 0.45) : null;
    const g = recognizer.update(smoothedLandmarks, now);
    for (const event of g.events) controller.handEvent(event);
    const mapped = g.handCenter ? mapToBench(g.handCenter, calibration) : null;
    interaction = {
      grabbed: g.grabbed,
      flaskTarget: g.grabbed && mapped ? flaskOffsetFromHand(mapped) : null,
      tiltDeg: g.tiltDeg,
      swirling: g.swirling,
      selected: interaction.selected,
    };
    if (g.pointing && g.fingertip) {
      const m = mapToBench(g.fingertip, calibration);
      const name = m.x < 0.45 ? 'burette' : m.y > 0.55 ? 'flask' : 'pipette';
      interaction.selected = name;
      bench3d?.setSelectedByName(name);
    }
    if (calibrating && g.handCenter) {
      calibrationSamples.push(g.handCenter);
      setText('calibration-status', `Calibrating… sweep your hand to the corners (${calibrationSamples.length} samples). Tap Finish calibration when done.`);
    }
    if (ghost) drawGhostHand(ghost.getContext('2d'), smoothedLandmarks, ghost.width, ghost.height, { grabbed: g.grabbed });
    const conf = trackingConfidence(smoothedLandmarks, handedness);
    setText('cam-confidence', `${conf.label} (${conf.score})`);
    setText('gesture-status', `Gesture: ${g.gesture}${g.grabbed ? ' · flask grabbed' : ''}${g.pouring ? ' · pouring' : ''} · swirls: ${g.swirlRotations}`);
    const luma = measureMeanLuma(video, $('luma-canvas'));
    const lighting = estimateLighting(luma);
    setText('cam-lighting', lighting.message);
    handFrames += 1;
    if (now - handFpsStart >= 1000) {
      handFps = handFrames;
      handFrames = 0;
      handFpsStart = now;
      setText('cam-fps', `${handFps} fps tracking${bench3d ? ` · ${bench3d.fps} fps 3D` : ''}`);
    }
    render();
  }
  requestAnimationFrame(handLoop);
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
        render();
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
  $('btn-finish-score')?.addEventListener('click', () => {
    renderResults(controller.results());
    render();
  });
  $('btn-export')?.addEventListener('click', () => {
    const data = controller.exportSession();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'universal-ai-laboratory-session.json';
    a.click();
    URL.revokeObjectURL(url);
    setText('export-note', 'Session JSON exported (question, titres, timeline, mistakes and rubric; hidden truth appears only in the scored results section).');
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
    recognizer = createGestureRecognizer({ pinchThreshold: 0.045 / Number(e.target.value) });
  });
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
  const indSel = $('indicator-select');
  if (indSel) indSel.value = controller.viewModel().plan.indicator;
  render();

  const container = $('bench3d-container');
  if (container) {
    bench3d = await initBench3D(container, {
      onSelect: (name) => { interaction.selected = name; setText('gesture-status', name ? `Selected: ${name}` : ''); },
      onError: () => {
        use3D = false;
        container.hidden = true;
        $('bench-canvas').hidden = false;
        setText('bench-mode', '2D canvas fallback bench (WebGL/CDN unavailable — touch controls fully active)');
        render();
      },
    });
    if (bench3d) {
      use3D = true;
      $('bench-canvas').hidden = true;
      setText('bench-mode', '3D bench (Three.js) · drag to orbit within limits · click apparatus to select');
      render();
    }
  }

  refreshCameras().catch(() => {});
  setText('copilot-answer', fallbackHint(buildStateSnapshot(controller.viewModel(), { currentStep: controller.viewModel().currentStep }), ''));
  setText('copilot-source', 'Muse copilot route configured. The local tutor answers if the Worker is unreachable.');

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

document.addEventListener('DOMContentLoaded', init);
