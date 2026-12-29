// Gestures (decision 22): clips that hold, gestures one at a time over the background, and the smooth curve.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAia } from '../server/aia.js';
import { createStore } from '../server/store.js';
import { spriteTimes } from '../src/core/sprites.js';
import { loadSchema } from '../server/schema.js';
import { newDocument } from '../src/core/document.js';
import { applyOps } from '../src/core/operations.js';
import { evaluate, trackValue } from '../src/core/pose.js';
import { clipsError, holdJumps, mendClips, scaledHold } from '../src/core/clips.js';
import { contractOf } from '../src/core/contract.js';
import { instructionsOf } from '../src/core/component.js';
import { advance, createLive, endGestures, isBusy, isSettled, momentOf, play, shownOf, stop, waitingOf } from '../src/core/live.js';
import { act, createActing, finish, isOver, say } from '../src/core/perform.js';

const schema = loadSchema();
const near = (/** @type {unknown} */ n) => Math.round(Number(n) * 1000) / 1000;
const puppet = (/** @type {string} */ id, /** @type {Record<string, unknown>} */ props) => ({ op: 'create', type: 'clip', id, props: { usage: 'puppet', fade: 0, ...props } });

/** wave plays once (1 s); think holds: in 0.5 s, a round of 1 s, out 0.5 s; idle loops; all move the hand. */
const doc = applyOps(schema, newDocument(), [
  { op: 'create', type: 'vector', id: 'hand' },
  puppet('wave', { tracks: { hand: { x: [{ t: 0, value: 10 }] } } }),
  puppet('think', { duration: 2, loop: 'hold', holdFrom: 0.5, holdTo: 1.5, tracks: { hand: { x: [{ t: 0, value: 0 }, { t: 0.5, value: 50 }, { t: 1, value: 60 }, { t: 1.5, value: 50 }, { t: 2, value: 0 }] } } }),
  puppet('idle', { loop: 'loop', tracks: { hand: { x: [{ t: 0, value: -5 }], y: [{ t: 0, value: 3 }] } } }),
]).document;

/** @typedef {import('../src/core/live.js').Live} Live */
const plays = (/** @type {Live} */ live) => shownOf(live, doc).map((s) => s.clip);
const x = (/** @type {Live} */ live) => near(evaluate(doc, momentOf(live, doc)).hand?.x ?? 0);

test('a hold comes in, goes round until it is stopped, ends its round and goes out', () => {
  const live = createLive();
  play(live, doc, 'think');
  advance(live, doc, 0.25);
  assert.equal(x(live), 25);
  advance(live, doc, 0.75);
  assert.equal(x(live), 60);
  advance(live, doc, 7);
  assert.equal(x(live), 60, 'seven rounds later, the same');
  assert.ok(isSettled(live, doc));
  stop(live, doc, 'think'); // at 8 s: its round ends at 8.5
  assert.ok(shownOf(live, doc)[0].stopping);
  advance(live, doc, 0.5);
  assert.equal(x(live), 50);
  advance(live, doc, 0.25);
  assert.equal(x(live), 25, 'on its way out');
  advance(live, doc, 0.26);
  assert.deepEqual(plays(live), []);
  assert.ok(!isBusy(live));
});

test('stopped while it comes in, a hold still goes round once; two marks at the same time stay still', () => {
  const live = createLive();
  play(live, doc, 'think');
  stop(live, doc, 'think');
  advance(live, doc, 1);
  assert.equal(x(live), 60);
  advance(live, doc, 1.01);
  assert.deepEqual(plays(live), []);
  const still = applyOps(schema, doc, [{ op: 'set', target: 'think', props: { holdFrom: 1, holdTo: 1 } }]).document;
  const other = createLive();
  play(other, still, 'think');
  advance(other, still, 5);
  assert.equal(evaluate(still, momentOf(other, still)).hand.x, 60);
  stop(other, still, 'think');
  advance(other, still, 0.5);
  assert.equal(evaluate(still, momentOf(other, still)).hand.x, 50, 'it goes out at once');
});

