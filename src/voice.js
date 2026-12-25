// Universal AI Laboratory — voice + typed commands (pure parser + guarded
// browser helper). Voice is an ADDITIONAL input channel: every command maps
// onto the same bench actions as hand, touch and mouse, and those always
// remain available. Spoken recognition uses the browser's built-in speech
// service where it exists; where it does not (including inside the
// installed desktop app, which has no speech service) the helper reports
// { supported: false } with a plain-language reason and the typed command
// box keeps the same commands usable. Nothing is faked.
//
// Data honesty: when spoken recognition runs in a browser, the browser
// vendor's speech service may receive the audio (that uses data). Typed
// commands, hand tracking and the practical itself run on this device.

export const APPARATUS_VOICE_NAMES = [
  { id: 'flask', name: 'conical flask', aliases: ['conical flask', 'flask'] },
  { id: 'tap', name: 'burette tap', aliases: ['burette tap', 'tap'] },
  { id: 'burette', name: 'burette', aliases: ['burette'] },
  { id: 'pipette', name: 'pipette', aliases: ['pipette'] },
  { id: 'indicator', name: 'indicator bottle', aliases: ['indicator bottle', 'indicator'] },
  { id: 'wash-bottle', name: 'wash bottle', aliases: ['wash bottle'] },
];

export const VOICE_COMMANDS = [
  { command: 'grab', label: 'Grab apparatus', phrases: ['grab the conical flask', 'grab conical flask', 'grab the flask', 'grab flask', 'grab the burette tap', 'grab burette tap', 'grab the tap', 'grab tap', 'grab the burette', 'grab burette', 'grab the pipette', 'grab pipette', 'grab the indicator bottle', 'grab indicator bottle', 'grab the indicator', 'grab indicator', 'grab the wash bottle', 'grab wash bottle', 'pick up the flask', 'pick up flask', 'hold the flask', 'hold flask'], hint: 'Grabs the named apparatus, like closing your hand on it.' },
  { command: 'release', label: 'Release', phrases: ['release', 'release it', 'let go', 'drop it', 'put it down'], hint: 'Releases whatever you are holding.' },
  { command: 'select', label: 'Select apparatus', phrases: ['select the conical flask', 'select conical flask', 'select the flask', 'select flask', 'select the burette', 'select burette', 'select the pipette', 'select pipette', 'select the indicator bottle', 'select indicator bottle', 'select the indicator', 'select indicator', 'select the wash bottle', 'select wash bottle'], hint: 'Selects the named apparatus.' },
  { command: 'rinseBurette', label: 'Rinse burette', phrases: ['rinse the burette', 'rinse burette'], hint: 'Rinses the burette with titrant.' },
  { command: 'fillBurette', label: 'Fill burette', phrases: ['fill the burette', 'fill burette'], hint: 'Fills the burette (funnel removed, bubble expelled).' },
  { command: 'pipetteAliquot', label: 'Pipette aliquot', phrases: ['pipette the aliquot', 'pipette aliquot', 'add the aliquot', 'add aliquot', 'pipette'], hint: 'Rinses the pipette with analyte and adds the aliquot.' },
  { command: 'addIndicator', label: 'Add indicator', phrases: ['add the indicator', 'add indicator', 'put indicator'], hint: 'Adds the chosen indicator to the flask.' },
  { command: 'nextStep', label: 'Next step', phrases: ['next step', 'do the next step', 'continue'], hint: 'Does the next preparation step for you.' },
  { command: 'finishScore', label: 'Finish and score', phrases: ['finish and score', 'finish', 'score me', 'show my results', 'show results'], hint: 'Finishes the practical and shows your score.' },
  { command: 'drop', label: 'Add drop', phrases: ['add drop', 'drop', 'add a drop'], benchAction: 'drop', hint: 'Adds about 0.10 cm3 of titrant.' },
  { command: 'singleDrop', label: 'Single drop', phrases: ['single drop', 'one drop', 'half drop'], benchAction: 'singleDrop', hint: 'Adds about 0.05 cm3 of titrant for endpoint work.' },
  { command: 'streamStart', label: 'Start stream', phrases: ['start stream', 'stream', 'open tap', 'open the tap', 'start adding'], benchAction: 'streamTick', hint: 'Starts the fast titrant stream.' },
  { command: 'streamStop', label: 'Stop', phrases: ['stop stream', 'stop', 'close tap', 'close the tap'], hint: 'Stops the titrant stream.' },
  { command: 'swirl', label: 'Swirl flask', phrases: ['swirl', 'swirl flask', 'swirl the flask', 'mix'], benchAction: 'swirl', hint: 'Swirls the conical flask.' },
  { command: 'recordTitre', label: 'Record titre', phrases: ['record titre', 'record', 'save titre'], benchAction: 'recordTitre', hint: 'Records the current titre in the notebook.' },
  { command: 'hint', label: 'Ask for a hint', phrases: ['hint', 'help', 'give me a hint'], hint: 'Asks the copilot for a hint.' },
  { command: 'reset', label: 'New aliquot', phrases: ['new aliquot', 'reset', 'start again', 'fresh flask'], benchAction: 'resetAliquot', hint: 'Empties the flask for a fresh aliquot (recorded titres are kept).' },
];

function targetForPhrase(phrase) {
  for (const entry of APPARATUS_VOICE_NAMES) {
    if (entry.aliases.some((alias) => phrase.endsWith(alias))) return entry.id;
  }
  return null;
}

