// The rules that keep clips and params coherent with the rest of the document (decisions 14 and 15), checked and
// mended by the store for every origin, as the points, switches and bones are:
// - a clip's track names an object or a named point of its own that can be animated, with values that fit, at times
//   inside the clip; a param's stop names a pose (or null, the setup) at a value of its range or one of its options;
// - renaming an object, a point, a param or a pose follows into the tracks and stops;
// - deleting what a track animates (or a switch's variant a key shows) drops it, and a stop whose pose or option is
//   gone (or that no longer fits the param) goes; undo brings them back;
// - only a puppet clip plays now and then or holds, with its marks in order inside it; a character has one lipsync (src/core/lipsync.js).

import { childrenOf, findObject } from './document.js';
import { ANIMATABLE, HOLD, NOW_AND_THEN, PAD_CELLS, channelOf, evaluate, hasOptions, holdOf, isPose, isScene, isPuppet, paramProps, rangeOf, restOf, roundOf, setupValue, stopsOf, targetOf, trackValue, tracksOf } from './pose.js';
import { POINT_REF, nextPointName } from './points.js';
import { scriptNamesError } from './lipsync.js';
import { CHARACTER_PROPS } from './voice.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./operations.js').Operation} Operation
 * @typedef {import('./pose.js').Tracks} Tracks
 * @typedef {import('./pose.js').Key} Key
 */

const COLOR = /^#[0-9a-f]{6}$/i;

/** What a target can animate, for a message. @param {Doc} doc @param {string} target */
function animatableList(doc, target) {
  const found = targetOf(doc, target);
  if (!found) return '';
  if (found.type === 'point') return 'x, y';
  if (found.type === 'param') return paramProps(found.object).join(', ');
  return Object.keys(ANIMATABLE[found.type] ?? {}).filter((p) => channelOf(doc, target, p)).join(', ') || 'nothing';
}

/**
 * Why a key's value does not fit its target's property, or null.
 * @param {Doc} doc @param {string} target @param {string} property @param {unknown} value
 */
export function keyValueError(doc, target, property, value) {
  const channel = channelOf(doc, target, property);
  const found = targetOf(doc, target);
  if (!channel || !found) return 'cannot be animated';
  if (found.type === 'param') {
    const param = /** @type {DocObject} */ (found.object);
    if (hasOptions(param)) {
      const options = Array.isArray(param.options) ? param.options : [];
      return typeof value === 'string' && options.includes(value) ? null : `must be an option of ${target}: ${options.join(', ') || '(it has none)'}`;
    }
    if (param.kind !== 'pad') return typeof value === 'number' && Number.isFinite(value) ? null : 'must be a number';
  }
  if (property === 'active') {
    if (value === null) return null;
    const variants = childrenOf(doc, target).map((c) => c.id);
    return typeof value === 'string' && variants.includes(value) ? null : `must be a layer inside ${target} (inside it: ${variants.join(', ') || 'nothing'}), or null for the first`;
  }
  if (channel.kind === 'discrete') return typeof value === 'boolean' ? null : 'must be true or false';
  if (channel.kind === 'color') return value === null || (typeof value === 'string' && COLOR.test(value)) ? null : 'must be a color like "#ff8800", or null for none';
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'must be a number';
  if (channel.min !== undefined && value < channel.min) return `must be at least ${channel.min}`;
  if (channel.max !== undefined && value > channel.max) return `must be at most ${channel.max}`;
  return null;
}

/**
 * Why a track's target or property cannot be animated, or null.
 * @param {Doc} doc @param {string} target @param {string} property
 */
export function channelError(doc, target, property) {
  if (channelOf(doc, target, property)) return null;
  if (POINT_REF.test(target)) {
    if (!targetOf(doc, target)) return `there is no named point ${target} of its own (name it first; a shared point is animated where it is owned)`;
    return `a point animates x and y, not ${property}`;
  }
  const object = findObject(doc, target);
  if (!object) return `there is no object "${target}"`;
  const can = animatableList(doc, target);
  return can === 'nothing' || !can ? `a ${object.type} is not animated` : `a ${object.type}'s ${property} is not animated (it animates: ${can})`;
}

/**
 * What is wrong with the clips of a document, or null.
 * @param {Doc} doc
 */
