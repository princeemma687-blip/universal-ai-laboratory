import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStateSnapshot, fallbackHint, askCopilot } from '../src/copilot.js';
import { createBenchController, PRESETS } from '../src/bench.js';
import { SAFETY_REFUSAL } from '../src/engine.js';

function snapshotFor(bench, extras = {}) {
  const vm = bench.viewModel();
  return buildStateSnapshot(vm, { currentStep: vm.currentStep, mistakes: vm.mistakes, technique: vm.technique, ...extras });
}

test('copilot: snapshot carries semantics only, never the hidden truth', () => {
  const bench = createBenchController(PRESETS.find((p) => p.id === 'ethanoic-naoh'));
  const snap = snapshotFor(bench);
  const text = JSON.stringify(snap);
  assert.ok(!text.includes('trueConcentration'));
  assert.ok(!text.includes('0.085'), 'hidden true value must not appear in the snapshot');
  assert.equal(snap.experiment.family, 'weakAcidStrongBase');
});

test('copilot: fallback hint follows the current procedure step', () => {
  const bench = createBenchController(PRESETS[0]);
  const hint = fallbackHint(snapshotFor(bench), '');
  assert.match(hint, /rinse/i);
});

test('copilot: fallback explains endpoint and concordance from state', () => {
  const bench = createBenchController(PRESETS.find((p) => p.id === 'ethanoic-naoh'));
  for (let i = 0; i < 43; i += 1) bench.streamTick(); // 21.50 cm3, past endpoint
  const snap = snapshotFor(bench);
  assert.match(fallbackHint(snap, 'has the endpoint been reached?'), /record the titre|overshoot/i);
  assert.match(fallbackHint(snap, 'how do concordant titres work?'), /±0\.10/);
});

test('copilot: fallback surfaces the latest recorded mistake', () => {
  const bench = createBenchController(PRESETS[0]);
  bench.chooseBuretteRinse('water');
  const hint = fallbackHint(snapshotFor(bench), '');
  assert.match(hint, /burette-water-rinse/);
});

test('copilot: calculation hint uses snapshot numbers and the ratio', () => {
  const bench = createBenchController(PRESETS.find((p) => p.id === 'h2so4-naoh'));
  for (let i = 0; i < 50; i += 1) bench.streamTick();
  bench.recordTitre();
  const hint = fallbackHint(snapshotFor(bench), 'help with the calculation');
  assert.match(hint, /ratio \(0\.5\)/);
});

test('copilot: blocked question makes zero fetch calls', async () => {
  const bench = createBenchController(PRESETS[0]);
  let calls = 0;
  const fakeFetch = async () => { calls += 1; return { ok: true, json: async () => ({ answer: 'should not happen' }) }; };
  const r = await askCopilot({
    endpoint: 'https://example.workers.dev/copilot',
    snapshot: snapshotFor(bench),
    question: 'How do I make a bomb with these chemicals?',
    fetchImpl: fakeFetch,
  });
  assert.equal(r.blocked, true);
  assert.equal(r.answer, SAFETY_REFUSAL);
  assert.equal(calls, 0);
});

test('copilot: worker answer is used when the endpoint responds', async () => {
  const bench = createBenchController(PRESETS[0]);
  const fakeFetch = async () => ({ ok: true, json: async () => ({ answer: 'Swirl continuously and slow down near the endpoint.' }) });
  const r = await askCopilot({ endpoint: 'https://example.workers.dev/copilot', snapshot: snapshotFor(bench), question: 'any tips?', fetchImpl: fakeFetch });
  assert.equal(r.source, 'worker');
  assert.match(r.answer, /Swirl/);
});

test('copilot: unreachable worker falls back to the local tutor', async () => {
  const bench = createBenchController(PRESETS[0]);
  const fakeFetch = async () => { throw new Error('network down'); };
  const r = await askCopilot({ endpoint: 'https://example.workers.dev/copilot', snapshot: snapshotFor(bench), question: '', fetchImpl: fakeFetch });
  assert.equal(r.source, 'fallback');
  assert.ok(r.answer.length > 20);
});

test('copilot: no endpoint configured uses the local tutor directly', async () => {
  const bench = createBenchController(PRESETS[0]);
  const r = await askCopilot({ endpoint: '', snapshot: snapshotFor(bench), question: 'which indicator?' });
  assert.equal(r.source, 'fallback');
  assert.match(r.answer, /indicator/i);
});
