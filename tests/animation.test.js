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
import { ANIMATABLE, eased, evaluate, localTime, paramsAt, poseWeights, rigOf, trackValue } from '../src/core/pose.js';
import { posedDoc, skinned, withValues } from '../src/core/skeleton.js';
import { copiedKeys, easedKeys, easedPicked, keyedBatch, keysWhere, movedKeys, ownValue, paramOffsets, pastedKeys, poseEntries, setupEntries, shiftedKeys, withStop, withoutDrivers, withoutPicked } from '../src/core/clips.js';
import { worldOf } from '../src/core/transform.js';
import { findObject } from '../src/core/document.js';
import { contractOf } from '../src/core/contract.js';
import { mouthShapes } from '../src/core/lipsync.js';
import { filmSize, frameTimes, scenesOf } from '../src/core/film.js';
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

test('a param blends the poses at its stops by nearness, both sides and enum options, on top of what plays', () => {
  const doc = made([
    ...RIG,
    // Right: 0 → 1 turns upper to 40 through 30 at 0.5 (a pose there, an in-between); left: -1 turns it to -20.
    { op: 'create', type: 'clip', id: 'turn_right', props: { usage: 'pose', tracks: { upper: { rotation: [{ t: 1, value: 40 }] } } } },
    { op: 'create', type: 'clip', id: 'turn_half', props: { usage: 'pose', tracks: { upper: { rotation: [{ t: 1, value: 30 }] } } } },
    { op: 'create', type: 'clip', id: 'turn_left', props: { usage: 'pose', tracks: { upper: { rotation: [{ t: 1, value: -20 }] } } } },
    { op: 'create', type: 'clip', id: 'say_o', props: { usage: 'pose', tracks: { mouth: { active: [{ t: 1, value: 'mouth_o' }] }, lip: { fill: [{ t: 1, value: '#ff0000' }] } } } },
    {
      op: 'create',
      type: 'param',
      id: 'turn',
      props: { min: -1, max: 1, stops: [{ at: -1, pose: 'turn_left' }, { at: 0, pose: null }, { at: 0.5, pose: 'turn_half' }, { at: 1, pose: 'turn_right' }] },
    },
    { op: 'create', type: 'param', id: 'viseme', props: { kind: 'enum', options: ['rest', 'o'], stops: [{ at: 'o', pose: 'say_o' }] } },
    { op: 'create', type: 'clip', id: 'lift', props: { usage: 'puppet', tracks: { upper: { rotation: [{ t: 1, value: 10 }] }, turn: { value: [{ t: 1, value: 1 }] } } } },
  ]);
  assert.deepEqual(evaluate(doc), {}, 'every param at its rest: the setup');
  assert.equal(evaluate(doc, { params: { turn: 0.5 } }).upper.rotation, 30);
  assert.equal(evaluate(doc, { params: { turn: 0.75 } }).upper.rotation, 35, 'half of each pose around it');
  assert.equal(evaluate(doc, { params: { turn: 0.25 } }).upper.rotation, 15, 'half the setup, half turn_half');
  assert.equal(evaluate(doc, { params: { turn: -1 } }).upper.rotation, -20);
  assert.equal(evaluate(doc, { params: { turn: 5 } }).upper.rotation, 40, 'a param stays in its range');
  assert.deepEqual([...poseWeights(find(doc, 'turn'), 0.75)], [['turn_half', 0.5], ['turn_right', 0.5]]);
  assert.equal(evaluate(doc, { params: { viseme: 'o' } }).mouth.active, 'mouth_o');
  assert.equal(evaluate(doc, { params: { viseme: 'rest' } }).mouth, undefined);
  // A clip that plays keys the param, and the poses add their difference from the setup on top of it.
  assert.equal(evaluate(doc, { clip: 'lift', t: 1 }).upper.rotation, 50);
  assert.equal(paramsAt(doc, { clip: 'lift', t: 0.5 }).turn, 0.5);
  assert.equal(evaluate(doc, { clip: 'lift', t: 1, params: { turn: -1 } }).upper.rotation, 50, 'what the clip keys wins over the outside');
  // A pose that plays (to edit it in the timeline) is not added twice.
  assert.equal(evaluate(doc, { clip: 'turn_right', t: 1, params: { turn: 1 } }).upper.rotation, 40);
  // A pose being edited shows alone: with poses off, no param adds its poses, not even one at its rest.
  const resting = { ...doc, objects: doc.objects.map((o) => (o.id === 'viseme' ? { ...o, stops: [{ at: 'rest', pose: 'turn_half' }] } : o)) };
  assert.notEqual(evaluate(resting, { clip: 'turn_right', t: 1 }).upper.rotation, 40);
  assert.equal(evaluate(resting, { clip: 'turn_right', t: 1, poses: false }).upper.rotation, 40);
});

