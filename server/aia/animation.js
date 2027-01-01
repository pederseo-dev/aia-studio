// `aia` commands for animation (decision 14 in docs/rebuild.md): clips, which are scenes (Animate: a timeline to
// export, only keys), puppet clips (Puppet: short animations an app plays live) or poses (Puppet: still shapes a
// param blends), their keys, and params with their stops (which pose shows at which value). Looking at a moment is `render` and `bounds` with --clip, --at,
// --times and --param (output.js), through the same evaluator as the editor and the runtime.

import { findObject, newDocument } from '../../src/core/document.js';
import { drawingsOf, unseenText } from '../../src/core/drawings.js';
import { apply, verticesOf } from '../../src/core/geometry.js';
import { takenBy } from '../../src/core/operations.js';
import { nextPointName, pointsNamed } from '../../src/core/points.js';
import { channelError, easedKeys, holdJumps, keyTimes, keyValueError, movedKeys, poseEntries, roundTime, scaledHold, scaledTracks, setupEntries, stopError, withKeys, withStop, withoutKeys } from '../../src/core/clips.js';
import { ANIMATABLE, HOLD, NOW_AND_THEN, channelOf, easeError, evaluate, hasOptions, holdOf, isPose, isScene, isPuppet, poseWeights, rangeOf, restOf, setupValue, stopsOf, targetOf, tracksOf } from '../../src/core/pose.js';
import { vertexOps } from '../../src/core/weld.js';
import { contractOf, undescribedIn } from '../../src/core/contract.js';
import { lipsyncProps, mouthLine } from '../../src/core/lipsync.js';
import { lipsyncOf } from '../../src/core/lipsync.js';
import { VOICE_MARK } from '../../src/core/component.js';
import { MANNERS } from '../../src/core/manners.js';
import { personalityOf } from '../../src/core/personality.js';
import { isSpoken, speakersOf, voiceOf } from '../../src/core/voice.js';
import { FADE, fadeOf } from '../../src/core/live.js';
import { boneOnArtboard, posedDoc, reachOf, targetTurning, boneLayerOf } from '../../src/core/skeleton.js';
import { nearAngle } from '../../src/core/ik.js';
import { shortTexts } from './bones.js';
import { AiaError, compactJson, ok, said, short, timeFlag } from './common.js';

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


/** --ease: a curve's name or x1,y1,x2,y2. @param {string | true | undefined} value @returns {Ease | undefined} */
function easeFlag(value) {
  if (value === undefined) return undefined;
  if (value === true) throw new AiaError('--ease needs a curve: linear, step, smooth, ease-in, ease-out, ease-in-out or x1,y1,x2,y2');
  const parts = value.split(',');
  /** @type {unknown} */
  const ease = parts.length === 4 ? parts.map(Number) : value;
  const problem = easeError(ease);
  if (problem) throw new AiaError(`--ease ${problem}`);
  return /** @type {Ease} */ (ease);
}

/** @param {number} angle */
const roundAngle = (angle) => Math.round(angle * 100) / 100 || 0;

/** What a clip is, in a line: "wave (puppet clip): 1.2 s, loop; keys at 0, 0.6, 1.2; animates arm.rotation". @param {DocObject} clip */
function clipLine(clip) {
  const times = keyTimes(clip);
  const animates = Object.entries(tracksOf(clip)).flatMap(([target, props]) => Object.keys(props).map((p) => `${target}.${p}`));
  const what = animates.length ? `; keys at ${times.map(short).join(', ')}; animates ${animates.join(', ')}` : '; no keys yet';
  const about = typeof clip.description === 'string' && clip.description ? ` "${clip.description}"` : '';
  const fade = isScene(clip) || isPose(clip) ? '' : `, fade ${short(Number(clip.fade ?? FADE))} s`;
  return `${clip.id} (${isScene(clip) ? 'scene' : isPose(clip) ? 'pose' : 'puppet clip'}): ${short(Number(clip.duration ?? 1))} s, ${clip.loop ?? 'once'}${clip.loop === HOLD ? ` from ${holdOf(clip).map(short).join(' to ')} s` : ''}${fade}${what}${about}`;
}

/** What a hold jumps at each round, as a note, or ''. @param {Doc} doc @param {DocObject} clip */
function holdNote(doc, clip) {
  const jumps = holdJumps(doc, clip);
  return jumps.length ? `\nIts round jumps: ${jumps.slice(0, 6).join(', ')}${jumps.length > 6 ? ` and ${jumps.length - 6} more` : ''} ${jumps.length === 1 ? 'is' : 'are'} not the same at both marks (${holdOf(clip).map(short).join(' and ')} s). Key the same value at both.` : '';
}

/** A lipsync's letters, as a note, or ''. @param {DocObject} made */
const mouthNote = (made) => (made.kind === 'lipsync' ? `\n${mouthLine(made)}` : '');

/** What a param is, in a line, with its stops: "turn: number -1 to 1, rest 0; stops -1 turn_left, 0 setup, 1 turn_right". @param {DocObject} param */
function paramLine(param) {
  const range =
    hasOptions(param)
      ? `${param.kind}: ${(Array.isArray(param.options) ? param.options : []).join(', ') || 'no options yet'}`
      : param.kind === 'pad'
        ? 'pad x,y from -1 to 1'
        : `number ${rangeOf(param).map(short).join(' to ')}`;
  const stops = stopsOf(param).map((s) => `${said(s.at)} ${s.pose ?? 'setup'}`);
  const about = typeof param.description === 'string' && param.description ? ` "${param.description}"` : '';
  return `${param.id}: ${range}; resting at ${said(restOf(param))}; ${stops.length ? `stops ${stops.join(', ')}` : `no poses yet (aia param <doc> ${param.id} --stop …)`}${about}`;
}

