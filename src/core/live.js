// The live layer (decision 16 in docs/rebuild.md): puppet clips played as an app plays them, several at once. Each
// clip started is a layer on top of the others; it comes in and goes out with a fade (its `fade`, seconds); where two
// key the same thing, the one started later wins. A looping clip plays until it is stopped; a `once` clip plays to
// its end and leaves by itself. The app's params are set from outside; a clip that keys one wins by its weight.
//
// No DOM and no clock of its own: `advance(live, doc, dt)` moves it on, so the editor's ▶ Live, the runtime and
// `aia render --live` play it alike, and tests use fixed times. `momentOf` gives what the one evaluator draws.
//
//   const live = createLive();
//   play(live, doc, 'idle'); play(live, doc, 'talk'); set(live, { look: { x: 1, y: 0 } });
//   advance(live, doc, 0.016); evaluate(doc, momentOf(live));

import { findObject } from './document.js';
import { eased, isPose, isScene, localTime, optionsOf, rangeOf } from './pose.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./pose.js').Params} Params
 * @typedef {{ clip: string, start: number, from: number, stopAt: number | null, stopFrom: number }} Playing
 *   started at `start` from weight `from` (a clip started again keeps its weight); stopped at `stopAt` from `stopFrom`
 * @typedef {{ now: number, playing: Playing[], params: Params }} Live
 * @typedef {{ clip: string, t: number, weight: number, progress: number, stopping: boolean }} Shown what the editor shows
 *   of a clip that plays: its time inside it from 0 to 1 (progress) and its weight
 */

/** A clip's fade when it has none, in seconds. */
export const FADE = 0.2;

/**
 * The longest step a frame moves the live layer on, in seconds: after a pause (a page in the background) it goes on
 * from where it was instead of jumping. The editor's ▶ Live and the runtime both cap their frames with it.
 */
export const FRAME_MAX = 0.1;

/** @returns {Live} */
export const createLive = () => ({ now: 0, playing: [], params: {} });

/** A clip's fade, never past half its length for a `once` clip (it must come in and go out). @param {DocObject} clip */
export function fadeOf(clip) {
  const fade = Math.max(0, Number(clip.fade ?? FADE));
  return (clip.loop ?? 'once') === 'once' ? Math.min(fade, Number(clip.duration ?? 1) / 2) : fade;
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
  if ((clip.loop ?? 'once') === 'once') w = Math.min(w, faded(Number(clip.duration ?? 1) - t, fade));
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
  const was = live.playing.find((p) => p.clip === id);
  const from = was ? weightOf(live, was, /** @type {DocObject} */ (findObject(doc, id))) : 0;
  live.playing = [...live.playing.filter((p) => p !== was), { clip: id, start: live.now, from, stopAt: null, stopFrom: 0 }];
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
    if (v === undefined) delete next[id];
    else next[id] = v;
  }
  live.params = next;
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
    if (param?.type !== 'param') return `there is no param "${id}"`;
    if (v === undefined) continue;
    if (param.kind === 'enum') {
      if (typeof v !== 'string' || !optionsOf(param).includes(v)) return `${id} is one of ${optionsOf(param).join(', ')}`;
    } else if (param.kind === 'pad') {
      const p = /** @type {{ x?: unknown, y?: unknown }} */ (v);
      if (typeof v !== 'object' || v === null || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return `${id} is a pad: set it to { x, y }, each from -1 to 1`;
    } else if (typeof v !== 'number' || !Number.isFinite(v)) return `${id} takes a number from ${rangeOf(param).join(' to ')}`;
  }
  return null;
}

/**
 * Moves the live layer on by dt seconds: what ended or went out (or was deleted from the document) leaves.
 * @param {Live} live @param {Doc} doc @param {number} dt
 */
export function advance(live, doc, dt) {
  live.now += Math.max(0, dt);
  live.playing = live.playing.filter((p) => {
    const clip = findObject(doc, p.clip);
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
    const progress = Math.min(1, localTime(clip, t) / Number(clip.duration ?? 1));
    return [{ clip: p.clip, t, weight: weightOf(live, p, clip), progress, stopping: p.stopAt !== null }];
  });
}

/** Takes every clip off at once, with no fade (a scene or a still moment shows instead). @param {Live} live */
export function clear(live) {
  live.playing = [];
}

/**
 * The moment to evaluate: the clips as layers with their weights, and the app's params.
 * @param {Live} live @param {Doc} doc @returns {import('./pose.js').Moment}
 */
export function momentOf(live, doc) {
  return { layers: shownOf(live, doc).map(({ clip, t, weight }) => ({ clip, t, weight })), params: live.params };
}
