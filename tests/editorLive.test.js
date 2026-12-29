// The editor's ▶ Live (src/editor/state.js) with the API answered here: what starts from zero, and what it leaves.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSchema } from '../server/schema.js';
import { newDocument } from '../src/core/document.js';
import { applyOps } from '../src/core/operations.js';
import { createDocument, liveClick, livePlaying, liveSay, liveScript, liveTick, liveWaiting, open, setLive, setMode, setParam, state } from '../src/editor/state.js';

const doc = applyOps(loadSchema(), newDocument(), [
  { op: 'create', type: 'param', id: 'mouth', props: { kind: 'lipsync', options: ['rest', 'a'] } },
  { op: 'create', type: 'param', id: 'mood', props: { kind: 'enum', options: ['neutral', 'happy'] } },
  { op: 'create', type: 'clip', id: 'breathe', props: { usage: 'puppet', loop: 'loop' } },
  { op: 'create', type: 'clip', id: 'wave', props: { usage: 'puppet', fade: 0 } },
  { op: 'create', type: 'clip', id: 'think', props: { usage: 'puppet', fade: 0, duration: 2, loop: 'hold', holdFrom: 0.5, holdTo: 1.5 } },
]).document;

/** @param {number} seconds */
const run = (seconds) => {
  for (let i = 0; i < seconds * 60; i++) liveTick(1 / 60);
};

test('Live: a script always starts from zero, and leaving puts the params back', async () => {
  globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ _path, /** @type {any} */ options) =>
    new Response(JSON.stringify({ id: options?.method === 'POST' ? 'new' : undefined, document: options?.method === 'POST' ? newDocument() : doc, canUndo: false, canRedo: false })));
  await open('one');
  state.mode = 'puppet';
  setParam('mood', 'neutral');
  setLive(true);
  assert.deepEqual(livePlaying(), []);

  liveSay('{breathe} ma {mood: happy} ma');
  run(3);
  assert.equal(liveScript()?.over, true);
  assert.deepEqual([state.params.mood, livePlaying().map((s) => s.clip)], ['happy', ['breathe']], 'what the script left stays');
  liveSay('ma ma');
  assert.deepEqual([state.params, livePlaying()], [{}, []], 'the next one starts from zero');

  // By hand and by script never mix.
  liveClick('breathe');
  assert.equal(liveScript(), null);
  assert.deepEqual(livePlaying().map((s) => s.clip), ['breathe']);

  // Gestures wait their turn; a click on a hold that is on lets it go.
  liveClick('wave');
  liveClick('think');
  assert.deepEqual([livePlaying().map((s) => s.clip), liveWaiting()], [['breathe', 'wave'], ['think']]);
  run(6);
  assert.deepEqual([livePlaying().map((s) => s.clip), liveWaiting()], [['breathe', 'think'], []]);
  liveClick('think');
  run(2);
  assert.deepEqual(livePlaying().map((s) => s.clip), ['breathe']);

  setLive(false);
  assert.deepEqual(state.params, { mood: 'neutral' }, 'as it was in Edit');
  // Out of Live by another mode, too.
  setLive(true);
  liveSay('{mood: happy} ma');
  liveTick(1);
  await setMode('design');
  assert.deepEqual([state.live, state.params], [false, { mood: 'neutral' }]);
  await setMode('puppet');

  // A new document comes with nothing of the last one.
  setLive(true);
  liveSay('ma ma ma');
  await createDocument({});
  assert.deepEqual([state.active, state.live, liveScript(), state.params], ['new', false, null, {}]);
});
