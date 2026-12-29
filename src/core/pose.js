// Animation (decisions 14 and 15 in docs/rebuild.md): what a document looks like at a moment of a clip, with some
// params. One evaluator for the editor, `aia render`, the runtime and, later, the export:
//
//   setup → the played clip at t (absolute values; its param tracks set those params)
//         → the params (the played clip's, else the outside value, else the param's rest)
//         → each param's stops: the poses around its value add their difference from the setup, by their weight
//
// Live (decision 16, src/core/live.js) plays several puppet clips at once: they are layers, each over what is below
// by its weight (a fade), the background in the order it was started and then the gesture, so where two key the same, the
// later one wins. A param a
// layer keys goes from the outside value toward the layer's by its weight, and the poses blend once, after.
//
// A scene (usage "scene", Animate mode) stops after the first line: it plays the setup and its own keys, nothing
// else, so what is seen is what is exported. Params and poses are Puppet's.
//
// A clip's tracks are { target: { property: [ { t, value, ease } ] } }. Time 0 is the setup, as in Moho: a track with
// no key at 0 starts from the setup's value. The curve of a key applies to the stretch leaving it. Numbers (and a
// point's x, y) interpolate and add; colors do it per channel; what is discrete (visible, a switch's active) changes
// at the next key, and from a pose at weight 0.5 or more, only where the played clip has no track on it.
//
// evaluate gives the animated values ({ target: { property: value } }); posedDoc (skeleton.js) gives the document
// with them, the bones moving what is bound to them.

import { findObject } from './document.js';
import { drawingAt, drawingsOf, endOf, isEnd, nearestDrawing, snappedKeys } from './drawings.js';
import { pointOf, POINT_REF } from './points.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {'linear' | 'smooth' | 'step' | 'ease-in' | 'ease-out' | 'ease-in-out' | [number, number, number, number]} Ease
 * @typedef {{ t: number, value: unknown, ease?: Ease }} Key
 * @typedef {Record<string, Record<string, Key[]>>} Tracks
 * @typedef {{ from: number, to: number, leaves: boolean }} Round what a clip goes round; leaves: it goes on after `to` once let go
 * @typedef {'number' | 'color' | 'discrete'} Kind
 * @typedef {{ kind: Kind, default: unknown, min?: number, max?: number }} Channel
 * @typedef {Record<string, Record<string, unknown>>} Values what is animated: { target: { property: value } }
 * @typedef {{ x: number, y: number }} PadValue a pad's point: x from -1 (left) to 1 (right), y from -1 (down) to 1 (up)
 * @typedef {{ mix: Record<string, number> }} Mix how much of each option an enum shows, going from one to another
 * @typedef {Record<string, number | string | PadValue>} Params
 * @typedef {{ clip: string, t: number, weight: number, before?: number, still?: boolean }} Layer a clip playing live: t inside it (a
 *   loop's, from its start), weight 0 to 1; before: the seconds its rounds took until this one (a hold); still: it stays at t
 * @typedef {{ clip?: string | null, t?: number, layers?: Layer[], params?: Params, poses?: boolean, exact?: boolean }} Moment one clip at t,
 *   or live layers (bottom first); poses false: the params' poses are not blended in (a pose being edited shows alone);
 *   exact: t itself, where the document's drawings would show another moment (drawings.js): to edit or measure
 */

const LAYER = {
  x: { kind: 'number', default: 0 },
  y: { kind: 'number', default: 0 },
  rotation: { kind: 'number', default: 0 },
  scaleX: { kind: 'number', default: 1 },
  scaleY: { kind: 'number', default: 1 },
  opacity: { kind: 'number', default: 1, min: 0, max: 1 },
  visible: { kind: 'discrete', default: true },
};

/**
 * What can be animated, by type (a schema test keeps the defaults the schema's). `point` is a named point of its own
 * ("jaw.chin"), whose setup is where its vertex is; `param` is a param's value, keyed by a clip that plays.
 * @type {Record<string, Record<string, Channel>>}
 */
export const ANIMATABLE = /** @type {any} */ ({
  vector: LAYER,
  image: LAYER,
  group: LAYER,
  mask: LAYER,
  skeleton: LAYER,
  switch: { ...LAYER, active: { kind: 'discrete', default: null } },
  bone: { x: { kind: 'number', default: 0 }, y: { kind: 'number', default: 0 }, rotation: { kind: 'number', default: 0 } },
  path: {
    fill: { kind: 'color', default: '#c8c2d4' },
    stroke: { kind: 'color', default: '#2b2926' },
    fillOpacity: { kind: 'number', default: 1, min: 0, max: 1 },
    strokeOpacity: { kind: 'number', default: 1, min: 0, max: 1 },
    strokeWidth: { kind: 'number', default: 2, min: 0 },
    visible: { kind: 'discrete', default: true },
  },
  point: { x: { kind: 'number', default: 0 }, y: { kind: 'number', default: 0 } },
  param: { value: { kind: 'number', default: 0 }, x: { kind: 'number', default: 0, min: -1, max: 1 }, y: { kind: 'number', default: 0, min: -1, max: 1 } },
});

/**
 * A pad's grid (decision 15): 3 × 3 named places, x from -1 (left) to 1 (right), y from -1 (down) to 1 (up). A pad's
 * stops are at these names; a place with no pose is the setup.
 * @type {Record<string, [number, number]>}
 */
export const PAD_CELLS = {
  up_left: [-1, 1],
  up: [0, 1],
  up_right: [1, 1],
  left: [-1, 0],
  center: [0, 0],
  right: [1, 0],
  down_left: [-1, -1],
  down: [0, -1],
  down_right: [1, -1],
};

/** The pad's place at a grid point. @param {number} x @param {number} y */
const cellAt = (x, y) => /** @type {string} */ (Object.keys(PAD_CELLS).find((name) => PAD_CELLS[name][0] === x && PAD_CELLS[name][1] === y));

/**
 * Where a stop goes for a param's value (the editor's «+ Pose»): a pad's place nearest to its point, an enum's
 * option, a number to a hundredth.
 * @param {DocObject} param @param {unknown} value @returns {number | string}
 */
export function stopAt(param, value) {
  const v = paramValue(param, value);
  if (param.kind === 'pad') {
    const { x, y } = /** @type {PadValue} */ (v);
    return cellAt(Math.round(x), Math.round(y));
  }
  return typeof v === 'number' ? Math.round(v * 100) / 100 : String(v);
}

/** The properties a param is keyed by: a pad's x and y, another's value. @param {DocObject | undefined} param */
export const paramProps = (param) => (param?.kind === 'pad' ? ['x', 'y'] : ['value']);

/** The named curves, as CSS's cubic-beziers. @type {Record<string, [number, number, number, number]>} */
const NAMED = { 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1] };

