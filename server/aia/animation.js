// `aia` commands for animation (decision 14 in docs/rebuild.md): clips, which are scenes (Animate: a timeline to
// export, only keys) or puppet clips (Puppet: short animations and poses an app plays live), their keys, params and
// the puppet clips they drive. Looking at a moment is `render` and `bounds` with --clip, --at,
// --times and --param (output.js), through the same evaluator as the editor and the runtime.

import { findObject } from '../../src/core/document.js';
import { verticesOf } from '../../src/core/geometry.js';
import { takenBy } from '../../src/core/operations.js';
import { nextPointName, pointsNamed } from '../../src/core/points.js';
import { channelError, defaultDriver, easedKeys, keyTimes, keyValueError, movedKeys, poseEntries, roundTime, scaledTracks, setupEntries, withKeys, withoutKeys } from '../../src/core/clips.js';
import { ANIMATABLE, channelOf, drivenTime, easeError, evaluate, isScene, keysParams, paramsAt, restOf, setupValue, targetOf, trackValue, tracksOf, turnValues } from '../../src/core/pose.js';
import { vertexOps } from '../../src/core/weld.js';
import { AiaError, ok } from './common.js';

/**
 * @typedef {import('../../src/core/document.js').Doc} Doc
 * @typedef {import('../../src/core/document.js').DocObject} DocObject
 * @typedef {import('../../src/core/operations.js').Operation} Operation
 * @typedef {import('../../src/core/pose.js').Tracks} Tracks
 * @typedef {import('../../src/core/pose.js').Key} Key
 * @typedef {import('../../src/core/pose.js').Ease} Ease
 * @typedef {import('../../src/core/geometry.js').Vertex} Vertex
 * @typedef {{ target: string, property: string, value: unknown }} Entry
 */

/** @param {number} n */
const short = (n) => String(Math.round(n * 1000) / 1000 || 0);

/** A value as the answers say it. @param {unknown} v */
const said = (v) => (typeof v === 'number' ? short(v) : v === null ? 'none' : String(v));


/** --ease: a curve's name or x1,y1,x2,y2. @param {string | true | undefined} value @returns {Ease | undefined} */
function easeFlag(value) {
  if (value === undefined) return undefined;
  if (value === true) throw new AiaError('--ease needs a curve: linear, step, ease-in, ease-out, ease-in-out or x1,y1,x2,y2');
  const parts = value.split(',');
  /** @type {unknown} */
  const ease = parts.length === 4 ? parts.map(Number) : value;
  const problem = easeError(ease);
  if (problem) throw new AiaError(`--ease ${problem}`);
  return /** @type {Ease} */ (ease);
}

/** A time in seconds from a flag. @param {string | true | undefined} value @param {string} flag */
function timeFlag(value, flag) {
  const n = Number(value);
  if (typeof value !== 'string' || value.trim() === '' || !Number.isFinite(n) || n < 0) throw new AiaError(`${flag} is a time in seconds, 0 or more (for example ${flag} 0.5)`);
  return n;
}

/** What a clip is, in a line: "wave (puppet clip): 1.2 s, loop; driven by turn 0 → 1; keys at 0, 0.6, 1.2; animates arm.rotation". @param {DocObject} clip */
export function clipLine(clip) {
  const driver = /** @type {{ param: string, from?: number, to?: number, equals?: string } | undefined} */ (clip.driver);
  const drive = driver ? `; driven by ${driver.param}${driver.equals !== undefined ? ` = ${driver.equals}` : ` ${short(driver.from ?? 0)} → ${short(driver.to ?? 1)}`}` : '';
  const times = keyTimes(clip);
  const animates = Object.entries(tracksOf(clip)).flatMap(([target, props]) => Object.keys(props).map((p) => `${target}.${p}`));
  const what = animates.length ? `; keys at ${times.map(short).join(', ')}; animates ${animates.join(', ')}` : '; no keys yet';
  const about = typeof clip.description === 'string' && clip.description ? ` "${clip.description}"` : '';
  return `${clip.id} (${isScene(clip) ? 'scene' : 'puppet clip'}): ${short(Number(clip.duration ?? 1))} s, ${clip.loop ?? 'once'}${drive}${what}${about}`;
}

/** What a param is, in a line, with the clips it drives. @param {Doc} doc @param {DocObject} param */
export function paramLine(doc, param) {
  const range = param.kind === 'enum' ? `enum: ${(Array.isArray(param.options) ? param.options : []).join(', ') || 'no options yet'}` : `number ${short(Number(param.min ?? 0))} to ${short(Number(param.max ?? 1))}`;
  const drives = doc.objects.filter((c) => c.type === 'clip' && /** @type {any} */ (c.driver)?.param === param.id).map((c) => c.id);
  const about = typeof param.description === 'string' && param.description ? ` "${param.description}"` : '';
  return `${param.id}: ${range}, rest ${said(restOf(param))}; drives ${drives.join(', ') || 'no clip yet'}${about}`;
}

/**
 * The points a name stands for, each named (an unnamed one gets part_N, as welding does: a key needs a name to keep
 * its point when points are added), with the ops that name them. A shared point stands for the point it shares.
 * @param {Doc} doc @param {string} name @param {Map<string, Vertex[]>} changes the vertices renamed so far, by part
 * @returns {string[]} "part.point" each
 */
