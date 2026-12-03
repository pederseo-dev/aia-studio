// The timeline of Animate and Puppet (decision 14), as v1's, which followed Moho. On top, tabs like the documents':
// in Animate one per scene (+ makes one, × deletes it), in Puppet the open clip (× closes it, + makes one). Then the
// bar in three zones: the clock, the length, the loop (and in Puppet the description) on the left; previous key,
// play and next key in the middle; the keying tools on the right. Then an «All keys» row to see the rhythm,
// and the channels of what is selected, all of them, keyed or not (Position and Scale as one row each), every key a
// ◆ colored by the curve leaving it. Several selected things are groups that fold (the main one open). With nothing
// selected, the rows are what the clip animates, to pick it. A click or a drag on the ruler or the rows moves the
// playhead. Keying, as v1's: a click on a key picks it (its curve and Delete key show on the bar's right, Del deletes it)
// and a drag moves it; a ◆ of All keys or of an object's row drags that whole moment. ◆ Key keys the selection at the
// playhead, ◆ Setup the setup's values of all the clip animates, ◆ Pose… what a pose sets; a channel's ◇ keys it and
// × deletes its track. Scale keys makes a new Length stretch the keys.

import { findObject } from '../core/document.js';
import { ANIMATABLE, EASES, easeError, isScene, keysParams, localTime, paramsAt, setupValue, tracksOf } from '../core/pose.js';
import { defaultDriver, easedKeys, keyTimes, movedKeys, ownValue, poseEntries, roundTime, sameTime, scaledTracks, setupEntries, withKeys, withoutKeys } from '../core/clips.js';
import { icon } from './icons.js';
import { atTime, newPuppetClip, newScene, notify, openClip, refresh, run, select, setTime, state } from './state.js';
import { renameInline } from './rename.js';

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/document.js').DocObject} DocObject
 * @typedef {import('../core/pose.js').Key} Key
 * @typedef {import('../core/pose.js').Tracks} Tracks
 * @typedef {{ label: string, target: string, props: string[] }} Channel a row: one property, or two shown as one
 */

const panel = /** @type {HTMLElement} */ (document.getElementById('timeline'));

/** The width of the rows' names, in px (the lanes start there). */
const LABEL = 190;
/** Room on each side of the lanes, so a key at 0 or at the end is whole. */
const PAD = 10;

/** @param {number} n */
const short = (n) => String(Math.round(n * 100) / 100 || 0);

/** The rows of each kind of object, in Moho's order. @type {Record<string, [string, string[]][]>} */
const ROWS = {
  layer: [['Position', ['x', 'y']], ['Rotation', ['rotation']], ['Scale', ['scaleX', 'scaleY']], ['Opacity', ['opacity']], ['Visible', ['visible']]],
  switch: [['Variant', ['active']]],
  bone: [['Position', ['x', 'y']], ['Rotation', ['rotation']]],
  param: [['Value', ['value']]],
  path: [['Fill', ['fill']], ['Stroke', ['stroke']], ['Fill opacity', ['fillOpacity']], ['Stroke opacity', ['strokeOpacity']], ['Stroke width', ['strokeWidth']], ['Visible', ['visible']]],
};


/**
 * The channels of an object: its rows, then (for a part) one row for each of its points the clip animates.
 * @param {DocObject} object @param {Tracks} tracks
 * @returns {Channel[]}
 */
function channelsOf(object, tracks) {
  const rows = ROWS[object.type] ?? [...ROWS.layer, ...(object.type === 'switch' ? ROWS.switch : [])];
  /** @type {Channel[]} */
  const channels = rows.filter(([, props]) => props.every((p) => ANIMATABLE[object.type]?.[p])).map(([label, props]) => ({ label, target: object.id, props }));
  if (object.type === 'path') {
    for (const target of Object.keys(tracks)) {
      if (target.startsWith(`${object.id}.`)) channels.push({ label: `Point ${target.slice(object.id.length + 1)}`, target, props: ['x', 'y'] });
    }
  }
  return channels;
}

/** The keys of a channel, by time: each time once, with the curves leaving it (one per property keyed there). @param {Tracks} tracks @param {Channel} channel */
function channelKeys(tracks, channel) {
  /** @type {{ t: number, eases: string[] }[]} */
  const keys = [];
  for (const p of channel.props) {
    for (const k of tracks[channel.target]?.[p] ?? []) {
      const ease = Array.isArray(k.ease) ? 'bezier' : k.ease ?? 'linear';
      const at = keys.find((x) => sameTime(x.t, k.t));
      if (at) at.eases.push(ease);
      else keys.push({ t: k.t, eases: [ease] });
    }
  }
  return keys.sort((a, b) => a.t - b.t);
}

