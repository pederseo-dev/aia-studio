// Puppet's panels on the right (decisions 14 and 15), as v1's: Clips (the puppet clips an app or its AI plays live; a
// click opens one in the timeline, ▶ plays it), Poses (still shapes params blend: usage "pose"; each row says which
// params show it) and Parameters (each param a fader with its poses at their stops, or an enum's options; the values
// are only the view's, never saved).

import { findObject } from '../core/document.js';
import { withStop } from '../core/clips.js';
import { freeId, renameInline } from './rename.js';
import { PAD_CELLS, hasOptions, isPose, isScene, rangeOf, restOf, stopAt, stopsOf } from '../core/pose.js';
import { undescribed } from '../core/contract.js';
import { lipsyncOf, lipsyncProps, mouthLine } from '../core/lipsync.js';
import { icon } from './icons.js';
import { renderPersonalityPanel, setupPersonalityPanel } from './personalityPanel.js';
import { renderVoicePanel, setupVoicePanel } from './voicePanel.js';
import { setupLiveEars } from './liveEars.js';
import { renderScriptView, setupScriptView } from './scriptView.js';
import { stepOf } from '../core/live.js';
import { cancelScrub, liveClick, liveGoes, livePlaying, liveScript, liveStopAll, liveTick, liveWaiting, newPuppetClip, notify, openClip, paramsMode, resetParams, run, scrubParam, select, setLive, setParam, shownParam, state } from './state.js';
import { togglePlay } from './timeline.js';

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/document.js').DocObject} DocObject
 */

const clipList = /** @type {HTMLElement} */ (document.getElementById('clip-list'));
const poseList = /** @type {HTMLElement} */ (document.getElementById('pose-list'));
const paramList = /** @type {HTMLElement} */ (document.getElementById('param-list'));

/** @param {number} n */
const short = (n) => String(Math.round(n * 100) / 100 || 0);

/** A param's value, for its label: a pad's "0.5, -1". @param {unknown} v */
const valueText = (v) =>
  typeof v === 'number' ? short(v) : v !== null && typeof v === 'object' ? `${short(Number(/** @type {any} */ (v).x))}, ${short(Number(/** @type {any} */ (v).y))}` : String(v ?? '—');

/** A stop's value, for a label. @param {number | string} at */
const atText = (at) => (typeof at === 'number' ? short(at) : at);

/** Where the params show a pose, for its row: "← head_turn 1, mood 0". @param {DocObject[]} params @param {string} pose */
function stopsText(params, pose) {
  const where = params.flatMap((p) => stopsOf(p).filter((s) => s.pose === pose).map((s) => `${p.id} ${atText(s.at)}`));
  return where.length ? `← ${where.join(', ')}` : '';
}

/**
 * A param's control moved: it blends (nothing open, or Live) or, in an open puppet clip, it is keyed at the playhead
 * when `done` (let go). With a pose open it closes the pose: the canvas shows the blend, to see where a pose goes.
 * @param {string} id @param {import('../core/pose.js').Params[string] | undefined} value @param {boolean} [done]
 */
function moveParam(id, value, done = false) {
  const mode = paramsMode();
  if (mode === 'off') openClip(null);
  if (mode !== 'key') return setParam(id, value);
  const param = state.saved ? findObject(state.saved, id) : undefined;
  if (param) scrubParam(id, value === undefined ? /** @type {any} */ (restOf(param)) : value, done);
}

/** The line over the params saying what moving them does now. */
function paramsNote() {
  const mode = paramsMode();
  if (state.live) return 'Live: the params blend over the clips that play. Nothing is saved.';
  if (mode === 'key') return `Moving a param tries it in ${state.clip}; ◆ Key keys it at the playhead (one ${state.clip} already animates keys as you move it).`;
  if (mode === 'off') return `${state.clip} shows alone. Moving a param closes it: the canvas shows the blend.`;
  return 'Move a param to see its blend; + Pose puts a pose where it is.';
}