/** The names a key's ease takes. */
export const EASES = ['linear', 'smooth', 'step', ...Object.keys(NAMED)];

/** Why a key's ease is not one, or null. @param {unknown} ease */
export function easeError(ease) {
  if (typeof ease === 'string') return EASES.includes(ease) ? null : `"${ease}" is not a curve (curves: ${EASES.join(', ')}, or [x1, y1, x2, y2])`;
  if (Array.isArray(ease) && ease.length === 4 && ease.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    return ease[0] >= 0 && ease[0] <= 1 && ease[2] >= 0 && ease[2] <= 1 ? null : 'a cubic-bezier [x1, y1, x2, y2] needs x1 and x2 from 0 to 1, as in CSS';
  }
  return `must be one of ${EASES.join(', ')}, or [x1, y1, x2, y2] (a CSS cubic-bezier)`;
}

/**
 * How far a stretch has gone (0…1, or past it for a curve that overshoots) at a part `x` (0…1) of its time.
 * @param {Ease | undefined} ease @param {number} x
 */
export function eased(ease, x) {
  if (!ease || ease === 'linear') return x;
  if (ease === 'step') return 0;
  // Alone; between other keys, smoothValue.
  if (ease === 'smooth') return x * x * (3 - 2 * x);
  const [x1, y1, x2, y2] = typeof ease === 'string' ? NAMED[ease] : ease;
  /** The bezier's x and y at its own parameter s. @param {number} a @param {number} b @param {number} s */
  const at = (a, b, s) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  // Newton's steps toward the s whose x is x, then halving if they stray.
  let s = x;
  for (let i = 0; i < 8; i++) {
    const dx = at(x1, x2, s) - x;
    if (Math.abs(dx) < 1e-6) return at(y1, y2, s);
    const slope = 3 * (1 - s) ** 2 * x1 + 6 * (1 - s) * s * (x2 - x1) + 3 * s * s * (1 - x2);
    if (Math.abs(slope) < 1e-6) break;
    s -= dx / slope;
  }
  let [lo, hi] = [0, 1];
  s = x;
  for (let i = 0; i < 30; i++) {
    const v = at(x1, x2, s);
    if (Math.abs(v - x) < 1e-6) break;
    if (v < x) lo = s;
    else hi = s;
    s = (lo + hi) / 2;
  }
  return at(y1, y2, s);
}