/** The class a key's ◆ gets from its curves: one color per kind (several different: mixed). @param {string[]} eases */
const easeClass = (eases) => (new Set(eases).size > 1 ? 'mixed' : eases[0] === 'all' ? 'all' : eases[0] === 'linear' ? 'linear' : eases[0] === 'step' ? 'step' : eases[0] === 'bezier' ? 'bezier' : 'ease');

/** A value as a row says it. @param {unknown} v @param {string} prop */
function valueText(v, prop) {
  if (typeof v === 'number') return `${short(v)}${prop === 'rotation' ? '°' : ''}`;
  if (v === null) return prop === 'active' ? 'first' : 'none';
  return String(v);
}

/** @type {Set<string>} the groups folded or unfolded by hand this session (by object id): those differ from the default */
const toggled = new Set();

/** @type {{ clip: string, channel: Channel, t: number } | null} the picked key (of one channel, at one time) */
let chosen = null;
/** Scale keys: a new Length stretches the keys (remembered while the editor is open, as v1's). */
let scaleKeys = false;

/** The channel's tracks as `which` names them for clips.js ("target.property"). @param {Channel} channel */
const namesOf = (channel) => channel.props.map((p) => `${channel.target}.${p}`);

/** @param {DocObject} clip @param {Tracks} tracks @param {string} note @param {Record<string, unknown>} [more] */
const setTracks = (clip, tracks, note, more = {}) => run([{ op: 'set', target: clip.id, props: { tracks, ...more } }], { note });

/**
 * Keys at the playhead (one undo step).
 * @param {DocObject} clip @param {{ target: string, property: string, value: unknown }[]} entries @param {string} what
 */
function keyAtPlayhead(clip, entries, what) {
  if (!entries.length) return notify(`${what}: nothing to key`);
  return setTracks(clip, withKeys(tracksOf(clip), state.time, entries), `Key ${clip.id} at ${short(state.time)} s: ${what}`);
}

/**
 * The entries to key a channel with what the clip itself gives it at the playhead (in Puppet, without what the
 * params add, as the tools key).
 * @param {DocObject} clip @param {Channel} channel
 */
function channelEntries(clip, channel) {
  const doc = /** @type {Doc} */ (state.saved);
  // A param keys what its slider shows (the clip's own value when the slider is at rest).
  const slider = state.params[channel.target];
  return channel.props.map((property) => ({ target: channel.target, property, value: slider ?? ownValue(doc, clip, channel.target, property, state.time) }));
}

/** ◆ Key: the selection at the playhead, what each already animates or, when nothing yet, a bone's rotation and a layer's position and rotation. @param {DocObject} clip */
function keySelection(clip) {
  const doc = state.saved;
  if (!doc) return;
  const tracks = tracksOf(clip);
  const objects = state.selection.map((id) => findObject(doc, id)).filter((o) => !!o && ANIMATABLE[o.type] && (o.type !== 'param' || keysParams(clip)));
  if (!objects.length) return notify('Pick what to key (on the canvas or in Layers), then ◆ Key');
  const entries = /** @type {DocObject[]} */ (objects).flatMap((object) => {
    const channels = channelsOf(object, tracks);
    const keyed = channels.filter((c) => c.props.some((p) => tracks[c.target]?.[p]));
    const basic = channels.filter((c) => (object.type === 'bone' ? c.label === 'Rotation' : object.type === 'param' ? true : object.type === 'path' ? false : c.label === 'Position' || c.label === 'Rotation'));
    return (keyed.length ? keyed : basic).flatMap((c) => channelEntries(clip, c));
  });
  if (!entries.length) return notify(`${objects.map((o) => o?.id).join(', ')}: nothing to key yet; change a value (Inspector or a tool) to key it`);
  return keyAtPlayhead(clip, entries, objects.length === 1 ? String(objects[0]?.id) : `${objects.length} objects`);
}

/**
 * Puppet: «Driven by», the param a clip follows (as aia drive): none (it plays), a number param's span (its rest to
 * its max at first) or an enum's option.
 * @param {Doc} doc @param {DocObject} clip @returns {HTMLElement[]}
 */
