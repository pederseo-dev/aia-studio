// Export: the document, or what is selected, as a file. One view, divided by mode, so nobody has to switch modes
// first: the menu's Export… dialog has a part for each mode, and the Inspector keeps Design's part at its end.
//   Design   the drawing (or what is selected): PNG at a scale, SVG, or the raw JSON of the objects
//   Animate  a scene as a video (MP4, WebM or GIF, made by ffmpeg on the server), or one HTML page that plays it all
//   Puppet   the character for an app: the .aia it loads and the runtime that plays it (an app needs both)
//   Project file  the whole document with its history and pictures, to open in aia-studio again (decision 19)
// The backend makes each file (POST /api/documents/<id>/export, server/export.js; in the web version src/web/api.js),
// the same as `aia export`, so the person and the AI get the same pixels. The web version records only WebM (with
// the background). The choices are kept per person in the browser.

import { api } from './api.js';
import { DEFAULT_FPS, filmSize, frameTimes, scenesOf } from '../core/film.js';
import { onChange, state } from './state.js';

/**
 * @typedef {'png' | 'svg' | 'html' | 'json' | 'aia' | 'runtime' | 'project' | 'mp4' | 'webm' | 'gif'} Format
 * @typedef {import('../core/film.js').VideoFormat} VideoFormat
 * @typedef {{ format: VideoFormat, rates: Record<VideoFormat, number>, scale: number, background: boolean }} VideoChoices
 *   rates: frames a second for each format (a gif has fewer by default, as aia export)
 * @typedef {{ format: Format, scale: number, background: boolean, around: boolean, resolved: boolean, video: VideoChoices }} ExportChoices
 *   format: the drawing's last format (Design); video: Animate's
 */

const KEY = 'aia.export';
const SCALES = [0.5, 1, 2, 3, 4];
/** @type {Record<Format, [string, string]>} */
const FORMATS = {
  png: ['PNG', 'An image of the drawing, at the scale chosen'],
  svg: ['SVG', 'The drawing as vector graphics'],
  json: ['JSON', 'The objects as they are saved, with what is inside them'],
  html: ['HTML', 'One web page that plays the scene over and over, with nothing else to load (its player plays the rest)'],
  aia: ['.aia', 'The file an app loads to have the character live: the whole document as it plays, its pictures inside'],
  runtime: ['Runtime', 'aia-runtime.js: the script that plays a .aia in any web page, with no dependencies (how to use it is at its top)'],
  project: ['Project file', 'The whole document with its history and pictures (.aiaproj), to open again with ☰ → Open project file…'],
  mp4: ['MP4', 'A video that plays everywhere (H.264), with the background'],
  webm: ['WebM', 'A video for the web (VP9) that can be clear around the drawing'],
  gif: ['GIF', 'A looping animation for chats and pages: few colors, bigger files'],
};
/** A video's formats (Animate): the web version records only WebM, with the background (MP4 and GIF need ffmpeg). */
const VIDEO = /** @type {VideoFormat[]} */ (api.web ? ['webm'] : ['mp4', 'webm', 'gif']);
const RATES = [12, 15, 24, 30, 60];
/** The drawing's formats (Design), picked in a list with their options. */
const DRAWING = /** @type {Format[]} */ (['png', 'svg', 'json']);

/** @returns {ExportChoices} */
function loadChoices() {
  /** @type {ExportChoices} */
  const fallback = { format: 'png', scale: 1, background: true, around: false, resolved: false, video: { format: VIDEO[0], rates: { ...DEFAULT_FPS }, scale: 1, background: true } };
  try {
    // What was kept, each value checked: one that is not a choice here (an older or edited one) is the default.
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
    /** @param {unknown} v @param {unknown[]} allowed @param {any} other */
    const pick = (v, allowed, other) => (allowed.includes(v) ? v : other);
    const yes = (/** @type {unknown} */ v, /** @type {boolean} */ other) => (typeof v === 'boolean' ? v : other);
    const video = saved.video ?? {};
    return {
      format: pick(saved.format, DRAWING, 'png'),
      scale: pick(saved.scale, SCALES, 1),
      background: yes(saved.background, true),
      around: yes(saved.around, false),
      resolved: yes(saved.resolved, false),
      video: {
        format: pick(video.format, VIDEO, VIDEO[0]),
        rates: /** @type {Record<VideoFormat, number>} */ (Object.fromEntries(Object.entries(DEFAULT_FPS).map(([f, rate]) => [f, pick(video.rates?.[f], RATES, rate)]))),
        scale: pick(video.scale, SCALES, 1),
        background: yes(video.background, true),
      },
    };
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

/**
 * The parts on screen that show the document (the previews, Animate's scene and frames), each with how to show it
 * again: they follow the document as it changes, a moment after the last change. One no longer on screen lets go of
 * what it holds (dispose).
 * @type {Set<{ element: HTMLElement, refresh: () => void, dispose?: () => void }>}
 */
const previews = new Set();
/** @type {unknown} */
let previewedDoc = null;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let previewTimer;
onChange(() => {
  if (state.document === previewedDoc) return;
  previewedDoc = state.document;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    for (const p of previews) {
      if (p.element.isConnected) p.refresh();
      else {
        p.dispose?.();
        previews.delete(p);
      }
    }
  }, 400);
});

