// Bones and binding (decision 13): where bones are, how what is bound follows a turned bone (a test pose), the
// checks and the store's mending, and the `aia` commands.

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
import { resolveDoc } from '../src/core/points.js';
import { bindPointsOps, boneFromTo, boneOnArtboard, nearestBone, posedDoc } from '../src/core/skeleton.js';
import { worldOf } from '../src/core/transform.js';
import { apply } from '../src/core/geometry.js';

const schema = loadSchema();

/**
 * An arm in a bone layer moved 100 right: upper from 0,100 to 100,100 and lower on to 200,100 (in the bone layer);
 * a sleeve bound point by point, and a hand bound whole to lower.
 */
const ARM = [
  { op: 'create', type: 'skeleton', id: 'body', props: { x: 100 } },
  { op: 'create', type: 'bone', id: 'upper', parent: 'body', props: { x: 0, y: 100, length: 100 } },
  { op: 'create', type: 'bone', id: 'lower', parent: 'upper', props: { x: 100, y: 0, length: 100 } },
  { op: 'create', type: 'vector', id: 'arm', parent: 'body' },
  {
    op: 'create',
    type: 'path',
    id: 'sleeve',
    parent: 'arm',
    props: { closed: false, fill: null, vertices: [{ x: 0, y: 100, bone: 'upper' }, { x: 100, y: 100, name: 'elbow', bone: 'upper' }, { x: 200, y: 100, bone: 'lower', out: { x: 10, y: 0 } }] },
  },
  { op: 'create', type: 'vector', id: 'hand', parent: 'body', props: { bone: 'lower' } },
  { op: 'create', type: 'path', id: 'palm', parent: 'hand', props: { vertices: [{ x: 200, y: 90 }, { x: 220, y: 90 }, { x: 220, y: 110 }] } },
];
const arm = (/** @type {any[]} */ more = []) => applyOps(schema, newDocument(), [...ARM, ...more]).document;
const find = (/** @type {any} */ doc, /** @type {string} */ id) => doc.objects.find((/** @type {any} */ o) => o.id === id);
/** @param {{ x: number, y: number }} p */
const near = (p) => ({ x: Math.round(p.x * 100) / 100 || 0, y: Math.round(p.y * 100) / 100 || 0 });

test('bones chain from their parent, in the bone layer’s coordinates', () => {
  const doc = arm();
  assert.deepEqual(boneOnArtboard(doc, find(doc, 'lower')), { joint: { x: 200, y: 100 }, tip: { x: 300, y: 100 } });
  const turned = /** @type {any} */ (boneOnArtboard(doc, find(doc, 'lower'), { upper: 90 }));
  assert.deepEqual([near(turned.joint), near(turned.tip)], [{ x: 100, y: 200 }, { x: 100, y: 300 }]);
  // From where the joint and the tip go, back to x, y, rotation and length.
  assert.deepEqual(boneFromTo(doc, find(doc, 'body'), 'upper', { x: 100, y: 100 }, { x: 100, y: 150 }), { x: 100, y: 0, rotation: 90, length: 50 });
  assert.equal(nearestBone(doc, find(doc, 'body'), { x: 180, y: 110 })?.id, 'lower');
});

