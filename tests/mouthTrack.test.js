// The mouths of what is said: long enough to be read, the lips always seen, shut in silence, never after the sound.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHORTEST, mouthAt, mouthTrack, quietOf } from '../src/core/mouthTrack.js';
import { createLive, momentOf, stepOf } from '../src/core/live.js';
import { act, createActing, finish, isOver, say } from '../src/core/perform.js';
import { loadSchema } from '../server/schema.js';
import { newDocument } from '../src/core/document.js';
import { applyOps } from '../src/core/operations.js';

/** @typedef {import('../src/core/mouthTrack.js').Cue} Cue */

const doc = applyOps(loadSchema(), newDocument(), [{ op: 'create', type: 'param', id: 'viseme', props: { kind: 'lipsync', options: ['rest', 'a', 'mbp'] } }]).document;

/** @param {string} letters each with its ms: "m25 a90" @returns {{ cues: Cue[], end: number }} */
function said(letters) {
  let t = 0;
  const cues = letters.split(' ').map((w) => {
    const cue = { t: t / 1000, letter: w[0] === '_' ? '' : w[0], shape: w[0] === '_' ? 'rest' : /[mbp]/.test(w[0]) ? 'mbp' : w[0] };
    t += Number(w.slice(1));
    return cue;
  });
  return { cues, end: t / 1000 };
}

/** @param {import('../src/core/mouthTrack.js').Shown[]} track */
const line = (track) => track.map((s) => `${s.shape} ${Math.round(s.from * 1000)}-${Math.round(s.to * 1000)}`).join(', ');

test('a short letter begins before, in the time the mouth before it can spare, or is left out', () => {
  const show = (/** @type {string} */ text) => {
    const { cues, end } = said(text);
    return line(mouthTrack(cues, end, 'rest'));
  };
  assert.equal(show('a200 m25 a200'), 'a 0-155, mbp 155-225, a 225-425');
  assert.equal(show('a200 t40 a200'), 'a 0-170, t 170-240, a 240-440');
  // No time for all: the lips stay, and the next begins at once.
  assert.equal(show('a80 t30 e100'), 'a 0-80, e 80-210');
  assert.equal(show('a80 m30 e100'), 'mbp 0-110, e 110-210');
  assert.equal(show('m20 a150'), 'mbp 0-70, a 70-170', 'nothing before it to begin in');
});

test('whatever the letters: no mouth too short, the m, b and p seen, and none after its sound', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 400; n++) {
    const letters = Array.from({ length: 2 + Math.floor(random() * 30) }, () => `${'aeoumbptslf_'[Math.floor(random() * 12)]}${10 + Math.floor(random() * 120)}`);
    const { cues, end } = said(letters.join(' '));
    const track = mouthTrack(cues, end, 'rest');
    assert.equal(track[0].from, 0);
    assert.ok(Math.abs(/** @type {any} */ (track.at(-1)).to - end) < 1e-9);
    track.forEach((s, i) => {
      if (i) assert.ok(Math.abs(s.from - track[i - 1].to) < 1e-9, 'one after another');
      if (track.length > 1 && end > 0.2) assert.ok(s.to - s.from >= SHORTEST - 1e-6 || i === track.length - 1, `${letters.join(' ')} → ${line(track)}`);
    });
    cues.forEach((cue) => {
      if (cue.shape !== 'mbp') return;
      const shown = track.find((s) => s.shape === 'mbp' && s.from <= Math.max(cue.t, SHORTEST) + 1e-6 && s.to > cue.t - 1e-6);
      // Left out only where the mouth had just shut twice, and has to open.
      const crowded = track.some((s) => s.shape === 'mbp' && s.to <= cue.t + 1e-6 && s.to > cue.t - 2 * SHORTEST);
      assert.ok(shown || crowded, `${cue.t}: ${letters.join(' ')} → ${line(track)}`);
    });
  }
});

test('the mouth opens between two lips: "Hubo bombones" is not one long shut mouth, nor a text said very fast', () => {
  const hubo = said('u120 b50 o80 b50 o80 m25 b25 o80 n50 e60');
  assert.match(line(mouthTrack(hubo.cues, hubo.end, 'rest')), /^u 0-100, mbp 100-170, o 170-240, mbp 240-310, o 310-380, mbp 380-450, /);
  const fast = said(Array.from({ length: 60 }, (_, i) => `${'mao'[i % 3]}24`).join(' '));
  const shut = mouthTrack(fast.cues, fast.end, 'rest').filter((s) => s.shape === 'mbp');
  assert.ok(shut.length > 5 && shut.every((s) => s.to - s.from < 0.25), line(shut));
});

