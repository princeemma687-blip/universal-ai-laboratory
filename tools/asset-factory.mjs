// Universal AI Laboratory — asset factory.
// Generates src/assets-manifest.js from the REAL procedural parameters in
// src/bench3d.js (geometry sizes, flask lathe profile, label texts and
// positions), so the manifest can never silently drift from the bench it
// describes. Every asset is procedural original code: no external models,
// textures or downloads are involved, and the licence/provenance fields
// say exactly that.
//
// Run: node tools/asset-factory.mjs

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bench3dSource = readFileSync(join(root, 'src', 'bench3d.js'), 'utf8');

// bench3d.js consumes BURETTE_DIMS / FLASK_PROFILE / BENCH_LABELS from the
// generated manifest, so after the first generation those three parameter
// sets live in the manifest itself. The factory therefore reads them from
// bench3d literals when present, otherwise from the existing manifest
// (which bench3d is consuming) — regeneration stays idempotent and the
// values can never drift from what the bench actually renders.
let existingManifest = null;
try {
  const text = readFileSync(join(root, 'src', 'assets-manifest.js'), 'utf8');
  const grab = (name) => {
    const m = text.match(new RegExp(`export const ${name} = ([\\s\\S]*?);\\n`));
    return m ? JSON.parse(m[1]) : null;
  };
  existingManifest = {
    buretteDims: grab('BURETTE_DIMS'),
    flaskProfile: grab('FLASK_PROFILE'),
    benchLabels: grab('BENCH_LABELS'),
  };
} catch { existingManifest = null; }

function numbers(re, fallback, label) {
  const m = bench3dSource.match(re);
  if (!m) {
    console.warn(`asset-factory: pattern for ${label} not found in bench3d.js, using fallback ${fallback.join(', ')}`);
    return fallback;
  }
  return m.slice(1).map(Number);
}

