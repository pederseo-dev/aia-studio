// The live layer (decision 16 in docs/rebuild.md, decision 22 in docs/roadmap.md): puppet clips played as an app plays
// them, several at once. Each comes in and goes out with a fade (its `fade`, seconds), and its type says how it plays:
// - The background (loop, pingpong, now-and-then: a blink) goes on, all together, until it is stopped; where two key the
//   same thing, the one started later wins.
// - Gestures (once, hold) go one at a time, in order, over the background, and always end. One that holds goes round
//   between its marks until it is let go (stopped, or another gesture waits): it ends its round and goes out.
// The app's params are set from outside; a clip that keys one wins by its weight.
//
// No DOM and no clock of its own: `advance(live, doc, dt)` moves it on, so the editor's ▶ Live, the runtime and
// `aia render --live` play it alike, and tests use fixed times. `momentOf` gives what the one evaluator draws.
//
//   const live = createLive();
//   play(live, doc, 'idle'); play(live, doc, 'talk'); set(live, { look: { x: 1, y: 0 } });
//   advance(live, doc, 0.016); evaluate(doc, momentOf(live));

import { findObject } from './document.js';
import { HOLD, NOW_AND_THEN, eased, hasOptions, holdOf, isGesture, isMix, isPose, isPuppet, isScene, localTime, optionsOf, rangeOf, restOf } from './pose.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./pose.js').Params} Params
 * @typedef {{ clip: string, start: number, from: number, stopAt: number | null, stopFrom: number, next: number | null, release: number | null, waited: number }} Playing
 *   started at `start` from weight `from` (a clip started again keeps its weight); stopped at `stopAt` from `stopFrom`;
 *   next: when a now-and-then clip that ended plays again; release: the seconds after its start a hold goes out, once let go;
 *   waited: the seconds a gesture waited for the ones before
 * @typedef {{ clip: string, asked: number, letGo: boolean }} Waiting a gesture that waits its turn; letGo: stopped before it came, so it plays with one round
 * @typedef {Params[string] | import('./pose.js').Mix} Mixed a param's value, or a mix of an enum's options
 * @typedef {{ from: Mixed, start: number, seconds: number }} Glide a param on its way to its value
 * @typedef {{ now: number, playing: Playing[], queue: Waiting[], params: Params, glides: Record<string, Glide>, random: () => number }} Live
 * @typedef {{ clip: string, t: number, weight: number, progress: number, stopping: boolean, rounding: boolean, waiting: boolean }} Shown what the editor shows
 *   of a clip that plays: its time inside it from 0 to 1 (progress) and its weight; stopping: on its way out, a hold let go too;
 *   rounding: a hold let go that still ends its round;
 *   waiting: a now-and-then clip between two times, showing nothing
 */

/** A clip's fade when it has none, in seconds. */
export const FADE = 0.2;

/**
 * The longest step a frame moves the live layer on, in seconds: after a pause (a page in the background) it goes on
 * from where it was instead of jumping. The editor's ▶ Live and the runtime both cap their frames with it (stepOf).
 */
export const FRAME_MAX = 0.1;

/**
 * How far a frame moves the live layer on. While a voice is heard, all the time that passed: the sound does not wait for a
 * slow page, and the gestures would be left behind it.
 * @param {number} seconds since the last frame @param {boolean} heard
 */
export const stepOf = (seconds, heard) => (heard ? seconds : Math.min(FRAME_MAX, seconds));

/** @param {() => number} [random] from 0 to 1, for the clips that play now and then @returns {Live} */
export const createLive = (random = Math.random) => ({ now: 0, playing: [], queue: [], params: {}, glides: {}, random });

/** The seconds a now-and-then clip waits to play again, at least and at most: a person's blinks. */
const WAIT = [2, 6];

/** Whether each time a clip plays it ends (a hold, once let go). @param {DocObject} clip */
const ends = (clip) => ['once', HOLD, NOW_AND_THEN].includes(String(clip.loop ?? 'once'));

/** The seconds after its start a clip ends by itself: never for a loop, nor for a hold not let go. @param {Playing} p @param {DocObject} clip */
function lengthOf(p, clip) {
  if (!ends(clip)) return Infinity;
  const duration = Number(clip.duration ?? 1);
  if (clip.loop !== HOLD) return duration;
  return p.release === null ? Infinity : p.release + exitOf(clip);
}

