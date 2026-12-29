// Drawings per second (decision 28): everything changes together 15 or 12 times a second, and no key falls between two.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAia } from '../server/aia.js';
import { loadSchema } from '../server/schema.js';
import { newDocument } from '../src/core/document.js';
import { drawingAt, drawingsOf, framesNote, nearestDrawing, nextDrawing, stillAt, unseenKeys } from '../src/core/drawings.js';
import { videoPlan } from '../src/core/film.js';
import { advance, createLive, frame, isBusy, momentOf, play, set, steadyRandom, stop } from '../src/core/live.js';
import { applyOps } from '../src/core/operations.js';
import { act, createActing, finish, isOver, say } from '../src/core/perform.js';
import { evaluate } from '../src/core/pose.js';
import { spriteTimes } from '../src/core/sprites.js';
import { createPlayer } from '../src/runtime/player.js';

/** @typedef {import('../src/core/document.js').Doc} Doc */

const schema = loadSchema();
const EVERY = 'every-frame';
const RATES = [15, 12];

/** @param {{ t: number, value: unknown, ease?: string }[]} keys */
const turn = (keys) => ({ arm: { rotation: keys } });
/** @param {string} id @param {Record<string, unknown>} props */
const clip = (id, props) => ({ op: 'create', type: 'clip', id, props: { usage: 'puppet', fade: 0, ...props } });

const base = applyOps(schema, newDocument(), [
  { op: 'create', type: 'group', id: 'arm' },
  { op: 'create', type: 'group', id: 'lid' },
  { op: 'create', type: 'switch', id: 'mouth' },
  ...['rest', 'a', 'mbp'].map((id) => ({ op: 'create', type: 'vector', id: `mouth_${id}`, parent: 'mouth' })),
  ...['a', 'mbp'].map((id) => ({ op: 'create', type: 'clip', id: `say_${id}`, props: { usage: 'pose', tracks: { mouth: { active: [{ t: 1, value: `mouth_${id}` }] } } } })),
  { op: 'create', type: 'param', id: 'viseme', props: { kind: 'lipsync', options: ['rest', 'a', 'mbp'], stops: [{ at: 'a', pose: 'say_a' }, { at: 'mbp', pose: 'say_mbp' }] } },
  clip('blink', { duration: 0.12, loop: 'now-and-then', tracks: { lid: { y: [{ t: 0, value: 0 }, { t: 0.06, value: 10 }, { t: 0.12, value: 0 }] } } }),
  clip('wave', { duration: 0.77, fade: 0.1, tracks: turn([{ t: 0, value: 0, ease: 'smooth' }, { t: 0.21, value: -8, ease: 'smooth' }, { t: 0.4, value: 30, ease: 'smooth' }, { t: 0.77, value: 0 }]) }),
  clip('sway', { duration: 1.03, loop: 'loop', tracks: turn([{ t: 0, value: 0, ease: 'smooth' }, { t: 0.5, value: 20, ease: 'smooth' }, { t: 1.03, value: 0 }]) }),
  clip('swing', { duration: 0.53, loop: 'pingpong', tracks: turn([{ t: 0, value: 0 }, { t: 0.53, value: 20 }]) }),
  clip('think', { duration: 1.6, loop: 'hold', holdFrom: 0.4, holdTo: 1.13, tracks: turn([{ t: 0, value: 0 }, { t: 0.4, value: 10, ease: 'smooth' }, { t: 0.77, value: 14, ease: 'smooth' }, { t: 1.13, value: 10 }, { t: 1.6, value: 0 }]) }),
  clip('stay', { duration: 1, loop: 'hold', holdFrom: 0.49, holdTo: 0.49, tracks: turn([{ t: 0, value: 0 }, { t: 0.49, value: 10 }, { t: 1, value: 0 }]) }),
  { op: 'create', type: 'clip', id: 'intro', props: { duration: 1.04, tracks: turn([{ t: 0, value: 0 }, { t: 0.5, value: 50 }, { t: 1.04, value: 7 }]) } },
]).document;

/** @param {number | string} n @returns {Doc} */
const at = (n) => ({ ...base, meta: { ...base.meta, drawingsPerSecond: String(n) } });
/** @param {Doc} doc @param {string} id @param {number} t */
const arm = (doc, id, t) => Number(evaluate(doc, { clip: id, t }).arm?.rotation ?? 0);
const near = (/** @type {unknown} */ n) => Math.round(Number(n) * 1e6) / 1e6;

