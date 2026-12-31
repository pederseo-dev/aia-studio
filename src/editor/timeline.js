// The timeline of Animate and Puppet (decision 14), as v1's, which followed Moho. On top, tabs like the documents':
// in Animate one per scene (+ makes one, × deletes it), in Puppet the open clip (× closes it, + makes one). Then the
// bar in three zones: the clock, the length, the loop (and in Puppet the description) on the left; previous key,
// play and next key in the middle; the keying tools on the right. Then an «All keys» row to see the rhythm,
// and the channels of what is selected, all of them, keyed or not (Position and Scale as one row each), every key a
// ◆ colored by the curve leaving it. Several selected things are groups that fold (the main one open). With nothing
// selected, the rows are what the clip animates, to pick it. A drag on the ruler, or a click on it or on the rows,
// moves the playhead. Keying: a click on a key picks it (Shift: adds it or takes it out) and a drag moves all the picked
// ones; a ◆ of All keys or of an object's row is that whole moment. A drag from an empty place of the rows picks the keys
// in its box, as Moho's (Shift: adds them). The curve of the picked keys, Copy and Delete show on the bar's right (Del;
// Ctrl+C, Ctrl+X), and Ctrl+V pastes them with the first one at the playhead, in this clip or another. ◆ Key keys the selection at the
// playhead, ◆ Setup the setup's values of all the clip animates, ◆ Pose… what a pose sets; a channel's ◇ keys it and
// × deletes its track. Scale keys makes a new Length stretch the keys. A clip that holds shows its round as a band, with a
// mark at each end on the ruler to drag.

import { findObject } from '../core/document.js';
import { drawingAt, drawingsOf, endOf, keyDrawing, unseenKeys } from '../core/drawings.js';
import { ANIMATABLE, EASES, HOLD, NOW_AND_THEN, easeError, holdOf, isPose, isScene, isPuppet, localTime, setupValue, tracksOf } from '../core/pose.js';
import { scenesOf } from '../core/film.js';
import { copiedKeys, easedPicked, hasKey, keyTimes, keysWhere, ownValue, paramEntries, pastedKeys, poseEntries, roundTime, sameTime, scaledHold, scaledTracks, setupEntries, shiftedKeys, withKeys, withoutKeys, withoutPicked } from '../core/clips.js';
import { FADE } from '../core/live.js';
import { targetsOf } from '../core/skeleton.js';
import { icon } from './icons.js';
import { atTime, newPuppetClip, newScene, notify, openClip, refresh, run, select, setTime, shownParam, state } from './state.js';
import { renameInline } from './rename.js';

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/document.js').DocObject} DocObject
 * @typedef {import('../core/pose.js').Key} Key
 * @typedef {import('../core/pose.js').Tracks} Tracks
 * @typedef {import('../core/clips.js').KeyAt} KeyAt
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

/** A pad's rows: its point. @type {[string, string[]][]} */
const PAD_ROWS = [['Point', ['x', 'y']]];

/**
 * The channels of an object: its rows, then (for a part) one row for each of its points the clip animates.
 * @param {DocObject} object @param {Tracks} tracks
 * @returns {Channel[]}
 */
function channelsOf(object, tracks) {
  const rows = object.type === 'param' && object.kind === 'pad' ? PAD_ROWS : (ROWS[object.type] ?? [...ROWS.layer, ...(object.type === 'switch' ? ROWS.switch : [])]);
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
const easeClass = (eases) => (new Set(eases).size > 1 ? 'mixed' : eases[0] === 'all' ? 'all' : eases[0] === 'linear' ? 'linear' : eases[0] === 'step' ? 'step' : eases[0] === 'smooth' ? 'smooth' : eases[0] === 'bezier' ? 'bezier' : 'ease');

/** A value as a row says it. @param {unknown} v @param {string} prop */
function valueText(v, prop) {
  if (typeof v === 'number') return `${short(v)}${prop === 'rotation' ? '°' : ''}`;
  if (v === null) return prop === 'active' ? 'first' : 'none';
  return String(v);
}

/** @type {Set<string>} the groups folded or unfolded by hand this session (by object id): those differ from the default */
const toggled = new Set();

/** @type {{ clip: string, keys: KeyAt[] }} the picked keys, and their clip */
let picked = { clip: '', keys: [] };
/** @type {import('../core/clips.js').CopiedKey[]} what Ctrl+C copied of a timeline, until something else is copied */
let copied = [];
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
  // A param keys what its control shows.
  const param = findObject(doc, channel.target);
  if (param?.type === 'param') return paramEntries(param.id, shownParam(param)).filter((e) => channel.props.includes(e.property));
  return channel.props.map((property) => ({ target: channel.target, property, value: ownValue(doc, clip, channel.target, property, state.time) }));
}

