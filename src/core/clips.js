// The rules that keep clips and params coherent with the rest of the document (decision 14), checked and mended by
// the store for every origin, as the points, switches and bones are:
// - a clip's track names an object or a named point of its own that can be animated, with values that fit, at times
//   inside the clip; a driver names a param that exists, with equals for an enum and from / to for a number;
// - renaming an object, a point or a param follows into the tracks and drivers;
// - deleting what a track animates (or a switch's variant a key shows, or the param a clip follows) drops it, and
//   undo brings it back.

import { childrenOf, findObject } from './document.js';
import { channelOf, targetOf } from './pose.js';
import { POINT_REF } from './points.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./operations.js').Operation} Operation
 * @typedef {import('./pose.js').Tracks} Tracks
 * @typedef {import('./pose.js').Key} Key
 */

const COLOR = /^#[0-9a-f]{6}$/i;

/** @param {DocObject} clip @returns {Tracks} */
const tracksOf = (clip) => /** @type {Tracks} */ (clip.tracks ?? {});

/** What a target can animate, for a message. @param {Doc} doc @param {string} target */
function animatableList(doc, target) {
  const found = targetOf(doc, target);
  if (!found) return '';
  if (found.type === 'point') return 'x, y';
  if (found.type === 'param') return 'value';
  const props = ['x', 'y', 'rotation', 'scaleX', 'scaleY', 'opacity', 'visible', 'active', 'fill', 'stroke', 'fillOpacity', 'strokeOpacity', 'strokeWidth'];
  return props.filter((p) => channelOf(doc, target, p)).join(', ') || 'nothing';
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
    if (param.kind === 'enum') {
      const options = Array.isArray(param.options) ? param.options : [];
      return typeof value === 'string' && options.includes(value) ? null : `must be an option of ${target}: ${options.join(', ') || '(it has none)'}`;
    }
    return typeof value === 'number' && Number.isFinite(value) ? null : 'must be a number';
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
    const duration = Number(clip.duration ?? 1);
    const driver = /** @type {{ param: string, from?: number, to?: number, equals?: string } | null | undefined} */ (clip.driver);
    for (const [target, properties] of Object.entries(tracksOf(clip))) {
      for (const [property, keys] of Object.entries(properties)) {
        const where = `clip ${clip.id}, ${target}.${property}`;
        const problem = channelError(doc, target, property);
        if (problem) return `${where}: ${problem}`;
        if (driver && findObject(doc, target)?.type === 'param') return `${where}: a clip a param drives cannot key params`;
        for (const key of keys) {
          if (key.t > duration + 1e-9) return `${where}: a key at ${key.t} s is past the clip's end (duration ${duration})`;
          const bad = keyValueError(doc, target, property, key.value);
          if (bad) return `${where}, the key at ${key.t} s: ${bad}`;
        }
      }
    }
    if (!driver) continue;
    const param = findObject(doc, driver.param);
    if (param?.type !== 'param') return `clip ${clip.id} is driven by "${driver.param}", but there is no param with that id`;
    if (param.kind === 'enum') {
      const options = Array.isArray(param.options) ? param.options : [];
      if (driver.equals === undefined) return `clip ${clip.id}: ${param.id} is an enum, so the driver says which option plays it: { "param": "${param.id}", "equals": "${options[0] ?? 'o'}" }`;
      if (!options.includes(driver.equals)) return `clip ${clip.id}: "${driver.equals}" is not an option of ${param.id} (options: ${options.join(', ') || 'none'})`;
    } else if (driver.equals !== undefined) return `clip ${clip.id}: ${param.id} is a number param, so the driver takes from and to, not equals`;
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
 * After an object is renamed (in place, as the rename operation does): what the clips animate and the param they
 * follow name it by its new id.
 * @param {Doc} doc @param {string} from @param {string} to
 */
export function renameClipRefs(doc, from, to) {
  for (const clip of doc.objects) {
    if (clip.type !== 'clip') continue;
    const tracks = renamedTracks(doc, tracksOf(clip), from, to);
    if (tracks !== clip.tracks && clip.tracks) clip.tracks = tracks;
    const driver = /** @type {{ param?: string } | undefined} */ (clip.driver);
    if (driver?.param === from) clip.driver = { ...driver, param: to };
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
 * key shows gone) or following a param it deleted: those tracks, keys and drivers go. What the batch sets on a clip
 * itself is not mended (a typo is refused).
 * @param {Doc} before @param {Doc} after @param {Operation[]} ops the batch
 * @returns {Operation[]}
 */
export function mendClips(before, after, ops) {
  /** @type {Set<string>} */
  const setTracks = new Set();
  /** @type {Set<string>} */
  const setDriver = new Set();
  for (const op of ops) {
    if (op.op === 'create' && op.type === 'clip') {
      setTracks.add(String(op.id));
      setDriver.add(String(op.id));
    }
    if (op.op !== 'set' || !op.props || typeof op.props !== 'object') continue;
    if ('tracks' in op.props) setTracks.add(String(op.target));
    if ('driver' in op.props) setDriver.add(String(op.target));
  }
  /** @type {Operation[]} */
  const mends = [];
  for (const clip of after.objects) {
    if (clip.type !== 'clip') continue;
    /** @type {Record<string, unknown>} */
    const props = {};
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
    const driver = /** @type {{ param?: string } | undefined} */ (clip.driver);
    if (driver?.param && !setDriver.has(clip.id) && findObject(after, driver.param)?.type !== 'param' && findObject(before, driver.param)?.type === 'param') {
      props.driver = null;
    }
    if (Object.keys(props).length) mends.push({ op: 'set', target: clip.id, props });
  }
  return mends;
}
