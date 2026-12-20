import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBenchController, PRESETS } from '../src/bench.js';
import { parseQuestion, buildSessionInput } from '../src/parser.js';
import { meniscusRule, flaskLiquidScale, cssToRgb } from '../src/bench3d.js';
import { estimateLighting, trackingConfidence, createCalibration, mapToBench, flaskOffsetFromHand, MEDIAPIPE_URLS, mediaPipeUrlCandidates } from '../src/handtracking.js';

function titrateTo(bench, targetCm3) {
  let guard = 0;
  while (bench.viewModel().state.volumeAddedCm3 < targetCm3 - 0.001 && guard < 400) {
    const remaining = targetCm3 - bench.viewModel().state.volumeAddedCm3;
    if (remaining > 0.55) bench.streamTick();
    else if (remaining > 0.12) bench.drop();
    else bench.singleDrop();
    bench.swirl();
    guard += 1;
  }
}

test('procedure: preset bank has at least 8 WAEC-style questions, all load', () => {
  assert.ok(PRESETS.length >= 8, `expected >=8 presets, got ${PRESETS.length}`);
  const bench = createBenchController(PRESETS[0]);
  for (const preset of PRESETS) {
    assert.equal(bench.loadPreset(preset).ok, true, preset.id);
    assert.ok(preset.question?.length > 20, `${preset.id} carries question text`);
  }
});

test('procedure: clean end-to-end run scores distinction standard', () => {
  const bench = createBenchController(PRESETS.find((p) => p.id === 'ethanoic-naoh'));
  bench.chooseBuretteRinse('titrant');
  bench.fillBurette({ funnelRemoved: true, bubbleExpelled: true });
  bench.choosePipetteRinse('analyte');
  const ind = bench.addIndicator('phenolphthalein');
  assert.equal(ind.suitable, true);
  titrateTo(bench, 22.0); // rough titre past endpoint
  bench.recordTitre();
  bench.resetAliquot();
  titrateTo(bench, 21.30);
  bench.submitReading(21.30, { meniscusRule: 'bottom' });
  bench.recordTitre();
  bench.resetAliquot();
  titrateTo(bench, 21.25);
  bench.recordTitre();
  const vm = bench.viewModel();
  assert.equal(vm.concordance.isConcordant, true);
  bench.submitCalculation({ averageCm3: vm.concordance.average, concentrationMolDm3: vm.calculated.molDm3 });
  const res = bench.results();
  assert.ok(res.totalPercent >= 85, `expected distinction, got ${res.totalPercent}%`);
  assert.equal(res.trueConcentration, 0.085);
  assert.ok(res.walkthrough.some((l) => /True concentration/.test(l)));
});

test('procedure: mistakes intervene, stay recorded, and lower the rubric', () => {
  const bench = createBenchController(PRESETS.find((p) => p.id === 'kmno4-oxalic'));
  const rinse = bench.chooseBuretteRinse('water');
  assert.ok(rinse.intervention, 'water rinse must intervene');
  assert.match(rinse.intervention.consequence, /dilutes/);
  const fill = bench.fillBurette({ funnelRemoved: false, bubbleExpelled: false });
  assert.equal(fill.interventions.length, 2);
  const ind = bench.addIndicator('phenolphthalein');
  assert.equal(ind.suitable, false);
  assert.ok(ind.intervention);
  titrateTo(bench, 25.0);
  const reading = bench.submitReading(25.03, { meniscusRule: 'bottom' });
  assert.ok(reading.interventions.length >= 1, 'KMnO4 bottom-meniscus read must intervene');
  bench.recordTitre();
  const res = bench.results();
  const procedure = res.rubric.find((r) => r.id === 'procedure');
  assert.ok(procedure.score < 0.6, `procedure score should be penalised, got ${procedure.score}`);
  assert.ok(res.mistakes.length >= 4);
});