/** What the canvas shows in Edit, the last thing touched: the open clip, the open pose, the params moved, or '' (the setup). */
function inCharge() {
  if (state.mode !== 'puppet' || !state.document || state.live) return '';
  const open = state.clip ? findObject(state.document, state.clip) : undefined;
  if (open) return isPose(open) ? 'pose' : 'clip';
  return Object.keys(state.params).length ? 'params' : '';
}

/** @type {string} what the clips' and poses' lists were last built from */
let builtFrom = '';

/** @type {string} what the params were: not the open clip, so a control that closes a pose stays under the pointer */
let paramsFrom = '';

/** @param {boolean} [force] */
export function renderPuppetPanels(force = false) {
  const doc = state.document;
  document.body.dataset.view = state.mode === 'puppet' && doc ? (state.live ? 'live' : 'edit') : '';
  document.body.dataset.lead = inCharge();
  renderScriptView();
  renderVoicePanel();
  renderPersonalityPanel();
  // What is tried by hand in Live may show only in the next of its drawings per second.
  if (liveGoes()) runLive();
  if (state.mode !== 'puppet' || !doc) {
    builtFrom = paramsFrom = '';
    return;
  }
  const clips = doc.objects.filter((o) => o.type === 'clip' && !isScene(o));
  const params = doc.objects.filter((o) => o.type === 'param');
  const key = JSON.stringify([state.active, clips, params, state.clip, state.playing, state.live]);
  if (key !== builtFrom || force) {
    builtFrom = key;
    buildClips(clipList, clips.filter((c) => !isPose(c)), false, params);
    buildClips(poseList, clips.filter(isPose), true, params);
  }
  const poses = clips.filter(isPose);
  const paramsKey = JSON.stringify([state.active, params, poses.map((p) => p.id), state.selection, state.live]);
  if (paramsKey !== paramsFrom || force) {
    paramsFrom = paramsKey;
    buildParams(params, poses);
  }
  const note = /** @type {HTMLElement | null} */ (paramList.querySelector('[data-note]'));
  if (note) note.textContent = paramsNote();
  const open = state.clip ? findObject(doc, state.clip) : undefined;
  (/** @type {HTMLButtonElement} */ (document.getElementById('clip-delete'))).disabled = !open || isPose(open);
  (/** @type {HTMLButtonElement} */ (document.getElementById('pose-delete'))).disabled = !open || !isPose(open);
  (/** @type {HTMLButtonElement} */ (document.getElementById('param-delete'))).disabled = !pickedParam();
  // A character has one lipsync: the + menu offers it until it does.
  /** @type {HTMLButtonElement} */ (document.querySelector('#param-menu [data-new="lipsync"]')).disabled = !!lipsyncOf(doc);
  for (const tab of viewTabs()) {
    const on = (tab.dataset.view === 'live') === state.live;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', String(on));
  }
  showValues(doc);
}

/** A frame of Live: the bars, the values and the script move; the lists are the same. */
export function movePuppetPanels() {
  if (state.document) showValues(state.document);
  renderScriptView();
}

/** What moves in the panels, without rebuilding them, so a slider being dragged stays under the pointer. @param {Doc} doc */
function showValues(doc) {
  showLive();
  for (const row of paramList.querySelectorAll('[data-param]')) {
    const id = /** @type {HTMLElement} */ (row).dataset.param ?? '';
    const param = findObject(doc, id);
    if (!param) continue;
    const value = shownParam(param);
    const control = /** @type {HTMLInputElement | HTMLSelectElement | null} */ (row.querySelector('.param-control'));
    if (control && document.activeElement !== control && control.value !== String(value)) control.value = String(value);
    const dot = /** @type {HTMLElement | null} */ (row.querySelector('.pad-dot'));
    if (dot && value !== null && typeof value === 'object') {
      dot.style.left = `${((value.x + 1) / 2) * 100}%`;
      dot.style.top = `${((1 - value.y) / 2) * 100}%`;
    }
    const shown = row.querySelector('.param-value');
    if (shown && shown.textContent !== valueText(value)) shown.textContent = valueText(value);
    row.classList.toggle('moved', paramsMode() === 'blend' ? id in state.params : state.scrub?.id === id);
    const add = /** @type {HTMLSelectElement | null} */ (row.querySelector('.param-connect'));
    if (add && !add.disabled) add.title = `Put a pose at ${atText(stopAt(param, value))} (where the ${param.kind === 'pad' ? 'point is nearest' : hasOptions(param) ? 'option is' : 'slider is'} now)`;
  }
}

