// The moments the render and bounds commands draw or measure (aia render --clip/--at/--times/--param/--live): read
// from their flags, each checked, posed through the one evaluator, and said in words. A --live script plays through
// src/core/live.js from 0, as an app would (decision 16), and a --say script is acted through src/core/perform.js
// (decision 21).

import { findObject } from '../../src/core/document.js';
import { drawingsOf, stillAt } from '../../src/core/drawings.js';
import { advance, createLive, isSettled, momentOf, play, playError, set as setLive, shownOf, steadyRandom, stop, waitingOf } from '../../src/core/live.js';
import { act, createActing, finish, isOver, letterAt, say } from '../../src/core/perform.js';
import { evaluate, hasOptions, isGesture, isScene, paramsAt, poseWeights, restOf, turnValues } from '../../src/core/pose.js';
import { AiaError, said, short, timeFlag } from './common.js';

/**
 * @typedef {import('../../src/core/document.js').Doc} Doc
 * @typedef {import('../../src/core/document.js').DocObject} DocObject
 */

/**
 * @typedef {{ at: number, verb: 'play' | 'stop' | 'set', clip?: string, params?: import('../../src/core/pose.js').Params }} LiveEvent
 * @typedef {{ clip: string | null, times: number[], params: import('../../src/core/pose.js').Params, live?: LiveEvent[], say?: string }} MomentFlags
 *   live: the steps of a --live script; say: the text of a --say one
 */

/**
 * The moment the render and bounds flags ask for: --clip and --at (a time), --param (values), each checked; with
 * --times, several times; --live, a script of what an app plays. Undefined when none is given.
 * @param {Doc} doc @param {import('./common.js').Args['flags']} flags
 * @returns {MomentFlags | undefined}
 */
export function momentFlags(doc, flags) {
  if (flags.clip === undefined && flags.at === undefined && flags.times === undefined && flags.param === undefined && flags.live === undefined && flags.say === undefined) return undefined;
  if (flags.say !== undefined) return sayFlags(doc, flags);
  if (flags.live !== undefined && flags.clip !== undefined) throw new AiaError('--live plays clips as an app does, by its script: leave --clip out');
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
  if ((flags.at !== undefined || flags.times !== undefined) && !clip && flags.live === undefined) throw new AiaError('--at and --times are moments of a clip (--clip <clip>) or of a --live script');
  if (flags.live !== undefined && flags.at === undefined && flags.times === undefined) throw new AiaError('--live needs the moments to draw: --at t, or --times 0,0.5,1,1.5 for a strip');
  let times = [0];
  if (flags.at !== undefined) times = [timeFlag(flags.at, '--at')];
  if (flags.times !== undefined) {
    times = String(flags.times).split(',').map((s) => s.trim()).filter(Boolean).map((s) => timeFlag(s, '--times'));
    if (times.length < 2) throw new AiaError('--times takes two or more times: --times 0,0.25,0.5,0.75,1');
    if (times.length > 12) throw new AiaError('--times takes at most 12 times');
  }
  if (clip && flags.at === undefined && flags.times === undefined) times = [Number(findObject(doc, clip)?.duration ?? 1)];
  /** @type {import('../../src/core/pose.js').Params} */
  const params = {};
  const scene = clip ? findObject(doc, clip) : undefined;
  if (flags.param !== undefined && scene && isScene(scene)) throw new AiaError(`${clip} is a scene: it plays only its keys, with no params (params are Puppet's)`);
  if (flags.param !== undefined) {
    if (typeof flags.param !== 'string') throw new AiaError('--param takes params and values: --param head_turn=0.5,viseme=o');
    Object.assign(params, paramValues(doc, flags.param, '--param'));
  }
  const live = flags.live !== undefined ? liveScript(doc, flags.live) : undefined;
  return { clip, times, params, ...(live ? { live } : {}) };
}

/** A script, acted as an app would, from its text. @param {Doc} doc @param {string} text */
function actingOf(doc, text) {
  const acting = createActing();
  say(acting, doc, text);
  finish(acting);
  return acting;
}

/** Whether a moment is of what plays live: a --live script or a --say one. @param {MomentFlags | undefined} moment */
export const isLive = (moment) => !!moment && (moment.live !== undefined || moment.say !== undefined);

/**
 * --say: the text a character says, with its marks. Without --at or --times, 8 moments from its start to the end
 * of what it says and does.
 * @param {Doc} doc @param {import('./common.js').Args['flags']} flags @returns {MomentFlags}
 */