test('a pad blends the 4 places of its grid around its point; a clip keys its x and y', () => {
  const doc = made([
    ...RIG,
    { op: 'create', type: 'clip', id: 'look_up', props: { usage: 'pose', tracks: { upper: { rotation: [{ t: 1, value: -40 }] } } } },
    { op: 'create', type: 'clip', id: 'look_right', props: { usage: 'pose', tracks: { upper: { x: [{ t: 1, value: 140 }] } } } },
    { op: 'create', type: 'clip', id: 'look_corner', props: { usage: 'pose', tracks: { lower: { rotation: [{ t: 1, value: 80 }] } } } },
    { op: 'create', type: 'param', id: 'look', props: { kind: 'pad', stops: [{ at: 'up', pose: 'look_up' }, { at: 'up_right', pose: 'look_corner' }, { at: 'right', pose: 'look_right' }] } },
    { op: 'create', type: 'clip', id: 'glance', props: { usage: 'puppet', tracks: { look: { x: [{ t: 1, value: 1 }] } } } },
  ]);
  const look = find(doc, 'look');
  assert.deepEqual(evaluate(doc), {}, 'at its center: the setup');
  assert.deepEqual([...poseWeights(look, { x: 0.5, y: 0.5 })].sort(), [['look_corner', 0.25], ['look_right', 0.25], ['look_up', 0.25]]);
  assert.deepEqual([...poseWeights(look, { x: 1, y: 1 })], [['look_corner', 1]]);
  assert.deepEqual([...poseWeights(look, { x: -3, y: 9 })], [], 'kept on the pad: up_left has no pose');
  const half = evaluate(doc, { params: { look: { x: 0.5, y: 0.5 } } });
  assert.deepEqual(half.upper, { rotation: -10, x: 110 });
  assert.equal(half.lower.rotation, 20);
  assert.deepEqual(paramsAt(doc).look, { x: 0, y: 0 });
  // A clip keying one axis keeps the other from outside.
  assert.deepEqual(paramsAt(doc, { clip: 'glance', t: 1, params: { look: { x: -1, y: 1 } } }).look, { x: 1, y: 1 });
  assert.equal(evaluate(doc, { clip: 'glance', t: 1, params: { look: { x: 0, y: 1 } } }).lower.rotation, 80);
  // Checked: a pad's stops are at its places, its keys from -1 to 1, by x and y.
  assert.throws(() => applyOps(schema, doc, [{ op: 'set', target: 'look', props: { stops: [{ at: 'middle', pose: 'look_up' }] } }]), /"middle" is not a place of look's grid/);
  assert.throws(() => applyOps(schema, doc, [{ op: 'set', target: 'glance', props: { tracks: { look: { x: [{ t: 1, value: 2 }] } } } }]), /look.x, the key at 1 s: must be at most 1/);
  assert.throws(() => applyOps(schema, doc, [{ op: 'set', target: 'glance', props: { tracks: { look: { value: [{ t: 1, value: 1 }] } } } }]), /it animates: x, y/);
  assert.deepEqual(withStop(look, 'left', 'look_up').map((s) => s.at), ['up_right', 'left', 'right'], 'no setup is added, and the grid keeps its order');
});

test('a fader between two poses with no setup between: 100 % at each end, colors blend, a variant at half', () => {
  const doc = made([
    ...RIG,
    { op: 'create', type: 'clip', id: 'sad', props: { usage: 'pose', tracks: { upper: { rotation: [{ t: 1, value: -10 }] }, lip: { fill: [{ t: 1, value: '#0000ff' }] } } } },
    { op: 'create', type: 'clip', id: 'happy', props: { usage: 'pose', tracks: { upper: { rotation: [{ t: 1, value: 30 }] }, mouth: { active: [{ t: 1, value: 'mouth_o' }] } } } },
    { op: 'create', type: 'param', id: 'mood', props: { stops: [{ at: 0, pose: 'sad' }, { at: 1, pose: 'happy' }] } },
  ]);
  assert.equal(evaluate(doc, { params: { mood: 0 } }).upper.rotation, -10, 'sad at 100 %');
  assert.equal(evaluate(doc, { params: { mood: 1 } }).upper.rotation, 30, 'happy at 100 %');
  const quarter = evaluate(doc, { params: { mood: 0.25 } });
  assert.equal(quarter.upper.rotation, 0, '75 % sad, 25 % happy');
  assert.equal(quarter.lip.fill, '#0000bf');
  assert.equal(quarter.mouth?.active ?? null, null, 'a variant shows from half the weight');
  assert.equal(evaluate(doc, { params: { mood: 0.5 } }).mouth.active, 'mouth_o');
});

test('clips and stops are checked: their tracks, values, times, poses and values', () => {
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
  bad({ usage: 'pose', tracks: { p: { value: [{ t: 1, value: 1 }] } } }, /a pose keys no params/);
  // A scene (Animate, to export) plays only its keys: no params.
  bad({ tracks: { p: { value: [{ t: 1, value: 1 }] } } }, /a scene keys no params/);
  bad({ usage: 'puppet', driver: { param: 'p' } }, /unknown|driver/);
  const stops = (/** @type {any} */ props, /** @type {RegExp} */ message) =>
    assert.throws(() => made([...RIG, { op: 'create', type: 'clip', id: 'smile', props: { usage: 'pose' } }, { op: 'create', type: 'clip', id: 'wave', props: { usage: 'puppet' } }, { op: 'create', type: 'param', id: 'p', props }]), message);
  stops({ stops: [{ at: 1, pose: 'nope' }] }, /there is no pose "nope"/);
  stops({ stops: [{ at: 1, pose: 'wave' }] }, /wave is not a pose/);
  stops({ stops: [{ at: 2, pose: 'smile' }] }, /outside p's range/);
  stops({ stops: [{ at: 'o', pose: 'smile' }] }, /a number param, so a stop is at a value/);
  stops({ kind: 'enum', options: ['rest', 'o'], stops: [{ at: 'a', pose: 'smile' }] }, /"a" is not an option of p/);
  stops({ stops: [{ at: 1, pose: 'smile' }, { at: 1, pose: 'smile' }] }, /repeats the stop/);
  stops({ stops: [{ at: 1 }] }, /pose must be a pose's id, or null/);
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
      {
        op: 'create',
        type: 'clip',
        id: 'wave',
        props: {
          usage: 'pose',
          tracks: { lower: { rotation: [{ t: 1, value: 90 }] }, 'palm.a': { x: [{ t: 1, value: 280 }] }, mouth: { active: [{ t: 1, value: 'mouth_o' }] } },
        },
      },
      { op: 'create', type: 'param', id: 'turn', props: { kind: 'enum', options: ['rest', 'o'], stops: [{ at: 'o', pose: 'wave' }] } },
    ],
    { origin: 'ai' },
  );
  const renamed = await store.apply(id, [{ op: 'rename', target: 'palm', id: 'paw' }, { op: 'rename', target: 'mouth_o', id: 'mouth_open' }, { op: 'rename', target: 'wave', id: 'smile' }], { origin: 'user' });
  const wave = find(renamed.document, 'smile');
  assert.deepEqual(Object.keys(wave.tracks).sort(), ['lower', 'mouth', 'paw.a']);
  assert.equal(wave.tracks.mouth.active[0].value, 'mouth_open');
  assert.deepEqual(find(renamed.document, 'turn').stops, [{ at: 'o', pose: 'smile' }], 'a renamed pose is followed in the stops');
  // Renaming a point (as the editor and aia name do) follows too.
  const named = namePoint(resolveDoc(renamed.document), { part: 'paw', index: 0 }, 'thumb');
  const point = await store.apply(id, named.ops, { origin: 'user' });
  assert.ok(find(point.document, 'smile').tracks['paw.thumb']);
  // Deleting what is animated drops its tracks and keys; an option gone takes its stops away.
  const gone = await store.apply(id, [{ op: 'delete', target: 'hand' }, { op: 'delete', target: 'mouth_open' }, { op: 'set', target: 'turn', props: { options: ['rest', 'a'] } }], { origin: 'user' });
  assert.deepEqual(find(gone.document, 'smile').tracks, { lower: { rotation: [{ t: 1, value: 90 }] } });
  assert.equal(find(gone.document, 'turn').stops, undefined);
  const back = await store.undo(id, 'user');
  assert.deepEqual(Object.keys(find(back.document, 'smile').tracks).sort(), ['lower', 'mouth', 'paw.thumb']);
  assert.deepEqual(find(back.document, 'turn').stops, [{ at: 'o', pose: 'smile' }]);
  // Deleting a pose takes it out of the stops; undo brings it back.
  const noPose = await store.apply(id, [{ op: 'delete', target: 'smile' }], { origin: 'user' });
  assert.equal(find(noPose.document, 'turn').stops, undefined);
  assert.deepEqual(find((await store.undo(id, 'user')).document, 'turn').stops, [{ at: 'o', pose: 'smile' }]);
  // A typo in what a batch keys itself is refused, not dropped; so is a stop it sets on a pose that is not there.
  await assert.rejects(store.apply(id, [{ op: 'set', target: 'smile', props: { tracks: { nose: { x: [{ t: 1, value: 1 }] } } } }], { origin: 'ai' }), /there is no object "nose"/);
  await assert.rejects(store.apply(id, [{ op: 'set', target: 'turn', props: { stops: [{ at: 'o', pose: 'smiel' }] } }], { origin: 'ai' }), /there is no pose "smiel"/);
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
  assert.match(keyed, /Made the scene wave/);
  assert.match(keyed, /palm\.palm_1 310,120/);
  assert.match(keyed, /Named palm\.palm_1/);
  // Properties in camelCase key too (fillOpacity, scaleX).
  assert.match(await ok(`key ${id} wave --at 0.5 lip.fillOpacity=0.5`), /lip\.fillOpacity 0\.5/);
  await ok(`undo ${id}`);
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
  assert.match(await ok(`clip ${id} wave --duration 3 --stretch --loop pingpong`), /wave \(scene\): 3 s, pingpong; keys at 1, 2, 3/);
  await fails(`clip ${id} wave --duration 1`, /keys up to 3 s: add --stretch/);
  assert.match(await ok(`clip ${id} wave --delete`), /Deleted the clip wave/);
});

test('aia makes a pad, puts poses at its places, keys it and sets it at a moment', async () => {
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
  assert.match((await ok(`param ${id} look --pad`)).text, /look: pad x,y from -1 to 1; resting at 0,0;[\s\S]*--stop up=<pose>,left=<pose>/);
  const placed = (await ok(`param ${id} look --stop right=look_right,up=look_up`)).text;
  assert.match(placed, /stops up look_up, right look_right\./);
  assert.match(placed, /toward up_left, up_right, down_right the point goes back to the setup/);
  await ok(`key ${id} look_up --at 1 upper.rotation=-40`);
  await ok(`key ${id} look_right --at 1 upper.x=140`);
  assert.match((await aia.run(`param ${id} look --stop middle=look_up`)).text, /"middle" is not a place of look's grid/);
  assert.match((await ok(`param ${id} look --stop center=look_up`)).text, /At its rest \(the center\) look shows look_up[\s\S]*--unstop center/);
  assert.match((await ok(`param ${id} look --unstop center`)).text, /stops right look_right\./);
  await ok(`param ${id} look --stop up=look_up`);
  assert.match((await aia.run(`render ${id} --param look=0.5`)).text, /look is a pad and takes x,y, like look=0.5,-1/);
  assert.doesNotMatch((await ok(`render ${id}`)).text, /look 0,0/, 'a pad at its rest is not said');
  const rendered = await ok(`render ${id} --param look=0.5,0.5`);
  assert.match(rendered.text, /params look 0\.5,0\.5 \(look_right 25 %, look_up 25 %\)/);
  assert.match((await ok(`key ${id} glance --puppet --at 1 look=1,0.5`)).text, /Keyed at 1 s: look\.x 1, look\.y 0\.5/);
  assert.match((await ok(`key ${id} glance --at 0.5 look.x=-1`)).text, /look\.x -1/);
  assert.match((await aia.run(`key ${id} glance --at 0.5 look=1`)).text, /look is a pad, so it takes x,y/);
  assert.match((await aia.run(`param ${id} look --pad --min 0`)).text, /a pad \(--pad\) or the lipsync \(--lipsync\), one of them/);
  // Made a number param, its places and its keys by x and y no longer fit: they go, and undo brings them back.
  const changed = (await ok(`param ${id} look --min -1`)).text;
  assert.match(changed, /look: number -1 to 1; resting at 0; no poses yet/);
  assert.match(changed, /Dropped the stops that no longer fit look: up=look_up, right=look_right \(their poses stay\)/);
  assert.deepEqual(find(await doc(), 'glance').tracks ?? {}, {});
  await ok(`undo ${id}`);
  assert.deepEqual(Object.keys(find(await doc(), 'glance').tracks.look), ['x', 'y']);
  assert.equal(find(await doc(), 'look').kind, 'pad');
  // A new kind and a stop in one command: the stops that no longer fit go first.
  assert.match((await ok(`param ${id} look --min -1 --stop 1=look_up`)).text, /stops 0 setup, 1 look_up/);
  await ok(`undo ${id}`);
  // A pose deleted says which stops it leaves.
  assert.match((await ok(`clip ${id} look_right --delete`)).text, /no longer at look right/);
});

test('aia params and their stops: poses made at values, enum options, the rest warned, render and bounds at a moment', async () => {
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
  assert.match((await ok(`param ${id} turn --min -1 --max 1 --default 0`)).text, /number -1 to 1; resting at 0; no poses yet[\s\S]*--stop 1=<pose>/);
  const stopped = (await ok(`param ${id} turn --stop 1=turn_right,-1=turn_left`)).text;
  assert.match(stopped, /stops -1 turn_left, 0 setup, 1 turn_right/, 'the setup goes at the rest with the first pose');
  assert.match(stopped, /Made the poses turn_right, turn_left: key what each shows at its end/);
  assert.equal(find(await doc(), 'turn_right').usage, 'pose');
  await ok(`key ${id} turn_right --at 1 upper.rotation=40`);
  await ok(`key ${id} turn_left --at 1 upper.rotation=-20`);
  assert.match((await aia.run(`key ${id} turn_right --at 1 turn=1`)).text, /a pose keys no params/);
  // A pose sits once in a param: --stop moves it; --unstop takes it out.
  assert.match((await ok(`param ${id} turn --stop 0.5=turn_right`)).text, /stops -1 turn_left, 0 setup, 0\.5 turn_right\./);
  assert.match((await ok(`param ${id} turn --stop 1=turn_right`)).text, /stops -1 turn_left, 0 setup, 1 turn_right\./);
  assert.match((await aia.run(`param ${id} turn --stop 2=turn_right`)).text, /2 is outside turn's range/);
  assert.match((await aia.run(`param ${id} turn --stop 1=wave_x --stop`)).text, /--stop needs a value/);
  await ok(`key ${id} wave --at 1 lower.rotation=90`);
  assert.match((await aia.run(`param ${id} turn --stop 1=wave`)).text, /wave is a scene, not a pose/);
  await ok(`param ${id} mouth_shape --options rest,o --stop o=say_o`);
  await ok(`key ${id} say_o --at 1 mouth.active=mouth_o`);
  assert.deepEqual(find(await doc(), 'mouth_shape').stops, [{ at: 'o', pose: 'say_o' }]);
  assert.match((await aia.run(`param ${id} mouth_shape --stop a=say_o`)).text, /"a" is not an option of mouth_shape/);
  assert.match((await ok(`clip ${id}`)).text, /turn: number -1 to 1; resting at 0; stops -1 turn_left, 0 setup, 1 turn_right/);
  // The rest showing a pose is warned.
  assert.match((await ok(`param ${id} turn --stop 0=turn_right`)).text, /At its rest \(0\) turn shows turn_right, so the setup does not show/);
  await ok(`param ${id} turn --stop 1=turn_right`);
  // Looking at a moment: params blend the poses at their stops, and bounds measures it.
  const rendered = await ok(`render ${id} --param turn=0.5,mouth_shape=o`);
  assert.ok(rendered.image);
  assert.match(rendered.text, /params turn 0\.5 \(turn_right 50 %\), mouth_shape o \(say_o 100 %\)/);
  const still = (await ok(`bounds ${id} palm`)).text;
  const turned = (await ok(`bounds ${id} palm --param turn=1`)).text;
  assert.notEqual(still, turned);
  assert.match((await ok(`bounds ${id} mouth`)).text, /mouth: box 500/, 'the rest variant shows, with the lip');
  assert.match((await ok(`bounds ${id} mouth --param mouth_shape=o`)).text, /mouth: draws nothing/, 'the o variant (empty) shows');
  const strip = await ok(`render ${id} --clip wave --times 0,0.5,1 --crop palm`);
  assert.ok(strip.image);
  assert.match(strip.text, /a strip of 3 frames \(0, 0\.5, 1 s\)/);
  assert.match((await aia.run(`render ${id} --at 1`)).text, /moments of a clip \(--clip <clip>\) or of a --live script/);
  // A scene (Animate) plays only its keys: no params.
  assert.match((await aia.run(`render ${id} --clip wave --param turn=1`)).text, /wave is a scene: it plays only its keys/);
  assert.match((await aia.run(`key ${id} wave --at 1 turn=1`)).text, /a scene keys no params/);
  assert.match((await aia.run(`key ${id} talk --at 1 turn=1`)).text, /would be a scene.* add --puppet/);
  assert.match((await ok(`key ${id} talk --at 1 turn=1 --puppet`)).text, /Made the puppet clip talk/);
  // aia clip lists poses apart and makes one with --pose.
  assert.match((await ok(`clip ${id}`)).text, /Scenes, Animate \(1\):\n  wave \(scene\)[\s\S]*Puppet clips \(1\):\n  talk \(puppet clip\)[\s\S]*Poses, Puppet \(3\):\n  turn_right \(pose\)/);
  assert.match((await ok(`clip ${id} smile --pose`)).text, /Made the clip smile \(pose\)/);
  assert.equal(find(await doc(), 'smile').usage, 'pose');
  assert.match((await ok(`clip ${id} smile --puppet --duration 2`)).text, /smile \(puppet clip\): 2 s/);
  assert.match((await aia.run(`clip ${id} smile --pose --scene`)).text, /one of --scene, --puppet or --pose/);
  assert.match((await aia.run(`clip ${id} --pose smile`)).text, /--pose goes after the clip/);
  assert.match((await aia.run(`key ${id} wave --at 1 --pose`)).text, /--pose takes the pose/);
  assert.match((await aia.run(`render ${id} --clip wave --times 0,1 --grid`)).text, /not on a strip/);
  assert.match((await aia.run(`render ${id} --param nope=1`)).text, /no param "nope"/);
  // A pose made a puppet clip leaves the stops; --unstop takes a pose out; deleting the param keeps its poses.
  await ok(`clip ${id} turn_left --puppet`);
  assert.match((await ok(`param ${id} turn`)).text, /stops 0 setup, 1 turn_right$/);
  assert.match((await ok(`param ${id} turn --unstop turn_right`)).text, /stops 0 setup\./);
  assert.match((await aia.run(`param ${id} turn --unstop nothing`)).text, /turn has no stop with nothing/);
  assert.match((await ok(`param ${id} mouth_shape --delete`)).text, /Its poses stay: say_o/);
  assert.ok(find(await doc(), 'say_o'));
  assert.match((await aia.run(`drive ${id} say_o --by turn`)).text, /drive/i, 'aia drive is gone');
});

test('a tool’s batch in Animate is keyed into the open clip at the playhead; what cannot be animated has no effect', () => {
  const doc = made([...RIG, { op: 'create', type: 'clip', id: 'wave', props: { tracks: { lower: { rotation: [{ t: 1, value: 90 }] } } } }]);
  // The tools see the clip's values at the playhead (the working document) and write against it.
  const working = resolveDoc(withValues(doc, evaluate(doc, { clip: 'wave', t: 0.5 })));
  assert.equal(find(working, 'lower').rotation, 45);
  const palm = find(working, 'palm');
  const moved = palm.vertices.map((/** @type {any} */ v, /** @type {number} */ i) => (i === 2 ? { ...v, x: v.x + 5 } : v));
  const { ops, keyed, ignored } = keyedBatch(doc, working, [
    { op: 'set', target: 'lower', props: { rotation: 60 } },
    { op: 'set', target: 'palm', props: { vertices: moved } },
    { op: 'set', target: 'hand', props: { x: 10, locked: true } },
    { op: 'set', target: 'palm', props: { x: 7, originX: 300 } },
    { op: 'create', type: 'path', id: 'nail', parent: 'hand', props: { vertices: square(0, 0, 5) } },
    { op: 'set', target: 'upper', props: { length: 50 } },
  ], 'wave', 0.5);
  assert.deepEqual(keyed.sort(), ['hand.x', 'lower.rotation', 'palm.palm_1.x', 'palm.palm_1.y']);
  assert.deepEqual(ignored.sort(), ['length', 'making shapes', 'moving the pivot'], 'the pivot is the setup’s, with the move that keeps the layer in place');
  const after = applyOps(schema, doc, ops).document;
  assert.deepEqual(find(after, 'wave').tracks.lower.rotation, [{ t: 0.5, value: 60 }, { t: 1, value: 90 }]);
  assert.equal(find(after, 'palm').vertices[2].name, 'palm_1', 'a moved point without a name gets one');
  assert.equal(find(after, 'wave').tracks['palm.palm_1'].x[0].value, 315);
  assert.equal(find(after, 'hand').locked, true, 'locking is the editor’s: it goes through');
  assert.equal(find(after, 'hand').x, undefined, 'the setup is not moved');
  assert.equal(find(after, 'nail'), undefined);
  // A shared point keys the point it shares (its owner's), as aia key does.
  const shared = made([...RIG, { op: 'create', type: 'path', id: 'nail', parent: 'hand', props: { vertices: [{ ref: 'palm.a' }, { x: 0, y: 0 }, { x: 5, y: 5 }] } }, { op: 'create', type: 'clip', id: 'wave' }]);
  const seenShared = resolveDoc(shared);
  const nail = find(seenShared, 'nail').vertices.map((/** @type {any} */ v, /** @type {number} */ i) => (i === 0 ? { ...v, x: v.x + 4 } : v));
  assert.deepEqual(keyedBatch(shared, seenShared, [{ op: 'set', target: 'nail', props: { vertices: nail } }], 'wave', 0.5).keyed, ['palm.a.x', 'palm.a.y']);
  // The voice is Puppet's own, with a clip open or none; the rest of the document's settings are Design's.
  const voice = [{ op: 'set', target: 'meta', props: { voice: 'babble', voicePitch: 1.5 } }];
  for (const clip of ['wave', '']) assert.deepEqual(keyedBatch(doc, working, voice, clip, 0), { ops: voice, keyed: [], ignored: [] });
  assert.deepEqual(keyedBatch(doc, working, [{ op: 'set', target: 'meta', props: { voice: 'babble', width: 10 } }], '', 0).ignored, ['the document’s settings']);
  // Adding or deleting points is Design's; with offsets (Puppet's moved params), the clip's own value is keyed.
  assert.deepEqual(keyedBatch(doc, working, [{ op: 'set', target: 'palm', props: { vertices: palm.vertices.slice(1) } }], 'wave', 0.5).ignored, ['adding or deleting points']);
  const offset = keyedBatch(doc, working, [{ op: 'set', target: 'lower', props: { rotation: 60 } }], 'wave', 0.5, { offsets: /** @type {any} */ ({ lower: { rotation: 20 } }) });
  assert.equal(find(applyOps(schema, doc, offset.ops).document, 'wave').tracks.lower.rotation[0].value, 40);
  // The canvas draws the working document as the bones move it, as posedDoc does.
  assert.deepEqual(toSvg(skinned(doc, working)), toSvg(doc, { pose: evaluate(doc, { clip: 'wave', t: 0.5 }) }));
});

test('keys move, change their curve, and are copied from a pose or the setup: the core and aia key', async () => {
  const tracks = { lower: { rotation: [{ t: 0.5, value: -60, ease: /** @type {any} */ ('ease-out') }, { t: 1, value: 0 }] }, upper: { rotation: [{ t: 0.5, value: 10 }] } };
  const one = movedKeys(tracks, 0.5, 0.8, ['lower.rotation']);
  assert.equal(one.moved, 1);
  assert.deepEqual(one.tracks.lower.rotation, [{ t: 0.8, value: -60, ease: 'ease-out' }, { t: 1, value: 0 }]);
  assert.deepEqual(one.tracks.upper.rotation, [{ t: 0.5, value: 10 }]);
  assert.equal(movedKeys(tracks, 0.5, 0.25, []).moved, 2);
  assert.throws(() => movedKeys(tracks, 0.5, 1, []), /already has a key at 1 s/);
  const curved = easedKeys(tracks, 0.5, ['lower'], 'linear');
  assert.equal(curved.changed, 1);
  assert.deepEqual(curved.tracks.lower.rotation[0], { t: 0.5, value: -60 });
  assert.deepEqual(easedKeys(tracks, 1, [], [0.3, 1.6, 0.6, 1]).tracks.lower.rotation[1].ease, [0.3, 1.6, 0.6, 1]);

  const doc = made([
    ...RIG,
    { op: 'create', type: 'param', id: 'nod' },
    { op: 'create', type: 'clip', id: 'reach', props: { usage: 'puppet', duration: 2, tracks: { upper: { rotation: [{ t: 1, value: -40 }] }, nod: { value: [{ t: 2, value: 1 }] } } } },
  ]);
  const reach = find(doc, 'reach');
  assert.equal(ownValue(doc, reach, 'upper', 'rotation', 0.5), -20);
  assert.deepEqual(poseEntries(doc, reach), [{ target: 'upper', property: 'rotation', value: -40 }, { target: 'nod', property: 'value', value: 1 }]);
  assert.deepEqual(poseEntries(doc, reach, { params: false }).map((e) => e.target), ['upper']);
  assert.deepEqual(setupEntries(doc, reach), [{ target: 'upper', property: 'rotation', value: 0 }, { target: 'nod', property: 'value', value: 0 }]);

  const aia = createAia({ store, schema });
  const { id } = await store.create({ name: 'Rig' });
  await store.apply(id, RIG, { origin: 'ai' });
  /** @param {string} line */
  const ok = async (line) => {
    const r = await aia.run(line);
    assert.ok(r.ok, `${line}: ${r.text}`);
    return r.text;
  };
  const get = async () => find((await store.get(id, 'ai')).document, 'wave');
  await ok(`key ${id} wave --at 0.5 lower.rotation=-60 upper.rotation=20`);
  assert.match(await ok(`key ${id} wave --at 0.5 --to 0.8 lower`), /Moved 1 key from 0\.5 to 0\.8 s/);
  assert.deepEqual((await get()).tracks.lower.rotation, [{ t: 0.8, value: -60 }]);
  assert.match(await ok(`key ${id} wave --at 0.8 --ease step`), /Changed the curve of 1 key at 0\.8 s/);
  assert.equal((await get()).tracks.lower.rotation[0].ease, 'step');
  assert.match(await ok(`key ${id} wave --at 1 --setup`), /Keyed at 1 s/);
  assert.deepEqual([(await get()).tracks.lower.rotation.at(-1).value, (await get()).tracks.upper.rotation.at(-1).value], [0, 0]);
  const moved = await aia.run(`key ${id} wave --at 0.8 --to 1`);
  assert.ok(!moved.ok);
  assert.match(moved.text, /already has a key at 1 s/);
  const both = await aia.run(`key ${id} wave --at 0.8 --to 0.9 --setup`);
  assert.ok(!both.ok);
  assert.match(both.text, /does not go with --pose, --setup or --delete/);
  // Times are said to the millisecond, so one read back finds its key.
  assert.match(await ok(`key ${id} wave --at 0.125 upper.rotation=5`), /Keyed at 0\.125 s/);
  assert.match(await ok(`key ${id} wave --at 0.125 --to 0.25`), /Moved 1 key from 0\.125 to 0\.25 s/);
  const taken = await aia.run(`param ${id} mouth`);
  assert.ok(!taken.ok);
  assert.match(taken.text, /share one set of ids\): name the param otherwise/);
  const past = await aia.run(`key ${id} wave --at 0.8 --to 5`);
  assert.ok(!past.ok);
  assert.match(past.text, /make it longer first/);
});

test('the guide has the animation recipes, and its key commands run', async () => {
  const aia = createAia({ store, schema });
  assert.match((await aia.run('guide motion')).text, /walk cycle without sliding[\s\S]*planted\s+foot/);
  assert.match((await aia.run('guide')).text, /motion/);
  const { id } = await store.create({ name: 'Rig' });
  await store.apply(id, RIG, { origin: 'ai' });
  for (const line of [`clip ${id} jump --duration 1 --puppet`, `key ${id} jump --at 0.25 upper.rotation=40 --ease ease-out`, `key ${id} jump --at 1 --setup`, `key ${id} jump --at 0.25 --to 0.3`]) {
    const r = await aia.run(line);
    assert.ok(r.ok, `${line}: ${r.text}`);
  }
});

test('a param changed so a stop no longer fits takes it away; undo brings it back', async () => {
  const { id } = await store.create({ name: 'Rig' });
  const stops = [{ at: 0, pose: null }, { at: 1, pose: 'tr' }];
  await store.apply(id, [...RIG, { op: 'create', type: 'clip', id: 'tr', props: { usage: 'pose', tracks: { upper: { rotation: [{ t: 1, value: 30 }] } } } }, { op: 'create', type: 'param', id: 'turn', props: { stops } }], { origin: 'ai' });
  const get = async () => find((await store.get(id, 'user')).document, 'turn');
  await store.apply(id, [{ op: 'set', target: 'turn', props: { kind: 'enum', options: ['a', 'b'] } }], { origin: 'user' });
  assert.equal((await get()).stops, undefined);
  await store.undo(id, 'user');
  assert.deepEqual((await get()).stops, stops);
  await store.apply(id, [{ op: 'set', target: 'turn', props: { max: 0.5 } }], { origin: 'user' });
  assert.deepEqual((await get()).stops, [{ at: 0, pose: null }], 'a narrower range leaves out the stops past it');
});

test('a document with clip drivers (before decision 15) is read with stops', async () => {
  const old = {
    aia: 1,
    meta: { name: 'Old' },
    objects: [
      { id: 'turn', type: 'param', parent: null, min: -1, max: 1 },
      { id: 'mouth_shape', type: 'param', parent: null, kind: 'enum', options: ['rest', 'o'] },
      { id: 'right', type: 'clip', parent: null, usage: 'puppet', driver: { param: 'turn' } },
      { id: 'left', type: 'clip', parent: null, usage: 'pose', driver: { param: 'turn', from: 0, to: -1 } },
      { id: 'say_o', type: 'clip', parent: null, usage: 'puppet', driver: { param: 'mouth_shape', equals: 'o' } },
      { id: 'intro', type: 'clip', parent: null },
    ],
  };
  const upgraded = withoutDrivers(/** @type {any} */ (old));
  assert.deepEqual(find(upgraded, 'turn').stops, [{ at: -1, pose: 'left' }, { at: 0, pose: null }, { at: 1, pose: 'right' }]);
  assert.deepEqual(find(upgraded, 'mouth_shape').stops, [{ at: 'o', pose: 'say_o' }]);
  assert.equal(find(upgraded, 'right').usage, 'pose');
  assert.ok(upgraded.objects.every((/** @type {any} */ o) => !('driver' in o)));
  assert.equal(withoutDrivers(upgraded), upgraded, 'nothing to do: the same document');
  // The store reads it so.
  const { id } = await store.create({ name: 'Old' });
  await fs.writeFile(path.join(folder, id, 'document.json'), JSON.stringify({ ...old, meta: { name: 'Old' } }));
  assert.deepEqual(find((await store.get(id, 'ai')).document, 'turn').stops, [{ at: -1, pose: 'left' }, { at: 0, pose: null }, { at: 1, pose: 'right' }]);
});

test('a stop put at a value, the params’ offsets, and the editor drawing a moment as the runtime does', () => {
  const doc = made([
    ...RIG,
    { op: 'create', type: 'clip', id: 'lean', props: { usage: 'pose', tracks: { upper: { rotation: [{ t: 1, value: 30 }] } } } },
    { op: 'create', type: 'param', id: 'half', props: { min: 0.5, max: 1, stops: [{ at: 0.5, pose: null }, { at: 1, pose: 'lean' }] } },
    { op: 'create', type: 'param', id: 'mood', props: { kind: 'enum', options: ['calm', 'sad'] } },
    { op: 'create', type: 'clip', id: 'bend', props: { usage: 'puppet', duration: 2, tracks: { lower: { rotation: [{ t: 2, value: -40 }] }, 'palm.a': { x: [{ t: 2, value: 280 }] } } } },
    { op: 'create', type: 'clip', id: 'raise', props: { usage: 'puppet', tracks: { half: { value: [{ t: 1, value: 1 }] } } } },
  ]);
  // What a clip's own param keys add is an offset too: a tool keying there holds the clip's own value.
  assert.deepEqual(paramOffsets(doc, { clip: 'raise', t: 1 }), { upper: { rotation: 30 } });
  // withStop: the first pose of a number param brings the setup at the rest; a pose sits once (it moves).
  const fresh = /** @type {any} */ ({ id: 'p', type: 'param', min: -1, max: 1, default: 0 });
  assert.deepEqual(withStop(fresh, 1, 'lean'), [{ at: 0, pose: null }, { at: 1, pose: 'lean' }]);
  assert.deepEqual(withStop({ ...fresh, stops: [{ at: 0, pose: null }, { at: 1, pose: 'lean' }] }, -1, 'lean'), [{ at: -1, pose: 'lean' }, { at: 0, pose: null }]);
  assert.deepEqual(withStop(find(doc, 'mood'), 'sad', 'lean'), [{ at: 'sad', pose: 'lean' }], 'an enum gets no setup stop');
  assert.deepEqual(paramOffsets(doc, { clip: 'bend', t: 1, params: { half: 0.75 } }), { upper: { rotation: 15 } });
  assert.deepEqual(paramOffsets(doc, { clip: 'bend', t: 1 }), {});
  // The editor's working document, drawn as the bones move it, is what the runtime and aia render draw.
  const moment = { clip: 'bend', t: 1, params: { half: 0.75 } };
  const values = evaluate(doc, moment);
  const editor = toSvg(skinned(doc, resolveDoc(withValues(doc, values))));
  const runtime = toSvg(doc, { pose: values });
  assert.equal(editor, runtime);
});

test('aia plays puppet clips live from a script, stacked with their fades, and sets a clip’s fade (decision 16)', async () => {
  const aia = createAia({ store, schema });
  const { id } = await store.create({ name: 'Rig' });
  await store.apply(id, RIG, { origin: 'ai' });
  /** @param {string} line */
  const ok = async (line) => {
    const r = await aia.run(line);
    assert.ok(r.ok, `${line}: ${r.text}`);
    return r;
  };
  /** @param {string} line */
  const refused = async (line) => {
    const r = await aia.run(line);
    assert.ok(!r.ok, `${line} should be refused`);
    return r.text;
  };
  await ok(`key ${id} sway --at 1 upper.rotation+=30 --puppet`);
  await ok(`clip ${id} sway --loop loop`);
  await ok(`key ${id} speak --at 0.5 mouth.active=mouth_o --puppet`);
  await ok(`clip ${id} speak --duration 1 --loop loop`);
  await ok(`key ${id} intro --at 1 upper.rotation=10`);
  await ok(`clip ${id} smile --pose`);
  // --fade: on puppet clips only, shown in the clip's line.
  assert.match((await ok(`clip ${id} sway`)).text, /sway \(puppet clip\): 1 s, loop, fade 0\.2 s/);
  assert.match((await ok(`clip ${id} sway --fade 0.5`)).text, /fade 0\.5 s/);
  assert.equal(find((await store.get(id, 'user')).document, 'sway').fade, 0.5);
  assert.match(await refused(`clip ${id} intro --fade 1`), /--fade is for puppet clips.*intro is a scene/);
  assert.match(await refused(`clip ${id} fresh --fade 1`), /add --puppet/);
  assert.match(await refused(`clip ${id} sway --fade -1`), /--fade is a time in seconds/);
  assert.match((await ok(`clip ${id} fresh --puppet --fade 0`)).text, /fade 0 s/);
  // A script: what plays at each moment, with its weight; stopping one fades it out.
  const script = '0 play sway; 0.5 play speak; 1 set turn=0.5; 1.5 stop speak';
  await ok(`param ${id} turn`);
  const strip = await ok(`render ${id} --live "${script}" --times 0,0.25,0.6,1.2,1.6,2`);
  assert.ok(strip.image);
  const lines = strip.text.split('\n').slice(1).map((l) => l.trim());
  assert.deepEqual(lines, [
    'live at 0 s: sway 0 % coming in (0/1 s)',
    'live at 0.25 s: sway 50 % coming in (0.25/1 s)',
    'live at 0.6 s: sway 100 % (0.6/1 s), speak 50 % coming in (0.1/1 s)',
    'live at 1.2 s: sway 100 % (0.2/1 s), speak 100 % (0.7/1 s); params turn 0.5',
    'live at 1.6 s: sway 100 % (0.6/1 s), speak 50 % going out (0.1/1 s); params turn 0.5',
    'live at 2 s: sway 100 % (1/1 s); params turn 0.5',
  ]);
  // A key at an exact time shows there: speak started at 0.3 is 0.5 s in at 0.8 (not 0.4999…).
  assert.match((await ok(`bounds ${id} mouth --live "0.3 play speak" --at 0.8`)).text, /mouth: draws nothing/);
  // A once clip's fade is at most half its length: said when it is cut.
  assert.match((await ok(`clip ${id} fresh --duration 0.2 --fade 1 --loop once`)).text, /plays with a fade of 0\.1 s, half of it/);
  // One moment draws what the engine plays: bounds measures it, and the mouth switches with speak.
  assert.match((await ok(`bounds ${id} mouth --live "0 play speak" --at 0.7`)).text, /Live at 0\.7 s: speak 100 %[\s\S]*mouth: draws nothing/);
  assert.match((await ok(`bounds ${id} mouth --live "0 play speak; 0.5 stop" --at 1`)).text, /nothing plays[\s\S]*mouth: box 500/);
  assert.match((await ok(`render ${id} --live "${script}" --at 0.25`)).text, /live at 0\.25 s: sway 50 %/);
  // Refused: a scene or a pose, a clip that is not there, a step that is not one, no moments, --clip with it.
  assert.match(await refused(`render ${id} --live "0 play intro" --at 1`), /intro is a scene/);
  assert.match(await refused(`render ${id} --live "0 play smile" --at 1`), /smile is a pose/);
  assert.match(await refused(`render ${id} --live "0 play nope" --at 1`), /no clip "nope"/);
  assert.match(await refused(`render ${id} --live "0 jump sway" --at 1`), /a step is play <clip>, stop/);
  assert.match(await refused(`render ${id} --live "soon play sway" --at 1`), /starts with its time/);
  assert.match(await refused(`render ${id} --live "0 set nope=1" --at 1`), /no param "nope" \(--live set\)/);
  assert.match(await refused(`render ${id} --live "0 play sway"`), /--live needs the moments/);
  assert.match(await refused(`render ${id} --live "0 play sway" --clip sway --at 1`), /leave --clip out/);
});

test('the contract: every param and puppet clip with the values it takes, from aia and the core (decision 21)', async () => {
  const aia = createAia({ store, schema });
  const { id } = await store.create({ name: 'Rig' });
  await store.apply(id, RIG, { origin: 'ai' });
  /** @param {string} line */
  const ok = async (line) => {
    const r = await aia.run(line);
    assert.ok(r.ok, `${line}: ${r.text}`);
    return r.text;
  };
  assert.equal(await ok(`contract ${id}`), '{}');
  await ok(`param ${id} laugh --min 0 --max 100 --description "0 serious, 100 laughing out loud"`);
  await ok(`param ${id} turn --min -1 --max 1 --stop -1=turn_left,1=turn_right`);
  await ok(`param ${id} viseme --lipsync --options rest,o --stop o=say_o`);
  await ok(`param ${id} mood --options neutral,happy,sad`);
  await ok(`param ${id} look --pad`);
  await ok(`clip ${id} dance --puppet --loop loop`);
  await ok(`clip ${id} wave --puppet --duration 1.2 --description "waves"`);
  await ok(`clip ${id} lids --loop now-and-then --duration 0.15`);
  await ok(`key ${id} intro --at 1 upper.rotation=10`);
  const text = await ok(`contract ${id}`);
  assert.match(text, /With no description: turn, mood, look, dance, lids \(an app’s AI reads them to choose\)\.$/);
  const contract = JSON.parse(text.slice(0, text.lastIndexOf('}') + 1));
  assert.deepEqual(contract, contractOf((await store.get(id, 'user')).document), 'aia gives the core’s contract');
  assert.deepEqual(contract, {
    laugh: { type: 'number', min: 0, max: 100, rest: 0, about: '0 serious, 100 laughing out loud' },
    turn: { type: 'number', min: -1, max: 1, rest: 0, about: 'Sets turn: -1 turn_left, 1 turn_right' },
    viseme: { type: 'lipsync', options: ['rest', 'o'], rest: 'rest', about: 'The mouth: what the character says moves it' },
    mood: { type: 'option', options: ['neutral', 'happy', 'sad'], rest: 'neutral', about: 'Sets mood' },
    look: { type: 'point', rest: [0, 0], about: 'Sets look' },
    dance: { type: 'switch', about: 'Plays dance over and over, until it is turned off' },
    wave: { type: 'action', seconds: 1.2, about: 'waves' },
    lids: { type: 'switch', about: 'Plays lids now and then, until it is turned off' },
  });
});

test('the lipsync is a kind of param, one per character; only a puppet clip plays now and then (decision 21)', async () => {
  const aia = createAia({ store, schema });
  const { id } = await store.create({ name: 'Rig' });
  await store.apply(id, RIG, { origin: 'ai' });
  /** @param {string} line */
  const ok = async (line) => {
    const r = await aia.run(line);
    assert.ok(r.ok, `${line}: ${r.text}`);
    return r.text;
  };
  /** @param {string} line @param {RegExp} why */
  const refused = async (line, why) => {
    const r = await aia.run(line);
    assert.ok(!r.ok, line);
    assert.match(r.text, why);
  };
  const get = async (/** @type {string} */ o) => findObject((await store.get(id, 'user')).document, o);
  assert.match(await ok(`param ${id} viseme --lipsync`), /Letters: a, e, i, o, u · borrowed: y from i, w from u · no shape: m b p/);
  await refused(`param ${id} mouth2 --lipsync`, /viseme is already the lipsync/);
  await refused(`param ${id} fader --min 0 --max 2 --lipsync`, /one of them/);
  // Other options leave it the lipsync; an enum made the lipsync keeps its options.
  await ok(`param ${id} viseme --options rest,a,o`);
  assert.equal((await get('viseme'))?.kind, 'lipsync');
  await ok(`param ${id} viseme --pad`);
  await ok(`param ${id} mood --options rest,u`);
  await ok(`param ${id} mood --enum`);
  assert.deepEqual([(await get('mood'))?.kind, (await get('mood'))?.options], ['enum', ['rest', 'u']]);
  await refused(`param ${id} fader2 --enum`, /needs its options/);
  await ok(`param ${id} mood --lipsync`);
  assert.deepEqual([(await get('mood'))?.kind, (await get('mood'))?.options], ['lipsync', ['rest', 'u']]);
  await refused(`param ${id} wait`, /scripts use \{wait: 0\.5\}/);
  await ok(`clip ${id} lids --loop now-and-then`);
  assert.equal((await get('lids'))?.usage, 'puppet');
  await refused(`clip ${id} intro2 --scene --loop now-and-then`, /only a puppet clip plays now-and-then/);
  // Made a pose it cannot: it goes, and undo brings it back.
  await ok(`clip ${id} lids --pose`);
  assert.notEqual((await get('lids'))?.loop, 'now-and-then');
  await store.undo(id, 'ai');
  assert.equal((await get('lids'))?.loop, 'now-and-then');
});

test('a lipsync’s mouth shapes: options named with their letters, the closest one for a letter with none', () => {
  /** @param {string[]} options @param {string} [initial] */
  const shapes = (options, initial) => mouthShapes(/** @type {any} */ ({ id: 'v', type: 'param', parent: null, kind: 'lipsync', options, ...(initial ? { initial } : {}) }));
  const some = shapes(['rest', 'a', 'ei', 'ou', 'mbp']);
  assert.equal(some.rest, 'rest');
  assert.deepEqual(some.letters, { a: 'a', e: 'ei', i: 'ei', o: 'ou', u: 'ou', m: 'mbp', b: 'mbp', p: 'mbp' });
  assert.ok(some.missing.includes('s') && !some.missing.includes('h'), 'an s has none; an h is silent');
  // Only two vowels: the others borrow; the resting option gives no letters, whatever its name.
  assert.deepEqual(shapes(['a', 'closed', 'o'], 'closed').borrowed, { e: 'a', u: 'o', w: 'o' });
  assert.deepEqual(shapes(['rest']).letters, {});
});

test('a scene’s frames as a video: once ends on its last moment, a loop goes once round, a pingpong there and back', () => {
  const at = (/** @type {Record<string, unknown>} */ props) => frameTimes(/** @type {any} */ ({ id: 's', type: 'clip', parent: null, duration: 1, ...props }), 4);
  assert.deepEqual(at({}), [0, 0.25, 0.5, 0.75, 1]);
  assert.deepEqual(at({ loop: 'loop' }), [0, 0.25, 0.5, 0.75]);
  assert.deepEqual(at({ loop: 'pingpong' }), [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75]);
  // Played by the evaluator, a pingpong's second half comes back: 1.25 is 0.75 again.
  assert.equal(localTime(/** @type {any} */ ({ duration: 1, loop: 'pingpong' }), 1.25), 0.75);
  const doc = /** @type {any} */ ({ meta: { width: 800, height: 605 }, objects: [{ id: 'a', type: 'clip' }, { id: 'p', type: 'clip', usage: 'puppet' }] });
  assert.deepEqual(scenesOf(doc).map((o) => o.id), ['a']);
  assert.deepEqual(filmSize(doc, 0.5), { width: 400, height: 303 });
});

test('keys picked one by one: moved together, curved, taken away, copied and pasted', () => {
  const doc = applyOps(schema, newDocument(), [
    { op: 'create', type: 'skeleton', id: 'body' },
    { op: 'create', type: 'bone', id: 'arm', parent: 'body' },
    { op: 'create', type: 'param', id: 'mood', props: { kind: 'number' } },
    { op: 'create', type: 'clip', id: 'one', props: { usage: 'puppet', duration: 2, tracks: { arm: { rotation: [{ t: 0, value: 0 }, { t: 0.5, value: 10, ease: 'smooth' }, { t: 1, value: 20 }], x: [{ t: 0.5, value: 3 }] }, mood: { value: [{ t: 1, value: 1 }] } } } },
    { op: 'create', type: 'clip', id: 'two', props: { duration: 2, tracks: { arm: { rotation: [{ t: 0.3, value: 5, ease: 'step' }] } } } },
  ]).document;
  const clip = (/** @type {string} */ id) => /** @type {any} */ (doc.objects.find((o) => o.id === id));
  const { tracks } = clip('one');
  const late = keysWhere(tracks, (k) => k.t >= 0.5);
  assert.equal(late.length, 4);

  // Together, over each other's old places; not over one that is not picked.
  const moved = shiftedKeys(tracks, late, 0.5);
  assert.deepEqual(moved.arm.rotation, [{ t: 0, value: 0 }, { t: 1, value: 10, ease: 'smooth' }, { t: 1.5, value: 20 }]);
  assert.throws(() => shiftedKeys(tracks, late, -0.5), /arm.rotation already has a key at 0 s/);
  assert.deepEqual(withoutPicked(tracks, late), { arm: { rotation: [{ t: 0, value: 0 }] } });
  assert.deepEqual(easedPicked(tracks, late, 'linear').arm.rotation[1], { t: 0.5, value: 10 });

  // Pasted with the first at the time asked, over a key that is there; a scene takes no params.
  const copied = copiedKeys(tracks, late);
  const pasted = pastedKeys(doc, clip('two'), copied, 0.3);
  assert.deepEqual(pasted.tracks, { arm: { rotation: [{ t: 0.3, value: 10, ease: 'smooth' }, { t: 0.8, value: 20 }], x: [{ t: 0.3, value: 3 }] } });
  assert.deepEqual([pasted.pasted.length, pasted.left], [3, ['mood.value']]);
  assert.deepEqual(pastedKeys(doc, clip('one'), copied, 1).left, []);
});
