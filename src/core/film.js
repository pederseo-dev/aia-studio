// What a scene is as a video (decision 17), for the server that films it (server/video.js) and the editor's Export,
// which says the same frames and size before filming: one source for both.

import { findObject } from './document.js';
import { drawingsOf } from './drawings.js';
import { isScene } from './pose.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {'mp4' | 'webm' | 'gif'} VideoFormat
 * @typedef {{ format: VideoFormat, clip?: string, fps?: number, scale?: number, background?: boolean }} VideoOptions
 *   clip: the scene (the only one when the document has one); fps: frames a second (DEFAULT_FPS by format); scale:
 *   px per unit (1); background: false leaves it clear (webm and gif; an mp4 has no clear)
 * @typedef {{ format: VideoFormat, scene: string, fps: number, width: number, height: number, times: number[], duration: number, background: boolean }} VideoPlan
 */

export const VIDEO_FORMATS = /** @type {VideoFormat[]} */ (['mp4', 'webm', 'gif']);

/** Frames a second when none is said: a gif is bigger for each, so it has fewer. */
export const DEFAULT_FPS = /** @type {Record<VideoFormat, number>} */ ({ mp4: 30, webm: 30, gif: 15 });

/** The scenes of Animate, in the document's order. @param {Doc} doc */
export const scenesOf = (doc) => doc.objects.filter((o) => o.type === 'clip' && isScene(o));

/** The artboard's size (the schema's defaults: 800 × 600). @param {Doc} doc */
export const artboardOf = (doc) => ({ width: Number(doc.meta.width ?? 800), height: Number(doc.meta.height ?? 600) });

/**
 * The times of a scene's frames, as its loop plays it: once ends on its last moment (duration × fps + 1 frames); a
 * loop goes once round without its first frame again; a pingpong goes there and back, without its start again.
 * @param {DocObject} scene @param {number} fps
 * @param {number} [drawings] the document's drawings a second: a scene that plays once goes on until its last one
 */
export function frameTimes(scene, fps, drawings = 0) {
  const duration = Number(scene.duration ?? 1);
  const loop = scene.loop ?? 'once';
  const length = loop === 'pingpong' ? 2 * duration : duration;
  const count = Math.max(1, (drawings && loop === 'once' ? Math.ceil(length * fps - 1e-6) : Math.round(length * fps)) + (loop === 'once' ? 1 : 0));
  return Array.from({ length: count }, (_, i) => Math.min(length, i / fps));
}

/**
 * The video's size in px at a scale (px per unit), fitted to the width as the renderer draws it.
 * @param {Doc} doc @param {number} scale
 */
export function filmSize(doc, scale) {
  const { width: w, height: h } = artboardOf(doc);
  const width = Math.round(w * scale);
  return { width, height: Math.round((h * width) / w) };
}

const FPS_MAX = 60;
const SIZE_MAX = 4000;
const FRAMES_MAX = 3600;

/**
 * The scene to film, its frame times and size, each checked: a plan, or a problem that says what is wrong.
 * @param {Doc} doc @param {VideoOptions} options @returns {VideoPlan | { problem: string }}
 */
export function videoPlan(doc, { format, clip, fps, scale = 1, background = true }) {
  const scenes = scenesOf(doc).map((o) => o.id);
  if (!scenes.length) return { problem: 'The document has no scene to film: make one in Animate (aia clip <doc> <scene> --scene)' };
  if (clip === undefined && scenes.length > 1) return { problem: `Say which scene to film: ${scenes.join(', ')}` };
  const id = clip ?? scenes[0];
  const scene = findObject(doc, id);
  if (scene?.type !== 'clip') return { problem: `There is no scene called "${id}" (scenes: ${scenes.join(', ')})` };
  if (!isScene(scene)) return { problem: `${id} is a ${scene.usage} clip, not a scene: a video films a scene of Animate (scenes: ${scenes.join(', ')})` };
  const rate = fps ?? DEFAULT_FPS[format];
  if (!Number.isInteger(rate) || rate < 1 || rate > FPS_MAX) return { problem: `The fps is a whole number from 1 to ${FPS_MAX}` };
  if (!Number.isFinite(scale) || scale <= 0) return { problem: 'The scale is a number above 0' };
  if (format === 'mp4' && !background) return { problem: 'An mp4 has no clear background: keep it, or make a webm or a gif' };
  const { width, height } = filmSize(doc, scale);
  if (width < 2 || height < 2) return { problem: `At ${scale}× the video would be under 2 px: use a bigger scale` };
  if (width > SIZE_MAX || height > SIZE_MAX) return { problem: `At ${scale}× the video would be over ${SIZE_MAX} px: use a smaller scale` };
  const times = frameTimes(scene, rate, drawingsOf(doc));
  if (times.length > FRAMES_MAX) return { problem: `${times.length} frames is over ${FRAMES_MAX}: use a lower fps` };
  return { format, scene: id, fps: rate, width, height, times, duration: Number(scene.duration ?? 1), background };
}
