// The live layer (decision 16 in docs/rebuild.md): puppet clips played as an app plays them, several at once. Each
// clip started is a layer on top of the others; it comes in and goes out with a fade (its `fade`, seconds); where two
// key the same thing, the one started later wins. A looping clip plays until it is stopped; a `once` clip plays to
// its end and leaves by itself; a `now-and-then` one (a blink) plays again at uneven times until it is stopped. The app's params are set from outside; a clip that keys one wins by its weight.
//
// No DOM and no clock of its own: `advance(live, doc, dt)` moves it on, so the editor's ▶ Live, the runtime and
// `aia render --live` play it alike, and tests use fixed times. `momentOf` gives what the one evaluator draws.
//
//   const live = createLive();
//   play(live, doc, 'idle'); play(live, doc, 'talk'); set(live, { look: { x: 1, y: 0 } });
//   advance(live, doc, 0.016); evaluate(doc, momentOf(live));

import { findObject } from './document.js';
import { NOW_AND_THEN, eased, hasOptions, isMix, isPose, isPuppet, isScene, localTime, optionsOf, rangeOf, restOf } from './pose.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./pose.js').Params} Params
 * @typedef {{ clip: string, start: number, from: number, stopAt: number | null, stopFrom: number, next: number | null }} Playing
 *   started at `start` from weight `from` (a clip started again keeps its weight); stopped at `stopAt` from `stopFrom`;
 *   next: when a now-and-then clip that ended plays again
 * @typedef {Params[string] | import('./pose.js').Mix} Mixed a param's value, or a mix of an enum's options
 * @typedef {{ from: Mixed, start: number, seconds: number }} Glide a param on its way to its value
 * @typedef {{ now: number, playing: Playing[], params: Params, glides: Record<string, Glide>, random: () => number }} Live
 * @typedef {{ clip: string, t: number, weight: number, progress: number, stopping: boolean, waiting: boolean }} Shown what the editor shows
 *   of a clip that plays: its time inside it from 0 to 1 (progress) and its weight;
 *   waiting: a now-and-then clip between two times, showing nothing
 */

/** A clip's fade when it has none, in seconds. */
export const FADE = 0.2;

/**
 * The longest step a frame moves the live layer on, in seconds: after a pause (a page in the background) it goes on
 * from where it was instead of jumping. The editor's ▶ Live and the runtime both cap their frames with it.
 */
export const FRAME_MAX = 0.1;

/** @param {() => number} [random] from 0 to 1, for the clips that play now and then @returns {Live} */
export const createLive = (random = Math.random) => ({ now: 0, playing: [], params: {}, glides: {}, random });

/** The seconds a now-and-then clip waits to play again, at least and at most: a person's blinks. */
const WAIT = [2, 6];

/** Whether each time a clip plays it ends by itself. @param {DocObject} clip */
const ends = (clip) => ['once', NOW_AND_THEN].includes(String(clip.loop ?? 'once'));