function driverControls(doc, clip) {
  const driver = /** @type {{ param: string, from?: number, to?: number, equals?: string } | null | undefined} */ (clip.driver);
  const params = doc.objects.filter((o) => o.type === 'param');
  const by = /** @type {HTMLSelectElement} */ (el('select'));
  by.title = 'The param this clip follows: its value scrubs the clip (none: the clip plays)';
  by.add(new Option('none (plays)', ''));
  for (const p of params) by.add(new Option(p.id, p.id));
  by.value = driver?.param ?? '';
  /** @param {object | null} next @param {string} note */
  const save = (next, note) => void run([{ op: 'set', target: clip.id, props: { driver: next } }], { note });
  by.addEventListener('change', () => {
    const param = findObject(doc, by.value);
    if (!param) return save(null, `${clip.id} plays (no driver)`);
    if (Object.keys(tracksOf(clip)).some((target) => findObject(doc, target)?.type === 'param')) {
      notify(`${clip.id} keys params, and a driven clip cannot: delete those tracks first`);
      return renderTimeline();
    }
    save(defaultDriver(param), `${clip.id} driven by ${param.id}`);
  });
  const label = el('label', 'tl-field', 'Driven by ');
  label.append(by);
  /** @type {HTMLElement[]} */
  const out = [label];
  const param = driver ? findObject(doc, driver.param) : undefined;
  if (driver && param?.kind === 'enum') {
    const equals = /** @type {HTMLSelectElement} */ (el('select'));
    equals.title = `The option of ${param.id} that shows this clip (at its end)`;
    for (const o of /** @type {string[]} */ (param.options ?? [])) equals.add(new Option(o, o));
    equals.value = driver.equals ?? '';
    equals.addEventListener('change', () => save({ param: driver.param, equals: equals.value }, `${clip.id} at ${driver.param} = ${equals.value}`));
    const at = el('label', 'tl-field', '= ');
    at.append(equals);
    out.push(at);
  } else if (driver && param) {
    /** @param {'from' | 'to'} end */
    const field = (end) => {
      const input = /** @type {HTMLInputElement} */ (el('input'));
      input.type = 'number';
      input.step = 'any';
      input.value = short(Number(driver[end] ?? (end === 'from' ? 0 : 1)));
      input.title = end === 'from' ? `${param.id}’s value at the clip’s start (its rest, so the setup shows at rest)` : `${param.id}’s value at the clip’s end`;
      input.addEventListener('change', () => {
        const n = Number(input.value);
        if (!Number.isFinite(n)) return renderTimeline();
        save({ param: driver.param, from: Number(driver.from ?? 0), to: Number(driver.to ?? 1), [end]: n }, `${clip.id} driven by ${driver.param} ${end} ${short(n)}`);
      });
      return input;
    };
    const span = el('label', 'tl-field tl-span', '');
    span.append(field('from'), ' … ', field('to'));
    out.push(span);
  }
  return out;
}

/** Deletes the picked key (Del, or Delete key). */
export function deleteChosenKey() {
  const clip = openClipObject();
  if (!chosen || !clip || chosen.clip !== clip.id || !panel.contains(document.activeElement)) return false;
  const { channel, t } = chosen;
  chosen = null;
  void setTracks(clip, withoutKeys(tracksOf(clip), t, namesOf(channel)).tracks, `${clip.id}: delete key ${channel.target} ${channel.label} at ${short(t)} s`);
  return true;
}

/**
 * Asks for a cubic-bezier as x1, y1, x2, y2 (as CSS; y outside 0…1 overshoots).
 * @param {unknown} current @returns {number[] | null}
 */
function askBezier(current) {
  const text = prompt('cubic-bezier x1, y1, x2, y2 (as in CSS; y outside 0…1 overshoots):', Array.isArray(current) ? current.join(', ') : '0.3, 1.6, 0.6, 1');
  if (text === null) return null;
  const ease = text.split(/[\s,]+/).filter(Boolean).map(Number);
  const error = easeError(ease);
  if (error) {
    notify(error);
    return null;
  }
  return ease;
}

/**
 * The picked key's tools, on the bar's right: its curve and Delete key.
 * @param {DocObject} clip @param {Tracks} tracks
 */