test('in the setup binding moves nothing; a turned bone moves the points and layers bound to it', () => {
  const doc = arm();
  assert.equal(posedDoc(doc, {}), doc);
  assert.equal(posedDoc(doc, { lower: 0 }), doc);
  const posed = posedDoc(doc, { lower: 90 });
  const sleeve = find(posed, 'sleeve').vertices;
  assert.deepEqual(near(sleeve[1]), { x: 100, y: 100 }, 'the elbow follows upper, which did not turn');
  assert.deepEqual(near(sleeve[2]), { x: 100, y: 200 }, 'the wrist turns with lower around the elbow');
  assert.deepEqual(near(sleeve[2].out), { x: 0, y: 10 }, 'its handle turns with it');
  // The hand turns whole around the elbow (on the artboard: 200,100).
  assert.deepEqual(near(apply(worldOf(posed, 'hand'), { x: 200, y: 90 })), { x: 210, y: 200 });
  assert.match(toSvg(doc, { turns: { lower: 90 } }), /data-id="hand" transform="matrix\(0 1 -1 0 /);
  assert.doesNotMatch(toSvg(doc), /data-id="upper"/, 'bones are not drawn');
  // The stored document does not change.
  assert.deepEqual(find(doc, 'sleeve').vertices[2], { x: 200, y: 100, bone: 'lower', out: { x: 10, y: 0 } });
});

test('a shared point follows its owner’s bone, and a part bound whole follows its bone', () => {
  const doc = arm([
    { op: 'create', type: 'path', id: 'cuff', parent: 'arm', props: { closed: false, fill: null, vertices: [{ ref: 'sleeve.elbow' }, { x: 150, y: 120 }] } },
    { op: 'create', type: 'path', id: 'patch', parent: 'arm', props: { bone: 'lower', vertices: [{ x: 150, y: 95 }, { x: 160, y: 95 }, { x: 160, y: 105 }] } },
  ]);
  const posed = resolveDoc(posedDoc(doc, { upper: 90 }));
  assert.deepEqual(near(find(posed, 'cuff').vertices[0]), { x: 0, y: 200 }, 'the shared elbow goes where upper takes it');
  assert.deepEqual(near(find(posed, 'cuff').vertices[1]), { x: 150, y: 120 }, 'an unbound point stays');
  assert.deepEqual(near(find(posed, 'patch').vertices[0]), { x: 5, y: 250 }, 'the patch turns with lower, which turns with upper around the shoulder');
});

test('a binding names a bone of its own bone layer; a rename follows it; bones measure from joint to tip', () => {
  assert.throws(() => arm([{ op: 'set', target: 'hand', props: { bone: 'leg' } }]), /broken binding: hand is bound to "leg", but that is not a bone of body \(its bones: upper, lower\)/);
  assert.throws(() => arm([{ op: 'create', type: 'vector', id: 'loose' }, { op: 'set', target: 'loose', props: { bone: 'upper' } }]), /loose is bound to "upper", but it is not inside a bone layer/);
  assert.throws(() => arm([{ op: 'create', type: 'bone', id: 'stray' }]), /a bone cannot go at the root/);
  assert.throws(() => arm([{ op: 'create', type: 'path', id: 'p', parent: 'arm', props: { vertices: [{ ref: 'sleeve.elbow', bone: 'upper' }, { x: 0, y: 0 }] } }]), /follows the bone of that point/);
  const renamed = arm([{ op: 'rename', target: 'lower', id: 'forearm' }]);
  assert.equal(find(renamed, 'hand').bone, 'forearm');
  assert.equal(find(renamed, 'sleeve').vertices[2].bone, 'forearm');
  const byId = Object.fromEntries(measure(arm()).map((m) => [m.id, m]));
  assert.deepEqual(byId.lower.box, { x: 200, y: 100, width: 100, height: 0 });
});

test('Bind Points binds the point a shared vertex shares, each to a bone or to its nearest, and unbinds', () => {
  const doc = arm([{ op: 'create', type: 'path', id: 'cuff', parent: 'arm', props: { closed: false, fill: null, vertices: [{ ref: 'sleeve.elbow' }, { x: 190, y: 104 }] } }]);
  const shared = applyOps(schema, doc, bindPointsOps(resolveDoc(doc), [{ part: 'cuff', index: 0 }], { bone: 'lower' }).ops).document;
  assert.equal(find(shared, 'sleeve').vertices[1].bone, 'lower', 'the owner’s vertex gets it');
  assert.deepEqual(find(shared, 'cuff').vertices[0], { ref: 'sleeve.elbow' }, 'the sharing vertex stays as it was stored');
  const near = bindPointsOps(resolveDoc(doc), [{ part: 'cuff', index: 1 }], { near: true });
  assert.deepEqual([...(near.bones.get('cuff') ?? [])], ['lower']);
  const none = applyOps(schema, doc, bindPointsOps(resolveDoc(doc), [{ part: 'sleeve', index: 0 }], { bone: null }).ops).document;
  assert.equal(find(none, 'sleeve').vertices[0].bone, undefined);
});

/** @type {string} */
let folder;
/** @type {ReturnType<typeof createStore>} */
let store;
/** @type {ReturnType<typeof createAia>} */
let aia;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-bones-'));
  store = createStore({ folder, schema });
  aia = createAia({ store, schema });
});

