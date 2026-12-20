// Universal AI Laboratory — UI state: tabs (screens), bench layouts, themes.
// Pure helpers (no DOM access) so tab/theme logic is unit-tested in Node and
// shared by app.js. The tab bar shows ONE screen at a time; the bench layout
// switcher chooses a companion panel beside the bench inside the Bench tab.

export const SCREENS = ['studio', 'workbench', 'camera', 'notebook', 'teacher', 'results'];
export const LAYOUTS = ['split', 'bench', 'camera', 'notebook'];
export const THEMES = ['light', 'dark'];

// Panel keys map to DOM regions in index.html:
// builder/procedure = Practical Studio sections, bench = 3D Workbench,
// camera/copilot = Camera Centre sections, notebook, teacher.
export const PANEL_KEYS = ['builder', 'procedure', 'bench', 'camera', 'copilot', 'notebook', 'teacher'];

export function normalizeTheme(value) {
  return value === 'dark' ? 'dark' : 'light';
}

export function nextTheme(current) {
  return normalizeTheme(current) === 'dark' ? 'light' : 'dark';
}

export function normalizeScreen(value) {
  return SCREENS.includes(value) ? value : 'workbench';
}

export function normalizeLayout(value) {
  return LAYOUTS.includes(value) ? value : 'split';
}

// Which panels a tab shows. Bench layouts pick one companion panel so the
// titration workflow (procedure steps, camera, notebook) stays one glance
// away without turning the app back into one long scroll.
export function visiblePanelsFor(screen, layout) {
  const s = normalizeScreen(screen);
  const l = normalizeLayout(layout);
  switch (s) {
    case 'studio':
      return { panels: ['builder', 'procedure'], notebookMode: 'full' };
    case 'camera':
      return { panels: ['camera', 'copilot'], notebookMode: 'full' };
    case 'notebook':
      return { panels: ['notebook'], notebookMode: 'full' };
    case 'results':
      return { panels: ['notebook'], notebookMode: 'results' };
    case 'teacher':
      return { panels: ['teacher'], notebookMode: 'full' };
    case 'workbench':
    default: {
      const companion = { split: ['procedure'], bench: [], camera: ['camera'], notebook: ['notebook'] }[l];
      return { panels: ['bench', ...companion], notebookMode: 'full' };
    }
  }
}

// Canvas palettes so the 2D bench, meniscus, pH and sparkline drawings read
// well on both themes. The 3D bench keeps its own numeric palette.
export function canvasPalette(theme) {
  if (normalizeTheme(theme) === 'dark') {
    return {
      bg: '#0d1f38', benchTop: '#10233d', stand: '#8fb8d8', line: '#cfe8ff',
      text: '#e8f4ff', muted: '#9db8d2', grid: '#1e3a5c', accent: '#39c2d7',
      amber: '#ffd166', meniscus: '#ffffff',
    };
  }
  return {
    bg: '#eef5fb', benchTop: '#d7e6f2', stand: '#5b7d9c', line: '#2c5f7c',
    text: '#10233b', muted: '#4d6a86', grid: '#c3d7e8', accent: '#0b7a94',
    amber: '#b97d10', meniscus: '#10233b',
  };
}

export const THEME_META_COLORS = { light: '#f4f8fc', dark: '#0a1830' };
