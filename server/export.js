// Export: a document, or what is selected in it, as a file to use outside aia-studio. One function for the editor's
// Export section (POST /api/documents/<id>/export) and `aia export`, so the person and the AI get the same file (the
// PNG comes from resvg here, for both).
//   png   the drawing as an image, at a scale, with the document's background or clear
//   svg   the same drawing as vector graphics
//   html  one page that plays the whole document with the runtime inside
//   json  the objects as they are saved (with what is inside them), or with shared points placed (resolved)
//   aia   the file an app loads to have the character: the document as it plays, its pictures inside (decision 17)
//   runtime  the runtime for apps as one script with no dependencies, that plays a .aia (aia-runtime.js)
// With ids, only those objects are drawn (and what is inside them, in the layers that hold them), framed around
// them; `around` draws everything in that frame instead.

import { findObject, subtree } from '../src/core/document.js';
import { DEFAULTS, toSvg } from '../src/core/draw.js';
import { measure, unionBox } from '../src/core/measure.js';
import { resolveDoc } from '../src/core/points.js';
import { aiaFileOf } from '../src/core/aiaFile.js';
import { svgToPng } from './png.js';
import { bundleRuntime } from './bundle.js';
import { StoreError } from './store.js';
import { VIDEO_FORMATS, filmScene, videoPlan } from './video.js';

/**
 * @typedef {import('../src/core/document.js').Doc} Doc
 * @typedef {import('../src/core/document.js').DocObject} DocObject
 * @typedef {import('../src/core/geometry.js').Box} Box
 * @typedef {'png' | 'svg' | 'html' | 'json' | 'aia' | 'runtime' | import('./video.js').VideoFormat} ExportFormat
 * @typedef {{ format: ExportFormat, ids?: string[], scale?: number, background?: boolean, around?: boolean, resolved?: boolean, clip?: string, fps?: number }} ExportOptions
 *   ids: only these objects (none: the whole document); scale: png pixels per unit (1 by default); background: false
 *   leaves it clear (png, svg); around: everything in the frame of the ids, not only them; resolved: json with shared
 *   points placed; clip and fps: the scene a video films (the only one by default) and its frames a second
 * @typedef {{ name: string, mime: string, data: string | Buffer, box: Box, video?: Awaited<ReturnType<typeof filmScene>> }} ExportFile
 */

export const EXPORT_FORMATS = /** @type {ExportFormat[]} */ (['png', 'svg', 'html', 'json', 'aia', 'runtime', ...VIDEO_FORMATS]);
const PNG_MAX = 8000;

/** @param {string} message */
const refuse = (message) => new StoreError(message, 400);

/**
 * The frame of some objects: their box, with room for half the widest stroke in them (strokes are drawn on the
 * outline, half outside), in whole units.
 * @param {Doc} doc @param {string[]} ids @returns {Box}
 */
function frameOf(doc, ids) {
  const box = unionBox(measure(doc, ids).map((m) => m.box));
  if (!box) throw refuse(`${ids.join(', ')} ${ids.length === 1 ? 'draws' : 'draw'} nothing to export`);
  const parts = ids.flatMap((id) => subtree(doc, id)).filter((o) => o.type === 'path' && o.stroke !== null);
  const pad = Math.max(0, ...parts.map((p) => Number(p.strokeWidth ?? DEFAULTS.strokeWidth) / 2)) + 1;
  const x = Math.floor(box.x - pad);
  const y = Math.floor(box.y - pad);
  return { x, y, width: Math.ceil(box.x + box.width + pad) - x, height: Math.ceil(box.y + box.height + pad) - y };
}

/**
 * A document, or some of its objects, as a file.
 * @param {ReturnType<typeof import('./store.js').createStore>} store
 * @param {string} id @param {Doc} document @param {ExportOptions} options
 * @returns {Promise<ExportFile>}
 */
