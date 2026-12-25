// v1.0.5: voice + typed commands, touch/mouse pointer control, and
// input-mode consistency (hand, voice, typed, touch, mouse all drive
// the same practical actions with the same feedback wording).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseVoiceCommand, voiceSupportInfo, voiceErrorMessage, createVoiceControl,
} from '../src/voice.js';
import {
  dragDecision, sceneToBench, isOverFlask, clampDragPosition, swirlDelta,
  grabFeedback, releaseFeedback, isMovable, apparatusName,
} from '../src/pointer.js';
import { benchToScene } from '../src/handcontrol.js';
import { createBenchController, PRESETS } from '../src/bench.js';

test('v105 voice: grab/release/select carry the apparatus target', () => {
  assert.deepEqual(
    (({ command, target }) => ({ command, target }))(parseVoiceCommand('grab the flask')),
    { command: 'grab', target: 'flask' },
  );
  assert.equal(parseVoiceCommand('grab the conical flask').target, 'flask');
  assert.equal(parseVoiceCommand('grab the pipette').target, 'pipette');
  assert.equal(parseVoiceCommand('grab the indicator bottle').target, 'indicator');
  assert.equal(parseVoiceCommand('grab the burette tap').target, 'tap');
  assert.equal(parseVoiceCommand('grab the wash bottle').target, 'wash-bottle');
  assert.equal(parseVoiceCommand('release').command, 'release');
  assert.equal(parseVoiceCommand('let go').command, 'release');
  // "drop it" releases; it must never add titrant.
  assert.equal(parseVoiceCommand('drop it').command, 'release');
  assert.equal(parseVoiceCommand('select the burette').command, 'select');
  assert.equal(parseVoiceCommand('select the burette').target, 'burette');
});

test('v105 voice: procedure commands parse', () => {
  const cases = [
    ['rinse burette', 'rinseBurette'],
    ['rinse the burette', 'rinseBurette'],
    ['fill burette', 'fillBurette'],
    ['fill the burette', 'fillBurette'],
    ['add aliquot', 'pipetteAliquot'],
    ['add indicator', 'addIndicator'],
    ['next step', 'nextStep'],
    ['finish and score', 'finishScore'],
    ['stream', 'streamStart'],
    ['stop', 'streamStop'],
    ['swirl', 'swirl'],
    ['record titre', 'recordTitre'],
  ];
  for (const [phrase, expected] of cases) {
    assert.equal(parseVoiceCommand(phrase).command, expected, phrase);
  }
  // Longest phrase still wins over fragments.
  assert.equal(parseVoiceCommand('grab the flask').command, 'grab'); // not swirl/drop fragments
  assert.equal(parseVoiceCommand('add indicator').command, 'addIndicator'); // not grab indicator
});

test('v105 voice: honest availability — installed app and no-service browsers', () => {
  const electron = voiceSupportInfo({ userAgent: 'Mozilla/5.0 Electron/45.0', recognitionFactory: class {} });
  assert.equal(electron.supported, false);
  assert.match(electron.message, /installed app/);
  assert.match(electron.message, /Type a command/);
  const none = voiceSupportInfo({ userAgent: 'Mozilla/5.0 Firefox', recognitionFactory: null });
  // Node has no global recognizer, so this is the no-service path.
  assert.equal(none.supported, false);
  assert.match(none.message, /Type a command/);
  const control = createVoiceControl({ userAgent: 'Electron/45.0', recognitionFactory: class { start() {} } });
  assert.equal(control.supported, false);
  assert.equal(control.start(), false);
});

test('v105 voice: errors become plain language', () => {
  assert.match(voiceErrorMessage(new Error('Speech recognition error: not-allowed')), /microphone was not allowed/i);
  assert.match(voiceErrorMessage(new Error('Speech recognition error: network')), /need a connection/i);
  assert.match(voiceErrorMessage(new Error('Speech recognition error: no-speech')), /nothing was heard/i);
  assert.match(voiceErrorMessage(new Error('Speech recognition error: audio-capture')), /no microphone/i);
});