/** ◆ Key: the selection at the playhead, what each already animates or, when nothing yet, a bone's rotation (and position, of a Target) and a layer's position and rotation. @param {DocObject} clip */
function keySelection(clip) {
  const doc = state.saved;
  if (!doc) return;
  const tracks = tracksOf(clip);
  // What a foot others reach for has to say is where it is.
  const targets = new Set(targetsOf(doc).map((t) => t.target));
  const objects = state.selection.map((id) => findObject(doc, id)).filter((o) => !!o && ANIMATABLE[o.type] && (o.type !== 'param' || isPuppet(clip)));
  if (!objects.length) return notify('Pick what to key (on the canvas or in Layers), then ◆ Key');
  const entries = /** @type {DocObject[]} */ (objects).flatMap((object) => {
    const channels = channelsOf(object, tracks);
    const keyed = channels.filter((c) => c.props.some((p) => tracks[c.target]?.[p]));
    const basic = channels.filter((c) => (object.type === 'bone' ? c.label === 'Rotation' || (targets.has(object.id) && c.label === 'Position') : object.type === 'param' ? true : object.type === 'path' ? false : c.label === 'Position' || c.label === 'Rotation'));
    return (keyed.length ? keyed : basic).flatMap((c) => channelEntries(clip, c));
  });
  if (!entries.length) return notify(`${objects.map((o) => o?.id).join(', ')}: nothing to key yet; change a value (Inspector or a tool) to key it`);
  return keyAtPlayhead(clip, entries, objects.length === 1 ? String(objects[0]?.id) : `${objects.length} objects`);
}

/** The picked keys the open clip still has. @param {DocObject} clip */
function pickedOf(clip) {
  if (picked.clip !== clip.id) return [];
  return keysWhere(tracksOf(clip), (k) => hasKey(picked.keys, k.target, k.property, k.t));
}

/** Picks keys of a clip. @param {DocObject} clip @param {KeyAt[]} keys */
const pickKeys = (clip, keys) => (picked = { clip: clip.id, keys });

/** Some picked keys with others added, or taken out when they were all there (Shift). @param {KeyAt[]} now @param {KeyAt[]} keys */
function toggledKeys(now, keys) {
  const others = keys.filter((k) => !hasKey(now, k.target, k.property, k.t));
  return others.length ? [...now, ...others] : now.filter((k) => !hasKey(keys, k.target, k.property, k.t));
}

/** Some keys, in a few words: one channel's by its name, or how many moments. @param {KeyAt[]} keys */
function keysText(keys) {
  const targets = [...new Set(keys.map((k) => k.target))];
  const times = [...new Set(keys.map((k) => short(k.t)))];
  const what = targets.length > 1 ? `${targets.length} things` : `${targets[0]} ${[...new Set(keys.map((k) => k.property))].join(', ')}`;
  return `${what} @ ${times.length > 1 ? `${times.length} times` : `${times[0]} s`}`;
}

/** The open clip and its picked keys, when the keyboard is in the timeline. */
function keysInHand() {
  const clip = openClipObject();
  const keys = clip && state.mode !== 'design' && panel.contains(document.activeElement) ? pickedOf(clip) : [];
  return clip && keys.length ? { clip, keys } : null;
}

/** Deletes the picked keys (Del, or Delete). @param {string} [verb] */
export function deletePickedKeys(verb = 'delete') {
  const hand = keysInHand();
  if (!hand) return false;
  pickKeys(hand.clip, []);
  void setTracks(hand.clip, withoutPicked(tracksOf(hand.clip), hand.keys), `${hand.clip.id}: ${verb} ${keysText(hand.keys)}`);
  return true;
}

/** Copies the picked keys (Ctrl+C in the timeline). */
export function copyKeys() {
  const hand = keysInHand();
  if (!hand) return false;
  copied = copiedKeys(tracksOf(hand.clip), hand.keys);
  // Its buttons are built again: the keyboard stays in the timeline.
  panel.focus();
  renderTimeline();
  return true;
}

/** Copies the picked keys and deletes them (Ctrl+X in the timeline). */
export const cutKeys = () => copyKeys() && deletePickedKeys('cut');

/** Something else was copied: Ctrl+V is not the keys' any more. */
export function forgetCopiedKeys() {
  if (!copied.length) return;
  copied = [];
  renderTimeline();
}

