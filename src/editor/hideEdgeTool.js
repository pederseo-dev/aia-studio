// The Hide Edge tool (H), as Moho's Hide Edge (step 3 of part 4 in docs/rebuild.md): the stretch of a stroke under
// the pointer lights up (of the topmost element or shape stroke there, in a shown and unlocked layer; with Alt, of the
// one under it, as a shape's stroke under its line); a click hides it, without touching the fill, and a click on a
// hidden one shows it again. As in Moho, a drag from anywhere (on a line or not) does the same to every stretch it
// crosses (hides them, or shows them when the first one it met was hidden), in one step when released; its path shows
// as a thin line while dragging. Hidden stretches show as
// a faint dashed line while the tool is on, so they can be found. The stretches and the batch come from the core (core/edges.js),
// the same as `aia edge`.

import { findObject } from '../core/document.js';
import { pathData } from '../core/draw.js';
import { strokesAt } from '../core/pick.js';
import { edgeOps, edgesOps, hiddenStretches, isHidden as isHiddenStretch, stretchVertices } from '../core/edges.js';
import { addPainter, onToolDown, paintOverlay } from './canvas.js';
import { fromLayer } from './pointEdit.js';
import { isHidden, isLocked, notify, run, showingNow, state } from './state.js';
import { STROKE_HIT, drag, element, screen, svg, toDoc } from './view.js';

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/document.js').DocObject} DocObject
 * @typedef {import('../core/geometry.js').Point} Point
 * @typedef {import('../core/geometry.js').Vertex} Vertex
 * @typedef {import('../core/edges.js').Stretch} Stretch
 */


const STEP = 3; // screen px between the places looked at along a drag (so a fast drag skips no stretch)

/** @type {Stretch | null} the stretch under the pointer */
let hover = null;
/** @type {{ hide: boolean, stretches: Stretch[], trail: Point[] } | null} the stretches a drag crossed, what it does to them (the first one met decides), and where it went */
let sweep = null;

/** The parts whose stroke the tool works on, the topmost first: shown, unlocked, with a stroke. @param {Doc} doc */
function strokedParts(doc) {
  return doc.objects
    .filter((o) => o.type === 'path' && o.stroke !== null && !isHidden(o.id) && !isLocked(o.id))
    .reverse();
}

/**
 * The stretch of a stroke under a place of the artboard, or null: of the topmost part there, or with `under` of the
 * next one down (the topmost again when there is no other).
 * @param {Doc} doc @param {Point} p @param {boolean} [under]
 * @returns {Stretch | null}
 */
function stretchAt(doc, p, under = false) {
  const hits = strokesAt(doc, p, screen(STROKE_HIT), (part) => !isHidden(part.id) && !isLocked(part.id), showingNow()).slice(0, under ? 2 : 1);
  return hits[hits.length - 1] ?? null;
}

/** A stretch on the artboard as path data (its curve, through its layer's transform). @param {DocObject} part @param {Stretch} stretch */
function stretchPath(part, stretch) {
  const layer = String(part.parent);
  const [a, b] = stretchVertices(part, stretch);
  if (!a || !b) return '';
  /** A vertex and its handle toward the stretch, on the artboard. @param {Vertex} v @param {'in' | 'out'} side @returns {Vertex} */
  const onArtboard = (v, side) => {
    const p = fromLayer(layer, v);
    const handle = v[side];
    if (!handle) return p;
    const q = fromLayer(layer, { x: v.x + handle.x, y: v.y + handle.y });
    return { ...p, [side]: { x: q.x - p.x, y: q.y - p.y } };
  };
  return pathData([onArtboard(a, 'out'), onArtboard(b, 'in')], false);
}