export function clipsError(doc) {
  for (const clip of doc.objects) {
    if (clip.type !== 'clip') continue;
    if (clip.loop === NOW_AND_THEN && !isPuppet(clip)) return `clip ${clip.id}: only a puppet clip plays ${NOW_AND_THEN}`;
    if (clip.loop === HOLD && !isPuppet(clip)) return `clip ${clip.id}: only a puppet clip holds`;
    const duration = Number(clip.duration ?? 1);
    if (clip.loop === HOLD) {
      const [from, to] = holdOf(clip);
      if (from > to + 1e-9) return `clip ${clip.id}: its hold ends (${to} s) before it starts (${from} s)`;
      if (to > duration + 1e-9) return `clip ${clip.id}: its hold ends at ${to} s, past the clip's end (duration ${duration})`;
    }
    for (const [target, properties] of Object.entries(tracksOf(clip))) {
      for (const [property, keys] of Object.entries(properties)) {
        const where = `clip ${clip.id}, ${target}.${property}`;
        const problem = channelError(doc, target, property);
        if (problem) return `${where}: ${problem}`;
        if (!isPuppet(clip) && findObject(doc, target)?.type === 'param') {
          return `${where}: ${isScene(clip) ? 'a scene keys no params (params are Puppet\'s; copy a pose as keys instead)' : 'a pose keys no params (params blend poses; a puppet clip that plays can key them)'}`;
        }
        for (const key of keys) {
          if (key.t > duration + 1e-9) return `${where}: a key at ${key.t} s is past the clip's end (duration ${duration})`;
          const bad = keyValueError(doc, target, property, key.value);
          if (bad) return `${where}, the key at ${key.t} s: ${bad}`;
        }
      }
    }
  }
  return stopsProblem(doc) ?? scriptNamesError(doc);
}

/**
 * Why a param's stop does not fit the document, or null: its pose is a pose, its at a value of its range or one of
 * its options.
 * @param {Doc} doc @param {DocObject} param @param {import('./pose.js').Stop} stop
 */
export function stopError(doc, param, stop) {
  if (stop.pose !== null) {
    const pose = findObject(doc, stop.pose);
    if (!pose) return `there is no pose "${stop.pose}"`;
    if (pose.type !== 'clip' || !isPose(pose)) return `${stop.pose} is not a pose (a clip with usage "pose")`;
  }
  if (hasOptions(param)) {
    const options = Array.isArray(param.options) ? param.options : [];
    if (typeof stop.at !== 'string' || !options.includes(stop.at)) return `${JSON.stringify(stop.at)} is not an option of ${param.id} (options: ${options.join(', ') || 'none yet'})`;
    return null;
  }
  if (param.kind === 'pad') {
    if (typeof stop.at !== 'string' || !(stop.at in PAD_CELLS)) return `${JSON.stringify(stop.at)} is not a place of ${param.id}'s grid (${Object.keys(PAD_CELLS).join(', ')})`;
    return null;
  }
  const [min, max] = rangeOf(param);
  if (typeof stop.at !== 'number') return `${param.id} is a number param, so a stop is at a value, like 1, not "${stop.at}"`;
  if (stop.at < Math.min(min, max) - 1e-9 || stop.at > Math.max(min, max) + 1e-9) return `${stop.at} is outside ${param.id}'s range (${min} to ${max})`;
  return null;
}

/**
 * What is wrong with the params' stops, or null.
 * @param {Doc} doc
 */
function stopsProblem(doc) {
  for (const param of doc.objects) {
    if (param.type !== 'param') continue;
    for (const stop of stopsOf(param)) {
      const problem = stopError(doc, param, stop);
      if (problem) return `param ${param.id}, the stop at ${JSON.stringify(stop.at)}: ${problem}`;
    }
  }
  return null;
}

/**
 * The tracks of a clip with targets renamed (`from` → `to`, and its points `from.p` → `to.p`), and the keys of a
 * switch's active that showed a renamed variant showing it by its new name. The same object when nothing changes.
 * @param {Doc} doc @param {Tracks} tracks @param {string} from @param {string} to
 * @returns {Tracks}
 */
function renamedTracks(doc, tracks, from, to) {
  let changed = false;
  /** @type {Tracks} */
  const out = {};
  const variantOf = findObject(doc, to)?.parent;
  for (const [target, properties] of Object.entries(tracks)) {
    let name = target;
    if (target === from) name = to;
    else if (target.startsWith(`${from}.`)) name = `${to}${target.slice(from.length)}`;
    /** @type {Record<string, Key[]>} */
    let props = properties;
    if (target === variantOf && properties.active?.some((k) => k.value === from)) {
      props = { ...properties, active: properties.active.map((k) => (k.value === from ? { ...k, value: to } : k)) };
    }
    if (name !== target || props !== properties) changed = true;
    out[name] = props;
  }
  return changed ? out : tracks;
}

/**
 * After an object is renamed (in place, as the rename operation does): what the clips animate and the poses the
 * params' stops show name it by its new id.
 * @param {Doc} doc @param {string} from @param {string} to
 */
