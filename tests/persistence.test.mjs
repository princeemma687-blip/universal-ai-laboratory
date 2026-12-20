import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBenchController, PRESETS } from '../src/bench.js';

function titrateTo(bench, target) {
  let guard = 0;
  while (bench.viewModel().state.volumeAddedCm3 < target - 0.001 && guard < 400) {
    const remaining = target - bench.viewModel().state.volumeAddedCm3;
    if (remaining > 0.55) bench.streamTick();
    else if (remaining > 0.12) bench.drop();
    else bench.singleDrop();
    bench.swirl();
    guard += 1;
  }
}

test('persistence: mid-titration snapshot restores volumes, titres, steps and mistakes', () => {
  const bench = createBenchController(PRESETS[1]); // ethanoic, true 0.0850, titre 21.25
  bench.chooseBuretteRinse('water'); // deliberate mistake, must survive restore
  bench.fillBurette({ funnelRemoved: true, bubbleExpelled: true });
  bench.choosePipetteRinse('analyte');
  bench.addIndicator('phenolphthalein');
  titrateTo(bench, 21.3);
  bench.recordTitre();
  bench.resetAliquot();
  titrateTo(bench, 12.4); // mid second aliquot — the "reload" moment

  const snap = JSON.parse(JSON.stringify(bench.snapshot())); // localStorage round-trip
  const restored = createBenchController(PRESETS[0]); // different preset, as on fresh page load
  const res = restored.restore(snap);
  assert.equal(res.ok, true);
  const vm = restored.viewModel();
  assert.equal(vm.state.volumeAddedCm3, 12.4);
  assert.deepEqual(vm.recordedTitres, [21.3]);
  assert.ok(vm.completedSteps.includes('indicator'));
  assert.ok(vm.mistakes.some((m) => m.code === 'burette-water-rinse'));
  assert.equal(vm.preset.id, PRESETS[1].id);
  // Continue the restored titration to a concordant finish.
  titrateTo(restored, 21.25);
  restored.recordTitre();
  const vm2 = restored.viewModel();
  assert.ok(vm2.concordance.isConcordant);
  assert.ok(Math.abs(vm2.calculated.molDm3 - 0.085) <= 0.002);
});

test('persistence: tampered or foreign snapshots are refused without throwing', () => {
  const bench = createBenchController(PRESETS[0]);
  assert.equal(bench.restore(null).ok, false);
  assert.equal(bench.restore({ kind: 'other' }).ok, false);
  assert.equal(bench.restore({ kind: 'ual-bench-snapshot', input: { analyte: 'nope' } }).ok, false);
  // Bench still usable afterwards.
  assert.equal(bench.viewModel().state.volumeAddedCm3, 0);
});

test('persistence: event log stays bounded under sustained use', () => {
  const bench = createBenchController(PRESETS[1]);
  bench.chooseBuretteRinse('titrant');
  bench.fillBurette({});
  bench.choosePipetteRinse('analyte');
  bench.addIndicator('phenolphthalein');
  for (let aliquot = 0; aliquot < 40; aliquot += 1) {
    titrateTo(bench, 21.25);
    bench.recordTitre();
    bench.resetAliquot();
  }
  const vm = bench.viewModel();
  assert.ok(vm.timeline.length <= 4001, `timeline bounded, got ${vm.timeline.length}`);
  assert.equal(vm.recordedTitres.length, 40);
});
