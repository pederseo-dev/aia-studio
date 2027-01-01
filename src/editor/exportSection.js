// Export: the document, or what is selected, as a file. Nobody has to switch modes first: the menu's Export… dialog
// has a tab for each mode (and the project file), open on the one you are in, and the Inspector keeps Design's part at its end. Each
// part is one list of formats, the options of the one picked, and one Export button.
//   Design   the drawing (or what is selected): PNG at a scale, SVG, or the raw JSON of the objects
//   Animate  a scene as a video (MP4, WebM or GIF, made by ffmpeg on the server), a sprite sheet of some clips for a
//            game (its PNG and JSON in one .zip), or one HTML page that plays it all
//   Puppet   the character for an app: the component (one .js, in a .zip with its guide, and its voice, ears and personality if checked) and its test page; or,
//            the advanced way, the .aia it loads and the runtime that plays it
//   Project file  the whole document with its history and pictures, to open in aia-studio again (decision 19)
// The backend makes each file (POST /api/documents/<id>/export, server/export.js; in the web version src/web/api.js),
// the same as `aia export`, so the person and the AI get the same pixels. The web version records only WebM (with
// the background). The choices are kept per person in the browser.

import { api } from './api.js';
import { drawingsOf, framesNote } from '../core/drawings.js';
import { DEFAULT_FPS, filmSize, frameTimes, scenesOf } from '../core/film.js';
import { SPRITE_FPS, SPRITE_PADDING, spritePlan } from '../core/sprites.js';
import { childrenOf } from '../core/document.js';
import { verticesOf } from '../core/geometry.js';
import { isPose, isScene } from '../core/pose.js';
import { undescribedIn } from '../core/contract.js';
import { EARS_WEIGHT } from '../core/ears.js';
import { PERSONALITY_FILE, personalityOf } from '../core/personality.js';
import { VOICE_WEIGHT, voiceOf } from '../core/voice.js';
import { onChange, state } from './state.js';

/**
 * @typedef {'png' | 'svg' | 'html' | 'json' | 'component' | 'test-page' | 'aia' | 'runtime' | 'project' | 'sprites' | 'mp4' | 'webm' | 'gif'} Format
 * @typedef {import('../core/film.js').VideoFormat} VideoFormat
 * @typedef {{ rates: Record<VideoFormat, number>, scale: number, background: boolean }} VideoChoices
 *   rates: frames a second for each format (a gif has fewer by default, as aia export)
 * @typedef {{ fps: number, scale: number, padding: number, docs: Record<string, SpriteDoc> }} SpriteChoices
 * @typedef {{ clips?: string[], pivot?: string, switches?: Record<string, string>, tint?: string[] }} SpriteDoc
 *   a document's own: the clips checked, the pivot written, the variants picked and what is tinted
 * @typedef {{ format: Format, animate: Format, puppet: Format, scale: number, background: boolean, around: boolean, resolved: boolean, video: VideoChoices, sprites: SpriteChoices }} ExportChoices
 *   format, animate, puppet: each mode's last format (format is Design's); video and sprites: the options of Animate's
 */