/**
 * What a target of a track is: an object of the document, a named point of its own, or nothing.
 * @param {Doc} doc @param {string} target
 * @returns {{ type: string, object?: DocObject, point?: import('./geometry.js').Vertex } | null}
 */
export function targetOf(doc, target) {
  if (POINT_REF.test(target)) {
    const found = pointOf(doc, target);
    return found && !found.vertex.ref ? { type: 'point', point: found.vertex } : null;
  }
  const object = findObject(doc, target);
  return object ? { type: object.type, object } : null;
}

/**
 * The channel of a target's property, or null when it cannot be animated.
 * @param {Doc} doc @param {string} target @param {string} property
 */
export function channelOf(doc, target, property) {
  const found = targetOf(doc, target);
  const channel = found ? ANIMATABLE[found.type]?.[property] : undefined;
  if (!found || !channel) return null;
  if (found.type === 'param' && !paramProps(found.object).includes(property)) return null;
  if (found.type === 'param' && found.object && hasOptions(found.object)) return /** @type {Channel} */ ({ kind: 'discrete', default: null });
  return channel;
}

/**
 * A target's value in the setup.
 * @param {Doc} doc @param {string} target @param {string} property
 */
export function setupValue(doc, target, property) {
  const found = targetOf(doc, target);
  if (!found) return undefined;
  if (found.point) return found.point[/** @type {'x' | 'y'} */ (property)];
  const object = /** @type {DocObject} */ (found.object);
  if (found.type === 'param') {
    const rest = restOf(object);
    return rest !== null && typeof rest === 'object' ? rest[/** @type {'x' | 'y'} */ (property)] : rest;
  }
  const own = object[property];
  return own === undefined ? ANIMATABLE[found.type]?.[property]?.default : own;
}

/** A param's value when nobody sets it (a pad's, its center). @param {DocObject} param @returns {number | string | PadValue | null} */
export function restOf(param) {
  if (param.kind === 'pad') return { x: 0, y: 0 };
  if (hasOptions(param)) {
    const options = optionsOf(param);
    return typeof param.initial === 'string' && options.includes(param.initial) ? param.initial : (options[0] ?? null);
  }
  return clampParam(param, Number(param.default ?? 0));
}

/** The loop of a clip that plays again by itself at uneven times (a blink), while it is on. */
export const NOW_AND_THEN = 'now-and-then';

/** The loop of a gesture that goes round between two marks of its own until it is let go (thinking, listening). */
export const HOLD = 'hold';

/** A hold clip's marks: where its round starts and ends, in seconds. @param {DocObject} clip @returns {[number, number]} */
export const holdOf = (clip) => [Number(clip.holdFrom ?? 0), Number(clip.holdTo ?? clip.duration ?? 1)];

/**
 * Whether a clip is a gesture: a puppet clip that plays once or holds. Live they go one at a time and always end; the
 * other puppet clips are the background (decision 22 in docs/roadmap.md).
 * @param {DocObject} clip
 */
export const isGesture = (clip) => isPuppet(clip) && ['once', HOLD].includes(String(clip.loop ?? 'once'));

/** The stretch a clip goes round, from its start to its end (null: none). @param {DocObject} clip @returns {Round | null} */
export function roundOf(clip) {
  const d = Number(clip.duration ?? 1);
  if (clip.loop === 'loop') return { from: 0, to: d, leaves: false };
  if (clip.loop !== HOLD) return null;
  const [from, to] = holdOf(clip);
  return { from, to, leaves: to < d };
}

/** Whether a param is one of its options: an enum, or the lipsync (whose options are mouths). @param {DocObject} param */
export const hasOptions = (param) => param.kind === 'enum' || param.kind === 'lipsync';

/** @param {DocObject} param @returns {string[]} */
export const optionsOf = (param) => (Array.isArray(param.options) ? param.options.map(String) : []);

/** A number param's range, [min, max], with the schema's defaults (0 to 1). @param {DocObject} param @returns {[number, number]} */
export const rangeOf = (param) => [Number(param.min ?? 0), Number(param.max ?? 1)];

/** A number param's value kept from its min to its max. @param {DocObject} param @param {number} v */
function clampParam(param, v) {
  const [min, max] = rangeOf(param);
  return Math.min(Math.max(min, max), Math.max(Math.min(min, max), v));
}

/** Whether an enum's value is a mix of its options, going from one to another (live.js). @param {unknown} value @returns {value is Mix} */
export const isMix = (value) => value !== null && typeof value === 'object' && 'mix' in value;

