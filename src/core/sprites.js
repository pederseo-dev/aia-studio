// A sprite sheet for 2D games (decision 20 in docs/roadmap.md): the frames of one or more clips side by side in one
// PNG, and a JSON that says where each one is, as Aseprite writes it (its "array" form). The game only copies frames
// already drawn: no bones, no vectors. One plan for the export (core/export.js) and for the editor's Export, which
// says the same frames and sizes before making the files.
//
// Every frame has the same size and frames the same place: the box of what is drawn in all the frames of all the
// clips, strokes included, in whole pixels, with one clear pixel around. So the character neither shakes nor is cut
// when the game goes from one clip to another, and one pivot is right for all.

import { childrenOf, findObject, subtree } from './document.js';
import { drawingsOf } from './drawings.js';
import { DEFAULTS, toSvg } from './draw.js';
import { apply, verticesOf } from './geometry.js';
import { drawnBox, outOf, painted, paintedBox, unionBox } from './measure.js';
import { pointOf, POINT_REF, resolveDoc } from './points.js';
import { HOLD, NOW_AND_THEN, evaluate, isPose } from './pose.js';
import { posedDoc } from './skeleton.js';
import { worldOf } from './transform.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./geometry.js').Box} Box
 * @typedef {{ clips?: string[], ids?: string[], fps?: number, scale?: number, padding?: number, pivot?: string, switches?: Record<string, string>, tint?: string[] }} SpriteOptions
 *   clips: scenes, puppet clips or poses, in the sheet's order (none: the drawing, still); ids: draw only these
 *   objects; fps: frames a second (SPRITE_FPS); scale: px per unit (1); padding: clear px between frames and around
 *   the sheet (SPRITE_PADDING); pivot: "part.point", or "x,y" on the artboard (none: the frame's bottom center);
 *   switches: the variant each switch shows, as if the document had it (a clip that keys the switch wins); tint:
 *   parts and layers for a second sheet, in grays, that the game colors
 * @typedef {{ name: string, doc: Doc, x: number, y: number, ms: number }} SpriteFrame
 *   doc: the drawing at its moment; x, y: where it goes in the sheet, in px; ms: how long it shows
 * @typedef {{ name: string, from: number, to: number, loop: string, pose: boolean, seconds: number, jumps: boolean }} SpriteTag
 *   the frames of a clip; jumps: a loop that does not end as it starts, so its cycle shows a jump
 * @typedef {{ frames: SpriteFrame[], tags: SpriteTag[], width: number, height: number, sheet: { width: number, height: number }, region: Box, pivot: { x: number, y: number }, scale: number, only: string[] | undefined, tint: Set<string> | null, darkTint: boolean }} SpritePlan
 *   width, height: a frame's, in px; region: what each frame shows of the artboard; pivot: in px of the frame;
 *   tint: what the second sheet has, with all that is inside; darkTint: its fills are dark, so any color comes out dark
 */

export const SPRITE_FPS = 12;
export const SPRITE_PADDING = 2;
/** The longest side of a sheet, in px. */
const SHEET_MAX = 4096;
const FPS_MAX = 60;
const PADDING_MAX = 64;
const FRAMES_MAX = 2000;

/**
 * The moments of a clip's frames and how long each shows, by its loop. A loop's frames share its whole length and
 * leave out its end, which is its start again. A clip that plays once has its first and last moments. A pingpong is
 * only the way there, both ends included: the game plays it back. A pose is its end.
 * A loop's times shown add up to its length (rounded to whole ms over the clip, not frame by frame); the others have
 * one frame more, as the end shows too.
 * With as many frames a second as the document has drawings, they are its drawings: each at its time, and the end.
 * @param {DocObject} clip @param {number} fps @param {number} [drawings] the document's a second, if any
 * @returns {{ times: number[], ms: number[] }}
 */
export function spriteTimes(clip, fps, drawings = 0) {
  const duration = Number(clip.duration ?? 1);
  if (isPose(clip)) return { times: [duration], ms: [Math.round(1000 / fps)] };
  if (drawings === fps) {
    const whole = duration * fps;
    const steps = Math.max(1, clip.loop === 'loop' ? Math.round(whole) : Math.ceil(whole - 1e-6));
    const starts = Array.from({ length: steps }, (_, i) => Math.round((i / fps) * 1e9) / 1e9);
    const until = [...starts.slice(1), duration];
    const ms = starts.map((t, i) => Math.max(1, Math.round(until[i] * 1000) - Math.round(t * 1000)));
    return clip.loop === 'loop' ? { times: starts, ms } : { times: [...starts, duration], ms: [...ms, Math.round(1000 / fps)] };
  }
  const steps = Math.max(1, Math.round(duration * fps));
  const count = clip.loop === 'loop' ? steps : steps + 1;
  const at = (/** @type {number} */ i) => Math.round((i * duration * 1000) / steps);
  return {
    // Without float noise: a moment just before a key would still show what the key changes at once.
    times: Array.from({ length: count }, (_, i) => Math.min(duration, Math.round(((i * duration) / steps) * 1e9) / 1e9)),
    ms: Array.from({ length: count }, (_, i) => Math.max(1, at(i + 1) - at(i))),
  };
}

/** Whether any of some objects paints something at a moment. @param {Doc} posed @param {Set<string>} ids @param {string[] | undefined} only */
const paintsAny = (posed, ids, only) => {
  const doc = resolveDoc(posed);
  return painted(doc, only).some((o) => ids.has(o.id) && paintedBox(doc, o, only));
};
/**
 * The pivot on the artboard, in the setup: a named point of a part, or a place.
 * @param {Doc} doc @param {string} pivot @returns {{ x: number, y: number } | { problem: string }}
 */
function pivotOn(doc, pivot) {
  const place = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(pivot);
  if (place) return { x: Number(place[1]), y: Number(place[2]) };
  const how = 'the pivot is a named point of a part (shoe_l.sole) or a place on the artboard (400,560)';
  if (!POINT_REF.test(pivot)) return { problem: `"${pivot}" is not a pivot: ${how}` };
  const resolved = resolveDoc(doc);
  const found = pointOf(resolved, pivot);
  if (found) return apply(worldOf(resolved, found.part.id), found.vertex);
  const [part] = pivot.split('.');
  const object = findObject(doc, part);
  const names = object?.type === 'path' ? verticesOf(object).flatMap((v) => (v.name ? [`${part}.${v.name}`] : [])) : [];
  const there = object?.type !== 'path' ? `there is no part "${part}"` : `${part} has ${names.length ? `these points: ${names.join(', ')}` : 'no named points'}`;
  return { problem: `There is no point "${pivot}" (${there}); ${how}` };
}

/**
 * The document with other variants shown, or what is wrong. The document itself does not change.
 * @param {Doc} doc @param {Record<string, string>} switches @returns {Doc | { problem: string }}
 */
function withVariants(doc, switches) {
  for (const [id, variant] of Object.entries(switches)) {
    const object = findObject(doc, id);
    if (object?.type !== 'switch') {
      const all = doc.objects.filter((o) => o.type === 'switch').map((o) => o.id);
      return { problem: `There is no switch called "${id}" (switches: ${all.join(', ') || 'none'})` };
    }
    const variants = childrenOf(doc, id).map((o) => o.id);
    if (!variants.includes(variant)) return { problem: `${id} has no variant "${variant}" (variants: ${variants.join(', ') || 'none'})` };
  }
  return { ...doc, objects: doc.objects.map((o) => (Object.hasOwn(switches, o.id) ? { ...o, active: switches[o.id] } : o)) };
}

/** How light a color is, 0 to 255. @param {string} color "#rrggbb" */
const lightness = (color) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
};
/** Under this, a gray times a color is too dark to tell the color. */
const DARK = 150;

