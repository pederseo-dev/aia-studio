// Export in Node (core/export.js): the PNG comes from resvg, the videos from ffmpeg (video.js) and the runtime is read
// from src/ (bundle.js). The editor's Export section (POST /api/documents/<id>/export) and `aia export` both use it.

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

/** @type {import('../src/core/export.js').ExportTools} */
const NODE = { png: svgToPng, tint: tintToPng, film: filmScene, runtime: bundleRuntime, videoFormats: VIDEO_FORMATS };

/**
 * A document, or some of its objects, as a file.
 * @param {import('../src/core/export.js').Store} store
 * @param {string} id @param {import('../src/core/document.js').Doc} document @param {ExportOptions} options
 * @returns {Promise<ExportFile>}
 */
export const exportFile = (store, id, document, options) => coreExport(store, id, document, options, NODE);