function namedPoints(doc, name, changes) {
  let found;
  try {
    found = pointsNamed(doc, [name]);
  } catch (e) {
    throw new AiaError(e instanceof Error ? e.message : String(e));
  }
  return found.map(({ part: partId, index }) => {
    const part = /** @type {DocObject} */ (findObject(doc, partId));
    const vertices = changes.get(partId) ?? verticesOf(part);
    const v = vertices[index];
    if (v.name) return `${partId}.${v.name}`;
    const taken = new Set(vertices.map((w) => w.name).filter((n) => typeof n === 'string'));
    const fresh = nextPointName(part, /** @type {Set<string>} */ (taken));
    changes.set(partId, vertices.map((w, i) => (i === index ? { ...w, name: fresh } : w)));
    return `${partId}.${fresh}`;
  });
}

/**
 * A value typed for a property: a number, a color or none, true or false, a layer (active: first or none for the
 * first), an option of an enum param.
 * @param {Doc} doc @param {string} target @param {string} property @param {string} text
 */
function typedValue(doc, target, property, text) {
  const channel = channelOf(doc, target, property);
  if (!channel) throw new AiaError(`${target}.${property}: ${channelError(doc, target, property)}`);
  /** @type {unknown} */
  let value = text;
  if (property === 'active') value = text === 'first' || text === 'none' ? null : text;
  else if (channel.kind === 'number') value = Number(text);
  else if (channel.kind === 'color') value = text === 'none' ? null : text;
  else if (property === 'visible') value = text === 'true' ? true : text === 'false' ? false : text;
  if (channel.kind === 'number' && (text.trim() === '' || !Number.isFinite(value))) value = text;
  const problem = keyValueError(doc, target, property, value);
  if (problem) throw new AiaError(`${target}.${property}=${text}: ${problem}`);
  return value;
}

/**
 * What one word of `aia key` keys: `arm.rotation=30`, `arm.rotation+=15` (from the setup), `jaw.chin=410,322` (a point:
 * x,y in its layer's coordinates), `jaw.chin.y-=8`, `face.upper_lid+=0,6` (a point group, from the setup),
 * `mouth.active=mouth_o`, `lip.fill=#c04040`, `turn=0.5` (a param, in a clip that plays).
 * @param {Doc} doc resolved @param {string} word @param {Map<string, Vertex[]>} changes
 * @returns {Entry[]}
 */
function entriesOf(doc, word, changes) {
  const match = /^([a-z][a-z0-9_.]*?)([+-]?)=(.*)$/.exec(word);
  if (!match) throw new AiaError(`"${word}" is not a key: write target.property=value (arm.rotation=30), a point x,y (jaw.chin=410,322) or a param (turn=0.5)`);
  const [, left, sign, text] = match;
  const relative = sign ? (sign === '-' ? -1 : 1) : 0;
  const segments = left.split('.');
  /** @param {string} target @param {string} property @param {string} typed */
  const entry = (target, property, typed) => {
    if (!relative) return { target, property, value: typedValue(doc, target, property, typed) };
    const n = Number(typed);
    const setup = setupValue(doc, target, property);
    if (channelOf(doc, target, property)?.kind !== 'number' || typeof setup !== 'number') throw new AiaError(`${word}: ${sign}= works on numbers (from the setup's value)`);
    if (typed.trim() === '' || !Number.isFinite(n)) throw new AiaError(`${word}: ${sign}= takes a number`);
    return { target, property, value: typedValue(doc, target, property, String(Math.round((setup + relative * n) * 100) / 100)) };
  };
  // A param: turn=0.5.
  if (segments.length === 1) {
    if (findObject(doc, left)?.type !== 'param') throw new AiaError(`"${word}": ${left} is not a param; key a property: ${left}.<property>=value`);
    return [entry(left, 'value', text)];
  }
  // An object's property: arm.rotation=30.
  const object = segments.length === 2 ? findObject(doc, segments[0]) : undefined;
  if (object && object.type !== 'path' && !(object.type === 'vector' && /** @type {any} */ (object).groups?.[segments[1]])) {
    return [entry(segments[0], segments[1], text)];
  }
  if (object?.type === 'path' && ANIMATABLE.path[segments[1]]) return [entry(segments[0], segments[1], text)];
  // Points: part.point (x,y), part.point.x, layer.group (only += or -=).
  const property = segments.length === 3 ? segments[2] : null;
  if (segments.length > 3 || (property && property !== 'x' && property !== 'y')) throw new AiaError(`"${word}": a point animates x and y (jaw.chin=410,322 or jaw.chin.y=322)`);
  const name = segments.slice(0, 2).join('.');
  const targets = namedPoints(doc, name, changes);
  if (targets.length > 1 && !relative) throw new AiaError(`"${word}": ${name} is ${targets.length} points; move them from the setup with += (${name}+=0,6)`);
  /** @type {Entry[]} */
  const entries = [];
  for (const target of targets) {
    const point = /** @type {Vertex} */ (targetOf(doc, target)?.point ?? findPoint(changes, target));
    if (property) {
      entries.push(relative ? { target, property, value: Math.round((Number(point[property]) + relative * Number(text)) * 100) / 100 } : { target, property, value: Number(text) });
      continue;
    }
    const [x, y, ...rest] = text.split(',').map((s) => Number(s.trim()));
    if (rest.length || !Number.isFinite(x) || !Number.isFinite(y)) throw new AiaError(`"${word}": a point takes x,y (jaw.chin=410,322, or from the setup: jaw.chin+=0,6)`);
    const at = relative ? { x: Number(point.x) + relative * x, y: Number(point.y) + relative * y } : { x, y };
    entries.push({ target, property: 'x', value: Math.round(at.x * 100) / 100 }, { target, property: 'y', value: Math.round(at.y * 100) / 100 });
  }
  for (const e of entries) if (!Number.isFinite(e.value)) throw new AiaError(`"${word}": ${e.property} must be a number`);
  return entries;
}