test('procedure: hand events drive the same engine state as touch', () => {
  const bench = createBenchController(PRESETS[0]);
  bench.handEvent({ type: 'flask_grabbed' });
  bench.handEvent({ type: 'flask_swirled' });
  bench.handEvent({ type: 'flask_swirled' });
  bench.handEvent({ type: 'flask_tilted_pour', tiltDeg: 50 });
  bench.handEvent({ type: 'flask_released' });
  const vm = bench.viewModel();
  assert.equal(vm.swirlCount, 2);
  assert.ok(vm.completedSteps.includes('pipette'), 'pour completes the pipette transfer step');
  assert.ok(vm.timeline.some((e) => e.type === 'flask_swirled'));
});

test('procedure: unseen custom question runs end-to-end via parser', () => {
  const text = 'Determine the concentration of potassium hydroxide using 0.150 mol/dm3 hydrochloric acid, pipette 20.0 cm3, methyl orange';
  const parsed = parseQuestion(text);
  assert.equal(parsed.status, 'confirm');
  const input = buildSessionInput(parsed, { teacherTrueConcentration: 0.09, requestText: text });
  const bench = createBenchController({ id: 'custom', label: 'Custom', ...input });
  // Expected titre: 0.09*20*1/0.15 = 12.00 cm3
  titrateTo(bench, 12.0);
  bench.recordTitre();
  bench.resetAliquot();
  titrateTo(bench, 12.05);
  bench.recordTitre();
  const vm = bench.viewModel();
  assert.ok(Math.abs(vm.calculated.molDm3 - 0.09) < 0.002, `calculated ${vm.calculated.molDm3}`);
  const exported = bench.exportSession();
  assert.equal(exported.question.analyte, 'potassiumHydroxide');
  assert.equal(exported.titresCm3.length, 2);
  assert.ok(!JSON.stringify(exported.question).includes('trueConcentration'));
});

test('procedure: pH curve data is available for acid-base, absent for redox', () => {
  const acidBench = createBenchController(PRESETS.find((p) => p.id === 'ethanoic-naoh'));
  const curve = acidBench.phCurve();
  assert.equal(curve.valid, true);
  assert.ok(curve.curve.length >= 40);
  const redoxBench = createBenchController(PRESETS.find((p) => p.id === 'kmno4-fe'));
  assert.equal(redoxBench.phCurve().valid, false);
});

test('bench3d helpers: meniscus rule, liquid scale, colour parsing', () => {
  assert.equal(meniscusRule('permanganateRedox'), 'top');
  assert.equal(meniscusRule('weakAcidStrongBase'), 'bottom');
  assert.ok(flaskLiquidScale(120) === 1 && flaskLiquidScale(0) >= 0.04);
  assert.deepEqual(cssToRgb('rgba(255,105,180,0.75)'), { r: 255, g: 105, b: 180, a: 0.75 });
});

test('handtracking helpers: lighting, confidence, calibration mapping', () => {
  assert.equal(estimateLighting(20).level, 'dark');
  assert.equal(estimateLighting(140).level, 'good');
  assert.equal(trackingConfidence(null).label, 'no hand');
  const cal = createCalibration([{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.9 }]);
  assert.equal(cal.calibrated, true);
  const mapped = mapToBench({ x: 0.5, y: 0.55 }, cal);
  assert.ok(mapped.x > 0.4 && mapped.x < 0.6);
  const offset = flaskOffsetFromHand(mapped);
  assert.ok(Math.abs(offset.x) < 0.2);
  assert.match(MEDIAPIPE_URLS.model, /hand_landmarker\.task$/);
});

test('mediapipe loader prefers packaged local runtime, CDN as fallback', () => {
  const candidates = mediaPipeUrlCandidates('https://appassets.androidplatform.net/assets/src/handtracking.js');
  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].source, 'local');
  assert.equal(candidates[0].bundle, 'https://appassets.androidplatform.net/assets/vendor/vision_bundle.mjs');
  assert.equal(candidates[0].wasmBase, 'https://appassets.androidplatform.net/assets/vendor/wasm');
  assert.equal(candidates[0].model, 'https://appassets.androidplatform.net/assets/vendor/hand_landmarker.task');
  assert.equal(candidates[1].source, 'cdn');
  assert.equal(candidates[1].bundle, MEDIAPIPE_URLS.bundle);
});