function sayFlags(doc, flags) {
  const { say: text, live, clip, ...rest } = flags;
  if (typeof text !== 'string' || !text.trim()) throw new AiaError('--say takes what the character says, with its marks: --say "Hello {mood: happy} there {wave}"');
  if (live !== undefined || clip !== undefined) throw new AiaError('--say acts a script by itself: leave --live and --clip out ({name} plays a clip)');
  // Its gestures, or a value on its way, may end after the text.
  const length = runOf(doc, text).seconds;
  const strip = Array.from({ length: 8 }, (_, i) => Math.round((length * i * 100) / 7) / 100).join(',');
  const times = rest.at === undefined && rest.times === undefined ? { times: strip } : {};
  // The times and the params are read as a --live script's.
  const { times: moments, params } = /** @type {MomentFlags} */ (momentFlags(doc, { ...rest, ...times, live: '0 stop' }));
  return { clip: null, times: moments, params, say: text };
}

/** The most a script's gestures are waited for, after its text, in seconds. */
const AFTER_MAX = 60;

/**
 * How a script goes: the seconds until it said and did it all, its gestures too, and the gestures that came later than
 * their marks, waiting for the ones before.
 * @param {Doc} doc @param {string} text
 */
function runOf(doc, text) {
  const acting = actingOf(doc, text);
  const live = createLive(steadyRandom());
  /** @type {Set<import('../../src/core/live.js').Playing>} */
  const late = new Set();
  let t = 0;
  act(acting, live, doc, 0);
  while (!(isOver(acting) && isSettled(live, doc)) && t < acting.length + AFTER_MAX) {
    act(acting, live, doc, 1 / SAY_FPS);
    t += 1 / SAY_FPS;
    for (const p of live.playing) if (p.waited > 0.05) late.add(p);
  }
  return { seconds: Math.max(acting.length, t), late: [...late].map((p) => `${p.clip} ${short(p.waited)} s`) };
}

/**
 * What a --say script is, for the answer: its length, when each mark is reached and what was not done.
 * @param {Doc} doc @param {string} text
 */
export function sayText(doc, text) {
  const { length, marks, text: clean } = actingOf(doc, text);
  const done = marks.filter((m) => !m.problem).map((m) => `${short(m.t)} s ${m.mark}`);
  const ignored = marks.flatMap((m) => (m.problem ? [`\n  Ignored ${m.mark}: ${m.problem} (aia contract <doc> says what it takes)`] : m.action?.taken ? [`\n  Out of range ${m.mark}: acted as ${m.action.taken}`] : []));
  const { late } = runOf(doc, text);
  const after = late.length ? `\n  Gestures that waited for the one before: ${late.join(', ')} after their marks.` : '';
  return `The script lasts ${short(length)} s${clean ? '' : ' (it says nothing)'}${done.length ? `; marks at ${done.join(', ')}` : ''}.${after}${ignored.join('')}`;
}

/** What a --say script says around a moment: "…good to [s]ee you…". @param {import('../../src/core/perform.js').Acting} acting */
function sayingText(acting) {
  const i = letterAt(acting);
  const { text } = acting;
  if (i >= text.length) return 'it said it all';
  return `saying "${i > 12 ? '…' : ''}${text.slice(Math.max(0, i - 12), i)}[${text[i]}]${text.slice(i + 1, i + 13)}${i + 13 < text.length ? '…' : ''}"`;
}

/** Frames a second a --say script is acted at. */
const SAY_FPS = 60;

/**
 * The live layer at time t of a --say script, acted from 0.
 * @param {Doc} doc @param {Omit<MomentFlags, 'times'>} moment @param {number} t
 */
function sayAt(doc, moment, t) {
  const live = createLive(steadyRandom());
  setLive(live, moment.params);
  const acting = actingOf(doc, /** @type {string} */ (moment.say));
  const frames = Math.floor(t * SAY_FPS + 1e-6);
  act(acting, live, doc, 0);
  for (let i = 0; i < frames; i++) act(acting, live, doc, 1 / SAY_FPS);
  act(acting, live, doc, Math.max(0, t - frames / SAY_FPS));
  return { live, acting };
}

/**
 * Params and values from words, each checked: "head_turn=0.5,viseme=o,look=0.5,-1".
 * @param {Doc} doc @param {string} text @param {string} where
 */