/**
 * The Clips list, or the Poses one: a click opens a row in the timeline (again: closes it). A clip's row says its
 * length and loop and has ▶; a pose's says which params show it, at which values.
 * @param {HTMLElement} list @param {DocObject[]} clips @param {boolean} poses @param {DocObject[]} params
 */
function buildClips(list, clips, poses, params) {
  if (!clips.length) {
    list.innerHTML = poses
      ? '<li class="empty">No poses yet. + makes one: a still shape (a smile, a head turned, a mouth shape) keyed at its end, that parameters blend.</li>'
      : '<li class="empty">No clips yet. + makes one: a short animation an app or its AI plays (wave, blink, idle).</li>';
    return;
  }
  list.replaceChildren(
    ...clips.map((clip) => {
      const open = clip.id === state.clip;
      const li = document.createElement('li');
      li.dataset.clip = clip.id;
      li.className = `list-row${open ? ' selected' : ''}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(open));
      const about = typeof clip.description === 'string' && clip.description ? `${clip.description}\n` : '';
      li.title = `${about}${state.live ? (poses ? '' : 'Click to play it') : `${open ? 'Click to close it (back to the parameters’ blend)' : 'Click to edit it in the timeline'}; double click to rename`}`;
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = clip.id;
      const where = document.createElement('span');
      where.className = 'where';
      where.textContent = poses ? stopsText(params, clip.id) || 'no param yet' : '';
      if (!poses && !state.live) name.append(...badges(clip, 'Open it (Edit): its description is in the timeline'));
      li.insertAdjacentHTML('afterbegin', `<span class="kind">${icon(poses ? 'pose' : 'clip')}</span>`);
      li.append(name, where);
      if (!poses) {
        const meta = document.createElement('span');
        meta.className = 'meta';
        meta.textContent = `${short(Number(clip.duration ?? 1))} s · ${String(clip.loop ?? 'once').replaceAll('-', ' ')}`;
        const play = document.createElement('button');
        play.type = 'button';
        play.className = 'icon small';
        const playing = open && state.playing;
        play.title = state.live ? 'Play it: a gesture (once, hold) after the ones before; one that goes on until it is stopped: stop it' : playing ? 'Stop' : 'Play the clip';
        play.setAttribute('aria-label', play.title);
        play.innerHTML = icon(playing ? 'pause' : 'play');
        play.addEventListener('click', (event) => {
          event.stopPropagation();
          if (state.live) return playLive(clip.id);
          if (!open) openClip(clip.id);
          togglePlay();
        });
        // Live: a bar of where the clip is in its length, as it plays.
        const bar = document.createElement('span');
        bar.className = 'live-bar';
        li.append(meta, play, bar);
      }
      li.addEventListener('click', (event) => {
        // Live: a click plays a clip (again: one that goes on stops); a pose is not played.
        if (state.live) {
          if (poses) return notify('Live plays clips: the params blend the poses.');
          return playLive(clip.id);
        }
        // The second click of a double one: the first built the row again, so no dblclick comes. It stays open.
        if (event.detail === 2) {
          if (state.clip !== clip.id) openClip(clip.id);
          return renameRow(list, clip.id);
        }
        openClip(open ? null : clip.id);
      });
      return li;
    }),
  );
}

/** Renames a clip, a pose or a param in its row. @param {HTMLElement} list @param {string} id */
function renameRow(list, id) {
  const name = /** @type {HTMLElement | null} */ (list.querySelector(`[data-clip="${id}"] .name, [data-param="${id}"] .name`));
  if (name) renameInline(name, id, () => renderPuppetPanels(true));
}

/** Edit and Live, over the panels. */
const viewTabs = () => /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#puppet-view [data-view]'));

/** @type {number | null} the frame Live waits for */
let liveFrame = null;

/** A click on a clip in Live, and the frames that play it. @param {string} id */
function playLive(id) {
  liveClick(id);
  runLive();
}

/** Live's frames, while something moves or will by itself. */
function runLive() {
  if (liveFrame !== null) return;
  /** @type {number | null} */
  let last = null;
  /** @param {number} now */
  const tick = (now) => {
    const dt = last === null ? 0 : stepOf((now - last) / 1000, !!liveScript()?.acting.heard);
    last = now;
    liveFrame = liveTick(dt) ? requestAnimationFrame(tick) : null;
  };
  liveFrame = requestAnimationFrame(tick);
}

/** Live's bars and «Stop all»: each clip that plays shows where it is, fading with its weight. */
function showLive() {
  const playing = new Map(livePlaying().map((s) => [s.clip, s]));
  const waiting = new Set(liveWaiting());
  for (const row of clipList.querySelectorAll('[data-clip]')) {
    const shown = playing.get(/** @type {HTMLElement} */ (row).dataset.clip ?? '');
    row.classList.toggle('live-playing', !!shown && !shown.stopping);
    row.classList.toggle('live-waiting', waiting.has(/** @type {HTMLElement} */ (row).dataset.clip ?? ''));
    const bar = /** @type {HTMLElement | null} */ (row.querySelector('.live-bar'));
    if (!bar) continue;
    bar.style.width = shown ? `${shown.progress * 100}%` : '0';
    bar.style.opacity = shown ? String(shown.weight) : '0';
  }
  const stopAll = /** @type {HTMLButtonElement} */ (document.getElementById('live-stop'));
  stopAll.hidden = !state.live;
  stopAll.disabled = !playing.size;
}

/** @param {DocObject[]} params @param {DocObject[]} poses */
function buildParams(params, poses) {
  if (!params.length) {
    paramList.innerHTML = '<p class="empty">No parameters yet. + makes one: a control such as head_turn, a fader whose poses blend as it moves, or the lipsync, the mouth.</p>';
    return;
  }
  const note = document.createElement('p');
  note.className = 'params-note';
  note.dataset.note = '';
  paramList.replaceChildren(
    note,
    ...params.map((param) => {
      const row = document.createElement('div');
      row.className = `param${state.selection.includes(param.id) ? ' selected' : ''}`;
      row.dataset.param = param.id;
      const head = document.createElement('div');
      head.className = 'param-head';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = param.id;
      const about = typeof param.description === 'string' ? param.description : '';
      name.title = about;
      // Live tries the params; what they are is changed in Edit.
      const making = !state.live;
      if (making) {
        name.title = `${about ? `${about}. ` : ''}Click to pick it (🗑 above deletes it; in an open clip, ◆ Key keys it); double click to rename`;
        name.classList.add('link');
        name.addEventListener('click', (event) => {
          if (event.detail === 2) return renameRow(paramList, param.id);
          select(param.id);
        });
        name.append(...badges(param, 'Click its name to write one'));
      }
      const value = document.createElement('span');
      value.className = 'param-value';
      const options = /** @type {string[]} */ (Array.isArray(param.options) ? param.options : []);
      head.append(name);
      if (making) head.append(kindSelect(param), ...(hasOptions(param) && !options.length ? [] : [addStop(param, poses)]));
      head.append(value);
      row.append(head);
      if (making && hasOptions(param)) row.append(optionsInput(param, options));
      if (making && state.selection.includes(param.id)) row.append(aboutRow(param));
      if (making && param.kind === 'lipsync') row.append(mouthNote(param));
      if (hasOptions(param) && !options.length) return row;
      if (param.kind === 'pad') {
        row.append(padControl(param), ...(making ? [stopsRow(param)] : []));
        return row;
      }
      /** @type {HTMLInputElement | HTMLSelectElement} */
      let control;
      if (hasOptions(param)) {
        control = document.createElement('select');
        for (const option of options) control.add(new Option(option, option));
        control.addEventListener('change', () => moveParam(param.id, control.value, true));
      } else {
        const input = document.createElement('input');
        input.type = 'range';
        const [min, max] = rangeOf(param);
        input.min = String(Math.min(min, max));
        input.max = String(Math.max(min, max));
        input.step = String(Math.abs(max - min) / 100 || 0.01);
        input.addEventListener('input', () => moveParam(param.id, Number(input.value)));
        // Let go where it began: no change comes, and the drag ends without a key.
        input.addEventListener('pointerup', () => queueMicrotask(cancelScrub));
        input.addEventListener('change', () => moveParam(param.id, Number(input.value), true));
        input.addEventListener('dblclick', () => moveParam(param.id, undefined, true));
        input.title = 'Drag to blend its poses (in an open clip: to key it); double click: back to its rest';
        control = input;
      }
      control.className = 'param-control';
      control.setAttribute('aria-label', param.id);
      row.append(control, ...(making ? [stopsRow(param)] : []));
      return row;
    }),
  );
}

/**
 * A pad: a square with its 3 × 3 grid (each place says its poses) and a point to drag, as a joystick. Double click:
 * back to the center.
 * @param {DocObject} param @returns {HTMLElement}
 */
function padControl(param) {
  const pad = document.createElement('div');
  pad.className = 'pad';
  pad.title = 'Drag the point to blend the poses around it (in an open clip: to key it); double click: back to the center';
  pad.setAttribute('role', 'slider');
  pad.setAttribute('aria-label', param.id);
  for (const [name, [x, y]] of Object.entries(PAD_CELLS)) {
    const cell = document.createElement('span');
    cell.className = 'pad-cell';
    cell.style.left = `${((x + 1) / 2) * 100}%`;
    cell.style.top = `${((1 - y) / 2) * 100}%`;
    const poses = stopsOf(param).filter((s) => s.at === name && s.pose).map((s) => s.pose);
    cell.textContent = poses.join(', ');
    cell.title = `${name}: ${poses.join(', ') || 'the setup'}`;
    cell.classList.toggle('empty', !poses.length);
    pad.append(cell);
  }
  const dot = document.createElement('span');
  dot.className = 'pad-dot';
  pad.append(dot);
  /** @type {{ x: number, y: number } | null} the point while dragging */
  let last = null;
  /** @param {PointerEvent} e */
  const moveTo = (e) => {
    const box = pad.getBoundingClientRect();
    /** @param {number} n */
    const axis = (n) => Math.round(Math.min(1, Math.max(-1, n)) * 100) / 100;
    last = { x: axis(((e.clientX - box.left) / box.width) * 2 - 1), y: axis(1 - ((e.clientY - box.top) / box.height) * 2) };
    moveParam(param.id, last);
  };
  pad.addEventListener('pointerup', (e) => {
    if (last && pad.hasPointerCapture(e.pointerId)) moveParam(param.id, last, true);
    last = null;
  });
  pad.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    pad.setPointerCapture(e.pointerId);
    moveTo(e);
  });
  pad.addEventListener('pointercancel', () => {
    last = null;
    cancelScrub();
  });
  pad.addEventListener('pointermove', (e) => {
    if (pad.hasPointerCapture(e.pointerId)) moveTo(e);
  });
  pad.addEventListener('dblclick', () => moveParam(param.id, undefined, true));
  return pad;
}

/** The kinds a param can be, as the row says them . */
const KINDS = [
  ['number', 'Fader', 'A fader: the poses blend as it slides'],
  ['pad', 'Pad', 'A joystick over a 3 × 3 grid of poses'],
  ['enum', 'Options', 'One of some names (neutral, happy, sad): each shows its poses'],
  ['lipsync', 'Lipsync', 'The mouth: what the character says moves it (one per character)'],
];

/** The row's choice of kind. Another kind takes the stops that no longer fit away (undo brings them back). @param {DocObject} param */
function kindSelect(param) {
  const select = document.createElement('select');
  select.className = 'param-kind';
  select.title = `What kind of control ${param.id} is`;
  select.setAttribute('aria-label', select.title);
  for (const [kind, label, title] of KINDS) {
    const option = new Option(label, kind);
    option.title = title;
    const mouth = kind === 'lipsync' && state.document ? lipsyncOf(state.document) : undefined;
    if (mouth && mouth.id !== param.id) {
      option.disabled = true;
      option.title = `${mouth.id} is the lipsync already`;
    }
    select.add(option);
  }
  select.value = String(param.kind ?? 'number');
  select.addEventListener('change', () => {
    setParam(param.id, undefined);
    void run([{ op: 'set', target: param.id, props: select.value === 'lipsync' ? lipsyncProps(param) : { kind: select.value } }], { note: `${param.id}: ${select.value}` });
  });
  return select;
}

/**
 * What goes after a clip's or a param's name: ⚠ when it has no description.
 * @param {DocObject} o @param {string} where how to write the description
 */
function badges(o, where) {
  /** @type {HTMLElement[]} */
  const out = [];
  if (undescribed(o)) {
    const bare = document.createElement('span');
    bare.className = 'bare';
    bare.textContent = '⚠';
    bare.title = `No description: the app’s AI reads it to choose, and gets a generic one now. ${where}`;
    out.push(bare);
  }
  return out;
}

/** The picked param's description. @param {DocObject} param */
function aboutRow(param) {
  const line = document.createElement('div');
  line.className = 'param-about';
  const input = document.createElement('input');
  input.type = 'text';
  input.value = typeof param.description === 'string' ? param.description : '';
  input.placeholder = 'What it controls (for the app’s AI)';
  input.title = 'What it controls, in a few words (0 serious, 100 laughing out loud): the app’s AI reads it to choose';
  input.setAttribute('aria-label', `${param.id}'s description`);
  input.addEventListener('change', () => void run([{ op: 'set', target: param.id, props: { description: input.value } }], { note: `${param.id} description` }));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    e.stopPropagation();
  });
  line.append(input);
  return line;
}

/** Under a lipsync: which letters have a mouth, which borrow one and which have none. @param {DocObject} param */
function mouthNote(param) {
  const note = document.createElement('p');
  note.className = 'params-note';
  note.textContent = mouthLine(param);
  note.title = 'Name each option with the letters it is for: ei is one mouth for e and i. The first option is the mouth in silence. A letter with no shape leaves the mouth as it was.';
  return note;
}

/** An enum's options, typed with commas. @param {DocObject} param @param {string[]} options */
function optionsInput(param, options) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'param-options';
  input.value = options.join(', ');
  input.placeholder = 'Its options: rest, a, o';
  input.title = 'Its options, with commas (lowercase letters, digits and _); Enter saves them';
  input.setAttribute('aria-label', `${param.id}'s options`);
  const save = () => {
    const next = input.value.split(',').map((s) => s.trim()).filter(Boolean);
    if (next.join(',') === options.join(',')) return;
    setParam(param.id, undefined);
    void run([{ op: 'set', target: param.id, props: { options: next } }], { note: `${param.id}: options ${next.join(', ')}` });
  };
  input.addEventListener('change', save);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    e.stopPropagation();
  });
  return input;
}