/** Numbers from 0 to 1 that are the same each time, for tests and strips of frames. @returns {() => number} */
export function steadyRandom() {
  let seed = 7;
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

/** Whether something moves now or will, so frames must go on. @param {Live} live */
export const isBusy = (live) => live.playing.length > 0 || Object.keys(live.glides).length > 0;

/** A clip's fade, never past half its length for one that ends (it must come in and go out). @param {DocObject} clip */
export function fadeOf(clip) {
  const fade = Math.max(0, Number(clip.fade ?? FADE));
  return ends(clip) ? Math.min(fade, Number(clip.duration ?? 1) / 2) : fade;
}

/** Part of a fade done, on its smooth curve. @param {number} done seconds @param {number} fade seconds */
const faded = (done, fade) => (fade > 0 ? eased('ease-in-out', Math.min(1, Math.max(0, done / fade))) : done >= 0 ? 1 : 0);

/**
 * A playing clip's weight now: coming in, at 1, going out at its end (`once`) or after a stop.
 * @param {Live} live @param {Playing} p @param {DocObject} clip
 */
function weightOf(live, p, clip) {
  const fade = fadeOf(clip);
  const t = live.now - p.start;
  let w = p.from + (1 - p.from) * faded(t, fade);
  if (ends(clip)) w = Math.min(w, faded(Number(clip.duration ?? 1) - t, fade));
  if (p.stopAt !== null) w = Math.min(w, p.stopFrom * (1 - faded(live.now - p.stopAt, fade)));
  return Math.max(0, Math.min(1, w));
}

/** Why a clip cannot play live, or null. @param {Doc} doc @param {string} id */
export function playError(doc, id) {
  const clip = findObject(doc, id);
  if (!clip) return `there is no clip "${id}"`;
  if (clip.type !== 'clip') return `${id} is not a clip`;
  if (isScene(clip)) return `${id} is a scene (Animate): live plays puppet clips`;
  if (isPose(clip)) return `${id} is a pose: params blend it (set one instead)`;
  return null;
}

/**
 * Starts a puppet clip on top of what plays. One that already plays starts again from its start, on top, from the
 * weight it has.
 * @param {Live} live @param {Doc} doc @param {string} id
 */
export function play(live, doc, id) {
  const error = playError(doc, id);
  if (error) throw new Error(error);
  const clip = /** @type {DocObject} */ (findObject(doc, id));
  const was = live.playing.find((p) => p.clip === id);
  const from = was ? weightOf(live, was, clip) : 0;
  live.playing = [...live.playing.filter((p) => p !== was), { clip: id, start: live.now, from, stopAt: null, stopFrom: 0, next: null }];
}

/**
 * Stops a clip (it goes out with its fade), or every clip with no id.
 * @param {Live} live @param {Doc} doc @param {string} [id]
 */
export function stop(live, doc, id) {
  for (const p of live.playing) {
    if ((id !== undefined && p.clip !== id) || p.stopAt !== null) continue;
    const clip = findObject(doc, p.clip);
    p.stopFrom = clip ? weightOf(live, p, clip) : 0;
    p.stopAt = live.now;
  }
}

/**
 * Sets params, as the app does (the others keep theirs); undefined takes one back to its rest.
 * @param {Live} live @param {Record<string, Params[string] | undefined>} values
 */
export function set(live, values) {
  const next = { ...live.params };
  for (const [id, v] of Object.entries(values)) {
    delete live.glides[id];
    if (v === undefined) delete next[id];
    else next[id] = v;
  }
  live.params = next;
}

/**
 * Sets params as `set` does, but each goes to its value over some seconds: a number and a point slide, an option
 * blends into the next.
 * @param {Live} live @param {Doc} doc @param {Params} values @param {number} seconds
 */
export function glide(live, doc, values, seconds) {
  for (const [id, v] of Object.entries(values)) {
    const param = findObject(doc, id);
    if (!param) continue;
    const from = glided(live, param);
    set(live, { [id]: v });
    if (from !== null && seconds > 0 && JSON.stringify(from) !== JSON.stringify(v)) live.glides[id] = { from, start: live.now, seconds };
  }
}

/** A param's value now, on its way or not. @param {Live} live @param {DocObject} param @returns {Mixed | null} */
function glided(live, param) {
  const to = live.params[param.id] ?? restOf(param);
  const going = live.glides[param.id];
  if (!going || to === null) return to;
  const w = eased('ease-in-out', Math.min(1, Math.max(0, (live.now - going.start) / going.seconds)));
  const { from } = going;
  if (typeof from === 'number' && typeof to === 'number') return from + (to - from) * w;
  if (hasOptions(param)) {
    /** @type {Record<string, number>} */
    const mix = {};
    for (const [option, much] of Object.entries(isMix(from) ? from.mix : { [String(from)]: 1 })) mix[option] = much * (1 - w);
    mix[String(to)] = (mix[String(to)] ?? 0) + w;
    return { mix };
  }
  if (param.kind === 'pad') {
    const [a, b] = [/** @type {{ x: number, y: number }} */ (from), /** @type {{ x: number, y: number }} */ (to)];
    return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w };
  }
  return to;
}

/**
 * Why values cannot be set, or null: a name that is not a param, or a value of the wrong kind (a number for a fader,
 * one of its options for an enum, { x, y } for a pad). A number out of its range is fine: it is kept in it. Undefined
 * puts a param back to its rest.
 * @param {Doc} doc @param {Record<string, unknown>} values
 */
