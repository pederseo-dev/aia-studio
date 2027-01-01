// The ears of a character (decision 30): when a turn is over, the component that listens, and the .zip it goes in. tinyasr does not run here.

import fs from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTurns } from '../src/core/turns.js';
import { EARS_PARTS } from '../src/core/ears.js';
import { packVoice, unpackVoice } from '../src/core/voicePack.js';
import { exportFile } from '../src/core/export.js';
import { newDocument } from '../src/core/document.js';
import { applyOps } from '../src/core/operations.js';
import { loadSchema } from '../server/schema.js';
import { bundleRuntime } from '../server/bundle.js';

/** What happens in a turn, with the clock by hand. @param {import('node:test').TestContext} t */
function turnsOf(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  /** @type {string[]} */
  const log = [];
  const turns = createTurns({ onHearing: (text) => log.push(`… ${text}`), onSaid: (text) => log.push(text) });
  return { turns, log, pass: (/** @type {number} */ seconds) => t.mock.timers.tick(seconds * 1000) };
}

test('a turn is over after a pause: shorter when it is likely the end, and once', (t) => {
  const { turns, log, pass } = turnsOf(t);
  turns.hear('Hola', turns.turn);
  turns.pause(0.9, turns.turn);
  pass(0.6);
  assert.deepEqual(log, ['… Hola']);
  pass(0.2);
  assert.deepEqual(log, ['… Hola', 'Hola']);
  turns.hear('Mira...', turns.turn);
  turns.pause(0.2, turns.turn);
  pass(1);
  assert.equal(log.length, 3, 'it may go on');
  pass(0.2);
  assert.equal(log.at(-1), 'Mira', 'with no dots at its end');
  pass(10);
  assert.equal(log.length, 4);
});

test('a turn goes on with new words, with sound whose text has not come, and while the computer is behind', (t) => {
  const { turns, log, pass } = turnsOf(t);
  turns.hear('Uno', turns.turn);
  turns.pause(0.9, turns.turn);
  pass(0.5);
  turns.hear('Uno dos', turns.turn);
  pass(1);
  assert.equal(log.length, 2, 'new words, and it waits again');
  turns.pause(0.9, turns.turn);
  pass(0.6);
  turns.gave(0.5);
  turns.went();
  pass(0.2);
  assert.equal(log.length, 2, 'there was sound just now');
  pass(0.6);
  assert.equal(log.at(-1), 'Uno dos');

  for (let i = 0; i < 20; i++) turns.gave(0);
  turns.hear('Tres', turns.turn);
  turns.pause(0.9, turns.turn);
  pass(5);
  assert.equal(log.at(-1), '… Tres', 'there is sound it has not gone through');
  for (let i = 0; i < 20; i++) turns.went();
  pass(0.4);
  assert.equal(log.at(-1), 'Tres');
  // Noise all the time does not hold it for ever.
  turns.hear('Cuatro', turns.turn);
  turns.pause(0.9, turns.turn);
  for (let i = 0; i < 30; i++) {
    turns.gave(0.5);
    turns.went();
    pass(0.1);
  }
  assert.equal(log.at(-1), 'Cuatro');
});

test('covered it hears nothing, and what was left of a turn does not come in the next one', (t) => {
  const { turns, log, pass } = turnsOf(t);
  const first = turns.turn;
  turns.hear('Hola', first);
  turns.cover(true);
  turns.hear('su propia voz', turns.turn);
  pass(5);
  turns.cover(false);
  turns.hear('Hola qué', first);
  turns.pause(1, first);
  pass(5);
  assert.deepEqual(log, ['… Hola']);
  assert.notEqual(createTurns({}).turn, turns.turn, 'nor in those of who listens next');
});

const schema = loadSchema();
const doc = applyOps(schema, newDocument({ name: 'Pip' }), [
  { op: 'create', type: 'vector', id: 'hand' },
  ...['blink', 'chat', 'dance'].map((id) => ({ op: 'create', type: 'clip', id, props: { usage: 'puppet', loop: 'loop', duration: 1, tracks: { hand: { x: [{ t: 0, value: 5 }] } } } })),
]).document;
const withVoice = (/** @type {string} */ voice) => ({ ...doc, meta: { ...doc.meta, voice } });
const store = /** @type {any} */ ({ assetUrls: async () => ({}) });
const packed = await packVoice({}, { licences: new TextEncoder().encode('THEIR LICENCE') });
const tools = /** @type {any} */ ({ runtime: bundleRuntime, voice: async () => packed, ears: async () => packed });
const made = (/** @type {any} */ document, /** @type {object} */ options) => exportFile(store, 'pip', document, /** @type {any} */ ({ format: 'component', ...options }), tools);
const textOf = (/** @type {import('../src/core/export.js').ExportFile} */ file, /** @type {string} */ name) => String(file.kit?.find((f) => f.name === name)?.data);
const load = async (/** @type {string} */ code) => import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

