// The component (decision 21): the runtime acting scripts, and the .js and the test page an app gets, run as an app
// runs them, in a tiny stand-in for the page with frames painted at fixed times.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSchema } from '../server/schema.js';
import { newDocument } from '../src/core/document.js';
import { applyOps } from '../src/core/operations.js';
import { contractOf } from '../src/core/contract.js';
import { createReader, actionOf, read } from '../src/core/script.js';
import { componentModule, createName, exampleScript, instructionsOf } from '../src/core/component.js';
import { componentPage } from '../src/core/componentPage.js';
import { createPlayer } from '../src/runtime/player.js';
import { bundleRuntime } from '../server/bundle.js';

const schema = loadSchema();
const at1 = (/** @type {unknown} */ value) => [{ t: 1, value }];
const pose = (/** @type {Record<string, unknown>} */ tracks) => ({ usage: 'pose', tracks });

const doc = applyOps(schema, newDocument({ name: 'Pip `the` ${pup} </script>' }), [
  { op: 'create', type: 'switch', id: 'mouth' },
  { op: 'create', type: 'vector', id: 'm_shut', parent: 'mouth' },
  { op: 'create', type: 'vector', id: 'm_a', parent: 'mouth' },
  { op: 'create', type: 'vector', id: 'hand' },
  { op: 'create', type: 'clip', id: 'say_a', props: pose({ mouth: { active: at1('m_a') } }) },
  { op: 'create', type: 'clip', id: 'glad', props: pose({ hand: { y: at1(-10) } }) },
  { op: 'create', type: 'param', id: 'viseme', props: { kind: 'lipsync', options: ['rest', 'a'], stops: [{ at: 'a', pose: 'say_a' }] } },
  { op: 'create', type: 'param', id: 'mood', props: { kind: 'enum', options: ['calm', 'happy'], stops: [{ at: 'happy', pose: 'glad' }], description: 'how it\n feels' } },
  { op: 'create', type: 'param', id: 'laugh', props: { min: 0, max: 100, default: 0 } },
  { op: 'create', type: 'param', id: 'look', props: { kind: 'pad' } },
  { op: 'create', type: 'clip', id: 'wave', props: { usage: 'puppet', duration: 0.5, fade: 0, tracks: { hand: { x: [{ t: 0, value: 50 }] } } } },
  { op: 'create', type: 'clip', id: 'breathe', props: { usage: 'puppet', loop: 'loop', duration: 1, fade: 0, tracks: { hand: { opacity: [{ t: 0, value: 0.5 }] } } } },
  { op: 'create', type: 'clip', id: 'blink', props: { usage: 'puppet', loop: 'now-and-then', duration: 0.2, fade: 0, tracks: { hand: { rotation: [{ t: 0, value: 5 }] } } } },
]).document;

/** A page whose frames are painted by hand. */
function makePage() {
  /** @type {((now: number) => void)[]} */
  let frames = [];
  let now = 0;
  let draws = 0;
  const page = {
    defaultView: { requestAnimationFrame: (/** @type {(now: number) => void} */ f) => frames.push(f), cancelAnimationFrame: () => (frames = []) },
    createElementNS: (/** @type {string} */ _, /** @type {string} */ tag) => makeElement(tag),
  };
  /** @param {string} tag @returns {any} */
  function makeElement(tag) {
    /** @type {any} */
    const el = {
      tagName: tag, ownerDocument: page, attributes: new Map(), children: /** @type {any[]} */ ([]),
      setAttribute: (/** @type {string} */ k, /** @type {string} */ v) => el.attributes.set(k, v),
      hasAttribute: (/** @type {string} */ k) => el.attributes.has(k),
      append: (/** @type {any[]} */ ...nodes) => el.children.push(...nodes),
      replaceChildren: (/** @type {any[]} */ ...nodes) => {
        if (tag === 'svg') draws++;
        el.children = nodes;
      },
    };
    return el;
  }
  return {
    makeElement,
    /** Paints for some seconds, 20 frames a second. @param {number} seconds */
    paint(seconds) {
      for (let i = 0; i < Math.round(seconds * 20); i++) {
        now += 50;
        const waiting = frames;
        frames = [];
        for (const f of waiting) f(now);
      }
    },
    get waiting() { return frames.length; },
    get draws() { return draws; },
  };
}

/** The drawn layer with an id. @param {any} el @param {string} id @returns {any} */
const find = (el, id) => (el.attributes.get('data-id') === id ? el : el.children.map((/** @type {any} */ c) => find(c, id)).find(Boolean));