test('the drawings: the one that is seen, the nearest and the next, with no float noise', () => {
  assert.equal(drawingsOf(base), 0);
  assert.equal(drawingsOf(at(EVERY)), 0);
  for (const n of RATES) {
    assert.equal(drawingsOf(at(n)), n);
    for (let k = 0; k < 3000; k++) for (const of of [drawingAt, nearestDrawing, nextDrawing]) assert.equal(Math.round(of(k / n, n) * n), k);
  }
  assert.equal(near(nearestDrawing(0.06, 15)), near(1 / 15));
});

test('on every frame, all is as it was', () => {
  for (const id of ['wave', 'sway', 'swing', 'think', 'intro']) for (let t = 0; t < 3; t += 0.013) assert.deepEqual(evaluate(at(EVERY), { clip: id, t }), evaluate(base, { clip: id, t }));
});

test('it holds still until the next drawing, and exact is the very moment', () => {
  for (const n of RATES) {
    for (const id of ['wave', 'sway', 'swing', 'intro']) {
      for (let k = 0; k < 11; k++) {
        const first = arm(at(n), id, k / n);
        for (const part of [0.3, 0.6, 0.99]) if ((k + part) / n < 0.76) assert.equal(arm(at(n), id, (k + part) / n), first, `${id} ${n} ${k}`);
      }
      assert.deepEqual(evaluate(at(n), { clip: id, t: 0.31, exact: true }), evaluate(base, { clip: id, t: 0.31 }));
    }
  }
});

test('a blink shuts whole, and a gesture ends at its last key', () => {
  for (const n of RATES) {
    const doc = at(n);
    const lids = [0, 1, 2].map((k) => evaluate(doc, { clip: 'blink', t: k / n }).lid.y);
    assert.deepEqual(lids, [0, 10, 0]);
    assert.equal(arm(doc, 'intro', 1.04), 7);
    assert.equal(arm(doc, 'intro', 5), 7);
  }
});

test('the rounds of a loop keep its pace, reach each key and do not jump', () => {
  for (const n of RATES) {
    const doc = at(n);
    for (const [id, round, top] of /** @type {[string, number, number][]} */ ([['sway', 1.03, 20], ['swing', 1.06, 20]])) {
      const seen = Array.from({ length: Math.ceil(round * n * 200) }, (_, k) => arm(doc, id, k / n));
      const [fastest] = [Math.max(...seen.slice(1).map((v, i) => Math.abs(v - seen[i])))];
      assert.ok(fastest < (top / round) * 2 * 2.2 / n, `${id} at ${n}: ${fastest}`);
      for (let r = 1; r < 199; r++) {
        const [start, middle] = [Math.floor(r * round * n + 0.5 + 1e-6), Math.floor((r * round + (id === 'sway' ? 0.5 : 0.53)) * n + 0.5 + 1e-6)];
        assert.equal(near(seen[start]), 0, `${id} at ${n}, round ${r} starts`);
        assert.equal(near(seen[middle]), top, `${id} at ${n}, round ${r} in its middle`);
        // One drawing alone at each end: none is said twice.
        assert.ok(near(seen[start + 1]) !== 0 && near(seen[middle + 1]) !== top);
      }
    }
  }
});

/** What the live layer shows at each new drawing. @param {Doc} doc @param {number} dt @param {number} seconds @param {(live: import('../src/core/live.js').Live, t: number) => void} app */
function drawnLive(doc, dt, seconds, app) {
  const live = createLive(steadyRandom());
  /** @type {{ at: number, arm: number, lid: number }[]} */
  const seen = [];
  for (let i = 0; i * dt < seconds; i++) {
    app(live, i * dt);
    if (!frame(live, doc, i ? dt : 0, (s) => advance(live, doc, s))) continue;
    const values = evaluate(doc, momentOf(live, doc));
    seen.push({ at: live.drawn?.at ?? NaN, arm: near(values.arm?.rotation ?? 0), lid: near(values.lid?.y ?? 0) });
  }
  return seen;
}

