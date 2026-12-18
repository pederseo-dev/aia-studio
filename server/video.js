// A scene as a video (decision 17): each frame is the scene at its time through the same evaluator as the editor and
// the runtime (evaluate, posedDoc), drawn by the same renderer as aia render (toSvg, resvg), and ffmpeg (the
// ffmpeg-static package, GPL, run as its own program) makes the mp4, webm or gif of them. Which frames and what size
// is src/core/film.js, which the editor's Export says too.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Resvg } from '@resvg/resvg-js';
import { findObject } from '../src/core/document.js';
import { toSvg } from '../src/core/draw.js';
import { DEFAULT_FPS, artboardOf, filmSize, frameTimes, scenesOf } from '../src/core/film.js';
import { evaluate, isScene } from '../src/core/pose.js';
import { posedDoc } from '../src/core/skeleton.js';

/**
 * @typedef {import('../src/core/document.js').Doc} Doc
 * @typedef {import('../src/core/film.js').VideoFormat} VideoFormat
 * @typedef {{ format: VideoFormat, clip?: string, fps?: number, scale?: number, background?: boolean }} VideoOptions
 *   clip: the scene (the only one when the document has one); fps: frames a second (DEFAULT_FPS by format); scale:
 *   px per unit (1); background: false leaves it clear (webm and gif; an mp4 has no clear)
 * @typedef {{ format: VideoFormat, scene: string, fps: number, width: number, height: number, times: number[], duration: number, background: boolean }} VideoPlan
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
  const times = frameTimes(scene, rate);
  if (times.length > FRAMES_MAX) return { problem: `${times.length} frames is over ${FRAMES_MAX}: use a lower fps` };
  return { format, scene: id, fps: rate, width, height, times, duration: Number(scene.duration ?? 1), background };
}

/** The ffmpeg arguments after the input, for each format: the usual web settings. @type {Record<VideoFormat, string[]>} */
const ENCODE = {
  // yuv420p needs even sides; pad adds the missing line.
  mp4: ['-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
  webm: ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '32', '-pix_fmt', 'yuva420p', '-row-mt', '1'],
  // A gif loops forever, as gifs are watched; a scene that plays once still ends on its last frame each round.
  gif: ['-vf', 'split[a][b];[a]palettegen=reserve_transparent=1:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:alpha_threshold=128', '-loop', '0'],
};

/**
 * A scene filmed by a plan: its frames drawn and encoded by ffmpeg. The size is the drawn frame's (resvg's rounding),
 * so ffmpeg reads whole frames.
 * @param {Doc} doc @param {Record<string, string>} assets data URLs by name @param {VideoPlan} plan
 * @returns {Promise<{ data: Buffer, scene: string, frames: number, fps: number, width: number, height: number, seconds: number }>}
 *   seconds: the scene's length
 */
export async function filmScene(doc, assets, plan) {
  const drawn = plan.background ? doc : { ...doc, meta: { ...doc.meta, background: null } };
  const region = { x: 0, y: 0, ...artboardOf(doc) };
  /** @param {number} t */
  const frameAt = (t) => {
    const svg = toSvg(posedDoc(drawn, evaluate(drawn, { clip: plan.scene, t })), { assetUrl: (src) => assets[src] ?? null, region });
    return new Resvg(svg, { fitTo: { mode: 'width', value: plan.width }, font: { loadSystemFonts: false } }).render();
  };
  const first = frameAt(plan.times[0]);
  const { width, height } = first;
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aia-video-'));
  const out = path.join(folder, `video.${plan.format}`);
  /** @type {import('node:child_process').ChildProcessWithoutNullStreams | undefined} */
  let ffmpeg;
  try {
    ffmpeg = spawn(
      ffmpegPath(),
      ['-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-framerate', String(plan.fps), '-i', '-', ...ENCODE[plan.format], '-y', out],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
    );
    const child = ffmpeg;
    let errors = '';
    child.stderr.on('data', (d) => (errors += d));
    /** @type {Promise<void>} */
    const ended = new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg could not make the video: ${errors.trim() || `it ended with ${code}`}`))));
    });
    ended.catch(() => {}); // awaited below; a frame that fails first must not leave it unheard
    child.stdin.on('error', () => {}); // a closed pipe is told by close, with ffmpeg's own words
    for (const [i, t] of plan.times.entries()) {
      const frame = i === 0 ? first : frameAt(t);
      if (frame.width !== width || frame.height !== height) throw new Error(`Frame ${i} was drawn ${frame.width} × ${frame.height}, not ${width} × ${height}`);
      // Wait for room in the pipe, or for ffmpeg to end (then its error is told).
      if (!child.stdin.write(frame.pixels)) await Promise.race([new Promise((resolve) => child.stdin.once('drain', resolve)), ended]);
      if (child.exitCode !== null) break;
    }
    child.stdin.end();
    await ended;
    const data = await fs.readFile(out);
    return { data, scene: plan.scene, frames: plan.times.length, fps: plan.fps, width, height, seconds: plan.duration };
  } finally {
    if (ffmpeg && ffmpeg.exitCode === null) ffmpeg.kill();
    await fs.rm(folder, { recursive: true, force: true });
  }
}
