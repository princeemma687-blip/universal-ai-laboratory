// Universal AI Laboratory — bench controller + procedure state machine.
// Touch and hand gestures drive the same deterministic engine events.
// The pure controller is testable in Node; DOM binding lives in app.js.
// Canvas drawing below remains as the no-WebGL fallback bench.

import {
  createSession, averageConcordantTitres, calculateConcentrationMolDm3,
  concentrationGdm3, SUBSTANCES, INDICATORS, scoreTitre, scoreConcordance,
  scoreCalculation, scoreIndicator, evaluateProcedure, titrationCurve,
  percentagePurity, waterOfCrystallisation,
} from './engine.js';

export const PRESETS = [
  {
    id: 'hcl-naoh', label: 'HCl vs NaOH (strong–strong)',
    analyte: 'sodiumHydroxide', titrant: 'hydrochloricAcid',
    titrantConcentration: 0.1, analyteVolumeCm3: 25.0, indicator: 'phenolphthalein',
    trueConcentration: 0.1, aim: 'determineConcentration',
    question: 'Determine the concentration of the sodium hydroxide solution. Pipette 25.0 cm3 into the flask and titrate against 0.100 mol/dm3 hydrochloric acid using phenolphthalein.',
  },
  {
    id: 'ethanoic-naoh', label: 'Ethanoic acid vs NaOH (weak acid–strong base)',
    analyte: 'ethanoicAcid', titrant: 'sodiumHydroxide',
    titrantConcentration: 0.1, analyteVolumeCm3: 25.0, indicator: 'phenolphthalein',
    trueConcentration: 0.085, aim: 'determineConcentration',
    question: 'Determine the concentration of ethanoic acid using 0.100 mol/dm3 sodium hydroxide. Pipette 25.0 cm3 of the acid and use phenolphthalein.',
  },
  {
    id: 'hcl-nh3', label: 'HCl vs ammonia (strong acid–weak base)',
    analyte: 'ammonia', titrant: 'hydrochloricAcid',
    titrantConcentration: 0.1, analyteVolumeCm3: 25.0, indicator: 'methylOrange',
    trueConcentration: 0.1, aim: 'determineConcentration',
    question: 'Determine the concentration of ammonia solution using 0.100 mol/dm3 hydrochloric acid with methyl orange.',
  },
  {
    id: 'carbonate-hcl', label: 'Na2CO3 vs HCl (carbonate, 2H+)',
    analyte: 'sodiumCarbonate', titrant: 'hydrochloricAcid',
    titrantConcentration: 0.1, analyteVolumeCm3: 25.0, indicator: 'methylOrange',
    trueConcentration: 0.05, aim: 'determineConcentration',
    question: 'Determine the concentration of sodium carbonate solution using 0.100 mol/dm3 hydrochloric acid and methyl orange. Remember carbonate takes 2H+.',
  },
  {
    id: 'kmno4-oxalic', label: 'KMnO4 vs oxalic acid (redox, self-indicating)',
    analyte: 'oxalicAcid', titrant: 'potassiumPermanganate',
    titrantConcentration: 0.02, analyteVolumeCm3: 25.0, indicator: 'none',
    trueConcentration: 0.05, aim: 'determineConcentration',
    question: 'Determine the concentration of oxalic acid using 0.0200 mol/dm3 potassium permanganate. Warm acid condition applies (virtual, with safety note). No indicator: KMnO4 is self-indicating.',
  },
  {
    id: 'dichromate-fe', label: 'K2Cr2O7 vs Fe2+ (redox)',
    analyte: 'ironII', titrant: 'potassiumDichromate',
    titrantConcentration: 0.0167, analyteVolumeCm3: 25.0, indicator: 'diphenylamine',
    trueConcentration: 0.1, aim: 'determineConcentration',
    question: 'Determine the concentration of iron(II) solution using 0.0167 mol/dm3 potassium dichromate with diphenylamine indicator.',
  },
  {
    id: 'h2so4-naoh', label: 'H2SO4 vs NaOH (diprotic, 1:2 ratio)',
    analyte: 'sodiumHydroxide', titrant: 'sulfuricAcid',
    titrantConcentration: 0.05, analyteVolumeCm3: 25.0, indicator: 'phenolphthalein',
    trueConcentration: 0.1, aim: 'determineConcentration',
    question: 'Determine the concentration of sodium hydroxide using 0.0500 mol/dm3 sulfuric acid. Mind the 1:2 ratio: one H2SO4 neutralises two NaOH.',
  },
  {
    id: 'kmno4-fe', label: 'KMnO4 vs Fe2+ (redox 1:5)',
    analyte: 'ironII', titrant: 'potassiumPermanganate',
    titrantConcentration: 0.02, analyteVolumeCm3: 25.0, indicator: 'none',
    trueConcentration: 0.1, aim: 'determineConcentration',
    question: 'Determine the concentration of iron(II) solution using 0.0200 mol/dm3 potassium permanganate. MnO4- + 5Fe2+ → Mn2+ + 5Fe3+.',
  },
  {
    id: 'oxalic-naoh', label: 'Oxalic acid vs NaOH (diprotic weak acid)',
    analyte: 'oxalicAcid', titrant: 'sodiumHydroxide',
    titrantConcentration: 0.1, analyteVolumeCm3: 25.0, indicator: 'phenolphthalein',
    trueConcentration: 0.05, aim: 'determineConcentration',
    question: 'Determine the concentration of oxalic acid using 0.100 mol/dm3 sodium hydroxide and phenolphthalein. Oxalic acid is diprotic.',
  },
  {
    id: 'koh-hcl', label: 'KOH vs HCl (strong–strong, 20 cm3 pipette)',
    analyte: 'potassiumHydroxide', titrant: 'hydrochloricAcid',
    titrantConcentration: 0.1, analyteVolumeCm3: 20.0, indicator: 'methylOrange',
    trueConcentration: 0.12, aim: 'determineConcentration',
    question: 'Pipette 20.0 cm3 of potassium hydroxide solution and determine its concentration using 0.100 mol/dm3 hydrochloric acid with methyl orange.',
  },
];

