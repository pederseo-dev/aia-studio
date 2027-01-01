// Export in Node (core/export.js): the PNG comes from resvg, the videos from ffmpeg (video.js) and the runtime is read
// from src/ (bundle.js). The editor's Export section (POST /api/documents/<id>/export) and `aia export` both use it.

import fs from 'node:fs';
import { exportFile as coreExport } from '../src/core/export.js';
import { VIDEO_FORMATS } from '../src/core/film.js';
import { svgToPng, tintToPng } from './png.js';
import { bundleRuntime } from './bundle.js';
import { filmScene } from './video.js';

export { EXPORT_FORMATS } from '../src/core/export.js';

/**
 * @typedef {import('../src/core/export.js').ExportFormat} ExportFormat
 * @typedef {import('../src/core/export.js').ExportOptions} ExportOptions
 * @typedef {import('../src/core/export.js').ExportFile} ExportFile
 */

/** A file of the voices or the ears: in the repo, or in the installed app, which has only the built editor. @param {string} name */
async function soundFile(name) {
  const places = ['../public/voices/', '../dist/voices/'].map((folder) => new URL(`${folder}${name}`, import.meta.url));
  return new Uint8Array(await fs.promises.readFile(places.find((file) => fs.existsSync(file)) ?? places[0]));
}

/** @type {import('../src/core/export.js').ExportTools} */
const NODE = { png: svgToPng, tint: tintToPng, film: filmScene, runtime: bundleRuntime, voice: (kind, part) => soundFile(`${kind}${part}.voice`), ears: (part) => soundFile(`tinyasr${part}.ears`), videoFormats: VIDEO_FORMATS };

/**
 * A document, or some of its objects, as a file.
 * @param {import('../src/core/export.js').Store} store
 * @param {string} id @param {import('../src/core/document.js').Doc} document @param {ExportOptions} options
 * @returns {Promise<ExportFile>}
 */
export const exportFile = (store, id, document, options) => coreExport(store, id, document, options, NODE);
