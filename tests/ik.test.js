// Target and Reach (decision 25): two bones that reach for another one, solved over clips, poses and params; what the
// store keeps right; and the `aia` commands for both.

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
import { copyLayerOps } from '../src/core/copy.js';
import { drawDocument, toSvg } from '../src/core/draw.js';
import { evaluate } from '../src/core/pose.js';
import { boneOnArtboard, followed, posedDoc, reachOf, reparentOps, shortOf, targetOps } from '../src/core/skeleton.js';
import { apartNotes } from '../src/core/targetNotes.js';

const schema = loadSchema();

/** A leg in a bone layer: hips 100,100; knee 110,200 (a little to the right); ankle 100,300, with the foot inside the calf. */
const LEG = [
  { op: 'create', type: 'skeleton', id: 'body', props: { x: 50 } },
  { op: 'create', type: 'bone', id: 'hips', parent: 'body', props: { x: 100, y: 100, rotation: -90, length: 50 } },
  { op: 'create', type: 'bone', id: 'thigh', parent: 'hips', props: { x: 0, y: 0, rotation: 174.29, length: 100.5 } },
  { op: 'create', type: 'bone', id: 'calf', parent: 'thigh', props: { x: 100.5, y: 0, rotation: 11.42, length: 100.5 } },
  { op: 'create', type: 'bone', id: 'foot', parent: 'calf', props: { x: 100.5, y: 0, rotation: 80, length: 40 } },
  { op: 'create', type: 'vector', id: 'shoe', parent: 'body', props: { bone: 'foot' } },
  { op: 'create', type: 'path', id: 'sole', parent: 'shoe', props: { vertices: [{ x: 95, y: 300 }, { x: 140, y: 300 }, { x: 140, y: 310 }] } },
];
/** @param {any} doc @param {any[]} ops */
const after = (doc, ops) => applyOps(schema, doc, ops).document;
const leg = (/** @type {any[]} */ more = []) => after(newDocument(), [...LEG, ...more]);
const planted = (/** @type {any[]} */ more = []) => {
  const doc = leg();
  return after(doc, [...targetOps(doc, 'calf', 'foot').ops, ...more]);
};
const find = (/** @type {any} */ doc, /** @type {string} */ id) => doc.objects.find((/** @type {any} */ o) => o.id === id);
const at = (/** @type {any} */ doc, /** @type {string} */ id) => /** @type {any} */ (boneOnArtboard(doc, find(doc, id)));
/** @param {any} a @param {any} b */
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** How far the knee is to the right of the line from hip to ankle. @param {any} doc */
const knee = (doc) => {
  const [hip, k, ankle] = [at(doc, 'thigh').joint, at(doc, 'calf').joint, at(doc, 'foot').joint];
  return -((ankle.x - hip.x) * (k.y - hip.y) - (ankle.y - hip.y) * (k.x - hip.x)) / apart(hip, ankle);
};

test('a Target lets go of what hung from it, and nothing moves at rest', () => {
  const doc = leg();
  const { ops, freed } = targetOps(doc, 'calf', 'foot');
  assert.equal(freed, 'calf');
  const now = after(doc, ops);
  assert.equal(find(now, 'foot').parent, 'body');
  for (const id of ['thigh', 'calf', 'foot']) assert.ok(apart(at(now, id).tip, at(doc, id).tip) < 0.02);
  assert.equal(posedDoc(now, {}), now);
  // Posed with nothing changed it is the same too, however its tip is placed on the target.
  const off = after(now, [{ op: 'set', target: 'foot', props: { x: 130, y: 280 } }]);
  for (const d of [now, off]) {
    const posed = posedDoc(d, { hips: { x: 100 } });
    for (const id of ['thigh', 'calf', 'foot']) assert.ok(apart(at(posed, id).tip, at(d, id).tip) < 1e-6);
  }
});