/**
 * The rows and columns that make the sheet nearest to a square: the shortest longer side, then the least room.
 * @param {number} count @param {number} width @param {number} height a frame's @param {number} padding
 */
function layout(count, width, height, padding) {
  let best = { columns: 1, width: Infinity, height: Infinity };
  for (let columns = 1; columns <= count; columns++) {
    const w = padding + columns * (width + padding);
    const h = padding + Math.ceil(count / columns) * (height + padding);
    const [side, bestSide] = [Math.max(w, h), Math.max(best.width, best.height)];
    if (side < bestSide || (side === bestSide && w * h < best.width * best.height)) best = { columns, width: w, height: h };
  }
  return best;
}

/**
 * The sheet to make, each option checked: a plan, or a problem that says what is wrong.
 * @param {Doc} doc @param {SpriteOptions} options @returns {SpritePlan | { problem: string }}
 */
export function spritePlan(doc, { clips = [], ids = [], fps = drawingsOf(doc) || SPRITE_FPS, scale = 1, padding = SPRITE_PADDING, pivot, switches = {}, tint = [] }) {
  if (!Number.isInteger(fps) || fps < 1 || fps > FPS_MAX) return { problem: `The fps is a whole number from 1 to ${FPS_MAX}` };
  if (!Number.isFinite(scale) || scale <= 0) return { problem: 'The scale is a number above 0' };
  if (!Number.isInteger(padding) || padding < 0 || padding > PADDING_MAX) return { problem: `The padding is a whole number of px from 0 to ${PADDING_MAX}` };
  const all = doc.objects.filter((o) => o.type === 'clip').map((o) => o.id);
  for (const [i, id] of clips.entries()) {
    if (!all.includes(id)) return { problem: `There is no clip called "${id}" (clips: ${all.join(', ') || 'none'})` };
    if (clips.indexOf(id) !== i) return { problem: `${id} is twice in the clips: each goes once in the sheet` };
  }
  for (const id of tint) {
    const type = findObject(doc, id)?.type;
    if (!type) return { problem: `There is no part or layer called "${id}" to tint` };
    if (type === 'clip' || type === 'param' || type === 'bone') return { problem: `${id} is a ${type}: what is tinted is a part or a layer` };
  }
  const varied = Object.keys(switches).length ? withVariants(doc, switches) : doc;
  if ('problem' in varied) return { problem: String(varied.problem) };
  doc = /** @type {Doc} */ (varied);
  const place = pivot === undefined ? null : pivotOn(doc, pivot);
  if (place && 'problem' in place) return { problem: String(place.problem) };
  const spot = /** @type {{ x: number, y: number } | null} */ (place);

  const clear = { ...doc, meta: { ...doc.meta, background: null } };
  const only = ids.length ? ids : undefined;
  /** @type {{ name: string, doc: Doc, ms: number }[]} */
  const drawn = [];
  /** @type {SpriteTag[]} */
  const tags = [];
  if (!clips.length) drawn.push({ name: 'setup 0', doc: clear, ms: Math.round(1000 / fps) });
  const films = clips.map((id) => ({ id, clip: /** @type {DocObject} */ (findObject(doc, id)) }));
  // Counted before they are made: a clip can be as long as one likes.
  const count = films.reduce((n, { clip }) => n + (isPose(clip) ? 1 : Math.max(1, Math.round(Number(clip.duration ?? 1) * fps)) + (clip.loop === 'loop' ? 0 : 1)), 0);
  if (count > FRAMES_MAX) return { problem: `${count} frames is over ${FRAMES_MAX}: use a lower fps (now ${fps}) or fewer clips` };
  // A whole turn ends where it starts, though it leaves a transform that does nothing.
  const looks = (/** @type {Doc} */ posed) => toSvg(posed, { only }).replaceAll(' transform="matrix(1 0 0 1 0 0)"', '');
  for (const { id, clip } of films) {
    const { times, ms } = spriteTimes(clip, fps, drawingsOf(doc));
    const at = (/** @type {number} */ t) => posedDoc(clear, evaluate(clear, { clip: id, t }));
    const from = drawn.length;
    times.forEach((t, i) => drawn.push({ name: `${id} ${i}`, doc: at(t), ms: ms[i] }));
    const loop = clip.loop === NOW_AND_THEN || clip.loop === HOLD ? 'once' : String(clip.loop ?? 'once');
    const seconds = Number(clip.duration ?? 1);
    const pose = isPose(clip);
    const jumps = !pose && loop === 'loop' && looks(at(seconds)) !== looks(drawn[from].doc);
    tags.push({ name: id, from, to: drawn.length - 1, loop, pose, seconds, jumps });
  }

  for (const id of tint) {
    const inside = new Set(subtree(doc, id).map((o) => o.id));
    if (!drawn.some((f) => paintsAny(f.doc, inside, only))) {
      return { problem: `${id} is not drawn in these frames, so there is nothing to tint (hidden, in a variant that does not show, or left out by the ids)` };
    }
  }
  const tinted = new Set(tint.flatMap((id) => subtree(doc, id).map((o) => o.id)));
  const fills = doc.objects.filter((o) => tinted.has(o.id) && o.type === 'path' && o.fill !== null).map((o) => lightness(String(o.fill ?? DEFAULTS.fill)));

  const box = unionBox(drawn.map((f) => drawnBox(f.doc, only)));
  if (!box) return { problem: only ? `${only.join(', ')} ${only.length === 1 ? 'draws' : 'draw'} nothing to export` : 'There is nothing drawn to export' };
  // In px of the scale, whole, with one clear pixel on each side (the tiny part taken off is only float noise).
  const x0 = Math.floor(box.x * scale + 1e-6) - 1;
  const y0 = Math.floor(box.y * scale + 1e-6) - 1;
  const width = Math.ceil((box.x + box.width) * scale - 1e-6) + 1 - x0;
  const height = Math.ceil((box.y + box.height) * scale - 1e-6) + 1 - y0;
  const { columns, ...sheet } = layout(drawn.length, width, height, padding);
  if (sheet.width > SHEET_MAX || sheet.height > SHEET_MAX) {
    return { problem: `The sheet would be ${sheet.width} × ${sheet.height} px (${drawn.length} frames of ${width} × ${height}), over ${SHEET_MAX}: use a smaller scale (now ${scale}), a lower fps (now ${fps}) or fewer clips` };
  }
  return {
    frames: drawn.map((f, i) => ({ ...f, x: padding + (i % columns) * (width + padding), y: padding + Math.floor(i / columns) * (height + padding) })),
    tags,
    width,
    height,
    sheet,
    region: { x: x0 / scale, y: y0 / scale, width: width / scale, height: height / scale },
    pivot: spot ? { x: Math.round(spot.x * scale) - x0, y: Math.round(spot.y * scale) - y0 } : { x: Math.round(width / 2), y: height },
    scale,
    only,
    tint: tint.length ? tinted : null,
    darkTint: fills.length > 0 && Math.max(...fills) < DARK,
  };
}

