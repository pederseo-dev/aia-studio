// Animation (decision 14): clips and params, one evaluator, the document posed by it, and the store keeping clips
// coherent for every origin.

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
import { drawDocument, toSvg } from '../src/core/draw.js';
import { resolveDoc } from '../src/core/points.js';
import { ANIMATABLE, eased, evaluate, localTime, paramsAt, rigOf, trackValue } from '../src/core/pose.js';
import { posedDoc } from '../src/core/skeleton.js';
import { worldOf } from '../src/core/transform.js';
import { apply } from '../src/core/geometry.js';
import { namePoint } from '../src/core/weld.js';

const schema = loadSchema();
const find = (/** @type {any} */ doc, /** @type {string} */ id) => doc.objects.find((/** @type {any} */ o) => o.id === id);
/** @param {{ x: number, y: number }} p */
const near = (p) => ({ x: Math.round(p.x * 100) / 100 || 0, y: Math.round(p.y * 100) / 100 || 0 });
/** @param {any[]} ops */
const made = (ops) => applyOps(schema, newDocument(), ops).document;

const square = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ s) => [
  { x, y, name: 'a' },
  { x: x + s, y, name: 'b' },
  { x: x + s, y: y + s },
  { x, y: y + s },
];

/** An arm: a bone layer with two bones and a hand bound to the lower one; a mouth switch; a param and clips. */
const RIG = [
  { op: 'create', type: 'skeleton', id: 'arm' },
  { op: 'create', type: 'bone', id: 'upper', parent: 'arm', props: { x: 100, y: 100, length: 100 } },
  { op: 'create', type: 'bone', id: 'lower', parent: 'upper', props: { x: 100, length: 100 } },
  { op: 'create', type: 'vector', id: 'hand', parent: 'arm', props: { bone: 'lower' } },
  { op: 'create', type: 'path', id: 'palm', parent: 'hand', props: { vertices: square(290, 90, 20) } },
  { op: 'create', type: 'switch', id: 'mouth' },
  { op: 'create', type: 'vector', id: 'mouth_rest', parent: 'mouth' },
  { op: 'create', type: 'vector', id: 'mouth_o', parent: 'mouth' },
  { op: 'create', type: 'path', id: 'lip', parent: 'mouth_rest', props: { vertices: square(500, 500, 10), fill: '#000000' } },
];

test('what can be animated is what the schema has, with its defaults', () => {
  for (const [type, channels] of Object.entries(ANIMATABLE)) {
    if (type === 'point' || type === 'param') continue;
    const spec = schema.get(type);
    assert.ok(spec, type);
    for (const [property, channel] of Object.entries(channels)) {
      assert.ok(spec.properties[property], `${type}.${property} is in the schema`);
      assert.deepEqual(channel.default, spec.properties[property].default, `${type}.${property}'s default`);
    }
  }
  assert.ok(schema.get('meta')?.childTypes.includes('clip'));
  assert.ok(schema.get('meta')?.childTypes.includes('param'));
});

test('a track starts from the setup at 0, follows its curves and holds its last key', () => {
  const keys = [{ t: 1, value: 90 }];
  assert.equal(trackValue(keys, 0, 'number', 0), 0);
  assert.equal(trackValue(keys, 0.5, 'number', 0), 45);
  assert.equal(trackValue(keys, 2, 'number', 0), 90);
  const eases = [{ t: 0, value: 0, ease: /** @type {const} */ ('step') }, { t: 1, value: 10 }];
  assert.equal(trackValue(eases, 0.99, 'number', 5), 0, 'step holds until the next key');
  assert.equal(trackValue(eases, 1, 'number', 5), 10);
  assert.ok(eased('ease-in', 0.5) < 0.5 && eased('ease-out', 0.5) > 0.5);
  assert.ok(Math.abs(eased([0.25, 0.1, 0.25, 1], 1) - 1) < 1e-4);
  assert.equal(trackValue([{ t: 1, value: '#ff0000' }], 0.5, 'color', '#000000'), '#800000', 'colors blend per channel');
  assert.equal(trackValue([{ t: 1, value: 'mouth_o' }], 0.5, 'discrete', null), null, 'a discrete value changes at its key');
  assert.equal(trackValue([{ t: 1, value: 'mouth_o' }], 1, 'discrete', null), 'mouth_o');
  const clip = { id: 'c', type: 'clip', parent: null, duration: 2 };
  assert.equal(localTime({ ...clip, loop: 'loop' }, 5), 1);
  assert.equal(localTime({ ...clip, loop: 'loop' }, 4), 2, 'the end of a round is the end');
  assert.equal(localTime({ ...clip, loop: 'pingpong' }, 3), 1);
  assert.equal(localTime(clip, 9), 2);
});

