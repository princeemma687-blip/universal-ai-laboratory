// Universal AI Laboratory — Node audit (run: node tools/audit.mjs)
// 1) Syntax-check every JS file. 2) Verify DOM ids referenced in JS exist in
// index.html. 3) HEAD-check CDN runtime URLs. 4) Simulate one full unseen
// titration through the bench controls and print app-output proof.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
const fail = (msg) => { failures += 1; console.log(`FAIL ${msg}`); };
const pass = (msg) => console.log(`PASS ${msg}`);

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

// 1) Syntax
const jsFiles = [...walk(join(root, 'src')), ...walk(join(root, 'tests')), ...walk(join(root, 'worker')), join(root, 'sw.js'), join(root, 'tools', 'audit.mjs')]
  .filter((p) => /\.(js|mjs)$/.test(p));
for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    pass(`syntax ${file.replace(root + '/', '')}`);
  } catch (err) {
    fail(`syntax ${file}: ${err.stderr?.toString().slice(0, 300)}`);
  }
}

// 2) DOM ids
const html = readFileSync(join(root, 'index.html'), 'utf8');
const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
const domSources = ['src/app.js', 'src/bench.js', 'src/handtracking.js', 'src/bench3d.js'];
const referenced = new Set();
for (const rel of domSources) {
  const src = readFileSync(join(root, rel), 'utf8');
  for (const m of src.matchAll(/getElementById\('([^']+)'\)/g)) referenced.add(m[1]);
  for (const m of src.matchAll(/\$\('([^']+)'\)/g)) referenced.add(m[1]);
  for (const m of src.matchAll(/setText\('([^']+)'/g)) referenced.add(m[1]);
  for (const m of src.matchAll(/bind\('([^']+)'/g)) referenced.add(m[1]);
}
const missing = [...referenced].filter((id) => !htmlIds.has(id));
if (missing.length === 0) pass(`DOM ids: all ${referenced.size} referenced ids exist in index.html`);
else fail(`DOM ids missing from index.html: ${missing.join(', ')}`);

// Import map sanity
if (/three@0\.160\.0\/build\/three\.module\.js/.test(html)) pass('import map pins three@0.160.0');
else fail('import map three pin missing');

// Subpath hosting (GitHub Pages /universal-ai-laboratory/): every local
// asset reference must be relative, and every SW shell entry must exist.
const absoluteRefs = [...html.matchAll(/(?:src|href)="\/(?!\/)/g)];
if (absoluteRefs.length === 0) pass('subpath: no absolute-path asset refs in index.html');
else fail(`subpath: ${absoluteRefs.length} absolute-path asset refs in index.html`);
const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
if (manifest.scope === './' && manifest.start_url === './index.html') pass('subpath: manifest scope/start_url relative');
else fail('subpath: manifest scope/start_url not relative');
const swText = readFileSync(join(root, 'sw.js'), 'utf8');
const shellEntries = [...swText.matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]).filter((p) => p && !p.endsWith('/'));
const missingShell = shellEntries.filter((p) => { try { statSync(join(root, p)); return false; } catch { return true; } });
if (missingShell.length === 0) pass(`subpath: all ${shellEntries.length} service-worker shell files exist`);
else fail(`subpath: SW shell files missing: ${missingShell.join(', ')}`);
const appText = readFileSync(join(root, 'src/app.js'), 'utf8');
if (/serviceWorker\.register\('\.\/sw\.js'\)/.test(appText)) pass('subpath: service worker registered with relative path');
else fail('subpath: service worker registration is not relative');

// 3) CDN HEAD checks
const urls = [
  'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js',
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs',
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm/vision_wasm_internal.wasm',
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm/vision_wasm_internal.js',
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  'https://cdn.jsdelivr.net/npm/qrcode-generator@2.0.4/dist/qrcode.min.mjs',
];
for (const url of urls) {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    if (res.ok) pass(`HEAD ${res.status} ${url}`);
    else fail(`HEAD ${res.status} ${url}`);
  } catch (err) {
    fail(`HEAD error ${url}: ${err.message}`);
  }
}

// 4) Unseen titration simulation through bench controls (app-output proof)
const { createBenchController } = await import(join(root, 'src/bench.js'));
const { parseQuestion, buildSessionInput } = await import(join(root, 'src/parser.js'));
const text = 'Determine the concentration of nitric acid using 0.0800 mol/dm3 potassium hydroxide, pipette 25.0 cm3, phenolphthalein';
const parsed = parseQuestion(text);
if (parsed.status !== 'confirm') fail(`unseen question did not parse: ${parsed.status}`);
else {
  pass('unseen question parsed to a confirmable plan');
  const input = buildSessionInput(parsed, { teacherTrueConcentration: 0.072, requestText: text });
  const bench = createBenchController({ id: 'audit-unseen', label: 'Audit unseen', ...input });
  bench.chooseBuretteRinse('titrant');
  bench.fillBurette({ funnelRemoved: true, bubbleExpelled: true });
  bench.choosePipetteRinse('analyte');
  bench.addIndicator('phenolphthalein');
  const expectedTitre = (0.072 * 25.0) / 0.08; // 22.50 cm3
  const titrateTo = (target) => {
    let guard = 0;
    while (bench.viewModel().state.volumeAddedCm3 < target - 0.001 && guard < 400) {
      const remaining = target - bench.viewModel().state.volumeAddedCm3;
      if (remaining > 0.55) bench.streamTick();
      else if (remaining > 0.12) bench.drop();
      else bench.singleDrop();
      bench.swirl();
      guard += 1;
    }
  };
  titrateTo(expectedTitre + 0.05);
  bench.recordTitre();
  bench.resetAliquot();
  titrateTo(expectedTitre);
  bench.recordTitre();
  const vm = bench.viewModel();
  bench.submitCalculation({ averageCm3: vm.concordance.average, concentrationMolDm3: vm.calculated.molDm3 });
  const res = bench.results();
  console.log(`APP-OUTPUT PROOF unseen HNO3/KOH: titres=${vm.recordedTitres.join(', ')} average=${vm.concordance.average} calculated=${vm.calculated.molDm3} mol/dm3 hiddenTrue=0.072 total=${res.totalPercent}% grade=${res.grade}`);
  if (Math.abs(vm.calculated.molDm3 - 0.072) <= 0.002) pass('app-output proof: calculated concentration matches hidden truth within tolerance');
  else fail(`app-output proof mismatch: calculated ${vm.calculated.molDm3} vs hidden 0.072`);
  if (res.totalPercent >= 70) pass(`app-output proof: rubric total ${res.totalPercent}%`);
  else fail(`app-output proof: rubric total only ${res.totalPercent}%`);
}

console.log(failures === 0 ? 'AUDIT RESULT: ALL PASS' : `AUDIT RESULT: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