test('the foot stays while clips, a pose by a param and a turn of the body move the hips', () => {
  const doc = planted([
    { op: 'create', type: 'clip', id: 'bob', props: { usage: 'puppet', loop: 'loop', tracks: { hips: { y: [{ t: 0.5, value: 140 }, { t: 1, value: 100 }] }, thigh: { rotation: [{ t: 0.5, value: 90 }] } } } },
    { op: 'create', type: 'clip', id: 'sway', props: { usage: 'puppet', tracks: { hips: { x: [{ t: 0.4, value: 120 }], rotation: [{ t: 0.7, value: -70 }] } } } },
    { op: 'create', type: 'clip', id: 'low', props: { usage: 'pose', tracks: { hips: { y: [{ t: 1, value: 125 }] }, calf: { rotation: [{ t: 1, value: 50 }] } } } },
    { op: 'create', type: 'param', id: 'crouch', props: { stops: [{ at: 1, pose: 'low' }] } },
  ]);
  const rest = at(doc, 'foot');
  const shoe = JSON.stringify(drawDocument(doc).nodes).match(/"d":"[^"]*"/)?.[0];
  let last = null;
  for (let t = 0; t <= 1.0001; t += 1 / 60) {
    const values = evaluate(doc, { layers: [{ clip: 'bob', t, weight: 1 }, { clip: 'sway', t, weight: 0.6 }], params: { crouch: 0.8 } });
    const posed = posedDoc(doc, values);
    assert.ok(apart(at(posed, 'foot').joint, rest.joint) < 1e-9);
    assert.ok(apart(at(posed, 'calf').tip, rest.joint) < 0.02, `t ${t}`);
    assert.ok(Math.abs(apart(at(posed, 'thigh').joint, at(posed, 'calf').joint) - 100.5) < 1e-6);
    assert.ok(Math.abs([...shortOf(doc, posed).values()][0]) < 1e-9);
    assert.ok(knee(posed) > 0);
    if (last !== null) assert.ok(Math.abs(knee(posed) - last) < 12, 'no jump');
    last = knee(posed);
  }
  assert.ok(shoe);
  assert.ok(toSvg(doc, { pose: { hips: { y: 130 } } }).includes('<path'));
});

test('out of reach it goes straight; a leg almost straight never changes sides; Flip does', () => {
  const doc = planted();
  const far = posedDoc(doc, { hips: { y: 60 } });
  assert.ok(Math.abs(knee(far)) < 1e-6);
  assert.ok(Math.abs([...shortOf(doc, far).values()][0] - (240 - 201)) < 0.05);
  // The knee 0.1 px off the line, to either side.
  for (const side of [1, -1]) {
    const straight = after(doc, [
      { op: 'set', target: 'thigh', props: { rotation: 180 - side * 0.06, length: 100 } },
      { op: 'set', target: 'calf', props: { x: 100, rotation: side * 0.12, length: 100 } },
    ]);
    const sides = new Set();
    for (let y = 90; y < 190; y += 0.5) sides.add(Math.sign(Math.round(knee(posedDoc(straight, { hips: { y } })) * 1e6)));
    sides.delete(0);
    assert.deepEqual([...sides], [side]);
  }
  const flipped = after(doc, [{ op: 'set', target: 'calf', props: { flip: true } }]);
  assert.ok(knee(posedDoc(flipped, { hips: { y: 130 } })) < 0);
  // The same with nothing playing, so it does not jump when a clip starts; the stored setup is as drawn.
  assert.ok(knee(posedDoc(flipped, {})) < 0);
  assert.equal(posedDoc(flipped), flipped);
});

test('the foot turns by itself, and turning it, or a flipped layer, does not break the leg', () => {
  const doc = planted([{ op: 'set', target: 'body', props: { scaleX: -1, rotation: 20, originX: 0, originY: 0 } }]);
  const posed = posedDoc(doc, { hips: { y: 130, rotation: -80 }, foot: { rotation: 30, x: 130 } });
  assert.ok(apart(at(posed, 'calf').tip, at(posed, 'foot').joint) < 0.02);
  assert.equal(find(posed, 'foot').rotation, 30);
});