function chosenTools(clip, tracks) {
  if (!chosen || chosen.clip !== clip.id) return [];
  const { channel, t } = chosen;
  const keys = channel.props.flatMap((p) => (tracks[channel.target]?.[p] ?? []).filter((k) => sameTime(k.t, t)));
  if (!keys.length) {
    chosen = null;
    return [];
  }
  const curves = [...new Set(keys.map((k) => JSON.stringify(k.ease ?? 'linear')))];
  const first = keys[0].ease ?? 'linear';
  const current = curves.length > 1 ? 'mixed' : Array.isArray(first) ? 'custom' : first;
  const curve = /** @type {HTMLSelectElement} */ (el('select'));
  curve.title = 'The curve of the stretch leaving this key';
  if (current === 'mixed') curve.add(new Option('(mixed)', 'mixed'));
  for (const name of EASES) curve.add(new Option(name, name));
  if (Array.isArray(first) && current === 'custom') curve.add(new Option(`cubic-bezier(${first.join(', ')})`, 'custom'));
  curve.add(new Option('cubic-bezier…', 'edit'));
  curve.value = current;
  curve.addEventListener('change', () => {
    /** @type {import('../core/pose.js').Ease | null} */
    const ease = curve.value === 'edit' ? askBezier(first) : curve.value === 'custom' || curve.value === 'mixed' ? null : /** @type {any} */ (curve.value);
    if (!ease) return renderTimeline();
    const name = Array.isArray(ease) ? `cubic-bezier(${ease.join(', ')})` : ease;
    void setTracks(clip, easedKeys(tracksOf(clip), t, namesOf(channel), ease).tracks, `${clip.id}: ${name} at ${short(t)} s`);
  });
  const label = el('label', 'tl-field tl-chosen', `${channel.target} ${channel.label} @ ${short(t)} s `);
  label.append(curve);
  const remove = /** @type {HTMLButtonElement} */ (el('button', 'tl-text', 'Delete key'));
  remove.type = 'button';
  remove.title = 'Delete this key (Del)';
  remove.addEventListener('click', () => {
    panel.focus();
    deleteChosenKey();
  });
  return [label, remove];
}

/**
 * Drags a key (a channel's) or a moment (`channel` null: every key at that time of the tracks `which` names, all of
 * them when it is empty) along its lane; a click without moving goes there (and picks the channel's key).
 * @param {PointerEvent} event @param {DocObject} clip @param {Channel | null} channel @param {string[]} which
 * @param {number} t0 @param {HTMLElement} key @param {number} pxPerSecond
 */
function dragKey(event, clip, channel, which, t0, key, pxPerSecond) {
  if (event.button !== 0) return;
  event.stopPropagation();
  event.preventDefault();
  if (state.playing) stop();
  panel.focus();
  const duration = Number(clip.duration ?? 1);
  const x0 = event.clientX;
  const left0 = parseFloat(key.style.left);
  let t = t0;
  let moved = false;
  /** @param {PointerEvent} e */
  const move = (e) => {
    if (!moved && Math.abs(e.clientX - x0) < 3) return;
    moved = true;
    t = Math.min(duration, Math.max(0, Math.round((t0 + (e.clientX - x0) / pxPerSecond) * 100) / 100));
    key.style.left = `${left0 + (t - t0) * pxPerSecond}px`;
    key.title = `${short(t)} s`;
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    if (channel) chosen = { clip: clip.id, channel, t: moved ? roundTime(t) : t0 };
    if (!moved || sameTime(t, t0)) return setTime(t0);
    try {
      const next = movedKeys(tracksOf(clip), t0, t, channel ? namesOf(channel) : which).tracks;
      atTime(t);
      void setTracks(clip, next, `${clip.id}: move ${channel ? `${channel.target} ${channel.label} key` : which.length ? `${which[0].split('.')[0]} keys` : 'keys'} ${short(t0)} → ${short(t)} s`);
    } catch (error) {
      if (channel) chosen = { clip: clip.id, channel, t: t0 };
      notify(/** @type {Error} */ (error).message);
    }
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

/** The px per second of the lanes for the clip's length. @param {number} duration */
function scaleOf(duration) {
  const lanes = Math.max(120, panel.clientWidth - LABEL - 2 * PAD - 12);
  return lanes / Math.max(duration, 0.01);
}

/** A round step for the ruler's ticks, about 60 px apart. @param {number} pxPerSecond */
function tickStep(pxPerSecond) {
  return [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 30, 60].find((s) => s * pxPerSecond >= 60) ?? 60;
}

/** @param {string} tag @param {string} [className] @param {string} [text] */
function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** @type {number | null} the frame request while playing */
let frame = null;
/** @type {() => void} redraws the canvas (canvas.js), without the other panels, while playing */
let drawCanvas = () => {};

/** Plays the open clip from the playhead, or stops it. */
export function togglePlay() {
  const clip = openClipObject();
  if (!clip) return;
  if (state.playing) return stop();
  state.playing = true;
  const duration = Number(clip.duration ?? 1);
  const once = (clip.loop ?? 'once') === 'once';
  // A once clip at its end plays again from the start.
  const from = once && state.time >= duration - 1e-6 ? 0 : state.time;
  /** @type {number | null} */
  let start = null;
  /** @param {number} now */
  const tick = (now) => {
    if (!state.playing) return;
    start ??= now;
    const raw = from + (now - start) / 1000;
    const current = /** @type {DocObject | undefined} */ (openClipObject());
    if (!current) return stop();
    atTime(localTime(current, raw));
    drawCanvas();
    renderTimeline();
    if (once && raw >= duration) return stop();
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  refresh();
}

/** Stops playing, where it is. */
export function stop() {
  state.playing = false;
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  refresh();
}

/** The open clip, or undefined. */
function openClipObject() {
  const doc = state.document;
  const clip = doc && state.clip ? findObject(doc, state.clip) : undefined;
  return clip?.type === 'clip' ? clip : undefined;
}

/** Moves the playhead to the previous or next key of the clip. @param {-1 | 1} way */
export function stepKey(way) {
  const clip = openClipObject();
  if (!clip) return;
  if (state.playing) stop();
  const times = [0, ...keyTimes(clip), Number(clip.duration ?? 1)].sort((a, b) => a - b);
  const next = way > 0 ? times.find((t) => t > state.time + 1e-6) : [...times].reverse().find((t) => t < state.time - 1e-6);
  if (next !== undefined) setTime(next);
}

/**
 * The tabs over the timeline: in Animate one per scene (a click opens it, a double click renames it, × deletes it
 * after asking; undo brings it back), in Puppet the open clip (× closes it). + makes a scene or a clip.
 * @param {Doc} doc @param {DocObject | undefined} clip
 */
function tabs(doc, clip) {
  const row = el('div', 'tl-tabs');
  row.setAttribute('role', 'tablist');
  const animate = state.mode === 'animate';
  const list = animate ? doc.objects.filter((o) => o.type === 'clip' && isScene(o)) : clip ? [clip] : [];
  for (const c of list) {
    const active = c.id === clip?.id;
    const tab = el('div', `tab${active ? ' active' : ''}`);
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(active));
    tab.title = `${typeof c.description === 'string' && c.description ? `${c.description}\n` : ''}${animate ? 'Double click to rename' : c.id}`;
    const title = el('span', 'title', c.id);
    const close = /** @type {HTMLButtonElement} */ (el('button', 'close'));
    close.type = 'button';
    close.title = animate ? 'Delete this scene (undo brings it back)' : 'Close the clip';
    close.setAttribute('aria-label', close.title);
    close.innerHTML = icon('close');
    close.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!animate) return openClip(null);
      if (!confirm(`Delete the scene "${c.id}" and all its keys?`)) return;
      if (state.playing) stop();
      if (active) openClip(list.find((o) => o.id !== c.id)?.id ?? null);
      void run([{ op: 'delete', target: c.id }], { note: `Delete scene ${c.id}` });
    });
    tab.append(title, close);
    tab.addEventListener('click', () => {
      if (!active) openClip(c.id);
    });
    if (animate) tab.addEventListener('dblclick', () => renameInline(title, c.id, () => renderTimeline()));
    row.append(tab);
  }
  const add = /** @type {HTMLButtonElement} */ (el('button', 'icon tab-new'));
  add.type = 'button';
  add.title = animate ? 'New scene' : 'New clip';
  add.setAttribute('aria-label', add.title);
  add.innerHTML = icon('add');
  add.addEventListener('click', () => void (animate ? newScene() : newPuppetClip()));
  row.append(add);
  return row;
}

