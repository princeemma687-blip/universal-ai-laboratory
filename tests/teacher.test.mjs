import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RUBRIC_DIMENSIONS, RUBRIC_DIMENSION_IDS, defaultRubricWeights,
  validateRubricWeights, applyRubricWeights, mapBenchRubricToDimensions,
  createAssignment, parseAssignmentCode, importStudentSessions,
  scoreReflection, classificationLabels,
} from '../src/teacher.js';
import { createBenchController, PRESETS } from '../src/bench.js';
import { parseQuestion } from '../src/parser.js';

const equalWeights = () => Object.fromEntries(RUBRIC_DIMENSION_IDS.map((id) => [id, 0.125]));

test('teacher: blueprint rubric has the 8 dimensions in order', () => {
  assert.deepEqual(RUBRIC_DIMENSION_IDS, [
    'preparation', 'procedure', 'interaction', 'measurement',
    'reasoning', 'safety', 'result', 'reflection',
  ]);
  assert.ok(RUBRIC_DIMENSIONS.every((d) => d.label && d.description));
});

test('teacher: weight validation accepts a true sum of 1', () => {
  const v = validateRubricWeights(equalWeights());
  assert.equal(v.ok, true);
  const sum = Object.values(v.normalized).reduce((s, w) => s + w, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
  assert.equal(validateRubricWeights(defaultRubricWeights()).ok, true);
});

test('teacher: weight validation rejects bad sums unless auto-normalize is on', () => {
  const bad = { ...equalWeights(), reflection: 0.5 }; // sums to 1.375
  const rejected = validateRubricWeights(bad);
  assert.equal(rejected.ok, false);
  assert.match(rejected.errors.join(' '), /sum to 1/);
  const normalized = validateRubricWeights(bad, { autoNormalize: true });
  assert.equal(normalized.ok, true);
  assert.ok(Math.abs(Object.values(normalized.normalized).reduce((s, w) => s + w, 0) - 1) < 1e-9);
  assert.ok(normalized.notes.some((n) => /auto-normalized/.test(n)));
});

test('teacher: weight validation rejects negative, missing and unknown weights', () => {
  const negative = validateRubricWeights({ ...equalWeights(), safety: -0.1, result: 0.225 });
  assert.equal(negative.ok, false);
  assert.match(negative.errors.join(' '), /negative/);
  const missing = validateRubricWeights({ preparation: 1 });
  assert.equal(missing.ok, false);
  assert.match(missing.errors.join(' '), /Missing weight/);
  const unknown = validateRubricWeights({ ...equalWeights(), speed: 0 });
  assert.equal(unknown.ok, false);
  assert.match(unknown.errors.join(' '), /Unknown rubric dimension/);
  const zeroSum = validateRubricWeights(
    Object.fromEntries(RUBRIC_DIMENSION_IDS.map((id) => [id, 0])), { autoNormalize: true });
  assert.equal(zeroSum.ok, false);
});

test('teacher: weighted total maths and per-dimension breakdown', () => {
  const scores = Object.fromEntries(RUBRIC_DIMENSION_IDS.map((id) => [id, 1]));
  scores.reflection = 0;
  const result = applyRubricWeights(scores, equalWeights());
  assert.equal(result.ok, true);
  assert.equal(result.totalPercent, 87.5);
  const prep = result.breakdown.find((b) => b.id === 'preparation');
  assert.equal(prep.contributionPercent, 12.5);
  assert.equal(prep.effectiveWeight, 0.125);

  const custom = applyRubricWeights(
    { preparation: 0.5, procedure: 1, interaction: 1, measurement: 1, reasoning: 1, safety: 1, result: 1, reflection: 1 },
    { preparation: 0.5, procedure: 0.5, interaction: 0, measurement: 0, reasoning: 0, safety: 0, result: 0, reflection: 0 },
  );
  assert.equal(custom.totalPercent, 75); // 0.5*0.5 + 0.5*1
});

test('teacher: a missing dimension score is excluded and weights re-normalize', () => {
  const scores = Object.fromEntries(RUBRIC_DIMENSION_IDS.map((id) => [id, 0.8]));
  scores.reflection = null;
  const result = applyRubricWeights(scores, equalWeights());
  assert.equal(result.ok, true);
  assert.deepEqual(result.excluded, ['reflection']);
  assert.equal(result.totalPercent, 80); // not dragged down by a fake 0
  assert.ok(result.notes.some((n) => /Excluded/.test(n)));
  const broken = applyRubricWeights(scores, { ...equalWeights(), safety: -1 });
  assert.equal(broken.ok, false);
  assert.equal(broken.totalPercent, null);
});

test('teacher: bench rubric maps onto the 8 blueprint dimensions', () => {
  const benchResults = {
    rubric: [
      { id: 'indicator', score: 1, max: 1 },
      { id: 'procedure', score: 0.8, max: 1 },
      { id: 'titre', score: 0.7, max: 1 },
      { id: 'concordance', score: 1, max: 1 },
      { id: 'technique', score: 0.9, max: 1 },
      { id: 'calculation', score: 0.3, max: 1 },
      { id: 'accuracy', score: 0.7, max: 1 },
    ],
    mistakes: [{ code: 'funnel-left-in' }, { code: 'overshoot' }],
  };
  const mapped = mapBenchRubricToDimensions(benchResults);
  assert.equal(mapped.dimensionScores.preparation, 1);
  assert.equal(mapped.dimensionScores.procedure, 0.8);
  assert.equal(mapped.dimensionScores.interaction, 0.9);
  assert.equal(mapped.dimensionScores.measurement, 0.85); // mean(titre, concordance)
  assert.equal(mapped.dimensionScores.reasoning, 0.3);
  assert.equal(mapped.dimensionScores.safety, 0.6); // 1 - 2*0.2
  assert.equal(mapped.dimensionScores.result, 0.7);
  assert.equal(mapped.dimensionScores.reflection, null);
  assert.deepEqual(mapped.excluded, ['reflection']);
  assert.ok(mapped.notes.some((n) => /Reflection excluded/.test(n)));

  const withReflection = mapBenchRubricToDimensions(benchResults, { reflectionScore: 0.5 });
  assert.equal(withReflection.dimensionScores.reflection, 0.5);
  assert.deepEqual(withReflection.excluded, []);
});

const carbonatePlan = {
  analyte: 'sodiumCarbonate', titrant: 'hydrochloricAcid',
  titrantConcentration: 0.1, concentrationUnit: 'mol/dm3',
  analyteVolumeCm3: 25.0, indicator: 'methylOrange', aim: 'determineConcentration',
};

test('teacher: assignment code round-trips through create and parse', () => {
  const created = createAssignment({
    title: 'Carbonate determination — Class 12A',
    plan: carbonatePlan,
    rubricWeights: equalWeights(),
    teacherTrueConcentration: 0.05,
    dueNote: 'Friday practical',
  });
  assert.equal(created.ok, true, created.errors.join(' '));
  assert.match(created.code, /^[A-Za-z0-9_-]+$/); // base64url, no padding chars
  const parsed = parseAssignmentCode(created.code);
  assert.equal(parsed.ok, true, parsed.errors.join(' '));
  assert.equal(parsed.assignment.kind, 'ual-assignment');
  assert.equal(parsed.assignment.version, 1);
  assert.equal(parsed.assignment.title, 'Carbonate determination — Class 12A');
  assert.equal(parsed.assignment.plan.analyte, 'sodiumCarbonate');
  assert.equal(parsed.assignment.teacherTrueConcentration, 0.05);
  assert.equal(parsed.assignment.dueNote, 'Friday practical');
});

test('teacher: tampered or invalid assignment codes are rejected', () => {
  const created = createAssignment({ title: 'T', plan: carbonatePlan, rubricWeights: equalWeights() });
  assert.equal(created.ok, true);
  // Flip one character in the middle of the code.
  const mid = Math.floor(created.code.length / 2);
  const flipped = created.code.slice(0, mid) + (created.code[mid] === 'A' ? 'B' : 'A') + created.code.slice(mid + 1);
  assert.equal(parseAssignmentCode(flipped).ok, false);
  // Decode, change the truth, re-encode without fixing the checksum.
  const decoded = JSON.parse(Buffer.from(created.code, 'base64url').toString('utf8'));
  decoded.teacherTrueConcentration = 0.5;
  const forged = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64url');
  const forgedResult = parseAssignmentCode(forged);
  assert.equal(forgedResult.ok, false);
  assert.match(forgedResult.errors.join(' '), /checksum/);
  // Garbage and empty codes fail cleanly.
  assert.equal(parseAssignmentCode('not-a-code!!!').ok, false);
  assert.equal(parseAssignmentCode('').ok, false);
  // Invalid plans cannot become assignments.
  const badPlan = createAssignment({
    title: 'Bad', rubricWeights: equalWeights(),
    plan: { ...carbonatePlan, analyte: 'unobtainium' },
  });
  assert.equal(badPlan.ok, false);
  assert.match(badPlan.errors.join(' '), /Unknown analyte/);
  const badPair = createAssignment({
    title: 'Bad pair', rubricWeights: equalWeights(),
    plan: { analyte: 'ethanoicAcid', titrant: 'ammonia', titrantConcentration: 0.1, analyteVolumeCm3: 25, indicator: 'phenolphthalein' },
  });
  assert.equal(badPair.ok, false); // weak-weak is unsupported in V1
});

function scoredSessionJson(presetId, titreCm3) {
  const bench = createBenchController(PRESETS.find((p) => p.id === presetId));
  bench.chooseBuretteRinse('titrant');
  bench.fillBurette({ funnelRemoved: true, bubbleExpelled: true });
  bench.choosePipetteRinse('analyte');
  bench.addIndicator(bench.viewModel().plan.indicator);
  let guard = 0;
  while (bench.viewModel().state.volumeAddedCm3 < titreCm3 - 0.001 && guard < 400) {
    const remaining = titreCm3 - bench.viewModel().state.volumeAddedCm3;
    if (remaining > 0.55) bench.streamTick(); else if (remaining > 0.12) bench.drop(); else bench.singleDrop();
    bench.swirl();
    guard += 1;
  }
  bench.recordTitre();
  bench.resetAliquot();
  guard = 0;
  while (bench.viewModel().state.volumeAddedCm3 < titreCm3 - 0.001 && guard < 400) {
    const remaining = titreCm3 - bench.viewModel().state.volumeAddedCm3;
    if (remaining > 0.55) bench.streamTick(); else if (remaining > 0.12) bench.drop(); else bench.singleDrop();
    bench.swirl();
    guard += 1;
  }
  bench.recordTitre();
  const vm = bench.viewModel();
  bench.submitCalculation({ averageCm3: vm.concordance.average, concentrationMolDm3: vm.calculated.molDm3 });
  bench.results();
  return JSON.stringify(bench.exportSession());
}

test('teacher: session import builds a class table and tolerates a malformed file', () => {
  const good1 = scoredSessionJson('ethanoic-naoh', 21.25);
  const good2 = scoredSessionJson('hcl-naoh', 25.0);
  const unscored = JSON.stringify(createBenchController(PRESETS[0]).exportSession());
  const malformed = '{ this is not json';
  const wrongApp = JSON.stringify({ app: 'other-app', question: {}, titresCm3: [] });

  const imported = importStudentSessions([good1, malformed, good2, unscored, wrongApp]);
  assert.equal(imported.rows.length, 3);
  assert.equal(imported.errors.length, 2);
  assert.deepEqual(imported.errors.map((e) => e.index), [1, 4]);
  assert.match(imported.errors[0].errors.join(' '), /not valid JSON/);

  const s = imported.summary;
  assert.equal(s.submittedCount, 5);
  assert.equal(s.scoredCount, 2);
  assert.ok(s.classMeanTotal > 80, `clean runs should average high, got ${s.classMeanTotal}`);
  assert.equal(s.classMedianTotal, s.classMeanTotal); // two values: median == mean
  assert.ok(s.perDimensionAverages.preparation >= 0.9);
  assert.equal(s.perDimensionAverages.reflection, null); // nobody reflected
  assert.ok(s.benchDimensionAverages.indicator >= 0.9);

  const unscoredRow = imported.rows.find((r) => !r.scored);
  assert.equal(unscoredRow.totalPercent, null);
  assert.match(unscoredRow.note, /before scoring/);
  // Never throws, even on nonsense input.
  assert.equal(importStudentSessions([null, 42, undefined]).rows.length, 0);
  assert.equal(importStudentSessions('not an array').errors.length, 1);
});

test('teacher: reflection scoring is 0 for empty and rewards technique detail', () => {
  const empty = scoreReflection('');
  assert.equal(empty.score, 0);
  assert.match(empty.feedback, /No reflection written yet/);
  assert.equal(scoreReflection('   ').score, 0);

  const good = scoreReflection(
    'On my first titre I overshot the endpoint because I added titrant too fast and did not swirl enough. '
    + 'Next time I will go drop by drop near the endpoint, swirl continuously, and repeat until the titres are concordant. '
    + 'This matters because an overshoot makes the titre too large, so the calculated concentration comes out too high.',
  );
  assert.ok(good.score >= 0.8, `detailed reflection should score high, got ${good.score}`);
  assert.ok(good.matchedKeywords.includes('overshoot') || good.matchedKeywords.includes('overshot'));
  assert.ok(good.matchedKeywords.includes('next time'));
  assert.ok(good.matchedKeywords.includes('concordant'));
  assert.match(good.feedback, /keyword-based/);

  const thin = scoreReflection('It went fine.');
  assert.ok(thin.score < 0.3, `thin reflection should score low, got ${thin.score}`);
  assert.match(thin.feedback, /mistake|change next time/);
});

test('teacher: classification labels for KMnO4 and carbonate cases', () => {
  const kmno4 = classificationLabels({
    plan: { analyte: 'oxalicAcid', titrant: 'potassiumPermanganate', indicator: 'none', aim: 'determineConcentration' },
  });
  assert.equal(kmno4.family, 'permanganateRedox');
  assert.equal(kmno4.supported, true);
  for (const tag of ['self-indicating', 'redox colour endpoint', 'meniscus top-reading', 'drop-by-drop endpoint']) {
    assert.ok(kmno4.techniqueTags.includes(tag), `KMnO4 tags should include "${tag}"`);
  }

  const carbonate = classificationLabels({ plan: carbonatePlan });
  assert.equal(carbonate.family, 'strongAcidWeakBase');
  assert.ok(carbonate.techniqueTags.includes('2H+ carbonate'));
  assert.ok(carbonate.techniqueTags.includes('methyl-orange endpoint'));
  assert.ok(carbonate.techniqueTags.includes('meniscus bottom-reading'));
  assert.ok(!carbonate.techniqueTags.includes('self-indicating'));

  // Parser output shape is accepted directly.
  const parsed = parseQuestion('Determine the concentration of sodium carbonate solution using 0.100 mol/dm3 hydrochloric acid and methyl orange.');
  assert.equal(parsed.status, 'confirm');
  const fromParser = classificationLabels(parsed);
  assert.ok(fromParser.techniqueTags.includes('2H+ carbonate'));

  const unsupported = classificationLabels({ plan: { analyte: 'ethanoicAcid', titrant: 'ammonia' } });
  assert.equal(unsupported.supported, false);
  assert.deepEqual(unsupported.techniqueTags, []);
});