afterEach(() => fs.rm(folder, { recursive: true, force: true }));

test('deleting a bone binds what followed it to its parent bone; moving out of the bone layer unbinds; undo brings it back', async () => {
  const { id } = await store.create({ name: 'Puppet' });
  await store.apply(id, ARM, { origin: 'ai' });
  const gone = await store.apply(id, [{ op: 'delete', target: 'lower' }], { origin: 'user' });
  assert.equal(find(gone.document, 'hand').bone, 'upper');
  assert.equal(find(gone.document, 'sleeve').vertices[2].bone, 'upper');
  const back = await store.undo(id, 'user');
  assert.equal(find(back.document, 'hand').bone, 'lower');
  const out = await store.apply(id, [{ op: 'move', target: 'hand', parent: null }], { origin: 'user' });
  assert.equal(find(out.document, 'hand').bone, undefined);
  // A bone that never was is refused, not mended.
  await assert.rejects(store.apply(id, [{ op: 'set', target: 'arm', props: { bone: 'shin' } }], { origin: 'ai' }), /not a bone of body/);
});

test('aia bone makes bones (and the bone layer), aia bind binds, and render and bounds take --turn', async () => {
  await aia.run('new puppet');
  const first = await aia.run('bone puppet body upper --from 200,200 --to 300,200');
  assert.match(first.text, /^Made the bone upper in body \(a new bone layer\): joint 200,200 → tip 300,200 on the artboard \(length 100\)/);
  assert.match((await aia.run('bone puppet body lower --parent upper --to 300,300')).text, /lower in body, inside upper: joint 300,200 → tip 300,300/);
  assert.match((await aia.run('bone puppet body knee --parent shin --to 0,0')).text, /shin is not a bone of body \(its bones: upper, lower\)/);
  assert.match((await aia.run('bone puppet body same --from 5,5 --to 5,5')).text, /a bone needs a length/);
  await aia.run('rect puppet arm sleeve --box 200,190,100,20 --in body');
  await aia.run('rect puppet hand palm --box 290,290,20,20 --in body');
  assert.match((await aia.run('bind puppet sleeve --near')).text, /^Bound each point to its nearest bone: sleeve: upper/);
  assert.match((await aia.run('bind puppet hand --bone lower')).text, /^Bound to lower: hand\. Try it: aia render puppet --turn lower=30/);
  assert.match((await aia.run('bind puppet upper --bone lower')).text, /upper is a bone/);
  assert.match((await aia.run('bind puppet hand')).text, /Say one of: --bone <bone>, --near or --none/);
  const bounds = (await aia.run('bounds puppet --turn lower=90')).text;
  assert.match(bounds, /body: box .* \(bone layer\)/);
  assert.match(bounds, / {4}lower: joint 300,200 → tip 200,200 \(bone, inside upper\)/);
  assert.match(bounds, /palm: box 190,190,20,20 · center 200,200/, 'the hand turns with lower around its joint');
  const render = await aia.run('render puppet --turn lower=45');
  assert.ok(render.ok);
  assert.match(render.text, /bones turned: lower \+45° \(not saved\)/);
  assert.match((await aia.run('render puppet --turn elbow=10')).text, /there is no bone "elbow"/);
  assert.match((await aia.run('bind puppet hand --none')).text, /^Unbound: hand\.$/);
  assert.match((await aia.run('guide start')).text, /skeleton a bone layer/);
});
