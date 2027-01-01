// What the web version makes files with (core/export.js, decision 19): PNG through the browser's canvas, WebM through
// its MediaRecorder, and the runtime bundled from the sources Vite keeps. MP4 and GIF need ffmpeg: only the desktop app
// makes them.

import { toSvg } from '../core/draw.js';
import { artboardOf } from '../core/film.js';
import { evaluate } from '../core/pose.js';
import { posedDoc } from '../core/skeleton.js';
import { tintPixels } from '../core/sprites.js';
import { bundleRuntime } from '../core/runtimeBundle.js';
import { earsBytes, voiceBytes } from '../editor/voice.js';

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/film.js').VideoPlan} VideoPlan
 */

/** An SVG drawn as a picture the canvas can take. @param {string} svg @returns {Promise<HTMLImageElement>} */
function pictureOf(svg) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('The browser could not draw the picture'));
    };
    image.src = url;
  });
}

/** @param {HTMLCanvasElement} canvas @param {string} type @returns {Promise<Blob>} */
const blobOf = (canvas, type) =>
  new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The browser could not make the image'))), type));

/** An SVG drawn on a canvas, `width` px wide (its height in proportion, as resvg fits it). @param {string} svg @param {number} width */
async function canvasOf(svg, width) {
  const image = await pictureOf(svg);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.max(1, Math.round((image.naturalHeight * width) / image.naturalWidth));
  const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

/** @param {HTMLCanvasElement} canvas */
const pngOf = async (canvas) => new Uint8Array(await (await blobOf(canvas, 'image/png')).arrayBuffer());

/** An SVG as a PNG, `width` px wide. @param {string} svg @param {number} width */
export const svgToPng = async (svg, width) => pngOf((await canvasOf(svg, width)).canvas);

/** The PNG of a sprite sheet's tint (core/sprites.js, tintSvg). @param {string} svg @param {number} width */
async function tintToPng(svg, width) {
  const { canvas, context } = await canvasOf(svg, width);
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  tintPixels(image.data);
  context.putImageData(image, 0, 0);
  return pngOf(canvas);
}

/** The WebM types the browser may record, best first. */
const WEBM = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

/**
 * A scene as a WebM, recorded by the browser in real time: each frame is drawn from the same evaluator as the editor
 * (evaluate, posedDoc, toSvg) and shown on a canvas for its time. A few frames are drawn ahead, so a slow one does not
 * hold the video back.
 * @param {Doc} doc @param {Record<string, string>} assets data URLs by name @param {VideoPlan} plan
 */
export async function filmScene(doc, assets, plan) {
  if (plan.format !== 'webm') throw new Error(`${plan.format} is made by the desktop app; the web version records WebM`);
  if (!plan.background) throw new Error('The web version records a WebM with the background: a clear one is made by the desktop app');
  const type = WEBM.find((t) => MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error('This browser cannot record WebM: try Chrome, Edge or Firefox, or the desktop app');
  const region = { x: 0, y: 0, ...artboardOf(doc) };
  /** @param {number} t */
  const frameAt = (t) => pictureOf(toSvg(posedDoc(doc, evaluate(doc, { clip: plan.scene, t })), { assetUrl: (src) => assets[src] ?? null, region }));

  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height;
  const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const stream = canvas.captureStream(0);
  const track = /** @type {CanvasCaptureMediaStreamTrack} */ (stream.getVideoTracks()[0]);
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
  /** @type {Blob[]} */
  const pieces = [];
  recorder.ondataavailable = (event) => event.data.size && pieces.push(event.data);
  const stopped = new Promise((resolve) => (recorder.onstop = resolve));

  const AHEAD = 8;
  /** @type {Promise<HTMLImageElement>[]} */
  const drawn = plan.times.slice(0, AHEAD).map(frameAt);
  recorder.start();
  const start = performance.now();
  try {
    for (let i = 0; i < plan.times.length; i++) {
      const image = await drawn[i];
      if (i + AHEAD < plan.times.length) drawn[i + AHEAD] = frameAt(plan.times[i + AHEAD]);
      const wait = start + (i * 1000) / plan.fps - performance.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      track.requestFrame();
    }
    // The last frame stays for its own time.
    await new Promise((resolve) => setTimeout(resolve, 1000 / plan.fps));
  } finally {
    recorder.stop();
    await stopped;
    track.stop();
  }
  const data = new Uint8Array(await new Blob(pieces, { type: 'video/webm' }).arrayBuffer());
  return { data, scene: plan.scene, frames: plan.times.length, fps: plan.fps, width: plan.width, height: plan.height, seconds: plan.duration };
}

// The runtime's sources (and the core modules it uses), as text, loaded only when an export needs them.
const SOURCES = import.meta.glob(['/src/runtime/*.js', '/src/core/*.js'], { query: '?raw', import: 'default' });
/** @type {Promise<Map<string, string>> | undefined} each source's text, by its path inside src/ */
let sources;

/** The runtime in one piece (core/runtimeBundle.js). @param {import('../core/runtimeBundle.js').Entry} [entry] */
export async function runtimeScript(entry) {
  sources ??= (async () => {
    /** @type {Map<string, string>} */
    const texts = new Map();
    await Promise.all(Object.entries(SOURCES).map(async ([path, load]) => texts.set(path.replace(/^\/src\//, ''), String(await load()))));
    return texts;
  })();
  sources.catch(() => (sources = undefined));
  const texts = await sources;
  return bundleRuntime((file) => {
    const text = texts.get(file);
    if (text === undefined) throw new Error(`The runtime needs ${file}, which the web build does not have`);
    return text;
  }, entry);
}

/** @type {import('../core/export.js').ExportTools} */
export const WEB_TOOLS = {
  png: svgToPng,
  tint: tintToPng,
  film: filmScene,
  runtime: runtimeScript,
  voice: voiceBytes,
  ears: earsBytes,
  videoFormats: ['webm'],
  noVideo: 'MP4 and GIF are made by the desktop app (it has ffmpeg); the web version records WebM',
};