/**
 * A preview of the image a PNG or SVG export makes: the server's SVG of it (the same drawing as the PNG), fitted to
 * the box so a small part shows big and sharp, over a checkerboard where it is clear, with the size it will have.
 * @param {string[]} ids @param {Format} format
 */
function preview(ids, format) {
  const box = document.createElement('div');
  box.className = 'export-preview';
  const frame = document.createElement('div');
  frame.className = 'frame';
  const image = document.createElement('img');
  image.alt = 'What the export draws';
  frame.append(image);
  const size = document.createElement('span');
  size.className = 'size';
  box.append(frame, size);
  /** @type {string | null} */
  let url = null;
  let asked = 0;
  const refresh = async () => {
    const docId = state.active;
    if (!docId) return;
    const mine = ++asked;
    try {
      const { blob } = await api.exportFile(docId, { format: 'svg', ids, background: choices.background, around: choices.around });
      if (mine !== asked) return;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob);
      image.onload = () => {
        const [w, h] = [image.naturalWidth, image.naturalHeight];
        size.textContent = format === 'svg' ? `${w} × ${h} units` : `${Math.round(w * choices.scale)} × ${Math.round(h * choices.scale)} px`;
      };
      image.src = url;
      box.classList.remove('failed');
    } catch (e) {
      if (mine !== asked) return;
      box.classList.add('failed');
      size.textContent = /** @type {Error} */ (e).message;
    }
  };
  const dispose = () => {
    asked++;
    if (url) URL.revokeObjectURL(url);
    url = null;
  };
  // What is no longer on screen lets go now, not only at the next change.
  for (const p of previews) {
    if (!p.element.isConnected) {
      p.dispose?.();
      previews.delete(p);
    }
  }
  previews.add({ element: box, refresh, dispose });
  previewedDoc = state.document;
  void refresh();
  return box;
}

/** @param {string} text */
const helpText = (text) => {
  const p = document.createElement('p');
  p.className = 'type-help';
  p.textContent = text;
  return p;
};

/**
 * Saves the active document's file in a format, saying how it went in `status`.
 * @param {Format} format @param {string[]} ids @param {HTMLElement} status @param {string} [clip] the scene (html)
 */
async function save(format, ids, status, clip) {
  const docId = state.active;
  if (!docId) return;
  status.textContent = '…';
  try {
    // Only what the format takes, as aia export (which refuses the rest).
    /** @type {Record<string, unknown>} */
    const options = { format, ids };
    if (format === 'png') options.scale = choices.scale;
    if (format === 'png' || format === 'svg') Object.assign(options, { background: choices.background, around: choices.around });
    if (format === 'json') options.resolved = choices.resolved;
    if (format === 'html' && clip) options.clip = clip;
    const { blob, name } = await api.exportFile(docId, options);
    saveFile(blob, name);
    status.textContent = name;
  } catch (e) {
    status.textContent = /** @type {Error} */ (e).message;
  }
}

/**
 * Design's part: the drawing, or what is selected, as PNG, SVG or JSON, with their options.
 * @param {HTMLElement} box @param {string[]} ids
 */