test('Targets that cannot be are refused, with the reason', () => {
  const doc = leg([
    { op: 'create', type: 'bone', id: 'other', parent: 'thigh', props: {} },
    { op: 'create', type: 'bone', id: 'a1', parent: 'body', props: {} },
    { op: 'create', type: 'bone', id: 'a2', parent: 'a1', props: { x: 100 } },
    { op: 'create', type: 'bone', id: 'a3', parent: 'a2', props: { x: 100 } },
    { op: 'create', type: 'bone', id: 'b1', parent: 'a3', props: {} },
    { op: 'create', type: 'bone', id: 'free', parent: 'body', props: {} },
    { op: 'create', type: 'skeleton', id: 'more' },
    { op: 'create', type: 'bone', id: 'far', parent: 'more' },
  ]);
  const no = (/** @type {string} */ bone, /** @type {string} */ target, /** @type {RegExp} */ why, /** @type {any} */ d = doc) => assert.throws(() => targetOps(d, bone, target), why);
  no('calf', 'calf', /its own Target/);
  no('calf', 'thigh', /its own parent/);
  no('calf', 'far', /not a bone of its bone layer/);
  no('calf', 'nope', /not a bone of its bone layer/);
  no('hips', 'free', /needs a parent bone/);
  const one = after(doc, targetOps(doc, 'calf', 'foot').ops);
  no('other', 'free', /thigh cannot reach for two Targets/, one);
  // Two that move each other's targets.
  const two = after(doc, targetOps(doc, 'a3', 'foot').ops);
  no('calf', 'b1', /wait for each other/, after(two, [{ op: 'move', target: 'foot', parent: 'calf' }]));
  assert.throws(() => after(doc, [{ op: 'set', target: 'calf', props: { target: 'foot' } }]), /foot hangs from calf/);
  // Taken off, and its parent taken away.
  assert.throws(() => after(one, [{ op: 'move', target: 'calf', parent: 'body' }]), /needs a parent bone/);
  assert.equal(find(after(one, targetOps(one, 'calf', null).ops), 'calf').target, undefined);
  // One bone's target may move with another chain: they are solved in order.
  const chained = after(one, targetOps(one, 'a2', 'free').ops);
  const both = after(chained, reparentOps(chained, 'foot', 'a2'));
  const posed = posedDoc(both, { free: { x: 60, y: 90 } });
  assert.ok(apart(at(posed, 'foot').joint, at(both, 'foot').joint) > 20);
  assert.ok(Math.abs(apart(at(posed, 'calf').tip, at(posed, 'foot').joint) - Number(shortOf(both, posed).get('calf'))) < 0.05);
  const near = posedDoc(both, { free: { x: -40, y: 20 } });
  assert.equal(Math.round(Number(shortOf(both, near).get('calf'))), Math.round(apart(at(near, 'calf').tip, at(near, 'foot').joint)));
});

test('moving a Target in the setup takes its leg along, and a bone of no length keeps its turn', () => {
  const doc = planted();
  const moved = after(doc, Object.entries(followed(doc, { foot: { x: 130, y: 270 } })).map(([target, props]) => ({ op: 'set', target, props })));
  assert.ok(apart(at(moved, 'calf').tip, at(moved, 'foot').joint) < 0.05);
  assert.ok(knee(moved) > 0);
  assert.deepEqual(apartNotes(doc, moved), []);
  const left = after(doc, [{ op: 'set', target: 'foot', props: { x: 130, y: 270 } }]);
  assert.match(apartNotes(doc, left)[0].text, /The tip of calf is 42.4 px from the joint of foot/);
  // Flip is for posing: the setup keeps its side.
  const flipped = after(doc, [{ op: 'set', target: 'calf', props: { flip: true } }]);
  assert.deepEqual(followed(flipped, { foot: { x: 130, y: 270 } }), followed(doc, { foot: { x: 130, y: 270 } }));
  const none = after(leg([{ op: 'create', type: 'bone', id: 'free', parent: 'body', props: {} }, { op: 'set', target: 'calf', props: { length: 0 } }]), [{ op: 'set', target: 'calf', props: { target: 'free' } }]);
  const posed = posedDoc(none, { hips: { x: 100 } });
  assert.ok(apart(at(posed, 'foot').joint, at(none, 'foot').joint) < 0.02);
});

