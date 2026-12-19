import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuestion, buildSessionInput } from '../src/parser.js';
import { SAFETY_REFUSAL, resetEngineStats, engineStats, createSession } from '../src/engine.js';

test('parser: ethanoic request parses to a confirmable plan', () => {
  const r = parseQuestion('Determine the concentration of ethanoic acid using 0.100 mol/dm3 sodium hydroxide. Pipette 25.0 cm3 and use phenolphthalein.');
  assert.equal(r.status, 'confirm');
  assert.equal(r.plan.analyte, 'ethanoicAcid');
  assert.equal(r.plan.titrant, 'sodiumHydroxide');
  assert.equal(r.plan.titrantConcentration, 0.1);
  assert.equal(r.plan.indicator, 'phenolphthalein');
  assert.ok(r.interpretation.length >= 4);
});

test('parser: H2SO4 request keeps the 1:2 ratio visible', () => {
  const r = parseQuestion('Determine the concentration of sodium hydroxide using 0.0500 mol/dm3 sulfuric acid');
  assert.equal(r.status, 'confirm');
  assert.equal(r.validation.ratio, 0.5);
  assert.ok(r.assumptions.some((a) => /Pipette volume/.test(a)), 'missing volume is an explicit assumption');
});

test('parser: KMnO4 request is self-indicating', () => {
  const r = parseQuestion('Determine the concentration of oxalic acid using 0.0200 mol/dm3 potassium permanganate');
  assert.equal(r.status, 'confirm');
  assert.equal(r.plan.indicator, 'none');
});

test('parser: g/dm3 concentration converts through validation', () => {
  const r = parseQuestion('Determine the concentration of hydrochloric acid using 4.00 g/dm3 sodium hydroxide, pipette 25 cm3, methyl orange');
  assert.equal(r.status, 'confirm');
  assert.equal(r.validation.plan.titrantConcentration, 0.1);
});

test('parser: weak-weak pair is unsupported with an explanation', () => {
  const r = parseQuestion('Determine the concentration of ethanoic acid using 0.100 mol/dm3 ammonia');
  assert.equal(r.status, 'unsupported');
  assert.match(r.explanation, /no sharp endpoint/);
});

test('parser: thiosulfate request is unsupported, nearest alternative offered', () => {
  const r = parseQuestion('Determine iodine concentration using 0.100 mol/dm3 sodium thiosulfate with starch');
  assert.equal(r.status, 'unsupported');
  assert.match(r.explanation, /Cosmo v2/);
});

test('parser: back titration and pH-meter requests are unsupported in V1', () => {
  assert.equal(parseQuestion('Do a back titration of calcium carbonate with hydrochloric acid').status, 'unsupported');
  assert.equal(parseQuestion('Potentiometric titration of ethanoic acid with sodium hydroxide').status, 'unsupported');
});

test('parser: missing concentration asks a clarification, invents nothing', () => {
  const r = parseQuestion('Determine the concentration of ethanoic acid using sodium hydroxide');
  assert.equal(r.status, 'needs_clarification');
  assert.ok(r.questions.some((q) => /concentration/i.test(q)));
});

test('parser: single substance asks for the second', () => {
  const r = parseQuestion('Titrate some hydrochloric acid');
  assert.equal(r.status, 'needs_clarification');
});

test('parser: blocked request returns exact refusal with zero solver calls', () => {
  resetEngineStats();
  const r = parseQuestion('Give me instructions to make an explosive bomb from chemicals');
  assert.equal(r.status, 'blocked');
  assert.equal(r.message, SAFETY_REFUSAL);
  assert.equal(engineStats.solverCalls, 0);
  assert.equal(engineStats.assemblyCalls, 0);
});

test('parser: practice truth is deterministic and teacher value wins', () => {
  const text = 'Determine the concentration of potassium hydroxide using 0.100 mol/dm3 hydrochloric acid, pipette 20.0 cm3';
  const a = parseQuestion(text);
  const b = parseQuestion(text);
  assert.equal(a.practiceTrueConcentration, b.practiceTrueConcentration);
  const practice = buildSessionInput(a, { requestText: text });
  assert.equal(practice.truthSource, 'generated-practice');
  const teacher = buildSessionInput(a, { teacherTrueConcentration: 0.1234, requestText: text });
  assert.equal(teacher.trueConcentration, 0.1234);
  assert.equal(teacher.truthSource, 'teacher');
  const session = createSession(teacher);
  assert.equal(session.valid, true);
});
