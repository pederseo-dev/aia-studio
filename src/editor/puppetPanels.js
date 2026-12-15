// Puppet's panels on the right (decisions 14 and 15), as v1's: Clips (the puppet clips an app or its AI plays live; a
// click opens one in the timeline, ▶ plays it), Poses (still shapes params blend: usage "pose"; each row says which
// params show it) and Parameters (each param a fader with its poses at their stops, or an enum's options; the values
// are only the view's, never saved).

import { findObject } from '../core/document.js';
import { withStop } from '../core/clips.js';
import { freeId, renameInline } from './rename.js';
import { isPose, isScene, restOf, stopsOf } from '../core/pose.js';
import { icon } from './icons.js';
import { newPuppetClip, openClip, resetParams, run, select, setParam, state } from './state.js';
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

/** A stop's value, for a label. @param {number | string} at */
const atText = (at) => (typeof at === 'number' ? short(at) : at);

/** Where the params show a pose, for its row: "← head_turn 1, mood 0". @param {DocObject[]} params @param {string} pose */
function stopsText(params, pose) {
  const where = params.flatMap((p) => stopsOf(p).filter((s) => s.pose === pose).map((s) => `${p.id} ${atText(s.at)}`));
  return where.length ? `← ${where.join(', ')}` : '';
}

/** @type {string} what the lists were last built from */
let builtFrom = '';

