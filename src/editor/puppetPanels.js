// Puppet's panels on the right (decision 14), as v1's: Clips (the puppet clips an app or its AI plays live, and the
// poses a param scrubs; a click opens one in the timeline, ▶ plays it) and Parameters (each param's slider, which
// scrubs the clips it drives; the values are only the view's, never saved).

import { findObject } from '../core/document.js';
import { freeId, renameInline } from './rename.js';
import { isScene, restOf } from '../core/pose.js';
import { icon } from './icons.js';
import { newPuppetClip, openClip, resetParams, run, select, setParam, state } from './state.js';
import { togglePlay } from './timeline.js';

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/document.js').DocObject} DocObject
 */

const clipList = /** @type {HTMLElement} */ (document.getElementById('clip-list'));
const paramList = /** @type {HTMLElement} */ (document.getElementById('param-list'));

/** @param {number} n */
const short = (n) => String(Math.round(n * 100) / 100 || 0);

/** The driver of a clip, for its row: "← head_turn 0…1" or "← mouth = o". @param {DocObject} clip */
function driverText(clip) {
  const driver = /** @type {{ param: string, from?: number, to?: number, equals?: string } | undefined} */ (clip.driver);
  if (!driver) return '';
  return driver.equals !== undefined ? `← ${driver.param} = ${driver.equals}` : `← ${driver.param} ${short(driver.from ?? 0)}…${short(driver.to ?? 1)}`;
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
    buildClips(clips);
    buildParams(params, clips);
  }
  (/** @type {HTMLButtonElement} */ (document.getElementById('clip-delete'))).disabled = !state.clip;
  // The values move without rebuilding, so a slider being dragged stays under the pointer.
  for (const row of paramList.querySelectorAll('[data-param]')) {
    const id = /** @type {HTMLElement} */ (row).dataset.param ?? '';
    const param = findObject(doc, id);
    if (!param) continue;
    const value = state.params[id] ?? restOf(param);
    const control = /** @type {HTMLInputElement | HTMLSelectElement | null} */ (row.querySelector('.param-control'));
    if (control && document.activeElement !== control) control.value = String(value);
    const shown = row.querySelector('.param-value');
    if (shown) shown.textContent = typeof value === 'number' ? short(value) : String(value);
    row.classList.toggle('moved', id in state.params);
  }
}

/** @param {DocObject[]} clips */
function buildClips(clips) {
  if (!clips.length) {
    clipList.innerHTML = '<li class="empty">No clips yet. + makes one: a short animation an app or its AI plays (wave, blink, idle), or a pose a parameter scrubs.</li>';
    return;
  }
  clipList.replaceChildren(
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
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = `${short(Number(clip.duration ?? 1))} s · ${clip.loop ?? 'once'}`;
      const driver = document.createElement('span');
      driver.className = 'driver';
      driver.textContent = driverText(clip);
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
      li.insertAdjacentHTML('afterbegin', `<span class="kind">${icon('clip')}</span>`);
      li.append(name, driver, meta, play);
      li.addEventListener('click', () => openClip(open ? null : clip.id));
      li.addEventListener('dblclick', () => renameInline(name, clip.id, () => renderPuppetPanels(true)));
      return li;
    }),
  );
}

/** @param {DocObject[]} params @param {DocObject[]} clips */
function buildParams(params, clips) {
  if (!params.length) {
    paramList.innerHTML = '<p class="empty">No parameters yet. + makes one: a control such as head_turn or mouth, whose clips follow its value.</p>';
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
      remove.title = `Delete ${param.id} (the clips it drives stay, and only play)`;
      remove.setAttribute('aria-label', `Delete ${param.id}`);
      remove.innerHTML = icon('close');
      remove.addEventListener('click', () => void run([{ op: 'delete', target: param.id }], { note: `Delete ${param.id}` }));
      head.append(name, value, remove);
      /** @type {HTMLInputElement | HTMLSelectElement} */
      let control;
      if (param.kind === 'enum') {
        control = document.createElement('select');
        for (const option of /** @type {string[]} */ (param.options ?? [])) control.add(new Option(option, option));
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
        input.title = 'Drag to set it (only the view: it is not saved); double click: back to its rest';
        control = input;
      }
      control.className = 'param-control';
      control.setAttribute('aria-label', param.id);
      const drives = clips.filter((c) => /** @type {any} */ (c.driver)?.param === param.id);
      const note = document.createElement('div');
      note.className = 'param-drives';
      note.textContent = drives.length ? `drives ${drives.map((c) => c.id).join(', ')}` : 'drives no clip yet';
      row.append(head, control, note);
      return row;
    }),
  );
}

export function setupPuppetPanels() {
  document.getElementById('clip-new')?.addEventListener('click', () => void newPuppetClip());
  document.getElementById('clip-delete')?.addEventListener('click', () => {
    const id = state.clip;
    if (!id) return;
    openClip(null);
    void run([{ op: 'delete', target: id }], { note: `Delete clip ${id}` });
  });
  document.getElementById('param-new')?.addEventListener('click', () => {
    const doc = state.document;
    if (!doc) return;
    const id = freeId(doc, 'param_1');
    void run([{ op: 'create', type: 'param', id }], { note: `New param ${id}` });
  });
  document.getElementById('params-reset')?.addEventListener('click', () => resetParams());
}