/** Saves a param's stops. @param {DocObject} param @param {import('../core/pose.js').Stop[]} stops @param {string} note */
const saveStops = (param, stops, note) => void run([{ op: 'set', target: param.id, props: { stops } }], { note });

/**
 * Under a number param's fader, each pose at its stop (a click opens it, × takes it out; the setup is a faint tick);
 * under an enum, each option with its poses.
 * @param {DocObject} param @returns {HTMLElement}
 */
function stopsRow(param) {
  const line = document.createElement('div');
  const stops = stopsOf(param);
  const enumParam = hasOptions(param) || param.kind === 'pad';
  line.className = `param-stops${enumParam ? ' enum' : ''}`;
  if (!stops.length) {
    line.classList.add('empty');
    line.textContent = param.kind === 'pad' ? 'No poses yet: move the point near a place of the grid, then + Pose' : enumParam ? 'No poses yet: pick an option above, then + Pose' : 'No poses yet: move the slider, then + Pose';
    return line;
  }
  const [min, max] = rangeOf(param);
  const span = max - min || 1;
  for (const stop of stops) {
    const chip = document.createElement('span');
    chip.className = `stop${stop.pose ? '' : ' setup'}`;
    if (!enumParam && typeof stop.at === 'number') {
      const f = Math.min(1, Math.max(0, (stop.at - min) / span));
      chip.style.left = `${f * 100}%`;
      chip.classList.add(f < 0.2 ? 'start' : f > 0.8 ? 'end' : 'mid');
    }
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = `${enumParam ? `${stop.at}: ` : ''}${stop.pose ?? 'setup'}`;
    label.title = stop.pose ? `${stop.pose} at ${atText(stop.at)}: click to open it and edit it (at its end)` : `The setup at ${atText(stop.at)}`;
    if (stop.pose) {
      const pose = stop.pose;
      label.addEventListener('click', () => {
        const cell = param.kind === 'pad' ? PAD_CELLS[String(stop.at)] : undefined;
        setParam(param.id, cell ? { x: cell[0], y: cell[1] } : stop.at);
        openClip(pose);
      });
    }
    const out = document.createElement('button');
    out.type = 'button';
    out.className = 'out';
    out.title = `Take ${stop.pose ?? 'the setup'} out of ${param.id} (the pose stays)`;
    out.setAttribute('aria-label', out.title);
    out.textContent = '×';
    out.addEventListener('click', () => saveStops(param, stops.filter((s) => s !== stop), `${param.id}: take ${stop.pose ?? 'the setup'} out`));
    chip.append(label, out);
    line.append(chip);
  }
  return line;
}