/** The params' stops a pose leaves when it is deleted or stops being a pose, as a note, or ''. @param {Doc} doc @param {string} pose */
function unstopped(doc, pose) {
  const where = doc.objects.filter((o) => o.type === 'param').flatMap((p) => stopsOf(p).filter((s) => s.pose === pose).map((s) => `${p.id} ${said(s.at)}`));
  return where.length ? `\nIt is no longer at ${where.join(', ')} (those stops are gone).` : '';
}

/** Why the setup does not show at a param's rest, or ''. @param {DocObject} param */
function restNote(param) {
  const placed = new Set(stopsOf(param).map((s) => String(s.at)));
  const corners = ['up_left', 'up_right', 'down_left', 'down_right'].filter((c) => !placed.has(c) && c.split('_').some((side) => placed.has(side)));
  const cornerNote = param.kind === 'pad' && corners.length
    ? `\nAn empty place shows the setup, so toward ${corners.join(', ')} the point goes back to the setup: put a pose there too if it should hold.`
    : '';
  const shown = [...poseWeights(param, restOf(param)).keys()];
  if (!shown.length) return cornerNote;
  if (param.kind === 'pad') return `\nAt its rest (the center) ${param.id} shows ${shown.join(', ')}, so the setup does not show with every param at rest: leave the center empty (--unstop center).${cornerNote}`;
  return `\nAt its rest (${said(restOf(param))}) ${param.id} shows ${shown.join(', ')}, so the setup does not show with every param at rest: put the setup there (--stop ${said(restOf(param))}=setup) or move its rest.${cornerNote}`;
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
  const match = /^([a-z][a-zA-Z0-9_.]*?)([+-]?)=(.*)$/.exec(word);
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
  // A param: turn=0.5; a pad: look=0.5,-1 (or one axis: look.x=0.5).
  if (segments.length === 1) {
    const param = findObject(doc, left);
    if (param?.type !== 'param') throw new AiaError(`"${word}": ${left} is not a param; key a property: ${left}.<property>=value`);
    if (param.kind !== 'pad') return [entry(left, 'value', text)];
    const [x, y, ...rest] = text.split(',');
    if (rest.length || y === undefined) throw new AiaError(`"${word}": ${left} is a pad, so it takes x,y (${left}=0.5,-1) or one axis (${left}.x=0.5)`);
    return [entry(left, 'x', x.trim()), entry(left, 'y', y.trim())];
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
    else out.push(`${e.target}${findObject(doc, e.target)?.type === 'param' && e.property === 'value' ? '' : `.${e.property}`} ${said(e.value)}`);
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
  const { store, ORIGIN, need, resolved, inside } = ctx;

  /** A clip by itself at a moment (no param's pose on top), as posed. @param {Doc} doc @param {string | null} clip @param {number} t */
  const alone = (doc, clip, t) => posedDoc(doc, evaluate(doc, { clip, t, poses: false, exact: true })) ?? doc;

  /** A clip by id, or an error that lists them. @param {Doc} doc @param {string} id @param {string} clipId */
  const needClip = (doc, id, clipId) => {
    const clip = findObject(doc, clipId);
    if (clip?.type === 'clip') return clip;
    const clips = doc.objects.filter((o) => o.type === 'clip').map((o) => o.id);
    throw new AiaError(`${id} has no clip "${clipId}"${clip ? ` (it is ${takenBy(clip)})` : ''}; clips: ${clips.join(', ') || 'none yet (aia clip <doc> <id> makes one)'}`);
  };

  /** @type {Record<string, import('./common.js').Command>} */
  const commands = {
    contract: {
      usage: 'aia contract <doc>',
      words: 1,
      summary: 'What the character takes from an app or its AI: each param and puppet clip and its values, as JSON',
      details:
        'Every param and puppet clip by its name, with its type and what it does (about):\n' +
        '  number  a number param (min, max, rest)       option  an enum param (options, rest)\n' +
        '  point   a pad (x, y from -1 to 1)             action  a clip that plays once (its seconds)\n' +
        '  switch  a clip that goes on until it is turned off (a loop, or one that plays now and then)\n' +
        '  hold    a clip that stays until it is turned off or another gesture comes (seconds: the least it lasts)\n' +
        '  lipsync the mouth (its shapes, rest): the text moves it\n' +
        'Scenes and poses are left out: an app plays\n' +
        'neither. After it, the voice it has (aia voice) and, if it acts, its {voice: …} mark.\n' +
        'An exported component has the same as contract, and as text for a prompt as instructions (aia export\n' +
        '--format component). about is the description; what has none gets a\n' +
        'generic one, and the answer names it: write it, as it is how that AI chooses (aia clip <doc> <clip>\n' +
        '--description, aia param <doc> <param> --description).\n' +
        'Example: aia contract puppet',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const doc = (await store.get(id, ORIGIN)).document;
        const bare = undescribedIn(doc);
        const note = bare.length ? `\nWith no description: ${bare.join(', ')} (an app’s AI reads them to choose).` : '';
        const voice = voiceOf(doc);
        const own = !voice ? '' : `\nIts voice: ${voice.kind}${isSpoken(voice) ? ` (${voice.speaker}). Write its scripts in Spanish: it speaks only Spanish.` : ': made-up syllables, in any language.'}${voice.kind === 'expressive' ? `\n${VOICE_MARK}` : ''}`;
        return ok(`${compactJson(contractOf(doc))}${own}${note}`);
      },
    },

    clip: {
      usage: 'aia clip <doc> [<clip> [--scene | --puppet | --pose] [--duration s [--stretch]] [--loop once|hold|loop|pingpong|now-and-then] [--hold from,to] [--fade s] [--description "…"] | <clip> --delete]',
      summary: 'Lists the scenes, puppet clips, poses and params; makes a clip or changes its length and loop',
      details:
        'A clip holds keys over time (aia key). Time 0 is the setup: a track with no key at 0 starts from the setup.\n' +
        'Clips are not drawn and not layers. A clip is one of three things:\n' +
        '  --scene (the default): a timeline of Animate mode, to export as video (aia export <doc> --format mp4 --clip\n' +
        '  <scene>). It plays the setup and its own keys, nothing else (no params; copy a pose into it with aia key --pose).\n' +
        '  --puppet: a clip of Puppet mode, that an app or its AI plays live (wave, blink, idle). It can key params.\n' +
        '  --pose: a still shape of Puppet mode (a smile, a head turned, a mouth shape), keyed at one moment (usually\n' +
        '  its end, t = 1), that params blend: aia param <doc> <param> --stop 1=<pose> puts it at a value. It keys no\n' +
        '  params.\n' +
        '--duration is its length in seconds; with --stretch the keys stretch with it (otherwise a key past the new end\n' +
        'is refused; a hold’s marks stretch too). --loop: once stays at the end, loop starts over, pingpong goes back and\n' +
        'forth, and two for puppet clips, live: now-and-then plays again by itself every 2 to 6 s, at uneven times, until it\n' +
        'is stopped (a blink); hold comes in, goes round between two marks until it is let go, and goes out (thinking).\n' +
        '--hold 0.4,1.6 says its marks and makes it hold; key the same values at both, so the round does not jump (the same\n' +
        'time twice: it stays still there). Live, a clip that plays once or holds is a gesture: they go one at a time, in\n' +
        'order, over the others. --fade: a puppet\n' +
        'clip comes in and goes out over that many seconds when it plays live (0.2 by default; 0 cuts). --description\n' +
        'says what it does in a few words (the app’s AI reads it).\n' +
        'Without a clip it lists every clip and param.\n' +
        'Example: aia clip puppet wave --puppet --duration 1.2 --description "waves with the right hand";\n' +
        'aia clip puppet smile --pose; aia clip puppet intro --duration 6',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const clipId = args.positional[1];
        if (typeof args.flags.pose === 'string') throw new AiaError(`--pose goes after the clip, alone: aia clip ${id} <pose> --pose`);
        const doc = (await store.get(id, ORIGIN)).document;
        if (!clipId) {
          const clips = doc.objects.filter((o) => o.type === 'clip');
          const params = doc.objects.filter((o) => o.type === 'param');
          if (!clips.length && !params.length) return ok(`${id} has no clips or params yet. Make a scene to export: aia key ${id} <scene> --at 1 <bone>.rotation=30; a puppet clip: add --puppet; a pose: aia clip ${id} <pose> --pose.`);
          const scenes = clips.filter(isScene);
          const puppet = clips.filter((c) => !isScene(c) && !isPose(c));
          const poses = clips.filter(isPose);
          /** @param {string} title @param {string[]} lines */
          const block = (title, lines) => [`${title} (${lines.length}):`, ...lines.map((l) => `  ${l}`)];
          return ok(
            [
              ...block('Scenes, Animate', scenes.map(clipLine)),
              ...block('Puppet clips', puppet.map(clipLine)),
              ...block('Poses, Puppet', poses.map(clipLine)),
              ...block('Params, Puppet', params.map((p) => paramLine(p))),
            ].join('\n'),
          );
        }
        const clip = findObject(doc, clipId);
        if (clip && clip.type !== 'clip') throw new AiaError(`"${clipId}" is ${takenBy(clip)}, not a clip (layers, parts, bones, clips and params share one set of ids)`);
        if (args.flags.delete) {
          if (!clip) throw new AiaError(`${id} has no clip "${clipId}"`);
          await store.apply(id, [{ op: 'delete', target: clipId }], { origin: ORIGIN, note: `Delete clip ${clipId}` });
          return ok(`Deleted the clip ${clipId}.${unstopped(doc, clipId)}`, [unstopped(doc, clipId)]);
        }
        /** @type {Record<string, unknown>} */
        const props = {};
        const kinds = ['scene', 'puppet', 'pose'].filter((k) => args.flags[k]);
        if (kinds.length > 1) throw new AiaError('A clip is one of --scene, --puppet or --pose, not several');
        if (kinds.length) props.usage = kinds[0];
        if (args.flags.duration !== undefined) {
          const d = timeFlag(args.flags.duration, '--duration');
          if (d < 0.01) throw new AiaError('--duration must be at least 0.01 s');
          props.duration = d;
          if (args.flags.stretch !== undefined && clip) Object.assign(props, { tracks: scaledTracks(tracksOf(clip), d / Number(clip.duration ?? 1)) }, scaledHold(clip, d / Number(clip.duration ?? 1)));
          const last = clip ? (keyTimes(clip).at(-1) ?? 0) : 0;
          if (args.flags.stretch === undefined && last > d + 1e-9) throw new AiaError(`${clipId} has keys up to ${short(last)} s: add --stretch to squeeze them into ${short(d)} s, or move or delete them first (aia key ${id} ${clipId} --at ${short(last)} --to … | --delete)`);
        } else if (args.flags.stretch !== undefined) throw new AiaError('--stretch goes with --duration: the keys stretch to the new length');
        if (args.flags.loop !== undefined) {
          if (!['once', HOLD, 'loop', 'pingpong', NOW_AND_THEN].includes(String(args.flags.loop))) throw new AiaError(`--loop is once, ${HOLD}, loop, pingpong or ${NOW_AND_THEN}`);
          props.loop = args.flags.loop;
          if (props.loop === HOLD && args.flags.hold === undefined && clip?.holdTo === undefined) throw new AiaError('A clip that holds needs its two marks: --hold 0.4,1.6 (where its round starts and ends)');
        }
        if (args.flags.hold !== undefined) {
          const marks = String(args.flags.hold).split(',').map((s) => (s.trim() === '' ? NaN : Number(s)));
          if (marks.length !== 2 || marks.some((n) => !Number.isFinite(n) || n < 0)) throw new AiaError('--hold takes where the round starts and ends, in seconds: --hold 0.4,1.6');
          if ((props.loop ?? HOLD) !== HOLD) throw new AiaError(`--hold makes the clip hold: it does not go with --loop ${props.loop}`);
          Object.assign(props, { loop: HOLD, holdFrom: marks[0], holdTo: marks[1] });
        }
        if ((props.loop === NOW_AND_THEN || props.loop === HOLD) && !clip && !kinds.length) props.usage = 'puppet';
        if (args.flags.fade !== undefined) {
          /** @type {DocObject} */
          const after = { id: clipId, type: 'clip', parent: null, ...clip, ...props };
          if (!isPuppet(after)) throw new AiaError(`--fade is for puppet clips, that play live (${clipId} is ${isPose(after) ? 'a pose' : 'a scene'}${clip ? '' : ': add --puppet'})`);
          props.fade = timeFlag(args.flags.fade, '--fade');
        }
        if (args.flags.description !== undefined) props.description = args.flags.description === true ? '' : args.flags.description;
        if (clip && !Object.keys(props).length) return ok(`${clipLine(clip)}${holdNote(doc, clip)}\nIts keys: aia keys ${id} ${clipId}.`);
        const op = clip ? { op: 'set', target: clipId, props } : { op: 'create', type: 'clip', id: clipId, props };
        const { document: after } = await store.apply(id, [op], { origin: ORIGIN, note: `${clip ? 'Change' : 'Make'} clip ${clipId}` });
        const made = /** @type {DocObject} */ (findObject(after, clipId));
        const gone = clip && isPose(clip) && !isPose(made) ? unstopped(doc, clipId) : '';
        const fade = isPuppet(made) ? fadeOf(made) : 0;
        const cut = isPuppet(made) && fade < Number(made.fade ?? FADE) ? `\nIt comes in and goes out within its length: it plays with a fade of ${short(fade)} s, half of it.` : '';
        return ok(`${clip ? 'Changed' : 'Made'} the clip ${clipLine(made)}.${gone}${cut}${holdNote(after, made)}${clip ? '' : `\nKey it: aia key ${id} ${clipId} --at 0.5 <bone>.rotation=30 …`}`, [gone, cut, holdNote(after, made)]);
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
        '  turn=0.5                  a param (only in a puppet clip that plays, not in a pose or a scene)\n' +
        '--ease sets the curve of the stretch leaving these keys: linear (default), step (holds until the next key),\n' +
        'smooth (through the keys without slowing down, stopping only where the movement turns or ends: give it to every key of it),\n' +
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
        if (args.flags.pose === true) throw new AiaError('--pose takes the pose (or puppet clip) to copy: --pose happy');
        if (args.flags.pose !== undefined) add(poseEntries(doc, needClip(doc, id, String(args.flags.pose)), { params: existing ? isPuppet(existing) : !scene }));
        if (args.flags.setup) {
          if (!existing) throw new AiaError(`${id} has no clip "${clipId}"`);
          add(setupEntries(doc, existing));
        }
        if (!entries.length) throw new AiaError(args.flags.setup ? `${clipId} animates nothing yet: key something first` : 'Say what to key: target.property=value… (arm.rotation=30), or --pose <clip>');
        const withParams = entries.some((e) => findObject(doc, e.target)?.type === 'param');
        if (existing && isPose(existing) && withParams) throw new AiaError(`${clipId} is a pose, and a pose keys no params (params blend poses); a puppet clip that plays can key them`);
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
          ...entries.flatMap((e) => {
            const held = e.property === 'rotation' ? targetTurning(after, e.target) : undefined;
            return held ? [`${e.target}.rotation has no effect: ${e.target} turns by itself to reach ${held.target}, ${held.bone === e.target ? 'its Target' : `the Target of ${held.bone}`}. Key ${held.target} instead.`] : [];
          }),
          ...[...shortTexts(after, alone(after, clipId, t)).values()].map((text) => `At ${short(t)} s ${text}.`),
          unseenText(after, clipId),
        ].filter(Boolean);
        const clip = /** @type {DocObject} */ (findObject(after, clipId));
        const times = [0, 0.25, 0.5, 0.75, 1].map((f) => short(f * Number(clip.duration ?? 1)));
        return ok(`Keyed at ${short(t)} s: ${keyed}.${notes.map((n) => `\n${n}`).join('')}\n${clipLine(clip)}\nSee it: aia render ${id} --clip ${clipId} --times ${[...new Set(times)].join(',')}`, notes.slice(existing ? 0 : 1));
      },
    },

    reach: {
      usage: 'aia reach <doc> <clip> --at t <bone=x,y>… [--flip] [--ease curve] [--puppet]',
      summary: 'Keys a bone’s joint at a place of the artboard, turning the two bones above it (a hand to the mouth)',
      details:
        'Takes the joint of each bone to x,y on the artboard at time t of the clip, turning the two bones above it (a wrist: its\n' +
        'elbow’s and shoulder’s bones), and keys their rotations, as aia key would. It ties nothing: between keys the hand goes\n' +
        'by its angles. For a foot that stays put while the body moves, use a Target (aia bone … --target).\n' +
        'A bone that is a Target, or a root bone, moves there itself (its x, y are keyed), and what reaches for it follows.\n' +
        'The elbow bends to the side it bends to at that moment; --flip bends it to the other. The bones keep their length:\n' +
        'the answer says whether it got there or how far it stayed. The clip is made if it is not there, as in aia key.\n' +
        'The hand turns with the forearm: turn it after (aia key puppet wave --at 0.5 wrist_r.rotation=20).\n' +
        'Example: aia reach puppet eat --at 0.5 wrist_r=420,310 --ease ease-out',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const clipId = need(args, 1, 'the clip');
        const doc = await resolved(id);
        const existing = findObject(doc, clipId);
        if (existing && existing.type !== 'clip') throw new AiaError(`"${clipId}" is ${takenBy(existing)}, not a clip (ids are shared): pick another name for the clip`);
        if (args.flags.at === undefined) throw new AiaError('--at says when, in seconds: aia reach <doc> <clip> --at 0.5 wrist_r=420,310');
        const t = timeFlag(args.flags.at, '--at');
        const words = args.positional.slice(2);
        if (!words.length) throw new AiaError('Say which bone goes where, on the artboard: wrist_r=420,310');
        /** The clip's values at t, as long as the key past its end makes it (a loop would give another moment). @param {Tracks} tracks */
        const valuesWith = (tracks) =>
          existing ? evaluate({ ...doc, objects: doc.objects.map((o) => (o === existing ? { ...o, tracks, duration: Math.max(t, Number(o.duration ?? 1)) } : o)) }, { clip: clipId, t, poses: false, exact: true }) : evaluate(doc, { clip: null, t, poses: false, exact: true });
        const values = valuesWith(existing ? tracksOf(existing) : {});
        const around = existing ? valuesWith(withoutKeys(tracksOf(existing), t, []).tracks) : {};
        /** @type {{ bone: string, x: number, y: number }[]} */
        const goals = [];
        /** @type {Map<string, Record<string, number>>} */
        const set = new Map();
        for (const word of words) {
          const [bone, place = '', ...rest] = word.split('=');
          const [x, y, ...more] = place.split(',').map((s) => (s.trim() === '' ? NaN : Number(s)));
          if (rest.length || more.length || !Number.isFinite(x) || !Number.isFinite(y)) throw new AiaError(`"${word}": say a bone and a place of the artboard, like wrist_r=420,310`);
          const object = findObject(doc, bone);
          if (object?.type !== 'bone') throw new AiaError(`${id} has no bone "${bone}"${object ? ` (it is ${takenBy(object)})` : ''}`);
          goals.push({ bone, x, y });
        }
        /** How many bones a bone hangs from. @param {string} bone @returns {number} */
        const depth = (bone) => {
          const above = findObject(doc, String(findObject(doc, bone)?.parent));
          return above?.type === 'bone' ? 1 + depth(above.id) : 0;
        };
        /** @type {string[]} */
        const unflipped = [];
        // The body before the hand that hangs from it, in any order they are said.
        for (const { bone, x, y } of [...goals].sort((a, b) => depth(a.bone) - depth(b.bone))) {
          const posed = posedDoc(doc, values) ?? doc;
          const object = /** @type {DocObject} */ (findObject(doc, bone));
          const layer = /** @type {DocObject} */ (boneLayerOf(posed, object));
          let reached;
          try {
            reached = reachOf(doc, posed, bone, apply(inside(posed, layer.id), { x, y }), { flip: args.flags.flip === true });
          } catch (e) {
            throw new AiaError(e.message);
          }
          for (const [target, props] of Object.entries(reached.values)) {
            // The turn nearest to what the clip has around t, not to a key of before that this one replaces: it goes the short way.
            if ('rotation' in props) props.rotation = roundAngle(nearAngle(props.rotation, Number(around[target]?.rotation ?? findObject(doc, target)?.rotation ?? 0)));
            values[target] = { ...values[target], ...props };
            set.set(target, { ...set.get(target), ...props });
          }
          if (args.flags.flip && Object.keys(reached.values).length < 2) unflipped.push(`--flip does nothing for ${bone}: ${bone in reached.values ? 'it moves there itself' : 'only one bone turns to take it there'}.`);
        }
        const keyed = [...set].flatMap(([target, props]) => Object.entries(props).map(([property, value]) => `${target}.${property}=${value}`));
        const { flip: _flip, ...flags } = args.flags;
        const result = await commands.key.run({ ...args, positional: [id, clipId, ...keyed], flags });
        const after = await resolved(id);
        const posed = alone(after, clipId, t);
        const lines = goals.map(({ bone, x, y }) => {
          const joint = /** @type {{ joint: import('../../src/core/geometry.js').Point }} */ (boneOnArtboard(posed, /** @type {DocObject} */ (findObject(posed, bone)))).joint;
          const far = Math.hypot(joint.x - x, joint.y - y);
          return far > 0.5 ? `${bone} stays ${short(Math.round(far * 10) / 10)} px short of ${short(x)},${short(y)}, at ${short(Math.round(joint.x * 10) / 10)},${short(Math.round(joint.y * 10) / 10)}.` : `${bone} got to ${short(x)},${short(y)}.`;
        });
        return ok(`${[...lines, ...unflipped].join('\n')}\n${result.text}`, [...lines.filter((l) => l.includes(' short of ')), ...unflipped, ...(result.notes ?? [])]);
      },
    },

    keys: {
      usage: 'aia keys <doc> <clip>',
      words: 2,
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
        const lost = unseenText(doc, clip.id);
        return ok(`${clipLine(clip)}\n${lines.join('\n') || '  no keys yet'}${lost && `\n${lost}`}`);
      },
    },

    drawings: {
      usage: 'aia drawings <doc> [every-frame|15|12]',
      words: 2,
      summary: 'How many drawings a second it shows when it plays: every frame, or 15 or 12, as cartoons on twos',
      details:
        'With 15 or 12, all of the drawing changes together and holds still until the next one, everywhere it plays: the\n' +
        'timeline, Live, aia render, videos, sprites and the component. The keys, the voice and the lengths stay as they are:\n' +
        'each key shows in the drawing nearest to it. Two keys of a track with other values nearer than one drawing may fall\n' +
        'in the same one, and only the last is seen: the answer says which. every-frame (by default) puts it all back.\n' +
        'A video goes best at a rate they divide: 30 for 15, 24 for 12. Without a value it says how it is now.\n' +
        'Example: aia drawings puppet 15',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const value = args.positional[1]?.toLowerCase();
        const doc = (await store.get(id, ORIGIN)).document;
        const values = /** @type {string[]} */ (ctx.schema.get('meta')?.properties.drawingsPerSecond.values ?? []);
        if (value !== undefined && !values.includes(value)) throw new AiaError(`the drawings a second are one of: ${values.join(', ')}`);
        if (value !== undefined) await store.apply(id, [{ op: 'set', target: 'meta', props: { drawingsPerSecond: value } }], { origin: ORIGIN, note: `Drawings per second: ${value}` });
        const after = value === undefined ? doc : { ...doc, meta: { ...doc.meta, drawingsPerSecond: value } };
        const n = drawingsOf(after);
        const lost = unseenText(after);
        return ok(`${n ? `${id} shows ${n} drawings a second when it plays, one each ${Math.round(1000 / n)} ms; each key shows in the nearest one.` : `${id} is drawn on every frame.`}${lost && `\n${lost}`}`, [lost]);
      },
    },

    voice: {
      usage: 'aia voice <doc> [none|normal|expressive|babble] [--speaker name] [--pitch n] [--speed n] [--intensity n]',
      words: 2,
      summary: 'Puppet: the character’s own voice, that says its scripts in Live and in the exported component',
      details:
        'normal speaks, only in Spanish; --speaker says who (sofia and elena are women’s voices, pablo and mateo men’s).\n' +
        `expressive speaks Spanish too, and acts what a script asks with {voice: scared}, until another {voice}: ${Object.keys(MANNERS).join(', ')}.\n` +
        'It changes only the voice: the face and the body have their own marks. --speaker man or woman act best;\n' +
        `the others are ${speakersOf('expressive').slice(2).join(', ')}.\n` +
        '--intensity 0.7 acts less (0.4 to 1.3; over 1.2 it swallows some words).\n' +
        'babble says made-up syllables, one for each of the text’s, in any language. none (by default): the scripts are\n' +
        'silent, and the app gives the sound if there is any. --pitch 1.5 is higher (0.5 to 2; a small creature is high, a\n' +
        'giant low) and --speed 0.8 slower (0.5 to 2). With a voice, the mouth and the marks go with the sound and a\n' +
        '{wait} is a real pause. It is heard in the editor and in the component, not in aia render --say, whose times are\n' +
        'a calm voice’s. In the exported component the babble adds 0.5 MB, the normal voice a second file of 14 MB and the expressive one two of 30 MB.\n' +
        'Without a kind or flags it says which one it has.\n' +
        'Example: aia voice puppet normal --speaker mateo --pitch 0.8',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const kind = args.positional[1]?.toLowerCase();
        /** @type {Record<string, unknown>} */
        const props = kind === undefined ? {} : { voice: kind };
        if (args.flags.speaker !== undefined) props.voiceSpeaker = String(args.flags.speaker).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
        for (const [flag, name, least, most] of /** @type {[string, string, number, number][]} */ ([['pitch', 'voicePitch', 0.5, 2], ['speed', 'voiceSpeed', 0.5, 2], ['intensity', 'voiceIntensity', 0.4, 1.3]])) {
          if (args.flags[flag] === undefined) continue;
          const n = Number(args.flags[flag]);
          if (!(n >= least && n <= most)) throw new AiaError(`--${flag} is a number from ${least} to ${most} (1 is as it is)`);
          props[name] = n;
        }
        for (const [name, what] of [['voice', 'the voice'], ['voiceSpeaker', '--speaker']]) {
          const values = /** @type {string[]} */ (ctx.schema.get('meta')?.properties[name].values ?? []);
          if (props[name] !== undefined && !values.includes(String(props[name]))) throw new AiaError(`${what} is one of: ${values.join(', ')}`);
        }
        const doc = (await store.get(id, ORIGIN)).document;
        const next = { ...doc.meta, ...props };
        if (props.voiceSpeaker !== undefined) {
          const speakers = next.voice === 'normal' || next.voice === 'expressive' ? speakersOf(next.voice) : [];
          if (!speakers.length) throw new AiaError('--speaker is for the voices that speak: aia voice <doc> normal --speaker mateo');
          if (!speakers.includes(String(props.voiceSpeaker))) throw new AiaError(`With the ${next.voice} voice, --speaker is one of: ${speakers.join(', ')}`);
        }
        if (props.voiceIntensity !== undefined && next.voice !== 'expressive') throw new AiaError('--intensity is for the expressive voice');
        if (Object.keys(props).length && kind === undefined && (next.voice ?? 'none') === 'none') throw new AiaError(`${id} has no voice yet: aia voice ${id} normal, expressive or babble`);
        if (Object.keys(props).length) await store.apply(id, [{ op: 'set', target: 'meta', props }], { origin: ORIGIN, note: `Voice: ${next.voice}` });
        const voice = voiceOf({ ...newDocument(), meta: next });
        if (!voice) return ok(`${id} has no voice: its scripts are silent (aia voice ${id} normal, expressive or babble gives it one).`);
        const how = `pitch ${voice.pitch}, speed ${voice.speed}${voice.kind === 'expressive' ? `, intensity ${voice.intensity}` : ''}`;
        const still = lipsyncOf(doc) ? '' : `\nIts mouth does not move with it: no param is the lipsync (aia param ${id} viseme --lipsync).`;
        return ok(`${isSpoken(voice) ? `${id} speaks with the ${voice.kind} voice (${voice.speaker}, ${how}): write its scripts in Spanish${voice.kind === 'expressive' ? ', with {voice: happy} for how it sounds' : ''}.` : `${id} babbles (${how}).`}${still}`, [still]);
      },
    },

    personality: {
      usage: 'aia personality <doc> ["text" ["more text"…]] [--none]',
      summary: 'Puppet: who the character is, as text for the prompt of the app’s AI',
      details:
        'Free text, in the language you want: its character, how it talks, how it treats people, what it avoids. Each text in quotes is a\n' +
        'line. It takes the place of the one there was; --none deletes it, and with no text it says the one there is.\n' +
        'It is not in the component, which has only how to move it: aia export <doc> --format component --out <doc>.zip gives it apart, as\n' +
        'personality.md, and the app uses it, changes it or leaves it out. How to use the marks is not written here: instructions says it.\n' +
        'Example: aia personality puppet "Curious and a bit clumsy. Laughs at its own mistakes." "Talks to children: short words, never scolds."',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const lines = args.positional.slice(1);
        const { document } = await store.get(id, ORIGIN);
        if (args.flags.none && lines.length) throw new AiaError('--none deletes it: write the text or --none, not both');
        if (!args.flags.none && !lines.length) {
          const text = personalityOf(document);
          return ok(text || `${id} has no personality written: aia personality ${id} "who it is, how it talks, how it treats people"`);
        }
        const personality = lines.join('\n').trim();
        if (!args.flags.none && !personality) throw new AiaError('The text is empty (--none deletes it)');
        if (personality === personalityOf(document)) return ok(personality ? `${id} has that personality already.` : `${id} had no personality.`);
        await store.apply(id, [{ op: 'set', target: 'meta', props: { personality } }], { origin: ORIGIN, note: 'Personality' });
        return ok(personality ? `${id} has its personality (${personality.length} letters): it goes in the component’s .zip as personality.md.` : `${id} has no personality now.`);
      },
    },

    param: {
      usage: 'aia param <doc> <param> [--min a --max b --default c | [--enum] --options a,b,c [--initial a] | --pad | --lipsync [--options rest,a,ei]] [--stop value=pose,…] [--unstop pose|value,…] [--description "…"] | <param> --delete',
      summary: 'Puppet: makes or changes a param (a control such as head_turn or viseme) and the poses it blends',
      details:
        'A param is a control the app, its AI or a slider sets; its stops say which pose shows at which value. A number\n' +
        'param goes from --min to --max (0 to 1 by default) and rests at --default; between two stops their poses blend\n' +
        'by nearness (a fader: smile at 0, frown at 1, and at 0.25 it shows 75 % smile and 25 % frown), and past the\n' +
        'first or last stop that stop holds. An enum (--options rest,a,e,o) rests at --initial (the first option) and\n' +
        'shows the poses of its option at 100 %. A pad (--pad) is a joystick: a point x,y, each from -1 to 1, resting at\n' +
        'its center, over a 3 × 3 grid of places (up_left, up, up_right, left, center, right, down_left, down,\n' +
        'down_right; up is y 1); the point blends the 4 places around it, and a place with no pose is the setup\n' +
        '(--stop up=look_up,left=look_left).\n' +
        '--stop 1=smile puts the pose smile at 1 (an enum: --stop o=mouth_o); several at once with commas\n' +
        '(--stop -1=turn_left,1=turn_right). A pose that is not there is made (a clip with usage "pose": key it at its\n' +
        'end, aia key <doc> smile --at 1 …). =setup puts the setup there. A number param’s first pose also gets the\n' +
        'setup at the rest, so the setup shows when nobody sets it. A pose sits once in a param: --stop moves it.\n' +
        '--unstop smile takes a pose out; --unstop 0.5 takes the stops at a value.\n' +
        '--lipsync makes it the mouth, that what the character says moves (one per character): like an\n' +
        'enum, with options named with the letters they are for (--options rest,a,ei,ou,mbp); the resting one is\n' +
        'the mouth in silence, and a letter with none borrows the closest (the answer says which). Without --options it\n' +
        'starts with rest,a,e,i,o,u. --enum makes it an enum again, with its options and poses.\n' +
        'Its value is not saved: the app, its AI, the editor’s sliders and render --param set it; a puppet clip that\n' +
        'plays can key it (aia key … turn=1; a pad: look=0.5,-1). Without flags it says what the param is.\n' +
        'Example: aia param puppet head_turn --min -1 --max 1 --stop -1=turn_left,1=turn_right --description "turns the head"',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const paramId = need(args, 1, 'the param');
        const doc = (await store.get(id, ORIGIN)).document;
        const param = findObject(doc, paramId);
        if (param && param.type !== 'param') throw new AiaError(`"${paramId}" is ${takenBy(param)}, not a param (layers, parts, bones, clips and params share one set of ids): name the param otherwise, like ${paramId}_shape or viseme`);
        if (args.flags.delete) {
          if (!param) throw new AiaError(`${id} has no param "${paramId}"`);
          await store.apply(id, [{ op: 'delete', target: paramId }], { origin: ORIGIN, note: `Delete param ${paramId}` });
          const poses = stopsOf(param).flatMap((s) => (s.pose ? [s.pose] : []));
          return ok(`Deleted the param ${paramId}.${poses.length ? ` Its poses stay: ${[...new Set(poses)].join(', ')}.` : ''}`);
        }
        /** @type {Record<string, unknown>} */
        const props = {};
        for (const flag of ['min', 'max', 'default']) {
          if (args.flags[flag] === undefined) continue;
          const n = Number(args.flags[flag]);
          if (!Number.isFinite(n) || args.flags[flag] === true) throw new AiaError(`--${flag} must be a number`);
          props[flag] = n;
        }
        if ((args.flags.pad && (Object.keys(props).length || args.flags.options !== undefined || args.flags.lipsync)) || (args.flags.lipsync && Object.keys(props).length)) throw new AiaError('A param is a number (--min, --max, --default), an enum (--options), a pad (--pad) or the lipsync (--lipsync), one of them');
        if (args.flags.pad) props.kind = 'pad';
        else if (args.flags.options !== undefined) {
          if (Object.keys(props).length) throw new AiaError('A param is a number (--min, --max, --default) or an enum (--options), not both');
          const options = String(args.flags.options).split(',').map((s) => s.trim()).filter(Boolean);
          if (options.length < 2) throw new AiaError('--options takes two or more options: --options rest,a,e,o');
          Object.assign(props, { kind: param?.kind === 'lipsync' ? 'lipsync' : 'enum', options });
        } else if (Object.keys(props).length && param && (hasOptions(param) || param.kind === 'pad')) props.kind = 'number';
        if (args.flags.lipsync) Object.assign(props, props.options ? { kind: 'lipsync' } : lipsyncProps(param));
        if (args.flags.initial !== undefined) props.initial = args.flags.initial === true ? null : args.flags.initial;
        if (args.flags.description !== undefined) props.description = args.flags.description === true ? '' : args.flags.description;
        if (args.flags.enum) {
          if (['pad', 'lipsync', 'min', 'max', 'default'].some((f) => args.flags[f] !== undefined)) throw new AiaError('--enum goes alone or with --options, not with another kind of param');
          if (!props.options && !(param && hasOptions(param))) throw new AiaError('An enum needs its options: --options neutral,happy,sad');
          props.kind = 'enum';
        }
        /** @type {Operation[]} */
        const ops = [];
        /** @type {string[]} */
        const madePoses = [];
        if (args.flags.stop !== undefined || args.flags.unstop !== undefined) {
          // The stops apply to the param as this batch leaves it (its kind, range and options).
          let shaped = /** @type {DocObject} */ ({ ...(param ?? { id: paramId, type: 'param' }), ...props, id: paramId });
          // A new kind, range or options keeps only the stops that still fit it (as the store's mending would).
          shaped = { ...shaped, stops: stopsOf(shaped).filter((s) => !stopError(doc, shaped, s)) };
          for (const word of String(args.flags.unstop ?? '').split(',').map((w) => w.trim()).filter(Boolean)) {
            const at = hasOptions(shaped) || shaped.kind === 'pad' ? word : Number(word);
            const before = stopsOf(shaped).length;
            const stops = stopsOf(shaped).filter((s) => s.pose !== word && s.at !== at);
            if (stops.length === before) throw new AiaError(`${paramId} has no stop with ${word} (its stops: ${stopsOf(shaped).map((s) => `${said(s.at)}=${s.pose ?? 'setup'}`).join(', ') || 'none'})`);
            shaped = { ...shaped, stops };
          }
          if (args.flags.stop === true) throw new AiaError('--stop takes value=pose: --stop 1=smile (an enum: --stop o=mouth_o; a pad: --stop up=look_up)');
          for (const word of String(args.flags.stop ?? '').split(',').map((w) => w.trim()).filter(Boolean)) {
            const m = /^(.+?)=(.+)$/.exec(word);
            if (!m) throw new AiaError(`--stop ${word}: say value=pose, like --stop 1=smile or --stop o=mouth_o`);
            const [, atText, poseId] = m;
            const enumParam = hasOptions(shaped) || shaped.kind === 'pad';
            const at = enumParam ? atText : Number(atText);
            if (!enumParam && !Number.isFinite(at)) throw new AiaError(`--stop ${word}: ${paramId} is a number param, so a stop is at a value, like 1=${poseId}`);
            const pose = poseId === 'setup' ? null : poseId;
            if (pose) {
              const found = findObject(doc, pose);
              if (found && !(found.type === 'clip' && isPose(found))) {
                throw new AiaError(`--stop ${word}: ${pose} is ${found.type === 'clip' ? `a ${isScene(found) ? 'scene' : 'puppet clip'}` : takenBy(found)}, not a pose${found.type === 'clip' ? ` (make it one: aia clip ${id} ${pose} --pose)` : ''}`);
              }
              if (!found && !madePoses.includes(pose)) {
                madePoses.push(pose);
                ops.push({ op: 'create', type: 'clip', id: pose, props: { usage: 'pose' } });
              }
            }
            shaped = { ...shaped, stops: withStop(shaped, at, pose) };
          }
          props.stops = stopsOf(shaped);
        }
        if (param && !Object.keys(props).length) return ok(`${paramLine(param)}${restNote(param)}`);
        ops.push(param ? { op: 'set', target: paramId, props } : { op: 'create', type: 'param', id: paramId, props });
        const { document: after } = await store.apply(id, ops, { origin: ORIGIN, note: `${param ? 'Change' : 'Make'} param ${paramId}` });
        const made = /** @type {DocObject} */ (findObject(after, paramId));
        const notes = [];
        const dropped = (param ? stopsOf(param) : []).filter((s) => !stopsOf(made).some((m) => m.at === s.at && m.pose === s.pose) && !String(args.flags.unstop ?? '').split(',').some((w) => w.trim() === String(s.at) || w.trim() === s.pose));
        if (dropped.length) notes.push(`Dropped the stops that no longer fit ${paramId}: ${dropped.map((s) => `${said(s.at)}=${s.pose ?? 'setup'}`).join(', ')}${dropped.some((s) => s.pose) ? ' (their poses stay)' : ''}.`);
        if (madePoses.length) notes.push(`Made the pose${madePoses.length === 1 ? '' : 's'} ${madePoses.join(', ')}: key what each shows at its end, aia key ${id} ${madePoses[0]} --at 1 <bone>.rotation+=20 …`);
        if (!stopsOf(made).length) {
          const example = hasOptions(made) ? `${/** @type {string[]} */ (made.options ?? ['o'])[1] ?? 'o'}=<pose>` : made.kind === 'pad' ? 'up=<pose>,left=<pose>,…' : '1=<pose>';
          notes.push(`Put poses at its ${made.kind === 'pad' ? 'places' : 'values'}: aia param ${id} ${paramId} --stop ${example}.`);
        }
        return ok(`${param ? 'Changed' : 'Made'} the param ${paramLine(made)}.${restNote(made)}${mouthNote(made)}${notes.map((n) => `\n${n}`).join('')}`, [restNote(made), mouthNote(made), ...notes]);
      },
    },
  };
  return commands;
}