test('a clip at a moment poses the document: bones carry what is bound, points move, the setup is untouched', () => {
  const doc = made([
    ...RIG,
    {
      op: 'create',
      type: 'clip',
      id: 'wave',
      props: {
        duration: 1,
        tracks: {
          lower: { rotation: [{ t: 1, value: 90 }] },
          'palm.a': { x: [{ t: 1, value: 280 }] },
          mouth: { active: [{ t: 0.5, value: 'mouth_o' }] },
          lip: { fill: [{ t: 1, value: '#ff0000' }] },
        },
      },
    },
  ]);
  assert.doesNotMatch(toSvg(doc), /<path data-id="wave"/, 'a clip is not drawn');
  const values = evaluate(doc, { clip: 'wave', t: 1 });
  assert.deepEqual(values.lower, { rotation: 90 });
  const posed = resolveDoc(posedDoc(doc, values));
  // The hand turns around the elbow (200, 100): its corner at (290, 90), moved to 280 first, goes to (210, 180).
  const corner = apply(worldOf(posed, 'hand'), find(posed, 'palm').vertices[0]);
  assert.deepEqual(near(corner), { x: 210, y: 180 });
  assert.equal(find(posed, 'mouth').active, 'mouth_o');
  assert.equal(find(doc, 'mouth').active, undefined, 'the setup is not changed');
  assert.equal(evaluate(doc, { clip: 'wave', t: 0.25 }).mouth.active, null);
  // drawDocument takes the same values.
  assert.match(toSvg(doc, { pose: evaluate(doc, { clip: 'wave', t: 0.5 }) }), /data-id="mouth_o"/);
});

test('a layer turned by a clip keeps the pivot it has in the setup', () => {
  const doc = made([
    { op: 'create', type: 'vector', id: 'box' },
    { op: 'create', type: 'path', id: 'side', parent: 'box', props: { vertices: square(0, 0, 100) } },
    { op: 'create', type: 'clip', id: 'spin', props: { tracks: { box: { rotation: [{ t: 1, value: 180 }], opacity: [{ t: 1, value: 0.5 }] } } } },
  ]);
  const posed = posedDoc(doc, evaluate(doc, { clip: 'spin', t: 1 }));
  assert.deepEqual(near(apply(worldOf(posed, 'box'), { x: 0, y: 0 })), { x: 100, y: 100 }, 'it turns around its center');
  assert.match(toSvg(doc, { pose: evaluate(doc, { clip: 'spin', t: 1 }) }), /data-id="box" transform="[^"]+" opacity="0.5"/);
});

test('a layer a bone moves turns by a clip around its own pivot, then the bone carries it', () => {
  const doc = made([...RIG, { op: 'create', type: 'clip', id: 'flip', props: { tracks: { hand: { rotation: [{ t: 1, value: 90 }] } } } }]);
  const posed = resolveDoc(posedDoc(doc, evaluate(doc, { clip: 'flip', t: 1 })));
  assert.deepEqual(near(apply(worldOf(posed, 'hand'), find(posed, 'palm').vertices[0])), { x: 310, y: 90 });
});

