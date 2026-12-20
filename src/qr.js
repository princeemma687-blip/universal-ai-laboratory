// Universal AI Laboratory — pairing QR renderer (thin CDN wrapper).
// QR encoding by qrcode-generator 2.0.4 (MIT, Kazuhiko Arase), loaded at
// runtime from jsDelivr — not vendored in this repo. Verified live:
// HEAD 200 on the pinned URL below (22,033 bytes uncompressed; 6,659
// bytes gzip transfer). If the CDN is unreachable the pairing URL and
// code are shown as text instead, so phone pairing still works.

export const QR_LIB_URL = 'https://cdn.jsdelivr.net/npm/qrcode-generator@2.0.4/dist/qrcode.min.mjs';
export const QR_LIB = {
  name: 'qrcode-generator',
  version: '2.0.4',
  licence: 'MIT',
  url: QR_LIB_URL,
  bytes: 22033,
};

export function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// Render an encoded QR (qrcode-generator instance) as a compact SVG
// string: white quiet zone + navy modules for maximum scan contrast.
export function buildQrSvg(qr, {
  cellSize = 8,
  quietModules = 4,
  dark = '#0a1830',
  light = '#ffffff',
  label = 'Pairing QR code',
} = {}) {
  const count = qr.getModuleCount();
  const size = (count + quietModules * 2) * cellSize;
  let path = '';
  for (let r = 0; r < count; r += 1) {
    let runStart = null;
    for (let c = 0; c <= count; c += 1) {
      const darkCell = c < count && qr.isDark(r, c);
      if (darkCell && runStart === null) runStart = c;
      if (!darkCell && runStart !== null) {
        const x = (runStart + quietModules) * cellSize;
        const y = (r + quietModules) * cellSize;
        const w = (c - runStart) * cellSize;
        path += `M${x} ${y}h${w}v${cellSize}h-${w}z`;
        runStart = null;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeHtml(label)}"><rect width="${size}" height="${size}" fill="${light}"/><path d="${path}" fill="${dark}"/></svg>`;
}

export function pairingTextFallback(url, code = '') {
  const safeUrl = escapeHtml(url);
  const safeCode = escapeHtml(code);
  return `<div class="qr-fallback"><p>QR unavailable — open this link on your phone:</p><p><a href="${safeUrl}">${safeUrl}</a></p>${safeCode ? `<p>Pairing code: <strong>${safeCode}</strong></p>` : ''}</div>`;
}

// Render the pairing QR into el. Dynamically imports the CDN library;
// on any failure falls back to text (pairing URL + code) and reports
// { ok: false, mode: 'text' }. importImpl is injectable for tests.
export async function renderPairingQr(el, url, { code = '', importImpl = null, cellSize = 8 } = {}) {
  if (!el) throw new Error('renderPairingQr requires a target element');
  try {
    const mod = importImpl ? await importImpl(QR_LIB_URL) : await import(/* @vite-ignore */ QR_LIB_URL);
    const qrcode = mod?.default ?? mod?.qrcode;
    if (typeof qrcode !== 'function') throw new Error('QR library did not expose a qrcode factory');
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    el.innerHTML = buildQrSvg(qr, {
      cellSize,
      label: `Pairing QR code${code ? ` for code ${code}` : ''}`,
    });
    return { ok: true, mode: 'qr' };
  } catch (err) {
    el.innerHTML = pairingTextFallback(url, code);
    return { ok: false, mode: 'text', error: err?.message ?? String(err) };
  }
}