/**
 * What was keyed, for the answer: a point's x and y together ("jaw.chin 410,322").
 * @param {Doc} doc @param {Entry[]} entries
 */
function keyedText(doc, entries) {
  /** @type {string[]} */
  const out = [];
  for (const [i, e] of entries.entries()) {
    const isPoint = e.target.includes('.');
    const next = entries[i + 1];
    const prev = entries[i - 1];
    if (isPoint && e.property === 'y' && prev?.target === e.target && prev.property === 'x') continue;
    if (isPoint && e.property === 'x' && next?.target === e.target && next.property === 'y') out.push(`${e.target} ${said(e.value)},${said(next.value)}`);
    else out.push(`${e.target}${findObject(doc, e.target)?.type === 'param' ? '' : `.${e.property}`} ${said(e.value)}`);
  }
  return out.join(', ');
}

/** A point named in this step (not in the document yet). @param {Map<string, Vertex[]>} changes @param {string} ref */
function findPoint(changes, ref) {
  const [part, name] = ref.split('.');
  return changes.get(part)?.find((v) => v.name === name);
}

/** @param {ReturnType<typeof import('./common.js').createContext>} ctx */
export function animationCommands(ctx) {
  const { store, ORIGIN, need, resolved } = ctx;

  /** A clip by id, or an error that lists them. @param {Doc} doc @param {string} id @param {string} clipId */
  const needClip = (doc, id, clipId) => {
    const clip = findObject(doc, clipId);
    if (clip?.type === 'clip') return clip;
    const clips = doc.objects.filter((o) => o.type === 'clip').map((o) => o.id);
    throw new AiaError(`${id} has no clip "${clipId}"${clip ? ` (it is ${takenBy(clip)})` : ''}; clips: ${clips.join(', ') || 'none yet (aia clip <doc> <id> makes one)'}`);
  };

  return {
    clip: {
      usage: 'aia clip <doc> [<clip> [--scene | --puppet] [--duration s [--stretch]] [--loop once|loop|pingpong] [--description "…"] | <clip> --delete]',
      summary: 'Lists the scenes, puppet clips and params; makes a clip or changes its length and loop',
      details:
        'A clip holds keys over time (aia key). Time 0 is the setup: a track with no key at 0 starts from the setup.\n' +
        'Clips are not drawn and not layers. A clip is one of two things:\n' +
        '  --scene (the default): a timeline of Animate mode, to export as video, Lottie or SVG. It plays the setup and\n' +
        '  its own keys, nothing else (no params; copy a pose into it with aia key --pose).\n' +
        '  --puppet: a clip of Puppet mode, that an app or its AI plays live (wave, blink, idle), or a pose (keys at one\n' +
        '  moment, usually t = 1) that a param scrubs (aia drive). It can key params.\n' +
        '--duration is its length in seconds; with --stretch the keys stretch with it (otherwise a key past the new end\n' +
        'is refused). --loop: once holds the end, loop starts over, pingpong goes back and forth. --description says\n' +
        'what it does in a few words (the app’s AI reads it). A clip a param scrubs: aia drive.\n' +
        'Without a clip it lists every clip and param.\n' +
        'Example: aia clip puppet wave --puppet --duration 1.2 --loop loop --description "waves with the right hand";\n' +
        'aia clip puppet intro --duration 6',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const clipId = args.positional[1];
        const doc = (await store.get(id, ORIGIN)).document;
        if (!clipId) {
          const clips = doc.objects.filter((o) => o.type === 'clip');
          const params = doc.objects.filter((o) => o.type === 'param');
          if (!clips.length && !params.length) return ok(`${id} has no clips or params yet. Make a scene to export: aia key ${id} <scene> --at 1 <bone>.rotation=30; a puppet clip: add --puppet.`);
          const scenes = clips.filter(isScene);
          const puppet = clips.filter((c) => !isScene(c));
          return ok(
            [`Scenes, Animate (${scenes.length}):`, ...scenes.map((c) => `  ${clipLine(c)}`), `Puppet clips (${puppet.length}):`, ...puppet.map((c) => `  ${clipLine(c)}`), `Params, Puppet (${params.length}):`, ...params.map((p) => `  ${paramLine(doc, p)}`)].join('\n'),
          );
        }
        const clip = findObject(doc, clipId);
        if (clip && clip.type !== 'clip') throw new AiaError(`"${clipId}" is ${takenBy(clip)}, not a clip (layers, parts, bones, clips and params share one set of ids)`);
        if (args.flags.delete) {
          if (!clip) throw new AiaError(`${id} has no clip "${clipId}"`);
          await store.apply(id, [{ op: 'delete', target: clipId }], { origin: ORIGIN, note: `Delete clip ${clipId}` });
          return ok(`Deleted the clip ${clipId}.`);
        }
        /** @type {Record<string, unknown>} */
        const props = {};
        if (args.flags.scene && args.flags.puppet) throw new AiaError('A clip is a --scene or a --puppet clip, not both');
        if (args.flags.scene) props.usage = 'scene';
        if (args.flags.puppet) props.usage = 'puppet';
        if (args.flags.duration !== undefined) {
          const d = timeFlag(args.flags.duration, '--duration');
          if (d < 0.01) throw new AiaError('--duration must be at least 0.01 s');
          props.duration = d;
          if (args.flags.stretch !== undefined && clip) props.tracks = scaledTracks(tracksOf(clip), d / Number(clip.duration ?? 1));
          const last = clip ? (keyTimes(clip).at(-1) ?? 0) : 0;
          if (args.flags.stretch === undefined && last > d + 1e-9) throw new AiaError(`${clipId} has keys up to ${short(last)} s: add --stretch to squeeze them into ${short(d)} s, or move or delete them first (aia key ${id} ${clipId} --at ${short(last)} --to … | --delete)`);
        } else if (args.flags.stretch !== undefined) throw new AiaError('--stretch goes with --duration: the keys stretch to the new length');
        if (args.flags.loop !== undefined) {
          if (!['once', 'loop', 'pingpong'].includes(String(args.flags.loop))) throw new AiaError('--loop is once, loop or pingpong');
          props.loop = args.flags.loop;
        }
        if (args.flags.description !== undefined) props.description = args.flags.description === true ? '' : args.flags.description;
        if (clip && !Object.keys(props).length) return ok(`${clipLine(clip)}\nIts keys: aia keys ${id} ${clipId}.`);
        const op = clip ? { op: 'set', target: clipId, props } : { op: 'create', type: 'clip', id: clipId, props };
        const { document: after } = await store.apply(id, [op], { origin: ORIGIN, note: `${clip ? 'Change' : 'Make'} clip ${clipId}` });
        const made = /** @type {DocObject} */ (findObject(after, clipId));
        return ok(`${clip ? 'Changed' : 'Made'} the clip ${clipLine(made)}.${clip ? '' : `\nKey it: aia key ${id} ${clipId} --at 0.5 <bone>.rotation=30 …`}`);
      },
    },

    key: {
      usage: 'aia key <doc> <clip> --at t <target.property=value>… [--ease curve] [--puppet] | --at t --delete [target…] | --at t --to t2 [target…] | --at t --ease curve [target…] | --at t --pose <clip> | --at t --setup',
      summary: 'Keys values at a moment of a clip (made if missing): bones, layers, points, colors, a switch’s variant',
      details:
        'Each word keys one value at time t (seconds), in absolute values as the setup stores them:\n' +
        '  arm_l.rotation=30         a bone (x, y, rotation) or a layer (x, y, rotation, scaleX, scaleY, opacity, visible)\n' +
        '  arm_l.rotation+=15        from the setup’s value (also -=)\n' +
        '  jaw.chin=410,322          a point, x,y in its layer’s coordinates (jaw.chin.y=322 for one; jaw.3 by index:\n' +
        '                            it gets a name, as welding does); face.upper_lid+=0,6 moves a point group\n' +
        '  mouth.active=mouth_o      a switch’s variant (first: the first one); it changes at the key\n' +
        '  lip.fill=#c04040          a part’s fill or stroke (none), fillOpacity, strokeOpacity, strokeWidth, visible\n' +
        '  turn=0.5                  a param (only in a puppet clip that plays, not in one a param drives)\n' +
        '--ease sets the curve of the stretch leaving these keys: linear (default), step (holds until the next key),\n' +
        'ease-in, ease-out, ease-in-out, or x1,y1,x2,y2 (a CSS cubic-bezier). A key at a time that has one replaces it.\n' +
        'A track with no key at 0 starts from the setup. A key past the clip’s end makes it longer (said in the answer).\n' +
        '--delete takes away the keys at t (of the targets or target.property named; all of them when none is named);\n' +
        'without --at, every key of those. --to t2 moves the keys at t to t2 (of the targets named, or all), each with its\n' +
        'value and curve. --ease alone (no values) changes the curve of the keys at t. --pose <clip> copies what another\n' +
        'clip (a pose) sets at its end as keys at t (a scene leaves its params out). --setup keys the setup’s value of\n' +
        'everything the clip animates at t (back to the rest).\n' +
        'The clip is made if it is not there: a scene (Animate, to export), or a puppet clip with --puppet.\n' +
        'Look at it: aia render <doc> --clip <clip> --times 0,0.25,0.5,0.75,1.\n' +
        'Example: aia key puppet wave --at 0.3 elbow_r.rotation=-60 hand_r.rotation+=20 --ease ease-out',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const clipId = need(args, 1, 'the clip');
        const doc = await resolved(id);
        const existing = findObject(doc, clipId);
        if (existing && existing.type !== 'clip') throw new AiaError(`"${clipId}" is ${takenBy(existing)}, not a clip (ids are shared): pick another name for the clip`);
        const words = args.positional.slice(2);
        const t = args.flags.at === undefined ? undefined : timeFlag(args.flags.at, '--at');
        const ease = easeFlag(args.flags.ease);
        const tracks = existing ? tracksOf(existing) : {};
        if (args.flags.delete) {
          if (!existing) throw new AiaError(`${id} has no clip "${clipId}"`);
          if (t === undefined && !words.length) throw new AiaError('--delete takes --at t (the keys at that time), targets (all their keys), or both');
          const { tracks: left, removed } = withoutKeys(tracks, t, words);
          if (!removed) return ok(`Nothing to delete: ${clipId} has no keys ${t !== undefined ? `at ${short(t)} s` : ''}${words.length ? ` of ${words.join(', ')}` : ''}.`);
          const { document: after } = await store.apply(id, [{ op: 'set', target: clipId, props: { tracks: left } }], { origin: ORIGIN, note: `Delete keys of ${clipId}` });
          return ok(`Deleted ${removed} key${removed === 1 ? '' : 's'}. ${clipLine(/** @type {DocObject} */ (findObject(after, clipId)))}`);
        }
        if (t === undefined) throw new AiaError('--at says when, in seconds: aia key <doc> <clip> --at 0.5 arm.rotation=30');
        const plain = words.filter((w) => !w.includes('='));
        if (args.flags.to !== undefined || (ease !== undefined && words.length === plain.length && args.flags.pose === undefined && !args.flags.setup)) {
          if (!existing) throw new AiaError(`${id} has no clip "${clipId}"`);
          if (args.flags.to !== undefined && (args.flags.pose !== undefined || args.flags.setup || args.flags.delete)) throw new AiaError('--to moves keys: it does not go with --pose, --setup or --delete (one at a time)');
          if (plain.length !== words.length) throw new AiaError('--to and --ease alone take targets (arm, arm.rotation), not values');
          /** @type {Tracks} */
          let next;
          let count;
          let what;
          if (args.flags.to !== undefined) {
            const to = timeFlag(args.flags.to, '--to');
            if (to > Number(existing.duration ?? 1) + 1e-9) throw new AiaError(`${clipId} is ${short(Number(existing.duration ?? 1))} s long: make it longer first (aia clip ${id} ${clipId} --duration ${short(to)})`);
            try {
              ({ tracks: next, moved: count } = movedKeys(tracks, t, to, words));
            } catch (error) {
              throw new AiaError(/** @type {Error} */ (error).message);
            }
            what = `Moved ${count} key${count === 1 ? '' : 's'} from ${short(t)} to ${short(to)} s`;
          } else {
            ({ tracks: next, changed: count } = easedKeys(tracks, t, words, /** @type {Ease} */ (ease)));
            what = `Changed the curve of ${count} key${count === 1 ? '' : 's'} at ${short(t)} s`;
          }
          if (!count) return ok(`Nothing to change: ${clipId} has no keys at ${short(t)} s${words.length ? ` of ${words.join(', ')}` : ''}.`);
          const { document: after } = await store.apply(id, [{ op: 'set', target: clipId, props: { tracks: next } }], { origin: ORIGIN, note: `${what} in ${clipId}` });
          return ok(`${what}. ${clipLine(/** @type {DocObject} */ (findObject(after, clipId)))}`);
        }
        /** @type {Map<string, Vertex[]>} */
        const changes = new Map();
        /** @type {Entry[]} */
        const entries = words.flatMap((w) => entriesOf(doc, w, changes));
        const scene = existing ? isScene(existing) : !args.flags.puppet;
        /** @param {Entry[]} more */
        const add = (more) => entries.push(...more.filter((m) => !entries.some((e) => e.target === m.target && e.property === m.property)));
        if (args.flags.pose !== undefined) add(poseEntries(doc, needClip(doc, id, String(args.flags.pose)), { params: existing ? keysParams(existing) : !scene }));
        if (args.flags.setup) {
          if (!existing) throw new AiaError(`${id} has no clip "${clipId}"`);
          add(setupEntries(doc, existing));
        }
        if (!entries.length) throw new AiaError(args.flags.setup ? `${clipId} animates nothing yet: key something first` : 'Say what to key: target.property=value… (arm.rotation=30), or --pose <clip>');
        const driver = /** @type {any} */ (existing?.driver);
        const withParams = entries.some((e) => findObject(doc, e.target)?.type === 'param');
        if (driver && withParams) throw new AiaError(`${clipId} is driven by ${driver.param}, so it cannot key params`);
        if (scene && withParams) {
          throw new AiaError(`${clipId} ${existing ? 'is' : 'would be'} a scene, and a scene keys no params (they are Puppet's): copy a pose as keys with --pose <clip>, or ${existing ? `make it a puppet clip: aia clip ${id} ${clipId} --puppet` : 'add --puppet'}`);
        }
        if (existing && args.flags.puppet && scene) throw new AiaError(`${clipId} is a scene: make it a puppet clip with aia clip ${id} ${clipId} --puppet`);
        const duration = Number(existing?.duration ?? 1);
        /** @type {Record<string, unknown>} */
        const props = { tracks: withKeys(tracks, t, entries, ease) };
        if (t > duration + 1e-9) props.duration = roundTime(t);
        if (!existing && args.flags.puppet) props.usage = 'puppet';
        /** @type {Operation[]} */
        const ops = [...vertexOps(changes), existing ? { op: 'set', target: clipId, props } : { op: 'create', type: 'clip', id: clipId, props }];
        const { document: after } = await store.apply(id, ops, { origin: ORIGIN, note: `Key ${clipId} at ${short(t)} s` });
        const named = [...changes].flatMap(([part, vs]) => vs.filter((v, i) => v.name && v.name !== verticesOf(/** @type {DocObject} */ (findObject(doc, part)))[i]?.name).map((v) => `${part}.${v.name}`));
        const keyed = keyedText(doc, entries);
        const notes = [
          existing ? '' : `Made the ${args.flags.puppet ? 'puppet clip' : 'scene'} ${clipId}${args.flags.puppet ? '' : ' (Animate, to export; --puppet makes a puppet clip)'}.`,
          props.duration !== undefined ? `${clipId} is ${short(t)} s long now (the key was past its end).` : '',
          named.length ? `Named ${named.join(', ')} (keys follow points by name).` : '',
        ].filter(Boolean);
        const clip = /** @type {DocObject} */ (findObject(after, clipId));
        const times = [0, 0.25, 0.5, 0.75, 1].map((f) => short(f * Number(clip.duration ?? 1)));
        return ok(`Keyed at ${short(t)} s: ${keyed}.${notes.map((n) => `\n${n}`).join('')}\n${clipLine(clip)}\nSee it: aia render ${id} --clip ${clipId} --times ${[...new Set(times)].join(',')}`);
      },
    },

    keys: {
      usage: 'aia keys <doc> <clip>',
      summary: 'The keys of a clip, track by track: times, values and curves, with the setup’s value',
      details: 'Each track says its setup value and then each key as time → value (curve). Example: aia keys puppet wave',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const doc = (await store.get(id, ORIGIN)).document;
        const clip = needClip(doc, id, need(args, 1, 'the clip'));
        const lines = Object.entries(tracksOf(clip)).flatMap(([target, props]) =>
          Object.entries(props).map(([property, keys]) => {
            const setup = setupValue(doc, target, property);
            const list = keys.map((k) => `${short(k.t)} → ${said(k.value)}${k.ease ? ` (${Array.isArray(k.ease) ? k.ease.join(',') : k.ease})` : ''}`).join(' · ');
            return `  ${target}.${property} (setup ${said(setup)}): ${list}`;
          }),
        );
        return ok(`${clipLine(clip)}\n${lines.join('\n') || '  no keys yet'}`);
      },
    },

    param: {
      usage: 'aia param <doc> <param> [--min a --max b --default c | --options a,b,c [--initial a]] [--description "…"] | <param> --delete',
      summary: 'Puppet: makes or changes a param (a control such as head_turn or mouth) that scrubs the clips it drives',
      details:
        'A param does nothing by itself: aia drive makes a clip follow it (Moho’s smart bones). A number param goes from\n' +
        '--min to --max (0 to 1 by default) and rests at --default; an enum (--options rest,a,e,o) rests at --initial\n' +
        '(the first option by default). The setup is what shows with every param at its rest. Its value is not saved:\n' +
        'the app, its AI, the editor’s sliders and render --param set it; a clip that plays can key it (aia key … turn=1).\n' +
        'Without flags it says what the param is and which clips it drives.\n' +
        'Example: aia param puppet head_turn --min -1 --max 1 --default 0 --description "turns the head left or right"',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const paramId = need(args, 1, 'the param');
        const doc = (await store.get(id, ORIGIN)).document;
        const param = findObject(doc, paramId);
        if (param && param.type !== 'param') throw new AiaError(`"${paramId}" is ${takenBy(param)}, not a param (layers, parts, bones, clips and params share one set of ids): name the param otherwise, like ${paramId}_shape or viseme`);
        if (args.flags.delete) {
          if (!param) throw new AiaError(`${id} has no param "${paramId}"`);
          const drives = doc.objects.filter((c) => c.type === 'clip' && /** @type {any} */ (c.driver)?.param === paramId).map((c) => c.id);
          await store.apply(id, [{ op: 'delete', target: paramId }], { origin: ORIGIN, note: `Delete param ${paramId}` });
          return ok(`Deleted the param ${paramId}.${drives.length ? ` ${drives.join(', ')} no longer follow${drives.length === 1 ? 's' : ''} it.` : ''}`);
        }
        /** @type {Record<string, unknown>} */
        const props = {};
        for (const flag of ['min', 'max', 'default']) {
          if (args.flags[flag] === undefined) continue;
          const n = Number(args.flags[flag]);
          if (!Number.isFinite(n) || args.flags[flag] === true) throw new AiaError(`--${flag} must be a number`);
          props[flag] = n;
        }
        if (args.flags.options !== undefined) {
          if (Object.keys(props).length) throw new AiaError('A param is a number (--min, --max, --default) or an enum (--options), not both');
          const options = String(args.flags.options).split(',').map((s) => s.trim()).filter(Boolean);
          if (options.length < 2) throw new AiaError('--options takes two or more options: --options rest,a,e,o');
          Object.assign(props, { kind: 'enum', options });
        } else if (Object.keys(props).length && param?.kind === 'enum') props.kind = 'number';
        if (args.flags.initial !== undefined) props.initial = args.flags.initial === true ? null : args.flags.initial;
        if (args.flags.description !== undefined) props.description = args.flags.description === true ? '' : args.flags.description;
        if (param && !Object.keys(props).length) return ok(paramLine(doc, param));
        const op = param ? { op: 'set', target: paramId, props } : { op: 'create', type: 'param', id: paramId, props };
        const { document: after } = await store.apply(id, [op], { origin: ORIGIN, note: `${param ? 'Change' : 'Make'} param ${paramId}` });
        const made = /** @type {DocObject} */ (findObject(after, paramId));
        const next = param ? '' : `\nMake a clip follow it: aia drive ${id} <clip> --by ${paramId}${made.kind === 'enum' ? `=${/** @type {string[]} */ (made.options)[1]}` : ''}.`;
        return ok(`${param ? 'Changed' : 'Made'} the param ${paramLine(after, made)}.${next}`);
      },
    },

    drive: {
      usage: 'aia drive <doc> <clip> --by <param>[=from..to | =option] | <clip> --none',
      summary: 'Puppet: makes a param scrub a puppet clip (Moho’s smart bones): its value puts the clip at a time',
      details:
        'With a number param, --by head_turn puts the clip at 0 when the param rests (its default) and at its end when\n' +
        'the param is at its max; --by head_turn=0..-1 says the span (the other side of a turn: a second clip). Keys in\n' +
        'between are in-betweens (a 3/4 view at the middle). With an enum param, --by mouth=o puts the clip at its end\n' +
        'when the param is o (visemes: one clip per option, each keying mouth.active). What a driven clip changes from\n' +
        'the setup adds on top of the clip that plays. --none makes it play only. The clip is made if it is not there\n' +
        '(a puppet clip); a scene is never driven.\n' +
        'Try it: aia render <doc> --param head_turn=0.5.\n' +
        'Example: aia drive puppet head_right --by head_turn; aia drive puppet head_left --by head_turn=0..-1',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const clipId = need(args, 1, 'the clip');
        const doc = (await store.get(id, ORIGIN)).document;
        const clip = findObject(doc, clipId);
        if (clip && clip.type !== 'clip') throw new AiaError(`"${clipId}" is ${takenBy(clip)}, not a clip (ids are shared)`);
        if (clip && isScene(clip) && !args.flags.none) {
          throw new AiaError(`${clipId} is a scene (Animate, to export), and params drive only puppet clips: make it one first, aia clip ${id} ${clipId} --puppet`);
        }
        if (args.flags.none) {
          if (args.flags.by !== undefined) throw new AiaError('Say --by <param> or --none, not both');
          if (!clip) throw new AiaError(`${id} has no clip "${clipId}"`);
          if (!clip.driver) return ok(`${clipId} follows no param already.`);
          await store.apply(id, [{ op: 'set', target: clipId, props: { driver: null } }], { origin: ORIGIN, note: `${clipId} follows no param` });
          return ok(`${clipId} follows no param now: it only plays.`);
        }
        const by = args.flags.by;
        if (typeof by !== 'string') throw new AiaError('--by names the param: --by head_turn, --by head_turn=0..-1 or --by mouth=o');
        const [paramId, span] = by.split('=');
        const param = findObject(doc, paramId);
        if (param?.type !== 'param') {
          const params = doc.objects.filter((o) => o.type === 'param').map((o) => o.id);
          throw new AiaError(`${id} has no param "${paramId}" (params: ${params.join(', ') || 'none yet: aia param <doc> <param> makes one'})`);
        }
        /** @type {Record<string, unknown>} */
        let driver;
        /** @type {string[]} */
        const notes = [];
        if (param.kind === 'enum') {
          const options = /** @type {string[]} */ (param.options ?? []);
          if (!span || !options.includes(span)) throw new AiaError(`${paramId} is an enum: say which option plays the clip, --by ${paramId}=${options[1] ?? options[0] ?? 'o'} (options: ${options.join(', ')})`);
          if (span === restOf(param)) notes.push(`${span} is ${paramId}'s rest, so ${clipId} shows whenever nobody sets ${paramId}.`);
          driver = { param: paramId, equals: span };
        } else {
          const rest = Number(restOf(param));
          let { from, to } = /** @type {{ from: number, to: number }} */ (defaultDriver(param));
          if (span !== undefined) {
            const m = /^(-?[\d.]+)\.\.(-?[\d.]+)$/.exec(span);
            if (!m || !Number.isFinite(Number(m[1])) || !Number.isFinite(Number(m[2]))) throw new AiaError(`--by ${by}: the span is from..to, like --by ${paramId}=0..1 or =0..-1`);
            [from, to] = [Number(m[1]), Number(m[2])];
          }
          if (from === to) throw new AiaError(`--by ${by}: from and to must differ`);
          if (from !== rest) notes.push(`${paramId} rests at ${short(rest)}, not ${short(from)}: there ${clipId} is not at its start, so the setup does not show with every param at rest.`);
          driver = { param: paramId, from, to };
        }
        const op = clip ? { op: 'set', target: clipId, props: { driver } } : { op: 'create', type: 'clip', id: clipId, props: { usage: 'puppet', driver } };
        const { document: after } = await store.apply(id, [op], { origin: ORIGIN, note: `${clipId} follows ${paramId}` });
        const made = /** @type {DocObject} */ (findObject(after, clipId));
        const keys = keyTimes(made).length ? '' : `\nKey what it changes at its end: aia key ${id} ${clipId} --at ${short(Number(made.duration ?? 1))} <bone>.rotation=…`;
        return ok(`${clipLine(made)}${notes.map((n) => `\n${n}`).join('')}${keys}\nTry it: aia render ${id} --param ${paramId}=${param.kind === 'enum' ? driver.equals : short(Number(driver.to))}`);
      },
    },
  };
}