/** The component as an app imports it. */
const load = async () => {
  const code = componentModule('pip_the_pup', doc, {}, bundleRuntime('component'));
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
};

test('the component is read without a page: the contract as data, and as text for a prompt', async () => {
  const pip = await load();
  assert.deepEqual(Object.keys(pip).sort(), ['contract', 'createPipThePup', 'instructions']);
  assert.deepEqual(pip.contract, contractOf(doc), 'the same as aia contract');
  assert.equal(pip.instructions, instructionsOf('Pip `the` ${pup} </script>', contractOf(doc)), 'whatever its name has');
  assert.equal(/** @type {any} */ (globalThis).aiaRuntime, undefined, 'it leaves nothing outside');
  // Every thing the AI chooses is there, in one line; the mouth is not.
  assert.match(pip.instructions, /^- \{mood: happy\}: one of calm, happy \(calm at the start\)\. how it feels$/m);
  assert.match(pip.instructions, /^- \{laugh: 100\}: a number from 0 to 100/m);
  assert.match(pip.instructions, /^- \{breathe\}: turns it on; \{breathe: false\}/m);
  assert.doesNotMatch(pip.instructions, /viseme/);
  // Every mark it teaches is one the character takes.
  const marks = pip.instructions.replaceAll('{pup}', '').match(/\{\w+(?:: [^}]*)?\}/g);
  assert.ok(marks.length > 8);
  for (const mark of marks) assert.ok(!('problem' in actionOf(contractOf(doc), mark)), mark);
  // A character with nothing to drive still talks.
  assert.deepEqual(read(createReader(), exampleScript({})).filter((p) => 'mark' in p), [{ mark: '{wait: 0.5}' }]);
  assert.equal(createName('robot_dog_2'), 'createRobotDog2');
});

test('the component acts a script: the text, the ignored marks, and when it ends', async () => {
  const { createPipThePup } = await load();
  assert.throws(() => createPipThePup(null), /createPipThePup takes the element/);
  const page = makePage();
  const box = page.makeElement('div');
  const pip = createPipThePup(box);
  const svg = box.children[0];
  assert.equal(svg.attributes.get('width'), '100%');
  const talk = pip.perform('{breathe} Aaaa {mood: happy} aaaa {jump} {wave} aa');
  assert.equal(talk.text, 'Aaaa aaaa aa');
  assert.deepEqual(talk.ignored, [{ mark: '{jump}', problem: 'there is no "jump"' }]);
  page.paint(0.25);
  assert.ok(find(svg, 'm_a'), 'the mouth moves');
  assert.ok(talk.letter > 0 && talk.letter < 5);
  assert.equal(find(svg, 'hand').attributes.get('opacity'), '0.5', 'it breathes');
  page.paint(2);
  assert.equal(await talk.finished, true);
  assert.equal(talk.letter, talk.text.length);
  assert.ok(find(svg, 'm_shut'), 'the mouth closes');
  assert.match(String(find(svg, 'hand').attributes.get('transform')), /-10/, 'the mood stays');
  assert.equal(page.waiting, 1, 'and so does the breathing');
  // Made again in the same element, it takes the place of the other.
  createPipThePup(box);
  assert.equal(box.children.length, 1);
});

test('a script in pieces, one that replaces another, and stop', async () => {
  const page = makePage();
  const svg = page.makeElement('svg');
  const player = createPlayer(svg, doc);
  const first = player.perform();
  first.add('Aaa {mo');
  page.paint(1);
  assert.equal(first.letter, 3, 'it waits at the end of what it has');
  // Its end may come when it has said it all.
  const late = createPlayer(page.makeElement('svg'), doc).perform();
  late.add('Aaa');
  page.paint(1);
  late.end();
  page.paint(0.1);
  assert.equal(await Promise.race([late.finished, 'never']), true);
  first.add('od: happy} aaaaaaaaaa');
  assert.equal(first.text, 'Aaa aaaaaaaaaa');
  page.paint(0.3);
  const second = player.perform('{breathe} aaaaaaaaaaaaaa');
  assert.equal(await first.finished, false, 'another took its place');
  first.add(' more');
  first.end();
  assert.equal(first.text, 'Aaa aaaaaaaaaa more', 'its text is still read');
  page.paint(0.4);
  assert.ok(find(svg, 'm_a'));
  player.hush();
  assert.equal(await second.finished, false);
  page.paint(0.3);
  assert.ok(find(svg, 'm_shut'), 'it is quiet');
  assert.equal(find(svg, 'hand').attributes.get('opacity'), '0.5', 'and still breathes');
  assert.match(String(find(svg, 'hand').attributes.get('transform')), /-10/, 'and is still happy');
  player.stop();
  page.paint(0.2);
  assert.equal(page.waiting, 0, 'stop with no id ends it all, frames too');
  assert.throws(() => player.perform(/** @type {any} */ (5)), /perform takes a text/);
});