function paramValues(doc, text, where) {
  /** @type {import('../../src/core/pose.js').Params} */
  const params = {};
  // A pad's x,y has a comma too: a piece without = belongs to the one before (look=0.5,-1).
  /** @type {string[]} */
  const items = [];
  for (const piece of text.split(',').map((s) => s.trim()).filter(Boolean)) {
    if (!piece.includes('=') && items.length) items[items.length - 1] += `,${piece}`;
    else items.push(piece);
  }
  for (const item of items) {
    const [name, value, ...rest] = item.split('=');
    const param = findObject(doc, name);
    if (param?.type !== 'param') throw new AiaError(`there is no param "${name}" (${where})`);
    if (rest.length || value === undefined || value === '') throw new AiaError(`"${item}": ${where} takes name=value, like head_turn=0.5`);
    if (hasOptions(param)) {
      if (!(/** @type {string[]} */ (param.options ?? [])).includes(value)) throw new AiaError(`"${item}": ${name} is one of ${(/** @type {string[]} */ (param.options ?? [])).join(', ')}`);
      params[name] = value;
    } else if (param.kind === 'pad') {
      const [x, y, ...more] = value.split(',').map(Number);
      if (more.length || !Number.isFinite(x) || !Number.isFinite(y)) throw new AiaError(`"${item}": ${name} is a pad and takes x,y, like ${name}=0.5,-1`);
      params[name] = { x, y };
    } else {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new AiaError(`"${item}": ${name} takes a number`);
      params[name] = n;
    }
  }
  return params;
}

/**
 * A --live script, each step checked, in time order: "0 play idle; 0.5 play talk; 1 set look=1,0; 2 stop talk".
 * @param {Doc} doc @param {string | true} script @returns {LiveEvent[]}
 */
function liveScript(doc, script) {
  const example = '--live "0 play idle; 0.5 play talk; 1 set look=1,0; 2 stop talk"';
  if (typeof script !== 'string' || !script.trim()) throw new AiaError(`--live takes a script of steps: ${example}`);
  /** @type {LiveEvent[]} */
  const events = [];
  for (const step of script.split(';').map((s) => s.trim()).filter(Boolean)) {
    const [time, verb, ...rest] = step.split(/\s+/);
    const at = Number(time);
    if (!Number.isFinite(at) || at < 0) throw new AiaError(`"${step}": each step starts with its time in seconds (${example})`);
    const what = rest.join(' ');
    if (verb === 'play') {
      const problem = rest.length === 1 ? playError(doc, what) : 'play takes one clip';
      if (problem) throw new AiaError(`"${step}": ${problem}`);
      events.push({ at, verb, clip: what });
    } else if (verb === 'stop') {
      if (rest.length > 1) throw new AiaError(`"${step}": stop takes one clip, or none to stop them all`);
      if (what && playError(doc, what)) throw new AiaError(`"${step}": ${playError(doc, what)}`);
      events.push({ at, verb, ...(what ? { clip: what } : {}) });
    } else if (verb === 'set') {
      if (!what) throw new AiaError(`"${step}": set takes params and values, like set look=1,0`);
      events.push({ at, verb, params: paramValues(doc, what, '--live set') });
    } else throw new AiaError(`"${step}": a step is play <clip>, stop [<clip>] or set <param>=<value>,… (${example})`);
  }
  // In time order; steps at the same time keep the script's order.
  return events.map((e, i) => ({ e, i })).sort((a, b) => a.e.at - b.e.at || a.i - b.i).map(({ e }) => e);
}

/**
 * The live layer at time t of a script, played from 0 as an app would play it.
 * @param {Doc} doc @param {Omit<MomentFlags, 'times'>} moment @param {number} t
 */
function liveAt(doc, moment, t) {
  const live = createLive(steadyRandom());
  setLive(live, moment.params);
  for (const e of moment.live ?? []) {
    if (e.at > t) break;
    advance(live, doc, e.at - live.now);
    if (e.verb === 'play') play(live, doc, /** @type {string} */ (e.clip));
    else if (e.verb === 'stop') stop(live, doc, e.clip);
    else setLive(live, e.params ?? {});
  }
  advance(live, doc, t - live.now);
  return live;
}