/**
 * A param's value from what someone set: kept in its range, an option of its enum; its rest otherwise.
 * @param {DocObject} param @param {unknown} value
 */
function paramValue(param, value) {
  if (param.kind === 'pad') {
    const v = /** @type {Partial<PadValue>} */ (value !== null && typeof value === 'object' ? value : {});
    /** @param {unknown} n */
    const axis = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(1, Math.max(-1, n)) : 0);
    return { x: axis(v.x), y: axis(v.y) };
  }
  if (hasOptions(param)) return isMix(value) || (typeof value === 'string' && optionsOf(param).includes(value)) ? value : restOf(param);
  return typeof value === 'number' && Number.isFinite(value) ? clampParam(param, value) : restOf(param);
}

/**
 * The time inside a clip (0…duration) for a time of playing it, by its loop. In a loop, the end of each round is the
 * end (not the start), so a key saved at the end and the last frame of a strip talk about the same moment.
 * @param {DocObject} clip @param {number} t
 */
export function localTime(clip, t) {
  const d = Number(clip.duration ?? 1);
  if (!(d > 0) || !Number.isFinite(t)) return 0;
  /** @param {number} x @param {number} m */
  const wrap = (x, m) => {
    const r = x % m;
    return r < 0 ? r + m : r;
  };
  if (clip.loop === 'loop') {
    const r = wrap(t, d);
    return r === 0 && t > 0 ? d : r;
  }
  if (clip.loop === 'pingpong') {
    const cycle = wrap(t, 2 * d);
    return cycle <= d ? cycle : 2 * d - cycle;
  }
  return Math.max(0, Math.min(d, t));
}

/** "#rrggbb" as its three channels. @param {string} c */
const channels = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

/** Three channels as "#rrggbb", each kept from 0 to 255. @param {number[]} rgb */
const hex = (rgb) => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;

/**
 * The value between two keys' values, `w` of the way.
 * @param {Kind} kind @param {unknown} a @param {unknown} b @param {number} w
 */
function between(kind, a, b, w) {
  if (kind === 'number' && typeof a === 'number' && typeof b === 'number') return a + (b - a) * w;
  if (kind === 'color' && typeof a === 'string' && typeof b === 'string') {
    const [ca, cb] = [channels(a), channels(b)];
    const k = Math.min(1, Math.max(0, w));
    return hex(ca.map((v, i) => v + (cb[i] - v) * k));
  }
  // A color to or from none, and what is discrete, change at the next key.
  return w >= 1 ? b : a;
}

/** @typedef {{ up: number, long: number }} Stretch what a smooth stretch goes up, and its seconds */

/** The speed through a key between two stretches: none where it turns or stops; never so much that it goes past a key. @param {Stretch | null} a @param {Stretch | null} b */
function speedBetween(a, b) {
  if (!a || !b || a.up * b.up <= 0) return 0;
  // Fritsch and Butland's mean of both slopes, as in a monotone cubic.
  const [wa, wb] = [a.long + 2 * b.long, 2 * a.long + b.long];
  return (wa + wb) / ((wa * a.long) / a.up + (wb * b.long) / b.up);
}

/**
 * The value at t between key i and the next, on a `smooth` stretch: through the keys without slowing down, stopping
 * only where the movement turns or ends (a stretch with another curve ends it).
 * @param {Key[]} keys @param {number} i @param {number} t @param {(value: unknown) => number | null} read a key's number
 * @param {Round | null} round
 */
function smoothNumber(keys, i, t, read, round) {
  /** @param {number} k @returns {Stretch | null} */
  const stretch = (k) => {
    if (k < 0 || k + 1 >= keys.length || keys[k].ease !== 'smooth') return null;
    const [a, b] = [read(keys[k].value), read(keys[k + 1].value)];
    return a === null || b === null ? null : { up: b - a, long: keys[k + 1].t - keys[k].t };
  };
  const at = (/** @type {number} */ time) => keys.findIndex((k) => Math.abs(k.t - time) < 1e-3);
  const [from, to] = round ? [at(round.from), at(round.to)] : [-1, -1];
  // A round that ends as it starts: one speed at both ends, whether it comes in, goes round or goes out.
  const closes = from >= 0 && to >= from && read(keys[from].value) === read(keys[to].value);
  /** @param {number} k */
  const speed = (k) => {
    if (!closes || (k !== from && k !== to)) return speedBetween(stretch(k - 1), stretch(k));
    if (from === to) return 0; // it stays still there
    let v = speedBetween(stretch(to - 1), stretch(from));
    for (const [there, side] of /** @type {[boolean, Stretch | null][]} */ ([[from > 0, stretch(from - 1)], [!!round?.leaves, stretch(to)]])) {
      if (!there) continue;
      const slope = side ? side.up / side.long : 0;
      v = slope * v <= 0 ? 0 : Math.sign(v) * Math.min(Math.abs(v), 3 * Math.abs(slope));
    }
    return v;
  };
  const [a, b] = [/** @type {number} */ (read(keys[i].value)), /** @type {number} */ (read(keys[i + 1].value))];
  const h = keys[i + 1].t - keys[i].t;
  const x = (t - keys[i].t) / h;
  const y = 1 - x;
  return a * y * y * (1 + 2 * x) + b * x * x * (1 + 2 * y) + h * x * y * (speed(i) * y - speed(i + 1) * x);
}

