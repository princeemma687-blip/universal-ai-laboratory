// Universal AI Laboratory — state-aware AI copilot client + local fallback tutor.
// The deterministic engine grades; the copilot only explains and hints from a
// compact semantic-event snapshot. The hidden true concentration and raw
// camera frames/landmarks never leave the device in a snapshot.

import { safetyGate, SAFETY_REFUSAL, SUBSTANCES, INDICATORS } from './engine.js';

export function buildStateSnapshot(viewModel, extras = {}) {
  const vm = viewModel;
  const events = (vm.state?.events ?? []).slice(-12).map((e) => ({
    type: e.type,
    ...(e.stepId ? { stepId: e.stepId } : {}),
    ...(e.titreCm3 != null ? { titreCm3: e.titreCm3 } : {}),
    ...(e.deltaCm3 != null ? { deltaCm3: e.deltaCm3 } : {}),
  }));
  return {
    app: 'universal-ai-laboratory-v1',
    experiment: {
      analyte: SUBSTANCES[vm.plan.analyte]?.name,
      titrant: SUBSTANCES[vm.plan.titrant]?.name,
      titrantConcentrationMolDm3: vm.plan.titrantConcentration,
      analyteVolumeCm3: vm.plan.analyteVolumeCm3,
      indicator: INDICATORS[vm.plan.indicator]?.name,
      family: vm.plan.family,
      ratio: vm.plan.ratio,
      aim: vm.plan.aim,
    },
    session: {
      volumeAddedCm3: vm.state.volumeAddedCm3,
      buretteReadingCm3: vm.state.buretteReadingCm3,
      flaskColour: vm.state.flaskColour,
      endpointReached: vm.state.endpointReached,
      pHLearningOverlay: vm.state.pH,
      recordedTitresCm3: vm.recordedTitres,
      concordantAverageCm3: vm.concordance?.average ?? null,
      calculatedMolDm3: vm.calculated?.molDm3 ?? null,
      swirlCount: vm.swirlCount,
      completedSteps: vm.completedSteps,
      currentStep: extras.currentStep ?? null,
      mistakes: (extras.mistakes ?? []).map((m) => m.code),
      technique: extras.technique ?? null,
    },
    recentEvents: events,
  };
}

const STEP_HINTS = {
  'rinse-burette': 'Rinse the burette with the titrant itself, never water — a water rinse dilutes the titrant and inflates every titre.',
  'fill-burette': 'Fill the burette, take the funnel out, and expel the air bubble from the jet. Funnel drips and bubbles both falsify the titre.',
  pipette: 'Rinse the pipette with the analyte solution, then deliver the aliquot and let it drain naturally — do not blow out the last drop.',
  indicator: 'Add 2–3 drops of indicator. For KMnO4 add none: it is self-indicating and the first permanent pale pink is the endpoint.',
  rough: 'Run a rough titre first: add titrant fairly quickly while swirling to find roughly where the colour changes.',
  accurate: 'Near the endpoint go drop by drop, swirling continuously. The endpoint is the first permanent colour change that survives swirling.',
  read: 'Read the meniscus at eye level to 0.05 cm3. For dark KMnO4 read the top of the meniscus; for colourless solutions read the bottom.',
  concordant: 'Repeat until at least two titres agree within ±0.10 cm3. Average only the concordant titres.',
  calculate: 'Moles of titrant = concentration × titre (dm3). Divide by the stoichiometric ratio for moles of analyte, then divide by the aliquot volume (dm3).',
};

