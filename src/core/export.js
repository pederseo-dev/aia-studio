// Export: a document, or what is selected in it, as a file to use outside aia-studio. One function for the editor's
// Export section (POST /api/documents/<id>/export, or the web version's own backend) and `aia export`, so the person
// and the AI get the same file. What makes pictures and videos comes in as tools (server/export.js, src/web/export.js).
//   png   the drawing as an image, at a scale, with the document's background or clear
//   svg   the same drawing as vector graphics
//   html  one page that plays the whole document with the runtime inside
//   json  the objects as they are saved (with what is inside them), or with shared points placed (resolved)
//   component  the puppet as one ES module an app imports, driven by scripts (core/component.js, decision 21), in a .zip with its voice
//         and its ears if they go, a guide to mount it, a conversation that works and the licences (core/componentKit.js, decision 30)
//   test-page  one page to try that component, from a double click (core/componentPage.js)
//   aia   the file an app loads to have the character: the document as it plays, its pictures inside (decision 17)
//   project  the document with its history and all its assets, to open in aia-studio again (core/project.js)
//   runtime  the runtime for apps as one script with no dependencies, that plays a .aia (aia-runtime.js)
//   sprites  the frames of some clips in one PNG and a JSON that says where each is, for 2D games (core/sprites.js,
//         decision 20): two files, also given as one .zip
// With ids, only those objects are drawn (and what is inside them, in the layers that hold them), framed around
// them; `around` draws everything in that frame instead.

import { findObject, subtree } from './document.js';
import { DEFAULTS, kept, toSvg } from './draw.js';
import { drawnBox, measure, outOf, seenBox, unionBox } from './measure.js';
import { resolveDoc } from './points.js';
import { aiaFileOf } from './aiaFile.js';
import { componentModule } from './component.js';
import { kitOf } from './componentKit.js';
import { componentPage } from './componentPage.js';
import { EARS_PARTS } from './ears.js';
import { personalityOf } from './personality.js';
import { StoreError } from './store.js';
import { VIDEO_FORMATS, artboardOf, scenesOf, videoPlan } from './film.js';
import { PROJECT_EXTENSION } from './project.js';
import { sheetJson, sheetSvg, spritePlan, tintSvg } from './sprites.js';
import { isSpoken, partsOf, voiceOf } from './voice.js';
import { toBase64, unpackVoice } from './voicePack.js';
import { zip } from './zip.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./geometry.js').Box} Box
 * @typedef {import('./film.js').VideoPlan} VideoPlan
 * @typedef {import('./sprites.js').SpritePlan} SpritePlan
 * @typedef {'png' | 'svg' | 'html' | 'json' | 'component' | 'test-page' | 'aia' | 'runtime' | 'project' | 'sprites' | import('./film.js').VideoFormat} ExportFormat
 * @typedef {{ format: ExportFormat, ids?: string[], scale?: number, background?: boolean, around?: boolean, resolved?: boolean, clip?: string, fps?: number, clips?: string[], padding?: number, pivot?: string, switches?: Record<string, string>, tint?: string[], name?: string, voice?: boolean, ears?: boolean, personality?: boolean }} ExportOptions
 *   ids: only these objects (none: the whole document); scale: png pixels per unit (1 by default); background: false
 *   leaves it clear (png, svg); around: everything in the frame of the ids, not only them; resolved: json with shared
 *   points placed; clip and fps: the scene a video films (the only one by default) and its frames a second; clips, fps, padding, pivot, switches and tint: a sprite
 *   sheet's (see SpriteOptions); name: the name of files that go together (a sprite sheet, a component and its voice), without extension; voice: false
 *   leaves the character's voice out of a component or its test page; ears: they listen too; personality: false
 *   leaves who it is out of the component's .zip
 * @typedef {{ data: Uint8Array, scene: string, frames: number, fps: number, width: number, height: number, seconds: number }} Film
 *   a filmed scene; seconds: the scene's length
 * @typedef {{ name: string, mime: string, data: string | Uint8Array, box: Box, video?: Film, files?: { name: string, data: string | Uint8Array }[], kit?: { name: string, data: string | Uint8Array }[], sprites?: SpritePlan }} ExportFile
 *   files: the ones that go together, apart (data has them all in a .zip): a sprite sheet's PNG (the tint one too) and
 *   its JSON, or a component, its voice and its ears (kit: these and all that goes in its .zip); sprites: how a sprite sheet is laid out
 * @typedef {{
 *   png(svg: string, width: number): Uint8Array | Promise<Uint8Array>,
 *   tint(svg: string, width: number): Uint8Array | Promise<Uint8Array>,
 *   film(doc: Doc, assets: Record<string, string>, plan: VideoPlan): Promise<Film>,
 *   runtime(entry?: import('./runtimeBundle.js').Entry): string | Promise<string>,
 *   voice(kind: import('./voice.js').VoiceKind, part: string): Promise<Uint8Array>,
 *   ears(part: string): Promise<Uint8Array>,
 *   videoFormats: import('./film.js').VideoFormat[],
 *   noVideo?: string,
 * }} ExportTools
 *   what each place has to make files with: in Node resvg and ffmpeg (server/export.js), in the web version the
 *   browser's canvas and recorder (src/web/export.js). tint: a tint sheet's PNG, its pixels through tintPixels
 *   (core/sprites.js). runtime: the bundled runtime (core/runtimeBundle.js). voice, ears: a file of
 *   them (public/voices/). videoFormats: the ones it can film; noVideo: why the others
 *   cannot be made there
 * @typedef {ReturnType<typeof import('./store.js').createStore>} Store
 */