export async function exportFile(store, id, document, { format, ids = [], scale = 1, background = true, around = false, resolved = false, clip, fps }) {
  if (!EXPORT_FORMATS.includes(format)) throw refuse(`The format is one of: ${EXPORT_FORMATS.join(', ')}`);
  for (const n of ids) if (!findObject(document, n)) throw refuse(`${id} has no object "${n}"`);
  const artboard = { x: 0, y: 0, width: Number(document.meta.width ?? 800), height: Number(document.meta.height ?? 600) };
  const stem = ids.length ? `${id}-${ids.slice(0, 3).join('-')}${ids.length > 3 ? '-etc' : ''}` : id;
  if (format === 'json') {
    const source = resolved ? resolveDoc(document) : document;
    const value = ids.length ? [...new Set(ids.flatMap((n) => subtree(source, n)))] : source;
    return { name: `${stem}.json`, mime: 'application/json', data: `${JSON.stringify(value, null, 2)}\n`, box: ids.length ? frameOf(document, ids) : artboard };
  }
  if ((format === 'aia' || format === 'runtime') && ids.length) throw refuse(`${format} is for the whole document: export it without ids`);
  if (format === 'mp4' || format === 'webm' || format === 'gif') {
    if (ids.length) throw refuse(`${format} films a whole scene: export it without ids (--clip says which scene)`);
    const plan = videoPlan(document, { format, clip, fps, scale, background });
    if (plan.problem !== undefined) throw refuse(plan.problem);
    const video = await filmScene(document, await store.assetUrls(id, document), { format, clip: plan.id, fps: plan.fps, scale, background });
    const mime = { mp4: 'video/mp4', webm: 'video/webm', gif: 'image/gif' }[format];
    return { name: `${id}-${plan.id}.${format}`, mime, data: video.data, box: artboard, video };
  }
  if (format === 'runtime') return { name: 'aia-runtime.js', mime: 'text/javascript', data: runtimeScript(), box: artboard };
  const assets = await store.assetUrls(id, document);
  if (format === 'aia') return { name: `${id}.aia`, mime: 'application/json', data: `${JSON.stringify(aiaFileOf(document, assets))}\n`, box: artboard };
  if (format === 'html') {
    if (ids.length) throw refuse('html plays the whole document: export it without ids');
    return { name: `${id}.html`, mime: 'text/html', data: htmlPage(document, assets), box: artboard };
  }
  const region = ids.length ? frameOf(document, ids) : artboard;
  const drawn = background ? document : { ...document, meta: { ...document.meta, background: null } };
  const svg = toSvg(drawn, { assetUrl: (src) => assets[src] ?? null, ...(ids.length && !around ? { only: ids } : {}), region });
  if (format === 'svg') return { name: `${stem}.svg`, mime: 'image/svg+xml', data: svg, box: region };
  if (!Number.isFinite(scale) || scale <= 0) throw refuse('The scale is a number above 0');
  const width = Math.round(region.width * scale);
  if (width > PNG_MAX || region.height * scale > PNG_MAX) throw refuse(`At ${scale}× the image would be over ${PNG_MAX} px: use a smaller scale`);
  return { name: `${stem}${scale === 1 ? '' : `@${scale}x`}.png`, mime: 'image/png', data: svgToPng(svg, Math.max(1, width)), box: region };
}

/** The runtime for apps, with how to use it at its top. */
function runtimeScript() {
  return `// aia-studio runtime: plays a .aia file in a web page, with no dependencies.
//   <svg id="character"></svg>
//   <script src="aia-runtime.js"></script>
//   <script>
//     aiaRuntime.load(document.getElementById('character'), 'character.aia').then((player) => {
//       player.play('idle');                  // puppet clips stack; stop('idle') fades one out, stop() all
//       player.set({ head_turn: 0.5 });       // params blend the poses
//       console.log(player.manifest());       // the params and clips, for the app's AI
//     });
//   </script>
// aiaRuntime.open(svg, file) takes a .aia already read (its JSON parsed); aiaRuntime.createPlayer(svg, doc) a document.
// load fetches the file, so the page is served over http(s), not opened from a file.
${bundleRuntime()}`;
}

/**
 * A web page that plays a document with the runtime, with nothing else to load (its pictures go inside).
 * @param {Doc} doc @param {Record<string, string>} assets data URLs by name
 */
function htmlPage(doc, assets) {
  /** @param {string} text */
  const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const json = JSON.stringify(doc).replace(/</g, '\\u003c');
  const assetJson = JSON.stringify(assets).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(String(doc.meta.name ?? 'aia-studio'))}</title>
<style>html, body { margin: 0; height: 100%; } body { display: grid; place-items: center; background: #2b2a33; } svg { max-width: 100vw; max-height: 100vh; height: auto; }</style>
</head>
<body>
<svg id="aia" xmlns="http://www.w3.org/2000/svg"></svg>
<script type="application/json" id="aia-document">${json}</script>
<script type="application/json" id="aia-assets">${assetJson}</script>
<script>
${bundleRuntime()}</script>
<script>
const read = (id) => JSON.parse(document.getElementById(id).textContent);
aiaRuntime.createPlayer(document.getElementById('aia'), read('aia-document'), { assets: read('aia-assets') });
</script>
</body>
</html>
`;
}