export function renameClipRefs(doc, from, to) {
  for (const o of doc.objects) {
    if (o.type === 'clip') {
      const tracks = renamedTracks(doc, tracksOf(o), from, to);
      if (tracks !== o.tracks && o.tracks) o.tracks = tracks;
    }
    if (o.type === 'param' && stopsOf(o).some((s) => s.pose === from)) o.stops = stopsOf(o).map((s) => (s.pose === from ? { ...s, pose: to } : s));
  }
}

/**
 * The ops that make the clips that animate a point animate it by its new name (a point renamed: namePoint in weld.js).
 * @param {Doc} doc @param {string} old "part.point" @param {string} next
 * @returns {Operation[]}
 */
export function renamePointTrackOps(doc, old, next) {
  return doc.objects.flatMap((clip) => {
    const tracks = tracksOf(clip);
    if (clip.type !== 'clip' || !(old in tracks)) return [];
    const renamed = Object.fromEntries(Object.entries(tracks).map(([target, props]) => [target === old ? next : target, props]));
    return [{ op: 'set', target: clip.id, props: { tracks: renamed } }];
  });
}

/**
 * The `set`s that mend the clips a batch left animating what it took away (an object or a point deleted, a variant a
 * key shows gone), and the params whose stops it left without their pose or no longer fitting (another kind, an option
 * gone, a narrower range): those tracks, keys and stops go, and undo brings them back. What the batch sets on a clip's
 * tracks or a param's stops itself is not mended (a typo is refused).
 * @param {Doc} before @param {Doc} after @param {Operation[]} ops the batch
 * @returns {Operation[]}
 */
export function mendClips(before, after, ops) {
  /** @type {Set<string>} */
  const setTracks = new Set();
  /** @type {Set<string>} */
  const setStops = new Set();
  /** @type {Set<string>} */
  const setLoop = new Set();
  for (const op of ops) {
    if (op.props && typeof op.props === 'object' && 'loop' in op.props) setLoop.add(String(op.op === 'create' ? op.id : op.target));
    if (op.op === 'create' && op.type === 'clip') setTracks.add(String(op.id));
    if (op.op === 'create' && op.type === 'param') setStops.add(String(op.id));
    if (op.op !== 'set' || !op.props || typeof op.props !== 'object') continue;
    if ('tracks' in op.props) setTracks.add(String(op.target));
    if ('stops' in op.props) setStops.add(String(op.target));
  }
  /** @type {Operation[]} */
  const mends = [];
  for (const clip of after.objects) {
    if (clip.type === 'param' && !setStops.has(clip.id)) {
      const stops = stopsOf(clip);
      const kept = stops.filter((stop) => !stopError(after, clip, stop));
      if (kept.length !== stops.length) mends.push({ op: 'set', target: clip.id, props: { stops: kept } });
    }
    if (clip.type !== 'clip') continue;
    /** @type {Record<string, unknown>} */
    const props = {};
    // Made a scene or a pose, it cannot play now and then, nor hold.
    if ((clip.loop === NOW_AND_THEN || clip.loop === HOLD) && !isPuppet(clip) && !setLoop.has(clip.id)) props.loop = 'once';
    if (!setTracks.has(clip.id)) {
      /** @type {Tracks} */
      const kept = {};
      let changed = false;
      for (const [target, properties] of Object.entries(tracksOf(clip))) {
        /** @type {Record<string, Key[]>} */
        const keptProps = {};
        for (const [property, keys] of Object.entries(properties)) {
          if (channelError(after, target, property)) {
            changed = true;
            continue;
          }
          const fit = keys.filter((k) => !keyValueError(after, target, property, k.value));
          if (fit.length !== keys.length) changed = true;
          if (fit.length) keptProps[property] = fit;
        }
        if (Object.keys(keptProps).length) kept[target] = keptProps;
      }
      if (changed) props.tracks = kept;
    }
    if (Object.keys(props).length) mends.push({ op: 'set', target: clip.id, props });
  }
  return mends;
}

/** Two times are the same key's (keys are compared to a millisecond). @param {number} a @param {number} b */
export const sameTime = (a, b) => Math.abs(a - b) < 1e-3;

/** A time as the answers and the keys keep it: to a millisecond. @param {number} t */
export const roundTime = (t) => Math.round(t * 1000) / 1000;

/**
 * A clip's tracks with keys put at time t: each entry's key replaces one at the same time or goes in its place. A
 * replaced key keeps its curve unless `ease` is given.
 * @param {Tracks} tracks @param {number} t @param {{ target: string, property: string, value: unknown }[]} entries
 * @param {import('./pose.js').Ease} [ease]
 * @returns {Tracks}
 */
