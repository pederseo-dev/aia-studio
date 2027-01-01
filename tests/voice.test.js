// The character's own voice (decision 21): Spanish as phonemes, the pieces a script is said in, the babble, and the script
// led by what is heard, in a tiny stand-in for the browser's sound with a clock moved by hand.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadSchema } from '../server/schema.js';
import { exportFile } from '../server/export.js';
import { bundleRuntime } from '../server/bundle.js';
import { createAia } from '../server/aia.js';
import { newDocument } from '../src/core/document.js';
import { applyOps } from '../src/core/operations.js';
import { act, createActing, finish, isOver, say } from '../src/core/perform.js';
import { createLive } from '../src/core/live.js';
import { numberWords, phonemes } from '../src/core/spanish.js';
import { babble, syllablesOf } from '../src/core/babble.js';
import { idsOf, soundOf } from '../src/core/normalVoice.js';
import { ACTORS, SPEAKERS, VOICES } from '../src/core/speakers.js';
import { askedOf, expressiveSound } from '../src/core/expressiveVoice.js';
import { MANNERS } from '../src/core/manners.js';
import { nextPiece, partsOf, speakersOf, voiceOf } from '../src/core/voice.js';
import { fromBase64, packVoice, toBase64, unpackVoice } from '../src/core/voicePack.js';
import { componentModule, instructionsOf } from '../src/core/component.js';
import { partAt } from '../src/runtime/files.js';
import { createSpeaker } from '../src/runtime/speaker.js';

const schema = loadSchema();
const file = (/** @type {string} */ kind) => new Uint8Array(fs.readFileSync(`public/voices/${kind}.voice`));
const doc = applyOps(schema, newDocument({ name: 'Pip', voice: 'babble' }), [
  { op: 'create', type: 'param', id: 'mouth', props: { kind: 'lipsync', options: ['rest', 'a', 'o'] } },
  { op: 'create', type: 'param', id: 'mood', props: { kind: 'enum', options: ['calm', 'happy'], description: 'how it feels' } },
]).document;

test('Spanish as phonemes: as espeak writes it, Latin American, each with its letter', () => {
  const said = (/** @type {string} */ text) => phonemes(text).sounds.join('');
  // espeak-ng's own answers (es, with c, z as s and ll as y).
  assert.equal(said('¡Hola! Me alegra muchísimo verte por aquí.'), 'ˈola! me alˈeɣɾa muʧˈisimo βˈeɾte poɾ akˈi.');
  assert.equal(said('Hoy hace un día precioso para salir a pasear.'), 'ˈoɪ ˈase ˈun dˈia pɾesjˈoso pˌaɾa salˈiɾ a pˌaseˈaɾ.');
  assert.equal(said('Es muy malo, pero me da risa.'), 'ˈes mˈuj mˈalo, pˌeɾo me ðˈa rˈisa.');
  assert.equal(said('güero Guillermo'), 'ɡwˈeɾo ɣiʝˈeɾmo');
  assert.equal(numberWords(1234), 'mil doscientos treinta y cuatro');
  assert.equal(numberWords(21_000_000), 'veintiún millones');
  assert.equal(said('1.500'), said('mil quinientos'), 'a point between thousands');
  for (const [text, words] of [['50% de 21 €', 'cincuenta por ciento de veintiún euros'], ['3,5 y 2.75', 'tres coma cinco y dos punto setenta y cinco'], ['$1, 1.000.000 $', 'un dólar, un millón de dólares'], ['0981 12', 'cero nueve ocho uno doce'], ['₲ 5.000', 'cinco mil guaraníes'], ['28.12.2026', 'veintiocho.doce.dos mil veintiséis']]) assert.equal(said(text), said(words), text);
  assert.ok(said('9'.repeat(400)).length > 400);
  const { sounds, letters } = phonemes('La PDF 12.');
  assert.equal(sounds.length, letters.length);
  assert.ok(letters.every((l, i) => l >= (letters[i - 1] ?? 0) && l < 10), 'in order, a number and an acronym along their letters');
});

/** @param {string} script @param {boolean} [ended] */
function pieces(script, ended = true) {
  const acting = createActing({ led: true });
  say(acting, doc, script);
  if (ended) finish(acting);
  const cursor = { letter: 0, mark: 0 };
  const out = [];
  for (let p = nextPiece(acting, cursor); p; p = nextPiece(acting, cursor)) out.push(p);
  return { acting, said: out.map((p) => [p.text, p.wait]), out };
}