test('a param scrubs the clips it drives, with in-betweens, both sides and enum options, on top of what plays', () => {
  const doc = made([
    ...RIG,
    { op: 'create', type: 'param', id: 'turn', props: { min: -1, max: 1 } },
    { op: 'create', type: 'param', id: 'viseme', props: { kind: 'enum', options: ['rest', 'o'] } },
    // Right: 0 → 1 turns upper to 40 through 30 at the middle; left: 0 → -1 turns it to -20.
    { op: 'create', type: 'clip', id: 'turn_right', props: { driver: { param: 'turn' }, tracks: { upper: { rotation: [{ t: 0.5, value: 30 }, { t: 1, value: 40 }] } } } },
    { op: 'create', type: 'clip', id: 'turn_left', props: { driver: { param: 'turn', from: 0, to: -1 }, tracks: { upper: { rotation: [{ t: 1, value: -20 }] } } } },
    { op: 'create', type: 'clip', id: 'say_o', props: { driver: { param: 'viseme', equals: 'o' }, tracks: { mouth: { active: [{ t: 1, value: 'mouth_o' }] } } } },
    { op: 'create', type: 'clip', id: 'lift', props: { tracks: { upper: { rotation: [{ t: 1, value: 10 }] }, turn: { value: [{ t: 1, value: 1 }] } } } },
  ]);
  assert.deepEqual(evaluate(doc), {}, 'every param at its rest: the setup');
  assert.equal(evaluate(doc, { params: { turn: 0.5 } }).upper.rotation, 30);
  assert.equal(evaluate(doc, { params: { turn: 0.75 } }).upper.rotation, 35);
  assert.equal(evaluate(doc, { params: { turn: -1 } }).upper.rotation, -20);
  assert.equal(evaluate(doc, { params: { turn: 5 } }).upper.rotation, 40, 'a param stays in its range');
  assert.equal(evaluate(doc, { params: { viseme: 'o' } }).mouth.active, 'mouth_o');
  assert.equal(evaluate(doc, { params: { viseme: 'rest' } }).mouth, undefined);
  // A clip that plays keys the param, and the driven clip adds its difference from the setup on top of it.
  assert.equal(evaluate(doc, { clip: 'lift', t: 1 }).upper.rotation, 50);
  assert.equal(paramsAt(doc, { clip: 'lift', t: 0.5 }).turn, 0.5);
  assert.equal(evaluate(doc, { clip: 'lift', t: 1, params: { turn: -1 } }).upper.rotation, 50, 'what the clip keys wins over the outside');
  // A driven clip that plays (to edit it in the timeline) is not added twice.
  assert.equal(evaluate(doc, { clip: 'turn_right', t: 1, params: { turn: 1 } }).upper.rotation, 40);
});

test('clips are checked: their tracks, values, times and drivers', () => {
  const bad = (/** @type {any} */ props, /** @type {RegExp} */ message) =>
    assert.throws(() => made([...RIG, { op: 'create', type: 'param', id: 'p' }, { op: 'create', type: 'clip', id: 'c', props }]), message);
  bad({ tracks: { upper: { rotation: [{ t: 1, value: 1 }, { t: 0.5, value: 2 }] } } }, /time order/);
  bad({ tracks: { upper: { rotation: [{ t: 1, value: 1, ease: 'bouncy' }] } } }, /not a curve/);
  bad({ tracks: { nose: { rotation: [{ t: 1, value: 1 }] } } }, /there is no object "nose"/);
  bad({ tracks: { upper: { length: [{ t: 1, value: 1 }] } } }, /bone's length is not animated \(it animates: x, y, rotation\)/);
  bad({ tracks: { upper: { rotation: [{ t: 2, value: 1 }] } } }, /past the clip's end/);
  bad({ tracks: { mouth: { active: [{ t: 1, value: 'lip' }] } } }, /must be a layer inside mouth/);
  bad({ tracks: { 'palm.c': { x: [{ t: 1, value: 1 }] } } }, /no named point palm.c/);
  bad({ tracks: { hand: { opacity: [{ t: 1, value: 2 }] } } }, /at most 1/);
  bad({ driver: { param: 'nope' } }, /no param with that id/);
  bad({ driver: { param: 'p', equals: 'o' } }, /number param/);
  bad({ driver: { param: 'p' }, tracks: { p: { value: [{ t: 1, value: 1 }] } } }, /cannot key params/);
});

/** @type {string} */
let folder;
/** @type {ReturnType<typeof createStore>} */
let store;
beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-animation-'));
  store = createStore({ folder, schema });
});
afterEach(() => fs.rm(folder, { recursive: true, force: true }));

