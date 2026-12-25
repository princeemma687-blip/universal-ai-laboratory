// Universal AI Laboratory — in-app issue report (v1.0.4, Prince's request).
// A bounded, timestamped event/error log from app start, formatted into a
// ready-to-paste report so Prince can copy it and send it for fixing.
// No credentials or tokens ever enter the report: token-like strings are
// redacted on the way in. Pure logic, unit-tested in Node.

export const APP_VERSION = '1.0.5';

const TOKEN_PATTERNS = [
  /\b(?:api[_-]?key|token|secret|password|authorization)\b\s*[:=]\s*\S+/gi,
  /\b[A-Za-z0-9_-]{32,}\b/g, // long opaque strings (keys, session ids)
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, // JWTs
];

export function redactSensitive(text) {
  let out = String(text ?? '');
  for (const pattern of TOKEN_PATTERNS) out = out.replace(pattern, '[removed]');
  return out;
}

export function createIssueLog({ maxEntries = 300, now = () => Date.now() } = {}) {
  const startedAtMs = now();
  const entries = [];
  let errorCount = 0;

  function push(kind, message) {
    const entry = {
      atMs: now(),
      elapsedSec: Math.max(0, Math.round((now() - startedAtMs) / 1000)),
      kind,
      message: redactSensitive(message).slice(0, 500),
    };
    // Dedupe identical consecutive entries (repeated prompts, fps notes).
    const last = entries[entries.length - 1];
    if (last && last.kind === entry.kind && last.message === entry.message) return entry;
    entries.push(entry);
    while (entries.length > maxEntries) entries.shift();
    return entry;
  }

  return {
    startedAtMs,
    get entries() { return [...entries]; },
    get errorCount() { return errorCount; },
    log(kind, message) { return push(kind, message); },
    event(message) { return push('event', message); },
    error(err, context = '') {
      errorCount += 1;
      const message = err?.message ?? String(err ?? 'Unknown error');
      const stack = err?.stack ? ` | ${String(err.stack).split('\n').slice(0, 4).join(' <- ')}` : '';
      return push('error', `${context ? `${context}: ` : ''}${message}${stack}`);
    },
    buildReport({ version = APP_VERSION, device = {}, state = {} } = {}) {
      const lines = [];
      lines.push('Universal AI Laboratory - problem report');
      lines.push(`App version: ${version}`);
      lines.push(`Session started: ${new Date(startedAtMs).toISOString()}`);
      lines.push(`Report made: ${new Date(now()).toISOString()}`);
      if (device.userAgent) lines.push(`Device/browser: ${redactSensitive(device.userAgent)}`);
      if (device.screen) lines.push(`Screen: ${device.screen}`);
      if (device.language) lines.push(`Language: ${device.language}`);
      lines.push('');
      lines.push('Current state:');
      const stateEntries = Object.entries(state).filter(([, v]) => v != null && v !== '');
      if (!stateEntries.length) lines.push('- (not recorded)');
      for (const [key, value] of stateEntries) lines.push(`- ${key}: ${redactSensitive(value)}`);
      lines.push('');
      lines.push(`What happened (last ${entries.length} entries, ${errorCount} errors):`);
      if (!entries.length) lines.push('- (nothing logged yet)');
      for (const e of entries) {
        const mm = String(Math.floor(e.elapsedSec / 60)).padStart(2, '0');
        const ss = String(e.elapsedSec % 60).padStart(2, '0');
        lines.push(`[${mm}:${ss}] ${e.kind.toUpperCase()}: ${e.message}`);
      }
      lines.push('');
      lines.push('Please send this whole report for fixing. It contains no passwords or keys.');
      return lines.join('\n');
    },
  };
}