export const EXPORT_FORMATS = /** @type {ExportFormat[]} */ (['png', 'svg', 'html', 'json', 'component', 'test-page', 'aia', 'runtime', 'project', ...VIDEO_FORMATS, 'sprites']);
const PNG_MAX = 8000;

/** The formats that take the whole document. @type {ExportFormat[]} */
const WHOLE = ['component', 'test-page', 'aia', 'runtime', 'project'];

/** @param {string} message */
const refuse = (message) => new StoreError(message, 400);

/**
 * The frame of some objects: their box, with room for half the widest stroke in them (strokes are drawn on the
 * outline, half outside), and for what they paint further out (a stroke its layers scale, a sharp corner), in whole
 * units.
 * @param {Doc} doc @param {string[]} ids @returns {Box}
 */
function frameOf(doc, ids) {
  // What a mask cuts does not count, when its shape is drawn too.
  const resolved = resolveDoc(doc);
  const shown = { keep: kept(resolved, ids) };
  const box = unionBox(measure(doc, ids).map((m) => seenBox(resolved, /** @type {DocObject} */ (findObject(resolved, m.id)), m.box, shown)));
  if (!box) throw refuse(`${ids.join(', ')} ${ids.length === 1 ? 'draws' : 'draw'} nothing to export`);
  const parts = ids.flatMap((id) => subtree(doc, id)).filter((o) => o.type === 'path' && o.stroke !== null);
  const pad = Math.max(0, ...parts.map((p) => Number(p.strokeWidth ?? DEFAULTS.strokeWidth) / 2)) + 1;
  const grown = (/** @type {Box | null} */ b, /** @type {number} */ by) => b && { x: b.x - by, y: b.y - by, width: b.width + 2 * by, height: b.height + 2 * by };
  // The tiny part taken off is only float noise.
  const all = /** @type {Box} */ (unionBox([grown(box, pad), grown(drawnBox(doc, ids), 1 - 1e-6)]));
  const x = Math.floor(all.x);
  const y = Math.floor(all.y);
  return { x, y, width: Math.ceil(all.x + all.width) - x, height: Math.ceil(all.y + all.height) - y };
}

/**
 * A document, or some of its objects, as a file.
 * @param {Store} store
 * @param {string} id @param {Doc} document @param {ExportOptions} options @param {ExportTools} tools
 * @returns {Promise<ExportFile>}
 */