export function setError(doc, values) {
  if (values === null || typeof values !== 'object') return 'set takes params and values: set({ head_turn: 0.5 })';
  for (const [id, v] of Object.entries(values)) {
    const param = findObject(doc, id);
    if (param?.type !== 'param') return `there is no param "${id}"${param?.type === 'clip' && isPuppet(param) ? ' (it is a clip: play it)' : ''}`;
    if (v === undefined) continue;
    if (hasOptions(param)) {
      if (typeof v !== 'string' || !optionsOf(param).includes(v)) return `${id} is one of ${optionsOf(param).join(', ')}`;
    } else if (param.kind === 'pad') {
      const p = /** @type {{ x?: unknown, y?: unknown }} */ (v);
      if (typeof v !== 'object' || v === null || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return `${id} is a pad: set it to { x, y }, each from -1 to 1`;
    } else if (typeof v !== 'number' || !Number.isFinite(v)) return `${id} takes a number from ${rangeOf(param).join(' to ')}`;
  }
  return null;
}

/** A now-and-then clip that ended waits, and plays again when its time comes (as many times as a long step holds). @param {Live} live @param {Doc} doc @param {Playing} p */
function again(live, doc, p) {
  const clip = findObject(doc, p.clip);
  if (clip?.loop !== NOW_AND_THEN || p.stopAt !== null) return;
  for (;;) {
    const end = p.start + Number(clip.duration ?? 1);
    if (live.now < end) return;
    p.next ??= end + WAIT[0] + live.random() * (WAIT[1] - WAIT[0]);
    if (live.now < p.next) return;
    Object.assign(p, { start: p.next, from: 0, next: null });
  }
}

/**
 * Moves the live layer on by dt seconds: what ended or went out (or was deleted from the document) leaves.
 * @param {Live} live @param {Doc} doc @param {number} dt
 */
export function advance(live, doc, dt) {
  live.now += Math.max(0, dt);
  for (const [id, g] of Object.entries(live.glides)) if (live.now - g.start >= g.seconds) delete live.glides[id];
  for (const p of live.playing) again(live, doc, p);
  live.playing = live.playing.filter((p) => {
    const clip = findObject(doc, p.clip);
    if (clip?.loop === NOW_AND_THEN && p.stopAt === null && !playError(doc, p.clip)) return true;
    return clip && !playError(doc, p.clip) && (weightOf(live, p, clip) > 0 || live.now - p.start < fadeOf(clip));
  });
}

/**
 * What plays now, bottom first, for the editor and `aia render --live`.
 * @param {Live} live @param {Doc} doc @returns {Shown[]}
 */
export function shownOf(live, doc) {
  return live.playing.flatMap((p) => {
    const clip = findObject(doc, p.clip);
    if (!clip) return [];
    // Rounded, so a step at 0.5 seen at 0.7 is 0.2 s in (and its key at 0.2 shows), not 0.1999….
    const t = Math.round((live.now - p.start) * 1e9) / 1e9;
    // Between two times it is on, and shows nothing.
    const progress = p.next !== null ? 0 : Math.min(1, localTime(clip, t) / Number(clip.duration ?? 1));
    return [{ clip: p.clip, t, weight: weightOf(live, p, clip), progress, stopping: p.stopAt !== null, waiting: p.next !== null }];
  });
}

/** Takes every clip off at once, with no fade (a scene or a still moment shows instead). @param {Live} live */
export function clear(live) {
  live.playing = [];
}

/** The app's params, the ones on their way where they are now. @param {Live} live @param {Doc} doc @returns {Params} */
function paramsNow(live, doc) {
  const now = { ...live.params };
  for (const id of Object.keys(live.glides)) {
    const param = findObject(doc, id);
    const v = param ? glided(live, param) : null;
    // The evaluator takes a mix; what an app sets is never one.
    if (v !== null) now[id] = /** @type {Params[string]} */ (v);
  }
  return now;
}

/**
 * The moment to evaluate: the clips as layers with their weights, and the app's params.
 * @param {Live} live @param {Doc} doc @returns {import('./pose.js').Moment}
 */
export function momentOf(live, doc) {
  return { layers: shownOf(live, doc).map(({ clip, t, weight }) => ({ clip, t, weight })), params: paramsNow(live, doc) };
}
