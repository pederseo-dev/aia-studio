// The runtime is the contract (decision 5): every kind of document the editor and the AI can make must play in it.
// These tests play documents with each feature in a tiny stand-in for the DOM, as the module and as the bundled
// script that exported pages carry.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { loadSchema } from '../server/schema.js';
import { newDocument } from '../src/core/document.js';
import { applyOps } from '../src/core/operations.js';
import { ellipseVertices } from '../src/core/geometry.js';
import { createPlayer, openAia } from '../src/runtime/player.js';
import { aiaFileOf, readAiaFile } from '../src/core/aiaFile.js';
import { bundleRuntime } from '../server/bundle.js';

const schema = loadSchema();

/** A tiny stand-in for the DOM: enough for the player (createElementNS, attributes, children). */
class FakeElement {
  /** @param {string} tag @param {FakePage} page */
  constructor(tag, page) {
    this.tag = tag;
    this.ownerDocument = page;
    /** @type {Map<string, string>} */
    this.attributes = new Map();
    /** @type {FakeElement[]} */
    this.children = [];
  }
  /** @param {string} name @param {string} value */
  setAttribute(name, value) {
    this.attributes.set(name, value);
  }
  /** @param {string} name */
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  /** @param {...FakeElement} nodes */
  append(...nodes) {
    this.children.push(...nodes);
  }
  /** @param {...FakeElement} nodes */
  replaceChildren(...nodes) {
    this.children = nodes;
  }
  /** Every attribute value of this element and those inside it. @returns {string[]} */
  values() {
    return [...this.attributes.values(), ...this.children.flatMap((c) => c.values())];
  }
}
class FakePage {
  /** @param {string} _ns @param {string} tag */
  createElementNS(_ns, tag) {
    return new FakeElement(tag, this);
  }
}

/** Documents with every feature of Design mode so far. */
const FIXTURES = {
  empty: [],
  shapes: [
    { op: 'create', type: 'vector', id: 'face' },
    { op: 'create', type: 'path', id: 'head', parent: 'face', props: { vertices: ellipseVertices({ x: 100, y: 100, width: 200, height: 240 }) } },
    { op: 'create', type: 'path', id: 'line', parent: 'face', props: { closed: false, fill: null, vertices: [{ x: 0, y: 0 }, { x: 10, y: 10 }] } },
    { op: 'create', type: 'path', id: 'hidden', parent: 'face', props: { visible: false, vertices: [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 5 }] } },
  ],
  welded: [
    { op: 'create', type: 'vector', id: 'face', props: { groups: { lower: ['jaw.chin'] } } },
    { op: 'create', type: 'path', id: 'jaw', parent: 'face', props: { closed: false, fill: null, vertices: [{ x: 0, y: 0, name: 'ear_l' }, { x: 50, y: 80, name: 'chin', in: { x: -20, y: 0 }, out: { x: 20, y: 0 } }, { x: 100, y: 0, name: 'ear_r' }] } },
    { op: 'create', type: 'path', id: 'mouth', parent: 'face', props: { closed: false, fill: null, vertices: [{ x: 30, y: 40 }, { ref: 'jaw.chin' }] } },
    { op: 'create', type: 'path', id: 'skin', parent: 'face', props: { vertices: [{ ref: 'jaw.ear_l', follow: 'jaw' }, { ref: 'jaw.ear_r' }, { x: 50, y: -60 }] } },
  ],
  transformed: [
    { op: 'create', type: 'group', id: 'body', props: { x: 40, rotation: 15 } },
    { op: 'create', type: 'vector', id: 'arm', parent: 'body', props: { scaleX: -1, scaleY: 0.5, originX: 10, originY: 10 } },
    { op: 'create', type: 'path', id: 'hand', parent: 'arm', props: { vertices: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }] } },
    { op: 'set', target: 'meta', props: { background: null, width: 400, height: 300 } },
  ],
  switch: [
    { op: 'create', type: 'switch', id: 'mouth', props: { x: 5, active: 'mouth_o' } },
    { op: 'create', type: 'vector', id: 'mouth_a', parent: 'mouth' },
    { op: 'create', type: 'path', id: 'lip', parent: 'mouth_a', props: { vertices: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }] } },
    { op: 'create', type: 'vector', id: 'mouth_o', parent: 'mouth' },
    { op: 'create', type: 'path', id: 'o', parent: 'mouth_o', props: { vertices: ellipseVertices({ x: 0, y: 0, width: 20, height: 20 }) } },
  ],
  skeleton: [
    { op: 'create', type: 'skeleton', id: 'body', props: { x: 10 } },
    { op: 'create', type: 'bone', id: 'arm', parent: 'body', props: { x: 0, y: 50, length: 80 } },
    { op: 'create', type: 'vector', id: 'hand', parent: 'body', props: { bone: 'arm' } },
    { op: 'create', type: 'path', id: 'palm', parent: 'hand', props: { vertices: [{ x: 80, y: 40, bone: 'arm' }, { x: 100, y: 40 }, { x: 100, y: 60 }] } },
  ],
  image: [
    { op: 'create', type: 'group', id: 'refs', props: { x: 10, rotation: 5 } },
    { op: 'create', type: 'image', id: 'photo', parent: 'refs', props: { src: 'photo.png', width: 200, height: 150, x: 20, y: 30, opacity: 0.5, scaleX: 2, originX: 100, originY: 75 } },
    { op: 'create', type: 'image', id: 'gone', props: { src: 'not_there.png' } },
  ],
  animated: [
    { op: 'create', type: 'skeleton', id: 'body' },
    { op: 'create', type: 'bone', id: 'arm', parent: 'body', props: { x: 0, y: 50, length: 80 } },
    { op: 'create', type: 'vector', id: 'hand', parent: 'body', props: { bone: 'arm' } },
    { op: 'create', type: 'path', id: 'palm', parent: 'hand', props: { vertices: [{ x: 80, y: 40, name: 'tip' }, { x: 100, y: 40 }, { x: 100, y: 60 }] } },
    { op: 'create', type: 'clip', id: 'raise', props: { usage: 'pose', tracks: { arm: { rotation: [{ t: 1, value: -90 }] } } } },
    { op: 'create', type: 'param', id: 'lift', props: { stops: [{ at: 0, pose: null }, { at: 1, pose: 'raise' }] } },
    { op: 'create', type: 'clip', id: 'wave', props: { loop: 'pingpong', tracks: { arm: { rotation: [{ t: 0.5, value: 20, ease: 'ease-in-out' }] }, 'palm.tip': { y: [{ t: 1, value: 30 }] }, palm: { fill: [{ t: 1, value: '#ff0000' }] }, hand: { opacity: [{ t: 1, value: 0.5 }] } } } },
  ],
};