export function fallbackHint(snapshot, question = '') {
  const s = snapshot.session;
  const q = String(question ?? '').toLowerCase();

  if (/indicator/.test(q)) {
    return `Your indicator is ${snapshot.experiment.indicator}. It is suitable only if its transition range falls inside the steep pH jump at equivalence — the engine checks this for your family (${snapshot.experiment.family}). A wrong indicator changes colour at the wrong volume, which is scored as a technique error.`;
  }
  if (/concordant|average/.test(q)) {
    return s.concordantAverageCm3 != null
      ? `Your concordant average so far is ${s.concordantAverageCm3.toFixed(2)} cm3 from titres [${s.recordedTitresCm3.join(', ')}]. Only titres within ±0.10 cm3 of each other are averaged.`
      : 'Concordant titres agree within ±0.10 cm3. Record at least two titres that close together, then average only those.';
  }
  if (/calculat|concentration|moles/.test(q)) {
    const avg = s.concordantAverageCm3;
    if (avg != null) {
      return `Work it through: moles titrant = ${snapshot.experiment.titrantConcentrationMolDm3} × ${(avg / 1000).toFixed(4)} dm3. Moles analyte = moles titrant ÷ ratio (${snapshot.experiment.ratio}). Concentration = moles analyte ÷ ${(snapshot.experiment.analyteVolumeCm3 / 1000).toFixed(3)} dm3. Your notebook currently shows ${s.calculatedMolDm3 ?? '—'} mol/dm3 — the rubric grades the value you submit, not this hint.`;
    }
    return STEP_HINTS.calculate;
  }
  if (/endpoint|colour|color|pink/.test(q)) {
    return s.endpointReached
      ? `The endpoint colour is showing now (${s.flaskColour}) at ${s.volumeAddedCm3.toFixed(2)} cm3 added. If it stays after swirling, record the titre; every extra drop now is overshoot.`
      : `Endpoint not reached yet at ${s.volumeAddedCm3.toFixed(2)} cm3 (flask: ${s.flaskColour}). As the colour starts to linger after each drop, slow to single drops and swirl between them.`;
  }
  if (/swirl/.test(q)) return 'Swirl continuously while adding titrant, especially near the endpoint, so the colour change is seen at the true volume. Your swirl count this aliquot is ' + s.swirlCount + '.';
  if (/meniscus|read/.test(q)) return STEP_HINTS.read;
  if (/rinse/.test(q)) return STEP_HINTS['rinse-burette'] + ' ' + STEP_HINTS.pipette;

  // State-driven default hint (no specific question).
  if (s.mistakes?.length) {
    return `Technique note: ${s.mistakes[s.mistakes.length - 1]} was recorded this session. It stays on your rubric — correct it on the next aliquot and keep going; mistakes are explained, not erased.`;
  }
  if (s.endpointReached && !s.recordedTitresCm3.includes(s.volumeAddedCm3)) {
    return `Endpoint colour reached at ${s.volumeAddedCm3.toFixed(2)} cm3. Swirl once more to confirm it is permanent, read the meniscus at eye level, then record the titre.`;
  }
  if (s.volumeAddedCm3 > 0 && s.swirlCount === 0) {
    return 'You have started adding titrant without swirling. Swirl the flask continuously so the endpoint colour appears at the true volume.';
  }
  if (s.currentStep && STEP_HINTS[s.currentStep]) return STEP_HINTS[s.currentStep];
  return 'Work through the procedure rail in order: rinse, fill, pipette, indicator, rough titre, then accurate drop-by-drop titres until two agree within ±0.10 cm3.';
}

// Deployed copilot Worker (Cloudflare, universal-lab-ai). The local tutor
// answers whenever this route is unreachable or unconfigured.
export const DEFAULT_COPILOT_ENDPOINT = 'https://universal-lab-ai.princeemma687.workers.dev/copilot';

export async function askCopilot({ endpoint = '', snapshot, question = '', fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const gate = safetyGate(question ?? '');
  if (gate.blocked) return { answer: SAFETY_REFUSAL, source: 'safety-gate', blocked: true };

  const local = () => ({ answer: fallbackHint(snapshot, question), source: 'fallback', blocked: false });
  if (!endpoint || typeof fetchImpl !== 'function') return local();

  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ snapshot, question }),
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (timer) clearTimeout(timer);
    if (!response.ok) return local();
    const data = await response.json();
    if (data?.blocked) return { answer: SAFETY_REFUSAL, source: 'safety-gate', blocked: true };
    if (typeof data?.answer === 'string' && data.answer.trim()) {
      return { answer: data.answer.trim(), source: 'worker', blocked: false };
    }
    return local();
  } catch {
    return local();
  }
}