export const PROCEDURE_STEPS = [
  { id: 'rinse-burette', label: 'Rinse burette with titrant (not water)' },
  { id: 'fill-burette', label: 'Fill burette, remove funnel, expel air bubble' },
  { id: 'pipette', label: 'Pipette aliquot (rinse pipette with analyte)' },
  { id: 'indicator', label: 'Add indicator (none for KMnO4)' },
  { id: 'rough', label: 'Rough titre' },
  { id: 'accurate', label: 'Accurate titres: drop-by-drop near endpoint, swirl continuously' },
  { id: 'read', label: 'Read meniscus at eye level to 0.05 cm3 (top of meniscus for KMnO4)' },
  { id: 'concordant', label: 'Repeat until titres are concordant within ±0.10 cm3' },
  { id: 'calculate', label: 'Average concordant titres and calculate with units' },
];

const MISTAKE_CONSEQUENCES = {
  'burette-water-rinse': 'Water left in the burette dilutes the titrant, so every titre reads high and the calculated concentration comes out wrong.',
  'funnel-left-in': 'Drips falling from a funnel left in the burette add unmeasured titrant, falsifying the titre.',
  'air-bubble': 'When the bubble is expelled mid-titration it counts as delivered titrant, inflating the titre.',
  'pipette-water-rinse': 'Water in the pipette dilutes the aliquot, so the flask contains fewer moles than the pipette volume claims.',
  'kmno4-indicator': 'KMnO4 is its own indicator; an added indicator masks the first permanent pale pink endpoint.',
  'kmno4-meniscus': 'The dark KMnO4 meniscus cannot be read at the bottom; WAEC reads the top, or every reading is offset.',
  'swirl-gap': 'Without swirling, local excess titrant changes colour early in one spot and the true endpoint is missed.',
  'wrong-indicator': 'This indicator changes colour outside the equivalence pH jump, so the colour endpoint does not match the true equivalence volume.',
  'reading-precision': 'Readings must be taken at eye level to the nearest 0.05 cm3; a coarse reading caps the accuracy of the whole determination.',
  overshoot: 'Titrant added past the endpoint cannot be taken back; the titre is too large and the aliquot must be repeated.',
};

