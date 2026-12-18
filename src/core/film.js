// What a scene is as a video (decision 17), for the server that films it (server/video.js) and the editor's Export,
// which says the same frames and size before filming: one source for both.

import { isScene } from './pose.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {'mp4' | 'webm' | 'gif'} VideoFormat
 */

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
 */
export function frameTimes(scene, fps) {
  const duration = Number(scene.duration ?? 1);
  const loop = scene.loop ?? 'once';
  const length = loop === 'pingpong' ? 2 * duration : duration;
  const count = Math.max(1, Math.round(length * fps) + (loop === 'once' ? 1 : 0));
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
