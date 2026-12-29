// Measures on the artboard, for the AI to draw with numbers instead of guessing from a picture: the exact box of a
// part or a layer where it is drawn (curves by their extremes, not their handles; through every layer transform), and
// its center. What the AI reads is always in artboard coordinates, whatever layers are moved, turned or scaled.

import { findObject, childrenOf, subtree } from './document.js';
import { DEFAULTS, kept } from './draw.js';
import { apply, controlsOf, holeOutlinesOf, IDENTITY, multiply, outlineOf, stretchesIn } from './geometry.js';
import { cuttingLeaves, masksOf, shapeLeaves, shapeOf } from './masks.js';
import { resolveDoc } from './points.js';
import { isLayer, worldOf } from './transform.js';
import { isDrawn, switchHiding, variantOf, variantsHolding } from './switches.js';
import { boneOnArtboard } from './skeleton.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./geometry.js').Box} Box
 * @typedef {import('./geometry.js').Point} Point
 * @typedef {import('./geometry.js').Matrix} Matrix
 * @typedef {import('./geometry.js').Vertex} Vertex
 * @typedef {{ id: string, type: string, box: Box | null, center: Point | null, shown: boolean, hiddenBy: string | null, cutBy: string | null, seen: Box | null }} Measure
 *   hiddenBy: the switch that does not show it (it is in another variant), or null; cutBy: a mask it goes out of,
 *   or null, and seen: the box of what shows of it then (null: nothing does), by the box of the mask's shape
 */

/**
 * Where one coordinate of a cubic stretch turns back (0 < t < 1): the roots of its derivative.
 * @param {number} p0 @param {number} p1 @param {number} p2 @param {number} p3 @returns {number[]}
 */
function turningPoints(p0, p1, p2, p3) {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  /** @type {number[]} */
  let roots;
  if (Math.abs(a) < 1e-9) roots = Math.abs(b) < 1e-9 ? [] : [-c / b];
  else {
    const d = b * b - 4 * a * c;
    if (d < 0) return [];
    const s = Math.sqrt(d);
    roots = [(-b + s) / (2 * a), (-b - s) / (2 * a)];
  }
  return roots.filter((t) => t > 0 && t < 1);
}

/** @param {number} p0 @param {number} p1 @param {number} p2 @param {number} p3 @param {number} t */
const cubicAt = (p0, p1, p2, p3, t) => {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
};

/** The box around some points, or null. @param {Point[]} points @returns {Box | null} */
function boxAround(points) {
  if (!points.length) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The box around some boxes, or null. @param {(Box | null)[]} boxes @returns {Box | null} */
export function unionBox(boxes) {
  return boxAround(boxes.flatMap((b) => (b ? [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y + b.height }] : [])));
}

/**
 * The exact box of an outline as drawn through a matrix: its vertices and where its curves turn back. An affine map
 * of a cubic is the cubic of the mapped controls, so the curve is mapped first and measured after.
 * @param {Vertex[]} vertices @param {boolean} closed @param {Matrix} m
 * @returns {Box | null}
 */
export function outlineBox(vertices, closed, m) {
  /** @type {Point[]} */
  const points = vertices.map((v) => apply(m, v));
  for (let i = 0; i < stretchesIn(vertices.length, closed); i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    if (!a.out && !b.in) continue;
    const [p0, p1, p2, p3] = controlsOf(vertices, i).map((p) => apply(m, p));
    for (const t of [...turningPoints(p0.x, p1.x, p2.x, p3.x), ...turningPoints(p0.y, p1.y, p2.y, p3.y)]) {
      points.push({ x: cubicAt(p0.x, p1.x, p2.x, p3.x, t), y: cubicAt(p0.y, p1.y, p2.y, p3.y, t) });
    }
  }
  return boxAround(points);
}

/**
 * Where an object is on the artboard: a part's outline (as drawn, followed stretches included), a layer's content
 * (an image layer's picture), or null when it draws no outline. Hidden content counts: it is measured where it would be.
 * @param {Doc} doc resolved (resolveDoc)
 * @param {DocObject} object
 * @returns {Box | null}
 */
