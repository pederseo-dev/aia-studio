// The Export panel, under the Inspector: what is selected (nothing: the whole document) as a file. PNG at a scale,
// SVG, HTML (a page that plays the whole document) or the raw JSON of the objects. The server makes the file
// (POST /api/documents/<id>/export, server/export.js), the same as `aia export`, so the person and the AI get the
// same pixels. The choices are kept per person in the browser.

import { api } from './api.js';
import { state } from './state.js';

/**
 * @typedef {{ format: 'png' | 'svg' | 'html' | 'json', scale: number, background: boolean, around: boolean, resolved: boolean }} ExportChoices
 */

const KEY = 'aia.export';
const SCALES = [0.5, 1, 2, 3, 4];
const FORMATS = /** @type {const} */ ([
  ['png', 'PNG', 'An image of the drawing, at the scale chosen'],
  ['svg', 'SVG', 'The drawing as vector graphics'],
  ['html', 'HTML', 'One web page that plays the whole document, with nothing else to load'],
  ['json', 'JSON', 'The objects as they are saved, with what is inside them'],
]);

/** @returns {ExportChoices} */
function loadChoices() {
  /** @type {ExportChoices} */
  const fallback = { format: 'png', scale: 1, background: true, around: false, resolved: false };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...fallback, ...saved };
  } catch {
    return fallback;
  }
}

const choices = loadChoices();

function keep() {
  try {
    localStorage.setItem(KEY, JSON.stringify(choices));
  } catch {
    // Not kept: the defaults come back next time.
  }
}

/** @param {string} label @param {string} help @param {...HTMLElement} controls */
function row(label, help, ...controls) {
  const line = document.createElement('div');
  line.className = 'prop';
  line.title = help;
  const name = document.createElement('span');
  name.className = 'prop-name';
  name.textContent = label;
  const box = document.createElement('div');
  box.className = 'controls';
  box.append(...controls);
  line.append(name, box);
  return line;
}

/** @param {boolean} checked @param {string} label @param {(on: boolean) => void} onChange */
function checkbox(checked, label, onChange) {
  const wrap = document.createElement('label');
  wrap.className = 'check';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = checked;
  box.addEventListener('change', () => onChange(box.checked));
  wrap.append(box, ` ${label}`);
  return wrap;
}

/** @param {string} text @param {string} help @param {() => void} onClick */
function button(text, help, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'small';
  b.textContent = text;
  b.title = help;
  b.addEventListener('click', onClick);
  return b;
}

/** Copies text; where the clipboard API is refused, by selecting it and the old copy command. @param {string} text */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    const done = document.execCommand('copy');
    area.remove();
    return done;
  }
}

/** Saves a file the browser was given (Electron asks where). @param {Blob} blob @param {string} name */
function saveFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const panel = /** @type {HTMLElement} */ (document.getElementById('export'));
const title = /** @type {HTMLElement} */ (document.getElementById('export-title'));

/** What the panel was last built for, so a change elsewhere in the document does not rebuild it. */
let builtFor = '';

/** The Export panel, for what is selected (built again only when that changes). */
export function renderExport() {
  const docId = state.active;
  const ids = docId && state.document ? [...state.selection] : [];
  const key = JSON.stringify([docId, ids]);
  if (key === builtFor) return;
  builtFor = key;
  if (!docId) {
    title.textContent = '';
    panel.replaceChildren();
    return;
  }
  title.textContent = !ids.length ? 'Document' : ids.length === 1 ? ids[0] : `${ids.length} selected`;

  const build = () => {
    const whole = !ids.length;
    // HTML plays the whole document only.
    const format = !whole && choices.format === 'html' ? 'png' : choices.format;
    const what = document.createElement('p');
    what.className = 'type-help';
    what.textContent = whole
      ? 'The whole document. Select parts or a layer to export only them. aia export does the same.'
      : `${ids.join(', ')}, framed around ${ids.length === 1 ? 'it' : 'them'}. aia export does the same.`;

    const pick = document.createElement('select');
    pick.setAttribute('aria-label', 'Format');
    for (const [value, label, help] of FORMATS) {
      if (value === 'html' && !whole) continue;
      const option = new Option(label, value, false, value === format);
      option.title = help;
      pick.append(option);
    }
    pick.addEventListener('change', () => {
      choices.format = /** @type {ExportChoices['format']} */ (pick.value);
      keep();
      build();
    });
    const rows = [what, row('Format', FORMATS.find((f) => f[0] === format)?.[2] ?? '', pick)];

    if (format === 'png') {
      const scale = document.createElement('select');
      scale.setAttribute('aria-label', 'Scale');
      for (const s of SCALES) scale.append(new Option(`${s}×`, String(s), false, s === choices.scale));
      scale.addEventListener('change', () => {
        choices.scale = Number(scale.value);
        keep();
      });
      rows.push(row('Scale', 'Pixels per unit of the artboard: 2× makes an image twice as wide, sharper', scale));
    }
    if (format === 'png' || format === 'svg') {
      rows.push(
        row('Background', 'With the document’s background, or clear around the drawing', checkbox(choices.background, 'Document’s', (on) => ((choices.background = on), keep()))),
      );
      if (!whole) {
        rows.push(
          row('Around', 'Only what is selected, or everything drawn in its frame', checkbox(choices.around, 'Include what is around', (on) => ((choices.around = on), keep()))),
        );
      }
    }
    if (format === 'json') {
      rows.push(row('Points', 'Shared points with the x, y of the point they share', checkbox(choices.resolved, 'Resolved', (on) => ((choices.resolved = on), keep()))));
    }

    const status = document.createElement('span');
    status.className = 'export-status';
    const body = () => ({ format, ids, scale: choices.scale, background: choices.background, around: choices.around, resolved: choices.resolved });
    const actions = [
      button('Export', 'Save the file', async () => {
        if (!docId) return;
        status.textContent = '…';
        try {
          const { blob, name } = await api.exportFile(docId, body());
          saveFile(blob, name);
          status.textContent = name;
        } catch (e) {
          status.textContent = e.message;
        }
      }),
    ];
    if (format === 'json') {
      actions.push(
        button('Copy', 'Copy the JSON, to paste it elsewhere (an AI chat, a file)', async () => {
          if (!docId) return;
          try {
            const { blob } = await api.exportFile(docId, body());
            status.textContent = (await copyText(await blob.text())) ? 'Copied' : 'Could not copy';
          } catch (e) {
            status.textContent = e.message;
          }
        }),
      );
    }
    rows.push(row('', '', ...actions, status));
    panel.replaceChildren(...rows);
  };
  build();
}