// The tint sheet: only what is seen of some parts, in grays. What covers them has to cut them, half-covered pixels
// included, so the whole drawing is painted in two numbers instead of colors, over black: green says how much of each
// pixel is of the tinted parts, red how much light they give there. tintPixels turns them into gray and opacity.

/** A tinted part's color painted as its two numbers. @param {string} color */
const coded = (color) => `#${lightness(color).toString(16).padStart(2, '0')}ff00`;

/** The document as the tint sheet paints it. @param {Doc} doc @param {Set<string>} tint @returns {Doc} */
const codedDoc = (doc, tint) => ({
  ...doc,
  objects: doc.objects.map((o) => {
    if (o.type !== 'path') return o;
    const paint = (/** @type {unknown} */ color, /** @type {string} */ none) => (color === null ? null : tint.has(o.id) ? coded(String(color ?? none)) : '#000000');
    return { ...o, fill: paint(o.fill, DEFAULTS.fill), stroke: paint(o.stroke, DEFAULTS.stroke) };
  }),
});

/** The same for pictures: a tinted one, and one that is not. */
const CODED_PICTURES =
  '<filter id="tinted" color-interpolation-filters="sRGB"><feColorMatrix values="0.2126 0.7152 0.0722 0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 1 0"/></filter>' +
  '<filter id="covers" color-interpolation-filters="sRGB"><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0"/></filter>';