test('the .zip has what is taken along, and its guide and example say only that', async () => {
  const all = await made(withVoice('expressive'), { ears: true });
  assert.deepEqual(all.kit?.map((f) => f.name), ['README.md', 'pip.js', 'pip.voice', 'pip-2.voice', 'pip.ears', 'pip-2.ears', 'example.html', 'LICENCES.txt']);
  // Written one by one: a bundler takes only what it reads there.
  for (const name of ['pip.voice', 'pip-2.voice', 'pip.ears', 'pip-2.ears']) assert.ok(textOf(all, 'pip.js').includes(`new URL("./${name}", import.meta.url)`), name);
  assert.match(textOf(all, 'LICENCES.txt'), /pederseo-dev[\s\S]*THEIR LICENCE[\s\S]*THEIR LICENCE/);
  assert.match(textOf(all, 'README.md'), /does not call any AI/);
  assert.match((await load(textOf(all, 'pip.js'))).instructions, /speech recognizer/);

  const silent = await made(withVoice('expressive'), { voice: false });
  assert.deepEqual(silent.kit?.map((f) => f.name), ['README.md', 'pip.js', 'example.html', 'LICENCES.txt']);
  for (const name of ['README.md', 'pip.js', 'example.html', 'LICENCES.txt']) assert.doesNotMatch(textOf(silent, name), /\.ears\b|its ears|microphone|tinyasr|getUserMedia|\.listen\b/i, name);
  assert.match(textOf(silent, 'pip.js'), /const voice = null;/);
  assert.doesNotMatch((await load(textOf(silent, 'pip.js'))).instructions, /Spanish|\{voice/);

  // The ones with a name that says it: the background once, and how it moves while it talks.
  const example = textOf(all, 'example.html');
  assert.match(example, /perform\('\{blink\}', \{ voice: false \}\)/);
  assert.match(example, /talk\.add\('\{chat\}'\)[\s\S]*talk\.add\('\{chat: false\}'\)/);
  assert.match(example, /Do not use \{chat\}, \{blink\}: the app does/);
  const plain = textOf(await made({ ...doc, objects: [] }, {}), 'example.html');
  assert.doesNotMatch(plain, /chat: false|blink/);
  // Their code is whole, whatever goes.
  for (const page of [example, plain, textOf(silent, 'example.html')]) new Function(`return async () => {${String(/<script type="module">([\s\S]*)<\/script>/.exec(page)?.[1]).replace(/^import .*$/m, '')}}`);
});

test('who the character is goes beside the component, never inside', async () => {
  const text = 'Curious </script> and ${clumsy}.';
  const somebody = { ...doc, meta: { ...doc.meta, personality: ` ${text}\n` } };
  const all = await made(somebody, {});
  assert.deepEqual(all.kit?.map((f) => f.name), ['README.md', 'pip.js', 'personality.md', 'example.html', 'LICENCES.txt']);
  assert.equal(textOf(all, 'personality.md'), `${text}\n`);
  assert.match(textOf(all, 'README.md'), /the text of `personality\.md`/);
  assert.match(textOf(all, 'example.html'), /fetch\('\.\/personality\.md'\)[\s\S]*Who you are:\n\$\{personality\}/);
  for (const name of ['README.md', 'pip.js', 'example.html']) assert.ok(!textOf(all, name).includes('Curious'), name);
  assert.deepEqual(all.files?.map((f) => f.name), ['pip.js']);

  const nobody = await made(somebody, { personality: false });
  assert.deepEqual(nobody.kit?.map((f) => f.name), ['README.md', 'pip.js', 'example.html', 'LICENCES.txt']);
  for (const name of ['README.md', 'example.html']) assert.doesNotMatch(textOf(nobody, name), /personality/, name);
  const aia = await exportFile(store, 'pip', somebody, /** @type {any} */ ({ format: 'aia' }), tools);
  assert.doesNotMatch(String(aia.data), /Curious|personality/);
});

test('the files of the ears are whole, with their licences', async () => {
  const [model, rest] = await Promise.all(EARS_PARTS.map(async (part) => unpackVoice(fs.readFileSync(new URL(`../public/voices/tinyasr${part}.ears`, import.meta.url)))));
  assert.deepEqual([Object.keys(model.parts), Object.keys(rest.parts)], [['model'], ['vad', 'engine', 'fast', 'licences']]);
  assert.ok(WebAssembly.validate(rest.parts.engine));
  assert.match(new TextDecoder().decode(rest.parts.licences), /tinyasr[\s\S]*Silero Team[\s\S]*Apache License/);
});

test('the component that listens: covered from perform until a little after it ends, and why it cannot', async (t) => {
  const { createPip } = await load(textOf(await made(doc, { ears: true }), 'pip.js'));
  /** @type {any} */
  const page = { defaultView: { requestAnimationFrame: (/** @type {any} */ f) => setTimeout(() => f(performance.now()), 5), cancelAnimationFrame: clearTimeout }, createElementNS: (/** @type {any} */ _, /** @type {string} */ tag) => element(tag) };
  const element = (/** @type {string} */ tagName) => /** @type {any} */ ({ tagName, ownerDocument: page, isConnected: true, setAttribute() {}, hasAttribute: () => false, append() {}, replaceChildren() {} });
  const pip = createPip(element('svg'), { ears: 'https://a.b/pip.ears' });
  await assert.rejects(pip.listen({ language: 'fr' }), /'es', 'en', 'it' or 'pt'/);
  await assert.rejects(pip.listen(), { code: 'unsupported' });

  // A browser with a microphone, and a worker that says what it is told.
  /** @type {any[]} */
  const given = [];
  /** @type {any} */
  let worker;
  /** @type {any} */
  let node;
  const track = { stopped: false, stop() { this.stopped = true; } };
  let allowed = false;
  class Context {
    audioWorklet = { addModule: async () => {} };
    resume = async () => {};
    close = async () => {};
    createMediaStreamSource = () => ({ connect() {} });
  }
  Object.defineProperty(Context.prototype, 'audioWorklet', { value: {} });
  const ears = await packVoice({}, { model: new Uint8Array([1]), vad: new Uint8Array([1]) });
  const was = /** @type {any} */ ({});
  const stand = /** @type {any} */ ({
    AudioContext: Context,
    AudioWorkletNode: class { port = {}; constructor() { node = this; } },
    Worker: class {
      constructor() { worker = this; }
      postMessage(/** @type {any} */ data) {
        if (data.model) setImmediate(() => this.onmessage({ data: { ready: true } }));
        else given.push(data);
      }
      terminate() {}
      onmessage(/** @type {any} */ _) {}
    },
    fetch: async () => new Response(/** @type {any} */ (ears)),
  });
  for (const name of Object.keys(stand)) was[name] = /** @type {any} */ (globalThis)[name];
  Object.assign(globalThis, stand);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => (allowed ? { getTracks: () => [track] } : Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }))) } });
  const place = element('svg');
  t.after(() => {
    place.isConnected = false;
    Object.assign(globalThis, was);
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });
  const there = createPip(place, { ears: 'https://a.b/pip.ears' });
  await assert.rejects(there.listen(), { code: 'no-permission' });
  allowed = true;
  /** @type {string[]} */
  const said = [];
  const heard = await there.listen({ onHearing: (/** @type {string} */ text) => said.push(text), hints: 'Ana' });
  assert.equal(heard.listening, true);
  assert.deepEqual([given.at(-1).hints, given.at(-1).language], ['Ana', 'es']);
  const sound = () => node.port.onmessage({ data: new Float32Array([0.5]) });
  const sounds = () => given.filter((d) => d.sound).length;
  sound();
  assert.equal(sounds(), 1);
  assert.equal(heard.level, 0.5);
  worker.onmessage({ data: { text: 'Hola', turn: given.findLast((d) => d.turn).turn } });
  assert.deepEqual(said, ['Hola']);
  // Marks alone say nothing: it goes on hearing. Words, or a script about to come, cover it.
  there.perform('{blink}');
  sound();
  assert.equal(sounds(), 2);
  const talk = there.perform();
  sound();
  assert.equal(sounds(), 2, 'covered');
  assert.equal(heard.level, 0);
  talk.add('Sí.');
  talk.end();
  await talk.finished;
  sound();
  assert.equal(sounds(), 2, 'the echo');
  await new Promise((next) => setTimeout(next, 350));
  sound();
  assert.equal(sounds(), 3);
  heard.stop();
  assert.deepEqual([heard.listening, track.stopped], [false, true]);
  // Taken out of the page, its microphone closes.
  const again = await there.listen();
  sound();
  place.isConnected = false;
  sound();
  assert.equal(again.listening, false);
});