export function withKeys(tracks, t, entries, ease) {
  /** @type {Tracks} */
  const out = { ...tracks };
  for (const { target, property, value } of entries) {
    const props = { ...(out[target] ?? {}) };
    const keys = [...(props[property] ?? [])];
    const at = keys.findIndex((k) => sameTime(k.t, t));
    /** @type {Key} */
    const key = { t: at >= 0 ? keys[at].t : roundTime(t), value };
    const curve = ease ?? (at >= 0 ? keys[at].ease : undefined);
    if (curve && curve !== 'linear') key.ease = curve;
    if (at >= 0) keys[at] = key;
    else {
      const after = keys.findIndex((k) => k.t > t);
      keys.splice(after < 0 ? keys.length : after, 0, key);
    }
    props[property] = keys;
    out[target] = props;
  }
  return out;
}

/**
 * A clip's tracks without some keys: those at time t (all times when it is undefined), of the tracks `which` names
 * ("target.property" or a whole target; all when it is empty). Tracks and targets left with no keys go.
 * @param {Tracks} tracks @param {number | undefined} t @param {string[]} which
 * @returns {{ tracks: Tracks, removed: number }}
 */
export function withoutKeys(tracks, t, which) {
  /** @type {Tracks} */
  const out = {};
  let removed = 0;
  for (const [target, properties] of Object.entries(tracks)) {
    /** @type {Record<string, Key[]>} */
    const kept = {};
    for (const [property, keys] of Object.entries(properties)) {
      const left = isNamed(which, target, property) ? keys.filter((k) => t !== undefined && !sameTime(k.t, t)) : keys;
      removed += keys.length - left.length;
      if (left.length) kept[property] = left;
    }
    if (Object.keys(kept).length) out[target] = kept;
  }
  return { tracks: out, removed };
}

/**
 * A clip's tracks with every time scaled (to stretch it to another duration), each kept to a millisecond.
 * @param {Tracks} tracks @param {number} factor
 * @returns {Tracks}
 */
export function scaledTracks(tracks, factor) {
  return Object.fromEntries(
    Object.entries(tracks).map(([target, properties]) => [
      target,
      Object.fromEntries(Object.entries(properties).map(([property, keys]) => [property, keys.map((k) => ({ ...k, t: roundTime(k.t * factor) }))])),
    ]),
  );
}

/**
 * Whether a track is one `which` names ("target.property" or a whole target; every track when it is empty).
 * @param {string[]} which @param {string} target @param {string} property
 */
const isNamed = (which, target, property) => !which.length || which.includes(target) || which.includes(`${target}.${property}`);

/**
 * A clip's tracks with the keys at time `from` of the tracks `which` names moved to time `to`, each keeping its value
 * and curve. A track that already has a key at `to` is refused (dropping one key on another would lose it).
 * @param {Tracks} tracks @param {number} from @param {number} to @param {string[]} which
 * @returns {{ tracks: Tracks, moved: number }}
 */
export function movedKeys(tracks, from, to, which) {
  /** @type {Tracks} */
  const out = {};
  let moved = 0;
  for (const [target, properties] of Object.entries(tracks)) {
    /** @type {Record<string, Key[]>} */
    const kept = {};
    for (const [property, keys] of Object.entries(properties)) {
      const at = isNamed(which, target, property) ? keys.findIndex((k) => sameTime(k.t, from)) : -1;
      if (at < 0 || sameTime(from, to)) {
        kept[property] = keys;
        continue;
      }
      if (keys.some((k, i) => i !== at && sameTime(k.t, to))) throw new Error(`${target}.${property} already has a key at ${roundTime(to)} s: move or delete that one first`);
      kept[property] = keys.map((k, i) => (i === at ? { ...k, t: roundTime(to) } : k)).sort((a, b) => a.t - b.t);
      moved++;
    }
    out[target] = kept;
  }
  return { tracks: out, moved };
}

/**
 * A clip's tracks with the curve leaving the keys at time t (of the tracks `which` names) changed.
 * @param {Tracks} tracks @param {number} t @param {string[]} which @param {import('./pose.js').Ease} ease
 * @returns {{ tracks: Tracks, changed: number }}
 */
export function easedKeys(tracks, t, which, ease) {
  let changed = 0;
  /** @type {Tracks} */
  const out = {};
  for (const [target, properties] of Object.entries(tracks)) {
    out[target] = Object.fromEntries(
      Object.entries(properties).map(([property, keys]) => [
        property,
        keys.map((k) => {
          if (!isNamed(which, target, property) || !sameTime(k.t, t)) return k;
          changed++;
          const { ease: _old, ...key } = k;
          return ease === 'linear' ? key : { ...key, ease };
        }),
      ]),
    );
  }
  return { tracks: out, changed };
}

/**
 * @typedef {{ target: string, property: string, t: number }} KeyAt one key of a clip
 * @typedef {{ target: string, property: string, at: number, value: unknown, ease?: import('./pose.js').Ease }} CopiedKey
 *   at: seconds after the first of the keys copied with it
 */