test('live, a gesture goes through the same drawings whenever it starts, the ones of its clip', () => {
  for (const n of RATES) {
    const doc = at(n);
    /** @type {string | null} */
    let first = null;
    for (const start of [0, 0.01, 0.05, 0.0667, 0.31, 1.234]) {
      let played = false;
      const seen = drawnLive(doc, 1 / 60, start + 1.2, (live, t) => {
        if (played || t < start) return;
        played = true;
        play(live, doc, 'think');
        play(live, doc, 'wave');
        live.playing = live.playing.filter((p) => p.clip !== 'think');
        live.queue = [];
        play(live, doc, 'wave');
      });
      const moves = JSON.stringify(seen.map((s) => s.arm).filter((v, i, all) => v !== 0 || (i > 0 && all[i - 1] !== 0)));
      first ??= moves;
      assert.equal(moves, first, `${n}, from ${start}`);
    }
  }
});

test('live, the drawings are the same however fast the page goes, and it stops when nothing moves', () => {
  for (const n of RATES) {
    const doc = at(n);
    const app = () => {
      let step = 0;
      return (/** @type {import('../src/core/live.js').Live} */ live, /** @type {number} */ t) => {
        if (step === 0) play(live, doc, 'blink'), step++;
        if (step === 1 && t >= 1 - 1e-9) play(live, doc, 'wave'), step++;
        if (step === 2 && t >= 2 - 1e-9) stop(live, doc, 'blink'), step++;
      };
    };
    const [slow, fast] = [1 / 30, 1 / 240].map((dt) => new Map(drawnLive(doc, dt, 12, app()).map((s) => [s.at, JSON.stringify(s)])));
    for (const [k, s] of slow) if (fast.has(k)) assert.equal(s, fast.get(k), `${n}, drawing ${k}`);
    assert.ok(Math.abs(slow.size - fast.size) <= 2, `${slow.size} and ${fast.size}`);
  }
  const doc = at(15);
  const live = createLive();
  frame(live, doc, 0, (s) => advance(live, doc, s));
  play(live, doc, 'wave');
  let i = 0;
  while (isBusy(live) && i++ < 600) frame(live, doc, 1 / 60, (s) => advance(live, doc, s));
  assert.ok(i > 45 && i < 60, `${i} frames`);
  assert.equal(evaluate(doc, momentOf(live, doc)).arm?.rotation, undefined, 'the last drawing is the rest');
  // What the app sets shows in the next drawing, not before.
  set(live, { viseme: 'a' });
  assert.equal(evaluate(doc, momentOf(live, doc)).mouth?.active, undefined);
  assert.ok(isBusy(live));
  while (isBusy(live)) frame(live, doc, 1 / 60, (s) => advance(live, doc, s));
  assert.equal(evaluate(doc, momentOf(live, doc)).mouth.active, 'mouth_a');
});

test('each blink of a long while shuts whole', () => {
  for (const n of RATES) {
    const doc = at(n);
    const lids = drawnLive(doc, 1 / 60, 300, (live, t) => t === 0 && play(live, doc, 'blink')).map((s) => s.lid);
    const shut = lids.filter((v) => v === 10).length;
    assert.ok(shut > 60, `${shut} blinks`);
    assert.deepEqual([...new Set(lids)].sort((a, b) => a - b), [0, 10], 'open or shut, and never half');
  }
});

test('a hold goes round with no jump, or stays at its one mark, and goes out to its rest', () => {
  for (const n of RATES) {
    const doc = at(n);
    for (const [id, top] of /** @type {[string, number][]} */ ([['think', 14], ['stay', 10]])) {
      let step = 0;
      const seen = drawnLive(doc, 1 / 60, 12, (live, t) => {
        if (step === 0) play(live, doc, id), step++;
        if (step === 1 && t > 8.123) stop(live, doc, id), step++;
      }).map((s) => s.arm);
      const inside = seen.slice(Math.ceil(0.5 * n) + 1, 8 * n);
      assert.ok(inside.every((v) => v >= 10 - 1e-6 && v <= top + 1e-6), `${id} ${n}: ${inside.join(' ')}`);
      assert.equal(Math.max(...inside), top);
      assert.equal(seen.at(-1), 0);
      assert.ok(Math.max(...seen.slice(1).map((v, i) => Math.abs(v - seen[i]))) < 45 / n);
    }
  }
});

