// The moments the render and bounds commands draw or measure (aia render --clip/--at/--times/--param/--live): read
// from their flags, each checked, posed through the one evaluator, and said in words. A --live script plays through
// src/core/live.js from 0, as an app would (decision 16).

import { findObject } from '../../src/core/document.js';
import { advance, createLive, momentOf, play, playError, set as setLive, shownOf, stop } from '../../src/core/live.js';
import { evaluate, isScene, paramsAt, poseWeights, restOf, turnValues } from '../../src/core/pose.js';
import { AiaError, said, short, timeFlag } from './common.js';

/**
 * @typedef {import('../../src/core/document.js').Doc} Doc
 * @typedef {import('../../src/core/document.js').DocObject} DocObject
 */

/**
 * @typedef {{ at: number, verb: 'play' | 'stop' | 'set', clip?: string, params?: import('../../src/core/pose.js').Params }} LiveEvent
 * @typedef {{ clip: string | null, times: number[], params: import('../../src/core/pose.js').Params, live?: LiveEvent[] }} MomentFlags
 */

/**
 * The moment the render and bounds flags ask for: --clip and --at (a time), --param (values), each checked; with
 * --times, several times; --live, a script of what an app plays. Undefined when none is given.
 * @param {Doc} doc @param {import('./common.js').Args['flags']} flags
 * @returns {MomentFlags | undefined}
 */
export function momentFlags(doc, flags) {
  if (flags.clip === undefined && flags.at === undefined && flags.times === undefined && flags.param === undefined && flags.live === undefined) return undefined;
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
    if (param.kind === 'enum') {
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
  const live = createLive();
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
 */
export function momentValues(doc, moment, t, turns) {
  const values = moment?.live ? evaluate(doc, momentOf(liveAt(doc, moment, t), doc)) : moment ? evaluate(doc, { clip: moment.clip, t, params: moment.params }) : {};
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
  if (moment.live) {
    const live = liveAt(doc, moment, t ?? 0);
    const plays = shownOf(live, doc).map((s) => {
      const clip = /** @type {DocObject} */ (findObject(doc, s.clip));
      const going = s.stopping ? ' going out' : s.weight < 1 ? ' coming in' : '';
      const d = Number(clip.duration ?? 1);
      return `${s.clip} ${Math.round(s.weight * 100)} %${going} (${short(s.progress * d)}/${short(d)} s)`;
    });
    const params = paramsShown(doc, paramsAt(doc, momentOf(live, doc)), live.params);
    return [`live at ${short(t ?? 0)} s: ${plays.join(', ') || 'nothing plays'}`, params.length ? `params ${params.map(([n, v]) => `${n} ${said(v)}`).join(', ')}` : ''].filter(Boolean).join('; ');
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