// --- Extract real parameters from bench3d.js (or the manifest it consumes) ---
const bd = existingManifest?.buretteDims;
const [tubeRadiusTop, tubeRadiusBottom, tubeHeight] = bd
  ? [bd.radiusTop, bd.radiusBottom, bd.height]
  : numbers(
    /const tube = new THREE\.Mesh\(new THREE\.CylinderGeometry\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/,
    [0.09, 0.09, 2.6], 'burette tube');
const [scaleRadius, scaleHeight] = bd
  ? [bd.scaleSleeveRadius, bd.scaleSleeveHeight]
  : numbers(
    /new THREE\.CylinderGeometry\(([\d.]+),\s*[\d.]+,\s*([\d.]+), 32, 1, true\),\s*\n?\s*new THREE\.MeshBasicMaterial\(\{ map: buretteScaleTexture/,
    [0.095, 2.5], 'burette scale sleeve');
const [liquidRadius] = bd
  ? [bd.liquidRadius]
  : numbers(
    /const buretteLiquid = new THREE\.Mesh\(new THREE\.CylinderGeometry\(([\d.]+)/,
    [0.075], 'burette liquid');
const [rodRadius, rodHeight] = numbers(
  /const rod = new THREE\.Mesh\(new THREE\.CylinderGeometry\(([\d.]+),\s*[\d.]+,\s*([\d.]+)/,
  [0.035, 3.4], 'stand rod');
const [baseWidth, baseHeight, baseDepth] = numbers(
  /const base = new THREE\.Mesh\(new THREE\.BoxGeometry\(([\d.]+),\s*([\d.]+),\s*([\d.]+)\)/,
  [1.5, 0.08, 0.9], 'stand base');
const [dropletRadius] = numbers(
  /new THREE\.SphereGeometry\(([\d.]+), 12, 12\)/,
  [0.03], 'droplet');
const [pipTubeTop, pipTubeBottom, pipTubeHeight] = numbers(
  /const pipTube = new THREE\.Mesh\(new THREE\.CylinderGeometry\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/,
  [0.022, 0.012, 1.7], 'pipette tube');
const [pipBulbRadius] = numbers(
  /const pipBulb = new THREE\.Mesh\(new THREE\.SphereGeometry\(([\d.]+)/,
  [0.09], 'pipette bulb');
const [washTop, washBottom, washHeight] = numbers(
  /const washBody = new THREE\.Mesh\(new THREE\.CylinderGeometry\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/,
  [0.22, 0.24, 0.55], 'wash bottle body');
const [indTop, indBottom, indHeight] = numbers(
  /const indBody = new THREE\.Mesh\(new THREE\.CylinderGeometry\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/,
  [0.12, 0.13, 0.34], 'indicator bottle body');
const [labelCanvasWidth, labelCanvasHeight] = numbers(
  /canvas\.width = (\d+); canvas\.height = (\d+);/,
  [256, 64], 'label canvas');
const [labelSpriteX, labelSpriteY] = numbers(
  /sprite\.scale\.set\(([\d.]+),\s*([\d.]+), 1\)/,
  [1.15, 0.29], 'label sprite scale');

const flaskProfile = existingManifest?.flaskProfile?.length
  ? existingManifest.flaskProfile
  : [...bench3dSource.matchAll(/profile\.push\(new THREE\.Vector2\(([\d.]+),\s*([\d.]+)\)\)/g)]
    .map((m) => [Number(m[1]), Number(m[2])]);
if (!flaskProfile.length) throw new Error('asset-factory: flask lathe profile not found in bench3d.js or existing manifest');

let benchLabels = existingManifest?.benchLabels?.length ? existingManifest.benchLabels : null;
if (!benchLabels) {
  const labelsBlock = bench3dSource.match(/const labels = \[([\s\S]*?)\];/);
  if (!labelsBlock) throw new Error('asset-factory: labels array not found in bench3d.js');
  benchLabels = [...labelsBlock[1].matchAll(/\['([^']+)',\s*(-?[\d.]+),\s*(-?[\d.]+),\s*(-?[\d.]+)\]/g)]
    .map((m) => ({ text: m[1], x: Number(m[2]), y: Number(m[3]), z: Number(m[4]) }));
}
if (!benchLabels.length) throw new Error('asset-factory: no label entries parsed');

const labelFor = (id) => benchLabels.find((l) => l.text.toLowerCase().includes(id))?.text ?? '';

const LICENCE = 'Procedural — original code, no external assets';
const PROVENANCE = 'Generated by tools/asset-factory.mjs from bench3d parameters';
const labelTexture = (text) => ({ text, size: { widthPx: labelCanvasWidth, heightPx: labelCanvasHeight } });

const assets = [
  {
    id: 'burette', label: 'Burette (50 cm3)',
    geometry: { type: 'cylinder-tube-with-scale-sleeve', params: { radiusTop: tubeRadiusTop, radiusBottom: tubeRadiusBottom, height: tubeHeight, scaleSleeveRadius: scaleRadius, scaleSleeveHeight: scaleHeight, liquidRadius, capacityCm3: 50 } },
    materials: ['glass (MeshPhysicalMaterial, transparent)', 'scale texture (procedural canvas, 0-50 cm3)', 'titrant liquid (engine-coloured)'],
    labelTexture: labelTexture(labelFor('burette')), licence: LICENCE, provenance: PROVENANCE,
  },
  {
    id: 'stand', label: 'Retort stand',
    geometry: { type: 'box-base-and-cylinder-rod', params: { baseWidth, baseHeight, baseDepth, rodRadius, rodHeight } },
    materials: ['metal (MeshStandardMaterial)'],
    labelTexture: labelTexture('Retort stand'), licence: LICENCE, provenance: PROVENANCE,
  },
  {
    id: 'flask', label: 'Conical flask',
    geometry: { type: 'lathe', params: { profilePointCount: flaskProfile.length, baseRadius: flaskProfile[1][0], neckRadius: flaskProfile[2][0], height: flaskProfile[flaskProfile.length - 1][1] } },
    materials: ['glass (MeshPhysicalMaterial, transparent)', 'flask liquid (engine indicator colour)'],
    labelTexture: labelTexture(labelFor('flask')), licence: LICENCE, provenance: PROVENANCE,
  },
  {
    id: 'pipette', label: 'Pipette',
    geometry: { type: 'cylinder-tube-with-sphere-bulb', params: { radiusTop: pipTubeTop, radiusBottom: pipTubeBottom, height: pipTubeHeight, bulbRadius: pipBulbRadius } },
    materials: ['glass (MeshPhysicalMaterial, transparent)'],
    labelTexture: labelTexture(labelFor('pipette')), licence: LICENCE, provenance: PROVENANCE,
  },
  {
    id: 'washBottle', label: 'Wash bottle',
    geometry: { type: 'cylinder-body-with-spout', params: { radiusTop: washTop, radiusBottom: washBottom, height: washHeight } },
    materials: ['translucent plastic (MeshStandardMaterial)', 'metal spout'],
    labelTexture: labelTexture(labelFor('wash')), licence: LICENCE, provenance: PROVENANCE,
  },
  {
    id: 'indicatorBottle', label: 'Indicator bottle',
    geometry: { type: 'cylinder-body-with-cap', params: { radiusTop: indTop, radiusBottom: indBottom, height: indHeight } },
    materials: ['indicator-tinted plastic (MeshStandardMaterial)', 'metal cap'],
    labelTexture: labelTexture(labelFor('indicator')), licence: LICENCE, provenance: PROVENANCE,
  },
  {
    id: 'droplet', label: 'Titrant droplet',
    geometry: { type: 'sphere', params: { radius: dropletRadius } },
    materials: ['titrant liquid (engine-coloured, animated fall)'],
    labelTexture: labelTexture('Droplet'), licence: LICENCE, provenance: PROVENANCE,
  },
  {
    id: 'labels', label: 'Apparatus labels',
    geometry: { type: 'canvas-sprite-labels', params: { count: benchLabels.length, canvasWidthPx: labelCanvasWidth, canvasHeightPx: labelCanvasHeight, spriteScaleX: labelSpriteX, spriteScaleY: labelSpriteY } },
    materials: ['procedural canvas texture (dark plate, cyan border, text)'],
    labelTexture: labelTexture(benchLabels.map((l) => l.text).join(' | ')), licence: LICENCE, provenance: PROVENANCE,
  },
];

const manifest = `// GENERATED by tools/asset-factory.mjs from src/bench3d.js parameters.
// Do not edit by hand — change bench3d.js (or the factory) and re-run:
//   node tools/asset-factory.mjs
// All apparatus is procedural original code; there are no external model,
// texture or font assets anywhere in this app.

export const ASSET_LICENCE = ${JSON.stringify(LICENCE)};
export const ASSET_PROVENANCE = ${JSON.stringify(PROVENANCE)};

export const ASSETS = ${JSON.stringify(assets, null, 2)};

// Label texts + bench positions consumed by src/bench3d.js.
export const BENCH_LABELS = ${JSON.stringify(benchLabels, null, 2)};

// Conical-flask lathe profile ([radius, height] pairs) consumed by bench3d.
export const FLASK_PROFILE = ${JSON.stringify(flaskProfile)};

// Key burette dimensions consumed by bench3d.
export const BURETTE_DIMS = ${JSON.stringify({
  radiusTop: tubeRadiusTop, radiusBottom: tubeRadiusBottom, height: tubeHeight,
  scaleSleeveRadius: scaleRadius, scaleSleeveHeight: scaleHeight, liquidRadius,
}, null, 2)};

export function assetById(id) {
  return ASSETS.find((a) => a.id === id) ?? null;
}
`;

const outPath = join(root, 'src', 'assets-manifest.js');
writeFileSync(outPath, manifest);
console.log(`asset-factory: wrote ${outPath} with ${assets.length} assets (${assets.map((a) => a.id).join(', ')})`);
console.log(`asset-factory: ${benchLabels.length} bench labels, flask profile ${flaskProfile.length} points, burette r=${tubeRadiusTop} h=${tubeHeight}`);