test('gestures go one at a time, in order, and each ends; one long step is as the frames', () => {
  const [long, frames] = [createLive(), createLive()];
  for (const live of [long, frames]) for (const id of ['wave', 'think', 'wave']) play(live, doc, id);
  assert.deepEqual(plays(long), ['wave']);
  assert.deepEqual(waitingOf(long), ['think', 'wave']);
  advance(long, doc, 3.5); // wave to 1 s; think, with one round as another waits, to 3 s; wave
  for (let i = 0; i < 350; i++) advance(frames, doc, 0.01);
  for (const live of [long, frames]) {
    assert.deepEqual(plays(live), ['wave']);
    assert.equal(near(shownOf(live, doc)[0].t), 0.5);
    assert.deepEqual(waitingOf(live), []);
  }
  advance(long, doc, 1);
  assert.deepEqual(plays(long), []);
});

test('another gesture lets a hold go; asked for again while it holds, it goes on', () => {
  const live = createLive();
  play(live, doc, 'think');
  advance(live, doc, 1);
  play(live, doc, 'think');
  assert.deepEqual(waitingOf(live), []);
  play(live, doc, 'wave');
  advance(live, doc, 0.75);
  assert.deepEqual([plays(live), x(live)], [['think'], 25], 'it goes out first');
  advance(live, doc, 0.3);
  assert.deepEqual(plays(live), ['wave']);
});

test('stopping a gesture never cuts it nor takes it out of the line; a new script does take the ones that wait', () => {
  const live = createLive();
  for (const id of ['wave', 'think']) play(live, doc, id);
  stop(live, doc, 'wave');
  stop(live, doc, 'think');
  advance(live, doc, 0.9);
  assert.deepEqual(plays(live), ['wave']);
  advance(live, doc, 1);
  assert.deepEqual(plays(live), ['think']);
  advance(live, doc, 1.2);
  assert.deepEqual(plays(live), [], 'one round, as it was stopped before it came');
  for (const id of ['think', 'wave']) play(live, doc, id);
  endGestures(live, doc);
  advance(live, doc, 1.9);
  assert.deepEqual([plays(live), waitingOf(live)], [['think'], []]);
  advance(live, doc, 0.2);
  assert.ok(!isBusy(live));
  // Stopping everything does cut.
  for (const id of ['think', 'wave', 'idle']) play(live, doc, id);
  stop(live, doc);
  advance(live, doc, 0.01);
  assert.ok(!isBusy(live));
});

test('a gesture is over the background, also one started after it, and then the background shows again', () => {
  const live = createLive();
  play(live, doc, 'wave');
  play(live, doc, 'idle');
  advance(live, doc, 0.5);
  const { hand } = evaluate(doc, momentOf(live, doc));
  assert.deepEqual([hand.x, hand.y], [10, 3], 'what only the background moves goes on');
  assert.deepEqual(plays(live), ['idle', 'wave']);
  advance(live, doc, 0.6);
  assert.equal(x(live), -5);
});

test('in a script the voice does not wait for the gestures', () => {
  const acting = createActing();
  say(acting, doc, '{wave} ma {think} ma {think: false} ma');
  finish(acting);
  const live = createLive();
  act(acting, live, doc, 0.9);
  assert.ok(isOver(acting));
  assert.deepEqual([plays(live), waitingOf(live)], [['wave'], ['think']]);
  advance(live, doc, 1);
  assert.deepEqual(plays(live), ['think'], 'turned off while it waited, it still plays');
  advance(live, doc, 1.2);
  assert.deepEqual(plays(live), []);
});

test('a waiting gesture made a pose or deleted is passed over', () => {
  const live = createLive();
  for (const id of ['wave', 'think', 'wave']) play(live, doc, id);
  const changed = applyOps(schema, doc, [{ op: 'delete', target: 'think' }]).document;
  advance(live, changed, 1.5);
  assert.deepEqual(shownOf(live, changed).map((s) => [s.clip, near(s.t)]), [['wave', 0.5]]);
});