/** Whether a key is among some. @param {KeyAt[]} picked @param {string} target @param {string} property @param {number} t */
export const hasKey = (picked, target, property, t) => picked.some((k) => k.target === target && k.property === property && sameTime(k.t, t));

/** The keys of a clip's tracks a function says yes to. @param {Tracks} tracks @param {(key: KeyAt) => boolean} is @returns {KeyAt[]} */
export const keysWhere = (tracks, is) =>
  Object.entries(tracks).flatMap(([target, properties]) =>
    Object.entries(properties).flatMap(([property, keys]) => keys.map((k) => ({ target, property, t: k.t })).filter(is)),
  );

/**
 * A clip's tracks with some keys picked one by one changed (null: taken away). Tracks and targets left with no keys go.
 * @param {Tracks} tracks @param {KeyAt[]} picked @param {(key: Key) => Key | null} change
 * @returns {Tracks}
 */
function changedKeys(tracks, picked, change) {
  /** @type {Tracks} */
  const out = {};
  for (const [target, properties] of Object.entries(tracks)) {
    /** @type {Record<string, Key[]>} */
    const kept = {};
    for (const [property, keys] of Object.entries(properties)) {
      const left = keys.flatMap((k) => (hasKey(picked, target, property, k.t) ? (change(k) ?? []) : k));
      if (left.length) kept[property] = left.sort((a, b) => a.t - b.t);
    }
    if (Object.keys(kept).length) out[target] = kept;
  }
  return out;
}

/** A clip's tracks without the picked keys. @param {Tracks} tracks @param {KeyAt[]} picked */
export const withoutPicked = (tracks, picked) => changedKeys(tracks, picked, () => null);

/** A clip's tracks with the curve leaving the picked keys changed. @param {Tracks} tracks @param {KeyAt[]} picked @param {import('./pose.js').Ease} ease */
export const easedPicked = (tracks, picked, ease) =>
  changedKeys(tracks, picked, ({ ease: _old, ...key }) => (ease === 'linear' ? key : { ...key, ease }));

/**
 * A clip's tracks with the picked keys moved together by some seconds, each keeping its value and curve. Dropping one
 * on a key that is not picked is refused (it would be lost).
 * @param {Tracks} tracks @param {KeyAt[]} picked @param {number} by
 */
export function shiftedKeys(tracks, picked, by) {
  for (const { target, property, t } of picked) {
    const on = (tracks[target]?.[property] ?? []).find((k) => sameTime(k.t, t + by));
    if (on && !hasKey(picked, target, property, on.t)) throw new Error(`${target}.${property} already has a key at ${roundTime(t + by)} s: move or delete that one first`);
  }
  return changedKeys(tracks, picked, (k) => ({ ...k, t: roundTime(k.t + by) }));
}

/** The picked keys, to paste them at another time: values, curves and the times between them. @param {Tracks} tracks @param {KeyAt[]} picked @returns {CopiedKey[]} */
export function copiedKeys(tracks, picked) {
  const start = Math.min(...picked.map((k) => k.t));
  return picked.flatMap(({ target, property, t }) => {
    const key = tracks[target]?.[property]?.find((k) => sameTime(k.t, t));
    return key ? [{ target, property, at: roundTime(key.t - start), value: key.value, ...(key.ease ? { ease: key.ease } : {}) }] : [];
  });
}

/**
 * Pastes copied keys in a clip, the first of them at time t; one on a key that is there takes its place. What the clip
 * cannot key (gone from the document, or a param in a scene) is left out.
 * @param {Doc} doc @param {DocObject} clip @param {CopiedKey[]} copied @param {number} t
 * @returns {{ tracks: Tracks, pasted: KeyAt[], left: string[] }} left: the channels left out
 */
export function pastedKeys(doc, clip, copied, t) {
  let tracks = tracksOf(clip);
  /** @type {KeyAt[]} */
  const pasted = [];
  /** @type {Set<string>} */
  const left = new Set();
  for (const { target, property, at, value, ease } of copied) {
    if (!channelOf(doc, target, property) || (findObject(doc, target)?.type === 'param' && !isPuppet(clip))) {
      left.add(`${target}.${property}`);
      continue;
    }
    const time = roundTime(t + at);
    tracks = withKeys(tracks, time, [{ target, property, value }], ease ?? 'linear');
    pasted.push({ target, property, t: time });
  }
  return { tracks, pasted, left: [...left] };
}

/**
 * The value a clip itself gives a channel at time t (its keys from the setup's value, without params or other clips).
 * @param {Doc} doc @param {DocObject} clip @param {string} target @param {string} property @param {number} t
 */