test('a script is said up to the end of each sentence or a wait, as it comes', () => {
  assert.deepEqual(pieces('Hola. {mood: happy} ¿Qué {wait: 0.5} tal? {wait: 2}').said, [['Hola.', 0], [' ¿Qué', 0.5], [' tal?', 2]]);
  assert.deepEqual(pieces('Uno... (dos.) Tres', false).said, [['Uno...', 0], [' (dos.)', 0]], 'the last one may go on');
  assert.deepEqual(pieces('Hola.{wait: 1}Ya').said, [['Hola.', 1], ['Ya', 0]]);
  assert.deepEqual(pieces('').said, []);
  // The text is all there, with no piece too long for the voice.
  const long = `${'palabra larga, '.repeat(40)}${'x'.repeat(700)}`;
  const { out } = pieces(long);
  assert.equal(out.map((p) => p.text).join(''), long);
  assert.ok(out.every((p) => p.text.length <= 281));
  // Numbers are said longer than they are written.
  assert.ok(pieces('0981 123 456, '.repeat(9)).out.every((p) => idsOf(p.text, {}).ids.length < 500));
  // An accent written on its own joins its letter, also in the next piece.
  const apart = createActing();
  for (const chunk of ['cancio', '\u0301n', ' sen\u0303or']) say(apart, doc, chunk);
  assert.deepEqual([apart.text, apart.starts.length], ['canción señor', 13]);
  // A piece ends where its wait starts, not after it.
  const { acting, out: [first] } = pieces('ma {wait: 3} ma');
  assert.ok(first.end < 1 && acting.length > 3);
});