test('smooth goes through a key without slowing down, stops where the movement turns, and never goes past a key', () => {
  const keys = (/** @type {[number, number][]} */ list) => list.map(([t, value]) => ({ t, value, ease: /** @type {const} */ ('smooth') }));
  const at = (/** @type {any[]} */ track, /** @type {number} */ t, /** @type {any} */ round = null) => Number(trackValue(track, t, 'number', 0, round));
  const speed = (/** @type {any[]} */ track, /** @type {number} */ t, /** @type {any} */ round = null) => (at(track, t + 1e-4, round) - at(track, t - 1e-4, round)) / 2e-4;
  const track = keys([[0, 0], [1, 10], [2, 30], [3, 0], [4, 0]]);
  for (const k of track) assert.ok(Math.abs(at(track, k.t) - k.value) < 1e-9, 'through each key');
  assert.ok(speed(track, 1) > 5, 'on through the middle one');
  for (const t of [0.0002, 2, 3]) assert.ok(Math.abs(speed(track, t)) < 0.1, `stopped at ${t}`);
  for (let t = 0; t <= 4; t += 0.01) assert.ok(at(track, t) > -1e-9 && at(track, t) < 30 + 1e-9);
  // The speed is the same on both sides of every key.
  for (const t of [1, 2, 3]) assert.ok(Math.abs((at(track, t) - at(track, t - 1e-5)) - (at(track, t + 1e-5) - at(track, t))) / 1e-5 < 0.05);
  // From the setup, with no key at 0; and two keys alone.
  assert.ok(speed(keys([[1, 10], [2, 30]]), 1) > 5);
  assert.equal(at(keys([[0, 0], [1, 10]]), 0.5), 5);
  // A loop that ends as it starts goes on through its ends.
  const loop = keys([[0, 0], [1, 10], [2, -10], [3, 0]]);
  const round = { from: 0, to: 3, leaves: false };
  const [out, back] = [at(loop, 1e-4, round) / 1e-4, -at(loop, 3 - 1e-4, round) / 1e-4];
  assert.ok(out > 5 && Math.abs(out - back) < 0.05, `${out} ${back}`);
  // Colors go channel by channel; what is discrete changes at its key.
  assert.equal(trackValue([{ t: 0, value: '#000000', ease: 'smooth' }, { t: 1, value: '#ff0080' }], 0.5, 'color', null), '#800040');
  assert.equal(trackValue([{ t: 0, value: 'a', ease: 'smooth' }, { t: 1, value: 'b' }], 0.9, 'discrete', null), 'a');
});

test('a smooth hold has one speed at its marks, coming in, going round and going out', () => {
  const track = [[0, 0], [0.5, 50], [0.8, 60], [1.2, 40], [1.5, 50], [2, 100]].map(([t, value]) => ({ t, value, ease: /** @type {const} */ ('smooth') }));
  const round = { from: 0.5, to: 1.5, leaves: true };
  const at = (/** @type {number} */ t) => Number(trackValue(track, t, 'number', 0, round));
  const e = 1e-5;
  const speeds = [(at(0.5) - at(0.5 - e)) / e, (at(0.5 + e) - at(0.5)) / e, (at(1.5) - at(1.5 - e)) / e, (at(1.5 + e) - at(1.5)) / e];
  for (const v of speeds) assert.ok(v > 10 && Math.abs(v - speeds[0]) < 0.1, String(speeds));
});