/** A smooth stretch's value: a number, or a color by its channels. @param {Key[]} keys @param {number} i @param {number} t @param {Kind} kind @param {Round | null} round */
function smoothValue(keys, i, t, kind, round) {
  const [a, b] = [keys[i].value, keys[i + 1].value];
  if (kind === 'number' && typeof a === 'number' && typeof b === 'number') return smoothNumber(keys, i, t, (v) => (typeof v === 'number' ? v : null), round);
  if (kind === 'color' && typeof a === 'string' && typeof b === 'string') {
    return hex([0, 1, 2].map((c) => smoothNumber(keys, i, t, (v) => (typeof v === 'string' ? channels(v)[c] : null), round)));
  }
  return a;
}

/**
 * A track's value at time t (inside the clip), from the setup's value at 0 when it has no key there.
 * @param {Key[]} keys in order @param {number} t @param {Kind} kind @param {unknown} setup
 * @param {Round | null} [round] what its clip goes round, for the smooth keys at its ends
 * @param {boolean} [whole] the setup at 0 is already in the keys, if it has to be (snappedKeys)
 */
export function trackValue(keys, t, kind, setup, round = null, whole = false) {
  const first = keys[0];
  if (!first) return setup;
  // The setup at 0 is one more key of a movement that begins smooth.
  if (!whole && first.ease === 'smooth' && first.t > 0) return trackValue([{ t: 0, value: setup, ease: 'smooth' }, ...keys], Math.max(0, t), kind, setup, round);
  if (t >= /** @type {Key} */ (keys.at(-1)).t) return /** @type {Key} */ (keys.at(-1)).value;
  if (t < first.t) {
    // Before its first key: from the setup at 0, in a straight line.
    return first.t > 0 && t > 0 ? between(kind, setup, first.value, t / first.t) : first.t > 0 ? setup : first.value;
  }
  let [lo, hi] = [0, keys.length - 1];
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (keys[m].t <= t) lo = m;
    else hi = m;
  }
  const [a, b] = [keys[lo], keys[hi]];
  if (a.ease === 'smooth') return smoothValue(keys, lo, t, kind, round);
  return between(kind, a.value, b.value, eased(a.ease, (t - a.t) / (b.t - a.t)));
}

/** Whether a clip is a scene (Animate: only its keys), not a puppet clip or a pose. @param {DocObject} clip */
export const isScene = (clip) => (clip.usage ?? 'scene') === 'scene';

/** Whether a clip is a pose: a Puppet still shape a param blends in (Puppet lists them apart from its clips). @param {DocObject} clip */
export const isPose = (clip) => clip.usage === 'pose';

/** Whether a clip is a puppet clip: one an app plays live, that can key params (not a scene, nor a pose). @param {DocObject} clip */
export const isPuppet = (clip) => clip.usage === 'puppet';

/** @param {DocObject} clip @returns {Tracks} */
export const tracksOf = (clip) => /** @type {Tracks} */ (clip.tracks ?? {});

/**
 * @typedef {{ at: number | string, pose: string | null }} Stop
 */

/** A param's stops. @param {DocObject} param @returns {Stop[]} */
export const stopsOf = (param) => /** @type {Stop[]} */ (Array.isArray(param.stops) ? param.stops : []);

/**
 * How much of each pose a param shows at a value (decision 15): an enum, the poses of its option at 1; a number param,
 * the stops at the two values around it, by nearness (before the first stop and past the last, that stop holds). A
 * stop with no pose (the setup) shows nothing, and poses at one value share its weight. A pad: the 4 places of its grid
 * around its point, bilinear (as Live2D's keyforms on two params).
 * @param {DocObject} param @param {unknown} value
 * @returns {Map<string, number>} pose id → weight (0 to 1), only the poses that show
 */