/** The seconds a hold takes to go out: what it keys after its round, and at least its fade (its end stays meanwhile). @param {DocObject} clip */
const exitOf = (clip) => Math.max(Number(clip.duration ?? 1) - holdOf(clip)[1], fadeOf(clip));

/** The seconds a gesture lasts; a hold, at least: let go in its first round. @param {DocObject} clip */
export const secondsOf = (clip) => (clip.loop === HOLD ? Math.round((holdOf(clip)[1] + exitOf(clip)) * 1000) / 1000 : Number(clip.duration ?? 1));

/** The time inside a clip some seconds after its start: a hold's goes round between its marks. @param {Playing} p @param {DocObject} clip @param {number} t */
function insideOf(p, clip, t) {
  if (clip.loop !== HOLD) return t;
  const [from, to] = holdOf(clip);
  if (p.release !== null && t >= p.release) return Math.min(Number(clip.duration ?? 1), to + t - p.release);
  return t <= to ? t : from === to ? from : from + ((t - from) % (to - from));
}

/** The gesture that plays, if any. @param {Live} live @param {Doc} doc */
const gestureOf = (live, doc) => live.playing.find((p) => {
  const clip = findObject(doc, p.clip);
  return !!clip && isGesture(clip);
});

/** A hold ends its round (at least one) and goes out; what is not a hold ends by itself. @param {Live} live @param {Doc} doc @param {Playing} p */
function letGo(live, doc, p) {
  const clip = findObject(doc, p.clip);
  if (clip?.loop !== HOLD || p.release !== null) return;
  const [from, to] = holdOf(clip);
  const t = live.now - p.start;
  p.release = to > from ? from + Math.max(1, Math.ceil((t - from) / (to - from) - 1e-9)) * (to - from) : Math.max(from, t);
}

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
 * A playing clip's weight now: coming in, at 1, going out at its end or after a stop.
 * @param {Live} live @param {Playing} p @param {DocObject} clip
 */
