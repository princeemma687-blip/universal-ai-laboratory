// Universal AI Laboratory — voice commands (pure parser + guarded browser
// helper). Voice is an ADDITIONAL input channel: every command maps onto
// the same bench actions as touch and hand gestures, and touch always
// remains available. Speech recognition is the browser's Web Speech API;
// where it is missing the helper reports { supported: false } and the UI
// keeps working by touch/hand.
//
// Honest limits: recognition quality depends on the browser, microphone
// and room noise; Nigerian-accented speech and WAEC terms ("titre") may
// be misheard, which is why the parser is phrase-tolerant and the UI
// should always show the recognized command before/while it acts.

export const VOICE_COMMANDS = [
  { command: 'drop', label: 'Add drop', phrases: ['add drop', 'drop', 'add a drop'], benchAction: 'drop', hint: 'Adds about 0.10 cm3 of titrant.' },
  { command: 'singleDrop', label: 'Single drop', phrases: ['single drop', 'one drop', 'half drop'], benchAction: 'singleDrop', hint: 'Adds about 0.05 cm3 of titrant for endpoint work.' },
  { command: 'streamStart', label: 'Start stream', phrases: ['start stream', 'stream', 'open tap', 'start adding'], benchAction: 'streamTick', hint: 'Starts the fast titrant stream (repeat while held in the UI).' },
  { command: 'streamStop', label: 'Stop', phrases: ['stop stream', 'stop', 'close tap'], benchAction: null, hint: 'Stops the titrant stream.' },
  { command: 'swirl', label: 'Swirl flask', phrases: ['swirl', 'swirl flask', 'mix'], benchAction: 'swirl', hint: 'Swirls the conical flask.' },
  { command: 'recordTitre', label: 'Record titre', phrases: ['record titre', 'record', 'save titre'], benchAction: 'recordTitre', hint: 'Records the current titre in the notebook.' },
  { command: 'hint', label: 'Ask for a hint', phrases: ['hint', 'help', 'give me a hint'], benchAction: null, hint: 'Asks the copilot for a hint.' },
  { command: 'reset', label: 'New aliquot', phrases: ['new aliquot', 'reset', 'start again', 'fresh flask'], benchAction: 'resetAliquot', hint: 'Empties the flask for a fresh aliquot (recorded titres are kept).' },
];

// Longest phrases first so "single drop" beats "drop" when both appear in
// one utterance — with one safety exception: stop phrases are checked
// before everything else, so "stop the stream" stops the stream instead
// of matching the bare word "stream" and starting it.
const PHRASE_INDEX = VOICE_COMMANDS
  .flatMap((entry) => entry.phrases.map((phrase) => ({ phrase, command: entry.command })))
  .sort((a, b) => {
    const stopFirst = (x) => (x.command === 'streamStop' ? 0 : 1);
    return stopFirst(a) - stopFirst(b) || b.phrase.length - a.phrase.length;
  });

export function normalizeTranscript(transcript) {
  return String(transcript ?? '')
    .toLowerCase()
    .replace(/[.,!?;:'"()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// parseVoiceCommand(transcript) -> { command, confidence, matched, transcript }
// confidence is a simple match-quality signal (1 = whole utterance is the
// phrase, 0.8 = phrase found inside a longer utterance), not a speech
// recognizer probability. Unknown speech returns command:null so the UI
// can ignore it instead of guessing an action.
export function parseVoiceCommand(transcript) {
  const normalized = normalizeTranscript(transcript);
  if (!normalized) return { command: null, confidence: 0, matched: null, transcript: normalized };
  const padded = ` ${normalized} `;
  for (const { phrase, command } of PHRASE_INDEX) {
    if (normalized === phrase) {
      return { command, confidence: 1, matched: phrase, transcript: normalized };
    }
    if (padded.includes(` ${phrase} `)) {
      return { command, confidence: 0.8, matched: phrase, transcript: normalized };
    }
  }
  return { command: null, confidence: 0, matched: null, transcript: normalized };
}

// createVoiceControl({ onCommand, onError, recognitionFactory, lang })
// Browser helper around webkitSpeechRecognition / SpeechRecognition.
// recognitionFactory is injectable for tests. Returns an object with
// { supported, start, stop, abort, recognition }. start() returns false
// (and calls onError) when unsupported or when the browser refuses.
export function createVoiceControl({ onCommand = () => {}, onError = () => {}, recognitionFactory = null, lang = 'en-GB' } = {}) {
  const Factory = recognitionFactory
    ?? globalThis.SpeechRecognition
    ?? globalThis.webkitSpeechRecognition
    ?? null;
  if (!Factory) {
    return {
      supported: false,
      recognition: null,
      start() { onError(new Error('Speech recognition is not supported in this browser.')); return false; },
      stop() {},
      abort() {},
    };
  }

  let recognition;
  try {
    recognition = new Factory();
  } catch {
    try { recognition = Factory(); } catch (err) {
      return {
        supported: false, recognition: null,
        start() { onError(err); return false; }, stop() {}, abort() {},
      };
    }
  }
  if (!recognition || typeof recognition.start !== 'function') {
    return {
      supported: false, recognition: null,
      start() { onError(new Error('Speech recognition could not be created.')); return false; },
      stop() {}, abort() {},
    };
  }

  recognition.lang = lang;
  recognition.interimResults = false;
  recognition.continuous = false;
  recognition.maxAlternatives = 1;

  recognition.onresult = (event) => {
    const results = event?.results ?? [];
    const last = results[results.length - 1];
    const transcript = last?.[0]?.transcript ?? '';
    const parsed = parseVoiceCommand(transcript);
    onCommand({ ...parsed, rawTranscript: transcript });
  };
  recognition.onerror = (event) => {
    onError(event?.error ? new Error(`Speech recognition error: ${event.error}`) : event);
  };

  return {
    supported: true,
    recognition,
    start() {
      try { recognition.start(); return true; } catch (err) { onError(err); return false; }
    },
    stop() { try { recognition.stop(); } catch { /* already stopped */ } },
    abort() { try { recognition.abort?.(); } catch { /* already stopped */ } },
  };
}
