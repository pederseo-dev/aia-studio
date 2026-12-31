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
import { bindByProximityOps, bindPointsOps, boneFromTo, boneOfPoint, boneOnArtboard, nearestBone, ownPointsOf, posedDoc, reparentManyOps, reparentOps, turnsTogether, unbindOps, unposedVertices, withValues, skinned } from '../src/core/skeleton.js';
import { copyLayerOps } from '../src/core/copy.js';
import { unweld, weld } from '../src/core/weld.js';
import { holdsLayers, isLayer } from '../src/core/transform.js';
import { layerThrough, worldOf } from '../src/core/transform.js';
import { apply } from '../src/core/geometry.js';
import { turnValues } from '../src/core/pose.js';

/** posedDoc with a test pose (degrees bones turn). @param {any} doc @param {Record<string, number>} turns */
const turned = (doc, turns) => posedDoc(doc, turnValues(doc, turns));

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
  const posedArm = turned(doc, { upper: 90 });
  const lowerNow = /** @type {any} */ (boneOnArtboard(posedArm, find(posedArm, 'lower')));
  assert.deepEqual([near(lowerNow.joint), near(lowerNow.tip)], [{ x: 100, y: 200 }, { x: 100, y: 300 }]);
  // From where the joint and the tip go, back to x, y, rotation and length.
  assert.deepEqual(boneFromTo(doc, find(doc, 'body'), 'upper', { x: 100, y: 100 }, { x: 100, y: 150 }), { x: 100, y: 0, rotation: 90, length: 50 });
  assert.equal(nearestBone(doc, find(doc, 'body'), { x: 180, y: 110 })?.id, 'lower');
});