/**
 * The moment the render and bounds flags ask for: --clip and --at (a time), --param (values), each checked; with
 * --times, several times. Undefined when none is given.
 * @param {Doc} doc @param {import('./common.js').Args['flags']} flags
 * @returns {{ clip: string | null, times: number[], params: Record<string, number | string> } | undefined}
 */
export function momentFlags(doc, flags) {
  if (flags.clip === undefined && flags.at === undefined && flags.times === undefined && flags.param === undefined) return undefined;
  /** @type {string | null} */
  let clip = null;
  if (flags.clip !== undefined) {
    const found = typeof flags.clip === 'string' ? findObject(doc, flags.clip) : undefined;
    if (found?.type !== 'clip') {
      const clips = doc.objects.filter((o) => o.type === 'clip').map((o) => o.id);
      throw new AiaError(`--clip names a clip, and there is none called "${flags.clip}" (clips: ${clips.join(', ') || 'none'})`);
    }
    clip = found.id;
  }
  if (flags.at !== undefined && flags.times !== undefined) throw new AiaError('Say --at t (one moment) or --times a,b,c (a strip), not both');
  if ((flags.at !== undefined || flags.times !== undefined) && !clip) throw new AiaError('--at and --times are moments of a clip: say which with --clip <clip>');
  let times = [0];
  if (flags.at !== undefined) times = [timeFlag(flags.at, '--at')];
  if (flags.times !== undefined) {
    times = String(flags.times).split(',').map((s) => s.trim()).filter(Boolean).map((s) => timeFlag(s, '--times'));
    if (times.length < 2) throw new AiaError('--times takes two or more times: --times 0,0.25,0.5,0.75,1');
    if (times.length > 12) throw new AiaError('--times takes at most 12 times');
  }
  if (clip && flags.at === undefined && flags.times === undefined) times = [Number(findObject(doc, clip)?.duration ?? 1)];
  /** @type {Record<string, number | string>} */
  const params = {};
  const scene = clip ? findObject(doc, clip) : undefined;
  if (flags.param !== undefined && scene && isScene(scene)) throw new AiaError(`${clip} is a scene: it plays only its keys, with no params (params are Puppet's)`);
  if (flags.param !== undefined) {
    if (typeof flags.param !== 'string') throw new AiaError('--param takes params and values: --param head_turn=0.5,mouth=o');
    for (const item of flags.param.split(',').map((s) => s.trim()).filter(Boolean)) {
      const [name, value, ...rest] = item.split('=');
      const param = findObject(doc, name);
      if (param?.type !== 'param') throw new AiaError(`there is no param "${name}" (--param)`);
      if (rest.length || value === undefined || value === '') throw new AiaError(`"${item}": --param takes name=value, like head_turn=0.5`);
      if (param.kind === 'enum') {
        if (!(/** @type {string[]} */ (param.options ?? [])).includes(value)) throw new AiaError(`"${item}": ${name} is one of ${(/** @type {string[]} */ (param.options ?? [])).join(', ')}`);
        params[name] = value;
      } else {
        const n = Number(value);
        if (!Number.isFinite(n)) throw new AiaError(`"${item}": ${name} takes a number`);
        params[name] = n;
      }
    }
  }
  return { clip, times, params };
}

