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
import { isDrawn, showNewVariant, variantOf, variantsHolding } from '../src/core/switches.js';
import { copyLayerOps } from '../src/core/copy.js';
import { resolveDoc } from '../src/core/points.js';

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

test('drawing only parts of two variants of one switch draws both; drawing a switch draws it as it is', () => {
  const doc = mouth();
  const both = toSvg(doc, { only: ['lip', 'o'] });
  assert.match(both, /data-id="lip"/);
  assert.match(both, /data-id="o"/);
  const whole = toSvg(doc, { only: ['mouth'] });
  assert.match(whole, /data-id="lip"/);
  assert.doesNotMatch(whole, /data-id="o"/);
  // The editor shows every picked hidden variant.
  assert.deepEqual(variantsHolding(doc, ['lip', 'o']), { mouth: ['mouth_a', 'mouth_o'] });
});

test('what counts when picking is the caller’s: by default what is drawn, or the variants the editor shows', () => {
  const doc = mouth();
  const showing = variantsHolding(doc, ['o']);
  assert.deepEqual(partsAt(doc, { x: 120, y: 120 }, 2, (part) => isDrawn(doc, part, showing)).map((p) => p.id), ['o']);
});

test('nested switches: the outermost one that hides a part is named, since showing an inner one would not show it', () => {
  const doc = mouth([
    { op: 'create', type: 'switch', id: 'inner', parent: 'mouth' },
    { op: 'create', type: 'vector', id: 'deep', parent: 'inner' },
    { op: 'create', type: 'path', id: 'tongue', parent: 'deep', props: { vertices: [{ x: 0, y: 0 }, { x: 5, y: 5 }] } },
    { op: 'create', type: 'vector', id: 'other', parent: 'inner', index: 0 },
  ]);
  const byId = Object.fromEntries(measure(doc).map((m) => [m.id, m]));
  assert.equal(byId.tongue.hiddenBy, 'mouth');
});