/** @param {PointerEvent} event */
function edgeDown(event) {
  const doc = state.document;
  if (!doc) return;
  const under = event.altKey;
  let last = toDoc(event);
  /** @type {{ hide: boolean, stretches: Stretch[], trail: Point[] }} */
  const current = { hide: true, stretches: [], trail: [last] };
  sweep = current;
  hover = null;
  /** @param {Point} p */
  const passOver = (p) => {
    const stretch = stretchAt(doc, p, under);
    if (!stretch || current.stretches.some((s) => same(s, stretch))) return;
    // The first stretch met says what the drag does: hide, or show when it was hidden.
    if (!current.stretches.length) current.hide = !isHiddenStretch(doc, stretch);
    current.stretches.push(stretch);
  };
  passOver(last);
  paintOverlay();
  drag(
    event,
    (p) => {
      // The places in between, so a quick drag skips nothing.
      const steps = Math.max(1, Math.ceil(Math.hypot(p.x - last.x, p.y - last.y) / screen(STEP)));
      for (let k = 1; k <= steps; k++) passOver({ x: last.x + ((p.x - last.x) * k) / steps, y: last.y + ((p.y - last.y) * k) / steps });
      last = p;
      current.trail.push(p);
      paintOverlay();
    },
    (_p, e) => {
      sweep = null;
      // A cancelled drag (the pointer lost) changes nothing.
      if (e.type === 'pointercancel' || !current.stretches.length) return paintOverlay();
      // The document as it is now (the AI may have changed it meanwhile), and only the stretches still there.
      const now = state.document;
      if (!now) return;
      const still = current.stretches.filter((s) => {
        const part = findObject(now, s.part);
        return !!part && stretchVertices(part, s).length > 0;
      });
      try {
        const { ops, edges } = edgesOps(now, still, current.hide);
        if (!ops.length) {
          // Nothing to change: say why when it was one stretch (a hole's own points take no names).
          if (still.length === 1) edgeOps(now, still[0], current.hide);
          return paintOverlay();
        }
        const what = edges.length === 1 ? `the edge ${edges[0][0]} – ${edges[0][1]}` : `${edges.length} edges`;
        run(ops, { note: `${current.hide ? 'Hide' : 'Show'} ${what}` });
      } catch (e) {
        notify(e.message);
      }
    },
  );
}

/** @param {SVGGElement} overlay @param {Doc} doc */
function paint(overlay, doc) {
  for (const part of strokedParts(doc)) {
    for (const stretch of hiddenStretches(part)) overlay.append(element('path', { d: stretchPath(part, stretch), class: 'edge-hidden' }));
  }
  // Where a drag went, and the stretches it crossed: what they will look like (gone, or back).
  if (sweep && sweep.trail.length > 1) overlay.append(element('path', { d: `M${sweep.trail.map((p) => `${p.x} ${p.y}`).join('L')}`, class: 'edge-trail' }));
  for (const stretch of sweep?.stretches ?? []) {
    const swept = findObject(doc, stretch.part);
    if (swept) overlay.append(element('path', { d: stretchPath(swept, stretch), class: `edge-hover${sweep?.hide ? '' : ' hidden'}` }));
  }
  const part = hover ? findObject(doc, hover.part) : undefined;
  if (part && hover) {
    const hidden = isHiddenStretch(doc, hover);
    overlay.append(element('path', { d: stretchPath(part, hover), class: `edge-hover${hidden ? ' hidden' : ''}` }));
  }
}

/** @param {Stretch | null} a @param {Stretch | null} b */
const same = (a, b) => (a && b ? a.part === b.part && a.hole === b.hole && a.index === b.index : a === b);

export function setupHideEdgeTool() {
  onToolDown('edge', edgeDown);
  svg.addEventListener('pointermove', (event) => {
    const doc = state.document;
    if (state.tool !== 'edge' || event.buttons || !doc) return;
    const next = stretchAt(doc, toDoc(event), event.altKey);
    if (same(next, hover)) return;
    hover = next;
    paintOverlay();
  });
  svg.addEventListener('pointerleave', () => {
    if (!hover) return;
    hover = null;
    paintOverlay();
  });
  addPainter((overlay, doc) => {
    if (state.tool !== 'edge') {
      hover = null;
      return;
    }
    // A stretch that is gone (the drawing changed) is no longer lit.
    const part = hover ? findObject(doc, hover.part) : undefined;
    if (hover && (!part || !stretchVertices(part, hover).length)) hover = null;
    paint(overlay, doc);
  });
}