/** Pastes the copied keys in the open clip, the first one at the playhead, and picks them. */
export function pasteKeys() {
  const clip = openClipObject();
  if (!copied.length || !clip || !state.saved || state.mode === 'design' || state.live) return false;
  if (state.playing) stop();
  const { tracks, pasted, left } = pastedKeys(state.saved, clip, copied, state.time);
  const without = left.length ? `Not pasted: ${left.join(', ')} (${isPuppet(clip) ? 'not in this document' : 'not in this document, or a parameter, which a scene does not key'})` : '';
  if (!pasted.length) {
    notify(without);
    return true;
  }
  pickKeys(clip, pasted);
  panel.focus();
  const end = Math.max(...pasted.map((k) => k.t));
  const longer = end > Number(clip.duration ?? 1) + 1e-9 ? { duration: end } : {};
  void setTracks(clip, tracks, `${clip.id}: paste ${keysText(pasted)}`, longer).then(() => {
    if (without && !state.notice) notify(without);
  });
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
 * The picked keys' tools, on the bar's right: their curve, Copy and Delete.
 * @param {DocObject} clip @param {Tracks} tracks
 */
function chosenTools(clip, tracks) {
  const at = pickedOf(clip);
  if (!at.length) return [];
  const keys = at.flatMap(({ target, property, t }) => (tracks[target]?.[property] ?? []).filter((k) => sameTime(k.t, t)));
  const curves = [...new Set(keys.map((k) => JSON.stringify(k.ease ?? 'linear')))];
  const first = keys[0].ease ?? 'linear';
  const current = curves.length > 1 ? 'mixed' : Array.isArray(first) ? 'custom' : first;
  const curve = /** @type {HTMLSelectElement} */ (el('select'));
  curve.title = at.length > 1 ? 'The curve of the stretch leaving each picked key' : 'The curve of the stretch leaving this key';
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
    void setTracks(clip, easedPicked(tracksOf(clip), at, ease), `${clip.id}: ${name}, ${keysText(at)}`);
  });
  const label = el('label', 'tl-field tl-chosen', `${keysText(at)} `);
  label.append(curve);
  /** @param {string} text @param {string} title @param {() => unknown} act */
  const button = (text, title, act) => {
    const b = /** @type {HTMLButtonElement} */ (el('button', 'tl-text', text));
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', () => {
      panel.focus();
      act();
    });
    return b;
  };
  return [label, button('Copy', 'Copy the picked keys (Ctrl+C); Ctrl+V pastes them at the playhead', copyKeys), button('Delete', 'Delete the picked keys (Del)', deletePickedKeys)];
}

/** A ◆ of the rows, and the keys it stands for. @typedef {{ key: HTMLElement, at: KeyAt[] }} Diamond */

/** @type {Diamond[]} the ◆ of the timeline as it was built last */
let diamonds = [];

/** Marks the ◆ whose keys are all picked. @param {KeyAt[]} keys */
function markPicked(keys) {
  for (const { key, at } of diamonds) key.classList.toggle('chosen', at.length > 0 && at.every((k) => hasKey(keys, k.target, k.property, k.t)));
}

/**
 * A press on a ◆: a click picks its keys and goes there (Shift: adds them to the picked ones, or takes them out); a
 * drag moves every picked key, these alone when they were not picked.
 * @param {PointerEvent} event @param {DocObject} clip @param {KeyAt[]} at the keys it stands for @param {number} t0
 * @param {number} pxPerSecond
 */