export async function exportFile(store, id, document, { format, ids = [], scale = 1, background = true, around = false, resolved = false, clip, fps, clips, padding, pivot, switches, tint, name, voice: takesVoice = true, ears: listens = false, personality: isSomebody = true }, tools) {
  if (!EXPORT_FORMATS.includes(format)) throw refuse(`The format is one of: ${EXPORT_FORMATS.join(', ')}`);
  for (const n of ids) if (!findObject(document, n)) throw refuse(`${id} has no object "${n}"`);
  const artboard = { x: 0, y: 0, ...artboardOf(document) };
  const stem = ids.length ? `${id}-${ids.slice(0, 3).join('-')}${ids.length > 3 ? '-etc' : ''}` : id;
  if (format === 'json') {
    const source = resolved ? resolveDoc(document) : document;
    const value = ids.length ? [...new Set(ids.flatMap((n) => subtree(source, n)))] : source;
    return { name: `${stem}.json`, mime: 'application/json', data: `${JSON.stringify(value, null, 2)}\n`, box: ids.length ? frameOf(document, ids) : artboard };
  }
  if (WHOLE.includes(format) && ids.length) throw refuse(`${format} is for the whole document: export it without ids`);
  if (format === 'project') {
    return { name: `${id}.${PROJECT_EXTENSION}`, mime: 'application/json', data: `${JSON.stringify(await store.project(id))}\n`, box: artboard };
  }
  if (format === 'mp4' || format === 'webm' || format === 'gif') {
    if (ids.length) throw refuse(`${format} films a whole scene: export it without ids (--clip says which scene)`);
    if (!tools.videoFormats.includes(format)) throw refuse(tools.noVideo ?? `${format} cannot be made here`);
    const plan = videoPlan(document, { format, clip, fps, scale, background });
    if ('problem' in plan) throw refuse(plan.problem);
    const video = await tools.film(document, await store.assetUrls(id, document), plan);
    const mime = { mp4: 'video/mp4', webm: 'video/webm', gif: 'image/gif' }[format];
    return { name: `${id}-${plan.scene}.${format}`, mime, data: video.data, box: artboard, video };
  }
  if (format === 'runtime') return { name: 'aia-runtime.js', mime: 'text/javascript', data: runtimeScript(await tools.runtime()), box: artboard };
  const assets = await store.assetUrls(id, document);
  if (format === 'aia') return { name: `${id}.aia`, mime: 'application/json', data: `${JSON.stringify(aiaFileOf(document, assets))}\n`, box: artboard };
  if (format === 'component' || format === 'test-page') {
    const voice = takesVoice ? voiceOf(document) : null;
    const parts = voice ? partsOf(voice.kind) : [];
    const sounds = voice ? await Promise.all(parts.map((part) => tools.voice(voice.kind, part))) : [];
    const heard = listens ? await Promise.all(EARS_PARTS.map((part) => tools.ears(part))) : [];
    // A voice that speaks weighs 40 times the character, or more, and the ears too: they go beside the component. The page to try it is one file.
    const base = format === 'component' ? name ?? id : id;
    const weigh = (/** @type {Uint8Array[]} */ all) => all.reduce((sum, { byteLength }) => sum + byteLength, 0);
    const named = (/** @type {Uint8Array[]} */ all, /** @type {string[]} */ ends, /** @type {string} */ extension) => all.map((data, i) => ({ name: `${base}${ends[i]}.${extension}`, data }));
    const beside = format === 'component';
    const soundFiles = beside && isSpoken(voice) ? named(sounds, parts, 'voice') : [];
    const earFiles = beside ? named(heard, EARS_PARTS, 'ears') : [];
    const source = (/** @type {{ name: string }[]} */ files, /** @type {Uint8Array[]} */ all) => (files.length ? { files: files.map((file) => file.name), bytes: weigh(all) } : { data: all.map(toBase64) });
    const component = componentModule(id, document, assets, await tools.runtime(listens ? 'listening' : 'component'), voice && source(soundFiles, sounds), `${base}.js`, listens ? source(earFiles, heard) : null);
    if (format === 'component') {
      // Theirs are inside them.
      const packs = [sounds[0], heard.at(-1)].filter((data) => data !== undefined);
      const licences = await Promise.all(packs.map(async (data) => new TextDecoder().decode((await unpackVoice(data)).parts.licences)));
      const kit = kitOf({ id, doc: document, base, voice, sounds: soundFiles, ears: earFiles, licences, personality: isSomebody ? personalityOf(document) : '' }, component);
      return { name: `${base}.zip`, mime: 'application/zip', data: zip(kit), box: artboard, files: [{ name: `${base}.js`, data: component }, ...soundFiles, ...earFiles], kit };
    }
    return { name: `${id}-test.html`, mime: 'text/html', data: componentPage(id, document, component, { voice, ears: listens }), box: artboard };
  }
  if (format === 'html') {
    if (ids.length) throw refuse('html plays the whole document: export it without ids');
    const scenes = scenesOf(document).map((o) => o.id);
    if (clip !== undefined && !scenes.includes(clip)) throw refuse(`--clip for html names a scene it plays (scenes: ${scenes.join(', ') || 'none'})`);
    return { name: `${id}.html`, mime: 'text/html', data: htmlPage(document, assets, clip ?? scenes[0], await tools.runtime()), box: artboard };
  }
  if (format === 'sprites') {
    const plan = spritePlan(document, { clips, ids, fps, scale, padding, pivot, switches, tint });
    if ('problem' in plan) throw refuse(plan.problem);
    const base = name ?? stem;
    const assetUrl = (/** @type {string} */ src) => assets[src] ?? null;
    const tintName = plan.tint ? `${base}.tint.png` : undefined;
    const files = [
      { name: `${base}.png`, data: await tools.png(sheetSvg(plan, assetUrl), plan.sheet.width) },
      ...(tintName ? [{ name: tintName, data: await tools.tint(tintSvg(plan, assetUrl), plan.sheet.width) }] : []),
      { name: `${base}.json`, data: sheetJson(plan, `${base}.png`, tintName) },
    ];
    return { name: `${base}.zip`, mime: 'application/zip', data: zip(files), box: plan.region, files, sprites: plan };
  }
  const region = ids.length ? frameOf(document, ids) : artboard;
  const drawn = background ? document : { ...document, meta: { ...document.meta, background: null } };
  const svg = toSvg(drawn, { assetUrl: (src) => assets[src] ?? null, ...(ids.length && !around ? { only: ids } : {}), region, ...(format === 'png' ? { out: outOf(drawn, region) } : {}) });
  if (format === 'svg') return { name: `${stem}.svg`, mime: 'image/svg+xml', data: svg, box: region };
  if (!Number.isFinite(scale) || scale <= 0) throw refuse('The scale is a number above 0');
  const width = Math.round(region.width * scale);
  if (width > PNG_MAX || region.height * scale > PNG_MAX) throw refuse(`At ${scale}× the image would be over ${PNG_MAX} px: use a smaller scale`);
  return { name: `${stem}${scale === 1 ? '' : `@${scale}x`}.png`, mime: 'image/png', data: await tools.png(svg, Math.max(1, width)), box: region };
}