test('mouths: each lasts a drawing at least, and no lips that shut are missed', () => {
  const text = 'Mamá, mi papá amaba a Pepe. Hubo bombones, mapas y ambos. ';
  for (const n of RATES) {
    for (const pace of [1, 1.6]) {
      for (const dt of [1 / 60, 1 / 37]) {
        const acts = (/** @type {Doc} */ doc) => {
          const acting = createActing({ duration: (text.length / 14 / pace) });
          say(acting, doc, text);
          finish(acting);
          return acting;
        };
        const doc = at(n);
        const [live, acting] = [createLive(), acts(doc)];
        /** @type {string[]} */
        const seen = [];
        for (let i = 0; i < 2000 && !isOver(acting); i++) {
          if (frame(live, doc, dt, (s, ahead) => act(acting, live, doc, s, ahead))) seen.push(String(evaluate(doc, momentOf(live, doc)).mouth?.active ?? 'mouth_rest'));
        }
        const shown = acting.track?.shown ?? [];
        const runs = seen.filter((v, i) => v !== seen[i - 1]);
        assert.ok(shown.every((s, i) => i === shown.length - 1 || s.to - s.from >= 1 / n), 'long enough');
        const shut = shown.filter((s, i) => s.shape === 'mbp' && s.from < acting.length / acting.pace - 1 / n && i >= 0).length;
        assert.ok(runs.filter((v) => v === 'mouth_mbp').length >= shut, `${n}, ${pace}, ${dt}: ${runs.filter((v) => v === 'mouth_mbp').length} of ${shut}`);
      }
    }
  }
});

test('a loop of smooth keys has the same pace at the start of each round', () => {
  const doc = applyOps(schema, at(15), [clip('rock', { duration: 1.03, loop: 'loop', tracks: turn([[0, 0], [0.25, 20], [0.75, -20], [1.03, 0]].map(([t, value]) => ({ t, value, ease: 'smooth' }))) })]).document;
  for (let r = 0; r < 40; r++) {
    const k = Math.floor(r * 1.03 * 15 + 0.5 + 1e-6);
    const step = arm(doc, 'rock', (k + 1) / 15) - arm(doc, 'rock', k / 15);
    assert.ok(step > 4.5, `round ${r}: ${step}`);
  }
});

test('the end of what goes round is seen as it is, when it is asked for', () => {
  const doc = at(15);
  assert.equal(arm(doc, 'swing', 0.53), 20);
  assert.equal(arm(doc, 'sway', 1.03), 0);
  assert.equal(stillAt(doc, 'sway', 1.03), 1.03);
  assert.equal(near(stillAt(doc, 'sway', 1.05)), near(16 / 15));
});

test('changing the drawings while live: no late gesture, no old drawing', () => {
  const live = createLive();
  const go = (/** @type {Doc} */ doc, /** @type {number} */ seconds) => {
    for (let i = 0; i < seconds * 60; i++) frame(live, doc, 1 / 60, (s) => advance(live, doc, s));
  };
  go(at(15), 100);
  play(live, at(12), 'wave');
  assert.ok(live.playing[0].start - live.now < 1 / 12 + 1e-6);
  stop(live, at(12));
  set(live, { viseme: 'a' });
  go(at(15), 1);
  momentOf(live, base);
  set(live, { viseme: 'mbp' });
  assert.equal(momentOf(live, at(15)).params?.viseme, 'mbp');
});

test('on every frame, a mouth set at once after a slow one is drawn', () => {
  const acting = createActing();
  say(acting, base, 'maaa {wait: 2} ma');
  finish(acting);
  const live = createLive();
  let shown = 'rest';
  for (let i = 0; i < 100; i++) {
    if (frame(live, base, i % 7 === 3 ? 0.1 : 1 / 60, (s, ahead) => act(acting, live, base, s, ahead))) shown = String(live.params.viseme);
    assert.equal(shown, String(live.params.viseme ?? 'rest'), `frame ${i}`);
  }
});