export function ownValue(doc, clip, target, property, t) {
  const setup = setupValue(doc, target, property);
  const keys = tracksOf(clip)[target]?.[property];
  const channel = channelOf(doc, target, property);
  return keys && channel ? trackValue(keys, t, channel.kind, setup, roundOf(clip)) : setup;
}

/**
 * What another clip (a pose) sets at its end, as keys to put in a clip (as `aia key --pose`). A scene takes no params.
 * @param {Doc} doc @param {DocObject} pose @param {{ params?: boolean }} [options]
 * @returns {{ target: string, property: string, value: unknown }[]}
 */
export function poseEntries(doc, pose, { params = true } = {}) {
  const end = Number(pose.duration ?? 1);
  return Object.entries(tracksOf(pose)).flatMap(([target, properties]) =>
    Object.keys(properties)
      .filter((property) => !!channelOf(doc, target, property) && (params || findObject(doc, target)?.type !== 'param'))
      .map((property) => ({ target, property, value: ownValue(doc, pose, target, property, end) })),
  );
}

/**
 * The setup's values of everything a clip animates (a param's rest), as keys: back to the setup at a time.
 * @param {Doc} doc @param {DocObject} clip
 * @returns {{ target: string, property: string, value: unknown }[]}
 */
export function setupEntries(doc, clip) {
  return Object.entries(tracksOf(clip)).flatMap(([target, properties]) =>
    Object.keys(properties).filter((property) => !!channelOf(doc, target, property)).map((property) => ({ target, property, value: setupValue(doc, target, property) })),
  );
}

/**
 * The keys a param's value is, for withKeys: a pad's x and y, another's value.
 * @param {string} id @param {unknown} value @returns {{ target: string, property: string, value: unknown }[]}
 */
export function paramEntries(id, value) {
  if (value !== null && typeof value === 'object') {
    const { x, y } = /** @type {{ x: number, y: number }} */ (value);
    return [{ target: id, property: 'x', value: x }, { target: id, property: 'y', value: y }];
  }
  return [{ target: id, property: 'value', value }];
}

/**
 * Puppet: what the params' poses add to each number seen at a moment (the params moved, and those the open clip
 * keys), so what a tool keys there can hold the clip's own value (keyedBatch's offsets).
 * @param {Doc} doc @param {import('./pose.js').Moment} moment
 * @returns {import('./pose.js').Values}
 */
export function paramOffsets(doc, moment) {
  if (!doc.objects.some((o) => o.type === 'param' && stopsOf(o).length)) return {};
  const shown = evaluate(doc, { ...moment, exact: true });
  // The clip alone: the same document with no stops, so no pose adds.
  const bare = { ...doc, objects: doc.objects.map((o) => (o.type === 'param' && stopsOf(o).length ? { ...o, stops: [] } : o)) };
  const rest = evaluate(bare, { clip: moment.clip, t: moment.t, exact: true });
  /** @type {import('./pose.js').Values} */
  const offsets = {};
  for (const [target, props] of Object.entries(shown)) {
    for (const [property, value] of Object.entries(props)) {
      const base = rest[target]?.[property] ?? setupValue(doc, target, property);
      if (typeof value === 'number' && typeof base === 'number' && value !== base) (offsets[target] ??= {})[property] = value - base;
    }
  }
  return offsets;
}

/**
 * A param's stops with a pose put at a value (the editor's fader and aia param --stop): the pose leaves any other
 * stop of the param first. A number param's first pose gets the setup at the rest too, when no stop is there, so the
 * setup still shows at rest. `pose` null puts the setup there.
 * @param {DocObject} param @param {number | string} at @param {string | null} pose
 * @returns {import('./pose.js').Stop[]}
 */
export function withStop(param, at, pose) {
  const stops = stopsOf(param).filter((s) => !(pose !== null && s.pose === pose) && !(s.at === at && s.pose === pose));
  stops.push({ at, pose });
  const rest = restOf(param);
  if (!hasOptions(param) && param.kind !== 'pad' && pose !== null && at !== rest && !stops.some((s) => s.at === rest)) stops.push({ at: /** @type {number} */ (rest), pose: null });
  return sortedStops(stops);
}

/** Stops in order: by value (a pad's by its grid, from up_left; others' by name), the setup first at one value. @param {import('./pose.js').Stop[]} stops */
function sortedStops(stops) {
  return [...stops].sort((a, b) => {
    if (typeof a.at === 'number' && typeof b.at === 'number' && a.at !== b.at) return a.at - b.at;
    const cells = Object.keys(PAD_CELLS);
    if (a.at !== b.at && cells.includes(String(a.at)) && cells.includes(String(b.at))) return cells.indexOf(String(a.at)) - cells.indexOf(String(b.at));
    if (a.at !== b.at) return String(a.at).localeCompare(String(b.at));
    return (a.pose === null ? 0 : 1) - (b.pose === null ? 0 : 1);
  });
}