test('in the setup binding moves nothing; a turned bone moves the points and layers bound to it', () => {
  const doc = arm();
  assert.equal(turned(doc, {}), doc);
  assert.equal(turned(doc, { lower: 0 }), doc);
  const posed = turned(doc, { lower: 90 });
  const sleeve = find(posed, 'sleeve').vertices;
  assert.deepEqual(near(sleeve[1]), { x: 100, y: 100 }, 'the elbow follows upper, which did not turn');
  assert.deepEqual(near(sleeve[2]), { x: 100, y: 200 }, 'the wrist turns with lower around the elbow');
  assert.deepEqual(near(sleeve[2].out), { x: 0, y: 10 }, 'its handle turns with it');
  // The hand turns whole around the elbow (on the artboard: 200,100).
  assert.deepEqual(near(apply(worldOf(posed, 'hand'), { x: 200, y: 90 })), { x: 210, y: 200 });
  assert.match(toSvg(doc, { pose: turnValues(doc, { lower: 90 }) }), /data-id="hand" transform="matrix\(0 1 -1 0 /);
  assert.doesNotMatch(toSvg(doc), /data-id="upper"/, 'bones are not drawn');
  // The stored document does not change.
  assert.deepEqual(find(doc, 'sleeve').vertices[2], { x: 200, y: 100, bone: 'lower', out: { x: 10, y: 0 } });
});

test('a shared point follows its owner’s bone, and a part bound whole follows its bone', () => {
  const doc = arm([
    { op: 'create', type: 'path', id: 'cuff', parent: 'arm', props: { closed: false, fill: null, vertices: [{ ref: 'sleeve.elbow' }, { x: 150, y: 120 }] } },
    { op: 'create', type: 'path', id: 'patch', parent: 'arm', props: { bone: 'lower', vertices: [{ x: 150, y: 95 }, { x: 160, y: 95 }, { x: 160, y: 105 }] } },
  ]);
  const posed = resolveDoc(turned(doc, { upper: 90 }));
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
  assert.deepEqual(near.chosen.map((c) => c.bone), ['lower']);
  const none = applyOps(schema, doc, bindPointsOps(resolveDoc(doc), [{ part: 'sleeve', index: 0 }], { bone: null }).ops).document;
  assert.equal(find(none, 'sleeve').vertices[0].bone, undefined);
});

test('isLayer and holdsLayers match the schema: the types that extend layer, and those that hold them', () => {
  const layers = [...schema.values()].filter((t) => !t.abstract && t.properties.locked).map((t) => t.name);
  for (const t of schema.values()) {
    if (t.abstract || t.name === 'meta') continue;
    assert.equal(isLayer({ id: 'x', type: t.name, parent: null }), layers.includes(t.name), t.name);
    assert.equal(holdsLayers({ id: 'x', type: t.name, parent: null }), t.childTypes.some((c) => layers.includes(c)), t.name);
  }
  assert.equal(schema.get('bone')?.properties.length.default, 100, 'lengthOf takes the same default');
});

test('nested bone layers: the inner one’s bones go where the outer bone takes them; a posed layer keeps its pivot', () => {
  const doc = arm([
    { op: 'create', type: 'skeleton', id: 'inner', parent: 'body', props: { bone: 'lower' } },
    { op: 'create', type: 'bone', id: 'finger', parent: 'inner', props: { x: 200, y: 100, length: 20 } },
  ]);
  const posed = turned(doc, { lower: 90 });
  const at = /** @type {any} */ (boneOnArtboard(posed, find(posed, 'finger')));
  assert.deepEqual([near(at.joint), near(at.tip)], [{ x: 200, y: 200 }, { x: 200, y: 220 }]);
  assert.equal(find(posed, 'lower').rotation, 90, 'the posed document has the bone turned');
  // A transformed layer without an origin turns around the pivot it has in the setup.
  const loose = { ...arm(), objects: arm().objects.map((/** @type {any} */ o) => (o.id === 'arm' ? { ...o, rotation: 30 } : o)) };
  const still = apply(worldOf(turned(loose, { lower: 45 }), 'arm'), { x: 0, y: 100 });
  assert.deepEqual(near(still), near(apply(worldOf(loose, 'arm'), { x: 0, y: 100 })), 'an unbound point of it stays');
});

test('Reparent Bone keeps the bone where it is; a bone cannot hang from itself or from outside its bone layer', () => {
  const doc = arm();
  const root = applyOps(schema, doc, reparentOps(doc, 'lower', 'body')).document;
  assert.equal(find(root, 'lower').parent, 'body');
  assert.deepEqual(boneOnArtboard(root, find(root, 'lower')), boneOnArtboard(doc, find(doc, 'lower')));
  const back = applyOps(schema, root, reparentOps(root, 'lower', 'upper')).document;
  assert.deepEqual({ x: find(back, 'lower').x, y: find(back, 'lower').y ?? 0, r: find(back, 'lower').rotation ?? 0 }, { x: 100, y: 0, r: 0 });
  assert.throws(() => reparentOps(doc, 'upper', 'lower'), /a bone cannot hang from itself or one of its children/);
  assert.throws(() => reparentOps(doc, 'upper', 'arm'), /arm is not a bone of body/);
});

test('bind by proximity binds whole the pieces with nothing bound inside, and goes down into the others', () => {
  const doc = arm([
    { op: 'create', type: 'vector', id: 'shirt', parent: 'body' },
    { op: 'create', type: 'path', id: 'cloth', parent: 'shirt', props: { vertices: [{ x: 10, y: 90 }, { x: 60, y: 90 }, { x: 60, y: 110 }] } },
    { op: 'create', type: 'path', id: 'button', parent: 'arm', props: { vertices: [{ x: 230, y: 95 }, { x: 240, y: 95 }, { x: 240, y: 105 }] } },
  ]);
  const { chosen } = bindByProximityOps(resolveDoc(doc), find(doc, 'body'));
  assert.deepEqual(chosen, [{ id: 'button', bone: 'lower' }, { id: 'shirt', bone: 'upper' }], 'arm has bound points: its unbound part goes alone; hand is bound already');
});

test('Bind Points reaches holes; a shared point follows its owner’s bone; welding and unwelding keep the bone', () => {
  const ring = arm([
    { op: 'create', type: 'path', id: 'ring', parent: 'arm', props: { vertices: [{ x: 150, y: 80 }, { x: 250, y: 80 }, { x: 250, y: 120 }, { x: 150, y: 120 }], holes: [[{ x: 190, y: 95 }, { x: 210, y: 95 }, { x: 210, y: 105 }]] } },
  ]);
  const own = ownPointsOf(ring, find(ring, 'ring'));
  assert.equal(own.filter((p) => p.hole === 0).length, 3);
  const bound = applyOps(schema, ring, bindPointsOps(resolveDoc(ring), own, { near: true }).ops).document;
  assert.deepEqual(find(bound, 'ring').holes[0].map((/** @type {any} */ v) => v.bone), ['lower', 'lower', 'lower']);
  // A shared point follows its owner's bone, whatever part asks.
  const shared = arm([{ op: 'create', type: 'path', id: 'cuff', parent: 'arm', props: { closed: false, fill: null, vertices: [{ ref: 'sleeve.elbow' }, { x: 190, y: 104 }] } }]);
  assert.equal(boneOfPoint(shared, find(shared, 'cuff'), find(shared, 'cuff').vertices[0]), 'upper');
  // Unwelding it keeps the bone; joining two lines end to end keeps the bone of the point that stays.
  const loose = applyOps(schema, shared, unweld(resolveDoc(shared), [{ part: 'cuff', index: 0 }])).document;
  assert.equal(find(loose, 'cuff').vertices[0].bone, 'upper');
  const two = arm([{ op: 'create', type: 'path', id: 'tail', parent: 'arm', props: { closed: false, fill: null, vertices: [{ x: 200, y: 100, bone: 'lower' }, { x: 260, y: 100 }] } }]);
  const joined = weld(resolveDoc(two), { part: 'tail', index: 0 }, { part: 'sleeve', index: 2 }, { merge: true });
  const after = applyOps(schema, two, joined.ops).document;
  const keeper = find(after, joined.keep);
  assert.ok(keeper.vertices.some((/** @type {any} */ v) => v.x === 200 && v.bone === 'lower'), 'the joined point still follows lower');
});

test('a copied bone layer binds its copies to the copied bones', () => {
  const doc = arm();
  const { ops, ids } = copyLayerOps(resolveDoc(doc), find(doc, 'body'));
  const copied = applyOps(schema, doc, ops).document;
  assert.equal(find(copied, /** @type {string} */ (ids.get('hand'))).bone, ids.get('lower'));
  assert.deepEqual(find(copied, /** @type {string} */ (ids.get('sleeve'))).vertices.map((/** @type {any} */ v) => v.bone), ['upper_2', 'upper_2', 'lower_2']);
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
  // Renaming a bone and deleting it in the same batch mends as deleting it does.
  const renamed = await store.apply(id, [{ op: 'rename', target: 'lower', id: 'fore' }, { op: 'delete', target: 'fore' }], { origin: 'ai' });
  assert.equal(find(renamed.document, 'sleeve').vertices[2].bone, 'upper');
  await store.undo(id, 'ai');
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
  assert.match((await aia.run('bind puppet sleeve --near')).text, /^Bound by proximity: sleeve: upper ← sleeve.0/);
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

test('aia bone makes an empty bone layer, moves and reparents a bone; bind --none unbinds points too; render --bones', async () => {
  await aia.run('new puppet');
  assert.match((await aia.run('bone puppet body')).text, /^Made the bone layer body\. Draw into it with --in body/);
  assert.match((await aia.run('rect puppet arm sleeve --box 200,190,200,20 --in body')).text, /a new layer in body/);
  await aia.run('bone puppet body upper --from 200,200 --to 300,200');
  await aia.run('bone puppet body lower --parent upper --to 400,200');
  assert.match((await aia.run('bone puppet body lower --to 300,300')).text, /^lower moved: joint 300,200 → tip 300,300 on the artboard\. It changes the setup/);
  assert.match((await aia.run('bone puppet body lower --root')).text, /^lower is a root bone: joint 300,200 → tip 300,300/);
  assert.match((await aia.run('bone puppet body lower --parent upper')).text, /^lower hangs from upper: joint 300,200/);
  assert.match((await aia.run('bone puppet body upper --parent lower')).text, /cannot hang from itself or one of its children/);
  assert.match((await aia.run('bone puppet body upper')).text, /already a bone: to change it, say --from/);
  assert.match((await aia.run('bone puppet arm sleeve2 --to 1,1')).text, /arm is a vector layer, not a bone layer/);
  await aia.run('bind puppet sleeve --near');
  assert.match((await aia.run('bind puppet arm --none')).text, /^Unbound: arm \(and 4 points of their own\)\.$/);
  assert.match((await aia.run('bind puppet body --near')).text, /^Bound by proximity: arm → upper/);
  assert.ok((await aia.run('render puppet --bones --turn lower=30')).ok);
  assert.match((await aia.run('bounds puppet upper --turn upper=90')).text, /upper: joint 200,200 → tip 200,300/);
  assert.match((await aia.run('guide bones')).text, /Rig in this order/);
  // Moving a child's joint off its parent's tip says how to close the chain; --delete hands over what followed it.
  assert.match((await aia.run('bone puppet body lower --from 310,200')).text, /Its joint left upper's tip \(300,200\): to keep the chain, aia bone puppet body upper --to 310,200\./);
  assert.match((await aia.run('bind puppet body --none')).text, /^Unbound: everything in body/);
  assert.match((await aia.run('bind puppet sleeve --bone lower')).text, /^Bound to lower/);
  assert.match((await aia.run('bone puppet body lower --delete')).text, /^Deleted the bone lower\. What followed it follows upper now/);
  assert.match((await aia.run('bind puppet body')).text, /Say one of/);
});

test('binding to a bone of a bone layer inside is refused, not dropped', async () => {
  await aia.run('new puppet');
  await aia.run('bone puppet body spine --from 400,400 --to 400,300');
  await aia.run('bone puppet legs hip --from 400,400 --to 400,500 --in body');
  await aia.run('rect puppet torso torso_box --box 380,300,40,100 --in body');
  await aia.run('bind puppet torso --bone spine');
  assert.match((await aia.run('bind puppet torso --bone spine')).text, /^Nothing to change/);
  const wrong = await aia.run('bind puppet torso --bone hip');
  assert.equal(wrong.ok, false);
  assert.match(wrong.text, /torso is bound to "hip", but that is not a bone of body \(its bones: spine\)/);
  assert.match((await aia.run('show puppet torso')).text, /"bone":"spine"/);
});

test('several bones reparent at once, a bone with its child, none moving; the first that cannot stops them all', () => {
  const doc = arm([{ op: 'create', type: 'bone', id: 'other', parent: 'body', props: { x: 0, y: 300, length: 50 } }]);
  const before = ['upper', 'lower'].map((id) => boneOnArtboard(doc, find(doc, id)));
  const hung = applyOps(schema, doc, reparentManyOps(doc, ['upper', 'lower'], 'other')).document;
  assert.deepEqual([find(hung, 'upper').parent, find(hung, 'lower').parent], ['other', 'other']);
  assert.deepEqual(['upper', 'lower'].map((id) => near(boneOnArtboard(hung, find(hung, id)).joint)), before.map((b) => near(b.joint)));
  const roots = applyOps(schema, hung, reparentManyOps(hung, ['upper', 'lower'], null)).document;
  assert.deepEqual([find(roots, 'upper').parent, find(roots, 'lower').parent], ['body', 'body']);
  assert.throws(() => reparentManyOps(doc, ['other', 'upper'], 'lower'), /a bone cannot hang from itself or one of its children/);
  assert.deepEqual(reparentManyOps(doc, ['lower'], 'upper'), [], 'already there: nothing');
});

test('bones turning together turn the other way in a mirrored bone layer', () => {
  const doc = arm([
    { op: 'create', type: 'skeleton', id: 'mirror', props: { scaleX: -1 } },
    { op: 'create', type: 'bone', id: 'twin', parent: 'mirror', props: { length: 50 } },
  ]);
  assert.deepEqual([...turnsTogether(doc, ['upper', 'lower', 'twin'], 'upper', 30)], [['upper', 30], ['lower', 30], ['twin', -30]]);
  assert.deepEqual([...turnsTogether(doc, ['upper', 'twin'], 'twin', 10)], [['upper', -10], ['twin', 10]]);
});

test('unbinding a piece unbinds its own points too (editor and aia alike); binding again what is bound gives no step', async () => {
  const doc = arm([{ op: 'set', target: 'arm', props: { bone: 'upper' } }]);
  const { ops, points } = unbindOps(resolveDoc(doc), find(doc, 'arm'));
  assert.deepEqual(ops, [{ op: 'set', target: 'arm', props: { bone: null } }]);
  assert.equal(points.length, 3, 'the sleeve’s three bound points');
  const body = unbindOps(resolveDoc(doc), find(doc, 'body'));
  assert.deepEqual(body.ops.map((o) => o.target).sort(), ['arm', 'hand']);
  assert.deepEqual(bindPointsOps(resolveDoc(doc), [{ part: 'sleeve', index: 0 }], { bone: 'upper' }).ops, [], 'already bound there');
  assert.equal(bindPointsOps(resolveDoc(doc), [{ part: 'sleeve', index: 0 }], { bone: 'lower' }).ops.length, 1);
  assert.deepEqual(bindByProximityOps(resolveDoc(doc), find(doc, 'body'), (id) => id === 'arm' || id === 'hand').ops, [], 'what is skipped is left alone');
});

test('points changed where the bones take them go back to where a clip keys them', () => {
  const doc = arm();
  const values = turnValues(doc, { upper: 60, lower: -90 });
  const working = resolveDoc(withValues(doc, values));
  const seen = resolveDoc(skinned(doc, working));
  const [own, posed] = [find(working, 'sleeve'), find(seen, 'sleeve')];
  assert.notDeepEqual(near(posed.vertices[2]), near(own.vertices[2]));
  const wanted = { ...posed.vertices[2], x: posed.vertices[2].x + 30, y: posed.vertices[2].y + 20 };
  const back = unposedVertices(own, posed, [posed.vertices[0], posed.vertices[1], wanted]);
  // What did not change is the very same, so nothing else is keyed.
  assert.deepEqual([back[0], back[1]], [own.vertices[0], own.vertices[1]]);
  const again = skinned(doc, { ...working, objects: working.objects.map((/** @type {any} */ o) => (o.id === 'sleeve' ? { ...o, vertices: back } : o)) });
  const at = find(again, 'sleeve').vertices[2];
  assert.ok(Math.hypot(at.x - wanted.x, at.y - wanted.y) < 0.02);
  assert.ok(Math.hypot(at.out.x - wanted.out.x, at.out.y - wanted.out.y) < 0.02);

  // A layer a bone moves: its own transform, without what the bone does.
  const hand = { ...find(seen, 'hand'), originX: 210, originY: 100 };
  const { transform } = layerThrough(seen, hand, [1, 0, 0, 1, 40, -25]);
  assert.deepEqual([transform.rotation, transform.scaleX], [0, 1]);
  const length = Math.hypot(transform.x, transform.y);
  assert.ok(Math.abs(length - Math.hypot(40, 25)) < 0.02);
});
