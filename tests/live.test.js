// The live layer (decision 16): puppet clips stacked with fades, params from outside, one evaluator.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSchema } from '../server/schema.js';
import { newDocument } from '../src/core/document.js';
import { applyOps } from '../src/core/operations.js';
import { evaluate, paramsAt } from '../src/core/pose.js';
import { FADE, advance, createLive, momentOf, play, playError, set, shownOf, stop } from '../src/core/live.js';

const schema = loadSchema();
const near = (/** @type {unknown} */ n) => Math.round(Number(n) * 1000) / 1000;

/** An arm and a mouth; idle and talk loop, wave and blink play once; a viseme param with a pose. */
const doc = applyOps(schema, newDocument(), [
  { op: 'create', type: 'skeleton', id: 'arm' },
  { op: 'create', type: 'bone', id: 'upper', parent: 'arm', props: { x: 100, y: 100, length: 100 } },
  { op: 'create', type: 'bone', id: 'lower', parent: 'upper', props: { x: 100, length: 100 } },
  { op: 'create', type: 'switch', id: 'mouth' },
  { op: 'create', type: 'vector', id: 'mouth_rest', parent: 'mouth' },
  { op: 'create', type: 'vector', id: 'mouth_o', parent: 'mouth' },
  { op: 'create', type: 'clip', id: 'say_o', props: { usage: 'pose', tracks: { mouth: { active: [{ t: 1, value: 'mouth_o' }] } } } },
  { op: 'create', type: 'param', id: 'viseme', props: { kind: 'enum', options: ['rest', 'o'], stops: [{ at: 'o', pose: 'say_o' }] } },
  { op: 'create', type: 'clip', id: 'idle', props: { usage: 'puppet', loop: 'loop', tracks: { upper: { rotation: [{ t: 0, value: 10 }, { t: 1, value: 10 }] } } } },
  { op: 'create', type: 'clip', id: 'wave', props: { usage: 'puppet', duration: 1, tracks: { upper: { rotation: [{ t: 0, value: 90 }] }, lower: { rotation: [{ t: 0, value: 30 }] } } } },
  { op: 'create', type: 'clip', id: 'talk', props: { usage: 'puppet', loop: 'loop', fade: 0, tracks: { viseme: { value: [{ t: 0, value: 'o', ease: 'step' }, { t: 0.5, value: 'rest', ease: 'step' }] } } } },
  { op: 'create', type: 'clip', id: 'scene', props: { tracks: { upper: { rotation: [{ t: 1, value: 5 }] } } } },
]).document;

test('a clip under half its weight leaves a switch to what is below, a pose included', () => {
  const shown = applyOps(schema, doc, [{ op: 'create', type: 'clip', id: 'shut', props: { usage: 'puppet', loop: 'loop', fade: 0.4, tracks: { mouth: { active: [{ t: 0, value: 'mouth_rest' }] } } } }]).document;
  const live = createLive();
  set(live, { viseme: 'o' });
  assert.equal(evaluate(shown, momentOf(live, shown)).mouth.active, 'mouth_o', 'the pose shows');
  play(live, shown, 'shut');
  advance(live, shown, 0.05);
  assert.equal(evaluate(shown, momentOf(live, shown)).mouth.active, 'mouth_o', 'coming in, under half: still the pose');
  advance(live, shown, 0.3);
  assert.equal(evaluate(shown, momentOf(live, shown)).mouth.active, 'mouth_rest', 'over half: the clip');
});

test('the fade a clip has when it has none is the schema’s', () => {
  assert.equal(schema.get('clip')?.properties.fade.default, FADE);
});

test('a clip comes in with its fade, holds, and goes out when stopped', () => {
  const live = createLive();
  play(live, doc, 'idle');
  advance(live, doc, FADE / 2);
  assert.equal(near(evaluate(doc, momentOf(live, doc)).upper.rotation), 5, 'half way in: half its value');
  advance(live, doc, FADE);
  assert.equal(evaluate(doc, momentOf(live, doc)).upper.rotation, 10);
  assert.equal(near(shownOf(live, doc)[0].progress), near((FADE * 1.5) % 1), 'a loop’s progress goes round');
  stop(live, doc, 'idle');
  advance(live, doc, FADE / 2);
  assert.equal(near(evaluate(doc, momentOf(live, doc)).upper.rotation), 5);
  assert.ok(shownOf(live, doc)[0].stopping);
  advance(live, doc, FADE);
  assert.deepEqual(shownOf(live, doc), [], 'gone when faded out');
  assert.deepEqual(evaluate(doc, momentOf(live, doc)), {});
});

test('clips stack: each changes what it keys, the later one wins where both key, a once clip leaves by itself', () => {
  const live = createLive();
  play(live, doc, 'idle');
  play(live, doc, 'talk');
  advance(live, doc, 1);
  play(live, doc, 'wave');
  advance(live, doc, 0.5);
  const values = evaluate(doc, momentOf(live, doc));
  assert.equal(values.upper.rotation, 90, 'wave over idle on the upper arm');
  assert.equal(values.lower.rotation, 30);
  assert.deepEqual(shownOf(live, doc).map((s) => s.clip), ['idle', 'talk', 'wave']);
  advance(live, doc, 0.6);
  assert.deepEqual(shownOf(live, doc).map((s) => s.clip), ['idle', 'talk'], 'wave ended and left');
  assert.equal(evaluate(doc, momentOf(live, doc)).upper.rotation, 10, 'idle shows again');
  // Starting idle again puts it on top and keeps its weight (no jump).
  play(live, doc, 'idle');
  assert.equal(shownOf(live, doc).at(-1)?.weight, 1);
  stop(live, doc);
  advance(live, doc, FADE);
  assert.deepEqual(shownOf(live, doc), [], 'stop with no clip stops them all');
});

test('a clip that keys a param wins over the app’s value by its weight, and the poses blend once', () => {
  const live = createLive();
  set(live, { viseme: 'rest' });
  play(live, doc, 'talk');
  advance(live, doc, 0.1);
  assert.equal(paramsAt(doc, momentOf(live, doc)).viseme, 'o', 'fade 0: talk at once');
  assert.equal(evaluate(doc, momentOf(live, doc)).mouth.active, 'mouth_o');
  advance(live, doc, 0.5);
  assert.equal(paramsAt(doc, momentOf(live, doc)).viseme, 'rest');
  stop(live, doc, 'talk');
  set(live, { viseme: 'o' });
  advance(live, doc, 0.01);
  assert.equal(paramsAt(doc, momentOf(live, doc)).viseme, 'o', 'the app’s value when talk is gone');
  set(live, { viseme: undefined });
  assert.equal(paramsAt(doc, momentOf(live, doc)).viseme, 'rest', 'undefined: back to its rest');
});

test('live plays puppet clips only, and drops what the document no longer has', () => {
  assert.match(String(playError(doc, 'scene')), /is a scene/);
  assert.match(String(playError(doc, 'say_o')), /is a pose/);
  assert.match(String(playError(doc, 'nope')), /no clip "nope"/);
  assert.throws(() => play(createLive(), doc, 'scene'), /scene/);
  const live = createLive();
  play(live, doc, 'idle');
  const without = applyOps(schema, doc, [{ op: 'delete', target: 'idle' }]).document;
  advance(live, without, 0.1);
  assert.deepEqual(shownOf(live, without), []);
});