function drawingControls(box, ids) {
  const build = () => {
    const format = choices.format;
    const what = helpText(
      ids.length
        ? `${ids.join(', ')}, framed around ${ids.length === 1 ? 'it' : 'them'}.`
        : 'The whole drawing. Select parts or a layer to export only them.',
    );
    const pick = document.createElement('select');
    pick.setAttribute('aria-label', 'Format');
    for (const value of DRAWING) {
      const option = new Option(FORMATS[value][0], value, false, value === format);
      option.title = FORMATS[value][1];
      pick.append(option);
    }
    pick.addEventListener('change', () => {
      choices.format = /** @type {Format} */ (pick.value);
      keep();
      build();
    });
    const rows = [what];
    if (format !== 'json') rows.push(preview(ids, format));
    rows.push(row('Format', FORMATS[format][1], pick));
    if (format === 'png') {
      const scale = document.createElement('select');
      scale.setAttribute('aria-label', 'Scale');
      for (const s of SCALES) scale.append(new Option(`${s}×`, String(s), false, s === choices.scale));
      scale.addEventListener('change', () => {
        choices.scale = Number(scale.value);
        keep();
        build();
      });
      rows.push(row('Scale', 'Pixels per unit of the artboard: 2× makes an image twice as wide, sharper', scale));
    }
    if (format === 'png' || format === 'svg') {
      rows.push(row('Background', 'With the document’s background, or clear around the drawing', checkbox(choices.background, 'Document’s', (on) => ((choices.background = on), keep(), build()))));
      if (ids.length) {
        rows.push(row('Around', 'Only what is selected, or everything drawn in its frame', checkbox(choices.around, 'Include what is around', (on) => ((choices.around = on), keep(), build()))));
      }
    }
    if (format === 'json') {
      rows.push(row('Points', 'Shared points with the x, y of the point they share', checkbox(choices.resolved, 'Resolved', (on) => ((choices.resolved = on), keep()))));
    }
    const status = document.createElement('span');
    status.className = 'export-status';
    const actions = [button('Export', 'Save the file', () => void save(format, ids, status))];
    if (format === 'json') {
      actions.push(
        button('Copy', 'Copy the JSON, to paste it elsewhere (an AI chat, a file)', async () => {
          if (!state.active) return;
          try {
            const { blob } = await api.exportFile(state.active, { format, ids, resolved: choices.resolved });
            status.textContent = (await copyText(await blob.text())) ? 'Copied' : 'Could not copy';
          } catch (e) {
            status.textContent = /** @type {Error} */ (e).message;
          }
        }),
      );
    }
    rows.push(row('', '', ...actions, status));
    box.replaceChildren(...rows);
  };
  build();
}

/** The scene last filmed or picked in Export, for the next time it opens. @type {string | null} */
let lastScene = null;

/** What the status says while a scene is filmed: the web version records it as it plays. @param {import('../core/document.js').DocObject} clip */
const filmingText = (clip) => (api.web ? `Recording (${Number(clip.duration ?? 1)} s, as it plays)…` : 'Filming…');

/**
 * Animate's part: a scene as a video, with its options, and the web page that plays it. It follows the document: a
 * scene made, renamed or deleted, or a new length, shows.
 * @param {HTMLElement} box
 */
function videoControls(box) {
  const v = choices.video;
  /** @type {string | null} */
  let picked = state.clip;
  let filming = false;
  const build = () => {
    const doc = state.document;
    if (!doc) return;
    const scenes = scenesOf(doc);
    const page = document.createElement('div');
    fileButtons(page, 'Or one web page that plays the scene over and over, with nothing else to load.', ['html'], () => scene ?? undefined);
    // The scene open in the timeline, or the last one picked, or the first.
    const scene = [picked, lastScene].find((id) => id && scenes.some((o) => o.id === id)) ?? scenes[0]?.id ?? null;
    if (!scene) {
      box.replaceChildren(helpText('No scene to film yet: make one in Animate’s timeline.'), page);
      return;
    }
    /** @param {string} label @param {Array<[string, string]>} options @param {string} value @param {(value: string) => void} set */
    const select = (label, options, value, set) => {
      const pick = document.createElement('select');
      pick.setAttribute('aria-label', label);
      for (const [text, val] of options) pick.append(new Option(text, val, false, val === value));
      pick.addEventListener('change', () => {
        set(pick.value);
        keep();
        build();
      });
      return pick;
    };
    const clip = /** @type {import('../core/document.js').DocObject} */ (scenes.find((o) => o.id === scene));
    const fps = v.rates[v.format];
    const { width, height } = filmSize(doc, v.scale);
    const rows = [
      row('Scene', 'The scene to film, from its start to its end (a loop once round, a pingpong there and back)', select('Scene', scenes.map((o) => [o.id, o.id]), scene, (value) => (picked = lastScene = value))),
      row('Format', FORMATS[v.format][1], select('Format', VIDEO.map((f) => [FORMATS[f][0], f]), v.format, (value) => (v.format = /** @type {VideoFormat} */ (value)))),
      row('Frame rate', 'Frames a second: more is smoother and bigger', select('Frame rate', RATES.map((r) => [`${r} fps`, String(r)]), String(fps), (value) => (v.rates[v.format] = Number(value)))),
      row('Scale', 'Pixels per unit of the artboard', select('Scale', SCALES.map((x) => [`${x}×`, String(x)]), String(v.scale), (value) => (v.scale = Number(value)))),
    ];
    if (api.web) rows.push(helpText('MP4, GIF and a WebM clear around the drawing are made by the desktop app (Desktop app, at the top right).'));
    else if (v.format !== 'mp4') rows.push(row('Background', 'With the document’s background, or clear around the drawing', checkbox(v.background, 'Document’s', (on) => ((v.background = on), keep()))));
    const status = document.createElement('span');
    status.className = 'export-status';
    status.textContent = filming ? filmingText(clip) : `${Number(clip.duration ?? 1)} s · ${frameTimes(clip, fps).length} frames · ${width} × ${height} px`;
    const go = button('Export', 'Film the scene and save the video', async () => {
      if (!state.active) return;
      filming = true;
      go.disabled = true;
      status.textContent = filmingText(clip);
      try {
        const { blob, name } = await api.exportFile(state.active, { format: v.format, clip: scene, fps, scale: v.scale, background: api.web || v.format === 'mp4' || v.background });
        lastScene = scene;
        saveFile(blob, name);
        status.textContent = name;
      } catch (e) {
        status.textContent = /** @type {Error} */ (e).message;
      } finally {
        filming = false;
        go.disabled = false;
      }
    });
    go.disabled = filming;
    rows.push(row('', '', go, status));
    box.replaceChildren(...rows, page);
  };
  previews.add({ element: box, refresh: () => !filming && build() });
  build();
}