test('a layer made inside a switch by the editor is the one it shows; a copied layer copies what is inside it', () => {
  const doc = mouth();
  assert.deepEqual(showNewVariant(doc, 'mouth', 'mouth_e'), [{ op: 'set', target: 'mouth', props: { active: 'mouth_e' } }]);
  assert.deepEqual(showNewVariant(doc, 'mouth_a', 'x'), []);
  // A copy of the whole switch shows the copy of the layer it showed.
  const picked = mouth([{ op: 'set', target: 'mouth', props: { active: 'mouth_o' } }]);
  const { ops, id, ids } = copyLayerOps(resolveDoc(picked), find(picked, 'mouth'));
  const copied = applyOps(schema, picked, ops).document;
  assert.equal(id, 'mouth_2');
  assert.equal(find(copied, 'mouth_2').active, ids.get('mouth_o'));
  assert.equal(find(copied, ids.get('o') ?? '').parent, ids.get('mouth_o'));
  assert.deepEqual(copied.objects.filter((/** @type {any} */ o) => !o.parent).map((/** @type {any} */ o) => o.id), ['mouth', 'mouth_2']);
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

test('renaming the shown layer and taking it away in one batch mends the switch; the conflict says why active changed', async () => {
  const { id } = await store.create({ name: 'Face' });
  await store.apply(id, [...MOUTH, { op: 'set', target: 'mouth', props: { active: 'mouth_o' } }], { origin: 'ai' });
  const gone = await store.apply(id, [{ op: 'rename', target: 'mouth_o', id: 'round' }, { op: 'delete', target: 'round' }], { origin: 'ai' });
  assert.equal(find(gone.document, 'mouth').active, undefined);
  // The person picks mouth_a; the AI then takes it away, so active goes back to none by itself.
  await store.apply(id, [{ op: 'set', target: 'mouth', props: { active: 'mouth_a' } }], { origin: 'user' });
  await store.apply(id, [{ op: 'create', type: 'vector', id: 'spare', parent: 'mouth' }, { op: 'delete', target: 'mouth_a' }], { origin: 'ai' });
  await assert.rejects(store.undo(id, 'user'), /mouth\.active, which the AI changed after that step \(picking another layer, or taking away the one it showed\)/);
});

test('aia switch lists the layers of a switch and shows another; bounds says which switch hides a part', async () => {
  await aia.run('new face');
  assert.ok((await aia.run(['ops', 'face', JSON.stringify(MOUTH)])).ok);
  const list = await aia.run('switch face mouth');
  assert.equal(list.text, 'mouth: inside it, from the back: mouth_a (shows: the first, none is named), mouth_o.');
  const picked = await aia.run('switch face mouth mouth_o');
  assert.equal(picked.text, 'mouth shows mouth_o; inside it, from the back: mouth_a, mouth_o (shows).');
  assert.match((await aia.run('bounds face lip')).text, /lip: box 0,0,20,20 · center 10,10 \(hidden: mouth shows another layer; aia switch\)/);
  const wrong = await aia.run('switch face mouth lip');
  assert.equal(wrong.ok, false);
  assert.match(wrong.text, /lip is not a layer inside mouth/);
  assert.match((await aia.run('switch face mouth_a')).text, /mouth_a is a vector layer, not a switch layer/);
  assert.match((await aia.run('guide switch')).text, /Can hold: vector, image, group, switch/);
});

test('aia draws a new layer inside a switch with --in, says which one it shows, and --first shows the first again', async () => {
  await aia.run('new face');
  assert.ok((await aia.run(['ops', 'face', JSON.stringify(MOUTH)])).ok);
  const into = await aia.run('rect face mouth lip_e --box 0,0,10,10');
  assert.equal(into.ok, false);
  assert.match(into.text, /mouth is a switch layer: shapes go into a vector layer; to draw in a new layer inside it: aia rect face <new layer> lip_e --in mouth/);
  const drawn = await aia.run('ellipse face mouth_e e --box 0,0,10,10 --in mouth');
  assert.match(drawn.text, /Drew the ellipse e in mouth_e \(a new layer in mouth\)/);
  assert.match(drawn.text, /mouth shows mouth_a, not mouth_e: aia switch face mouth mouth_e to show it/);
  assert.match((await aia.run('rect face mouth_a r --box 0,0,5,5 --in mouth_o')).text, /--in names a group, switch, mask or bone layer/);
  assert.equal((await aia.run('switch face mouth')).text, 'mouth: inside it, from the back: mouth_a (shows: the first, none is named), mouth_o, mouth_e.');
  await aia.run('switch face mouth mouth_o');
  assert.match((await aia.run('switch face mouth --first')).text, /^mouth shows its first layer; inside it, from the back: mouth_a \(shows: the first/);
  assert.match((await aia.run('switch face mouth mouth_o mouth_e')).text, /takes one layer to show, not 2/);
  assert.match((await aia.run('switch face mouth --none')).text, /has no --none \(it takes --first\)/);
  await aia.run(['ops', 'face', JSON.stringify([{ op: 'set', target: 'mouth_a', props: { visible: false } }])]);
  assert.match((await aia.run('switch face mouth')).text, /mouth_a \(shows: the first, none is named; but it is hidden, so nothing draws\)/);
});

test('aia copy copies a layer whole, right above it; in a switch it says which one shows', async () => {
  await aia.run('new face');
  assert.ok((await aia.run(['ops', 'face', JSON.stringify(MOUTH)])).ok);
  const made = await aia.run('copy face mouth_a --id mouth_e');
  assert.match(made.text, /^Made mouth_e, a copy of mouth_a, right above it in mouth; inside it: lip → lip_2\./);
  assert.match(made.text, /mouth still shows mouth_a: aia switch face mouth mouth_e to show the copy/);
  assert.match((await aia.run('copy face mouth_a --move 5,5')).text, /--move copies parts; a layer is copied in place/);
  assert.match((await aia.run('copy face lip mouth_o')).text, /mouth_o is a vector layer: copy it alone/);
  assert.match((await aia.run('copy face nose')).text, /there is no object "nose"/);
});
