// Measures on the artboard, for the AI to draw with numbers instead of guessing from a picture: the exact box of a
// part or a layer where it is drawn (curves by their extremes, not their handles; through every layer transform), and
// its center. What the AI reads is always in artboard coordinates, whatever layers are moved, turned or scaled.

import { findObject, childrenOf } from './document.js';
import { apply, controlsOf, IDENTITY, outlineOf, stretchesIn } from './geometry.js';
import { resolveDoc } from './points.js';
import { isLayer, worldOf } from './transform.js';
import { isDrawn, switchHiding, variantOf } from './switches.js';
import { boneOnArtboard } from './skeleton.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./geometry.js').Box} Box
 * @typedef {import('./geometry.js').Point} Point
 * @typedef {import('./geometry.js').Matrix} Matrix
 * @typedef {import('./geometry.js').Vertex} Vertex
 * @typedef {{ id: string, type: string, box: Box | null, center: Point | null, shown: boolean, hiddenBy: string | null }} Measure
 *   hiddenBy: the switch that does not show it (it is in another variant), or null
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
  if (isLayer(object)) return unionBox(childrenOf(doc, object.id).map((child) => artboardBox(doc, child)));
  return outlineBox(outlineOf(object), object.closed !== false, worldOf(doc, object.id));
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
    return {
      id: o.id,
      type: o.type,
      box,
      center: box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null,
      shown: isDrawn(resolved, o),
      hiddenBy: switchHiding(resolved, o),
    };
  });
}