export function poseWeights(param, value) {
  /** @type {Map<string, number>} */
  const out = new Map();
  const stops = stopsOf(param);
  /** @param {number | string} at @param {number} w */
  const add = (at, w) => {
    if (w <= 0) return;
    for (const s of stops) if (s.at === at && s.pose) out.set(s.pose, (out.get(s.pose) ?? 0) + w);
  };
  if (hasOptions(param)) {
    for (const [option, w] of isMix(value) ? Object.entries(value.mix) : [[/** @type {string} */ (value), 1]]) add(/** @type {string} */ (option), Number(w));
    return out;
  }
  if (param.kind === 'pad') {
    const { x, y } = /** @type {PadValue} */ (paramValue(param, value));
    // The cell of the grid the point is in, and how far across it.
    const [x0, y0] = [x < 0 ? -1 : 0, y < 0 ? -1 : 0];
    const [fx, fy] = [x - x0, y - y0];
    add(cellAt(x0, y0), (1 - fx) * (1 - fy));
    add(cellAt(x0 + 1, y0), fx * (1 - fy));
    add(cellAt(x0, y0 + 1), (1 - fx) * fy);
    add(cellAt(x0 + 1, y0 + 1), fx * fy);
    return out;
  }
  const values = [...new Set(stops.map((s) => s.at).filter((a) => typeof a === 'number'))].sort((a, b) => a - b);
  if (!values.length) return out;
  const v = Number(value);
  if (!(v > values[0])) add(values[0], 1);
  else if (!(v < /** @type {number} */ (values.at(-1)))) add(/** @type {number} */ (values.at(-1)), 1);
  else {
    let i = 0;
    while (values[i + 1] <= v) i++;
    const [lo, hi] = [values[i], values[i + 1]];
    const w = (v - lo) / (hi - lo);
    add(lo, 1 - w);
    add(hi, w);
  }
  return out;
}

/**
 * What is animated at a moment: the played clip at t, the params, and the poses their stops blend in.
 * @param {Doc} doc @param {Moment} [moment]
 * @returns {Values}
 */
export function evaluate(doc, { clip = null, t = 0, layers, params = {}, poses = true, exact = false } = {}) {
  const rig = rigOf(doc);
  /** @type {Values} */
  const values = {};
  const played = playedOf(rig, clip, t, layers, exact ? 0 : drawingsOf(doc));
  /** @type {Set<string>} "target property" a played clip has a track on */
  const playedOwn = new Set();
  for (const { clip: c, local, weight, keysOf, round, whole } of played) {
    for (const track of c.tracks) {
      if (track.isParam) continue;
      const v = trackValue(keysOf(track), local, track.kind, track.setup, round, whole);
      const own = (values[track.target] ??= {});
      own[track.property] = over(track.kind, track.property in own ? own[track.property] : track.setup, v, weight);
      // A clip under half weight leaves what is not a number or color to what is below, a pose's value too.
      if (weight >= 0.5) playedOwn.add(`${track.target} ${track.property}`);
    }
  }
  if (played.length === 1 && isScene(played[0].clip.clip)) return values;
  if (!poses) return values;
  const shown = new Set(played.map((p) => p.clip));
  const blended = paramsOf(rig, played, params);
  for (const [id, param] of rig.params) {
    if (!stopsOf(param).length) continue;
    for (const [poseId, w] of poseWeights(param, blended[id])) {
      const pose = rig.clips.get(poseId);
      if (!pose || shown.has(pose)) continue;
      const end = Number(pose.clip.duration ?? 1);
      for (const track of pose.tracks) {
        if (track.isParam) continue;
        const v = trackValue(track.keys, end, track.kind, track.setup);
        // The mouth's shape shows over another param's, even when it is the setup's own.
        if (v === track.setup && !(track.kind === 'discrete' && param.kind === 'lipsync')) continue;
        const own = (values[track.target] ??= {});
        const now = track.property in own ? own[track.property] : track.setup;
        own[track.property] = added(track.kind, now, v, track.setup, w, playedOwn.has(`${track.target} ${track.property}`));
      }
    }
  }
  return values;
}

/**
 * @typedef {{ local: number, keysOf: (track: RigTrack) => Key[], round: Round | null, whole: boolean }} Seen a clip's time inside
 *   it, and its tracks' keys and its round as they go with that time; whole: trackValue's
 * @typedef {Seen & { clip: RigClip, weight: number }} Played
 */

