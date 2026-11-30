// Switch layers: one variant drawn at a time, the same for drawing, measuring, picking, the store and the `aia`
// commands.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadSchema } from '../server/schema.js';
import { createStore } from '../server/store.js';
import { createAia } from '../server/aia.js';
import { newDocument } from '../src/core/document.js';
import { applyOps } from '../src/core/operations.js';
import { toSvg } from '../src/core/draw.js';
import { measure } from '../src/core/measure.js';
import { partsAt } from '../src/core/pick.js';
import { isDrawn, variantOf, variantsHolding } from '../src/core/switches.js';

const schema = loadSchema();

/** A mouth switch with two variants, each a vector layer with one square part. */
const MOUTH = [
  { op: 'create', type: 'switch', id: 'mouth' },
  { op: 'create', type: 'vector', id: 'mouth_a', parent: 'mouth' },
  { op: 'create', type: 'path', id: 'lip', parent: 'mouth_a', props: { vertices: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] } },
  { op: 'create', type: 'vector', id: 'mouth_o', parent: 'mouth' },
  { op: 'create', type: 'path', id: 'o', parent: 'mouth_o', props: { vertices: [{ x: 100, y: 100 }, { x: 140, y: 100 }, { x: 140, y: 140 }, { x: 100, y: 140 }] } },
];
const mouth = (/** @type {any[]} */ more = []) => applyOps(schema, newDocument(), [...MOUTH, ...more]).document;
const find = (/** @type {any} */ doc, /** @type {string} */ id) => doc.objects.find((/** @type {any} */ o) => o.id === id);

test('a switch draws only the layer it shows: the first one until another is picked', () => {
  const first = mouth();
  assert.equal(variantOf(first, find(first, 'mouth')), 'mouth_a');
  assert.match(toSvg(first), /data-id="lip"/);
  assert.doesNotMatch(toSvg(first), /data-id="o"/);
  const picked = mouth([{ op: 'set', target: 'mouth', props: { active: 'mouth_o' } }]);
  assert.match(toSvg(picked), /data-id="o"/);
  assert.doesNotMatch(toSvg(picked), /data-id="lip"/);
  // The editor shows a picked hidden variant, without changing the document.
  assert.match(toSvg(first, { showing: variantsHolding(first, ['o']) }), /data-id="o"/);
  // Drawing only a hidden variant draws it.
  assert.match(toSvg(first, { only: ['mouth_o'] }), /data-id="o"/);
});

test('measuring, picking and drawn-ness follow the variant shown', () => {
  const doc = mouth();
  const byId = Object.fromEntries(measure(doc).map((m) => [m.id, m]));
  assert.deepEqual(byId.mouth.box, { x: 0, y: 0, width: 20, height: 20 }, 'a switch is where its shown layer is');
  assert.equal(byId.o.shown, false);
  assert.equal(byId.o.hiddenBy, 'mouth');
  assert.equal(byId.lip.hiddenBy, null);
  assert.equal(isDrawn(doc, find(doc, 'o')), false);
  assert.deepEqual(partsAt(doc, { x: 120, y: 120 }, 2).map((p) => p.id), [], 'a hidden variant is not picked');
});

test('active must name a layer inside the switch; a rename follows it', () => {
  assert.throws(() => mouth([{ op: 'set', target: 'mouth', props: { active: 'lip' } }]), /broken switch: switch mouth shows "lip", but that is not a layer inside it \(inside it: mouth_a, mouth_o\)/);
  assert.throws(() => mouth([{ op: 'set', target: 'mouth', props: { active: 'Not an id' } }]), /active must be the id of a layer inside it/);
  const renamed = mouth([{ op: 'set', target: 'mouth', props: { active: 'mouth_o' } }, { op: 'rename', target: 'mouth_o', id: 'round' }]);
  assert.equal(find(renamed, 'mouth').active, 'round');
  assert.throws(() => applyOps(schema, newDocument(), [{ op: 'create', type: 'path', id: 'p', parent: null }]), /cannot go at the root/);
  assert.doesNotThrow(() => mouth([{ op: 'create', type: 'switch', id: 'eyes', parent: 'mouth' }]), 'a switch can hold a switch');
});

/** @type {string} */
let folder;
/** @type {ReturnType<typeof createStore>} */
let store;
/** @type {ReturnType<typeof createAia>} */
let aia;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-switch-'));
  store = createStore({ folder, schema });
  aia = createAia({ store, schema });
});

afterEach(() => fs.rm(folder, { recursive: true, force: true }));

test('deleting or moving out the layer a switch shows leaves it showing the first one, and undo brings it back', async () => {
  const { id } = await store.create({ name: 'Face' });
  await store.apply(id, [...MOUTH, { op: 'set', target: 'mouth', props: { active: 'mouth_o' } }], { origin: 'ai' });
  const deleted = await store.apply(id, [{ op: 'delete', target: 'mouth_o' }], { origin: 'user' });
  assert.equal(find(deleted.document, 'mouth').active, undefined);
  const back = await store.undo(id, 'user');
  assert.equal(find(back.document, 'mouth').active, 'mouth_o');
  const moved = await store.apply(id, [{ op: 'move', target: 'mouth_o', parent: null }], { origin: 'user' });
  assert.equal(find(moved.document, 'mouth').active, undefined);
  // A typo is refused, not mended.
  await assert.rejects(store.apply(id, [{ op: 'set', target: 'mouth', props: { active: 'nose' } }], { origin: 'ai' }), /not a layer inside it/);
});

test('aia switch lists the layers of a switch and shows another; bounds says which switch hides a part', async () => {
  await aia.run('new face');
  assert.ok((await aia.run(['ops', 'face', JSON.stringify(MOUTH)])).ok);
  const list = await aia.run('switch face mouth');
  assert.equal(list.text, 'mouth: inside it, from the back: mouth_a (shows), mouth_o.');
  const picked = await aia.run('switch face mouth mouth_o');
  assert.equal(picked.text, 'mouth shows mouth_o; inside it, from the back: mouth_a, mouth_o (shows).');
  assert.match((await aia.run('bounds face lip')).text, /lip: box 0,0,20,20 · center 10,10 \(hidden: mouth shows another layer; aia switch\)/);
  const wrong = await aia.run('switch face mouth lip');
  assert.equal(wrong.ok, false);
  assert.match(wrong.text, /lip is not a layer inside mouth/);
  assert.match((await aia.run('switch face mouth_a')).text, /mouth_a is a vector layer, not a switch layer/);
  assert.match((await aia.run('guide switch')).text, /Can hold: vector, image, group, switch/);
});
