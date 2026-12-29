// What is drawn at a place of the artboard, for the tools that pick by place (Select Shape, Hide Edge): the parts
// there, topmost first, and the stretch of each stroke there. Places are on the artboard; each part is looked at in
// its layer's coordinates. A part counts where it is seen: hidden parts (or parts in hidden layers) do not, a stroke
// counts near a stretch it draws (not a hidden one, and only with some width and opacity), a fill counts inside what
// it fills, by the same rule as drawing (draw.js: an open outline is filled as if closed; even-odd with holes,
// non-zero without). Curves are sampled, and caps and joins are not looked at, so at the very edge of a stroke this
// may differ a little from what the browser draws. What a mask cuts does not count, and the strokes of its shape are
// over what it cuts.

import { apply } from './geometry.js';
import { DEFAULTS } from './draw.js';
import { stretchNear } from './edges.js';
import { insidePart, paintOrder, seenThrough, strokeCovered } from './masks.js';
import { kindOf } from './shapes.js';
import { invert, worldOf } from './transform.js';
import { isDrawn } from './switches.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./geometry.js').Point} Point
 * @typedef {import('./edges.js').Stretch} Stretch
 * @typedef {import('./shapes.js').PartKind} PartKind
 */


/** How much a matrix stretches lengths, at least and at most (its singular values). @param {import('./geometry.js').Matrix} m */
function stretchOf([a, b, c, d]) {
  const p = Math.hypot((a + d) / 2, (b - c) / 2);
  const q = Math.hypot((a - d) / 2, (b + c) / 2);
  return { least: Math.abs(p - q), most: p + q };
}

/**
 * The parts that count, topmost first, each with a place in its layer's coordinates and what finds a stroke there. The shape
 * of a mask comes twice: its strokes (over what it cuts), then its fills; a
 * stroke that a fill of the shape covers there comes with the fills. fill, stroke: which of the two counts now.
 * @param {Doc} doc @param {Point} at @param {number} reach @param {(part: DocObject) => boolean} include
 * @param {import('./switches.js').Showing} [showing]
 */
function* partsFromTop(doc, at, reach, include, showing) {
  for (const { part, turn } of paintOrder(doc).reverse()) {
    if (!include(part) || !seenThrough(doc, part, at, { showing })) continue;
    const world = worldOf(doc, part.id);
    const { least, most } = stretchOf(world);
    const half = Number(part.strokeWidth ?? DEFAULTS.strokeWidth) / 2;
    /**
     * The stretch of its stroke near the place, measured on the artboard (so a layer scaled more one way than the
     * other still gets the same reach both ways): looked for in the layer with room to spare, then checked.
     * @param {{ shownOnly?: boolean }} [options]
     */
    const strokeNear = (options) => {
      const hit = stretchNear(part, apply(invert(world), at), (reach + half * most) / (least || 1), options);
      if (!hit) return null;
      const q = apply(world, hit.point);
      return Math.hypot(q.x - at.x, q.y - at.y) <= reach + half * Math.sqrt(least * most) ? hit : null;
    };
    const covered = turn !== 'all' && strokeCovered(doc, part, at, { showing });
    yield { part, fill: turn !== 'stroke', stroke: turn === 'all' || (turn === 'fill') === covered, p: apply(invert(world), at), strokeNear };
  }
}

/** Whether a part draws a stroke that can be seen. @param {DocObject} part */
const seenStroke = (part) => part.stroke !== null && Number(part.strokeWidth ?? DEFAULTS.strokeWidth) > 0 && part.strokeOpacity !== 0;

/** Whether a place (in the part's layer's coordinates) is inside what a part fills. @param {DocObject} part @param {Point} p */
function filledAt(part, p) {
  return part.fill !== null && part.fillOpacity !== 0 && insidePart(part, p);
}

/**
 * The parts drawn at a place of the artboard, topmost first, each as element, fill or stroke (Select Shape).
 * @param {Doc} doc resolved @param {Point} at on the artboard @param {number} reach how near a stroke counts, in
 *   artboard units (besides half the stroke's width) @param {(part: DocObject) => boolean} [include] which parts count:
 *   by default the drawn ones (the editor also counts the hidden variants it shows)
 * @param {import('./switches.js').Showing} [showing] the variants shown instead of the switches' own, for the masks' shapes
 * @returns {{ id: string, kind: PartKind }[]}
 */
export function partsAt(doc, at, reach, include = (part) => isDrawn(doc, part), showing = undefined) {
  /** @type {{ id: string, kind: PartKind }[]} */
  const found = [];
  for (const { part, fill, stroke, p, strokeNear } of partsFromTop(doc, at, reach, include, showing)) {
    if (found.some((f) => f.id === part.id)) continue;
    const onStroke = stroke && seenStroke(part) && !!strokeNear({ shownOnly: true });
    if (onStroke || (fill && filledAt(part, p))) found.push({ id: part.id, kind: kindOf(part) });
  }
  return found;
}

/**
 * The stretches of strokes at a place of the artboard, topmost first, one per part (the nearest), hidden ones too so
 * they can be shown again (Hide Edge).
 * @param {Doc} doc resolved @param {Point} at on the artboard @param {number} reach as in partsAt
 * @param {(part: DocObject) => boolean} [include] which parts count, as in partsAt
 * @param {import('./switches.js').Showing} [showing] as in partsAt
 * @returns {Stretch[]}
 */
export function strokesAt(doc, at, reach, include = (part) => isDrawn(doc, part), showing = undefined) {
  /** @type {Stretch[]} */
  const found = [];
  for (const { part, stroke, strokeNear } of partsFromTop(doc, at, reach, include, showing)) {
    if (part.stroke === null || !stroke) continue;
    const hit = strokeNear();
    if (hit) found.push({ part: hit.part, hole: hit.hole, index: hit.index });
  }
  return found;
}