test('Reach turns the two bones above, keeps the side, and says how far it stays', () => {
  const doc = leg();
  const { values, short, side } = reachOf(doc, doc, 'foot', { x: 140, y: 250 });
  assert.deepEqual(Object.keys(values), ['thigh', 'calf']);
  const posed = posedDoc(doc, values);
  assert.ok(apart(at(posed, 'foot').joint, { x: 190, y: 250 }) < 0.05);
  assert.ok(short < 1e-6);
  const other = reachOf(doc, doc, 'foot', { x: 140, y: 250 }, { flip: true });
  assert.equal(other.side, -side);
  assert.ok(apart(at(posedDoc(doc, other.values), 'foot').joint, { x: 190, y: 250 }) < 0.05);
  assert.ok(Math.abs(reachOf(doc, doc, 'foot', { x: 100, y: 400 }).short - 99) < 0.05);
  // With one bone above, it turns; with none, or being a Target, the bone moves itself.
  assert.deepEqual(Object.keys(reachOf(doc, doc, 'thigh', { x: 200, y: 100 }).values), ['hips']);
  assert.deepEqual(reachOf(doc, doc, 'hips', { x: 7, y: 8 }).values, { hips: { x: 7, y: 8 } });
  const held = planted([{ op: 'create', type: 'bone', id: 'toe', parent: 'calf', props: { x: 50 } }]);
  assert.deepEqual(reachOf(held, held, 'foot', { x: 7, y: 8 }).values, { foot: { x: 7, y: 8 } });
  const both = after(held, [{ op: 'move', target: 'toe', parent: 'foot' }, { op: 'create', type: 'bone', id: 'free', parent: 'body', props: {} }, { op: 'create', type: 'bone', id: 'arm', parent: 'body', props: {} }, { op: 'create', type: 'bone', id: 'hand', parent: 'arm', props: { x: 100, target: 'toe' } }, { op: 'set', target: 'toe', props: { target: 'free' } }]);
  assert.throws(() => reachOf(both, both, 'toe', { x: 0, y: 0 }), /turns to reach its own, free.*move free/);
  assert.throws(() => reachOf(held, held, 'toe', { x: 0, y: 0 }), /calf already turns to reach its Target.*move foot/);
});

// ---------- The store and the commands ----------

/** @type {string} */
let folder;
/** @type {ReturnType<typeof createStore>} */
let store;
/** @type {ReturnType<typeof createAia>} */
let aia;
beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-ik-'));
  store = createStore({ folder, schema });
  aia = createAia({ store, schema });
  await ok('new p');
  await store.apply('p', LEG, { origin: 'ai' });
});
afterEach(() => fs.rm(folder, { recursive: true, force: true }));

/** @param {string} text */
const ok = async (text) => {
  const result = await aia.run(text);
  assert.ok(result.ok, `${text} → ${result.text}`);
  return result.text;
};
/** @param {string} text */
const no = async (text) => {
  const result = await aia.run(text);
  assert.equal(result.ok, false, `${text} → ${result.text}`);
  return result.text;
};
const doc = async () => (await store.get('p', 'user')).document;

test('renaming, deleting, copying and undoing keep the Target right', async () => {
  await ok('bone p body calf --target foot --flip');
  await ok('ops p [{"op":"rename","target":"foot","id":"ankle"}]');
  assert.equal(find(await doc(), 'calf').target, 'ankle');
  const copied = copyLayerOps(await doc(), find(await doc(), 'body'), 'twin');
  assert.equal(find(after(await doc(), copied.ops), String(copied.ids.get('calf'))).target, copied.ids.get('ankle'));
  await ok('bone p body ankle --delete');
  assert.equal('target' in find(await doc(), 'calf') || 'flip' in find(await doc(), 'calf'), false);
  await ok('undo p');
  assert.deepEqual([find(await doc(), 'calf').target, find(await doc(), 'calf').flip], ['ankle', true]);
});