/**
 * The tint sheet's pixels, in place, from the ones its SVG paints (tintSvg): gray, clear where the tinted parts are
 * not seen.
 * @param {Uint8Array | Uint8ClampedArray} pixels RGBA
 */
export function tintPixels(pixels) {
  for (let i = 0; i < pixels.length; i += 4) {
    const seen = pixels[i + 1];
    const gray = seen ? Math.min(255, Math.round((pixels[i] * 255) / seen)) : 0;
    pixels[i] = pixels[i + 1] = pixels[i + 2] = gray;
    pixels[i + 3] = seen;
  }
}

/**
 * The tint sheet's SVG, with the same frames in the same places: its pixels go through tintPixels.
 * @param {SpritePlan} plan with a tint @param {(src: string) => string | null} assetUrl
 */
export function tintSvg(plan, assetUrl) {
  const tint = plan.tint ?? new Set();
  const svg = sheetSvg({ ...plan, frames: plan.frames.map((f) => ({ ...f, doc: codedDoc(f.doc, tint) })) }, assetUrl).replace(
    /<g data-id="([^"]*)"([^>]*)>(?=<use )/g,
    (_, id, rest) => `<g data-id="${id}"${rest} filter="url(#${tint.has(id) ? 'tinted' : 'covers'})">`,
  );
  const start = svg.indexOf('>') + 1;
  return `${svg.slice(0, start)}<defs>${CODED_PICTURES}</defs><rect width="100%" height="100%" fill="#000000"/>${svg.slice(start)}`;
}