test('a script fits a voice: delay, duration and sync', () => {
  const page = makePage();
  const player = createPlayer(page.makeElement('svg'), doc);
  const slow = player.perform('a'.repeat(14), { delay: 1, duration: 4 });
  page.paint(1);
  assert.equal(slow.letter, 0);
  page.paint(2.05);
  assert.equal(slow.letter, 7, 'half of it at half of the voice');
  const told = player.perform('a'.repeat(100));
  player.sync(60);
  assert.equal(told.letter, 60);
  page.paint(10);
  assert.equal(told.letter, 100);
  assert.equal(page.waiting, 0);
  // The voice is slower than the script: it takes it back, and the frames go on.
  player.sync(90);
  assert.equal(told.letter, 90);
  assert.equal(page.waiting, 1);
  // The length of a sound not loaded yet, or that streams, is no length.
  for (const duration of [NaN, Infinity, 0]) {
    const talk = player.perform('aaaa', { duration });
    page.paint(1);
    assert.equal(talk.letter, 4, String(duration));
  }
});

test('the mouth closes when the voice ends and the script with it, whatever it was saying', async () => {
  const page = makePage();
  const svg = page.makeElement('svg');
  const player = createPlayer(svg, doc);
  const talk = player.perform();
  talk.add('aaaaaaaaaaaaaaaa');
  page.paint(0.3);
  assert.ok(find(svg, 'm_a'));
  // Both in one frame: the script is over before it is acted again.
  player.sync(talk.text.length);
  talk.end();
  page.paint(0.2);
  assert.equal(await talk.finished, true);
  assert.ok(find(svg, 'm_shut'));
});

test('a script replaced before a frame is painted did what it had reached', () => {
  const page = makePage();
  const svg = page.makeElement('svg');
  const player = createPlayer(svg, doc);
  player.perform('{mood: happy} aaaa {laugh: 50}');
  const next = player.perform('{breathe}');
  page.paint(0.6);
  assert.match(String(find(svg, 'hand').attributes.get('transform')), /-10/, 'the mark at its start');
  assert.equal(find(svg, 'hand').attributes.get('opacity'), '0.5');
  assert.deepEqual(next.ignored, []);
  // One that waits for its voice had reached nothing.
  player.perform('{mood: calm}', { delay: 1 });
  player.perform('');
  page.paint(0.6);
  assert.match(String(find(svg, 'hand').attributes.get('transform')), /-10/);
});

test('between two blinks nothing is drawn, but what an app sets is', () => {
  const page = makePage();
  const svg = page.makeElement('svg');
  const player = createPlayer(svg, doc);
  player.play('blink');
  page.paint(1);
  const before = page.draws;
  page.paint(0.5);
  assert.equal(page.draws, before, 'it waits');
  player.set({ mood: 'happy' });
  page.paint(0.05);
  assert.match(String(find(svg, 'hand').attributes.get('transform')), /-10/);
  // A scene or a still moment leaves no script behind.
  const talk = player.perform('aaaaaaaaaa');
  page.paint(0.3);
  player.show({ clip: null });
  assert.ok(find(svg, 'm_shut'));
  assert.equal(page.waiting, 0);
  assert.equal(talk.letter < 10, true);
});

test('a character taken out of the page stops its frames', () => {
  const page = makePage();
  const svg = page.makeElement('svg');
  const player = createPlayer(svg, doc);
  player.play('breathe');
  page.paint(0.2);
  assert.equal(page.waiting, 1, 'one not placed yet plays');
  svg.isConnected = true;
  page.paint(0.2);
  svg.isConnected = false;
  page.paint(0.1);
  assert.equal(page.waiting, 0);
  svg.isConnected = true;
  player.perform('{wave}');
  page.paint(0.2);
  assert.equal(page.waiting, 1, 'placed again, it goes on when it is used');
});

test('the test page has the component inside, and nothing in it ends its script', () => {
  const page = componentPage('pip_the_pup', doc, componentModule('pip_the_pup', doc, {}, bundleRuntime('component')));
  assert.equal(page.match(/<\/script/gi)?.length, 1);
  assert.equal(page.match(/<script/gi)?.length, 1);
  assert.match(page, /<title>Pip `the` \$\{pup\} &lt;\/script>: test page<\/title>/);
  assert.doesNotMatch(page, /(?:src|href)=/, 'nothing else to load');
});
