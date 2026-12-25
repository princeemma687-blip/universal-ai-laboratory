// v1.0.3 — Prince's real-phone verdict fixes (22 Dec 2026):
// external Google sign-in route, bench scrolling, status-bar safe area,
// plain-language copy (no library names in the UI), hand-only privacy
// camera view, One Euro landmark smoothing, gesture-first bench.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  WEB_APP_URL, EXTERNAL_SIGNIN_MESSAGE,
  isEmbeddedWebView, signInRoute,
} from '../src/firebase.js';
import {
  createOneEuroLandmarkSmoother, oneEuroAlpha, gestureOptionsForSensitivity,
} from '../src/gestures.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const ANDROID_WEBVIEW_UA = 'Mozilla/5.0 (Linux; Android 14; Infinix X6525 Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36';
const ANDROID_CHROME_UA = 'Mozilla/5.0 (Linux; Android 14; Infinix X6525) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

test('sign-in: embedded app browser is detected, real browsers are not', () => {
  assert.equal(isEmbeddedWebView(ANDROID_WEBVIEW_UA), true);
  assert.equal(isEmbeddedWebView('', 'appassets.androidplatform.net'), true);
  assert.equal(isEmbeddedWebView(ANDROID_CHROME_UA), false);
  assert.equal(isEmbeddedWebView(DESKTOP_UA), false);
});

test('sign-in: route picks bridge, then external window, then popup', () => {
  assert.equal(signInRoute({ bridge: { openExternal() {} }, userAgent: ANDROID_WEBVIEW_UA }), 'external-bridge');
  assert.equal(signInRoute({ userAgent: ANDROID_WEBVIEW_UA }), 'external-window');
  assert.equal(signInRoute({ hostname: 'appassets.androidplatform.net' }), 'external-window');
  assert.equal(signInRoute({ userAgent: ANDROID_CHROME_UA }), 'popup');
  assert.equal(signInRoute({ userAgent: DESKTOP_UA, hostname: 'princeemma687-blip.github.io' }), 'popup');
  assert.match(WEB_APP_URL, /^https:\/\/princeemma687-blip\.github\.io\/universal-ai-laboratory\/$/);
  assert.match(EXTERNAL_SIGNIN_MESSAGE, /browser/);
});

test('android shell: bridge, insets padding and themed system bars exist', () => {
  const java = read('android-manual/MainActivity.java');
  assert.match(java, /addJavascriptInterface\(new AndroidBridge\(\), "AndroidBridge"\)/);
  assert.match(java, /@JavascriptInterface\s+public void openExternal/);
  assert.match(java, /Intent\.ACTION_VIEW/);
  assert.match(java, /setOnApplyWindowInsetsListener/);
  assert.match(java, /getSystemWindowInsetTop/);
  assert.match(java, /setStatusBarColor/);
  assert.match(java, /SYSTEM_UI_FLAG_LIGHT_STATUS_BAR/);
  assert.match(java, /shouldOverrideUrlLoading/);
});

test('scroll: bench allows vertical page scroll, panels never clip, dock clearance', () => {
  const css = read('src/styles.css');
  assert.match(css, /#bench3d-container \{[^}]*touch-action: pan-y/);
  assert.match(css, /#bench3d-container canvas \{[^}]*touch-action: pan-y/);
  assert.doesNotMatch(css, /\.panel-body \{[^}]*max-height/);
  assert.doesNotMatch(css, /\.panel-body \{[^}]*overflow: hidden/);
  assert.match(css, /main \{ padding: 12px 12px calc\(210px \+ env\(safe-area-inset-bottom/);
  const bench3d = read('src/bench3d.js');
  assert.match(bench3d, /touchAction = 'pan-y'/);
});

test('safe area: header clears the status bar in CSS', () => {
  const css = read('src/styles.css');
  assert.match(css, /env\(safe-area-inset-top/);
  assert.match(css, /header \{[^}]*safe-area-inset-top/);
});

test('privacy: raw camera video is never displayed, hand-only view is labelled', () => {
  const css = read('src/styles.css');
  assert.match(css, /\.camera-stack video, #camera-video-2 \{[^}]*opacity: 0/);
  const html = read('index.html');
  assert.match(html, /privacy-badge/);
  assert.match(html, /your face and body never show/i);
  const companion = read('companion.html');
  assert.match(companion, /video#preview \{[^}]*opacity: 0/);
  assert.match(companion, /never shown/i);
  const tracking = read('src/handtracking.js');
  assert.match(tracking, /drawPrivacyBackdrop/);
  assert.match(tracking, /only your hand is drawn/i);
});

test('bench gesture mode: start button + pill, no self-video on the bench', () => {
  const html = read('index.html');
  assert.match(html, /id="btn-bench-gesture"/);
  assert.match(html, /id="gesture-pill"/);
  const benchSection = html.slice(html.indexOf('id="bench"'), html.indexOf('id="right-rail"'));
  assert.doesNotMatch(benchSection, /<video/);
  const app = read('src/app.js');
  assert.match(app, /updateGesturePill/);
  assert.match(app, /btn-bench-gesture/);
});

test('copy: no library or infrastructure names in user-visible text', () => {
  const banned = /\b(mediapipe|three\.js|webgl|wasm|firebase|firestore|gstatic|web speech|mediarecorder|webm|cdn|sdk|webrtc|signaling server)\b/i;
  // HTML visible text: strip scripts/styles/tags.
  for (const file of ['index.html', 'companion.html']) {
    const text = read(file)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(text, banned, `${file} visible text`);
  }
  // JS string literals (excluding URLs) in the UI-facing modules.
  for (const file of ['src/app.js', 'src/firebase.js']) {
    const src = read(file).replace(/\/\/.*$/gm, '');
    const strings = [...src.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)]
      .map((m) => m[1] ?? m[2] ?? m[3] ?? '')
      .filter((s) => !s.includes('://') && !s.includes('${') && !s.startsWith('./') && !s.endsWith('.js') && !(s.includes('/') && !s.includes(' ')) && !/\.(webm|json|png|svg)$/.test(s));
    for (const s of strings) assert.doesNotMatch(s, banned, `${file}: "${s}"`);
  }
});

test('smoothing: One Euro kills jitter at rest and follows fast motion', () => {
  const hand = (x, y) => Array.from({ length: 21 }, () => ({ x, y, z: 0 }));
  const smoother = createOneEuroLandmarkSmoother();
  let out = smoother.update(hand(0.5, 0.5), 0);
  // Jitter around a still hand: output moves far less than the input noise.
  let maxOut = 0;
  for (let i = 1; i <= 30; i += 1) {
    const noisy = 0.5 + (i % 2 === 0 ? 0.01 : -0.01);
    out = smoother.update(hand(noisy, 0.5), i * 33);
    maxOut = Math.max(maxOut, Math.abs(out[0].x - 0.5));
  }
  assert.ok(maxOut < 0.004, `jitter leaked through: ${maxOut}`);
  // Fast deliberate move: output closes most of the gap within a few frames.
  for (let i = 31; i <= 40; i += 1) out = smoother.update(hand(0.9, 0.5), i * 33);
  assert.ok(out[0].x > 0.8, `fast motion lagged: ${out[0].x}`);
  assert.ok(oneEuroAlpha(1.4, 1 / 30) > 0 && oneEuroAlpha(1.4, 1 / 30) < 1);
  assert.equal(gestureOptionsForSensitivity(1).smoothingMode, 'oneeuro');
});

test('version: 1.0.5 everywhere it ships', () => {
  assert.match(read('electron/package.json'), /"version":"1\.0\.5"/);
  assert.match(read('electron/installer.nsi'), /Setup 1\.0\.5\.exe/);
  assert.match(read('tools/build-packages.sh'), /--version-code 6 --version-name 1\.0\.5/);
  assert.match(read('tools/build-packages.sh'), /Universal-AI-Laboratory-1\.0\.5\.apk/);
});