export function renderTimeline() {
  const doc = state.document;
  if (state.mode === 'design' || !doc) {
    if (frame !== null) stop();
    panel.replaceChildren();
    return;
  }
  const clip = openClipObject();
  if (!clip) {
    const help = state.mode === 'animate'
      ? 'No scene open. + (above) makes one: then pick things and move the playhead.'
      : 'Pick a clip on the right (or make one with + above) to see its keys here. Meanwhile the canvas shows the parameters’ blend.';
    panel.replaceChildren(tabs(doc, undefined), el('p', 'tl-empty', help));
    return;
  }
  const duration = Number(clip.duration ?? 1);
  const tracks = tracksOf(clip);
  const pps = scaleOf(duration);
  /** @param {number} t */
  const x = (t) => PAD + t * pps;
  // The working document already holds the values at the playhead (with the params' in Puppet); a param's, what the
  // clip keys or its slider sets.
  const params = paramsAt(/** @type {Doc} */ (state.saved), { clip: clip.id, t: state.time, params: state.params });
  /** @param {string} target @param {string} p */
  const seen = (target, p) => (findObject(doc, target)?.type === 'param' ? params[target] : setupValue(doc, target, p));

  // The bar, in three zones: the clock, length, loop (and description) · playback · keying.
  const bar = el('div', 'tl-bar');
  const left = el('div', 'zone left');
  const center = el('div', 'zone center');
  const right = el('div', 'zone right');
  bar.append(left, center, right);
  /** @param {Parameters<typeof icon>[0]} name @param {string} title @param {() => void} onClick */
  const button = (name, title, onClick) => {
    const b = /** @type {HTMLButtonElement} */ (el('button', 'icon'));
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = icon(name);
    b.addEventListener('click', onClick);
    return b;
  };
  const time = el('span', 'tl-time', `${state.time.toFixed(2)} s`);
  const length = /** @type {HTMLInputElement} */ (el('input'));
  length.type = 'number';
  length.min = '0.01';
  length.step = '0.1';
  length.value = short(duration);
  length.title = 'The clip’s length in seconds (with Scale keys, its keys stretch or squeeze along)';
  length.addEventListener('change', () => {
    const d = Number(length.value);
    if (!Number.isFinite(d) || d < 0.01 || d === duration) return renderTimeline();
    const last = keyTimes(clip).at(-1) ?? 0;
    if (scaleKeys && last > 0) {
      void setTracks(clip, scaledTracks(tracks, d / duration), `${clip.id}: scale keys ${short(duration)} → ${short(d)} s`, { duration: d });
      return setTime(roundTime(Math.min(d, (state.time * d) / duration)));
    }
    if (d < last - 1e-9) {
      notify(`${clip.id} has keys up to ${short(last)} s: tick Scale keys to squeeze them into ${short(d)} s, or move or delete them first`);
      return renderTimeline();
    }
    void run([{ op: 'set', target: clip.id, props: { duration: d } }], { note: `${clip.id} ${short(d)} s long` });
    if (state.time > d) setTime(d);
  });
  const scale = /** @type {HTMLInputElement} */ (el('input'));
  scale.type = 'checkbox';
  scale.checked = scaleKeys;
  scale.addEventListener('change', () => (scaleKeys = scale.checked));
  const scaleLabel = el('label', 'tl-field', '');
  scaleLabel.title = 'When on, a new Length stretches or squeezes every key in proportion (one undo step)';
  scaleLabel.append(scale, ' Scale keys');
  const loop = /** @type {HTMLSelectElement} */ (el('select'));
  for (const mode of ['once', 'loop', 'pingpong']) loop.add(new Option(mode, mode));
  loop.value = String(clip.loop ?? 'once');
  loop.title = 'once holds the end; loop starts over; pingpong goes back and forth';
  loop.addEventListener('change', () => void run([{ op: 'set', target: clip.id, props: { loop: loop.value } }], { note: `${clip.id} plays ${loop.value}` }));
  const lengthLabel = el('label', 'tl-field', 'Length ');
  lengthLabel.append(length, ' s');
  const loopLabel = el('label', 'tl-field', 'Loop ');
  loopLabel.append(loop);
  left.append(time, lengthLabel, scaleLabel, loopLabel);
  if (state.mode === 'puppet') {
    const description = /** @type {HTMLInputElement} */ (el('input', 'tl-description'));
    description.type = 'text';
    description.value = typeof clip.description === 'string' ? clip.description : '';
    description.placeholder = 'What it does (for the app’s AI)';
    description.title = 'What the clip does, in a few words: the app’s AI reads it to choose when to play it';
    description.addEventListener('change', () => void run([{ op: 'set', target: clip.id, props: { description: description.value } }], { note: `${clip.id} description` }));
    left.append(...driverControls(doc, clip), description);
  }
  center.append(
    button('prevKey', 'Previous key, or the start (,)', () => stepKey(-1)),
    button(state.playing ? 'pause' : 'play', state.playing ? 'Stop (Enter)' : 'Play (Enter)', () => togglePlay()),
    button('nextKey', 'Next key, or the end (.)', () => stepKey(1)),
  );

  // The keying tools: ◆ Key, ◆ Pose…, ◆ Setup, and the picked key's curve and Delete key.
  /** @param {string} text @param {string} title @param {() => void} onClick */
  const textButton = (text, title, onClick) => {
    const b = /** @type {HTMLButtonElement} */ (el('button', 'tl-text', text));
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', onClick);
    return b;
  };
  right.append(...chosenTools(clip, tracks));
  right.append(textButton('◆ Key', 'Key the selection at the playhead: what it already animates or, when nothing yet, a bone’s rotation and a layer’s position and rotation', () => void keySelection(clip)));
  const saved = /** @type {Doc} */ (state.saved);
  const poses = saved.objects.filter((o) => o.type === 'clip' && !isScene(o) && o.id !== clip.id && Object.keys(tracksOf(o)).length);
  if (poses.length) {
    const pose = /** @type {HTMLSelectElement} */ (el('select', 'tl-pose'));
    pose.title = 'Key at the playhead what a pose (a puppet clip) sets at its end' + (isScene(clip) ? ' (a scene leaves its params out)' : '');
    pose.add(new Option('◆ Pose…', ''));
    for (const p of poses) pose.add(new Option(p.id, p.id));
    pose.addEventListener('change', () => {
      const from = findObject(saved, pose.value);
      if (from) void keyAtPlayhead(clip, poseEntries(saved, from, { params: keysParams(clip) }), `pose ${from.id}`);
    });
    right.append(pose);
  }
  right.append(
    textButton('◆ Setup', `Key the setup’s values of everything this ${isScene(clip) ? 'scene' : 'clip'} animates at the playhead (back to the rest${isScene(clip) ? '' : '; params at their rest'})`, () => {
      const entries = setupEntries(saved, clip);
      if (!entries.length) return notify(`${clip.id} animates nothing yet: key something first`);
      void keyAtPlayhead(clip, entries, 'setup');
    }),
  );

  // The rows: the ruler, All keys, then the selection's channels (or what the clip animates).
  const rows = el('div', 'tl-rows');
  rows.style.setProperty('--label', `${LABEL}px`);
  const ruler = el('div', 'tl-row tl-ruler');
  const rulerLane = el('div', 'tl-lane');
  const step = tickStep(pps);
  for (let k = 0; k * step <= duration + 1e-9; k++) {
    const tick = el('span', 'tl-tick', short(k * step));
    tick.style.left = `${x(k * step)}px`;
    rulerLane.append(tick);
  }
  const end = el('span', 'tl-end');
  end.style.left = `${x(duration)}px`;
  rulerLane.append(end);
  ruler.append(el('div', 'tl-name faint', 'Time (s)'), rulerLane);
  rows.append(ruler);

  /**
   * A row: its name (and value at the playhead), and its keys.
   * @param {string} label @param {{ t: number, eases: string[] }[]} keys
   * @param {{ className?: string, value?: string, onName?: () => void, title?: string, channel?: Channel, which?: string[] }} [options]
   *   channel: a channel's row (its keys are picked and dragged alone, ◇ keys it, × deletes its track); which: the
   *   tracks a ◆ of this row drags together (a moment)
   */
  const row = (label, keys, { className = '', value = '', onName, title, channel, which = [] } = {}) => {
    const r = el('div', `tl-row ${className}${keys.length ? '' : ' unkeyed'}`);
    const nameCell = el('div', 'tl-name');
    const text = el('span', 'tl-label', label);
    if (title) nameCell.title = title;
    nameCell.append(text);
    if (value) nameCell.append(el('span', 'tl-value', value));
    if (onName) {
      nameCell.classList.add('link');
      nameCell.addEventListener('click', onName);
    }
    if (channel) {
      const pin = /** @type {HTMLButtonElement} */ (el('button', 'tl-pin', keys.length ? '◆' : '◇'));
      pin.type = 'button';
      pin.title = `Key ${channel.target} ${channel.label} at the playhead`;
      pin.addEventListener('click', (event) => {
        event.stopPropagation();
        void keyAtPlayhead(clip, channelEntries(clip, channel), `${channel.target} ${channel.label}`);
      });
      nameCell.append(pin);
      if (keys.length) {
        const remove = /** @type {HTMLButtonElement} */ (el('button', 'tl-pin', '×'));
        remove.type = 'button';
        remove.title = `Delete the whole ${channel.label} track of ${channel.target} (all its keys)`;
        remove.addEventListener('click', (event) => {
          event.stopPropagation();
          if (chosen?.channel.target === channel.target && chosen.channel.label === channel.label) chosen = null;
          void setTracks(clip, withoutKeys(tracks, undefined, namesOf(channel)).tracks, `${clip.id}: delete ${channel.target} ${channel.label} track`);
        });
        nameCell.append(remove);
      }
    }
    const lane = el('div', 'tl-lane');
    for (const k of keys) {
      const picked = !!channel && !!chosen && chosen.clip === clip.id && chosen.channel.target === channel.target && chosen.channel.label === channel.label && sameTime(chosen.t, k.t);
      const key = /** @type {HTMLButtonElement} */ (el('button', `tl-key ${easeClass(k.eases)}${sameTime(k.t, state.time) ? ' current' : ''}${picked ? ' chosen' : ''}`));
      key.type = 'button';
      key.style.left = `${x(k.t)}px`;
      key.title = channel
        ? `${short(k.t)} s (${[...new Set(k.eases)].join(', ')}). Click to pick it; drag to move it.`
        : `Keys at ${short(k.t)} s. Click to go there; drag to move them all.`;
      key.addEventListener('pointerdown', (event) => dragKey(event, clip, channel ?? null, which, k.t, key, pps));
      lane.append(key);
    }
    r.append(nameCell, lane);
    return r;
  };

  rows.append(row('All keys', keyTimes(clip).map((t) => ({ t, eases: ['all'] })), { className: 'tl-all' }));

  const selected = state.selection.map((id) => findObject(doc, id)).filter((o) => !!o && ANIMATABLE[o.type] && (o.type !== 'param' || keysParams(clip)));
  if (selected.length) {
    for (const object of /** @type {DocObject[]} */ (selected)) {
      const main = object.id === state.selected;
      const open = toggled.has(object.id) ? !main : main;
      const channels = channelsOf(object, tracks);
      const all = channels.flatMap((c) => channelKeys(tracks, c));
      const groupKeys = [...new Map(all.map((k) => [short(k.t), { t: k.t, eases: ['all'] }])).values()];
      const head = row(`${open ? '▾' : '▸'} ${object.id}`, groupKeys, {
        className: 'tl-group',
        which: channels.flatMap(namesOf),
        title: open ? 'Fold' : 'Unfold',
        onName: () => {
          if (toggled.has(object.id)) toggled.delete(object.id);
          else toggled.add(object.id);
          renderTimeline();
        },
      });
      rows.append(head);
      if (!open) continue;
      for (const channel of channels) {
        const now = channel.props.map((p) => valueText(seen(channel.target, p), p)).join(', ');
        rows.append(row(channel.label, channelKeys(tracks, channel), { className: 'tl-channel', value: now, channel }));
      }
    }
  } else {
    const animated = Object.entries(tracks).flatMap(([target, props]) => Object.keys(props).map((p) => ({ target, p })));
    if (!animated.length) rows.append(el('p', 'tl-hint', 'No keys yet. Pick something (on the canvas or in Layers) to see its channels.'));
    for (const { target, p } of animated) {
      const objectId = target.split('.')[0];
      const object = findObject(doc, objectId);
      const channel = { label: p, target, props: [p] };
      rows.append(
        row(`${target}.${p}`, channelKeys(tracks, channel), {
          className: 'tl-channel',
          channel,
          value: valueText(seen(target, p), p),
          title: object && object.type !== 'param' ? `Pick ${objectId} to see all its channels` : undefined,
          onName: object && object.type !== 'param' ? () => select(objectId) : undefined,
        }),
      );
    }
  }

  // The playhead, over the lanes; a press on the ruler or a lane moves it, and a drag scrubs.
  const head = el('div', 'tl-playhead');
  head.style.left = `${LABEL + x(Math.min(state.time, duration))}px`;
  rows.append(head);
  rows.addEventListener('pointerdown', (event) => {
    const lanes = /** @type {Element} */ (event.target).closest('.tl-lane');
    if (!lanes || event.button !== 0) return;
    if (state.playing) stop();
    const box = rows.getBoundingClientRect();
    /** @param {PointerEvent} e */
    // To a hundredth of a second, so keys land on round times (frames come with the export's fps, part 7).
    const timeAt = (e) => Math.min(duration, Math.max(0, Math.round(((e.clientX - box.left - LABEL - PAD + rows.scrollLeft) / pps) * 100) / 100));
    // While scrubbing only the canvas and the playhead follow (the rows stay, holding the pointer); then everything.
    /** @param {PointerEvent} e */
    const scrub = (e) => {
      atTime(timeAt(e));
      head.style.left = `${LABEL + x(state.time)}px`;
      time.textContent = `${state.time.toFixed(2)} s`;
      drawCanvas();
    };
    scrub(event);
    rows.setPointerCapture(event.pointerId);
    const move = scrub;
    const up = () => {
      rows.removeEventListener('pointermove', move);
      rows.removeEventListener('pointerup', up);
      rows.removeEventListener('pointercancel', up);
      refresh();
    };
    rows.addEventListener('pointermove', move);
    rows.addEventListener('pointerup', up);
    rows.addEventListener('pointercancel', up);
  });

  const scroll = panel.querySelector('.tl-rows')?.scrollTop ?? 0;
  panel.replaceChildren(tabs(doc, clip), bar, rows);
  rows.scrollTop = scroll;
}

/** @param {() => void} redrawCanvas canvas.js's render, called alone while playing */
export function setupTimeline(redrawCanvas) {
  drawCanvas = redrawCanvas;
  // A press outside the timeline takes the focus from it (the canvas cancels its pointerdown, so the browser does not):
  // then Del deletes objects again, not the picked key.
  document.addEventListener(
    'pointerdown',
    (event) => {
      const active = /** @type {HTMLElement | null} */ (document.activeElement);
      if (active && panel.contains(active) && !panel.contains(/** @type {Node} */ (event.target))) active.blur();
    },
    true,
  );
  new ResizeObserver(() => {
    if (state.mode !== 'design') renderTimeline();
  }).observe(panel);
}