test('the store keeps clips coherent: renames follow, what is deleted leaves the clips, undo brings it back', async () => {
  const { id } = await store.create({ name: 'Rig' });
  await store.apply(
    id,
    [
      ...RIG,
      { op: 'create', type: 'param', id: 'turn' },
      {
        op: 'create',
        type: 'clip',
        id: 'wave',
        props: {
          driver: { param: 'turn' },
          tracks: { lower: { rotation: [{ t: 1, value: 90 }] }, 'palm.a': { x: [{ t: 1, value: 280 }] }, mouth: { active: [{ t: 1, value: 'mouth_o' }] } },
        },
      },
    ],
    { origin: 'ai' },
  );
  const renamed = await store.apply(id, [{ op: 'rename', target: 'palm', id: 'paw' }, { op: 'rename', target: 'mouth_o', id: 'mouth_open' }, { op: 'rename', target: 'turn', id: 'head_turn' }], { origin: 'user' });
  const wave = find(renamed.document, 'wave');
  assert.deepEqual(Object.keys(wave.tracks).sort(), ['lower', 'mouth', 'paw.a']);
  assert.equal(wave.tracks.mouth.active[0].value, 'mouth_open');
  assert.equal(wave.driver.param, 'head_turn');
  // Renaming a point (as the editor and aia name do) follows too.
  const named = namePoint(resolveDoc(renamed.document), { part: 'paw', index: 0 }, 'thumb');
  const point = await store.apply(id, named.ops, { origin: 'user' });
  assert.ok(find(point.document, 'wave').tracks['paw.thumb']);
  // Deleting what is animated drops its tracks and keys, and the driver of a deleted param.
  const gone = await store.apply(id, [{ op: 'delete', target: 'hand' }, { op: 'delete', target: 'mouth_open' }, { op: 'delete', target: 'head_turn' }], { origin: 'user' });
  const left = find(gone.document, 'wave');
  assert.deepEqual(left.tracks, { lower: { rotation: [{ t: 1, value: 90 }] } });
  assert.equal(left.driver, undefined);
  const back = await store.undo(id, 'user');
  assert.deepEqual(Object.keys(find(back.document, 'wave').tracks).sort(), ['lower', 'mouth', 'paw.thumb']);
  assert.equal(find(back.document, 'wave').driver.param, 'head_turn');
  // A typo in what a batch keys itself is refused, not dropped.
  await assert.rejects(store.apply(id, [{ op: 'set', target: 'wave', props: { tracks: { nose: { x: [{ t: 1, value: 1 }] } } } }], { origin: 'ai' }), /there is no object "nose"/);
});

test('a frame of a rig is quick: the clip and the params evaluated and the document drawn', () => {
  /** @type {any[]} */
  const ops = [{ op: 'create', type: 'skeleton', id: 'body' }];
  /** @type {Record<string, any>} */
  const tracks = {};
  let parent = null;
  for (let b = 0; b < 30; b++) {
    const id = `bone_${b}`;
    ops.push({ op: 'create', type: 'bone', id, parent: parent ?? 'body', props: { x: parent ? 20 : 400, y: parent ? 0 : 300, length: 20 } });
    tracks[id] = { rotation: [{ t: 0.5, value: 10, ease: 'ease-in-out' }, { t: 1, value: -5 }] };
    parent = id;
  }
  for (let l = 0; l < 20; l++) {
    ops.push({ op: 'create', type: 'vector', id: `piece_${l}`, parent: 'body', props: { bone: `bone_${l}` } });
    for (let p = 0; p < 5; p++) {
      const vertices = Array.from({ length: 12 }, (_, i) => ({ x: 400 + 30 * Math.cos(i) + p, y: 300 + 30 * Math.sin(i), bone: `bone_${(l + i) % 30}` }));
      ops.push({ op: 'create', type: 'path', id: `shape_${l}_${p}`, parent: `piece_${l}`, props: { vertices } });
    }
  }
  ops.push({ op: 'create', type: 'clip', id: 'idle', props: { loop: 'loop', tracks } });
  const doc = made(ops);
  rigOf(doc);
  const frames = 30;
  const start = performance.now();
  for (let f = 0; f < frames; f++) drawDocument(doc, { pose: evaluate(doc, { clip: 'idle', t: f / 60 }) });
  const each = (performance.now() - start) / frames;
  assert.ok(each < 16, `a frame took ${each.toFixed(1)} ms (30 bones, 100 parts, 1200 bound points)`);
});