test('a voice file: packed and read back, whether or not a server undid its compression', async () => {
  const packed = await packVoice({ hi: 1 }, { a: new Uint8Array([1, 2, 3]), b: new Uint8Array(new Int16Array([7, -7]).buffer) });
  const { info, parts } = await unpackVoice(fromBase64(toBase64(packed)));
  assert.deepEqual([info.hi, [...parts.a], [...new Int16Array(parts.b.buffer)]], [1, [1, 2, 3], [7, -7]]);
  const plain = new Uint8Array(await new Response(new Blob([/** @type {any} */ (packed)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  assert.deepEqual([...(await unpackVoice(plain)).parts.a], [1, 2, 3]);
  await assert.rejects(unpackVoice(new TextEncoder().encode('<!doctype html>')), /not whole, or aia-studio did not make it/);
  await assert.rejects(unpackVoice(new Uint8Array()), /not whole, or aia-studio did not make it/);
});

test('the normal voice: its file has what it needs, and its lengths say when each letter sounds', async () => {
  const { info, parts } = await unpackVoice(file('normal'));
  assert.deepEqual(Object.keys(parts), ['model', 'styles', 'engine', 'wasm', 'licences']);
  assert.equal(parts.styles.byteLength, SPEAKERS.length * 510 * 256 * 4);
  assert.deepEqual(schema.get('meta')?.properties.voiceSpeaker.values, [...SPEAKERS, ...ACTORS, ...VOICES]);
  assert.match(new TextDecoder().decode(parts.licences), /Apache License[\s\S]*TERMS AND CONDITIONS/i);
  const { ids, letters } = idsOf('Sí, tú.', info.vocabulary);
  assert.equal(ids.length, letters.length);
  assert.deepEqual([ids[0], ids.at(-2), ids.at(-1)], [0, 10, 0]);
  assert.ok(idsOf('ma '.repeat(400), info.vocabulary).ids.length <= 510, 'no more than it takes');
  const { marks, from, seconds, rate } = soundOf([0, 0, 2, 3, 3], new Float32Array(24000), [10, 10, 10, 5, 5], 1.5);
  assert.deepEqual(marks.map(([t, l]) => [Math.round(t * 1000), l]), [[0, 0], [160, 0], [410, 2], [660, 3], [785, 3]]);
  assert.deepEqual([Math.round(from * 1000), Math.round(seconds * 1000), rate], [100, 825, 1.5]);
});

test('the babble: a syllable for each of the text’s, in any alphabet, its pauses with the mouth shut', async () => {
  const syllables = syllablesOf(await unpackVoice(file('babble')));
  assert.equal(Object.keys(syllables).length, 45);
  const voice = { pitch: 1, speed: 1 };
  const made = babble('Hola, tú.', syllables, voice, () => 0.5);
  assert.deepEqual(made.marks.map(([, letter]) => letter), [1, 3, 4, 5, 7, 8, 9]);
  assert.ok(made.wav.some((x) => Math.abs(x) > 0.05));
  assert.ok(babble('Hola, tú.', syllables, { pitch: 1, speed: 2 }, () => 0.5).seconds < made.seconds * 0.65);
  for (const text of ['Привет', 'こんにちは', '42', '😀 ok', 'pst']) assert.ok(babble(text, syllables, voice).seconds > 0.2, text);
});

/** The browser's sound, with its clock by hand: what is played, and when. */
function makeSound(state = 'running') {
  /** @type {any[]} */
  const nodes = [];
  const context = {
    currentTime: 0, state, outputLatency: 0, resume: async () => {}, destination: {},
    createDynamicsCompressor: () => ({ threshold: {}, ratio: {}, attack: {}, connect() {} }),
    createGain: () => ({ gain: {}, connect() {} }),
    createBuffer: () => ({ copyToChannel() {} }),
    createBufferSource: () => {
      /** @type {any} */
      const node = { playbackRate: { value: 1 }, connect() {}, start: (/** @type {number} */ at, /** @type {number} */ _, /** @type {number} */ seconds) => Object.assign(node, { at, until: at + seconds / node.playbackRate.value }), stop: () => (node.stopped = true) };
      nodes.push(node);
      return node;
    },
  };
  return { context, nodes };
}

// One sound for the page, as in a browser: the tests below share it.
const sound = makeSound();
/** @type {any} */ (globalThis).AudioContext = class { constructor() { return sound.context; } };

/** Frames of a script and its voice, until it is over or some seconds pass. */
async function play(/** @type {import('../src/core/perform.js').Acting} */ acting, /** @type {import('../src/runtime/speaker.js').Line} */ line, /** @type {number} */ seconds, each = (/** @type {import('../src/core/live.js').Live} */ _) => {}, live = createLive()) {
  let t = 0;
  for (; t < seconds && !isOver(acting); t += 0.02) {
    if (sound.context.state === 'running') sound.context.currentTime += 0.02;
    for (const node of sound.nodes) if (node.until <= sound.context.currentTime) node.onended?.();
    line.step(0.02);
    act(acting, live, doc, 0.02);
    each(live);
    await new Promise((next) => setImmediate(next));
  }
  return { t, live };
}

const voice = /** @type {import('../src/core/voice.js').Voice} */ (voiceOf(doc));

test('the voice leads the script: a wait is a real pause, the marks go with the sound, and it ends with it', async () => {
  const speaker = createSpeaker(file);
  await speaker.prepare('babble');
  const acting = createActing({ led: true });
  const line = speaker.speak(acting, voice);
  assert.equal(line.state, 'preparing');
  say(acting, doc, 'Mama mama. {wait: 1} {mood: happy} mama.');
  finish(acting);
  sound.nodes.length = 0;
  /** @type {{ at: number, mood: unknown, mouth: unknown }[]} */
  const seen = [];
  const { t } = await play(acting, line, 20, (live) => seen.push({ at: sound.context.currentTime, mood: live.params.mood, mouth: live.params.mouth }));
  assert.equal(sound.nodes.length, 2);
  const [first, second] = sound.nodes;
  assert.ok(second.at - first.until > 0.95 && second.at - first.until < 1.2, `the pause: ${second.at - first.until}`);
  const happy = seen.find((s) => s.mood === 'happy')?.at ?? 0;
  assert.ok(happy > first.until + 0.9 && happy < second.at + 0.2, 'after the pause, as it speaks again');
  assert.ok(seen.some((s) => s.at < first.until && s.mouth === 'a'), 'the mouth moves');
  assert.ok(seen.filter((s) => s.at > first.until + 0.2 && s.at < second.at - 0.1).every((s) => s.mouth === 'rest'), 'shut in the pause');
  assert.ok(seen.filter((s) => s.at > first.until - 0.25 && s.at < first.until).every((s) => s.mouth === 'rest'), 'and at the full stop before it');
  assert.equal(line.state, 'over');
  assert.equal(line.problem, null);
  assert.ok(t < 5 && acting.now === acting.length);
});

test('what goes with the first words waits for them, with the mouth shut', async () => {
  /** @type {(bytes: Uint8Array) => void} */
  let give = () => {};
  const speaker = createSpeaker(() => new Promise((resolve) => (give = resolve)));
  const acting = createActing({ led: true });
  const line = speaker.speak(acting, voice);
  say(acting, doc, '{mood: happy} Mama. {wait: 0.2} {mood: calm} Papa.');
  finish(acting);
  const live = createLive();
  sound.nodes.length = 0;
  await play(acting, line, 1, undefined, live);
  assert.deepEqual([acting.done, live.params.mood, acting.mouth === null || acting.mouth === 'rest'], [0, undefined, true]);
  give(file('babble'));
  await new Promise((next) => setTimeout(next, 150));
  await play(acting, line, 0.3, undefined, live);
  assert.deepEqual([sound.nodes.length, live.params.mood], [1, 'happy']);
  await play(acting, line, 5, undefined, live);
  assert.ok(isOver(acting));
  assert.equal(live.params.mood, 'calm');
});

test('a sound cut halfway does not stop the script for ever', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const speaker = createSpeaker(file);
  await speaker.prepare('babble');
  const acting = createActing({ led: true });
  const line = speaker.speak(acting, voice);
  say(acting, doc, 'Mama mama mama mama.');
  finish(acting);
  await play(acting, line, 0.4);
  sound.context.state = 'suspended';
  await play(acting, line, 10);
  sound.context.state = 'running';
  assert.ok(isOver(acting));
  assert.match(String(line.problem), /stopped the sound/);
});

test('the normal voice closes its engine when it fails: not tried again if it never started, and made again if it broke', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let [loads, made, closed] = [0, 0, 0];
  /** @type {(data: any) => any} */
  let answer = () => ({ error: 'no WebAssembly' });
  t.after(() => delete (/** @type {any} */ (globalThis).Worker));
  /** @type {any} */ (globalThis).Worker = class {
    onmessage = (/** @type {any} */ _) => {};
    constructor() { made++; }
    terminate() { closed++; }
    postMessage(/** @type {any} */ data) { queueMicrotask(() => this.onmessage({ data: { id: data.id, ...answer(data) } })); }
  };
  const bytes = () => (loads++, file('normal'));
  const never = createSpeaker(bytes);
  for (let i = 0; i < 3; i++) await assert.rejects(async () => never.prepare('normal'), /no WebAssembly/);
  assert.deepEqual([loads, made, closed], [1, 1, 1]);
  const breaks = createSpeaker(bytes);
  answer = (data) => (data.engine ? {} : { error: 'out of memory' });
  const says = await breaks.prepare('normal');
  await assert.rejects(async () => says('Hola.', { kind: 'normal', speaker: 'sofia', pitch: 1, speed: 1, intensity: 1 }), /out of memory/);
  await breaks.prepare('normal');
  assert.deepEqual([loads, made, closed], [3, 3, 2]);
});

test('a script in pieces is said as its sentences come, and stopped at once', async () => {
  const speaker = createSpeaker(file);
  await speaker.prepare('babble');
  const acting = createActing({ led: true });
  const line = speaker.speak(acting, voice);
  sound.nodes.length = 0;
  say(acting, doc, 'Mama mama. Pa');
  await play(acting, line, 3);
  assert.equal(sound.nodes.length, 1, 'what is not a sentence yet waits');
  assert.ok(!isOver(acting));
  say(acting, doc, 'pa papa papa papa papa.');
  finish(acting);
  await play(acting, line, 0.4);
  assert.equal(sound.nodes.length, 2);
  line.stop();
  assert.ok(sound.nodes[1].stopped);
  assert.equal(acting.led, false);
});

test('with no sound, the script goes on by itself and says why', async (t) => {
  const warned = t.mock.method(console, 'warn', () => {});
  // No file.
  const broken = createSpeaker(() => Promise.reject(new Error('no such file')));
  const acting = createActing({ led: true });
  const line = broken.speak(acting, voice);
  say(acting, doc, 'Mama mama.');
  finish(acting);
  await play(acting, line, 5);
  assert.ok(isOver(acting));
  assert.match(String(line.problem), /no such file/);
  // A page not clicked yet.
  sound.context.state = 'suspended';
  sound.nodes.length = 0;
  const other = createActing({ led: true });
  const silent = createSpeaker(file).speak(other, voice);
  say(other, doc, 'Mama mama.');
  finish(other);
  await play(other, silent, 5);
  sound.context.state = 'running';
  assert.ok(isOver(other));
  assert.equal(sound.nodes.length, 0);
  assert.match(String(silent.problem), /after a click/);
  assert.equal(warned.mock.callCount(), 2);
});

const store = /** @type {any} */ ({ assetUrls: async () => ({}), get: async () => ({ document: doc }) });
const withVoice = (/** @type {Record<string, unknown>} */ props) => ({ ...doc, meta: { ...doc.meta, ...props } });
const load = async (/** @type {unknown} */ code) => import(`data:text/javascript;base64,${Buffer.from(String(code)).toString('base64')}`);

test('the component has its voice: the babble inside, the normal one beside, none as before', async () => {
  const codeOf = (/** @type {any} */ made) => String(made.files[0].data);
  const babbles = await exportFile(store, 'pip', doc, { format: 'component' });
  assert.deepEqual([babbles.name, babbles.files?.map((f) => f.name)], ['pip.zip', ['pip.js']]);
  assert.match(codeOf(babbles), /const voice = \{ data: \['[A-Za-z0-9+/=]{100000,}'\] \}/);
  assert.match(codeOf(babbles), /it babbles/);
  assert.doesNotMatch((await load(codeOf(babbles))).instructions, /Spanish/);

  const speaks = await exportFile(store, 'pip', withVoice({ voice: 'normal' }), { format: 'component', name: 'hero' });
  assert.deepEqual([speaks.name, speaks.files?.map((f) => f.name)], ['hero.zip', ['hero.js', 'hero.voice']]);
  assert.match(String(speaks.files?.[0].data), /new URL\("\.\/hero\.voice", import\.meta\.url\)/);
  assert.match((await load(speaks.files?.[0].data)).instructions, /Example: ¡Hola!/);
  const odd = await exportFile(store, 'pip', withVoice({ voice: 'normal' }), { format: 'component', name: "it's a#1" });
  await load(odd.files?.[0].data);
  assert.match(String(odd.files?.[0].data), /new URL\("\.\/it's%20a%231\.voice"/);
  const named = await exportFile(store, 'pip', doc, { format: 'component', name: 'owl' });
  assert.match(codeOf(named), /from '\.\/owl\.js'/);
  assert.equal(named.name, 'owl.zip');
  assert.deepEqual(speaks.files?.[1].data, file('normal'));
  assert.match((await load(speaks.files?.[0].data)).instructions, /the voice speaks only Spanish/);

  const silent = codeOf(await exportFile(store, 'pip', withVoice({ voice: 'none' }), { format: 'component' }));
  assert.match(silent, /const voice = null;/);
  assert.match(silent, /With a voice, which the page plays/);
  assert.equal((await load(silent)).instructions, instructionsOf('Pip', (await load(silent)).contract));
  const page = await exportFile(store, 'pip', doc, { format: 'test-page' });
  assert.match(String(page.data), /const voice = \{ data: \['/, 'one file to try it');
});

test('the component speaks when asked to perform, unless the page has its own audio', async () => {
  const { createPip } = await load(componentModule('pip', doc, {}, bundleRuntime('component'), { data: [toBase64(file('babble'))] }));
  /** @type {((now: number) => void)[]} */
  let frames = [];
  let now = 0;
  /** @type {any} */
  const page = { defaultView: { requestAnimationFrame: (/** @type {any} */ f) => frames.push(f), cancelAnimationFrame: () => (frames = []) }, createElementNS: (/** @type {any} */ _, /** @type {string} */ tag) => element(tag) };
  const element = (/** @type {string} */ tagName) => /** @type {any} */ ({ tagName, ownerDocument: page, isConnected: true, setAttribute() {}, hasAttribute: () => false, append() {}, replaceChildren() {} });
  const paint = async (/** @type {number} */ seconds) => {
    for (let i = 0; i < seconds * 50; i++) {
      now += 20;
      sound.context.currentTime += 0.02;
      for (const node of sound.nodes) if (node.until <= sound.context.currentTime) node.onended?.();
      const waiting = frames;
      frames = [];
      for (const f of waiting) f(now);
      await new Promise((next) => setImmediate(next));
    }
  };
  const drawn = element('svg');
  const pip = createPip(drawn);
  await new Promise((next) => setTimeout(next, 100));
  sound.nodes.length = 0;
  const talk = pip.perform('Mama. {wait: 0.2} Papa.');
  await paint(3);
  assert.equal(sound.nodes.length, 2);
  assert.equal(await talk.finished, true);
  sound.nodes.length = 0;
  for (const options of [{ voice: false }, { duration: 1 }, { duration: NaN }, { delay: 0.1 }]) {
    const quiet = pip.perform('Mama mama.', options);
    await paint(2);
    assert.equal(await quiet.finished, true);
  }
  assert.equal(sound.nodes.length, 0);
  // sync: the page's audio takes it over.
  const led = pip.perform('Mama mama mama mama.');
  await paint(0.3);
  pip.sync(12);
  assert.ok(sound.nodes[0].stopped);
  assert.equal(led.letter, 12);
  pip.stop();
  assert.equal(await led.finished, false);
  // Out of the page while it speaks: whoever waits for its end is told.
  const gone = pip.perform('Mama mama mama mama.');
  await paint(0.3);
  drawn.isConnected = false;
  await paint(0.1);
  assert.equal(await gone.finished, false);
});

test('aia: the voice is set as any property, and the export says what goes with it', async () => {
  const saved = withVoice({ voice: 'normal' });
  const aia = createAia({ store: /** @type {any} */ ({ ...store, get: async () => ({ document: saved }) }), schema });
  const made = await aia.run('export pip --format component --out app/hero.js');
  assert.equal(made.ok, true, made.text);
  assert.deepEqual(made.files?.map((f) => f.name), ['hero.js', 'hero.voice']);
  assert.match(made.text, /hero\.voice \(13\.7 MB\): keep it beside/);
  const whole = await aia.run('export pip --format component --out app/hero.zip');
  assert.deepEqual([whole.file?.name, whole.files], ['hero.zip', undefined]);
  assert.match((await aia.run('export pip --format component --out app/hero')).text, /hero\.js, or all of it with its guide, hero\.zip/);
  const silent = await aia.run('export pip --format component --voice none');
  assert.deepEqual(silent.files?.map((f) => f.name), ['README.md', 'pip.js', 'example.html', 'LICENCES.txt']);
  assert.match(silent.text, /Its voice is left out/);
  assert.match((await aia.run('export pip --format component --voice normal')).text, /--voice takes only none/);
  assert.throws(() => applyOps(schema, doc, [{ op: 'set', target: 'meta', props: { voice: 'robot' } }]), /none, normal, babble, expressive/);
  assert.throws(() => applyOps(schema, doc, [{ op: 'set', target: 'meta', props: { voicePitch: 9 } }]), /at most 2/);
});

test('aia voice: which one it has, choosing it, and what does not fit', async () => {
  let saved = withVoice({ voice: undefined });
  const aia = createAia({
    store: /** @type {any} */ ({ get: async () => ({ document: saved }), apply: async (/** @type {any} */ _, /** @type {any} */ ops) => (saved = applyOps(schema, saved, ops).document) }),
    schema,
  });
  const says = async (/** @type {string} */ command) => (await aia.run(command)).text;
  assert.match(await says('voice pip'), /no voice/);
  assert.match(await says('voice pip --pitch 1.2'), /no voice yet/);
  assert.match(await says('voice pip normal --speaker mateo --pitch 0.8'), /speaks with the normal voice \(mateo, pitch 0\.8, speed 1\): .*Spanish/);
  assert.deepEqual(voiceOf(saved), { kind: 'normal', speaker: 'mateo', pitch: 0.8, speed: 1, intensity: 1 });
  assert.match(await says('voice pip --speed 1.5'), /mateo, pitch 0\.8, speed 1\.5/);
  assert.match(await says('voice pip babble'), /babbles \(pitch 0\.8/);
  assert.match(await says('voice pip babble --speaker elena'), /--speaker is for the voices that speak/);
  assert.match(await says('voice pip robot'), /none, normal, babble, expressive/);
  assert.match(await says('voice pip normal --speeker pablo'), /aia voice has no --speeker \(it takes --speaker, --pitch, --speed, --intensity\)/);
  assert.match(await says('voice pip normal pablo'), /"pablo" is a word too many/);
  assert.match(await says('voice pip --pitch agudo'), /from 0\.5 to 2/);
  assert.match(await says('voice pip normal --speaker Sofía'), /\(sofia/);
  assert.match(await says('voice pip none'), /no voice/);
  assert.equal(voiceOf(saved), null);
});

test('{voice}: checked against the one list, and how each letter is said', () => {
  const { acting } = pieces('{voice: Sad} Hola. {voice: robot} {voice} Ya.');
  assert.deepEqual(acting.marks.map((m) => m.action ?? m.problem?.slice(0, 22)), [{ do: 'voice', manner: 'sad' }, 'voice is one of normal', 'voice is one of normal']);
  assert.equal(acting.text, 'Hola. Ya.', 'never said');
  assert.throws(() => applyOps(schema, doc, [{ op: 'create', type: 'param', id: 'voice', props: {} }]), /how the voice speaks/);
  // A voice that does not act is cut as before.
  assert.deepEqual(pieces('Hola {voice: sad} a todos.').said, [['Hola a todos.', 0]]);
});

/** The pieces of a script for the voice that acts. @param {string} script @param {{ ended?: boolean, hurry?: boolean }} [options] */
function acted(script, { ended = true, hurry = false } = {}) {
  const acting = createActing({ led: true });
  say(acting, doc, script);
  if (ended) finish(acting);
  const cursor = { letter: 0, mark: 0 };
  /** @type {import('../src/core/voice.js').Piece[]} */
  const out = [];
  for (let p = nextPiece(acting, cursor, { acts: true, hurry }); p; p = nextPiece(acting, cursor, { acts: true, hurry })) out.push(p);
  assert.ok(!ended || out.map((p) => p.text).join('') === acting.text, 'nothing is lost');
  return out.map((p) => [p.text.trim(), p.manner, p.wait, p.fresh]);
}

test('the voice that acts: a piece has one manner, cut where it changes, and short sentences go together', () => {
  assert.deepEqual(acted('{voice: scared} Hay algo detrás de la puerta. {voice: normal} Era solo el gato negro.'), [['Hay algo detrás de la puerta.', 'scared', 0, true], ['Era solo el gato negro.', 'normal', 0, true]]);
  assert.deepEqual(acted('No le digas {voice: secret} a nadie de esto'), [['No le digas', 'normal', 0, false], ['a nadie de esto', 'secret', 0, true]]);
  assert.deepEqual(acted('¡Hola! ¡Sí! Qué alegría verte otra vez. Adiós.'), [['¡Hola! ¡Sí! Qué alegría verte otra vez. Adiós.', 'normal', 0, false]]);
  assert.deepEqual(acted('{voice: sad} Ya no queda nada aquí. Me voy a mi casa.').map((p) => p[3]), [true, false], 'a sob only as it starts');
  assert.deepEqual(acted('Hola. {voice: sad} {wait: 1} Me voy a casa.'), [['Hola.', 'normal', 1, false], ['Me voy a casa.', 'sad', 0, true]]);
  assert.deepEqual(acted('{voice: sad} {voice: happy} Hola. {voice: happy} Adiós.'), [['Hola. Adiós.', 'happy', 0, true]], 'the last one counts, and the same is no change');
  assert.deepEqual(acted('¡Hola! Qué', { ended: false }), [], 'it may go with the next one');
  assert.deepEqual(acted('¡Hola! Qué', { ended: false, hurry: true }), [['¡Hola!', 'normal', 0, false]], 'not for ever');
  assert.ok(acted('Sí. '.repeat(200)).every(([text]) => String(text).length <= 281));
});

const info = { symbols: [...Array(166).fill('?'), '^', ' ', '.', '¿', '?', 't', 'ʃ', 'a', 'ˈ', 'o', 'l', '<burst>', '<sob>'], language: 2, voices: { man: { speaker: 5, calm: 0.5, ways: { normal: { at: null, guide: null, opens: [] }, sad: { at: 1, guide: 2, opens: ['sob'] }, happy: { at: 0, guide: null, opens: [] } } } } };
const actor = /** @type {import('../src/core/voice.js').Voice} */ ({ kind: 'expressive', speaker: 'man', pitch: 1.5, speed: 1, intensity: 1 });

test('the voice that acts: what its model is asked, and its answer with a moment for each letter', () => {
  const styles = Float32Array.from({ length: 246 }, (_, i) => (i < 123 ? 0.4 : 0.1));
  const sad = askedOf('Hola.', info, styles, actor, { manner: 'sad' });
  assert.deepEqual([sad.asked.speaker, sad.asked.guide, sad.asked.pace], [5, 1, 1.5], 'higher is played faster, so it is made slower');
  assert.deepEqual(sad.letters.slice(0, 3), [-1, -2, -2], 'the sob is no letter');
  assert.equal(sad.asked.ids.length, sad.letters.length);
  assert.ok(!askedOf('Hola.', info, styles, actor, { manner: 'sad', fresh: false }).letters.includes(-2));
  const happy = askedOf('Hola.', info, styles, actor, { manner: 'happy' }).asked.style;
  assert.deepEqual([happy[0], happy[60], happy[70]].map((x) => Math.round(x * 100) / 100), [0.2, 1, 0.4], 'half as strong');
  assert.deepEqual(askedOf('Hola.', info, styles, actor, { from: 3 }).asked.seed, askedOf('Hola.', info, styles, actor, { from: 3 }).asked.seed);
  const spoken = expressiveSound('Hola.', [-1, -2, -2, 0, 1], new Float32Array(24000).fill(0.1), [0.1, 0.2, 0.2, 0.2, 0.3], 1, true);
  assert.deepEqual(spoken.marks.map(([t, l]) => [Math.round(t * 100), l]), [[50, 0], [70, 1], [100, 5]]);
  assert.equal(spoken.noises?.length, 2);
  assert.equal(Math.round(spoken.seconds * 100), 143, 'the pause after a sentence');
  const gain = (/** @type {number} */ loud) => Number(expressiveSound('a', [0], new Float32Array(2400).fill(loud), [0.1], 1, false).gain) * loud;
  assert.ok(gain(0.22) > gain(0.02) * 2 && gain(0.02) > 0.04, 'a whisper is softer than a shout, and is heard');
});

test('the expressive voice: every manner by every speaker', async () => {
  const [one, two] = await Promise.all(partsOf('expressive').map((part) => unpackVoice(file(`expressive${part}`))));
  assert.deepEqual(Object.keys({ ...one.parts, ...two.parts }).sort(), ['engine', 'licences', 'sound', 'speech1', 'speech2', 'styles', 'wasm', 'worker']);
  assert.deepEqual(Object.keys(one.info.voices), speakersOf('expressive'));
  for (const who of Object.values(one.info.voices)) assert.deepEqual(Object.keys(who.ways).sort(), Object.keys(MANNERS).sort());
});

test('a laugh opens the mouth, with no letter of the text', () => {
  const acting = createActing({ led: true });
  say(acting, doc, 'Mama.');
  finish(acting);
  acting.held = false;
  const mouth = [0.1, 0.35].map((at) => {
    acting.heard = { letters: [[0.5, 0], [0.9, Infinity]], quiet: [[0.25, 0.45]], noises: [[0, 0.5]], seconds: 1, at };
    act(acting, createLive(), doc, 0);
    return acting.mouth;
  });
  assert.deepEqual(mouth, ['a', 'rest']);
});

test('aia: the expressive voice is chosen with its own speakers, explained to the AI, and exported in three files', async () => {
  let saved = withVoice({ voice: 'normal', voiceSpeaker: 'mateo' });
  const aia = createAia({ store: /** @type {any} */ ({ ...store, get: async () => ({ document: saved }), apply: async (/** @type {any} */ _, /** @type {any} */ ops) => (saved = applyOps(schema, saved, ops).document) }), schema });
  const says = async (/** @type {string} */ command) => (await aia.run(command)).text;
  assert.match(await says('voice pip expressive --speaker mateo'), /one of: man, woman, alma/);
  assert.match(await says('voice pip --intensity 0.8'), /for the expressive voice/);
  assert.match(await says('voice pip expressive'), /expressive voice \(man,/, 'a speaker of another voice is not its own');
  assert.match(await says('voice pip --speaker julia --intensity 0.8'), /julia, pitch 1, speed 1, intensity 0\.8/);
  const contract = await says('contract pip');
  assert.match(contract, /Its voice: expressive \(julia\)\. Write its scripts in Spanish/);
  assert.match(contract, /- \{voice: happy\}.*whisper \(whispering\)/);
  await says('voice pip normal');
  assert.match(await says('contract pip'), /Its voice: normal \(sofia\)/);
  assert.doesNotMatch(await says('contract pip'), /\{voice/);
  await says('voice pip none');
  assert.doesNotMatch(await says('contract pip'), /Its voice/);
  await says('voice pip expressive');
  const made = await aia.run('export pip --format component --out app/hero.js');
  assert.deepEqual(made.files?.map((f) => f.name), ['hero.js', 'hero.voice', 'hero-2.voice']);
  assert.match(made.text, /hero\.voice \([\d.]+ MB\) and hero-2\.voice \([\d.]+ MB\): keep them beside/);
  assert.match(String(made.files?.[0].data), /The voice is in hero\.voice and hero-2\.voice: keep both beside/);
  assert.equal(partAt('https://a.b/c/hero.voice?v=1', '-2'), 'https://a.b/c/hero-2.voice?v=1');
  assert.equal(partAt('https://a.b/c/hero.voice', ''), 'https://a.b/c/hero.voice');
  assert.match(instructionsOf('Pip', {}, actor), /\{voice: happy\}.*whisper \(whispering\)/);
  assert.doesNotMatch(instructionsOf('Pip', {}, { ...actor, kind: 'normal' }), /\{voice/);
});
