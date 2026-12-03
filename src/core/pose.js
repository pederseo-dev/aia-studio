// Animation (decision 14 in docs/rebuild.md): what a document looks like at a moment of a clip, with some params.
// One evaluator for the editor, `aia render`, the runtime and, later, the export:
//
//   setup → the played clip at t (absolute values; its param tracks set those params)
//         → the params (the played clip's, else the outside value, else the param's rest)
//         → each clip a param drives, at the time its param puts it, adds its difference from the setup
//
// A scene (usage "scene", Animate mode) stops after the first line: it plays the setup and its own keys, nothing
// else, so what is seen is what is exported. Params and drivers are Puppet's.
//
// A clip's tracks are { target: { property: [ { t, value, ease } ] } }. Time 0 is the setup, as in Moho: a track with
// no key at 0 starts from the setup's value. The curve of a key applies to the stretch leaving it. Numbers (and a
// point's x, y) interpolate and add; colors do it per channel; what is discrete (visible, a switch's active) changes
// at the next key, and from a driven clip only where the played clip has no track on it.
//
// evaluate gives the animated values ({ target: { property: value } }); posedDoc (skeleton.js) gives the document
// with them, the bones moving what is bound to them.

import { findObject } from './document.js';
import { pointOf, POINT_REF } from './points.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {'linear' | 'step' | 'ease-in' | 'ease-out' | 'ease-in-out' | [number, number, number, number]} Ease
 * @typedef {{ t: number, value: unknown, ease?: Ease }} Key
 * @typedef {Record<string, Record<string, Key[]>>} Tracks
 * @typedef {'number' | 'color' | 'discrete'} Kind
 * @typedef {{ kind: Kind, default: unknown, min?: number, max?: number }} Channel
 * @typedef {Record<string, Record<string, unknown>>} Values what is animated: { target: { property: value } }
 * @typedef {Record<string, number | string>} Params
 * @typedef {{ clip?: string | null, t?: number, params?: Params }} Moment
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
  param: { value: { kind: 'number', default: 0 } },
});

/** The named curves, as CSS's cubic-beziers. @type {Record<string, [number, number, number, number]>} */
const NAMED = { 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1] };

/** The names a key's ease takes. */
export const EASES = ['linear', 'step', ...Object.keys(NAMED)];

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
  if (found.type === 'param' && found.object?.kind === 'enum') return /** @type {Channel} */ ({ kind: 'discrete', default: null });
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
  if (found.type === 'param') return restOf(object);
  const own = object[property];
  return own === undefined ? ANIMATABLE[found.type]?.[property]?.default : own;
}

/** A param's value when nobody sets it. @param {DocObject} param @returns {number | string | null} */
export function restOf(param) {
  if (param.kind === 'enum') {
    const options = optionsOf(param);
    return typeof param.initial === 'string' && options.includes(param.initial) ? param.initial : (options[0] ?? null);
  }
  return clampParam(param, Number(param.default ?? 0));
}

/** @param {DocObject} param @returns {string[]} */
const optionsOf = (param) => (Array.isArray(param.options) ? param.options.map(String) : []);

/** A number param's value kept from its min to its max. @param {DocObject} param @param {number} v */
function clampParam(param, v) {
  const [min, max] = [Number(param.min ?? 0), Number(param.max ?? 1)];
  return Math.min(Math.max(min, max), Math.max(Math.min(min, max), v));
}

/**
 * A param's value from what someone set: kept in its range, an option of its enum; its rest otherwise.
 * @param {DocObject} param @param {unknown} value
 */