/** The runtime for apps, with how to use it at its top. @param {string} runtime the bundled runtime */
function runtimeScript(runtime) {
  return `// aia-studio runtime: plays a .aia file in a web page, with no dependencies.
//   <svg id="character"></svg>
//   <script src="aia-runtime.js"></script>
//   <script>
//     aiaRuntime.load(document.getElementById('character'), 'character.aia').then((player) => {
//       player.perform('Hello {wait: 0.5} there');  // acts a script: text with marks; stops with hush()
//       player.play('idle');                  // puppet clips stack; stop('idle') fades one out, stop() all
//       player.set({ head_turn: 0.5 });       // params blend the poses
//       console.log(player.contract());       // what it takes, for the app's AI
//     });
//   </script>
// aiaRuntime.open(svg, file) takes a .aia already read (its JSON parsed); aiaRuntime.createPlayer(svg, doc) a document.
// load fetches the file, so the page is served over http(s), not opened from a file.
${runtime}`;
}

/**
 * A web page that plays a document with the runtime, with nothing else to load: its .aia goes inside. It plays a
 * scene over and over (a scene that plays once starts again a second after its end); with no scene, it shows the
 * setup, and the page's player (window.player) plays what is asked.
 * @param {Doc} doc @param {Record<string, string>} assets data URLs by name @param {string | undefined} scene
 * @param {string} runtime the bundled runtime
 */
function htmlPage(doc, assets, scene, runtime) {
  /** @param {string} text */
  const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const file = JSON.stringify(aiaFileOf(doc, assets)).replace(/</g, '\\u003c');
  const clip = scene ? findObject(doc, scene) : undefined;
  const again = clip && (clip.loop ?? 'once') === 'once' ? (Number(clip.duration ?? 1) + 1) * 1000 : 0;
  const name = JSON.stringify(scene ?? '').replace(/</g, '\\u003c');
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
<script type="application/json" id="aia-file">${file}</script>
<script>
${runtime}</script>
<script>
window.player = aiaRuntime.open(document.getElementById('aia'), JSON.parse(document.getElementById('aia-file').textContent));
${scene ? `player.play(${name});${again ? `\nsetInterval(() => player.play(${name}), ${again});` : ''}` : ''}
</script>
</body>
</html>
`;
}