/**
 * A document saved before decision 15 with its params' stops: a clip a param drove (`driver`) becomes a pose at a stop,
 * a number driver at its `to` with the setup at its `from`, an enum driver at its option. The same object when
 * nothing has a driver (documents are read through this, and the next change saves the new shape).
 * @param {Doc} doc @returns {Doc}
 */
export function withoutDrivers(doc) {
  if (!doc.objects.some((o) => o.type === 'clip' && o.driver)) return doc;
  const objects = doc.objects.map((o) => ({ ...o }));
  const byId = new Map(objects.map((o) => [o.id, o]));
  for (const clip of objects) {
    const driver = /** @type {{ param?: string, from?: number, to?: number, equals?: string } | null | undefined} */ (clip.driver);
    if (clip.type !== 'clip') continue;
    delete clip.driver;
    const param = driver?.param ? byId.get(driver.param) : undefined;
    if (!driver || param?.type !== 'param' || clip.usage === 'scene' || clip.usage === undefined) continue;
    clip.usage = 'pose';
    // A pose keys no params.
    const tracks = Object.entries(tracksOf(clip)).filter(([target]) => byId.get(target)?.type !== 'param');
    if (tracks.length) clip.tracks = Object.fromEntries(tracks);
    else delete clip.tracks;
    /** @type {import('./pose.js').Stop[]} */
    const stops = [...stopsOf(param)];
    /** @param {number | string} at @param {string | null} pose */
    const add = (at, pose) => {
      if (!stops.some((s) => s.at === at && s.pose === pose)) stops.push({ at, pose });
    };
    if (hasOptions(param)) {
      if (typeof driver.equals === 'string') add(driver.equals, clip.id);
    } else {
      add(Number(driver.from ?? 0), null);
      add(Number(driver.to ?? 1), clip.id);
    }
    param.stops = sortedStops(stops);
  }
  return { ...doc, objects };
}

/** A hold clip's marks as its times are scaled (to stretch it), or none. @param {DocObject} clip @param {number} factor @returns {Record<string, number>} */
export function scaledHold(clip, factor) {
  return Object.fromEntries(['holdFrom', 'holdTo'].flatMap((p) => (typeof clip[p] === 'number' ? [[p, roundTime(Number(clip[p]) * factor)]] : [])));
}

/** What a hold clip jumps at the end of each round: its values at both marks differ. @param {Doc} doc @param {DocObject} clip @returns {string[]} */
export function holdJumps(doc, clip) {
  if (clip.loop !== HOLD) return [];
  const [from, to] = holdOf(clip);
  return Object.entries(tracksOf(clip)).flatMap(([target, properties]) =>
    Object.keys(properties).flatMap((property) => {
      const [a, b] = [ownValue(doc, clip, target, property, from), ownValue(doc, clip, target, property, to)];
      return (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) > 0.01 : a !== b) ? [`${target}.${property}`] : [];
    }),
  );
}

/** Every time a clip has a key at, in order. @param {DocObject} clip @returns {number[]} */
export function keyTimes(clip) {
  /** @type {number[]} */
  const times = [];
  for (const properties of Object.values(tracksOf(clip))) {
    for (const keys of Object.values(properties)) for (const k of keys) if (!times.some((t) => sameTime(t, k.t))) times.push(k.t);
  }
  return times.sort((a, b) => a - b);
}

/** Props of an object that are the editor's, not the drawing's: a tool's batch changes them in any mode. */
const EDITOR_PROPS = new Set(['locked']);
/** Where a layer turns: the setup's. A tool that moves it moves the layer too, to keep it in place: both are left out. */
const PIVOT_PROPS = new Set(['originX', 'originY']);

/**
 * A batch the editor's tools wrote against the working document (the setup with the open clip's values: withValues
 * in skeleton.js) in Animate or Puppet, turned into keys of that clip at time t, as v1's autokey: each animatable
 * property it sets is keyed with the value it sets; a part's vertices that moved are keyed as their points (named
 * first, as welding names them, when they have no name). What only manages the document goes through as it is
 * (deleting, moving or renaming objects, the clips and params themselves, the voice, locking); what cannot be animated (drawing,
 * rigging, adding or deleting points, the document's settings) is left out, and said in `ignored`.
 * @param {Doc} setup the saved document @param {Doc} working @param {Operation[]} ops @param {string} clipId @param {number} t
 * @param {{ offsets?: import('./pose.js').Values }} [options] offsets: what moved params add to the values seen
 *   (Puppet), taken out of the numbers keyed, so a key holds the clip's own value
 * @returns {{ ops: Operation[], keyed: string[], ignored: string[] }}
 */
