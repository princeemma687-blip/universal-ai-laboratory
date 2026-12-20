// Tabs + theme UI-state logic (src/ui.js): light is the default theme, each
// tab shows only its own panels, bench layouts choose one companion panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCREENS, LAYOUTS, PANEL_KEYS,
  normalizeTheme, nextTheme, normalizeScreen, normalizeLayout,
  visiblePanelsFor, canvasPalette, THEME_META_COLORS,
} from '../src/ui.js';

test('theme defaults to light and toggles cleanly', () => {
  assert.equal(normalizeTheme(undefined), 'light');
  assert.equal(normalizeTheme(null), 'light');
  assert.equal(normalizeTheme(''), 'light');
  assert.equal(normalizeTheme('light'), 'light');
  assert.equal(normalizeTheme('dark'), 'dark');
  assert.equal(normalizeTheme('DARK'), 'light');
  assert.equal(nextTheme('light'), 'dark');
  assert.equal(nextTheme('dark'), 'light');
  assert.equal(nextTheme(undefined), 'dark');
  assert.equal(THEME_META_COLORS.light, '#f4f8fc');
  assert.equal(THEME_META_COLORS.dark, '#0a1830');
});

test('screen and layout normalization fall back to bench + split', () => {
  assert.equal(normalizeScreen('teacher'), 'teacher');
  assert.equal(normalizeScreen('bogus'), 'workbench');
  assert.equal(normalizeScreen(undefined), 'workbench');
  assert.equal(normalizeLayout('camera'), 'camera');
  assert.equal(normalizeLayout('bogus'), 'split');
  for (const s of SCREENS) assert.equal(normalizeScreen(s), s);
  for (const l of LAYOUTS) assert.equal(normalizeLayout(l), l);
});

test('each tab shows only its own panels', () => {
  assert.deepEqual(visiblePanelsFor('studio', 'split').panels, ['builder', 'procedure']);
  assert.deepEqual(visiblePanelsFor('camera', 'split').panels, ['camera', 'copilot']);
  assert.deepEqual(visiblePanelsFor('notebook', 'split').panels, ['notebook']);
  assert.deepEqual(visiblePanelsFor('teacher', 'split').panels, ['teacher']);
  const results = visiblePanelsFor('results', 'split');
  assert.deepEqual(results.panels, ['notebook']);
  assert.equal(results.notebookMode, 'results');
  assert.equal(visiblePanelsFor('notebook', 'split').notebookMode, 'full');
});

test('bench layouts choose exactly one companion panel', () => {
  assert.deepEqual(visiblePanelsFor('workbench', 'split').panels, ['bench', 'procedure']);
  assert.deepEqual(visiblePanelsFor('workbench', 'bench').panels, ['bench']);
  assert.deepEqual(visiblePanelsFor('workbench', 'camera').panels, ['bench', 'camera']);
  assert.deepEqual(visiblePanelsFor('workbench', 'notebook').panels, ['bench', 'notebook']);
});

test('every panel is reachable from some tab and no tab is empty', () => {
  const reachable = new Set();
  for (const s of SCREENS) {
    for (const l of LAYOUTS) {
      const { panels } = visiblePanelsFor(s, l);
      assert.ok(panels.length >= 1, `${s}/${l} shows nothing`);
      for (const p of panels) {
        assert.ok(PANEL_KEYS.includes(p), `unknown panel ${p}`);
        reachable.add(p);
      }
    }
  }
  assert.deepEqual([...reachable].sort(), [...PANEL_KEYS].sort());
});

test('canvas palettes differ per theme and stay readable', () => {
  const light = canvasPalette('light');
  const dark = canvasPalette('dark');
  assert.notEqual(light.bg, dark.bg);
  assert.notEqual(light.text, dark.text);
  assert.equal(canvasPalette('bogus').bg, light.bg);
  for (const pal of [light, dark]) {
    for (const key of ['bg', 'benchTop', 'stand', 'line', 'text', 'muted', 'grid', 'accent', 'amber', 'meniscus']) {
      assert.match(pal[key], /^#[0-9a-f]{6}$/i, `${key} is a hex colour`);
    }
  }
});
