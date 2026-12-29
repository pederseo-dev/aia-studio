// Mask layers (decision 23 in docs/roadmap.md): a layer whose bottom layer is a shape, and the ones over it show only
// inside it. One rule for every side: drawing (draw.js), measuring (measure.js) and picking (pick.js) ask here what the
// shape is, where it is and in which order everything is painted.
//
// The shape's fills go under what is cut and its strokes over it, so its parts are painted in two turns. Their order
// among themselves stays: a stroke with a fill of the shape over it is covered there in both turns.

import { childrenOf, findObject } from './document.js';
import { apply, IDENTITY, insidePolygon, multiply, sampledOutline, windingAt } from './geometry.js';
import { strokedOutlines } from './points.js';
import { variantsDrawn } from './switches.js';
import { invert, isLayer, layerMatrix, worldOf } from './transform.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./geometry.js').Matrix} Matrix
 * @typedef {import('./geometry.js').Point} Point
 * @typedef {{ showing?: import('./switches.js').Showing, keep?: Set<string> | null }} Shown
 *   showing: variants drawn instead of the ones the switches show; keep: only these objects are drawn (null: all)
 * @typedef {{ object: DocObject, m: Matrix, opacity: number }} Leaf a part or a picture of a mask's shape, from its layer's
 *   coordinates (a picture's own) to the mask's, and the opacity its layers give it
 * @typedef {{ part: DocObject, turn: 'all' | 'fill' | 'stroke' }} Painted a part in the order it is painted: whole, or only
 *   its fill or its stroke (a mask's shape)
 */

/** The layer a mask cuts with: the one at the back. @param {Doc} doc @param {DocObject} mask @returns {DocObject | undefined} */
export const shapeOf = (doc, mask) => childrenOf(doc, mask.id)[0];

/** Whether what a mask cuts with is drawn, when only some objects are. A mask as the shape cuts with its own. @param {Doc} doc @param {DocObject} mask @param {Set<string> | null | undefined} keep */
export function keepsShape(doc, mask, keep) {
  let shape = shapeOf(doc, mask);
  while (shape?.type === 'mask') shape = shapeOf(doc, shape);
  return !keep || (!!shape && keep.has(shape.id));
}

/** The mask an object is a layer of, over its shape, or null. @param {Doc} doc @param {DocObject} object */
function maskOver(doc, object) {
  const parent = object.parent ? findObject(doc, object.parent) : undefined;
  return parent?.type === 'mask' && shapeOf(doc, parent) !== object ? parent : null;
}

/**
 * The masks that cut an object, the innermost first. With `keep`, one whose shape is not drawn does not cut.
 * @param {Doc} doc @param {DocObject} object @param {Set<string> | null} [keep] @returns {DocObject[]}
 */
export function masksOf(doc, object, keep) {
  /** @type {DocObject[]} */
  const masks = [];
  for (let o = /** @type {DocObject | undefined} */ (object); o; o = o.parent ? findObject(doc, o.parent) : undefined) {
    const mask = maskOver(doc, o);
    if (mask && keepsShape(doc, mask, keep)) masks.push(mask);
  }
  return masks;
}

/**
 * The parts and pictures a mask's shape draws, bottom first. A mask as the shape is its own shape.
 * @param {Doc} doc resolved @param {DocObject} mask @param {Shown} [shown] @returns {Leaf[]}
 */
export function shapeLeaves(doc, mask, { showing, keep } = {}) {
  /** @type {Leaf[]} */
  const leaves = [];
  /** @param {DocObject | undefined} o @param {Matrix} m @param {number} opacity */
  const walk = (o, m, opacity) => {
    if (!o || o.visible === false || (keep && !keep.has(o.id))) return;
    if (!isLayer(o)) {
      if (o.type === 'path') leaves.push({ object: o, m, opacity });
      return;
    }
    const inside = multiply(m, layerMatrix(doc, o));
    const through = opacity * Number(o.opacity ?? 1);
    if (o.type === 'image') {
      if (typeof o.src === 'string') leaves.push({ object: o, m: inside, opacity: through });
      return;
    }
    if (o.type === 'mask') return walk(shapeOf(doc, o), inside, through);
    const variants = o.type === 'switch' ? variantsDrawn(doc, o, showing) : null;
    for (const child of childrenOf(doc, o.id)) if (!variants || variants.includes(child.id)) walk(child, inside, through);
  };
  walk(shapeOf(doc, mask), IDENTITY, 1);
  return leaves;
}

/** The leaves a shape cuts with: what it fills, or with nothing filled, its closed lines. @param {Leaf[]} leaves */
export function cuttingLeaves(leaves) {
  const filled = leaves.filter(({ object: o }) => o.type === 'image' || o.fill !== null);
  return filled.length ? filled : leaves.filter(({ object: o }) => o.closed !== false);
}

/** Whether a place (in the part's layer's coordinates) is inside a part's outline, by the rule it is filled with. @param {DocObject} part resolved @param {Point} p */
export function insidePart(part, p) {
  const outlines = strokedOutlines(part).filter((o) => o.vertices.length > 1);
  const [own, ...holes] = outlines;
  if (!own || own.hole !== -1) return false;
  // Holes are drawn (with even-odd) only on a closed part; anything else fills with non-zero, as SVG does.
  if (holes.length) return outlines.reduce((inside, o) => inside !== insidePolygon(sampledOutline(o.vertices, o.closed), p), false);
  return windingAt(sampledOutline(own.vertices, own.closed), p) !== 0;
}

/** Whether a place of the artboard shows through every mask over an object. @param {Doc} doc resolved @param {DocObject} object @param {Point} at @param {Shown} [shown] */
export function seenThrough(doc, object, at, shown) {
  return masksOf(doc, object).every((mask) => {
    const p = apply(invert(worldOf(doc, mask.id)), at);
    return cuttingLeaves(shapeLeaves(doc, mask, shown)).some((leaf) => insideLeaf(leaf, p));
  });
}

/** Whether a place (in the mask's coordinates) is inside a part's outline or a picture's frame. @param {Leaf} leaf @param {Point} p */
function insideLeaf({ object: o, m }, p) {
  const q = apply(invert(m), p);
  return o.type === 'image' ? q.x >= 0 && q.y >= 0 && q.x <= Number(o.width ?? 100) && q.y <= Number(o.height ?? 100) : insidePart(o, q);
}

/** Whether a leaf covers what is under it in its shape: a picture, or a part with a fill. @param {Leaf} leaf */
export const covers = ({ object: o }) => o.type === 'image' || (o.fill !== null && o.fillOpacity !== 0);

/**
 * Whether the stroke of a part of a mask's shape is covered at a place of the artboard by a fill of the shape over it.
 * @param {Doc} doc resolved @param {DocObject} part @param {Point} at @param {Shown} [shown]
 */
export function strokeCovered(doc, part, at, shown) {
  /** @type {DocObject | null} the outermost mask that has the part in its shape: the one that draws its stroke */
  let mask = null;
  for (let o = /** @type {DocObject | undefined} */ (part); o?.parent; ) {
    const parent = findObject(doc, o.parent);
    if (parent?.type === 'mask') {
      if (shapeOf(doc, parent) !== o) break;
      mask = parent;
    }
    o = parent;
  }
  if (!mask) return false;
  const leaves = shapeLeaves(doc, mask, shown);
  const own = leaves.findIndex((leaf) => leaf.object.id === part.id);
  const p = apply(invert(worldOf(doc, mask.id)), at);
  return own >= 0 && leaves.slice(own + 1).some((leaf) => covers(leaf) && insideLeaf(leaf, p));
}

/** Every part in the order it is painted, bottom first; a mask's shape comes twice, around what it cuts. @param {Doc} doc @returns {Painted[]} */
export function paintOrder(doc) {
  if (!doc.objects.some((o) => o.type === 'mask')) return doc.objects.filter((o) => o.type === 'path').map((part) => ({ part, turn: 'all' }));
  /** @type {Painted[]} */
  const order = [];
  /** @param {DocObject} o @param {Painted['turn']} turn */
  const walk = (o, turn) => {
    if (o.type === 'path') return void order.push({ part: o, turn });
    const [first, ...rest] = childrenOf(doc, o.id);
    if (o.type !== 'mask' || !rest.length) return [first, ...rest].forEach((child) => child && walk(child, turn));
    if (turn !== 'stroke') {
      walk(first, 'fill');
      for (const child of rest) walk(child, 'all');
    }
    if (turn !== 'fill') walk(first, 'stroke');
  };
  for (const o of childrenOf(doc, null)) walk(o, 'all');
  return order;
}