test('aia keys clips by name: bones, points, variants, colors, params; lists, deletes and copies keys', async () => {
  const aia = createAia({ store, schema });
  const { id } = await store.create({ name: 'Rig' });
  await store.apply(id, RIG, { origin: 'ai' });
  /** @param {string} line */
  const ok = async (line) => {
    const r = await aia.run(line);
    assert.ok(r.ok, `${line}: ${r.text}`);
    return r.text;
  };
  /** @param {string} line @param {RegExp} message */
  const fails = async (line, message) => {
    const r = await aia.run(line);
    assert.ok(!r.ok, `${line} should fail`);
    assert.match(r.text, message);
  };
  const doc = async () => (await store.get(id, 'ai')).document;
  assert.match(await ok(`clip ${id}`), /no clips or params yet/);
  const keyed = await ok(`key ${id} wave --at 0.5 lower.rotation=-60 upper.rotation+=15 palm.2+=0,10 mouth.active=mouth_o lip.fill=#ff0000 --ease ease-out`);
  assert.match(keyed, /Made the clip wave/);
  assert.match(keyed, /palm\.palm_1 310,120/);
  assert.match(keyed, /Named palm\.palm_1/);
  const wave = find(await doc(), 'wave');
  assert.deepEqual(wave.tracks.lower.rotation, [{ t: 0.5, value: -60, ease: 'ease-out' }]);
  assert.equal(wave.tracks.upper.rotation[0].value, 15);
  assert.equal(wave.tracks['palm.palm_1'].y[0].value, 120);
  // A key past the end makes the clip longer; one at the same time replaces it.
  assert.match(await ok(`key ${id} wave --at 1.5 lower.rotation=0`), /1\.5 s long now/);
  await ok(`key ${id} wave --at 0.5 lower.rotation=-70`);
  assert.deepEqual(find(await doc(), 'wave').tracks.lower.rotation.map((/** @type {any} */ k) => [k.t, k.value, k.ease]), [[0.5, -70, 'ease-out'], [1.5, 0, undefined]]);
  assert.match(await ok(`keys ${id} wave`), /lower\.rotation \(setup 0\): 0\.5 → -70 \(ease-out\) · 1\.5 → 0/);
  // Refusals say why.
  await fails(`key ${id} wave --at 1 nose.x=3`, /no object "nose"/);
  await fails(`key ${id} wave --at 1 lower.length=3`, /length is not animated \(it animates: x, y, rotation\)/);
  await fails(`key ${id} wave --at 1 mouth.active=lip`, /must be a layer inside mouth/);
  await fails(`key ${id} wave lower.rotation=1`, /--at says when/);
  await fails(`key ${id} wave --at 1 lower.rotation=1 --ease bouncy`, /not a curve/);
  await fails(`key ${id} upper --at 1 lower.rotation=1`, /is a bone, not a clip/);
  // Deleting keys, a pose copied, a clip stretched.
  assert.match(await ok(`key ${id} wave --at 0.5 --delete lip mouth.active`), /Deleted 2 keys/);
  await ok(`key ${id} reach --at 1 upper.rotation=-30`);
  await ok(`key ${id} wave --at 1 --pose reach`);
  assert.equal(find(await doc(), 'wave').tracks.upper.rotation.at(-1).value, -30);
  assert.match(await ok(`clip ${id} wave --duration 3 --stretch --loop pingpong`), /wave: 3 s, pingpong; keys at 1, 2, 3/);
  await fails(`clip ${id} wave --duration 1`, /past the clip's end/);
  assert.match(await ok(`clip ${id} wave --delete`), /Deleted the clip wave/);
});

test('aia params and drives: number spans, enum options, the rest warned, render and bounds at a moment', async () => {
  const aia = createAia({ store, schema });
  const { id } = await store.create({ name: 'Rig' });
  await store.apply(id, RIG, { origin: 'ai' });
  /** @param {string} line */
  const ok = async (line) => {
    const r = await aia.run(line);
    assert.ok(r.ok, `${line}: ${r.text}`);
    return r;
  };
  const doc = async () => (await store.get(id, 'ai')).document;
  assert.match((await ok(`param ${id} turn --min -1 --max 1 --default 0`)).text, /number -1 to 1, rest 0/);
  assert.match((await ok(`drive ${id} turn_right --by turn`)).text, /driven by turn 0 → 1/);
  assert.match((await ok(`drive ${id} turn_left --by turn=0..-1`)).text, /driven by turn 0 → -1/);
  assert.match((await ok(`drive ${id} odd --by turn=0.5..1`)).text, /rests at 0, not 0\.5/);
  await ok(`key ${id} turn_right --at 1 upper.rotation=40`);
  const failed = await aia.run(`key ${id} turn_right --at 1 turn=1`);
  assert.match(failed.text, /cannot key params/);
  await ok(`param ${id} mouth_shape --options rest,o`);
  assert.match((await aia.run(`drive ${id} say_o --by mouth_shape`)).text, /say which option/);
  await ok(`drive ${id} say_o --by mouth_shape=o`);
  await ok(`key ${id} say_o --at 1 mouth.active=mouth_o`);
  assert.deepEqual(find(await doc(), 'say_o').driver, { param: 'mouth_shape', equals: 'o' });
  assert.match((await ok(`clip ${id}`)).text, /turn: number -1 to 1, rest 0; drives turn_right, turn_left, odd/);
  // Looking at a moment: params put the clips they drive at a time, and bounds measures it.
  const rendered = await ok(`render ${id} --param turn=0.5,mouth_shape=o`);
  assert.ok(rendered.image);
  assert.match(rendered.text, /params turn 0\.5 \(turn_right at 0\.5 s, turn_left at 0 s, odd at 0 s\), mouth_shape o \(say_o at 1 s\)/);
  const still = (await ok(`bounds ${id} palm`)).text;
  const turned = (await ok(`bounds ${id} palm --param turn=1`)).text;
  assert.notEqual(still, turned);
  assert.match((await ok(`bounds ${id} mouth`)).text, /mouth: box 500/, 'the rest variant shows, with the lip');
  assert.match((await ok(`bounds ${id} mouth --param mouth_shape=o`)).text, /mouth: draws nothing/, 'the o variant (empty) shows');
  await ok(`key ${id} wave --at 1 lower.rotation=90`);
  const strip = await ok(`render ${id} --clip wave --times 0,0.5,1 --crop palm`);
  assert.ok(strip.image);
  assert.match(strip.text, /a strip of 3 frames \(0, 0\.5, 1 s\)/);
  assert.match((await aia.run(`render ${id} --at 1`)).text, /say which with --clip/);
  assert.match((await aia.run(`render ${id} --clip wave --times 0,1 --grid`)).text, /not on a strip/);
  assert.match((await aia.run(`render ${id} --param nope=1`)).text, /no param "nope"/);
  assert.match((await ok(`drive ${id} say_o --none`)).text, /follows no param now/);
  assert.match((await ok(`param ${id} turn --delete`)).text, /turn_right, turn_left, odd no longer follow it/);
  assert.equal(find(await doc(), 'turn_right').driver, undefined);
});
