import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  renderPairingQr, buildQrSvg, pairingTextFallback, escapeHtml, QR_LIB, QR_LIB_URL,
} from '../src/qr.js';

function fakeQrModule() {
  const calls = [];
  const factory = (typeNumber, level) => {
    calls.push({ typeNumber, level });
    return {
      addData(text) { calls.push({ data: text }); },
      make() { calls.push({ made: true }); },
      getModuleCount() { return 21; },
      isDark(r, c) { return (r + c) % 2 === 0; },
    };
  };
  return { module: { default: factory }, calls };
}

test('qr: pinned library identity', () => {
  assert.match(QR_LIB_URL, /qrcode-generator@2\.0\.4\/dist\/qrcode\.min\.mjs$/);
  assert.equal(QR_LIB.name, 'qrcode-generator');
  assert.equal(QR_LIB.version, '2.0.4');
  assert.equal(QR_LIB.licence, 'MIT');
  assert.equal(QR_LIB.bytes, 22033);
});

test('qr: renders an SVG from the CDN module', async () => {
  const { module, calls } = fakeQrModule();
  const el = { innerHTML: '' };
  const url = 'https://lab.example/app/companion.html?companion=AB3K7Q';
  const result = await renderPairingQr(el, url, { code: 'AB3K7Q', importImpl: async () => module });
  assert.deepEqual(result, { ok: true, mode: 'qr' });
  assert.match(el.innerHTML, /^<svg /);
  assert.match(el.innerHTML, /role="img"/);
  assert.match(el.innerHTML, /AB3K7Q/);
  assert.ok(calls.some((c) => c.data === url), 'the pairing URL is encoded');
  assert.ok(calls.some((c) => c.typeNumber === 0 && c.level === 'M'));
});

test('qr: SVG geometry includes the quiet zone', () => {
  const svg = buildQrSvg(
    { getModuleCount: () => 3, isDark: (r, c) => r === c },
    { cellSize: 8, quietModules: 4 },
  );
  assert.match(svg, /viewBox="0 0 88 88"/); // (3 + 2*4) * 8
  assert.match(svg, /fill="#ffffff"/);
  assert.match(svg, /<path d="M32 32h8v8h-8z/); // first dark module offset by the quiet zone
});

test('qr: CDN failure falls back to pairing text', async () => {
  const el = { innerHTML: '' };
  const url = 'https://lab.example/app/companion.html?companion=AB3K7Q&x=1';
  const result = await renderPairingQr(el, url, {
    code: 'AB3K7Q',
    importImpl: async () => { throw new Error('network down'); },
  });
  assert.equal(result.ok, false);
  assert.equal(result.mode, 'text');
  assert.match(el.innerHTML, /QR unavailable/);
  assert.match(el.innerHTML, /companion=AB3K7Q&amp;x=1/, 'URL is HTML-escaped in the fallback');
  assert.match(el.innerHTML, /Pairing code: <strong>AB3K7Q<\/strong>/);
});

test('qr: text fallback and escaping helpers', () => {
  assert.equal(escapeHtml('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  const html = pairingTextFallback('https://lab.example/companion.html?companion=AB3K7Q', 'AB3K7Q');
  assert.match(html, /href="https:\/\/lab\.example\/companion\.html\?companion=AB3K7Q"/);
  assert.equal(pairingTextFallback('https://lab.example/').includes('Pairing code'), false);
});