/**
 * The clips that play: one clip at t (weight 1), or live layers; each with its time inside it.
 * @param {Rig} rig @param {string | null} clip @param {number} t @param {Layer[] | undefined} layers
 * @param {number} n the drawings a second, 0 on every frame
 * @returns {Played[]}
 */
function playedOf(rig, clip, t, layers, n) {
  /** @type {Layer[]} */
  const list = layers ?? (clip ? [{ clip, t, weight: 1 }] : []);
  return list.flatMap((l) => {
    const c = rig.clips.get(l.clip);
    return c && l.weight > 0 ? [{ clip: c, weight: Math.min(1, l.weight), ...(n ? drawnOf(c, l, n) : exactOf(c, l.t)) }] : [];
  });
}

/** A clip at the very moment t. @param {RigClip} c @param {number} t @returns {Seen} */
const exactOf = (c, t) => ({ local: localTime(c.clip, t), keysOf: (track) => track.keys, round: c.round, whole: false });

/**
 * A clip at the drawing that is seen at a layer's time: each key in the drawing nearest to it. The rounds of a loop need
 * not start on a drawing, so its keys go to the drawings of the round it is in, and its pace stays.
 * @param {RigClip} c @param {Layer} layer @param {number} n @returns {Seen}
 */
function drawnOf(c, { t, before = 0, still = false }, n) {
  const { clip } = c;
  const d = Number(clip.duration ?? 1);
  const cycles = clip.loop === 'loop' || clip.loop === 'pingpong';
  // What stays still is seen as it is, and so is the end of a clip, where its last keys are.
  if (still || isPose(clip) || !(d > 0) || isEnd(clip, t)) return exactOf(c, t);
  const at = drawingAt(before + t, n);
  let local = at - before;
  /** @type {number | undefined} */
  let back;
  if (cycles) {
    local = localTime(clip, at);
    before = at - local;
    if (clip.loop === 'pingpong') {
      before = Math.floor(at / (2 * d) + 1e-9) * 2 * d;
      if (at - before > d) back = 2 * d;
    }
  }
  const { round } = c;
  return {
    whole: true,
    local: Math.round(local * 1e9) / 1e9,
    keysOf: (track) => snappedKeys(track.keys, track.setup, n, before, endOf(clip), back),
    round: round && { ...round, from: nearestDrawing(before + round.from, n) - before, to: nearestDrawing(before + round.to, n) - before },
  };
}

/**
 * A layer's value over what is below, by its weight: numbers and colors part of the way, what is discrete from 0.5.
 * @param {Kind} kind @param {unknown} below @param {unknown} v @param {number} w
 */
function over(kind, below, v, w) {
  if (w >= 1) return v;
  if (kind === 'number' && typeof below === 'number' && typeof v === 'number') return below + (v - below) * w;
  if (kind === 'color' && typeof below === 'string' && typeof v === 'string') return between(kind, below, v, w);
  return w >= 0.5 ? v : below;
}

/**
 * The params' values: each from the outside value (else its rest) toward what the played clips key, by their weight.
 * @param {Rig} rig @param {Played[]} played @param {Params} params
 * @returns {Params}
 */
function paramsOf(rig, played, params) {
  /** @type {Params} */
  const out = {};
  for (const [id, param] of rig.params) {
    let v = /** @type {unknown} */ (paramValue(param, params[id]));
    for (const { clip, local, weight, keysOf, round, whole } of played) {
      /** @type {Record<string, unknown>} */
      const keyed = {};
      for (const track of clip.tracks) if (track.isParam && track.target === id) keyParam(keyed, track, trackValue(keysOf(track), local, track.kind, track.setup, round, whole));
      if (!(id in keyed)) continue;
      const k = withKeyed(param, v, keyed[id]);
      if (param.kind === 'pad') {
        const [a, b] = [/** @type {PadValue} */ (paramValue(param, v)), /** @type {PadValue} */ (paramValue(param, k))];
        v = { x: over('number', a.x, b.x, weight), y: over('number', a.y, b.y, weight) };
      } else v = over(hasOptions(param) ? 'discrete' : 'number', v, k, weight);
    }
    const value = paramValue(param, v);
    if (value !== null) out[id] = /** @type {Params[string]} */ (value);
  }
  return out;
}

/**
 * What a pose's value at weight w makes of what is there: numbers and colors add w times its difference from the
 * setup; what is discrete takes it from w 0.5, unless the played clip keys it.
 * @param {Kind} kind @param {unknown} now @param {unknown} v @param {unknown} setup @param {number} w @param {boolean} keyed
 */
