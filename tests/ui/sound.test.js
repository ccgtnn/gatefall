import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import test from 'node:test';
import { CUES, createSoundEffects } from '../../docs/ui/sound.js';

function audioStub() {
  const tones = [];
  const gains = [];
  const samples = [];
  const param = {
    setValueAtTime(value) { this.value = value; },
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  };
  const node = { connect() {}, disconnect() {} };
  const context = {
    state: 'suspended', currentTime: 0, destination: {},
    resume() { this.state = 'running'; return Promise.resolve(); },
    createGain() {
      const gain = { ...param };
      gains.push(gain);
      return { ...node, gain };
    },
    async decodeAudioData(bytes) { return { bytes }; },
    createBufferSource() {
      return {
        ...node,
        connect(output) { this.output = output; },
        start() { samples.push(this); },
      };
    },
    createOscillator() {
      const frequency = { ...param };
      return { ...node, frequency, start() { tones.push(frequency.value); }, stop() {} };
    },
  };
  return { tones, gains, samples, context, AudioContext: function () { return context; } };
}

function mockSampleRequests(t) {
  return t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(4),
  }));
}

test('all 16 cues have nonempty samples within the audio size budget', async () => {
  const kinds = Object.keys(CUES);
  assert.equal(kinds.length, 16);
  let bytes = 0;
  for (const kind of kinds) {
    const file = await stat(new URL(`../../docs/sounds/${kind}.mp3`, import.meta.url));
    assert.ok(file.isFile() && file.size > 0, kind);
    bytes += file.size;
  }
  assert.ok(bytes <= 400_000, `${bytes} bytes`);
});

test('samples load after unlock, share the volume node, and reuse decoded buffers', async (t) => {
  const fetchSample = mockSampleRequests(t);
  const { tones, gains, samples, context, AudioContext } = audioStub();
  const decode = t.mock.method(context, 'decodeAudioData');
  const sounds = createSoundEffects(true, AudioContext);
  await sounds.play({ type: 'play' });
  assert.equal(fetchSample.mock.callCount(), 0);
  await sounds.unlock();
  assert.equal(fetchSample.mock.callCount(), 0);

  await Promise.all(['play', 'damage', 'pass', 'play'].map((type) => sounds.play({ type })));
  await sounds.play({ type: 'round-end', winner: 'bot' });
  await sounds.play({ type: 'round-end', winner: null });
  await sounds.play({ type: 'round-end', winner: 'human' });
  context.currentTime = .1;
  await sounds.play({ type: 'play' });

  assert.deepEqual(fetchSample.mock.calls.map(({ arguments: [url] }) => url),
    ['./sounds/play.mp3', './sounds/damage.mp3', './sounds/pass.mp3', './sounds/win.mp3']);
  assert.equal(decode.mock.callCount(), 4);
  assert.equal(samples.length, 5);
  assert.strictEqual(samples[0].buffer, samples[4].buffer);
  assert.ok(samples.every(({ output }) => output.gain === gains[0]));
  assert.deepEqual(tones, []);
});

test('muting silences the output and skips cues while disabled or still loading', async (t) => {
  const fetchSample = mockSampleRequests(t);
  const { samples, gains, AudioContext } = audioStub();
  const sounds = createSoundEffects(false, AudioContext);
  await sounds.unlock();
  assert.equal(gains.length, 0);
  sounds.setEnabled(true);
  await sounds.unlock();
  const pending = sounds.play({ type: 'play' });
  sounds.setEnabled(false);
  await sounds.play({ type: 'damage' });
  await pending;
  assert.equal(gains[0].value, 0);
  assert.equal(fetchSample.mock.callCount(), 1);
  assert.equal(samples.length, 0);
  sounds.setEnabled(true);
  await sounds.play({ type: 'damage' });
  assert.equal(samples.length, 1);
});

test('volume changes update the live mix and the sound check plays the card sample', async (t) => {
  const fetchSample = mockSampleRequests(t);
  const { samples, gains, AudioContext } = audioStub();
  const sounds = createSoundEffects(true, AudioContext);
  await sounds.testSound();
  assert.equal(gains[0].value, .3);
  sounds.setVolume(.72);
  assert.equal(gains[0].value, .72);
  sounds.setEnabled(false);
  sounds.setVolume(.42);
  assert.equal(gains[0].value, 0);
  sounds.setEnabled(true);
  assert.equal(gains[0].value, .42);
  assert.equal(samples.length, 1);
  assert.equal(fetchSample.mock.calls[0].arguments[0], './sounds/play.mp3');
});

test('failed requests and failed decodes fall back to the corresponding synthesized cues', async (t) => {
  const { tones, samples, context, AudioContext } = audioStub();
  const fetchSample = mockSampleRequests(t);
  fetchSample.mock.mockImplementationOnce(async () => { throw new Error('offline'); });
  fetchSample.mock.mockImplementationOnce(async () => ({ ok: false, status: 404 }), 1);
  const decode = t.mock.method(context, 'decodeAudioData', async () => { throw new Error('invalid audio'); });
  const sounds = createSoundEffects(true, AudioContext);
  await sounds.unlock();
  await sounds.play({ type: 'damage', amount: 4 });
  await sounds.play({ type: 'damage', amount: 5 });
  await sounds.play({ type: 'armor', amount: -2, armor: 0 });
  await sounds.play({ type: 'match-end', result: 'loss' });
  assert.deepEqual(fetchSample.mock.calls.map(({ arguments: [url] }) => url),
    ['./sounds/damage.mp3', './sounds/damage-heavy.mp3', './sounds/armor-break.mp3', './sounds/match-loss.mp3']);
  assert.equal(decode.mock.callCount(), 2);
  assert.deepEqual(tones, [165, 102, 76, 900, 680, 330, 262, 196]);
  assert.equal(samples.length, 0);
});