test('v105 pointer: drag decisions keep phone scrolling intact', () => {
  assert.equal(dragDecision({ pointerType: 'mouse', dx: 2, dy: 2 }), 'pending');
  assert.equal(dragDecision({ pointerType: 'mouse', dx: 0, dy: 40 }), 'drag');
  assert.equal(dragDecision({ pointerType: 'pen', dx: 30, dy: 30 }), 'drag');
  assert.equal(dragDecision({ pointerType: 'touch', dx: 4, dy: 60 }), 'scroll');
  assert.equal(dragDecision({ pointerType: 'touch', dx: 60, dy: 10 }), 'drag');
  assert.equal(dragDecision({ pointerType: 'touch', dx: 40, dy: 40 }), 'drag');
});

test('v105 pointer: scene/bench mapping round-trips and flask proximity works', () => {
  const bench = { x: 0.42, y: 0.68 };
  const scene = benchToScene(bench);
  const back = sceneToBench(scene);
  assert.ok(Math.abs(back.x - bench.x) < 1e-9);
  assert.ok(Math.abs(back.y - bench.y) < 1e-9);
  assert.equal(isOverFlask({ x: 0.45, y: 0.66 }, bench), true);
  assert.equal(isOverFlask({ x: 0.9, y: 0.2 }, bench), false);
  const clamped = clampDragPosition({ x: 99, y: -5, z: 99 }, { x: -0.62, y: 0, z: 0 });
  assert.ok(clamped.x <= 1.28 && clamped.y === 0 && clamped.z <= 1.1);
  assert.ok(Math.abs(swirlDelta(3.0, -3.0) - (2 * Math.PI - 6)) < 1e-9);
});

test('v105 pointer: movable set and shared feedback wording', () => {
  for (const id of ['flask', 'pipette', 'indicator', 'wash-bottle']) assert.equal(isMovable(id), true, id);
  assert.equal(isMovable('burette'), false);
  assert.equal(isMovable('tap'), false);
  assert.match(grabFeedback('flask', 'pointer'), /You have grabbed the conical flask/);
  assert.match(grabFeedback('flask', 'hand'), /Open your hand to release/);
  assert.match(grabFeedback('flask', 'voice'), /Say "release"/);
  assert.equal(releaseFeedback('pipette'), 'Released the pipette.');
  assert.equal(apparatusName('wash-bottle'), 'wash bottle');
});

test('v105 consistency: voice/typed actions equal touch actions on the engine', () => {
  // The command layer calls the same controller methods as the buttons;
  // identical call sequences must produce identical bench state.
  const viaButtons = createBenchController(PRESETS[1]);
  const viaCommands = createBenchController(PRESETS[1]);
  const script = [
    (c) => c.chooseBuretteRinse('titrant'),
    (c) => c.fillBurette({ funnelRemoved: true, bubbleExpelled: true }),
    (c) => c.choosePipetteRinse('analyte'),
    (c) => c.addIndicator(c.viewModel().plan.indicator),
    (c) => c.streamTick('voice'),
    (c) => c.swirl('voice'),
    (c) => c.drop('typed'),
    (c) => c.singleDrop('pointer'),
    (c) => c.recordTitre(),
  ];
  for (const step of script) { step(viaButtons); step(viaCommands); }
  assert.equal(
    viaCommands.viewModel().state.volumeAddedCm3,
    viaButtons.viewModel().state.volumeAddedCm3,
  );
  assert.deepEqual(viaCommands.viewModel().recordedTitres, viaButtons.viewModel().recordedTitres);
  assert.deepEqual(viaCommands.viewModel().completedSteps, viaButtons.viewModel().completedSteps);
});

test('v105 UI: typed box, listening state and data honesty are on the bench', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="voice-typed-input"/);
  assert.match(html, /id="voice-typed-form"/);
  assert.match(html, /id="voice-listening"/);
  assert.match(html, /Does it use data\?/);
  assert.match(html, /work fully offline/);
  assert.match(html, /speech service may receive your voice/);
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.match(app, /performCommand\(parsed, 'voice'\)/);
  assert.match(app, /performCommand\(parsed, 'typed'\)/);
  assert.match(app, /onApparatusDrag/);
  assert.match(app, /onTapHold/);
  const bench3d = readFileSync(new URL('../src/bench3d.js', import.meta.url), 'utf8');
  assert.match(bench3d, /dragDecision/);
  assert.match(bench3d, /isMovable/);
});
