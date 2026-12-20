import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VOICE_COMMANDS, parseVoiceCommand, createVoiceControl, normalizeTranscript } from '../src/voice.js';

test('voice: every documented command parses from its phrases', () => {
  const cases = [
    ['add drop', 'drop'],
    ['drop', 'drop'],
    ['single drop', 'singleDrop'],
    ['start stream', 'streamStart'],
    ['stream', 'streamStart'],
    ['stop', 'streamStop'],
    ['swirl', 'swirl'],
    ['record titre', 'recordTitre'],
    ['record', 'recordTitre'],
    ['hint', 'hint'],
    ['new aliquot', 'reset'],
    ['reset', 'reset'],
  ];
  for (const [phrase, expected] of cases) {
    const parsed = parseVoiceCommand(phrase);
    assert.equal(parsed.command, expected, `"${phrase}" should map to ${expected}`);
    assert.ok(parsed.confidence > 0);
    assert.ok(parsed.matched);
  }
  // The on-screen list and the parser stay in sync.
  const listed = new Set(VOICE_COMMANDS.map((c) => c.command));
  for (const [, expected] of cases) assert.ok(listed.has(expected));
  assert.ok(VOICE_COMMANDS.every((c) => c.label && c.phrases.length && c.hint));
});

test('voice: longest phrase wins over a shorter overlapping one', () => {
  assert.equal(parseVoiceCommand('single drop').command, 'singleDrop'); // not "drop"
  assert.equal(parseVoiceCommand('stop stream').command, 'streamStop'); // not "stream"
  assert.equal(parseVoiceCommand('record titre now').command, 'recordTitre');
});

test('voice: case, punctuation and polite filler are tolerated', () => {
  assert.equal(parseVoiceCommand('SWIRL!').command, 'swirl');
  assert.equal(parseVoiceCommand('Please add a drop.').command, 'drop');
  assert.equal(parseVoiceCommand('  Swirl   the flask, please  ').command, 'swirl');
  assert.equal(parseVoiceCommand('Stop the stream').command, 'streamStop');
  assert.equal(parseVoiceCommand('Give me a hint?').command, 'hint');
  assert.equal(normalizeTranscript('  Add   DROP!! '), 'add drop');
  const embedded = parseVoiceCommand('okay now swirl it');
  assert.equal(embedded.command, 'swirl');
  assert.ok(embedded.confidence < 1, 'embedded phrases carry lower confidence than exact ones');
  assert.equal(parseVoiceCommand('swirl').confidence, 1);
});

test('voice: unknown or empty speech returns no command instead of guessing', () => {
  for (const input of ['', '   ', 'what is the weather', 'open the window', null, undefined]) {
    const parsed = parseVoiceCommand(input);
    assert.equal(parsed.command, null, `"${input}" must not produce a command`);
    assert.equal(parsed.confidence, 0);
    assert.equal(parsed.matched, null);
  }
});

test('voice: control reports unsupported when no recognizer exists', () => {
  const errors = [];
  const control = createVoiceControl({ onError: (e) => errors.push(e) });
  assert.equal(control.supported, false); // Node has no SpeechRecognition
  assert.equal(control.start(), false);
  assert.ok(errors.length >= 1);
  control.stop(); // must not throw
});

test('voice: control wires a recognizer factory through to parsed commands', () => {
  class FakeRecognition {
    constructor() { this.started = false; }
    start() { this.started = true; }
    stop() { this.started = false; }
    abort() { this.started = false; }
  }
  const received = [];
  const control = createVoiceControl({
    recognitionFactory: FakeRecognition,
    onCommand: (c) => received.push(c),
  });
  assert.equal(control.supported, true);
  assert.equal(control.start(), true);
  assert.equal(control.recognition.started, true);
  control.recognition.onresult({ results: [[{ transcript: 'Single drop!' }]] });
  assert.equal(received.length, 1);
  assert.equal(received[0].command, 'singleDrop');
  assert.equal(received[0].rawTranscript, 'Single drop!');
  control.recognition.onresult({ results: [[{ transcript: 'banana' }]] });
  assert.equal(received[1].command, null);
  control.stop();
  assert.equal(control.recognition.started, false);
});