function paramValue(param, value) {
  if (param.kind === 'enum') return typeof value === 'string' && optionsOf(param).includes(value) ? value : restOf(param);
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

/**
 * A track's value at time t (inside the clip), from the setup's value at 0 when it has no key there.
 * @param {Key[]} keys in order @param {number} t @param {Kind} kind @param {unknown} setup
 */
export function trackValue(keys, t, kind, setup) {
  const first = keys[0];
  if (!first) return setup;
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
  return between(kind, a.value, b.value, eased(a.ease, (t - a.t) / (b.t - a.t)));
}

/** Whether a clip is a scene (Animate: only its keys), not a puppet clip. @param {DocObject} clip */
export const isScene = (clip) => (clip.usage ?? 'scene') === 'scene';

/** A clip can key params: a puppet clip that plays (not a scene, nor a clip a param drives). @param {DocObject} clip */
export const keysParams = (clip) => !isScene(clip) && !clip.driver;

/** @param {DocObject} clip @returns {Tracks} */
export const tracksOf = (clip) => /** @type {Tracks} */ (clip.tracks ?? {});

/**
 * Where a param puts the clip it drives: 0 at its `from` (its rest), the clip's end at its `to`.
 * @param {DocObject} clip @param {DocObject} param @param {unknown} value
 */
export function drivenTime(clip, param, value) {
  const driver = /** @type {{ from?: number, to?: number, equals?: string }} */ (clip.driver);
  const d = Number(clip.duration ?? 1);
  if (param.kind === 'enum') return value === driver.equals ? d : 0;
  const [from, to] = [Number(driver.from ?? 0), Number(driver.to ?? 1)];
  const v = Number(value);
  const f = from === to ? (v >= from ? 1 : 0) : (v - from) / (to - from);
  return Math.min(1, Math.max(0, f)) * d;
}

/**
 * What is animated at a moment: the played clip at t, the params, and what the clips they drive add.
 * @param {Doc} doc @param {Moment} [moment]
 * @returns {Values}
 */
export function evaluate(doc, { clip = null, t = 0, params = {} } = {}) {
  const rig = rigOf(doc);
  /** @type {Values} */
  const values = {};
  const played = clip ? rig.clips.get(clip) : undefined;
  /** @type {Set<string>} "target property" the played clip has a track on */
  const playedOwn = new Set();
  /** @type {Record<string, unknown>} the params a playing clip keys */
  const keyedParams = {};
  if (played) {
    const local = localTime(played.clip, t);
    for (const track of played.tracks) {
      const v = trackValue(track.keys, local, track.kind, track.setup);
      if (track.isParam) keyedParams[track.target] = v;
      else (values[track.target] ??= {})[track.property] = v;
      playedOwn.add(`${track.target} ${track.property}`);
    }
    if (isScene(played.clip)) return values;
  }
  for (const driven of rig.driven) {
    if (driven === played) continue;
    const param = rig.params.get(driven.param);
    if (!param) continue;
    const value = paramValue(param, driven.param in keyedParams ? keyedParams[driven.param] : params[driven.param]);
    const local = drivenTime(driven.clip, param, value);
    for (const track of driven.tracks) {
      if (track.isParam) continue;
      const v = trackValue(track.keys, local, track.kind, track.setup);
      if (v === track.setup) continue;
      const own = (values[track.target] ??= {});
      const now = track.property in own ? own[track.property] : track.setup;
      own[track.property] = added(track.kind, now, v, track.setup, playedOwn.has(`${track.target} ${track.property}`));
    }
  }
  return values;
}

/**
 * What a driven clip's value makes of what is there: numbers and colors add its difference from the setup; what is
 * discrete takes it, unless the played clip keys it.
 * @param {Kind} kind @param {unknown} now @param {unknown} v @param {unknown} setup @param {boolean} keyed
 */
function added(kind, now, v, setup, keyed) {
  if (kind === 'number' && typeof now === 'number' && typeof v === 'number' && typeof setup === 'number') return now + v - setup;
  if (kind === 'color' && typeof now === 'string' && typeof v === 'string' && typeof setup === 'string') {
    const [n, c, s] = [channels(now), channels(v), channels(setup)];
    return hex(n.map((x, i) => x + c[i] - s[i]));
  }
  return keyed ? now : v;
}

/**
 * The params' values at a moment: what a playing clip keys, else what was set, else their rest.
 * @param {Doc} doc @param {Moment} [moment]
 * @returns {Params}
 */
export function paramsAt(doc, { clip = null, t = 0, params = {} } = {}) {
  const rig = rigOf(doc);
  const played = clip ? rig.clips.get(clip) : undefined;
  /** @type {Record<string, unknown>} */
  const keyed = {};
  if (played) {
    const local = localTime(played.clip, t);
    for (const track of played.tracks) if (track.isParam) keyed[track.target] = trackValue(track.keys, local, track.kind, track.setup);
  }
  /** @type {Params} */
  const out = {};
  for (const [id, param] of rig.params) {
    const v = paramValue(param, id in keyed ? keyed[id] : params[id]);
    if (v !== null) out[id] = v;
  }
  return out;
}

// ---------- The rig: what each frame needs, found once per document ----------

/**
 * @typedef {{ target: string, property: string, kind: Kind, setup: unknown, keys: Key[], isParam: boolean }} RigTrack
 * @typedef {{ clip: DocObject, tracks: RigTrack[], param?: string }} RigClip
 * @typedef {{ clips: Map<string, RigClip>, driven: RigClip[], params: Map<string, DocObject> }} Rig
 */

/** @type {WeakMap<Doc, Rig>} */
const RIGS = new WeakMap();

/**
 * The clips with their tracks resolved (each one's kind and setup value), the driven ones and the params, found once
 * per document object: a document is never changed in place (operations give a new one), so each frame of the same
 * document only walks this.
 * @param {Doc} doc @returns {Rig}
 */
export function rigOf(doc) {
  const known = RIGS.get(doc);
  if (known) return known;
  /** @type {Rig} */
  const rig = { clips: new Map(), driven: [], params: new Map() };
  for (const o of doc.objects) if (o.type === 'param') rig.params.set(o.id, o);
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
    const driver = /** @type {{ param?: unknown } | null | undefined} */ (clip.driver);
    /** @type {RigClip} */
    const entry = { clip, tracks, ...(typeof driver?.param === 'string' ? { param: driver.param } : {}) };
    rig.clips.set(clip.id, entry);
    if (entry.param && !isScene(clip)) rig.driven.push(entry);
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