export function artboardBox(doc, object) {
  if (object.type === 'image') {
    const w = Number(object.width ?? 100);
    const h = Number(object.height ?? 100);
    return outlineBox([{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }], true, worldOf(doc, object.id));
  }
  // A bone is where it goes, from its joint to its tip.
  if (object.type === 'bone') {
    const at = boneOnArtboard(doc, object);
    return at ? outlineBox([at.joint, at.tip], false, IDENTITY) : null;
  }
  // A switch is where the variant it shows is.
  if (object.type === 'switch') {
    const shown = variantOf(doc, object);
    const variant = shown === null ? undefined : findObject(doc, shown);
    return variant ? artboardBox(doc, variant) : null;
  }
  // A mask is where its shape is: nothing shows out of it.
  if (object.type === 'mask') {
    const shape = shapeOf(doc, object);
    return shape ? artboardBox(doc, shape) : null;
  }
  if (isLayer(object)) return unionBox(childrenOf(doc, object.id).map((child) => artboardBox(doc, child)));
  return outlineBox(outlineOf(object), object.closed !== false, worldOf(doc, object.id));
}

/** What two boxes share, or null when they only touch; a straight line has a box with no width or no height, and counts. @param {Box | null} a @param {Box | null} b @returns {Box | null} */
function sharedBox(a, b) {
  if (!a || !b) return null;
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  const [width, height] = [Math.min(a.x + a.width, b.x + b.width) - x, Math.min(a.y + a.height, b.y + b.height) - y];
  const apart = (/** @type {number} */ shared, /** @type {number} */ one, /** @type {number} */ other) => shared < 0 || (shared === 0 && one > 0 && other > 0);
  return apart(width, a.width, b.width) || apart(height, a.height, b.height) ? null : { x, y, width, height };
}

/** The box of what a mask's shape lets show, or null when nothing. @param {Doc} doc resolved @param {DocObject} mask @param {import('./masks.js').Shown} [shown] */
function windowBox(doc, mask, shown) {
  const world = worldOf(doc, mask.id);
  return unionBox(
    cuttingLeaves(shapeLeaves(doc, mask, shown)).map(({ object: o, m }) => {
      const [w, h] = [Number(o.width ?? 100), Number(o.height ?? 100)];
      const vertices = o.type === 'image' ? [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }] : outlineOf(o);
      return outlineBox(vertices, true, multiply(world, m));
    }),
  );
}

/**
 * The measures of some objects (all of them, in tree order, when no ids are given), in artboard coordinates.
 * @param {Doc} doc @param {string[]} [ids]
 * @returns {Measure[]}
 */
export function measure(doc, ids) {
  const resolved = resolveDoc(doc);
  // Clips and params are not drawn, so they have no place.
  const objects = (ids ? ids.map((id) => findObject(resolved, id)) : resolved.objects).filter((o) => !!o && o.type !== 'clip' && o.type !== 'param');
  return /** @type {DocObject[]} */ (objects).map((o) => {
    const box = artboardBox(resolved, o);
    // Its own place is told whole, to work on it; what a mask cuts of it, apart.
    /** @type {string | null} */
    let cutBy = null;
    let seen = box;
    for (const mask of masksOf(resolved, o)) {
      const shows = sharedBox(seen, windowBox(resolved, mask));
      if (seen && (!shows || Math.abs(shows.width - seen.width) > 0.05 || Math.abs(shows.height - seen.height) > 0.05)) cutBy ??= mask.id;
      seen = shows;
    }
    return {
      id: o.id,
      type: o.type,
      box,
      center: box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null,
      shown: isDrawn(resolved, o),
      hiddenBy: switchHiding(resolved, o),
      cutBy,
      seen,
    };
  });
}

/**
 * How far a miter goes at the sharpest corner of an outline, in half stroke widths. SVG cuts one over 4. Points are
 * taken as pathData writes them (to 0.01), and a stretch with no length is no corner: the ones around it meet.
 * @param {Vertex[]} vertices @param {boolean} closed
 */
function miterReach(vertices, closed) {
  /** The way from the first of some points to the next one elsewhere, or null. @param {{ x: number, y: number }[]} points */
  const way = ([from, ...others]) => {
    const to = others.find((p) => p.x !== from.x || p.y !== from.y);
    if (!to) return null;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
  };
  const written = (/** @type {number} */ n) => Math.round(n * 100) / 100;
  /** @type {Record<'leaves' | 'arrives', { x: number, y: number }>[]} */
  const stretches = [];
  for (let i = 0; i < stretchesIn(vertices.length, closed); i++) {
    const points = controlsOf(vertices, i).map((p) => ({ x: written(p.x), y: written(p.y) }));
    const leaves = way(points);
    const back = way(points.reverse());
    if (leaves && back) stretches.push({ leaves, arrives: { x: -back.x, y: -back.y } });
  }
  const ring = closed && vertices.length > 2;
  let reach = 1;
  stretches.forEach(({ arrives: a }, i) => {
    const next = stretches[i + 1] ?? (ring ? stretches[0] : null);
    if (!next) return;
    const b = next.leaves;
    // The half of the inner angle has this sine: 1 in a straight line, 0 in a full turn back.
    const sine = Math.sqrt(Math.max(0, (1 + a.x * b.x + a.y * b.y) / 2));
    if (sine >= 0.25) reach = Math.max(reach, 1 / sine);
  });
  return reach;
}