/** @param {boolean} [force] */
export function renderPuppetPanels(force = false) {
  const doc = state.document;
  if (state.mode !== 'puppet' || !doc) {
    builtFrom = '';
    return;
  }
  const clips = doc.objects.filter((o) => o.type === 'clip' && !isScene(o));
  const params = doc.objects.filter((o) => o.type === 'param');
  const key = JSON.stringify([state.active, clips, params, state.clip, state.playing, state.selection]);
  if (key !== builtFrom || force) {
    builtFrom = key;
    buildClips(clipList, clips.filter((c) => !isPose(c)), false, params);
    buildClips(poseList, clips.filter(isPose), true, params);
    buildParams(params, clips.filter(isPose));
  }
  const open = state.clip ? findObject(doc, state.clip) : undefined;
  (/** @type {HTMLButtonElement} */ (document.getElementById('clip-delete'))).disabled = !open || isPose(open);
  (/** @type {HTMLButtonElement} */ (document.getElementById('pose-delete'))).disabled = !open || !isPose(open);
  // The values move without rebuilding, so a slider being dragged stays under the pointer.
  for (const row of paramList.querySelectorAll('[data-param]')) {
    const id = /** @type {HTMLElement} */ (row).dataset.param ?? '';
    const param = findObject(doc, id);
    if (!param) continue;
    const value = state.params[id] ?? restOf(param);
    const control = /** @type {HTMLInputElement | HTMLSelectElement | null} */ (row.querySelector('.param-control'));
    if (control && document.activeElement !== control) control.value = String(value);
    const shown = row.querySelector('.param-value');
    if (shown) shown.textContent = typeof value === 'number' ? short(value) : String(value ?? '—');
    row.classList.toggle('moved', id in state.params);
    const add = /** @type {HTMLSelectElement | null} */ (row.querySelector('.param-connect'));
    if (add?.options[0] && !add.disabled) add.options[0].text = `+ Pose at ${typeof value === 'number' ? short(value) : String(value ?? '—')}…`;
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
      li.className = `list-row${open ? ' selected' : ''}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(open));
      const about = typeof clip.description === 'string' && clip.description ? `${clip.description}\n` : '';
      li.title = `${about}${open ? 'Click to close it (back to the parameters’ blend)' : 'Click to edit it in the timeline'}; double click to rename`;
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = clip.id;
      const driver = document.createElement('span');
      driver.className = 'driver';
      driver.textContent = poses ? stopsText(params, clip.id) || 'no param yet' : '';
      li.insertAdjacentHTML('afterbegin', `<span class="kind">${icon(poses ? 'pose' : 'clip')}</span>`);
      li.append(name, driver);
      if (!poses) {
        const meta = document.createElement('span');
        meta.className = 'meta';
        meta.textContent = `${short(Number(clip.duration ?? 1))} s · ${clip.loop ?? 'once'}`;
        const play = document.createElement('button');
        play.type = 'button';
        play.className = 'icon small';
        const playing = open && state.playing;
        play.title = playing ? 'Stop' : 'Play the clip';
        play.setAttribute('aria-label', play.title);
        play.innerHTML = icon(playing ? 'pause' : 'play');
        play.addEventListener('click', (event) => {
          event.stopPropagation();
          if (!open) openClip(clip.id);
          togglePlay();
        });
        li.append(meta, play);
      }
      li.addEventListener('click', () => openClip(open ? null : clip.id));
      li.addEventListener('dblclick', () => renameInline(name, clip.id, () => renderPuppetPanels(true)));
      return li;
    }),
  );
}

/** @param {DocObject[]} params @param {DocObject[]} poses */
function buildParams(params, poses) {
  if (!params.length) {
    paramList.innerHTML = '<p class="empty">No parameters yet. + makes one: a control such as head_turn or viseme, a fader whose poses blend as it moves.</p>';
    return;
  }
  paramList.replaceChildren(
    ...params.map((param) => {
      const row = document.createElement('div');
      row.className = `param${state.selection.includes(param.id) ? ' selected' : ''}`;
      row.dataset.param = param.id;
      const head = document.createElement('div');
      head.className = 'param-head';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = param.id;
      name.title = `${typeof param.description === 'string' && param.description ? `${param.description}. ` : ''}Click to pick it (its kind, range, options and rest in the Inspector; in an open clip, its keys); double click to rename`;
      name.classList.add('link');
      name.addEventListener('click', () => select(param.id));
      name.addEventListener('dblclick', () => renameInline(name, param.id, () => renderPuppetPanels(true)));
      const value = document.createElement('span');
      value.className = 'param-value';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'icon small';
      remove.title = `Delete ${param.id} (its poses stay)`;
      remove.setAttribute('aria-label', `Delete ${param.id}`);
      remove.innerHTML = icon('close');
      remove.addEventListener('click', () => void run([{ op: 'delete', target: param.id }], { note: `Delete ${param.id}` }));
      head.append(name, value, remove);
      const options = /** @type {string[]} */ (Array.isArray(param.options) ? param.options : []);
      if (param.kind === 'enum' && !options.length) {
        const note = document.createElement('div');
        note.className = 'param-drives warn';
        note.textContent = 'An enum needs options first: click its name and type them in the Inspector (rest, a, o).';
        row.append(head, note);
        return row;
      }
      /** @type {HTMLInputElement | HTMLSelectElement} */
      let control;
      if (param.kind === 'enum') {
        control = document.createElement('select');
        for (const option of options) control.add(new Option(option, option));
        control.addEventListener('change', () => setParam(param.id, control.value));
      } else {
        const input = document.createElement('input');
        input.type = 'range';
        const [min, max] = [Number(param.min ?? 0), Number(param.max ?? 1)];
        input.min = String(Math.min(min, max));
        input.max = String(Math.max(min, max));
        input.step = String(Math.abs(max - min) / 100 || 0.01);
        input.addEventListener('input', () => setParam(param.id, Number(input.value)));
        input.addEventListener('dblclick', () => setParam(param.id, undefined));
        input.title = 'Drag to blend its poses (only the view: it is not saved); double click: back to its rest';
        control = input;
      }
      control.className = 'param-control';
      control.setAttribute('aria-label', param.id);
      row.append(head, control, stopsRow(param), addStop(param, poses));
      return row;
    }),
  );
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
  const enumParam = param.kind === 'enum';
  line.className = `param-stops${enumParam ? ' enum' : ''}`;
  if (!stops.length) {
    line.classList.add('empty');
    line.textContent = enumParam ? 'No poses yet: pick an option above, then + Pose' : 'No poses yet: move the slider, then + Pose';
    return line;
  }
  const [min, max] = [Number(param.min ?? 0), Number(param.max ?? 1)];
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
        setParam(param.id, stop.at);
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
 * «+ Pose at …»: puts a pose made before (Poses, +) at the param's value now, the slider's or the enum's option (moved
 * there if it was at another value).
 * @param {DocObject} param @param {DocObject[]} poses @returns {HTMLSelectElement}
 */
function addStop(param, poses) {
  const add = document.createElement('select');
  add.className = 'param-connect';
  add.title = `Put a pose at ${param.id}'s value now: move the ${param.kind === 'enum' ? 'option' : 'slider'} first`;
  add.add(new Option(poses.length ? '+ Pose at …' : 'Make a pose first (Poses, +)', ''));
  for (const p of poses) add.add(new Option(p.id, p.id));
  add.disabled = !poses.length;
  add.addEventListener('change', () => {
    const pose = add.value;
    add.value = '';
    if (!pose) return;
    const raw = state.params[param.id] ?? restOf(param);
    const at = param.kind === 'enum' ? String(raw) : Math.round(Number(raw) * 100) / 100;
    saveStops(param, withStop(param, at, pose), `${param.id}: ${pose} at ${atText(at)}`);
  });
  return add;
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
  document.getElementById('param-new')?.addEventListener('click', () => {
    const doc = state.document;
    if (!doc) return;
    const id = freeId(doc, 'param_1');
    void run([{ op: 'create', type: 'param', id }], { note: `New param ${id}` });
  });
  document.getElementById('params-reset')?.addEventListener('click', () => resetParams());
}