test('a hold keeps its marks in order inside it, and only a puppet clip holds', () => {
  const set = (/** @type {Record<string, unknown>} */ props) => clipsError({ ...doc, objects: doc.objects.map((o) => (o.id === 'think' ? { ...o, ...props } : o)) });
  assert.equal(set({}), null);
  assert.match(String(set({ holdFrom: 1.8 })), /ends \(1.5 s\) before it starts/);
  assert.match(String(set({ holdTo: 3 })), /past the clip's end/);
  assert.match(String(set({ usage: 'scene' })), /only a puppet clip holds/);
  const scene = { ...doc, objects: doc.objects.map((o) => (o.id === 'think' ? { ...o, usage: 'scene' } : o)) };
  assert.deepEqual(mendClips(doc, scene, []), [{ op: 'set', target: 'think', props: { loop: 'once' } }]);
  const think = /** @type {any} */ (doc.objects.find((o) => o.id === 'think'));
  assert.deepEqual(scaledHold(think, 2), { holdFrom: 1, holdTo: 3 });
  assert.deepEqual(holdJumps(doc, think), []);
  assert.deepEqual(holdJumps(doc, { ...think, holdFrom: 0.25 }), ['hand.x']);
});

test('the contract and the instructions say which are gestures and how long', () => {
  const contract = contractOf(doc);
  assert.deepEqual([contract.wave.type, contract.think.type, contract.idle.type], ['action', 'hold', 'switch']);
  assert.equal(/** @type {any} */ (contract.think).seconds, 2);
  const text = instructionsOf('Pip', contract);
  assert.match(text, /\{wave\}: a gesture, 1 s\./);
  assert.match(text, /\{think\}: a gesture that stays until \{think: false\}.*at least 2 s/);
  assert.match(text, /one at a time/);
  assert.match(text, /with the ones of \{idle\} that/, 'a hold is not the background');
});

test('aia: a clip that holds, its marks, its length stretched, and the moments of its gestures', async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-gestures-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const aia = createAia({ store: createStore({ folder, schema }), schema });
  const ok = async (/** @type {string} */ line) => {
    const result = await aia.run(line);
    assert.ok(result.ok, result.text);
    return result.text;
  };
  const no = async (/** @type {string} */ line) => {
    const result = await aia.run(line);
    assert.ok(!result.ok, `it was not refused: ${line}`);
    return result.text;
  };
  await ok('new Pip');
  await ok('ops pip [{"op":"create","type":"vector","id":"hand"}]');
  assert.match(await no('clip pip think --loop hold'), /--hold 0.4,1.6/);
  assert.match(await no('clip pip think --loop once --hold 0.4,1'), /does not go with --loop once/);
  assert.match(await no('clip pip think --hold 0.4'), /where the round starts and ends/);
  await ok('key pip think --at 0.5 hand.x=50 --ease smooth --puppet');
  await ok('key pip think --at 1.5 hand.x=60 --ease smooth');
  await ok('key pip think --at 2 --setup');
  assert.match(await ok('clip pip think --hold 0.5,1.5'), /hold from 0.5 to 1.5 s[\s\S]*Its round jumps: hand.x is not the same at both marks/);
  await ok('key pip think --at 1.5 hand.x=50 --ease smooth');
  assert.doesNotMatch(await ok('clip pip think'), /jumps/);
  assert.match(await ok('clip pip think --duration 4 --stretch'), /hold from 1 to 3 s/);
  await ok('undo pip');
  assert.match(await no('clip pip think --hold 1.5,0.5'), /before it starts/);
  await ok('key pip wave --at 0.5 hand.y=20 --puppet');
  await ok('clip pip wave --duration 1');
  const live = await ok('render pip --live "0 play think; 3.2 play wave" --times 3,3.3,4.2');
  assert.match(live, /at 3 s: think 100 % \(1\/2 s\)/);
  assert.match(live, /think \d+ % ending its round .*wave waiting its turn/);
  assert.match(live, /at 4.2 s: wave/);
  assert.match(await ok('render pip --say "{wave} ma {think} ma {think: false}"'), /waited for the one before: think 0\.\d+ s after/);
});

test('a hold is drawn as a sprite once, straight through', () => {
  const clip = (/** @type {string} */ loop) => /** @type {any} */ ({ id: 'c', type: 'clip', usage: 'puppet', duration: 1, loop, holdFrom: 0.25, holdTo: 0.75 });
  assert.deepEqual(spriteTimes(clip('hold'), 4), spriteTimes(clip('once'), 4));
});

test('a hold with no way out keyed still goes out with its fade, and the contract counts it', () => {
  for (const props of [{ duration: 1, holdFrom: 1, holdTo: 1 }, { duration: 1.6, holdFrom: 0.4 }]) {
    const still = applyOps(schema, newDocument(), [
      { op: 'create', type: 'vector', id: 'hand' },
      puppet('think', { fade: 0.2, loop: 'hold', ...props, tracks: { hand: { x: [{ t: 0, value: 50 }] } } }),
    ]).document;
    const live = createLive();
    const at = () => Number(evaluate(still, momentOf(live, still)).hand?.x ?? 0);
    play(live, still, 'think');
    advance(live, still, 2.75);
    stop(live, still, 'think');
    let was = at();
    assert.equal(was, 50);
    let steps = 0;
    for (; isBusy(live) && steps < 200; steps++) {
      advance(live, still, 0.01);
      assert.ok(was - at() < 5, `from ${was} to ${at()}`);
      was = at();
    }
    assert.ok(steps < 200);
    assert.equal(/** @type {any} */ (contractOf(still).think).seconds, props.duration + 0.2);
  }
});

test('a clip made a hold while it plays and another waits is let go; stopping all does not end its round', () => {
  const live = createLive();
  play(live, doc, 'wave');
  play(live, doc, 'think');
  const changed = applyOps(schema, doc, [{ op: 'set', target: 'wave', props: { loop: 'hold', holdFrom: 0.5, holdTo: 0.8 } }]).document;
  for (let i = 0; i < 150; i++) advance(live, changed, 0.01);
  assert.deepEqual(plays(live), ['think']);
  stop(live, changed, 'think');
  assert.ok(shownOf(live, changed)[0].rounding);
  stop(live, changed);
  assert.ok(!shownOf(live, changed)[0]?.rounding);
});