function dragKey(event, clip, at, t0, pxPerSecond) {
  if (event.button !== 0) return;
  event.stopPropagation();
  event.preventDefault();
  if (state.playing) stop();
  panel.focus();
  const before = pickedOf(clip);
  if (event.shiftKey) {
    pickKeys(clip, toggledKeys(before, at));
    return renderTimeline();
  }
  const together = at.every((k) => hasKey(before, k.target, k.property, k.t)) ? before : at;
  const times = together.map((k) => k.t);
  const [least, most] = [-Math.min(...times), Number(clip.duration ?? 1) - Math.max(...times)];
  // The ◆ that go along: those with a key among them.
  const along = diamonds.filter((d) => d.at.some((k) => hasKey(together, k.target, k.property, k.t))).map(({ key }) => ({ key, left: parseFloat(key.style.left) }));
  const x0 = event.clientX;
  let by = 0;
  let moved = false;
  /** @param {PointerEvent} e */
  const move = (e) => {
    if (!moved && Math.abs(e.clientX - x0) < 3) return;
    if (!moved) markPicked(together);
    moved = true;
    // The pressed ◆ lands on hundredths; the others keep their distance to it.
    by = Math.min(most, Math.max(least, Math.round((t0 + (e.clientX - x0) / pxPerSecond) * 100) / 100 - t0));
    for (const { key, left } of along) key.style.left = `${left + by * pxPerSecond}px`;
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    if (!moved) {
      pickKeys(clip, at);
      return setTime(t0);
    }
    pickKeys(clip, together);
    if (sameTime(by, 0)) return setTime(t0);
    try {
      const next = shiftedKeys(tracksOf(clip), together, by);
      pickKeys(clip, together.map((k) => ({ ...k, t: roundTime(k.t + by) })));
      atTime(t0 + by);
      void setTracks(clip, next, `${clip.id}: move ${keysText(together)} by ${short(by)} s`);
    } catch (error) {
      notify(/** @type {Error} */ (error).message);
    }
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

/**
 * A press on an empty place of the rows: a drag picks the keys in its box (Shift: adds them to the picked ones); a click
 * lets go of the picked ones and moves the playhead there.
 * @param {PointerEvent} event @param {DocObject} clip @param {HTMLElement} rows @param {(e: PointerEvent) => number} timeAt
 */
function boxKeys(event, clip, rows, timeAt) {
  panel.focus();
  const before = event.shiftKey ? pickedOf(clip) : [];
  /** Where the pointer is in the rows, scrolled or not. @param {PointerEvent} e */
  const place = (e) => {
    const box = rows.getBoundingClientRect();
    return { x: e.clientX - box.left + rows.scrollLeft, y: e.clientY - box.top + rows.scrollTop };
  };
  const start = place(event);
  const frame = el('div', 'tl-marquee');
  /** @type {KeyAt[] | null} */
  let inside = null;
  /** @param {PointerEvent} e */
  const move = (e) => {
    const p = place(e);
    if (!inside && Math.hypot(p.x - start.x, p.y - start.y) < 3) return;
    if (!inside) rows.append(frame);
    const [left, right] = [Math.min(start.x, p.x), Math.max(start.x, p.x)];
    const [top, bottom] = [Math.min(start.y, p.y), Math.max(start.y, p.y)];
    Object.assign(frame.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
    const box = rows.getBoundingClientRect();
    /** @type {KeyAt[]} */
    const keys = [...before];
    for (const { key, at } of diamonds) {
      const k = key.getBoundingClientRect();
      const [kx, ky] = [(k.left + k.right) / 2 - box.left + rows.scrollLeft, (k.top + k.bottom) / 2 - box.top + rows.scrollTop];
      if (kx < left || kx > right || ky < top || ky > bottom) continue;
      keys.push(...at.filter((a) => !hasKey(keys, a.target, a.property, a.t)));
    }
    inside = keys;
    markPicked(keys);
  };
  const up = (/** @type {PointerEvent} */ e) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    frame.remove();
    if (inside) {
      pickKeys(clip, inside);
      return renderTimeline();
    }
    if (!event.shiftKey) pickKeys(clip, []);
    setTime(timeAt(e));
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

/** A hold clip's marks where they are now, kept in order inside it. @param {DocObject} clip @param {number} from @param {number} to */
function setHold(clip, from, to) {
  const duration = Number(clip.duration ?? 1);
  const [a, b] = [from, to].map((t) => roundTime(Math.min(duration, Math.max(0, t))));
  void run([{ op: 'set', target: clip.id, props: { holdFrom: Math.min(a, b), holdTo: Math.max(a, b) } }], { note: `${clip.id} holds from ${short(Math.min(a, b))} to ${short(Math.max(a, b))} s` });
}

/**
 * Drags a mark of a hold clip along the ruler; it stops at the other one.
 * @param {PointerEvent} event @param {DocObject} clip @param {0 | 1} which @param {HTMLElement} mark @param {HTMLElement} band
 * @param {number} pxPerSecond
 */
function dragMark(event, clip, which, mark, band, pxPerSecond) {
  if (event.button !== 0) return;
  event.stopPropagation();
  event.preventDefault();
  if (state.playing) stop();
  const marks = holdOf(clip);
  const start = marks[which];
  const x0 = event.clientX;
  const [left0, band0, width0] = [mark, band, band].map((e, i) => parseFloat(i === 2 ? e.style.width : e.style.left));
  const [min, max] = which === 0 ? [0, marks[1]] : [marks[0], Number(clip.duration ?? 1)];
  /** @param {PointerEvent} e */
  const move = (e) => {
    marks[which] = Math.min(max, Math.max(min, Math.round((start + (e.clientX - x0) / pxPerSecond) * 100) / 100));
    const by = (marks[which] - start) * pxPerSecond;
    mark.style.left = `${left0 + by}px`;
    band.style.left = `${band0 + (which === 0 ? by : 0)}px`;
    band.style.width = `${width0 + (which === 0 ? -by : by)}px`;
    mark.title = `${short(marks[which])} s`;
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    if (marks[which] !== start) setHold(clip, marks[0], marks[1]);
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
  const once = ['once', HOLD, NOW_AND_THEN].includes(String(clip.loop ?? 'once'));
  // A once clip at its end plays again from the start.
  const from = once && state.time >= duration - 1e-6 ? 0 : state.time;
  /** @type {number | null} */
  let start = null;
  /** The drawing that is seen, when the document has them: until the next one, only the playhead moves. */
  let drawing = -1;
  /** @param {number} now */
  const tick = (now) => {
    if (!state.playing) return;
    start ??= now;
    const raw = from + (now - start) / 1000;
    const current = /** @type {DocObject | undefined} */ (openClipObject());
    if (!current) return stop();
    const n = state.saved ? drawingsOf(state.saved) : 0;
    const ended = once && raw >= duration;
    if (!n || ended || drawingAt(raw, n) !== drawing) {
      drawing = drawingAt(raw, n);
      atTime(localTime(current, raw), raw);
      drawCanvas();
    } else state.time = localTime(current, raw);
    moveTimeline(now);
    if (ended) return stop();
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
  // Still, it is the very moment again, not its drawing.
  if (state.saved && drawingsOf(state.saved)) atTime(state.time);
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
 * after asking; undo brings it back), in Puppet the open clip (a double click renames it, × closes it). + makes a scene or a clip.
 * @param {Doc} doc @param {DocObject | undefined} clip
 */
function tabs(doc, clip) {
  const row = el('div', 'tl-tabs');
  row.setAttribute('role', 'tablist');
  const animate = state.mode === 'animate';
  const list = animate ? scenesOf(doc) : clip ? [clip] : [];
  for (const c of list) {
    const active = c.id === clip?.id;
    const tab = el('div', `tab${active ? ' active' : ''}`);
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(active));
    tab.title = `${typeof c.description === 'string' && c.description ? `${c.description}\n` : ''}Double click to rename`;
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
    tab.addEventListener('dblclick', () => renameInline(title, c.id, () => renderTimeline()));
    row.append(tab);
  }
  const add = /** @type {HTMLButtonElement} */ (el('button', 'icon tab-new'));
  add.type = 'button';
  const pose = !animate && !!clip && isPose(clip);
  add.title = animate ? 'New scene' : pose ? 'New pose' : 'New clip';
  add.setAttribute('aria-label', add.title);
  add.innerHTML = icon('add');
  add.addEventListener('click', () => void (animate ? newScene() : newPuppetClip(pose ? 'pose' : 'puppet')));
  row.append(add);
  return row;
}

/** Moves the clock and the playhead's line of the timeline as it was built last. @type {() => void} */
let movePlayhead = () => {};
/** @type {(() => void)[]} what else follows the playhead there: the rows' values, and the keys under it */
let followers = [];
/** When the values were written last, in ms. */
let toldAt = 0;
/** While playing, the values are written this often, in ms: they cannot be read any faster, and writing each frame makes the browser paint the rows again, which takes longer than a frame. */
const TELL_EVERY = 100;

/** The playhead moved and nothing else did, playing: what follows it moves, with no row built again. @param {number} now ms */
function moveTimeline(now) {
  movePlayhead();
  if (now - toldAt < TELL_EVERY) return;
  toldAt = now;
  for (const follow of followers) follow();
}

export function renderTimeline() {
  const doc = state.document;
  followers = [];
  diamonds = [];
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
  /** @param {string} target @param {string} p */
  const seen = (target, p) => {
    const now = state.document ?? doc;
    const param = findObject(now, target);
    if (param?.type !== 'param') return setupValue(now, target, p);
    return paramEntries(target, shownParam(param)).find((e) => e.property === p)?.value;
  };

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
  const time = el('span', 'tl-time');
  const length = /** @type {HTMLInputElement} */ (el('input'));
  length.type = 'number';
  length.min = '0.01';
  length.step = '0.1';
  length.value = short(duration);
  length.title = 'The clip’s length in seconds (with Scale keys, its keys stretch or squeeze along)';
  length.addEventListener('change', () => {
    const d = Number(length.value);
    if (!Number.isFinite(d) || d < 0.01 || d === duration) return renderTimeline();
    const last = Math.max(keyTimes(clip).at(-1) ?? 0, clip.loop === HOLD ? Number(clip.holdTo ?? 0) : 0);
    if (scaleKeys && last > 0) {
      void setTracks(clip, scaledTracks(tracks, d / duration), `${clip.id}: scale keys ${short(duration)} → ${short(d)} s`, { duration: d, ...scaledHold(clip, d / duration) });
      return setTime(roundTime(Math.min(d, (state.time * d) / duration)));
    }
    if (d < last - 1e-9) {
      notify(`${clip.id} has keys or marks up to ${short(last)} s: tick Scale keys to squeeze them into ${short(d)} s, or move or delete them first`);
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
  for (const mode of ['once', ...(isPuppet(clip) ? [HOLD] : []), 'loop', 'pingpong', ...(isPuppet(clip) ? [NOW_AND_THEN] : [])]) loop.add(new Option(mode.replaceAll('-', ' '), mode));
  loop.value = String(clip.loop ?? 'once');
  loop.title = 'once stays at the end; hold (in Live) comes in, goes round between its two marks until it is let go, and goes out: thinking; loop starts over; pingpong goes back and forth; now and then (in Live) plays again by itself every 2 to 6 s, at uneven times: a blink';
  // A clip's first hold gets its marks, its middle third; so does one whose old marks are past its length now.
  const fit = typeof clip.holdTo === 'number' && clip.holdTo <= duration;
  const marks = () => (loop.value === HOLD && !fit ? { holdFrom: roundTime(duration / 3), holdTo: roundTime((duration * 2) / 3) } : {});
  loop.addEventListener('change', () => void run([{ op: 'set', target: clip.id, props: { loop: loop.value, ...marks() } }], { note: `${clip.id} plays ${loop.value.replaceAll('-', ' ')}` }));
  const lengthLabel = el('label', 'tl-field', 'Length ');
  lengthLabel.append(length, ' s');
  const loopLabel = el('label', 'tl-field', 'Loop ');
  loopLabel.append(loop);
  left.append(time, lengthLabel, scaleLabel, loopLabel);
  if (clip.loop === HOLD) {
    const held = holdOf(clip);
    const inputs = held.map((t, i) => {
      const input = /** @type {HTMLInputElement} */ (el('input'));
      Object.assign(input, { type: 'number', min: '0', step: '0.05', value: short(t) });
      input.setAttribute('aria-label', i ? 'The hold ends at, in seconds' : 'The hold starts at, in seconds');
      input.addEventListener('change', () => {
        const next = [...held];
        next[i] = Number(input.value);
        if (!input.value.trim() || !Number.isFinite(next[i]) || next[i] < 0 || next[i] === held[i]) return renderTimeline();
        if (next[i] > duration || next[0] > next[1]) {
          notify(next[i] > duration ? `${clip.id} is ${short(duration)} s long: its hold ends inside it` : 'A hold starts before it ends');
          return renderTimeline();
        }
        setHold(clip, next[0], next[1]);
      });
      return input;
    });
    const holdLabel = el('label', 'tl-field', 'Round ');
    holdLabel.title = 'What the clip repeats while it holds, in seconds (or drag its marks on the ruler). Key the same values at both ends, so it does not jump; the same time twice stays still there';
    holdLabel.append(inputs[0], ' to ', inputs[1], ' s');
    left.append(holdLabel);
  }
  if (state.mode === 'puppet' && isPuppet(clip)) {
    const fade = /** @type {HTMLInputElement} */ (el('input'));
    fade.type = 'number';
    fade.min = '0';
    fade.step = '0.05';
    fade.value = short(Number(clip.fade ?? FADE));
    fade.title = 'Seconds it takes to come in and go out when it plays live (0 cuts)';
    fade.addEventListener('change', () => {
      const f = Number(fade.value);
      if (!fade.value.trim() || !Number.isFinite(f) || f < 0 || f === Number(clip.fade ?? FADE)) return renderTimeline();
      void run([{ op: 'set', target: clip.id, props: { fade: f } }], { note: `${clip.id} fades in ${short(f)} s` });
    });
    const fadeLabel = el('label', 'tl-field', 'Fade ');
    fadeLabel.title = fade.title;
    fadeLabel.append(fade, ' s');
    left.append(fadeLabel);
  }
  if (state.mode === 'puppet') {
    const description = /** @type {HTMLInputElement} */ (el('input', 'tl-description'));
    description.type = 'text';
    description.value = typeof clip.description === 'string' ? clip.description : '';
    description.placeholder = 'What it does (for the app’s AI)';
    description.title = 'What the clip does, in a few words: the app’s AI reads it to choose when to play it';
    description.addEventListener('change', () => void run([{ op: 'set', target: clip.id, props: { description: description.value } }], { note: `${clip.id} description` }));
    left.append(description);
  }
  center.append(
    button('prevKey', 'Previous key, or the start (,)', () => stepKey(-1)),
    button(state.playing ? 'pause' : 'play', state.playing ? 'Stop (Space or Enter)' : 'Play (Space or Enter)', () => togglePlay()),
    button('nextKey', 'Next key, or the end (.)', () => stepKey(1)),
  );

  // The keying tools: ◆ Key, ◆ Pose…, ◆ Setup, and the picked keys' curve, Copy and Delete.
  /** @param {string} text @param {string} title @param {() => void} onClick */
  const textButton = (text, title, onClick) => {
    const b = /** @type {HTMLButtonElement} */ (el('button', 'tl-text', text));
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', onClick);
    return b;
  };
  right.append(...chosenTools(clip, tracks));
  if (copied.length) right.append(textButton('Paste', `Paste the copied keys (${copied.length}), the first at the playhead (Ctrl+V)`, () => void pasteKeys()));
  right.append(textButton('◆ Key', 'Key the selection at the playhead: what it already animates or, when nothing yet, a bone’s rotation and a layer’s position and rotation', () => void keySelection(clip)));
  const saved = /** @type {Doc} */ (state.saved);
  // Poses first, then the puppet clips (what each sets at its end).
  const poses = saved.objects
    .filter((o) => o.type === 'clip' && !isScene(o) && o.id !== clip.id && Object.keys(tracksOf(o)).length)
    .sort((a, b) => Number(isPose(b)) - Number(isPose(a)));
  if (poses.length) {
    const pose = /** @type {HTMLSelectElement} */ (el('select', 'tl-pose'));
    pose.title = 'Key at the playhead what a pose (or a puppet clip) sets at its end' + (isScene(clip) ? ' (a scene leaves its params out)' : '');
    pose.add(new Option('◆ Pose…', ''));
    for (const p of poses) pose.add(new Option(p.id, p.id));
    pose.addEventListener('change', () => {
      const from = findObject(saved, pose.value);
      if (from) void keyAtPlayhead(clip, poseEntries(saved, from, { params: isPuppet(clip) }), `pose ${from.id}`);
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
  // Each drawing, when the document has them, while they can be told apart.
  const n = isPose(clip) ? 0 : drawingsOf(doc);
  if (n && pps / n >= 4) {
    for (let k = 0; k / n <= duration + 1e-9; k++) {
      const mark = el('span', 'tl-drawing');
      mark.style.left = `${x(k / n)}px`;
      rulerLane.append(mark);
    }
  }
  /** The keys no drawing shows: "track time". */
  const unseen = new Map((n ? unseenKeys(doc, clip.id) : []).map((k) => [`${k.track} ${k.t}`, k.by]));
  const end = el('span', 'tl-end');
  end.style.left = `${x(duration)}px`;
  rulerLane.append(end);
  ruler.append(el('div', 'tl-name faint', 'Time (s)'), rulerLane);
  rows.append(ruler);

  /**
   * A row: its name (and value at the playhead, which follows it), and its keys.
   * @param {string} label @param {{ t: number, eases: string[] }[]} keys
   * @param {{ className?: string, value?: () => string, onName?: () => void, title?: string, channel?: Channel, which?: string[] }} [options]
   *   channel: a channel's row (◇ keys it, × deletes its track); which: the tracks a ◆ of this row stands for, at its
   *   time (a channel's own; every one when it is empty)
   */
  const row = (label, keys, { className = '', value, onName, title, channel, which = channel ? namesOf(channel) : [] } = {}) => {
    const r = el('div', `tl-row ${className}${keys.length ? '' : ' unkeyed'}`);
    const nameCell = el('div', 'tl-name');
    const text = el('span', 'tl-label', label);
    if (title) nameCell.title = title;
    nameCell.append(text);
    if (value) {
      const shown = el('span', 'tl-value');
      followers.push(() => {
        const now = value();
        if (shown.textContent !== now) shown.textContent = now;
      });
      nameCell.append(shown);
    }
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
          void setTracks(clip, withoutKeys(tracks, undefined, namesOf(channel)).tracks, `${clip.id}: delete ${channel.target} ${channel.label} track`);
        });
        nameCell.append(remove);
      }
    }
    const lane = el('div', 'tl-lane');
    for (const k of keys) {
      const key = /** @type {HTMLButtonElement} */ (el('button', `tl-key ${easeClass(k.eases)}`));
      key.type = 'button';
      followers.push(() => key.classList.toggle('current', sameTime(k.t, state.time)));
      key.style.left = `${x(k.t)}px`;
      key.title = channel
        ? `${short(k.t)} s (${[...new Set(k.eases)].join(', ')}). Click to pick it (Shift: add it); drag to move the picked keys.`
        : `Keys at ${short(k.t)} s. Click to pick them all (Shift: add them); drag to move them.`;
      if (channel && n) {
        const by = namesOf(channel).map((name) => unseen.get(`${name} ${k.t}`)).find((t) => t !== undefined);
        key.classList.toggle('unseen', by !== undefined);
        key.title += by !== undefined ? ` Not seen: the key at ${short(by)} s falls in the same drawing.` : ` Shows in the drawing at ${short(keyDrawing(k.t, n, endOf(clip)))} s.`;
      }
      const at = keysWhere(tracks, (a) => sameTime(a.t, k.t) && (!which.length || which.includes(`${a.target}.${a.property}`)));
      diamonds.push({ key, at });
      key.addEventListener('pointerdown', (event) => dragKey(event, clip, at, k.t, pps));
      lane.append(key);
    }
    r.append(nameCell, lane);
    return r;
  };

  rows.append(row('All keys', keyTimes(clip).map((t) => ({ t, eases: ['all'] })), { className: 'tl-all' }));

  const selected = state.selection.map((id) => findObject(doc, id)).filter((o) => !!o && ANIMATABLE[o.type] && (o.type !== 'param' || isPuppet(clip)));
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
        const now = () => channel.props.map((p) => valueText(seen(channel.target, p), p)).join(', ');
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
          value: () => valueText(seen(target, p), p),
          title: object && object.type !== 'param' ? `Pick ${objectId} to see all its channels` : undefined,
          onName: object && object.type !== 'param' ? () => select(objectId) : undefined,
        }),
      );
    }
  }

  if (clip.loop === HOLD) {
    const held = holdOf(clip);
    const band = el('div', 'tl-hold');
    band.style.left = `${LABEL + x(held[0])}px`;
    band.style.width = `${(held[1] - held[0]) * pps}px`;
    rows.append(band);
    for (const i of /** @type {const} */ ([0, 1])) {
      const mark = el('div', `tl-mark ${i ? 'to' : 'from'}`);
      mark.style.left = `${x(held[i])}px`;
      mark.title = `The round ${i ? 'ends' : 'starts'} at ${short(held[i])} s: drag to move it`;
      mark.addEventListener('pointerdown', (event) => dragMark(event, clip, i, mark, band, pps));
      rulerLane.append(mark);
    }
  }

  markPicked(pickedOf(clip));

  // The playhead, over the lanes; a press on the ruler moves it, and a drag scrubs. On the rows, a drag is a box.
  const head = el('div', 'tl-playhead');
  movePlayhead = () => {
    head.style.left = `${LABEL + x(Math.min(state.time, duration))}px`;
    time.textContent = `${state.time.toFixed(2)} s`;
  };
  movePlayhead();
  for (const follow of followers) follow();
  rows.append(head);
  rows.addEventListener('pointerdown', (event) => {
    const target = /** @type {Element} */ (event.target);
    const box = rows.getBoundingClientRect();
    // Under the last row too, past the names and out of the scrollbars.
    const under = target === rows && event.clientX > box.left + LABEL && event.clientX < box.left + rows.clientWidth && event.clientY < box.top + rows.clientHeight;
    if ((!target.closest('.tl-lane') && !under) || event.button !== 0) return;
    if (state.playing) stop();
    /** @param {PointerEvent} e */
    // To a hundredth of a second, so keys land on round times (frames come with the export's fps, part 7).
    const timeAt = (e) => Math.min(duration, Math.max(0, Math.round(((e.clientX - box.left - LABEL - PAD + rows.scrollLeft) / pps) * 100) / 100));
    if (!target.closest('.tl-ruler')) {
      event.preventDefault();
      return boxKeys(event, clip, rows, timeAt);
    }
    // While scrubbing only the canvas and the playhead follow (the rows stay, holding the pointer); then everything.
    /** @param {PointerEvent} e */
    const scrub = (e) => {
      atTime(timeAt(e));
      movePlayhead();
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
  // then Del deletes objects again, not the picked keys.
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