test('aia bone gives and takes a Target, and says what matters', async () => {
  await ok('key p dip --at 1 hips.y=130 calf.rotation=40 foot.rotation=20');
  const text = await ok('bone p body calf --target foot');
  assert.match(text, /thigh helping/);
  assert.match(text, /foot hung from calf.*root bone now/);
  assert.match(text, /rotation of thigh and calf is not used any more, and dip keys it/);
  assert.match(text, /keys of foot in dip were relative to calf/);
  assert.match(await ok('bone p body calf --target foot'), /already/);
  assert.match(await ok('bounds p calf --clip dip --at 1'), /calf: joint .*Target foot, reached/);
  await ok('key p high --at 1 hips.y=60');
  assert.match(await ok('bounds p calf --clip high --at 1'), /calf stays 39 px short of its Target, foot/);
  assert.match(await ok('key p high --at 1 hips.y=60 calf.rotation=3'), /calf.rotation has no effect[\s\S]*At 1 s calf stays 39 px short/);
  assert.match(await no('render p --turn calf=20'), /turns by itself to reach foot/);
  assert.match(await ok('bone p body calf --flip'), /flipped/);
  assert.match(await ok('bone p body calf --no-flip'), /clockwise/);
  assert.match(await no('bone p body calf --target foot --to 1,1'), /by themselves/);
  assert.match(await no('bone p body hips --flip'), /has no Target/);
  assert.match(await ok('bone p body calf --target none'), /--parent/);
  assert.match(await no('bone p body new --to 5,5 --from 1,1 --target foot'), /make new first/);
});

test('aia reach keys the angles that take a bone to a place of the artboard', async () => {
  assert.match(await ok('reach p step --at 0.5 foot=190,260 --ease smooth'), /foot got to 190,260\.\nKeyed at 0.5 s: thigh.rotation/);
  assert.match(await ok('bounds p foot --clip step --at 0.5'), /joint 190,260/);
  // Keyed again and again, the angles stay the ones nearest to the rest of the clip.
  const angles = async () => Object.values(find(await doc(), 'step').tracks).map((/** @type {any} */ track) => track.rotation[0].value);
  const once = await angles();
  for (const place of ['250,100', '150,20', '60,90', '190,260']) await ok(`reach p step --at 0.5 foot=${place}`);
  assert.deepEqual((await angles()).map(Math.round), once.map(Math.round));
  assert.match(await ok('reach p step --at 1 foot=150,500'), /foot stays 199 px short of 150,500/);
  await ok('ops p [{"op":"set","target":"body","props":{"scaleX":-1,"rotation":15,"originX":0,"originY":0}}]');
  const [x, y] = (await ok('bounds p foot')).match(/joint (-?[\d.]+),(-?[\d.]+)/)?.slice(1).map(Number) ?? [];
  assert.match(await ok(`reach p other --at 0.5 foot=${x + 20},${y - 30}`), /got to/);
  await ok('bone p body calf --target foot');
  assert.match(await ok(`reach p walk --at 0.5 foot=${x + 20},${y - 30} hips=${x},${y - 180}`), /foot got to[\s\S]*hips got to[\s\S]*foot\.x/);
  assert.match(await ok('reach p walk --at 0.5 foot=100,250 --flip'), /--flip does nothing for foot: it moves there itself/);
  assert.match(await ok('bone p body foot --from 100,250'), /The tip of calf is .* aia bone p body calf --to 100,250/);
  assert.match(await ok('bounds p calf --clip walk --at 0'), /its tip keeps .* px from that joint, as at rest/);
  assert.match(await no('reach p walk --at 0.5 shoe=1,1'), /no bone "shoe"/);
  assert.match(await no('reach p walk --at 0.5 foot=1'), /a bone and a place/);
});

test('aia reach past the end of a loop, and a body and its hand said in any order', async () => {
  await ok('key p w --puppet --at 0.5 hips.x=160');
  await ok('key p w --at 1 hips.x=100');
  await ok('clip p w --loop loop');
  assert.match(await ok('reach p w --at 1.5 foot=170,270'), /foot got to 170,270/);
  assert.match(await ok('reach p o --at 0.5 foot=230,270 hips=200,100'), /foot got to 230,270\.\nhips got to 200,100/);
});