/** @param {string} name */
const fixture = (name) => applyOps(schema, newDocument({ name }), FIXTURES[/** @type {keyof typeof FIXTURES} */ (name)].length ? FIXTURES[/** @type {keyof typeof FIXTURES} */ (name)] : [{ op: 'set', target: 'meta', props: { name } }]).document;

for (const name of Object.keys(FIXTURES)) {
  test(`the runtime plays "${name}" without errors or broken numbers`, () => {
    const svg = new FakePage().createElementNS('', 'svg');
    const player = createPlayer(/** @type {any} */ (svg), fixture(name));
    assert.ok(svg.attributes.get('viewBox'));
    for (const value of svg.values()) assert.doesNotMatch(value, /NaN|undefined|Infinity/, `${name}: ${value}`);
    player.update(fixture(name));
  });
}

test('the runtime draws what the editor draws: shared points, followed stretches and layer transforms', () => {
  const svg = new FakePage().createElementNS('', 'svg');
  createPlayer(/** @type {any} */ (svg), fixture('welded'));
  const [, face] = svg.children; // the background, then the layer
  const d = Object.fromEntries(face.children.map((c) => [c.attributes.get('data-id'), c.attributes.get('d')]));
  assert.match(String(d.mouth), /L50 80$/);
  assert.match(String(d.skin), /^M0 0C0 0 30 80 50 80/);
  const moved = new FakePage().createElementNS('', 'svg');
  createPlayer(/** @type {any} */ (moved), fixture('transformed'));
  assert.match(String(moved.children[0].attributes.get('transform')), /^matrix\(/);
  assert.equal(moved.children.length, 1, 'no background rect when the background is none');
});

test('the runtime draws only the layer a switch shows', () => {
  const svg = new FakePage().createElementNS('', 'svg');
  createPlayer(/** @type {any} */ (svg), fixture('switch'));
  const [, mouth] = svg.children;
  assert.deepEqual(mouth.children.map((c) => c.attributes.get('data-id')), ['mouth_o']);
});

test('the runtime draws a bone layer’s drawing as the setup has it, and no bones', () => {
  const svg = new FakePage().createElementNS('', 'svg');
  createPlayer(/** @type {any} */ (svg), fixture('skeleton'));
  const [, body] = svg.children;
  assert.deepEqual(body.children.map((c) => c.attributes.get('data-id')), ['hand']);
  assert.equal(body.children[0].attributes.get('transform'), undefined, 'binding moves nothing in the setup');
});

test('the runtime finds an image layer’s picture in its assets, or beside the page', () => {
  const svg = new FakePage().createElementNS('', 'svg');
  createPlayer(/** @type {any} */ (svg), fixture('image'), { assets: { 'photo.png': 'data:image/png;base64,AAAA' } });
  const [, refs, gone] = svg.children;
  const [photo] = refs.children;
  const [picture] = photo.children;
  assert.equal(picture.tag, 'image');
  assert.equal(picture.attributes.get('href'), 'data:image/png;base64,AAAA');
  assert.equal(photo.attributes.get('opacity'), '0.5', 'a layer’s opacity goes on its group');
  assert.match(String(photo.attributes.get('transform')), /^matrix\(2 0 0 1 /);
  assert.equal(gone.children[0].attributes.get('href'), 'assets/not_there.png');
});

test('the runtime plays clips with params through the same evaluator as the editor', () => {
  const svg = new FakePage().createElementNS('', 'svg');
  const doc = fixture('animated');
  const player = createPlayer(/** @type {any} */ (svg), doc);
  const hand = () => svg.children[1].children[0];
  assert.equal(hand().attributes.get('transform'), undefined, 'the setup until something plays');
  player.show({ clip: 'wave', t: 1 });
  assert.match(String(hand().attributes.get('transform')), /^matrix\(/, 'the bone turned the hand');
  assert.equal(hand().attributes.get('opacity'), '0.5');
  assert.equal(hand().children[0].attributes.get('fill'), '#ff0000');
  assert.equal(svg.values().join(' '), (() => {
    const direct = new FakePage().createElementNS('', 'svg');
    createPlayer(/** @type {any} */ (direct), doc).show({ clip: 'wave', t: 3 });
    return direct.values().join(' ');
  })(), 'pingpong: t = 3 is t = 1');
  player.show({ clip: null });
  player.set({ lift: 1 });
  assert.match(String(hand().attributes.get('transform')), /^matrix\(0 -1 1 0 /, 'a param blends its pose');
  assert.throws(() => player.play('nope'), /no clip "nope"/);
});

test('the runtime plays puppet clips live, stacked, frame by frame (decision 16)', () => {
  /** @type {((now: number) => void)[]} */
  let frames = [];
  const page = Object.assign(new FakePage(), {
    defaultView: { requestAnimationFrame: (/** @type {(now: number) => void} */ f) => frames.push(f), cancelAnimationFrame: () => (frames = []) },
  });
  /** Runs the waiting frame at a time in ms. @param {number} now */
  const paint = (now) => {
    const waiting = frames;
    frames = [];
    for (const f of waiting) f(now);
  };
  const doc = applyOps(schema, fixture('animated'), [
    { op: 'create', type: 'clip', id: 'tint', props: { usage: 'puppet', loop: 'loop', fade: 0, tracks: { palm: { fill: [{ t: 0, value: '#ff0000' }] } } } },
    { op: 'create', type: 'clip', id: 'dim', props: { usage: 'puppet', duration: 1, fade: 0, tracks: { hand: { opacity: [{ t: 0, value: 0.5 }] } } } },
  ]).document;
  const svg = page.createElementNS('', 'svg');
  const player = createPlayer(/** @type {any} */ (svg), doc);
  const hand = () => svg.children[1].children[0];
  player.play('tint');
  player.play('dim');
  paint(0);
  paint(100);
  assert.equal(hand().children[0].attributes.get('fill'), '#ff0000', 'tint plays');
  assert.equal(hand().attributes.get('opacity'), '0.5', 'and dim on top of it');
  for (let now = 200; now <= 1200; now += 100) paint(now);
  assert.equal(hand().attributes.get('opacity'), undefined, 'dim played once and left');
  assert.equal(hand().children[0].attributes.get('fill'), '#ff0000', 'tint goes on');
  assert.equal(frames.length, 1, 'frames go on while something plays');
  player.stop();
  paint(1300);
  assert.equal(frames.length, 0, 'and stop when nothing does');
  assert.notEqual(hand().children[0].attributes.get('fill'), '#ff0000');
  // A long pause (a page in the background) moves on by one short step, not a jump.
  player.play('dim');
  paint(2000);
  paint(9000);
  assert.equal(hand().attributes.get('opacity'), '0.5', 'dim goes on where it was');
  // A scene plays alone: what played live goes; stopping a clip that is not it leaves it playing; stop() stops it.
  player.play('tint');
  player.play('wave');
  paint(9100);
  assert.equal(hand().attributes.get('opacity'), undefined, 'dim and tint went');
  player.stop('dim');
  assert.equal(frames.length, 1, 'the scene goes on');
  player.stop();
  assert.equal(frames.length, 0);
  // The manifest: the puppet clips an app plays, from the same function as aia manifest.
  const clips = player.manifest().clips.map((c) => c.id);
  assert.deepEqual(clips.slice(-2), ['tint', 'dim']);
  assert.deepEqual(player.manifest().clips.find((c) => c.id === 'dim'), { id: 'dim', description: '', duration: 1, loop: 'once', fade: 0, params: [], animates: ['hand'] });
});

test('a .aia file plays in the runtime as its document does, from the module and the bundled script (decision 17)', async () => {
  const doc = fixture('animated');
  const file = JSON.parse(JSON.stringify(aiaFileOf({ ...doc, objects: doc.objects.map((o, i) => (i ? o : { ...o, locked: true })) }, { 'x.png': 'data:image/png;base64,AA==' })));
  assert.equal(file.document.objects[0].locked, undefined, 'the editor’s lock is left out');
  assert.deepEqual(readAiaFile(file).assets, { 'x.png': 'data:image/png;base64,AA==' });
  const direct = new FakePage().createElementNS('', 'svg');
  createPlayer(/** @type {any} */ (direct), doc).show({ clip: 'wave', t: 0.7 });
  const opened = new FakePage().createElementNS('', 'svg');
  openAia(/** @type {any} */ (opened), file).show({ clip: 'wave', t: 0.7 });
  assert.deepEqual(opened.values(), direct.values());
  // The bundled script loads it with fetch, as an app's page does.
  const context = vm.createContext({ fetch: async (/** @type {string} */ url) => ({ ok: url === 'char.aia', status: 404, statusText: 'Not Found', json: async () => file }) });
  vm.runInContext(bundleRuntime(), context);
  const loaded = new FakePage().createElementNS('', 'svg');
  (await context.aiaRuntime.load(loaded, 'char.aia')).show({ clip: 'wave', t: 0.7 });
  assert.deepEqual(loaded.values(), direct.values());
  await assert.rejects(context.aiaRuntime.load(loaded, 'gone.aia'), /Could not load gone\.aia: 404/);
  // What is not a .aia, or is newer than the runtime, says so.
  assert.throws(() => readAiaFile(doc), /not a \.aia file/);
  assert.throws(() => readAiaFile({ ...file, version: 99 }), /version 99, newer than this runtime reads/);
  assert.throws(() => readAiaFile({ format: 'aia', version: 1 }), /no document/);
  for (const version of [0, -1, 1.5, '1', null]) assert.throws(() => readAiaFile({ ...file, version }), /no valid version/, String(version));
});

test('the runtime refuses params it cannot set, as play refuses clips (part 7 closing)', () => {
  const doc = applyOps(schema, fixture('animated'), [
    { op: 'create', type: 'param', id: 'mood', props: { min: -1, max: 1 } },
    { op: 'create', type: 'param', id: 'viseme', props: { kind: 'enum', options: ['rest', 'a', 'o'] } },
    { op: 'create', type: 'param', id: 'look', props: { kind: 'pad' } },
  ]).document;
  const player = createPlayer(/** @type {any} */ (new FakePage().createElementNS('', 'svg')), doc);
  player.set({ mood: 5, viseme: 'o', look: { x: 0.5, y: -1 } }); // out of range is kept in it, not refused
  player.set({ mood: undefined }); // back to its rest
  assert.throws(() => player.set({ smile: 1 }), /there is no param "smile"/);
  assert.throws(() => player.set({ wave: 1 }), /there is no param "wave"/, 'a clip is not a param');
  assert.throws(() => player.set({ mood: 'happy' }), /mood takes a number from -1 to 1/);
  assert.throws(() => player.set({ viseme: 'e' }), /viseme is one of rest, a, o/);
  assert.throws(() => player.set({ look: 0.5 }), /look is a pad: set it to \{ x, y \}/);
  assert.throws(() => player.show({ params: { nope: 1 } }), /there is no param "nope"/);
});

test('the bundled runtime of exported pages runs on its own and draws the same', () => {
  const context = vm.createContext({});
  vm.runInContext(bundleRuntime(), context);
  const svg = new FakePage().createElementNS('', 'svg');
  context.aiaRuntime.createPlayer(svg, fixture('welded'));
  const direct = new FakePage().createElementNS('', 'svg');
  createPlayer(/** @type {any} */ (direct), fixture('welded'));
  assert.deepEqual(svg.values(), direct.values());
  // And plays clips the same.
  const bundled = new FakePage().createElementNS('', 'svg');
  context.aiaRuntime.createPlayer(bundled, fixture('animated')).show({ clip: 'wave', t: 0.7, params: { lift: 0.3 } });
  const module = new FakePage().createElementNS('', 'svg');
  createPlayer(/** @type {any} */ (module), fixture('animated')).show({ clip: 'wave', t: 0.7, params: { lift: 0.3 } });
  assert.deepEqual(bundled.values(), module.values());
});