export function createBenchController(preset = PRESETS[0]) {
  let session = createSession({ ...preset });
  if (!session.valid) throw new Error(`Preset failed validation: ${(session.errors ?? []).join(' ')}`);
  let currentPreset = preset;
  let currentInput = { ...preset };
  const recordedTitres = [];
  const completedSteps = new Set();
  const mistakes = []; // {code, feedback, consequence, atVolumeCm3}
  const additions = []; // {deltaCm3, volumeAfterCm3, swirlAgeMs}
  const swirlStamps = []; // {volumeCm3, atMs}
  let swirlCount = 0;
  let lastSwirlMs = null;
  let indicatorUsed = preset.indicator;
  let readingSubmission = null;
  let calculationSubmission = null;
  let roughDone = false;
  let scored = false;

  function nowMs() { return Date.now(); }

  function recordMistake(code, feedback) {
    if (mistakes.some((m) => m.code === code && m.atVolumeCm3 === session.getState().volumeAddedCm3)) return null;
    const mistake = {
      code, feedback,
      consequence: MISTAKE_CONSEQUENCES[code] ?? feedback,
      atVolumeCm3: session.getState().volumeAddedCm3,
    };
    mistakes.push(mistake);
    session.recordEvent({ type: 'mistake_recorded', code });
    return mistake;
  }

  function currentStep() {
    for (const step of PROCEDURE_STEPS) {
      if (!completedSteps.has(step.id)) return step.id;
    }
    return null;
  }

  function techniqueMetrics() {
    const vEq = session.equivalenceTitreForScoring();
    const nearEndpointAdditions = additions.filter((a) => a.volumeAfterCm3 > vEq - 2 && a.volumeAfterCm3 <= vEq + 1);
    const swirledNear = nearEndpointAdditions.filter((a) => a.swirlAgeMs != null && a.swirlAgeMs <= 4000).length;
    const swirlContinuity = nearEndpointAdditions.length === 0 ? null : swirledNear / nearEndpointAdditions.length;
    const lastTitre = recordedTitres[recordedTitres.length - 1] ?? null;
    const overshootCm3 = lastTitre == null ? null : Math.max(0, Number((lastTitre - vEq).toFixed(2)));
    return { swirlContinuity, nearEndpointAdditions: nearEndpointAdditions.length, overshootCm3, additions: additions.length, swirlCount };
  }

  function viewModel() {
    const s = session.getState();
    const conc = averageConcordantTitres(recordedTitres);
    let calculated = null;
    if (conc.average != null) {
      const mol = calculateConcentrationMolDm3({
        titreCm3: conc.average,
        titrantConcentration: session.plan.titrantConcentration,
        analyteVolumeCm3: session.plan.analyteVolumeCm3,
        ratio: session.plan.ratio,
      });
      calculated = {
        molDm3: Number(mol.toFixed(4)),
        gDm3: Number(concentrationGdm3(mol, SUBSTANCES[session.plan.analyte].molarMass).toFixed(2)),
      };
    }
    return {
      preset: currentPreset,
      plan: session.plan,
      state: s,
      buretteLevelFraction: s.buretteRemainingCm3 / 50,
      flaskFillFraction: Math.min(1, s.flaskVolumeCm3 / 120),
      recordedTitres: [...recordedTitres],
      concordance: conc,
      calculated,
      completedSteps: [...completedSteps],
      currentStep: currentStep(),
      swirlCount,
      mistakes: [...mistakes],
      indicatorUsed,
      roughDone,
      technique: techniqueMetrics(),
      timeline: s.events.map((e, i) => ({ index: i, ...e })),
    };
  }

  function addTitrant(delta, source = 'touch') {
    session.addTitrant(delta);
    const s = session.getState();
    additions.push({
      deltaCm3: delta, volumeAfterCm3: s.volumeAddedCm3, source,
      swirlAgeMs: lastSwirlMs == null ? null : nowMs() - lastSwirlMs,
    });
    session.recordEvent({ type: 'titrant_added_ui', source, deltaCm3: delta });
    return viewModel();
  }

  function doSwirl(source = 'touch') {
    swirlCount += 1;
    lastSwirlMs = nowMs();
    swirlStamps.push({ volumeCm3: session.getState().volumeAddedCm3, atMs: lastSwirlMs, source });
    session.recordEvent({ type: 'flask_swirled', source });
    return viewModel();
  }

  function results() {
    const vm = viewModel();
    const vEq = session.equivalenceTitreForScoring();
    const trueConc = session.trueConcentrationForScoring();
    const indicatorScore = scoreIndicator(
      { ...session.plan, analyteConcentrationForScoring: trueConc }, indicatorUsed,
    );
    const procedureEval = evaluateProcedure(session.getState().events, session.plan.family);
    // Merge controller-recorded mistakes into the procedure picture.
    const procedureScoreValue = Math.max(0, Math.min(procedureEval.score, 1 - mistakes.length * 0.15));
    const titreScore = vm.concordance.average == null ? { score: 0, max: 1, feedback: 'No concordant titre recorded.' }
      : scoreTitre(vm.concordance.average, vEq);
    const concordanceScore = calculationSubmission?.averageCm3 == null
      ? (vm.concordance.isConcordant ? { score: 1, max: 1, feedback: 'Concordant titres obtained.' } : { score: 0.3, max: 1, feedback: 'At least two concordant titres (±0.10 cm3) are needed.' })
      : scoreConcordance(recordedTitres, calculationSubmission.averageCm3);
    const technique = techniqueMetrics();
    let techniqueScore = 1;
    const techniqueNotes = [];
    if (technique.swirlContinuity != null && technique.swirlContinuity < 0.7) {
      techniqueScore -= 0.3;
      techniqueNotes.push('Swirling lapsed near the endpoint; swirl continuously as the colour begins to linger.');
    }
    if (technique.overshootCm3 != null && technique.overshootCm3 > 0.3) {
      techniqueScore -= 0.3;
      techniqueNotes.push(`Overshoot of ${technique.overshootCm3.toFixed(2)} cm3 past equivalence; finish with single drops.`);
    }
    if (readingSubmission && !readingSubmission.precise) {
      techniqueScore -= 0.2;
      techniqueNotes.push('Meniscus reading was not to 0.05 cm3 precision.');
    }
    techniqueScore = Math.max(0, techniqueScore);
    const calcScore = calculationSubmission?.concentrationMolDm3 == null || vm.concordance.average == null
      ? { score: 0, max: 1, feedback: 'Submit your calculated concentration to be marked.' }
      : scoreCalculation({
        studentConcentration: calculationSubmission.concentrationMolDm3,
        titreCm3: vm.concordance.average,
        titrantConcentration: session.plan.titrantConcentration,
        analyteVolumeCm3: session.plan.analyteVolumeCm3, ratio: session.plan.ratio,
      });
    const accuracyScore = vm.calculated == null ? { score: 0, max: 1, feedback: 'No result calculated yet.' }
      : (() => {
        const rel = Math.abs(vm.calculated.molDm3 - trueConc) / trueConc;
        return {
          score: rel <= 0.01 ? 1 : rel <= 0.03 ? 0.7 : rel <= 0.08 ? 0.4 : 0.1, max: 1,
          feedback: `Your result ${vm.calculated.molDm3} mol/dm3 vs true ${trueConc} mol/dm3 (${(rel * 100).toFixed(2)}% error).`,
        };
      })();

    const rubric = [
      { id: 'indicator', label: 'Indicator choice', ...indicatorScore },
      { id: 'procedure', label: 'Procedure', score: procedureScoreValue, max: 1, feedback: mistakes.length ? mistakes.map((m) => m.feedback).join(' ') : 'Procedure followed without recorded errors.' },
      { id: 'titre', label: 'Titre accuracy', ...titreScore },
      { id: 'concordance', label: 'Concordance & averaging', ...concordanceScore },
      { id: 'technique', label: 'Technique (swirl, overshoot, reading)', score: techniqueScore, max: 1, feedback: techniqueNotes.join(' ') || 'Swirl continuity, endpoint control and reading precision all sound.' },
      { id: 'calculation', label: 'Calculation', ...calcScore },
      { id: 'accuracy', label: 'Result accuracy', ...accuracyScore },
    ];
    const total = rubric.reduce((sum, r) => sum + r.score, 0);
    const totalPercent = Math.round((total / rubric.length) * 100);
    const grade = totalPercent >= 85 ? 'Distinction standard' : totalPercent >= 70 ? 'Merit standard' : totalPercent >= 50 ? 'Pass standard' : 'Below pass — repeat the practical';

    const avg = vm.concordance.average;
    const walkthrough = avg == null ? ['Record concordant titres first; the calculation walkthrough appears here.'] : [
      `Average concordant titre = ${avg.toFixed(2)} cm3 = ${(avg / 1000).toFixed(4)} dm3.`,
      `Moles of titrant = ${session.plan.titrantConcentration} mol/dm3 × ${(avg / 1000).toFixed(4)} dm3 = ${(session.plan.titrantConcentration * avg / 1000).toExponential(3)} mol.`,
      `Moles of analyte = moles titrant ÷ ratio (${session.plan.ratio}) = ${(session.plan.titrantConcentration * avg / 1000 / session.plan.ratio).toExponential(3)} mol.`,
      `Concentration = moles ÷ aliquot (${(session.plan.analyteVolumeCm3 / 1000).toFixed(3)} dm3) = ${vm.calculated?.molDm3} mol/dm3 = ${vm.calculated?.gDm3} g/dm3.`,
      `True concentration (revealed at scoring): ${trueConc} mol/dm3.`,
    ];

    scored = true;
    return {
      rubric, totalPercent, grade, walkthrough,
      trueConcentration: trueConc, equivalenceTitreCm3: vEq,
      calculated: vm.calculated, concordance: vm.concordance,
      mistakes: [...mistakes], technique,
    };
  }

  return {
    viewModel,
    results,
    get scored() { return scored; },
    loadPreset(next) {
      const created = createSession({ ...next });
      if (!created.valid) return { ok: false, errors: created.errors ?? [] };
      session = created;
      currentPreset = next;
      currentInput = { ...next };
      recordedTitres.length = 0;
      completedSteps.clear();
      mistakes.length = 0;
      additions.length = 0;
      swirlStamps.length = 0;
      swirlCount = 0; lastSwirlMs = null;
      indicatorUsed = next.indicator;
      readingSubmission = null; calculationSubmission = null;
      roughDone = false; scored = false;
      return { ok: true, view: viewModel() };
    },
    // --- Procedure actions (mistakes are recorded, never erased) ---
    chooseBuretteRinse(choice) {
      if (choice === 'water') {
        session.recordEvent({ type: 'burette_rinsed_with_water' });
        const m = recordMistake('burette-water-rinse', 'Burette rinsed with water instead of titrant.');
        completedSteps.add('rinse-burette');
        return { view: viewModel(), intervention: m };
      }
      session.recordEvent({ type: 'burette_rinsed_with_titrant' });
      completedSteps.add('rinse-burette');
      return { view: viewModel(), intervention: null };
    },
    fillBurette({ funnelRemoved = true, bubbleExpelled = true } = {}) {
      const interventions = [];
      if (!funnelRemoved) {
        session.recordEvent({ type: 'funnel_left_in' });
        interventions.push(recordMistake('funnel-left-in', 'Funnel left in the burette.'));
      }
      if (!bubbleExpelled) {
        session.recordEvent({ type: 'air_bubble_not_expelled' });
        interventions.push(recordMistake('air-bubble', 'Air bubble not expelled from the jet.'));
      }
      session.recordEvent({ type: 'burette_filled' });
      completedSteps.add('fill-burette');
      return { view: viewModel(), interventions: interventions.filter(Boolean) };
    },
    choosePipetteRinse(choice) {
      if (choice === 'water') {
        session.recordEvent({ type: 'pipette_rinsed_with_water' });
        const m = recordMistake('pipette-water-rinse', 'Pipette rinsed with water instead of analyte.');
        completedSteps.add('pipette');
        return { view: viewModel(), intervention: m };
      }
      session.recordEvent({ type: 'pipette_rinsed_with_analyte' });
      completedSteps.add('pipette');
      return { view: viewModel(), intervention: null };
    },
    addIndicator(indicatorId) {
      indicatorUsed = indicatorId;
      session.recordEvent({ type: 'indicator_added', indicator: indicatorId });
      const check = scoreIndicator({ ...session.plan, analyteConcentrationForScoring: session.trueConcentrationForScoring() }, indicatorId);
      let intervention = null;
      if (!check.suitable) {
        intervention = recordMistake(
          session.plan.family === 'permanganateRedox' ? 'kmno4-indicator' : 'wrong-indicator',
          check.feedback,
        );
      }
      completedSteps.add('indicator');
      return { view: viewModel(), intervention, suitable: check.suitable };
    },
    markRoughDone() {
      roughDone = true;
      completedSteps.add('rough');
      session.recordEvent({ type: 'rough_titre_done' });
      return viewModel();
    },
    submitReading(readingCm3, { meniscusRule = 'bottom' } = {}) {
      const actual = session.getState().buretteReadingCm3;
      const precise = Math.abs(readingCm3 * 20 - Math.round(readingCm3 * 20)) < 1e-6; // nearest 0.05
      const error = Number((readingCm3 - actual).toFixed(2));
      readingSubmission = { readingCm3, actual, error, precise, meniscusRule };
      session.recordEvent({ type: 'meniscus_read', readingCm3, meniscusRule });
      const interventions = [];
      if (session.plan.family === 'permanganateRedox' && meniscusRule === 'bottom') {
        session.recordEvent({ type: 'meniscus_read_bottom' });
        interventions.push(recordMistake('kmno4-meniscus', 'KMnO4 read at the bottom of the meniscus.'));
      }
      if (!precise) interventions.push(recordMistake('reading-precision', 'Reading not taken to the nearest 0.05 cm3.'));
      completedSteps.add('read');
      return { view: viewModel(), reading: readingSubmission, interventions: interventions.filter(Boolean) };
    },
    submitCalculation({ averageCm3, concentrationMolDm3 }) {
      calculationSubmission = { averageCm3, concentrationMolDm3 };
      session.recordEvent({ type: 'calculation_submitted', averageCm3, concentrationMolDm3 });
      completedSteps.add('calculate');
      if (averageConcordantTitres(recordedTitres).isConcordant) completedSteps.add('concordant');
      return viewModel();
    },
    // --- Bench actions (touch and hand emit identical events) ---
    streamTick(source = 'touch') { return addTitrant(0.5, source); },
    drop(source = 'touch') { return addTitrant(0.1, source); },
    singleDrop(source = 'touch') { return addTitrant(0.05, source); },
    swirl(source = 'touch') { return doSwirl(source); },
    handEvent(event) {
      // Map gesture-recognizer events onto bench actions.
      if (!event) return viewModel();
      if (event.type === 'flask_swirled') return doSwirl('hand');
      if (event.type === 'flask_grabbed') { session.recordEvent({ type: 'flask_grabbed', source: 'hand' }); return viewModel(); }
      if (event.type === 'flask_released') { session.recordEvent({ type: 'flask_released', source: 'hand' }); return viewModel(); }
      if (event.type === 'flask_tilted_pour') {
        session.recordEvent({ type: 'flask_tilted_pour', source: 'hand', tiltDeg: event.tiltDeg });
        if (!completedSteps.has('pipette')) completedSteps.add('pipette');
        return viewModel();
      }
      if (event.type === 'point_select') { session.recordEvent({ type: 'apparatus_selected', source: 'hand', at: event.at }); return viewModel(); }
      return viewModel();
    },
    completeStep(stepId) { completedSteps.add(stepId); session.recordEvent({ type: 'procedure_step_completed', stepId }); return viewModel(); },
    recordTitre() {
      const s = session.getState();
      recordedTitres.push(s.volumeAddedCm3);
      session.recordEvent({ type: 'titre_recorded', titreCm3: s.volumeAddedCm3 });
      if (!roughDone) { roughDone = true; completedSteps.add('rough'); }
      else completedSteps.add('accurate');
      if (averageConcordantTitres(recordedTitres).isConcordant) completedSteps.add('concordant');
      const overshoot = s.volumeAddedCm3 - session.equivalenceTitreForScoring();
      const intervention = overshoot > 0.3
        ? recordMistake('overshoot', `Titre overshot equivalence by ${overshoot.toFixed(2)} cm3.`) : null;
      const vm = viewModel();
      vm.intervention = intervention;
      return vm;
    },
    resetAliquot() {
      session.resetAliquot();
      additions.length = 0;
      swirlCount = 0;
      lastSwirlMs = null;
      return viewModel();
    },
    phCurve() {
      if (session.plan.family.includes('Redox')) return { valid: false, redox: true, curve: [] };
      return titrationCurve({ ...currentInput }, 61);
    },
    score(studentAverageCm3, studentConcentration) {
      // Back-compatible D1 scoring summary.
      const vm = viewModel();
      const titreScore = vm.concordance.average == null
        ? null : scoreTitre(vm.concordance.average, session.equivalenceTitreForScoring());
      const concordanceScore = studentAverageCm3 == null ? null : scoreConcordance(recordedTitres, studentAverageCm3);
      const calcScore = studentConcentration == null || vm.concordance.average == null ? null : scoreCalculation({
        studentConcentration, titreCm3: vm.concordance.average,
        titrantConcentration: session.plan.titrantConcentration,
        analyteVolumeCm3: session.plan.analyteVolumeCm3, ratio: session.plan.ratio,
      });
      return { titreScore, concordanceScore, calcScore, trueConcentration: session.trueConcentrationForScoring() };
    },
    // --- Persistence (reload-mid-titration restore; device-local only) ---
    snapshot() {
      const s = session.getState();
      return {
        kind: 'ual-bench-snapshot', version: 1, savedAt: new Date().toISOString(),
        input: { ...currentInput },
        preset: { id: currentPreset.id ?? 'custom', label: currentPreset.label ?? 'Custom question', question: currentPreset.question ?? null },
        recordedTitres: [...recordedTitres],
        completedSteps: [...completedSteps],
        mistakes: mistakes.map((m) => ({ ...m })),
        additions: additions.map((a) => ({ ...a })),
        swirlStamps: swirlStamps.map((a) => ({ ...a })),
        swirlCount, lastSwirlMs, indicatorUsed,
        readingSubmission: readingSubmission ? { ...readingSubmission } : null,
        calculationSubmission: calculationSubmission ? { ...calculationSubmission } : null,
        roughDone, scored,
        sessionState: { volumeAddedCm3: s.volumeAddedCm3, refillCount: s.refillCount, events: s.events },
      };
    },
    restore(snap) {
      if (!snap || snap.kind !== 'ual-bench-snapshot' || !snap.input) return { ok: false, errors: ['Not a Universal AI Laboratory snapshot.'] };
      const created = createSession({ ...snap.input });
      if (!created.valid) return { ok: false, errors: created.errors ?? ['Snapshot question failed validation.'] };
      session = created;
      currentPreset = { ...snap.input, id: snap.preset?.id ?? 'custom', label: snap.preset?.label ?? 'Restored session', question: snap.preset?.question ?? undefined };
      currentInput = { ...snap.input };
      recordedTitres.length = 0; recordedTitres.push(...(snap.recordedTitres ?? []));
      completedSteps.clear(); (snap.completedSteps ?? []).forEach((s) => completedSteps.add(s));
      mistakes.length = 0; mistakes.push(...(snap.mistakes ?? []));
      additions.length = 0; additions.push(...(snap.additions ?? []));
      swirlStamps.length = 0; swirlStamps.push(...(snap.swirlStamps ?? []));
      swirlCount = snap.swirlCount ?? 0; lastSwirlMs = snap.lastSwirlMs ?? null;
      indicatorUsed = snap.indicatorUsed ?? snap.input.indicator;
      readingSubmission = snap.readingSubmission ?? null;
      calculationSubmission = snap.calculationSubmission ?? null;
      roughDone = Boolean(snap.roughDone); scored = Boolean(snap.scored);
      session.restoreState(snap.sessionState);
      return { ok: true, view: viewModel() };
    },
    exportSession() {
      const vm = viewModel();
      const res = scored ? results() : null;
      return {
        app: 'universal-ai-laboratory', version: '1.0.5', exportedAt: new Date().toISOString(),
        question: {
          presetId: currentPreset.id ?? 'custom',
          analyte: session.plan.analyte, titrant: session.plan.titrant,
          titrantConcentrationMolDm3: session.plan.titrantConcentration,
          analyteVolumeCm3: session.plan.analyteVolumeCm3,
          indicator: session.plan.indicator, family: session.plan.family, ratio: session.plan.ratio,
          aim: session.plan.aim,
        },
        titresCm3: [...recordedTitres],
        concordance: vm.concordance,
        calculated: vm.calculated,
        mistakes: [...mistakes],
        timeline: vm.timeline,
        results: res ? {
          totalPercent: res.totalPercent, grade: res.grade,
          rubric: res.rubric.map((r) => ({ id: r.id, score: r.score, max: r.max, feedback: r.feedback })),
          trueConcentrationRevealedAtScoring: res.trueConcentration,
        } : null,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Canvas fallback bench (used when WebGL/Three.js is unavailable).
// ---------------------------------------------------------------------------
export function drawBench(ctx, vm, width, height, theme = 'dark', flaskOffset = { x: 0, y: 0 }) {
  const pal = theme === 'light'
    ? { benchTop: '#d7e6f2', stand: '#5b7d9c', line: '#2c5f7c', text: '#10233b' }
    : { benchTop: '#10233d', stand: '#8fb8d8', line: '#cfe8ff', text: '#e8f4ff' };
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = pal.benchTop;
  ctx.fillRect(0, height * 0.82, width, height * 0.18);
  ctx.fillStyle = pal.stand;
  ctx.fillRect(width * 0.30, height * 0.08, 6, height * 0.74);
  ctx.fillRect(width * 0.20, height * 0.80, width * 0.22, 8);
  const bx = width * 0.36;
  const by = height * 0.06;
  const bw = 26;
  const bh = height * 0.52;
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = 2;
  ctx.strokeRect(bx, by, bw, bh);
  const levelH = bh * vm.buretteLevelFraction;
  ctx.fillStyle = vm.plan.titrant === 'potassiumPermanganate' ? 'rgba(150,40,200,0.85)' : 'rgba(120,200,255,0.55)';
  ctx.fillRect(bx + 2, by + (bh - levelH), bw - 4, levelH);
  ctx.fillStyle = pal.line;
  ctx.font = '10px monospace';
  for (let i = 0; i <= 10; i += 1) {
    const y = by + (bh * i) / 10;
    ctx.fillRect(bx + bw, y, i % 5 === 0 ? 12 : 7, 1);
    if (i % 5 === 0) ctx.fillText(String(i * 5), bx + bw + 15, y + 3);
  }
  ctx.fillRect(bx + bw / 2 - 2, by + bh, 4, 18);
  const fx = width * (0.30 + (flaskOffset.x ?? 0));
  const fy = height * (0.60 + (flaskOffset.y ?? 0));
  const fw = width * 0.22;
  const fh = height * 0.20;
  ctx.strokeStyle = pal.line;
  ctx.beginPath();
  ctx.moveTo(fx + fw * 0.42, fy);
  ctx.lineTo(fx + fw * 0.58, fy);
  ctx.lineTo(fx + fw * 0.58, fy + fh * 0.25);
  ctx.lineTo(fx + fw, fy + fh);
  ctx.lineTo(fx, fy + fh);
  ctx.lineTo(fx + fw * 0.42, fy + fh * 0.25);
  ctx.closePath();
  ctx.stroke();
  ctx.save();
  ctx.clip();
  const fillH = fh * vm.flaskFillFraction;
  ctx.fillStyle = vm.state.flaskCss;
  ctx.fillRect(fx, fy + fh - fillH, fw, fillH);
  ctx.restore();
  ctx.fillStyle = pal.text;
  ctx.font = '13px sans-serif';
  ctx.fillText('Burette (50 cm3)', bx - 8, by - 6);
  ctx.fillText('Conical flask', fx + 6, fy + fh + 18);
  ctx.fillText(`Added: ${vm.state.volumeAddedCm3.toFixed(2)} cm3`, width * 0.62, height * 0.16);
  ctx.fillText(`Flask: ${vm.state.flaskColour}`, width * 0.62, height * 0.24);
  if (vm.state.pH != null) ctx.fillText(`Learning overlay pH: ${vm.state.pH.toFixed(2)}`, width * 0.62, height * 0.32);
  ctx.fillText(vm.state.endpointReached ? 'Endpoint colour reached' : 'Endpoint not yet reached', width * 0.62, height * 0.40);
  ctx.strokeRect(width * 0.62, height * 0.46, 120, 70);
  ctx.fillStyle = pal.line;
  ctx.font = '11px sans-serif';
  ctx.fillText('Meniscus zoom', width * 0.62 + 6, height * 0.46 + 14);
  ctx.beginPath();
  ctx.arc(width * 0.62 + 60, height * 0.46 + 44, 34, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  ctx.fillText(`Read: ${vm.state.buretteReadingCm3.toFixed(2)} cm3`, width * 0.62 + 18, height * 0.46 + 64);
}

// Legacy D1 DOM binding retained for the canvas fallback path; the full V1
// entry point is app.js. Not auto-run.
export function initBench(doc = globalThis.document) {
  if (!doc) return null;
  const canvas = doc.getElementById('bench-canvas');
  const controller = createBenchController(PRESETS[0]);
  const ctx = canvas?.getContext('2d');
  function render() {
    const vm = controller.viewModel();
    if (ctx && canvas) drawBench(ctx, vm, canvas.width, canvas.height);
    const set = (id, text) => { const el = doc.getElementById(id); if (el) el.textContent = text; };
    set('readout-volume', `${vm.state.volumeAddedCm3.toFixed(2)} cm3`);
    set('readout-colour', vm.state.flaskColour);
    set('readout-endpoint', vm.state.endpointReached ? 'Endpoint colour reached' : 'Not yet');
    set('readout-ph', vm.state.pH == null ? '— (redox)' : vm.state.pH.toFixed(2));
    const tbody = doc.getElementById('notebook-body');
    if (tbody) tbody.innerHTML = vm.recordedTitres.map((t, i) => `<tr><td>${i + 1}</td><td>${t.toFixed(2)}</td></tr>`).join('');
    set('notebook-average', vm.concordance.average == null ? '—' : `${vm.concordance.average.toFixed(2)} cm3`);
    set('notebook-result', vm.calculated ? `${vm.calculated.molDm3} mol/dm3 (${vm.calculated.gDm3} g/dm3)` : '—');
    doc.querySelectorAll('[data-step]').forEach((el) => {
      el.classList.toggle('done', vm.completedSteps.includes(el.getAttribute('data-step')));
    });
    return vm;
  }
  const bind = (id, fn) => doc.getElementById(id)?.addEventListener('click', () => { fn(); render(); });
  bind('btn-stream', () => controller.streamTick());
  bind('btn-drop', () => controller.drop());
  bind('btn-single-drop', () => controller.singleDrop());
  bind('btn-swirl', () => controller.swirl());
  bind('btn-record', () => { controller.recordTitre(); });
  bind('btn-reset', () => controller.resetAliquot());
  doc.getElementById('preset-select')?.addEventListener('change', (e) => {
    const next = PRESETS.find((p) => p.id === e.target.value);
    if (next) { controller.loadPreset(next); render(); }
  });
  doc.querySelectorAll('[data-step]').forEach((el) => {
    el.addEventListener('click', () => { controller.completeStep(el.getAttribute('data-step')); render(); });
  });
  render();
  return controller;
}
