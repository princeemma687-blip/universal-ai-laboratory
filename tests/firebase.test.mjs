// Firebase layer pure logic: config detection, cloud document shapes, and
// the local-vs-cloud session merge (newest wins, local never lost).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIREBASE_CONFIG, isFirebaseConfigured } from '../src/firebase-config.js';
import {
  serializeSessionForCloud, serializeResultForCloud, mergeSessionChoice, resultDocId,
} from '../src/firebase.js';

test('config presence detection', () => {
  // The shipped config is the real project config and must be detected.
  assert.equal(isFirebaseConfigured(FIREBASE_CONFIG), true);
  assert.equal(FIREBASE_CONFIG.projectId, 'universal-ai-laboratory');
  const placeholder = {
    apiKey: 'TODO_FIREBASE_API_KEY', authDomain: 'TODO_FIREBASE_AUTH_DOMAIN',
    projectId: 'TODO_FIREBASE_PROJECT_ID', appId: 'TODO_FIREBASE_APP_ID',
  };
  assert.equal(isFirebaseConfigured(placeholder), false);
  assert.equal(isFirebaseConfigured({}), false);
  assert.equal(isFirebaseConfigured(null), false);
  assert.equal(isFirebaseConfigured({ apiKey: 'x', authDomain: 'a.firebaseapp.com', projectId: 'p', appId: '1:2:web:3' }), true);
  assert.equal(isFirebaseConfigured({ apiKey: 'TODO_X', authDomain: 'a', projectId: 'p', appId: '1' }), false);
  assert.equal(isFirebaseConfigured({ apiKey: 'x', authDomain: '', projectId: 'p', appId: '1' }), false);
});

const bench = {
  kind: 'ual-bench-snapshot', version: 1,
  preset: { id: 'ethanoic', label: 'Ethanoic acid' },
  recordedTitres: [21.3, 21.25],
};

test('session serializes to the Firestore shape', () => {
  const doc = serializeSessionForCloud(
    { bench, endpoint: 'https://example.workers.dev/copilot', sensitivity: '1.2', savedAt: 1766300000000 },
    { reflection: 'I overshot once', reflectionScore: 0.8 },
  );
  assert.equal(doc.kind, 'ual-cloud-session');
  assert.equal(doc.updatedAtMs, 1766300000000);
  assert.equal(doc.presetId, 'ethanoic');
  assert.equal(doc.titreCount, 2);
  assert.equal(doc.bench, bench);
  assert.equal(doc.reflection, 'I overshot once');
  assert.equal(doc.reflectionScore, 0.8);
  // Firestore-safe: survives a JSON round-trip unchanged in structure.
  assert.deepEqual(JSON.parse(JSON.stringify(doc)).bench.recordedTitres, [21.3, 21.25]);
});

test('result serializes with headline fields for class lists', () => {
  const exported = {
    question: { presetId: 'ethanoic', family: 'weakAcidStrongBase', aim: 'determineConcentration' },
    titresCm3: [21.3, 21.25],
    concordance: { average: 21.275 },
    calculated: { molDm3: 0.0851 },
    results: { totalPercent: 92, grade: 'Distinction standard' },
  };
  const doc = serializeResultForCloud(exported, 1766300000000);
  assert.equal(doc.kind, 'ual-cloud-result');
  assert.equal(doc.totalPercent, 92);
  assert.equal(doc.calculatedMolDm3, 0.0851);
  assert.equal(doc.concordanceAverageCm3, 21.275);
  assert.equal(resultDocId(1766300000000), 'r-1766300000000');
  assert.equal(resultDocId('junk'), 'r-0');
});

test('merge: newest session wins and local data is never lost', () => {
  const localNewer = { bench, savedAt: 2000, endpoint: 'e', sensitivity: '1' };
  const cloudOlder = { bench: { ...bench, recordedTitres: [21.3] }, updatedAtMs: 1000 };
  const a = mergeSessionChoice(localNewer, cloudOlder);
  assert.equal(a.source, 'local');
  assert.equal(a.pushLocalUp, true);

  const cloudNewer = { bench, updatedAtMs: 3000, endpoint: 'cloud-e', sensitivity: '1.4' };
  const b = mergeSessionChoice(localNewer, cloudNewer);
  assert.equal(b.source, 'cloud');
  assert.equal(b.endpoint, 'cloud-e');
  assert.equal(b.pushLocalUp, false);

  assert.equal(mergeSessionChoice(null, cloudNewer).source, 'cloud');
  const onlyLocal = mergeSessionChoice(localNewer, null);
  assert.equal(onlyLocal.source, 'local');
  assert.equal(onlyLocal.pushLocalUp, true);
  assert.equal(mergeSessionChoice(null, null).source, 'none');
  // A cloud doc without a bench snapshot is ignored, local stands.
  assert.equal(mergeSessionChoice(localNewer, { updatedAtMs: 9999 }).source, 'local');
});