/**
 * A part whose files take the whole document and no options: one button for each.
 * @param {HTMLElement} box @param {string} about @param {Format[]} formats
 * @param {() => string | undefined} [clip] the scene the file plays (html)
 */
function fileButtons(box, about, formats, clip) {
  const status = document.createElement('span');
  status.className = 'export-status';
  const buttons = formats.map((f) => button(FORMATS[f][0], FORMATS[f][1], () => void save(f, [], status, clip?.())));
  box.replaceChildren(helpText(about), row('', '', ...buttons, status));
}

/** What is selected that can be exported: what is drawn (not clips or params). */
const selectedDrawn = () =>
  state.selection.filter((id) => {
    const type = state.document?.objects.find((o) => o.id === id)?.type;
    return type !== undefined && type !== 'clip' && type !== 'param';
  });

/** @param {string} text @param {string} help */
function heading(text, help) {
  const h = document.createElement('h3');
  h.className = 'section';
  h.textContent = text;
  h.title = help;
  return h;
}

/**
 * Design's part at the end of the Inspector, for what is selected: a heading as the Inspector's other sections (a
 * line above it, its title in the accent color) and the choices under it.
 * @returns {HTMLElement}
 */
export function exportSection() {
  const section = document.createElement('div');
  section.className = 'export-section';
  const box = document.createElement('div');
  section.append(heading('Export', 'The drawing or what is selected as a file. Everything to export, by mode: ☰ → Export…'), box);
  drawingControls(box, selectedDrawn());
  return section;
}

/** The menu's Export… dialog: one view with a part for each mode, the one you are in marked. */
export function openExportDialog() {
  if (!state.document) return;
  const dialog = /** @type {HTMLDialogElement} */ (document.getElementById('export-dialog'));
  const body = /** @type {HTMLElement} */ (dialog.querySelector('.export-section'));
  const parts = [
    { mode: 'design', title: 'Design', about: 'An image of the drawing' },
    { mode: 'animate', title: 'Animate', about: 'A scene as a video' },
    { mode: 'puppet', title: 'Puppet', about: 'The character for an app' },
    { mode: 'project', title: 'Project file', about: 'To keep or move this document' },
  ].map(({ mode, title, about }) => {
    const box = document.createElement('div');
    box.className = 'export-body';
    if (mode === 'design') drawingControls(box, selectedDrawn());
    else if (mode === 'animate') videoControls(box);
    else if (mode === 'project') {
      const where = api.web ? ' Documents here live in this browser, and clearing its data deletes them: keep a copy.' : '';
      fileButtons(box, `The whole document with its history and pictures, to open again with ☰ → Open project file…, here, in the web version or in the desktop app.${where}`, ['project']);
    } else fileButtons(box, 'An app needs both files: the .aia (the character, its pictures inside) and Runtime (aia-runtime.js, which plays it: play, stop, set, manifest).', ['aia', 'runtime']);
    const head = document.createElement('header');
    const name = heading(title, about);
    const sub = document.createElement('span');
    sub.className = 'about';
    sub.textContent = about;
    head.append(name, sub);
    if (mode === state.mode) {
      const here = document.createElement('span');
      here.className = 'here';
      here.textContent = 'This mode';
      head.append(here);
    }
    const part = document.createElement('section');
    part.className = `export-part${mode === state.mode ? ' current' : ''}`;
    part.append(head, box);
    return part;
  });
  body.replaceChildren(...parts);
  dialog.showModal();
}