// Longest phrases first so "single drop" beats "drop" and "grab the flask"
// beats "flask" fragments — with one safety exception: stop phrases are
// checked before everything else, so "stop the stream" stops the stream
// instead of matching the bare word "stream" and starting it. Release is
// checked before drop so "drop it" releases instead of adding titrant.
const PHRASE_INDEX = VOICE_COMMANDS
  .flatMap((entry) => entry.phrases.map((phrase) => ({ phrase, command: entry.command, target: targetForPhrase(phrase) })))
  .sort((a, b) => {
    const rank = (x) => (x.command === 'streamStop' ? 0 : x.command === 'release' ? 1 : 2);
    return rank(a) - rank(b) || b.phrase.length - a.phrase.length;
  });

export function normalizeTranscript(transcript) {
  return String(transcript ?? '')
    .toLowerCase()
    .replace(/[.,!?;:'"()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// parseVoiceCommand(transcript) ->
// { command, target, confidence, matched, transcript }
// confidence is a simple match-quality signal (1 = whole utterance is the
// phrase, 0.8 = phrase found inside a longer utterance), not a speech
// recognizer probability. Unknown speech returns command:null so the UI
// can ignore it instead of guessing an action.
export function parseVoiceCommand(transcript) {
  const normalized = normalizeTranscript(transcript);
  if (!normalized) return { command: null, target: null, confidence: 0, matched: null, transcript: normalized };
  const padded = ` ${normalized} `;
  for (const { phrase, command, target } of PHRASE_INDEX) {
    if (normalized === phrase) {
      return { command, target, confidence: 1, matched: phrase, transcript: normalized };
    }
    if (padded.includes(` ${phrase} `)) {
      return { command, target, confidence: 0.8, matched: phrase, transcript: normalized };
    }
  }
  return { command: null, target: null, confidence: 0, matched: null, transcript: normalized };
}

// Plain-language availability check. The installed desktop app runs in a
// shell with no speech service behind it, so spoken commands honestly do
// not work there — typed commands do, and the web version in Chrome or
// Edge can listen. Never claim listening works where it cannot.
export function voiceSupportInfo(env = {}) {
  const userAgent = String(env.userAgent ?? globalThis.navigator?.userAgent ?? '');
  const hasFactory = Boolean(env.recognitionFactory
    ?? globalThis.SpeechRecognition
    ?? globalThis.webkitSpeechRecognition);
  if (/electron/i.test(userAgent)) {
    return {
      supported: false,
      reason: 'installed-app',
      message: 'Spoken commands do not work inside this installed app (it has no speech service). Type a command below instead — it does exactly the same thing. For spoken commands, open the web version in Chrome or Edge.',
    };
  }
  if (!hasFactory) {
    return {
      supported: false,
      reason: 'no-speech-service',
      message: 'This browser cannot listen for spoken commands. Type a command below instead — it does exactly the same thing. Chrome or Edge can listen.',
    };
  }
  return { supported: true, reason: 'ok', message: 'Listening… say a command. The words heard are shown here so you can check them.' };
}

export function voiceErrorMessage(error) {
  const code = String(error?.message ?? error ?? '').toLowerCase();
  if (code.includes('not-allowed') || code.includes('service-not-allowed') || code.includes('permission')) {
    return 'The microphone was not allowed. Allow the microphone to use spoken commands, or type a command below.';
  }
  if (code.includes('no-speech')) return 'Nothing was heard. Try again, a little closer to the microphone.';
  if (code.includes('audio-capture')) return 'No microphone was found. Type a command below instead.';
  if (code.includes('network')) {
    return 'The speech service could not be reached (spoken commands need a connection in this browser). Type a command below instead.';
  }
  if (code.includes('aborted')) return 'Listening stopped.';
  return 'Spoken commands hit a problem here. Type a command below instead — it does exactly the same thing.';
}

// createVoiceControl({ onCommand, onError, recognitionFactory, lang, userAgent })
// Browser helper around the built-in speech recognition. recognitionFactory
// is injectable for tests. Returns { supported, reason, message, start,
// stop, abort, recognition }. start() returns false (and calls onError)
// when unsupported or when the browser refuses.
export function createVoiceControl({ onCommand = () => {}, onError = () => {}, recognitionFactory = null, lang = 'en-GB', userAgent = undefined } = {}) {
  const info = voiceSupportInfo({ recognitionFactory, userAgent });
  if (!info.supported) {
    return {
      supported: false,
      reason: info.reason,
      message: info.message,
      recognition: null,
      start() { onError(new Error(info.message)); return false; },
      stop() {},
      abort() {},
    };
  }

  const Factory = recognitionFactory
    ?? globalThis.SpeechRecognition
    ?? globalThis.webkitSpeechRecognition;
  let recognition;
  try {
    recognition = new Factory();
  } catch {
    try { recognition = Factory(); } catch (err) {
      return {
        supported: false, reason: 'create-failed', message: voiceErrorMessage(err), recognition: null,
        start() { onError(err); return false; }, stop() {}, abort() {},
      };
    }
  }
  if (!recognition || typeof recognition.start !== 'function') {
    return {
      supported: false, reason: 'create-failed', message: voiceErrorMessage('unsupported'), recognition: null,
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
    reason: 'ok',
    message: info.message,
    recognition,
    start() {
      try { recognition.start(); return true; } catch (err) { onError(err); return false; }
    },
    stop() { try { recognition.stop(); } catch { /* already stopped */ } },
    abort() { try { recognition.abort?.(); } catch { /* already stopped */ } },
  };
}