/**
 * «+ Pose», next to the kind on the row's head: puts a pose made before (Poses, +) at the param's value now, the slider's or the enum's option (moved
 * there if it was at another value).
 * @param {DocObject} param @param {DocObject[]} poses @returns {HTMLSelectElement}
 */
function addStop(param, poses) {
  const add = document.createElement('select');
  add.className = 'param-connect';
  add.title = poses.length ? `Put a pose where ${param.id} is now` : 'Make a pose first (Poses, +)';
  add.setAttribute('aria-label', `Put a pose on ${param.id}`);
  add.add(new Option('+ Pose', ''));
  for (const p of poses) add.add(new Option(p.id, p.id));
  add.disabled = !poses.length;
  add.addEventListener('change', () => {
    const pose = add.value;
    add.value = '';
    if (!pose) return;
    const at = stopAt(param, shownParam(param));
    saveStops(param, withStop(param, at, pose), `${param.id}: ${pose} at ${atText(at)}`);
  });
  return add;
}

/** The param picked (its name clicked), which 🗑 deletes. */
function pickedParam() {
  const doc = state.document;
  return doc ? state.selection.find((id) => findObject(doc, id)?.type === 'param') : undefined;
}

export function setupPuppetPanels() {
  document.getElementById('clip-new')?.addEventListener('click', () => void newPuppetClip('puppet'));
  document.getElementById('pose-new')?.addEventListener('click', () => void newPuppetClip('pose'));
  for (const [button, what] of [['clip-delete', 'clip'], ['pose-delete', 'pose']]) {
    document.getElementById(button)?.addEventListener('click', () => {
      const id = state.clip;
      if (!id) return;
      openClip(null);
      void run([{ op: 'delete', target: id }], { note: `Delete ${what} ${id}` });
    });
  }
  for (const item of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#param-menu [data-new]'))) {
    item.addEventListener('click', () => {
      const doc = state.document;
      if (!doc) return;
      const kind = item.dataset.new;
      const id = freeId(doc, kind === 'lipsync' ? 'lipsync' : 'param_1');
      void run([{ op: 'create', type: 'param', id, props: kind === 'lipsync' ? lipsyncProps(undefined) : { kind } }], { note: `New param ${id}` });
    });
  }
  document.getElementById('params-reset')?.addEventListener('click', () => resetParams());
  for (const tab of viewTabs()) {
    tab.addEventListener('click', () => {
      const live = tab.dataset.view === 'live';
      if (live === state.live) return;
      setLive(live);
      if (state.live) runLive();
    });
  }
  setupScriptView(runLive);
  setupLiveEars();
  setupVoicePanel();
  setupPersonalityPanel();
  document.getElementById('live-stop')?.addEventListener('click', () => liveStopAll());
  document.getElementById('param-delete')?.addEventListener('click', () => {
    const id = pickedParam();
    if (id) void run([{ op: 'delete', target: id }], { note: `Delete param ${id}` });
  });
}