test('keys that no drawing shows are said, and only those', () => {
  const doc = applyOps(schema, at(15), [
    clip('quick', { duration: 1, tracks: turn([{ t: 0.5, value: 10 }, { t: 0.52, value: 30 }, { t: 0.8, value: 30 }, { t: 0.81, value: 30 }]) }),
    clip('round', { duration: 1.03, loop: 'loop', tracks: turn([{ t: 0, value: 0 }, { t: 0.3, value: 10 }, { t: 0.35, value: 20 }, { t: 1.03, value: 0 }]) }),
  ]).document;
  assert.deepEqual(unseenKeys(doc), [{ clip: 'quick', track: 'arm.rotation', t: 0.5, by: 0.52 }, { clip: 'round', track: 'arm.rotation', t: 0.3, by: 0.35 }]);
  assert.deepEqual(unseenKeys({ ...doc, meta: {} }), []);
  const late = applyOps(schema, at(15), [clip('late', { duration: 1.03, loop: 'loop', tracks: turn([{ t: 0, value: 0 }, { t: 0.9, value: 0 }, { t: 1.02, value: 30 }]) })]).document;
  assert.deepEqual(unseenKeys(late), [{ clip: 'late', track: 'arm.rotation', t: 1.02, by: 0 }]);
});

test('a video ends at the end, sprites are the drawings, and an uneven rate is said', () => {
  const plan = /** @type {import('../src/core/film.js').VideoPlan} */ (videoPlan(at(15), { format: 'mp4' }));
  assert.equal(plan.times.at(-1), 1.04);
  const near3 = (/** @type {number[]} */ list) => list.map((t) => Math.round(t * 1000) / 1000);
  const of = (/** @type {string} */ id) => /** @type {any} */ (base.objects.find((o) => o.id === id));
  assert.deepEqual(near3(spriteTimes(of('blink'), 15, 15).times), [0, 0.067, 0.12]);
  const loop = spriteTimes(of('sway'), 15, 15);
  assert.equal(loop.times.length, 15);
  assert.equal(loop.ms.reduce((a, b) => a + b), 1030);
  assert.equal(framesNote(at(15), 30), '');
  assert.equal(framesNote(at(12), 24), '');
  assert.match(framesNote(at(12), 30), /do not divide evenly.*(24|36) do/);
  assert.match(framesNote(at(15), 10), /left out/);
  assert.equal(framesNote(base, 30), '');
});

test('the component draws as many times as the document says', () => {
  /** @type {((now: number) => void)[]} */
  let frames = [];
  let drawn = 0;
  const element = () => ({ children: [], isConnected: true, setAttribute() {}, hasAttribute: () => true, append() {}, replaceChildren: () => void drawn++ });
  const page = { createElementNS: element, defaultView: { requestAnimationFrame: (/** @type {(now: number) => void} */ f) => frames.push(f), cancelAnimationFrame: () => (frames = []) } };
  const seconds = (/** @type {Doc} */ doc, /** @type {string} */ id) => {
    frames = [];
    const player = createPlayer(/** @type {any} */ ({ ...element(), ownerDocument: page }), doc);
    drawn = 0;
    player.play(id);
    for (let i = 0; i <= 120 && frames.length; i++) for (const f of frames.splice(0)) f((i * 1000) / 60);
    return drawn;
  };
  assert.equal(seconds(base, 'sway'), 121);
  assert.ok(Math.abs(seconds(at(15), 'sway') - 31) <= 1);
  assert.ok(Math.abs(seconds(at(12), 'sway') - 25) <= 1);
  assert.ok(Math.abs(seconds(at(15), 'intro') - 17) <= 1);
});

test('aia drawings: how it is, changing it, what is lost, and a picture says its drawing', async () => {
  let saved = base;
  const aia = createAia({
    store: /** @type {any} */ ({ get: async () => ({ document: saved }), assetUrls: async () => ({}), apply: async (/** @type {any} */ _, /** @type {any} */ ops) => (saved = applyOps(schema, saved, ops).document) }),
    schema,
  });
  const says = async (/** @type {string} */ command) => (await aia.run(command)).text;
  assert.match(await says('drawings pip'), /every frame/);
  assert.match(await says('drawings pip 24'), /every-frame, 15, 12/);
  assert.match(await says('drawings pip 15'), /15 drawings a second/);
  assert.equal(saved.meta.drawingsPerSecond, '15');
  assert.match(await says('render pip --clip blink --at 0.05'), /blink at 0\.067 s.*nearest to 0\.05 s/);
  assert.match(await says('render pip --clip blink --at 0.12'), /blink at 0\.12 s/);
  await says('drawings pip every-frame');
  assert.equal(drawingsOf(saved), 0);
});