function weightOf(live, p, clip) {
  const fade = fadeOf(clip);
  const t = live.now - p.start;
  let w = p.from + (1 - p.from) * faded(t, fade);
  if (ends(clip)) w = Math.min(w, faded(lengthOf(p, clip) - t, fade));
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

/** @param {string} clip @param {number} start @param {number} [from] @returns {Playing} */
const starting = (clip, start, from = 0) => ({ clip, start, from, stopAt: null, stopFrom: 0, next: null, release: null, waited: 0 });

/**
 * Starts a puppet clip. One of the background goes on top of the rest of it; one that already plays starts again from its
 * start, from the weight it has. A gesture waits for the ones before it, and a hold before it is let go; asked for again
 * while it holds (or waits, the last), a hold goes on.
 * @param {Live} live @param {Doc} doc @param {string} id
 */
export function play(live, doc, id) {
  const error = playError(doc, id);
  if (error) throw new Error(error);
  const clip = /** @type {DocObject} */ (findObject(doc, id));
  if (isGesture(clip)) {
    const now = gestureOf(live, doc);
    const last = live.queue.at(-1);
    const holds = last ? last.clip === id && !last.letGo : now?.clip === id && now.release === null && now.stopAt === null;
    if (clip.loop === HOLD && holds) return;
    if (now) {
      live.queue.push({ clip: id, asked: live.now, letGo: false });
      letGo(live, doc, now);
    } else live.playing.push(starting(id, live.now));
    return;
  }
  const was = live.playing.find((p) => p.clip === id);
  const from = was ? weightOf(live, was, clip) : 0;
  live.playing = [...live.playing.filter((p) => p !== was), starting(id, live.now, from)];
}

/** What plays goes on into another script: the gestures that wait are dropped, and the one that plays ends. @param {Live} live @param {Doc} doc */
export function endGestures(live, doc) {
  live.queue = [];
  const now = gestureOf(live, doc);
  if (now) letGo(live, doc, now);
}

/**
 * Stops a clip: one of the background goes out with its fade; a gesture always ends, so a hold is let go (one that waits
 * plays with one round) and a once clip goes on to its end. With no id, everything goes out at once with its fade.
 * @param {Live} live @param {Doc} doc @param {string} [id]
 */
export function stop(live, doc, id) {
  if (id === undefined) live.queue = [];
  else {
    const gesture = findObject(doc, id);
    if (gesture && isGesture(gesture)) {
      for (const w of live.queue) if (w.clip === id) w.letGo = true;
      for (const p of live.playing) if (p.clip === id) letGo(live, doc, p);
      return;
    }
  }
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
 * @param {number} [ago] when it began, in seconds before now: a moment between two frames
 */
export function glide(live, doc, values, seconds, ago = 0) {
  for (const [id, v] of Object.entries(values)) {
    const param = findObject(doc, id);
    if (!param) continue;
    const from = glided(live, param);
    set(live, { [id]: v });
    if (from !== null && seconds > 0 && ago < seconds && JSON.stringify(from) !== JSON.stringify(v)) live.glides[id] = { from, start: live.now - ago, seconds };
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

/** The gestures that wait come in as the one before each ends (as many as a long step holds). @param {Live} live @param {Doc} doc */
function nextGestures(live, doc) {
  let at = live.now;
  while (live.queue.length) {
    const p = gestureOf(live, doc);
    if (p) {
      const clip = /** @type {DocObject} */ (findObject(doc, p.clip));
      // One made a hold while others wait was not let go yet.
      if (p.stopAt === null) letGo(live, doc, p);
      at = Math.min(p.start + lengthOf(p, clip), p.stopAt === null ? Infinity : p.stopAt + fadeOf(clip));
      if (live.now < at) return;
      live.playing = live.playing.filter((other) => other !== p);
    }
    const { clip: id, asked, letGo: brief } = /** @type {Waiting} */ (live.queue.shift());
    // One made a pose or a scene, or deleted, meanwhile plays no more.
    if (playError(doc, id)) continue;
    const next = { ...starting(id, at), waited: at - asked };
    const clip = findObject(doc, id);
    if (clip?.loop === HOLD && (brief || live.queue.length)) next.release = holdOf(clip)[1];
    live.playing.push(next);
  }
}

/**
 * Whether nothing goes on but what goes on until it is stopped: no gesture that ends or waits (one that holds, once in
 * its round), no param on its way.
 * @param {Live} live @param {Doc} doc
 */
export function isSettled(live, doc) {
  if (live.queue.length || Object.keys(live.glides).length) return false;
  const p = gestureOf(live, doc);
  const clip = p && findObject(doc, p.clip);
  return !clip || (clip.loop === HOLD && p.release === null && live.now - p.start >= holdOf(clip)[1]);
}

/**
 * Moves the live layer on by dt seconds: what ended or went out (or was deleted from the document) leaves.
 * @param {Live} live @param {Doc} doc @param {number} dt
 */
export function advance(live, doc, dt) {
  live.now += Math.max(0, dt);
  for (const [id, g] of Object.entries(live.glides)) if (live.now - g.start >= g.seconds) delete live.glides[id];
  for (const p of live.playing) again(live, doc, p);
  nextGestures(live, doc);
  live.playing = live.playing.filter((p) => {
    const clip = findObject(doc, p.clip);
    if (clip?.loop === NOW_AND_THEN && p.stopAt === null && !playError(doc, p.clip)) return true;
    return clip && !playError(doc, p.clip) && (weightOf(live, p, clip) > 0 || live.now - p.start < fadeOf(clip));
  });
}

/** The gestures that wait their turn, in order. @param {Live} live @returns {string[]} */
export const waitingOf = (live) => live.queue.map((w) => w.clip);

/**
 * What plays now, bottom first (the background, then the gesture), for the editor and `aia render --live`.
 * @param {Live} live @param {Doc} doc @returns {Shown[]}
 */
export function shownOf(live, doc) {
  const over = gestureOf(live, doc);
  const inOrder = over ? [...live.playing.filter((p) => p !== over), over] : live.playing;
  return inOrder.flatMap((p) => {
    const clip = findObject(doc, p.clip);
    if (!clip) return [];
    // Rounded, so a step at 0.5 seen at 0.7 is 0.2 s in (and its key at 0.2 shows), not 0.1999….
    const t = Math.round(insideOf(p, clip, live.now - p.start) * 1e9) / 1e9;
    // Between two times it is on, and shows nothing.
    const progress = p.next !== null ? 0 : Math.min(1, localTime(clip, t) / Number(clip.duration ?? 1));
    return [{ clip: p.clip, t, weight: weightOf(live, p, clip), progress, stopping: p.stopAt !== null || p.release !== null, rounding: p.stopAt === null && p.release !== null && live.now - p.start < p.release, waiting: p.next !== null }];
  });
}

/** Takes every clip off at once, with no fade (a scene or a still moment shows instead). @param {Live} live */
export function clear(live) {
  live.playing = [];
  live.queue = [];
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