/**
 * The animated values at one time of a moment, with a test pose's turns added on top.
 * @param {Doc} doc @param {Omit<MomentFlags, 'times'> | undefined} moment @param {number} t
 * @param {Record<string, number> | undefined} turns
 * @returns {import('../../src/core/pose.js').Values | undefined} undefined: the setup, as it is stored
 */
export function momentValues(doc, moment, t, turns) {
  if (!moment && !turns) return undefined;
  if (moment) t = stillAt(doc, moment.clip, t);
  const values = moment?.say !== undefined ? evaluate(doc, momentOf(sayAt(doc, moment, t).live, doc)) : moment?.live ? evaluate(doc, momentOf(liveAt(doc, moment, t), doc)) : moment ? evaluate(doc, { clip: moment.clip, t, params: moment.params }) : {};
  return turnValues(doc, turns, values) ?? values;
}

/**
 * The params set or not at their rest, at a moment. @param {Doc} doc
 * @param {import('../../src/core/pose.js').Params} now @param {import('../../src/core/pose.js').Params} asked
 */
const paramsShown = (doc, now, asked) =>
  Object.entries(now).filter(([name, v]) => name in asked || JSON.stringify(v) !== JSON.stringify(restOf(/** @type {DocObject} */ (findObject(doc, name)))));

/**
 * What a moment is, for an answer: "wave at 0.5 s; params head_turn 0.5 (turn_right 50 %)"; live, what plays with its
 * weight and where it is in its length: "live at 1 s: idle 100 % (1/3 s), talk 50 % coming in (0.1/1.6 s)".
 * @param {Doc} doc @param {Omit<MomentFlags, 'times'>} moment @param {number} [t]
 */
export function momentText(doc, moment, t) {
  const drawn = t === undefined ? t : stillAt(doc, moment.clip, t);
  const text = textAt(doc, moment, drawn);
  return drawn !== undefined && t !== undefined && Math.abs(drawn - t) > 5e-3 ? `${text} (the drawing nearest to ${short(t)} s, of ${drawingsOf(doc)} a second)` : text;
}

/** @param {Doc} doc @param {Omit<MomentFlags, 'times'>} moment @param {number} [t] */
function textAt(doc, moment, t) {
  if (moment.live || moment.say !== undefined) {
    const acted = moment.say !== undefined ? sayAt(doc, moment, t ?? 0) : null;
    const live = acted ? acted.live : liveAt(doc, moment, t ?? 0);
    const plays = shownOf(live, doc).map((s) => {
      const clip = /** @type {DocObject} */ (findObject(doc, s.clip));
      const going = s.stopping || (s.weight < 1 && isGesture(clip) && s.progress > 0.5) ? ' going out' : s.weight < 1 ? ' coming in' : '';
      if (s.waiting) return `${s.clip} on, waiting to play again`;
      const d = Number(clip.duration ?? 1);
      if (s.rounding) return `${s.clip} ${Math.round(s.weight * 100)} % ending its round (${short(s.t)}/${short(d)} s)`;
      return `${s.clip} ${Math.round(s.weight * 100)} %${going} (${short(s.progress * d)}/${short(d)} s)`;
    });
    const waits = waitingOf(live);
    if (waits.length) plays.push(`${waits.join(', ')} waiting ${waits.length === 1 ? 'its turn' : 'their turns'}`);
    const params = paramsShown(doc, paramsAt(doc, momentOf(live, doc)), live.params);
    return [`${acted ? `at ${short(t ?? 0)} s, ${sayingText(acted.acting)}` : `live at ${short(t ?? 0)} s`}: ${plays.join(', ') || 'nothing plays'}`, params.length ? `params ${params.map(([n, v]) => `${n} ${said(v)}`).join(', ')}` : ''].filter(Boolean).join('; ');
  }
  const at = moment.clip ? `${moment.clip}${t !== undefined ? ` at ${short(t)} s` : ''}` : '';
  const described = paramsShown(doc, paramsAt(doc, { clip: moment.clip, t: t ?? 0, params: moment.params }), moment.params).map(([name, v]) => {
    const param = /** @type {DocObject} */ (findObject(doc, name));
    const shown = [...poseWeights(param, v)].filter(([pose]) => pose !== moment.clip);
    const where = shown.map(([pose, w]) => `${pose} ${Math.round(w * 100)} %`).join(', ');
    return `${name} ${said(v)}${where ? ` (${where})` : ''}`;
  });
  return [at, described.length ? `params ${described.join(', ')}` : ''].filter(Boolean).join('; ');
}