test('a silence shuts the mouth, also inside a long last vowel; the one before a t does not', () => {
  const { cues, end } = said('a400 t80 a300');
  assert.equal(line(mouthTrack(cues, end, 'rest', [[0.15, 0.4], [0.41, 0.48]])), 'a 0-150, rest 150-400, t 400-480, a 480-780');
  const wav = Float32Array.from({ length: 24000 }, (_, i) => (i < 6000 || (i > 12000 && i < 18000) ? 0.2 * Math.sin(i / 10) : 0.0005));
  assert.deepEqual(quietOf(wav, 24000).map((q) => q.map((t) => Math.round(t * 100) / 100)), [[0.25, 0.5], [0.75, 1]]);
  assert.deepEqual(quietOf(new Float32Array(2400), 24000), [[0, 0.1]]);
  assert.equal(mouthAt(mouthTrack([], 1, 'rest'), 0.5)?.shape, 'rest');
  assert.equal(mouthAt(mouthTrack([], 1, 'rest'), 1), undefined);
});

test('a text read fast keeps its lips, in seconds and not in frames', () => {
  // Three times as fast: each letter is 24 ms.
  const acting = createActing({ duration: 'ama ama ama'.length / 14 / 3 });
  say(acting, doc, 'ama ama ama');
  finish(acting);
  const live = createLive();
  /** @type {{ shape: string, seconds: number }[]} */
  const runs = [];
  for (let i = 0; i < 1000 && live.now < 0.26; i++) {
    act(acting, live, doc, 0.001);
    const v = /** @type {any} */ (momentOf(live, doc).params?.viseme ?? 'rest');
    const shape = typeof v === 'string' ? v : Object.entries(/** @type {Record<string, number>} */ (v.mix)).sort((a, b) => b[1] - a[1])[0][0];
    if (runs.at(-1)?.shape === shape) /** @type {any} */ (runs.at(-1)).seconds += 0.001;
    else runs.push({ shape, seconds: 0.001 });
  }
  assert.ok(runs.some((r) => r.shape === 'mbp'), JSON.stringify(runs));
  assert.ok(runs.slice(1, -1).every((r) => r.seconds > SHORTEST - 0.003), JSON.stringify(runs));
});

test('a {wait} after a word shuts the mouth as the word ends', () => {
  const acting = createActing();
  say(acting, doc, 'ma{wait: 1}');
  finish(acting);
  const live = createLive();
  act(acting, live, doc, 2 / 14 + 0.01);
  assert.equal(live.params.viseme, 'rest');
});

test('a slow page: with a voice the live layer goes as far as the time that passed, without one it does not jump', () => {
  assert.deepEqual([stepOf(0.3, true), stepOf(0.3, false), stepOf(0.016, false)], [0.3, 0.1, 0.016]);
});

test('it is shut when the script is over, whatever its length and the frames', () => {
  for (let ms = 300; ms < 1500; ms += 50) {
    const acting = createActing({ duration: ms / 1000 });
    say(acting, doc, 'Hola');
    finish(acting);
    const live = createLive();
    for (let i = 0; !isOver(acting) && i < 1000; i++) act(acting, live, doc, 1 / 60);
    assert.equal(live.params.viseme, 'rest', `${ms} ms`);
  }
});

test('with a voice: a number before a {wait} moves the mouth, and the next piece does not start in this one', () => {
  const acting = createActing({ led: true });
  say(acting, doc, '7{wait: 1}a');
  finish(acting);
  acting.held = false;
  const letters = /** @type {[number, number][]} */ ([[0, 0], [0.1, 0.25], [0.2, 0.5], [0.3, 0.75], [0.4, Infinity]]);
  const seen = [0.05, 0.15, 0.25, 0.35, 0.45].map((at) => {
    acting.heard = { letters, quiet: [], noises: [], seconds: 0.5, at };
    act(acting, createLive(), doc, 0);
    return acting.mouth;
  });
  assert.deepEqual(seen, ['a', 'a', 'a', 'a', 'rest']);
});

test('an m and a p drawn apart are both seen', () => {
  const cues = [{ t: 0, shape: 'a', letter: 'a' }, { t: 0.2, shape: 'm', letter: 'm' }, { t: 0.3, shape: 'bp', letter: 'b' }, { t: 0.4, shape: 'a', letter: 'a' }];
  assert.equal(line(mouthTrack(cues, 0.6, 'rest')), 'a 0-200, m 200-300, bp 300-400, a 400-600');
});