const KEY = 'aia.export';
const SCALES = [0.5, 1, 2, 3, 4];
/** @type {Record<Format, [string, string]>} */
const FORMATS = {
  png: ['PNG', 'An image of the drawing, at the scale chosen'],
  svg: ['SVG', 'The drawing as vector graphics'],
  json: ['JSON', 'The objects as they are saved, with what is inside them'],
  html: ['HTML', 'One web page that plays the scene over and over, with nothing else to load (its player plays the rest)'],
  component: ['Component', 'The character for an app, in a .zip: the component, that acts the scripts you try in Live, with a guide for who mounts it (a person or an AI) and a conversation that works'],
  'test-page': ['Test page', 'One web page to try the component before using it: open it with a double click, write a script and act it'],
  aia: ['.aia (advanced)', 'The character as data, for an app with many characters or that loads them: the whole document as it plays, its pictures inside. The app needs the Runtime too'],
  runtime: ['Runtime (advanced)', 'aia-runtime.js: the script that plays a .aia in any web page, with no dependencies (how to use it is at its top)'],
  project: ['Project file', 'The whole document with its history and pictures (.aiaproj), to open again with ☰ → Open project file…'],
  sprites: ['Sprite sheet', 'For a 2D game: every frame of the clips checked in one clear PNG, with a JSON that says where each is (as Aseprite’s)'],
  mp4: ['MP4', 'A video that plays everywhere (H.264), with the background'],
  webm: ['WebM', 'A video for the web (VP9) that can be clear around the drawing'],
  gif: ['GIF', 'A looping animation for chats and pages: few colors, bigger files'],
};
/** A video's formats (Animate): the web version records only WebM, with the background (MP4 and GIF need ffmpeg). */
const VIDEO = /** @type {VideoFormat[]} */ (api.web ? ['webm'] : ['mp4', 'webm', 'gif']);
const RATES = [12, 15, 24, 30, 60];
/** A sprite sheet's frame rates: each frame takes room in the game's memory. */
const SPRITE_RATES = [6, 8, 10, 12, 15, 24, 30];
const PADDINGS = [0, 1, 2, 4, 8];
/** The drawing's formats (Design), picked in a list with their options. */
const DRAWING = /** @type {Format[]} */ (['png', 'svg', 'json']);
/** Animate's formats: a scene as a video, clips as a sprite sheet, a scene as a web page. */
const ANIMATE = /** @type {Format[]} */ ([...VIDEO, 'sprites', 'html']);
/** Puppet's formats: the component first; the last two go together. */
const PUPPET = /** @type {Format[]} */ (['component', 'test-page', 'aia', 'runtime']);