export function keyedBatch(setup, working, ops, clipId, t, { offsets = {} } = {}) {
  /** @type {Operation[]} */
  const through = [];
  /** @type {{ target: string, property: string, value: unknown }[]} */
  const entries = [];
  /** @type {Set<string>} */
  const ignored = new Set();
  /** @type {Map<string, import('./geometry.js').Vertex[]>} the setup's vertices of parts whose points get a name */
  const named = new Map();
  /** @param {string} target @param {string} property @param {unknown} value */
  const key = (target, property, value) => {
    const offset = offsets[target]?.[property];
    const own = typeof value === 'number' && typeof offset === 'number' ? Math.round((value - offset) * 100) / 100 : value;
    const at = entries.findIndex((e) => e.target === target && e.property === property);
    if (at >= 0) entries[at].value = own;
    else entries.push({ target, property, value: own });
  };
  for (const op of ops) {
    const object = typeof op.target === 'string' ? findObject(setup, op.target) : undefined;
    const animationOwn = op.op === 'create' ? op.type === 'clip' || op.type === 'param' : object?.type === 'clip' || object?.type === 'param';
    const playsOwn = op.op === 'set' && op.target === 'meta' && Object.keys(op.props ?? {}).every((p) => CHARACTER_PROPS.has(p) || p === 'drawingsPerSecond');
    if (animationOwn || playsOwn || op.op === 'delete' || op.op === 'move' || op.op === 'rename') {
      through.push(op);
      continue;
    }
    if (op.op !== 'set' || !object || !op.props || typeof op.props !== 'object') {
      ignored.add(op.op === 'create' ? `making ${op.type === 'path' ? 'shapes' : `${op.type} layers`}` : op.target === 'meta' ? 'the document’s settings' : String(op.op));
      continue;
    }
    if (Object.keys(op.props).some((p) => PIVOT_PROPS.has(p))) {
      ignored.add('moving the pivot');
      continue;
    }
    /** @type {Record<string, unknown>} */
    const editor = {};
    for (const [property, value] of Object.entries(op.props)) {
      if (EDITOR_PROPS.has(property)) editor[property] = value;
      else if (property === 'vertices' && object.type === 'path') keyPoints(object, /** @type {any[]} */ (value));
      else if (channelOf(setup, object.id, property)) key(object.id, property, value);
      else ignored.add(property === 'vertices' || property === 'holes' ? 'reshaping' : property);
    }
    if (Object.keys(editor).length) through.push({ op: 'set', target: object.id, props: editor });
  }

  /** The points of a part that moved, keyed by name. @param {DocObject} part the setup's @param {any[]} next */
  function keyPoints(part, next) {
    const before = /** @type {any[]} */ (findObject(working, part.id)?.vertices ?? []);
    const own = /** @type {import('./geometry.js').Vertex[]} */ (Array.isArray(part.vertices) ? part.vertices : []);
    if (!Array.isArray(next) || next.length !== own.length) {
      ignored.add('adding or deleting points');
      return;
    }
    next.forEach((v, i) => {
      const was = before[i];
      if (!v || !was || (Math.abs(v.x - was.x) < 1e-6 && Math.abs(v.y - was.y) < 1e-6)) return;
      // A shared point is its owner's: the key goes to that point.
      const ref = own[i].ref;
      if (typeof ref === 'string') {
        key(ref, 'x', Math.round(v.x * 100) / 100);
        key(ref, 'y', Math.round(v.y * 100) / 100);
        return;
      }
      let name = (named.get(part.id) ?? own)[i].name;
      if (!name) {
        const vertices = named.get(part.id) ?? own.map((w) => ({ ...w }));
        name = nextPointName({ ...part, vertices });
        vertices[i] = { ...vertices[i], name };
        named.set(part.id, vertices);
      }
      key(`${part.id}.${name}`, 'x', Math.round(v.x * 100) / 100);
      key(`${part.id}.${name}`, 'y', Math.round(v.y * 100) / 100);
    });
  }

  const clip = findObject(setup, clipId);
  /** @type {Operation[]} */
  const keyed = [];
  if (clip && entries.length) {
    keyed.push(...[...named].map(([target, vertices]) => ({ op: 'set', target, props: { vertices } })));
    /** @type {Record<string, unknown>} */
    const props = { tracks: withKeys(tracksOf(clip), t, entries) };
    if (t > Number(clip.duration ?? 1) + 1e-9) props.duration = roundTime(t);
    keyed.push({ op: 'set', target: clipId, props });
  }
  const keyedNames = [...new Set(entries.map((e) => `${e.target}.${e.property}`))];
  return { ops: [...through, ...keyed], keyed: keyedNames, ignored: [...ignored] };
}