/**
 * The animated values at one time of a moment, with a test pose's turns added on top.
 * @param {Doc} doc @param {{ clip: string | null, params: Record<string, number | string> } | undefined} moment @param {number} t
 * @param {Record<string, number> | undefined} turns
 */
export function momentValues(doc, moment, t, turns) {
  const values = moment ? evaluate(doc, { clip: moment.clip, t, params: moment.params }) : {};
  return turnValues(doc, turns, values) ?? values;
}

/**
 * What a moment is, for an answer: "wave at 0.5 s; params head_turn 0.5 (wave keys it)".
 * @param {Doc} doc @param {{ clip: string | null, params: Record<string, number | string> }} moment @param {number} [t]
 */
export function momentText(doc, moment, t) {
  const at = moment.clip ? `${moment.clip}${t !== undefined ? ` at ${short(t)} s` : ''}` : '';
  const now = paramsAt(doc, { clip: moment.clip, t: t ?? 0, params: moment.params });
  const set = Object.entries(now).filter(([name, v]) => name in moment.params || v !== restOf(/** @type {DocObject} */ (findObject(doc, name))));
  const driven = set.map(([name, v]) => {
    const param = /** @type {DocObject} */ (findObject(doc, name));
    const clips = doc.objects.filter((c) => c.type === 'clip' && /** @type {any} */ (c.driver)?.param === name && c.id !== moment.clip);
    const where = clips.map((c) => `${c.id} at ${short(drivenTime(c, param, v))} s`).join(', ');
    return `${name} ${said(v)}${where ? ` (${where})` : ''}`;
  });
  return [at, driven.length ? `params ${driven.join(', ')}` : ''].filter(Boolean).join('; ');
}