/** @returns {ExportChoices} */
function loadChoices() {
  /** @type {ExportChoices} */
  const fallback = { format: 'png', animate: ANIMATE[0], puppet: PUPPET[0], scale: 1, background: true, around: false, resolved: false, video: { rates: { ...DEFAULT_FPS }, scale: 1, background: true }, sprites: { fps: SPRITE_FPS, scale: 1, padding: SPRITE_PADDING, docs: {} } };
  try {
    // What was kept, each value checked: one that is not a choice here (an older or edited one) is the default.
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
    /** @param {unknown} v @param {unknown[]} allowed @param {any} other */
    const pick = (v, allowed, other) => (allowed.includes(v) ? v : other);
    const yes = (/** @type {unknown} */ v, /** @type {boolean} */ other) => (typeof v === 'boolean' ? v : other);
    const video = saved.video ?? {};
    const sprites = saved.sprites ?? {};
    return {
      format: pick(saved.format, DRAWING, 'png'),
      animate: pick(saved.animate, ANIMATE, ANIMATE[0]),
      puppet: pick(saved.puppet, PUPPET, PUPPET[0]),
      scale: pick(saved.scale, SCALES, 1),
      background: yes(saved.background, true),
      around: yes(saved.around, false),
      resolved: yes(saved.resolved, false),
      video: {
        rates: /** @type {Record<VideoFormat, number>} */ (Object.fromEntries(Object.entries(DEFAULT_FPS).map(([f, rate]) => [f, pick(video.rates?.[f], RATES, rate)]))),
        scale: pick(video.scale, SCALES, 1),
        background: yes(video.background, true),
      },
      sprites: {
        fps: pick(sprites.fps, SPRITE_RATES, SPRITE_FPS),
        scale: pick(sprites.scale, SCALES, 1),
        padding: pick(sprites.padding, PADDINGS, SPRITE_PADDING),
        docs: sprites.docs && typeof sprites.docs === 'object' && !Array.isArray(sprites.docs) ? sprites.docs : {},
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

/** A list to pick one of. @param {string} label @param {Array<[text: string, value: string]>} options @param {string} value @param {(value: string) => void} onPick */
function select(label, options, value, onPick) {
  const pick = document.createElement('select');
  pick.setAttribute('aria-label', label);
  for (const [text, val] of options) pick.append(new Option(text, val, false, val === value));
  pick.addEventListener('change', () => onPick(pick.value));
  return pick;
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
    if (format === 'component' || format === 'test-page') Object.assign(options, takenBy(docId));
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
 * A mode's part: its formats in one list, and under it what the one picked is and its controls. The list waits while
 * a file is being made, so its status is not lost.
 * @param {HTMLElement} box @param {'animate' | 'puppet'} mode @param {Format[]} formats
 * @param {(format: Format, box: HTMLElement, busy: (on: boolean) => void) => void} controls
 */
function formatControls(box, mode, formats, controls) {
  const under = document.createElement('div');
  const list = select('Format', formats.map((f) => [FORMATS[f][0], f]), choices[mode], (value) => {
    choices[mode] = /** @type {Format} */ (value);
    keep();
    show();
  });
  const show = () => {
    const format = choices[mode];
    const body = document.createElement('div');
    under.replaceChildren(helpText(`${FORMATS[format][1]}.`), body);
    controls(format, body, (on) => (list.disabled = on));
  };
  box.append(row('Format', 'The kind of file; its options are under it', list), under);
  show();
}

/**
 * Animate's part: a scene as a video or a web page, or some clips as a sprite sheet.
 * @param {HTMLElement} box
 */
function animateControls(box) {
  // The scene picked holds from one format to another.
  const scene = { picked: state.clip };
  formatControls(box, 'animate', ANIMATE, (format, body, busy) => {
    if (format === 'sprites') spriteControls(body, busy);
    else if (format === 'html') pageControls(body, scene);
    else videoControls(body, /** @type {VideoFormat} */ (format), scene, busy);
  });
}

/**
 * The scene to export (the one picked, the last one, or the first) and the row to pick another.
 * @param {import('../core/document.js').Doc} doc @param {{ picked: string | null }} pick @param {() => void} build
 */
function sceneRow(doc, pick, build) {
  const scenes = scenesOf(doc);
  const clip = [pick.picked, lastScene].map((id) => scenes.find((o) => o.id === id)).find(Boolean) ?? scenes[0] ?? null;
  const line = row(
    'Scene',
    'The scene to export, from its start to its end (a loop once round, a pingpong there and back)',
    select('Scene', scenes.map((o) => [o.id, o.id]), clip?.id ?? '', (value) => ((pick.picked = lastScene = value), build())),
  );
  return { clip, line };
}

/**
 * The web page that plays a scene.
 * @param {HTMLElement} box @param {{ picked: string | null }} pick
 */
function pageControls(box, pick) {
  const build = () => {
    const doc = state.document;
    if (!doc) return;
    const { clip, line } = sceneRow(doc, pick, build);
    box.replaceChildren(...(clip ? [line] : []), exportRow('html', clip?.id));
  };
  previews.add({ element: box, refresh: build });
  build();
}

/**
 * A scene as a video, with its options. It follows the document: a scene made, renamed or deleted, or a new length,
 * shows.
 * @param {HTMLElement} box @param {VideoFormat} format @param {{ picked: string | null }} pick
 * @param {(on: boolean) => void} busy
 */
function videoControls(box, format, pick, busy) {
  const v = choices.video;
  let filming = false;
  const build = () => {
    const doc = state.document;
    if (!doc) return;
    const { clip, line } = sceneRow(doc, pick, build);
    if (!clip) {
      box.replaceChildren(helpText('No scene to film yet: make one in Animate’s timeline.'));
      return;
    }
    const scene = clip.id;
    /** @param {(value: string) => void} set */
    const then = (set) => (/** @type {string} */ value) => (set(value), keep(), build());
    const fps = v.rates[format];
    const { width, height } = filmSize(doc, v.scale);
    const rows = [
      line,
      row('Frame rate', 'Frames a second: more is smoother and bigger', select('Frame rate', RATES.map((r) => [`${r} fps`, String(r)]), String(fps), then((value) => (v.rates[format] = Number(value))))),
      row('Scale', 'Pixels per unit of the artboard', select('Scale', SCALES.map((x) => [`${x}×`, String(x)]), String(v.scale), then((value) => (v.scale = Number(value))))),
    ];
    if (framesNote(doc, fps)) rows.push(helpText(framesNote(doc, fps)));
    if (api.web) rows.push(helpText('MP4, GIF and a WebM clear around the drawing are made by the desktop app (Desktop app, at the top right).'));
    else if (format !== 'mp4') rows.push(row('Background', 'With the document’s background, or clear around the drawing', checkbox(v.background, 'Document’s', (on) => ((v.background = on), keep()))));
    const status = document.createElement('span');
    status.className = 'export-status';
    status.textContent = filming ? filmingText(clip) : `${Number(clip.duration ?? 1)} s · ${frameTimes(clip, fps, drawingsOf(doc)).length} frames · ${width} × ${height} px`;
    const go = button('Export', 'Film the scene and save the video', async () => {
      if (!state.active) return;
      filming = true;
      busy(true);
      go.disabled = true;
      status.textContent = filmingText(clip);
      try {
        const { blob, name } = await api.exportFile(state.active, { format, clip: scene, fps, scale: v.scale, background: api.web || format === 'mp4' || v.background });
        lastScene = scene;
        saveFile(blob, name);
        status.textContent = name;
      } catch (e) {
        status.textContent = /** @type {Error} */ (e).message;
      } finally {
        filming = false;
        busy(false);
        go.disabled = false;
      }
    });
    go.disabled = filming;
    rows.push(row('', '', go, status));
    box.replaceChildren(...rows);
  };
  previews.add({ element: box, refresh: () => !filming && build() });
  build();
}

/**
 * Animate's sprite sheet: the frames of the clips checked in one PNG with its JSON, for a 2D game. The scenes are
 * checked at first; Puppet's clips and poses are there too. What is checked and the pivot are kept for each document.
 * @param {HTMLElement} box @param {(on: boolean) => void} busy
 */
function spriteControls(box, busy) {
  const s = choices.sprites;
  let saving = false;
  const build = () => {
    const [doc, docId] = [state.document, state.active];
    if (!doc || !docId) return;
    const all = doc.objects.filter((o) => o.type === 'clip');
    const kept = s.docs[docId] ?? {};
    const checked = Array.isArray(kept.clips) ? kept.clips : null;
    const clips = all.filter((o) => (checked ? checked.includes(o.id) : isScene(o))).map((o) => o.id);
    const pivot = String(kept.pivot ?? '');
    /** @param {SpriteDoc} change */
    const set = (change) => {
      s.docs[docId] = { ...s.docs[docId], ...change };
      keep();
    };
    // What is no longer in the document is left out.
    const switches = doc.objects.filter((o) => o.type === 'switch');
    const variants = Object.fromEntries(
      Object.entries(kept.switches ?? {}).filter(([id, v]) => switches.some((o) => o.id === id) && childrenOf(doc, id).some((c) => c.id === v)),
    );
    const colorable = doc.objects.filter((o) => o.type !== 'clip' && o.type !== 'param' && o.type !== 'bone').map((o) => o.id);
    const tint = (Array.isArray(kept.tint) ? kept.tint : []).filter((id) => colorable.includes(id));
    const options = () => {
      const at = s.docs[docId]?.pivot;
      return { clips, fps: s.fps, scale: s.scale, padding: s.padding, ...(at ? { pivot: String(at) } : {}), switches: variants, tint };
    };

    /** @param {string} label @param {string} help @param {typeof all} group */
    const list = (label, help, group) =>
      row(label, help, ...group.map((o) => checkbox(clips.includes(o.id), o.id, (on) => (set({ clips: all.filter((c) => (c === o ? on : clips.includes(c.id))).map((c) => c.id) }), build()))));
    const scenes = all.filter(isScene);
    const puppet = all.filter((o) => !isScene(o) && !isPose(o));
    const poses = all.filter(isPose);

    const where = document.createElement('input');
    where.type = 'text';
    where.value = pivot;
    where.placeholder = 'foot_l.sole or 400,560';
    where.setAttribute('aria-label', 'Pivot');
    where.setAttribute('list', 'sprite-pivots');
    // Only what it says changes: a click on Export straight from here must find its button.
    where.addEventListener('change', () => (set({ pivot: where.value.trim() }), tell()));
    const points = document.createElement('datalist');
    points.id = 'sprite-pivots';
    for (const o of doc.objects) if (o.type === 'path') for (const v of verticesOf(o)) if (v.name) points.append(new Option(`${o.id}.${v.name}`));

    const shown = switches.map((o) =>
      select(o.id, [[`${o.id}: as it is`, ''], ...childrenOf(doc, o.id).map((c) => /** @type {[string, string]} */ ([`${o.id}: ${c.id}`, c.id]))], variants[o.id] ?? '', (value) => {
        const { [o.id]: _, ...others } = variants;
        set({ switches: value ? { ...others, [o.id]: value } : others });
        build();
      }),
    );
    const colored = [
      ...tint.map((id) => checkbox(true, id, () => (set({ tint: tint.filter((t) => t !== id) }), build()))),
      select('Tint', [['+ Add…', ''], ...colorable.filter((id) => !tint.includes(id)).map((id) => /** @type {[string, string]} */ ([id, id]))], '', (id) => id && (set({ tint: [...tint, id] }), build())),
    ];

    const status = document.createElement('span');
    status.className = 'export-status';
    const say = (/** @type {string} */ text) => (status.textContent = status.title = text);
    const note = helpText('');
    /** Says the sheet to make, or what is wrong; whether it can be made. */
    const tell = () => {
      const plan = spritePlan(doc, options());
      if ('problem' in plan) {
        say('');
        note.textContent = plan.problem;
      } else {
        say(`${plan.frames.length} ${plan.frames.length === 1 ? 'frame' : 'frames'} of ${plan.width} × ${plan.height} · sheet ${plan.sheet.width} × ${plan.sheet.height} px`);
        const jumps = plan.tags.filter((t) => t.jumps).map((t) => t.name);
        note.textContent = [
          jumps.length ? `The cycle of ${jumps.join(', ')} will jump: a loop has to end as it starts.` : '',
          framesNote(doc, s.fps),
          plan.darkTint ? 'What is tinted is dark, so every color will come out dark: draw it in white or a light gray.' : '',
        ].filter(Boolean).join(' ');
      }
      note.hidden = !note.textContent;
      return !('problem' in plan);
    };
    tell();

    const go = button('Export', 'Save the PNG (the tint one too) and its JSON, in one .zip', async () => {
      if (!tell()) return;
      saving = true;
      busy(true);
      go.disabled = true;
      say('…');
      try {
        const { blob, name } = await api.exportFile(docId, { format: 'sprites', ...options() });
        saveFile(blob, name);
        say(name);
      } catch (e) {
        say(/** @type {Error} */ (e).message);
      } finally {
        saving = false;
        busy(false);
        go.disabled = false;
      }
    });
    go.disabled = saving;
    const then = (/** @type {(value: number) => void} */ change) => (/** @type {string} */ value) => (change(Number(value)), keep(), build());
    box.replaceChildren(
      ...(scenes.length ? [list('Scenes', 'The scenes of Animate that go in the sheet', scenes)] : []),
      ...(puppet.length ? [list('Puppet clips', 'The clips of Puppet that go in the sheet, with the params at rest', puppet)] : []),
      ...(poses.length ? [list('Poses', 'The poses of Puppet that go in the sheet, one frame each', poses)] : []),
      ...(clips.length ? [] : [helpText('No clip checked: the still drawing, as one frame.')]),
      row('Frame rate', 'Frames a second: more is smoother, and more memory in the game', select('Frame rate', SPRITE_RATES.map((r) => [`${r} fps`, String(r)]), String(s.fps), then((v) => (s.fps = v)))),
      row('Scale', 'Pixels per unit of the artboard', select('Scale', SCALES.map((x) => [`${x}×`, String(x)]), String(s.scale), then((v) => (s.scale = v)))),
      row('Padding', 'Clear pixels between the frames and around the sheet', select('Padding', PADDINGS.map((x) => [`${x} px`, String(x)]), String(s.padding), then((v) => (s.padding = v)))),
      row('Pivot', 'What the game puts on the ground: a named point (part.point) or a place on the artboard (x,y). Empty: the bottom center of the frame, which changes with the clips checked', where, points),
      ...(shown.length ? [row('Switches', 'The variant each switch shows in the sheet; the document stays as it is, and a clip that keys the switch wins', ...shown)] : []),
      row('Tint', 'Parts or layers for a second sheet, in grays: the game multiplies it by a color over the first one, so one drawing gives shirts of any color', ...colored),
      row('', '', go, status),
      note,
    );
  };
  previews.add({ element: box, refresh: () => !saving && build() });
  build();
}

/** What goes with each character, while the editor is open: its voice and who it is if it has them, and no ears, until the person says. @type {Map<string, { voice: boolean, ears: boolean, personality: boolean }>} */
const taken = new Map();

/** @param {string | null} id */
function takenBy(id) {
  const found = taken.get(id ?? '') ?? { voice: true, ears: false, personality: true };
  taken.set(id ?? '', found);
  return found;
}

/**
 * Puppet's part: a file for an app, with what goes in it and what the character still lacks for the app's AI.
 * @param {HTMLElement} box @param {Format} format
 */
function puppetControls(box, format) {
  const note = helpText('');
  const goes = document.createElement('div');
  const voiceNote = helpText('');
  const build = () => {
    const voice = state.saved && voiceOf(state.saved);
    const its = takenBy(state.active);
    const sounds = format === 'component' || format === 'test-page';
    if (sounds) {
      // Inside a page, as text, they weigh a third more.
      const weigh = (/** @type {number} */ mb) => `${Math.round(mb * (format === 'component' ? 1 : 4 / 3) * 10) / 10} MB`;
      const speaks = checkbox(!!voice && its.voice, voice ? `Voice (${voice.kind}, ${weigh(VOICE_WEIGHT[voice.kind])})` : 'Voice (it has none)', (on) => ((its.voice = on), tell()));
      /** @type {HTMLInputElement} */ (speaks.querySelector('input')).disabled = !voice;
      const who = !!state.saved && !!personalityOf(state.saved);
      const somebody = checkbox(who && its.personality, who ? `Personality (${PERSONALITY_FILE})` : 'Personality (none written)', (on) => (its.personality = on));
      /** @type {HTMLInputElement} */ (somebody.querySelector('input')).disabled = !who;
      goes.replaceChildren(
        row('Takes', voice ? 'The voice of the character, as it is in Puppet’s Character panel. Without it, it acts in silence, or with the app’s own audio' : 'Give it a voice in Puppet’s Character panel', speaks),
        row('', 'It hears who talks to it through the microphone and gives the app the text, in the browser: no sound leaves the computer. Spanish, English, Italian or Portuguese. Try it in Live', checkbox(its.ears, `Ears (${weigh(EARS_WEIGHT)})`, (on) => ((its.ears = on), tell()))),
        ...(format === 'component' ? [row('', who ? 'Who the character is, as text for the prompt of the app’s AI. It goes in the .zip beside the component, not inside: the app uses it, changes it or leaves it out' : 'Write who it is in Puppet’s Character panel', somebody)] : []),
      );
    }
    tell();
  };
  const tell = () => {
    const voice = state.saved && voiceOf(state.saved);
    const its = takenBy(state.active);
    voiceNote.textContent = format === 'aia' && voice ? 'Its voice goes only in the component: the runtime plays it silent.'
      : format === 'component' && its.ears ? 'It calls no AI: the app connects its own, and the guide in the .zip says how.' : '';
    voiceNote.hidden = !voiceNote.textContent;
    const lacking = state.saved && format !== 'runtime' ? undescribedIn(state.saved) : [];
    note.textContent = lacking.length ? `⚠ No description: ${lacking.join(', ')}. The app’s AI chooses by it: write it in Puppet.` : '';
    note.hidden = !lacking.length;
  };
  box.append(goes, voiceNote, note, exportRow(format));
  previews.add({ element: box, refresh: build });
  build();
}

/** The Export button of a file with no other options, and how it went. @param {Format} format @param {string} [clip] the scene (html) */
function exportRow(format, clip) {
  const status = document.createElement('span');
  status.className = 'export-status';
  return row('', '', button('Export', 'Save the file', () => void save(format, [], status, clip)), status);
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

/** The dialog's tabs, left to right. @type {{ mode: string, title: string, about: string }[]} */
const TABS = [
  { mode: 'design', title: 'Design', about: 'An image of the drawing' },
  { mode: 'animate', title: 'Animate', about: 'A video, a sprite sheet or a web page' },
  { mode: 'puppet', title: 'Puppet', about: 'The character for an app' },
  { mode: 'project', title: 'Project file', about: 'To keep or move this document' },
];

/** What a tab shows. @param {string} mode @param {HTMLElement} box */
function fillTab(mode, box) {
  if (mode === 'design') drawingControls(box, selectedDrawn());
  else if (mode === 'animate') animateControls(box);
  else if (mode === 'puppet') formatControls(box, 'puppet', PUPPET, (format, body) => puppetControls(body, format));
  else {
    const where = api.web ? ' Documents here live in this browser, and clearing its data deletes them: keep a copy.' : '';
    box.append(helpText(`The whole document with its history and pictures, to open again with ☰ → Open project file…, here, in the web version or in the desktop app.${where}`), exportRow('project'));
  }
}

/** The menu's Export… dialog: a tab for each mode, open on the one you are in. */
export function openExportDialog() {
  if (!state.document) return;
  const dialog = /** @type {HTMLDialogElement} */ (document.getElementById('export-dialog'));
  const body = /** @type {HTMLElement} */ (dialog.querySelector('.export-section'));
  const bar = /** @type {HTMLElement} */ (dialog.querySelector('.export-tabs'));
  const tabs = TABS.map(({ mode, title, about }) => {
    const tab = document.createElement('button');
    Object.assign(tab, { type: 'button', id: `export-tab-${mode}`, textContent: title, title: about });
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `export-${mode}`);
    const box = document.createElement('div');
    Object.assign(box, { id: `export-${mode}`, className: 'export-body' });
    box.setAttribute('role', 'tabpanel');
    box.setAttribute('aria-labelledby', tab.id);
    tab.addEventListener('click', () => pick(mode));
    return { mode, tab, box };
  });
  /** Each one is filled the first time, and then kept: a video goes on being made while another is looked at. @param {string} mode */
  const pick = (mode) => {
    for (const { mode: its, tab, box } of tabs) {
      const on = its === mode;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      box.hidden = !on;
      if (on && !box.childElementCount) fillTab(mode, box);
    }
  };
  bar.onkeydown = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const { mode, tab } = tabs[(tabs.findIndex((t) => t.tab === document.activeElement) + step + tabs.length) % tabs.length];
    pick(mode);
    tab.focus();
  };
  bar.replaceChildren(...tabs.map((t) => t.tab));
  body.replaceChildren(...tabs.map((t) => t.box));
  pick(state.mode);
  dialog.showModal();
  tabs.find((t) => t.mode === state.mode)?.tab.focus();
}