function added(kind, now, v, setup, w, keyed) {
  if (kind === 'number' && typeof now === 'number' && typeof v === 'number' && typeof setup === 'number') return now + (v - setup) * w;
  if (kind === 'color' && typeof now === 'string' && typeof v === 'string' && typeof setup === 'string') {
    const [n, c, s] = [channels(now), channels(v), channels(setup)];
    return hex(n.map((x, i) => x + (c[i] - s[i]) * w));
  }
  return keyed || w < 0.5 ? now : v;
}

/**
 * What a played clip keys of a param: its value, or a pad's x or y.
 * @param {Record<string, unknown>} keyed @param {RigTrack} track @param {unknown} v
 */
function keyParam(keyed, track, v) {
  if (track.property === 'value') keyed[track.target] = v;
  else keyed[track.target] = { .../** @type {object} */ (keyed[track.target] ?? {}), [track.property]: v };
}

/**
 * A param's value with what the played clip keys over what was set: a pad keyed on one axis keeps the other.
 * @param {DocObject} param @param {unknown} set @param {unknown} keyed
 */
function withKeyed(param, set, keyed) {
  if (keyed === undefined) return set;
  return param.kind === 'pad' ? { .../** @type {object} */ (paramValue(param, set)), .../** @type {object} */ (keyed) } : keyed;
}

/**
 * The params' values at a moment: what a playing clip keys, else what was set, else their rest.
 * @param {Doc} doc @param {Moment} [moment]
 * @returns {Params}
 */
export function paramsAt(doc, { clip = null, t = 0, layers, params = {}, exact = false } = {}) {
  const rig = rigOf(doc);
  const now = paramsOf(rig, playedOf(rig, clip, t, layers, exact ? 0 : drawingsOf(doc)), params);
  // A mix of options is said as the one that shows most.
  for (const [id, v] of /** @type {[string, unknown][]} */ (Object.entries(now))) if (isMix(v)) now[id] = Object.entries(v.mix).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  return now;
}

// ---------- The rig: what each frame needs, found once per document ----------

/**
 * @typedef {{ target: string, property: string, kind: Kind, setup: unknown, keys: Key[], isParam: boolean }} RigTrack
 * @typedef {{ clip: DocObject, tracks: RigTrack[], round: Round | null }} RigClip
 * @typedef {{ clips: Map<string, RigClip>, params: Map<string, DocObject> }} Rig
 */

/** @type {WeakMap<Doc, Rig>} */
const RIGS = new WeakMap();

/**
 * The clips with their tracks resolved (each one's kind and setup value) and the params, found once
 * per document object: a document is never changed in place (operations give a new one), so each frame of the same
 * document only walks this.
 * @param {Doc} doc @returns {Rig}
 */
export function rigOf(doc) {
  const known = RIGS.get(doc);
  if (known) return known;
  /** @type {Rig} */
  const rig = { clips: new Map(), params: new Map() };
  // The lipsync last: where the mouth and another param change the same switch, the mouth shows.
  const params = doc.objects.filter((o) => o.type === 'param');
  for (const o of [...params.filter((p) => p.kind !== 'lipsync'), ...params.filter((p) => p.kind === 'lipsync')]) rig.params.set(o.id, o);
  for (const clip of doc.objects) {
    if (clip.type !== 'clip') continue;
    /** @type {RigTrack[]} */
    const tracks = [];
    for (const [target, properties] of Object.entries(tracksOf(clip))) {
      for (const [property, keys] of Object.entries(properties)) {
        const channel = channelOf(doc, target, property);
        if (!channel || !Array.isArray(keys) || !keys.length) continue;
        tracks.push({ target, property, kind: channel.kind, setup: setupValue(doc, target, property), keys, isParam: rig.params.has(target) });
      }
    }
    rig.clips.set(clip.id, { clip, tracks, round: roundOf(clip) });
  }
  RIGS.set(doc, rig);
  return rig;
}

/**
 * A test pose (bones turned by some degrees from the setup, as Manipulate Bones' Try and `--turn` give it) as values,
 * on top of other values when given (`--turn` with a clip: the turns add to what the clip shows).
 * @param {Doc} doc @param {Record<string, number> | undefined} turns @param {Values} [base]
 * @returns {Values | undefined}
 */
export function turnValues(doc, turns, base = {}) {
  if (!turns) return undefined;
  /** @type {Values} */
  const values = { ...base };
  for (const [id, degrees] of Object.entries(turns)) {
    const bone = findObject(doc, id);
    if (bone?.type === 'bone' && degrees) values[id] = { ...values[id], rotation: Number(values[id]?.rotation ?? bone.rotation ?? 0) + degrees };
  }
  return values;
}