/**
 * The box a part or an image layer paints on the artboard, its stroke included as its layers scale it, or null when
 * it paints nothing: only what the masks it is in let show.
 * @param {Doc} doc resolved @param {DocObject} o @param {string[]} [only] what is drawn, when not all is @returns {Box | null}
 */
export function paintedBox(doc, o, only) {
  return seenBox(doc, o, wholeBox(doc, o), only ? { keep: kept(doc, only), showing: variantsHolding(doc, only) } : {});
}

/**
 * What the masks over an object let show of a box, by the boxes of their shapes; null when nothing.
 * @param {Doc} doc resolved @param {DocObject} o @param {Box | null} box on the artboard @param {import('./masks.js').Shown} [shown]
 */
export function seenBox(doc, o, box, shown) {
  return masksOf(doc, o, shown?.keep).reduce((/** @type {Box | null} */ b, mask) => sharedBox(b, windowBox(doc, mask, shown)), box);
}

/** The box a part or an image layer paints, whatever masks it is in. @param {Doc} doc resolved @param {DocObject} o @returns {Box | null} */
function wholeBox(doc, o) {
  if (o.type === 'image') return typeof o.src === 'string' ? artboardBox(doc, o) : null;
  const filled = o.fill !== null && o.fillOpacity !== 0;
  const width = o.stroke === null || o.strokeOpacity === 0 ? 0 : Number(o.strokeWidth ?? DEFAULTS.strokeWidth);
  if (!filled && !(width > 0)) return null;
  const m = worldOf(doc, o.id);
  const closed = o.closed !== false;
  const outlines = [{ vertices: outlineOf(o), closed }, ...(closed ? holeOutlinesOf(o).map((vertices) => ({ vertices, closed: true })) : [])];
  const box = unionBox(outlines.map((l) => outlineBox(l.vertices, l.closed, m)));
  if (!box || !(width > 0)) return box;
  const corners = (o.strokeJoin ?? DEFAULTS.strokeJoin) === 'miter' ? Math.max(...outlines.map((l) => miterReach(l.vertices, l.closed))) : 1;
  const reach = (width / 2) * Math.max(corners, (o.strokeCap ?? DEFAULTS.strokeCap) === 'square' ? Math.SQRT2 : 1);
  // A circle of that radius through the layers' transform.
  const x = reach * Math.hypot(m[0], m[2]);
  const y = reach * Math.hypot(m[1], m[3]);
  return { x: box.x - x, y: box.y - y, width: box.width + 2 * x, height: box.height + 2 * y };
}

/**
 * The parts and pictures that paint nothing in a region of the artboard, the ones with no paint too. A picture made with resvg must leave them out
 * (`out` of drawDocument): a cut or see-through layer far out of it ends the whole process, not only the picture.
 * @param {Doc} doc posed as it is drawn @param {Box} region @returns {Set<string>}
 */
export function outOf(doc, region) {
  const at = resolveDoc(doc);
  const out = at.objects.filter((o) => {
    if (o.type !== 'path' && o.type !== 'image') return false;
    const box = wholeBox(at, o);
    return !box || (box.x > region.x + region.width || box.y > region.y + region.height || box.x + box.width < region.x || box.y + box.height < region.y);
  });
  return new Set(out.map((o) => o.id));
}

/** The parts and image layers drawn at a moment. @param {Doc} doc resolved @param {string[] | undefined} only */
export function painted(doc, only) {
  const showing = only ? variantsHolding(doc, only) : undefined;
  const inside = only ? new Set(only.flatMap((id) => subtree(doc, id).map((o) => o.id))) : null;
  return doc.objects.filter((o) => (o.type === 'path' || o.type === 'image') && (!inside || inside.has(o.id)) && isDrawn(doc, o, showing));
}

/** The box of all that is drawn at a moment. @param {Doc} posed @param {string[] | undefined} only @returns {Box | null} */
export function drawnBox(posed, only) {
  const doc = resolveDoc(posed);
  return unionBox(painted(doc, only).map((o) => paintedBox(doc, o, only)));
}
