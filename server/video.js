// A scene as a video (decision 17): each frame is the scene at its time through the same evaluator as the editor and
// the runtime (evaluate, posedDoc), drawn by the same renderer as aia render (toSvg, resvg), and ffmpeg (the
// ffmpeg-static package, GPL, run as its own program) makes the mp4, webm or gif of them.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Resvg } from '@resvg/resvg-js';
import { findObject } from '../src/core/document.js';
import { toSvg } from '../src/core/draw.js';
import { evaluate, isScene } from '../src/core/pose.js';
import { posedDoc } from '../src/core/skeleton.js';

/**
 * @typedef {import('../src/core/document.js').Doc} Doc
 * @typedef {'mp4' | 'webm' | 'gif'} VideoFormat
 * @typedef {{ format: VideoFormat, clip?: string, fps?: number, scale?: number, background?: boolean }} VideoOptions
 *   clip: the scene (the only one when the document has one); fps: frames a second (30, or 15 for a gif); scale: px
 *   per unit (1); background: false leaves it clear (webm and gif; an mp4 has no clear)
 */

export const VIDEO_FORMATS = /** @type {VideoFormat[]} */ (['mp4', 'webm', 'gif']);
const FPS_MAX = 60;
const SIZE_MAX = 4000;
const FRAMES_MAX = 3600;

/** The ffmpeg program: in the packaged app it sits outside the asar archive (asarUnpack), where it can run. */
function ffmpegPath() {
  const found = /** @type {string | null} */ (createRequire(import.meta.url)('ffmpeg-static'));
  if (!found) throw new Error('ffmpeg is not there for this system, so video cannot be made');
  return found.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
}

/** @param {Doc} doc */
export const scenesOf = (doc) => doc.objects.filter((o) => o.type === 'clip' && isScene(o)).map((o) => o.id);

/**
 * The scene to film and the frame times, each checked (a message says what is wrong, for the caller's error).
 * @param {Doc} doc @param {VideoOptions} options
 */
export function videoPlan(doc, { format, clip, fps, scale = 1, background = true }) {
  const scenes = scenesOf(doc);
  if (!scenes.length) return { problem: 'The document has no scene to film: make one in Animate (aia clip <doc> <scene> --scene)' };
  if (clip === undefined && scenes.length > 1) return { problem: `Say which scene to film: ${scenes.join(', ')}` };
  const id = clip ?? scenes[0];
  const scene = findObject(doc, id);
  if (scene?.type !== 'clip') return { problem: `There is no scene called "${id}" (scenes: ${scenes.join(', ')})` };
  if (!isScene(scene)) return { problem: `${id} is a ${scene.usage} clip, not a scene: a video films a scene of Animate (scenes: ${scenes.join(', ')})` };
  const rate = fps ?? (format === 'gif' ? 15 : 30);
  if (!Number.isInteger(rate) || rate < 1 || rate > FPS_MAX) return { problem: `The fps is a whole number from 1 to ${FPS_MAX}` };
  if (!Number.isFinite(scale) || scale <= 0) return { problem: 'The scale is a number above 0' };
  if (format === 'mp4' && !background) return { problem: 'An mp4 has no clear background: keep it, or make a webm or a gif' };
  const width = Math.round(Number(doc.meta.width ?? 800) * scale);
  // As resvg draws it: fitted to the width.
  const height = Math.round((Number(doc.meta.height ?? 600) * width) / Number(doc.meta.width ?? 800));
  if (width > SIZE_MAX || height > SIZE_MAX) return { problem: `At ${scale}× the video would be over ${SIZE_MAX} px: use a smaller scale` };
  const duration = Number(scene.duration ?? 1);
  // A loop's last frame would be its first again; a scene that plays once ends on its last moment.
  const count = Math.max(1, Math.round(duration * rate) + (scene.loop === 'loop' ? 0 : 1));
  if (count > FRAMES_MAX) return { problem: `${count} frames is over ${FRAMES_MAX}: use a lower fps` };
  const times = Array.from({ length: count }, (_, i) => Math.min(duration, i / rate));
  return { id, fps: rate, width, height, times, duration };
}

/** The ffmpeg arguments after the input, for each format: the usual web settings. @type {Record<VideoFormat, string[]>} */
const ENCODE = {
  // yuv420p needs even sides; pad adds the missing line.
  mp4: ['-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
  webm: ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '32', '-pix_fmt', 'yuva420p', '-row-mt', '1'],
  gif: ['-vf', 'split[a][b];[a]palettegen=reserve_transparent=1:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:alpha_threshold=128', '-loop', '0'],
};

/**
 * A scene filmed: its frames drawn and encoded by ffmpeg.
 * @param {Doc} doc @param {Record<string, string>} assets data URLs by name
 * @param {VideoOptions} options
 * @returns {Promise<{ data: Buffer, scene: string, frames: number, fps: number, width: number, height: number, seconds: number }>}
 *   seconds: the scene's length
 */
export async function filmScene(doc, assets, options) {
  const plan = videoPlan(doc, options);
  if (plan.problem !== undefined) throw new Error(plan.problem);
  const { id, fps, width, height, times, duration } = plan;
  const drawn = options.background === false ? { ...doc, meta: { ...doc.meta, background: null } } : doc;
  const region = { x: 0, y: 0, width: Number(doc.meta.width ?? 800), height: Number(doc.meta.height ?? 600) };
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-video-'));
  const out = path.join(folder, `video.${options.format}`);
  try {
    const ffmpeg = spawn(
      ffmpegPath(),
      ['-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-framerate', String(fps), '-i', '-', ...ENCODE[options.format], '-y', out],
      { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true },
    );
    let errors = '';
    ffmpeg.stderr.on('data', (d) => (errors += d));
    const ended = new Promise((resolve, reject) => {
      ffmpeg.on('error', reject);
      ffmpeg.on('close', (code) => (code === 0 ? resolve(undefined) : reject(new Error(`ffmpeg could not make the video: ${errors.trim() || `it ended with ${code}`}`))));
    });
    ffmpeg.stdin.on('error', () => {}); // a closed pipe is told by close, with ffmpeg's own words
    for (const t of times) {
      const frame = posedDoc(drawn, evaluate(drawn, { clip: id, t }));
      const svg = toSvg(frame, { assetUrl: (src) => assets[src] ?? null, region });
      const pixels = new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { loadSystemFonts: false } }).render().pixels;
      if (!ffmpeg.stdin.write(pixels)) await new Promise((resolve) => ffmpeg.stdin.once('drain', resolve));
      if (ffmpeg.exitCode !== null) break;
    }
    ffmpeg.stdin.end();
    await ended;
    const data = await fs.readFile(out);
    return { data, scene: id, frames: times.length, fps, width, height, seconds: duration };
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}