/**
 * The whole sheet as one SVG, each frame in its place, clear around. A picture used by many frames goes in once.
 * @param {SpritePlan} plan @param {(src: string) => string | null} assetUrl
 */
export function sheetSvg({ frames, width, height, sheet, region, only }, assetUrl) {
  /** @type {Map<string, string>} an <image> → its id */
  const pictures = new Map();
  const cells = frames.map((f) => {
    const drawn = toSvg(f.doc, { assetUrl, only, out: outOf(f.doc, region) });
    const inner = drawn.slice(drawn.indexOf('>') + 1, drawn.lastIndexOf('</svg>')).replace(/<image [^>]*\/>/g, (image) => {
      if (!pictures.has(image)) pictures.set(image, `picture-${pictures.size}`);
      return `<use href="#${pictures.get(image)}"/>`;
    });
    return `<svg x="${f.x}" y="${f.y}" width="${width}" height="${height}" viewBox="${region.x} ${region.y} ${region.width} ${region.height}" preserveAspectRatio="none">${inner}</svg>`;
  });
  const defs = [...pictures].map(([image, id]) => image.replace('<image ', `<image id="${id}" `)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sheet.width}" height="${sheet.height}" viewBox="0 0 ${sheet.width} ${sheet.height}">${defs ? `<defs>${defs}</defs>` : ''}${cells.join('')}</svg>`;
}

/**
 * The sheet's JSON, as Aseprite's "array" form: the frames, a tag for each clip and the pivot as a slice.
 * @param {SpritePlan} plan @param {string} image the PNG's file name, next to the JSON @param {string} [tintImage] the tint sheet's
 */
export function sheetJson({ frames, tags, width: w, height: h, sheet, pivot, scale }, image, tintImage) {
  const lines = frames.map((f) =>
    JSON.stringify({
      filename: f.name,
      frame: { x: f.x, y: f.y, w, h },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w, h },
      sourceSize: { w, h },
      duration: f.ms,
    }),
  );
  const meta = {
    app: 'aia-studio',
    image,
    ...(tintImage ? { tintImage } : {}),
    format: 'RGBA8888',
    size: { w: sheet.width, h: sheet.height },
    scale: String(scale),
    frameTags: tags.map((t) => ({
      name: t.name,
      from: t.from,
      to: t.to,
      direction: t.loop === 'pingpong' && !t.pose ? 'pingpong' : 'forward',
      ...(t.loop === 'once' && !t.pose ? { repeat: '1' } : {}),
    })),
    slices: [{ name: 'pivot', keys: [{ frame: 0, bounds: { x: 0, y: 0, w, h }, pivot }] }],
  };
  // One frame a line: short to read, and to see what changed.
  return `{ "frames": [\n${lines.join(',\n')}\n],\n"meta": ${JSON.stringify(meta, null, 2)} }\n`;
}
