// How a document looks, as a tree of SVG elements ({ tag, attrs, children }). It does not use the DOM, so the same
// function draws the editor's canvas (which turns it into elements), the AI's previews and, later, the runtime.
// Every part is one <path> (or a <g> with its fill and its stroke apart, when it hides stretches of its stroke), every
// image layer one <image>; hidden layers and parts, and the variants a switch does not show, are left out. Where an image's file
// is found depends on who draws: the editor asks the server, the PNG and the export put the file inside (data URLs).

import { childrenOf, findObject, subtree } from './document.js';
import { holeOutlinesOf, IDENTITY, outlineOf, stretchesIn, vertexBounds } from './geometry.js';
import { resolveDoc, strokedOutlines } from './points.js';
import { hiddenFlags, hidesEdges } from './edges.js';
import { covers, cuttingLeaves, keepsShape, shapeLeaves } from './masks.js';
import { isLayer, mapBox, svgTransform } from './transform.js';
import { variantsDrawn, variantsHolding } from './switches.js';
import { posedDoc } from './skeleton.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./geometry.js').Vertex} Vertex
 * @typedef {{ tag: string, attrs: Record<string, string | number>, children: SvgNode[] }} SvgNode
 * @typedef {{ assetUrl?: (src: string) => string | null, only?: string[], showing?: import('./switches.js').Showing, pose?: import('./pose.js').Values, idPrefix?: string, out?: Set<string> }} DrawOptions
 *   assetUrl: the href of an asset file (null: it is not there, so nothing is drawn); by default "assets/<src>", next
 *   to the document. only: draw just these objects (with what is inside them, inside the layers that hold them,
 *   transformed as they are; a variant named there shows in its switch). showing: { switch id: variant ids }
 *   drawn instead of the one the switch shows (the editor shows the picked hidden variants). pose: animated
 *   values (a clip at a moment, a test pose: see pose.js), drawn as posedDoc poses them.
 *   idPrefix: what the ids of the masks start with, for several drawings that change in one page.
 *   out: parts and pictures to leave out, the ones that paint nothing in the region drawn (outOf in measure.js)
 * @typedef {{ assetUrl: (src: string) => string | null, keep: Set<string> | null, showing: import('./switches.js').Showing, idPrefix: string, out: Set<string>, fillsOnly?: boolean }} DrawContext
 *   fillsOnly: the shape of a mask under what it cuts: its strokes are drawn over it, apart
 * @typedef {import('./geometry.js').Box} Box
 */

/** @param {string} src */
const besideTheDocument = (src) => `assets/${src}`;

/** What a part draws with where it sets nothing (the schema's defaults). */
export const DEFAULTS = { fill: '#c8c2d4', stroke: '#2b2926', strokeWidth: 2, strokeCap: 'round', strokeJoin: 'round' };

/** @param {number} n */
const r = (n) => Math.round(n * 100) / 100;

/**
 * SVG path data for an outline.
 * @param {Vertex[]} vertices
 * @param {boolean} closed
 */
export function pathData(vertices, closed) {
  if (vertices.length === 0) return '';
  const [first] = vertices;
  let d = `M${r(first.x)} ${r(first.y)}`;
  /** @param {Vertex} a @param {Vertex} b */
  const segment = (a, b) => {
    if (!a.out && !b.in) return `L${r(b.x)} ${r(b.y)}`;
    const c1 = { x: a.x + (a.out?.x ?? 0), y: a.y + (a.out?.y ?? 0) };
    const c2 = { x: b.x + (b.in?.x ?? 0), y: b.y + (b.in?.y ?? 0) };
    return `C${r(c1.x)} ${r(c1.y)} ${r(c2.x)} ${r(c2.y)} ${r(b.x)} ${r(b.y)}`;
  };
  for (let i = 1; i < vertices.length; i++) d += segment(vertices[i - 1], vertices[i]);
  if (closed && vertices.length > 2) {
    const last = vertices[vertices.length - 1];
    // A straight closing side is drawn by Z itself.
    d += last.out || first.in ? `${segment(last, first)}Z` : 'Z';
  }
  return d;
}

/**
 * The outline of a part as path data, with its holes after it (drawn with the even-odd rule, so they cut the fill).
 * @param {DocObject} part
 */
export function partData(part) {
  const closed = part.closed !== false;
  const holes = closed ? holeOutlinesOf(part) : [];
  return pathData(outlineOf(part), closed) + holes.map((hole) => pathData(hole, true)).join('');
}

/**
 * The stroke of a part that hides some of its stretches, as path data: each outline in runs of shown stretches (a
 * closed outline is opened where a stretch is hidden).
 * @param {DocObject} part resolved
 */
export function strokeData(part) {
  return strokedOutlines(part)
    .map((outline) => {
      const hidden = hiddenFlags(part, outline);
      const { vertices, closed } = outline;
      if (!hidden.some(Boolean)) return pathData(vertices, closed);
      const n = vertices.length;
      const count = stretchesIn(n, closed);
      // A closed outline starts after a hidden stretch, so no run goes over its end.
      const start = count === n ? hidden.indexOf(true) + 1 : 0;
      let d = '';
      /** @type {Vertex[]} */
      let run = [];
      for (let j = 0; j < count; j++) {
        const k = (start + j) % count;
        if (hidden[k]) {
          if (run.length) d += pathData(run, false);
          run = [];
          continue;
        }
        if (!run.length) run.push(vertices[k]);
        run.push(vertices[(k + 1) % n]);
      }
      return d + (run.length ? pathData(run, false) : '');
    })
    .join('');
}

/**
 * A part: one <path> with its fill and stroke; or, when it hides stretches of its stroke, a <g> with the fill whole
 * and the stroke in runs. Only its fill or its stroke when asked (none: no nodes).
 * @param {DocObject} part resolved @param {'fill' | 'stroke'} [only]
 * @returns {SvgNode[]}
 */
function drawPart(part, only) {
  const fill = part.fill === undefined ? DEFAULTS.fill : part.fill;
  const stroke = part.stroke === undefined ? DEFAULTS.stroke : part.stroke;
  /** @type {Record<string, string | number>} */
  const fillAttrs = { fill: fill === null ? 'none' : String(fill) };
  if (part.closed !== false && Array.isArray(part.holes) && part.holes.length) fillAttrs['fill-rule'] = 'evenodd';
  if (fill !== null && part.fillOpacity !== undefined && part.fillOpacity !== 1) fillAttrs['fill-opacity'] = Number(part.fillOpacity);
  /** @type {Record<string, string | number>} */
  const strokeAttrs = {};
  if (stroke !== null) {
    strokeAttrs.stroke = String(stroke);
    if (part.strokeOpacity !== undefined && part.strokeOpacity !== 1) strokeAttrs['stroke-opacity'] = Number(part.strokeOpacity);
    strokeAttrs['stroke-width'] = Number(part.strokeWidth ?? DEFAULTS.strokeWidth);
    strokeAttrs['stroke-linejoin'] = String(part.strokeJoin ?? DEFAULTS.strokeJoin);
    strokeAttrs['stroke-linecap'] = String(part.strokeCap ?? DEFAULTS.strokeCap);
  }
  const id = part.id;
  if (only === 'fill') return fill === null ? [] : [{ tag: 'path', attrs: { 'data-id': id, d: partData(part), ...fillAttrs }, children: [] }];
  if (only === 'stroke') return stroke === null ? [] : [{ tag: 'path', attrs: { 'data-id': id, d: hidesEdges(part) ? strokeData(part) : partData(part), fill: 'none', ...strokeAttrs }, children: [] }];
  if (stroke === null || !hidesEdges(part)) return [{ tag: 'path', attrs: { 'data-id': id, d: partData(part), ...fillAttrs, ...strokeAttrs }, children: [] }];
  // The stroke path carries the id too, so it is picked by its stroke as a line is.
  return [{
    tag: 'g',
    attrs: { 'data-id': id },
    children: [
      ...(fill === null ? [] : [{ tag: 'path', attrs: { d: partData(part), ...fillAttrs }, children: [] }]),
      { tag: 'path', attrs: { 'data-id': id, d: strokeData(part), fill: 'none', ...strokeAttrs }, children: [] },
    ],
  }];
}

/** A matrix as an SVG transform, with nothing for one that moves nothing. @param {import('./geometry.js').Matrix} m @returns {Record<string, string>} */
const placed = (m) => (m.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-9) ? {} : { transform: `matrix(${m.map((n) => Math.round(n * 1e6) / 1e6).join(' ')})` });

/** An id for what some nodes draw: the same drawing has the same one, so files side by side in a page never mix. @param {string} prefix @param {unknown} content */
function contentId(prefix, content) {
  let [a, b] = [0x811c9dc5, 0x9e3779b9];
  for (const c of JSON.stringify(content)) {
    a = Math.imul(a ^ c.charCodeAt(0), 0x01000193);
    b = Math.imul(b ^ c.charCodeAt(0), 0x85ebca6b) ^ (b >>> 13);
  }
  return `${prefix}${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

/**
 * A mask layer: the shape's fills, what is over it cut to the shape, and the shape's strokes. A fill of the shape over
 * one of its strokes still covers it, over what is cut too: there the stroke is masked with that fill.
 * @param {Doc} doc @param {DocObject} mask @param {DrawContext} options @returns {SvgNode[]}
 */
function drawMask(doc, mask, options) {
  const [shape, ...over] = childrenOf(doc, mask.id);
  // Alone, or with its shape left out (only): there is nothing to cut, or to cut with.
  if (!over.some((o) => !options.keep || options.keep.has(o.id)) || !keepsShape(doc, mask, options.keep)) return drawAll(doc, childrenOf(doc, mask.id), options);
  const leaves = shapeLeaves(doc, mask, options);
  const cutting = cuttingLeaves(leaves);
  const content = cutting.length ? drawAll(doc, over, { ...options, fillsOnly: false }) : [];
  const nodes = drawAll(doc, [shape], { ...options, fillsOnly: true });
  if (content.length) {
    /** @type {SvgNode[]} */
    const inside = cutting.map(({ object: o, m }) =>
      o.type === 'image'
        ? { tag: 'rect', attrs: { ...frameOf(o), ...placed(m) }, children: [] }
        : { tag: 'path', attrs: { d: partData(o), ...(o.closed !== false && Array.isArray(o.holes) && o.holes.length ? { 'clip-rule': 'evenodd' } : {}), ...placed(m) }, children: [] },
    );
    const id = contentId(options.idPrefix, inside);
    nodes.push({ tag: 'clipPath', attrs: { id }, children: inside }, { tag: 'g', attrs: { 'clip-path': `url(#${id})` }, children: content });
  }
  return options.fillsOnly ? nodes : [...nodes, ...outlineOver(leaves, options)];
}

/** An image layer's frame, in its own coordinates. @param {DocObject} o */
const frameOf = (o) => ({ width: Number(o.width ?? 100), height: Number(o.height ?? 100) });

/** The strokes of a mask's shape, covered by the fills of the shape that are over them. @param {import('./masks.js').Leaf[]} leaves @param {DrawContext} options @returns {SvgNode[]} */
function outlineOver(leaves, { idPrefix, out }) {
  /** @type {SvgNode[]} */
  let nodes = [];
  /** @type {Box | null} what they paint, with room */
  let box = null;
  for (const leaf of leaves) {
    const { object: part, m, opacity } = leaf;
    if (nodes.length && box && covers(leaf) && !out.has(part.id)) {
      const picture = part.type === 'image';
      const { 'data-id': _id, ...attrs } = picture ? { 'data-id': '', ...frameOf(part), fill: '#000000' } : drawPart({ ...part, fill: '#000000' }, 'fill')[0].attrs;
      const mask = [
        { tag: 'rect', attrs: { x: r(box.x), y: r(box.y), width: r(box.width), height: r(box.height), fill: '#ffffff' }, children: [] },
        { tag: picture ? 'rect' : 'path', attrs: { ...attrs, ...placed(m), ...(opacity === 1 ? {} : { opacity }) }, children: [] },
      ];
      const id = contentId(idPrefix, mask);
      const region = { maskUnits: 'userSpaceOnUse', x: r(box.x), y: r(box.y), width: r(box.width), height: r(box.height) };
      nodes = [{ tag: 'mask', attrs: { id, ...region }, children: mask }, { tag: 'g', attrs: { mask: `url(#${id})` }, children: nodes }];
    }
    if (part.type === 'image' || out.has(part.id)) continue;
    const stroke = drawPart(part, 'stroke');
    const around = stroke.length ? vertexBounds(strokedOutlines(part).flatMap((o) => o.vertices)) : null;
    if (!around) continue;
    // A miter goes at most 4 half widths out.
    const room = Number(part.strokeWidth ?? DEFAULTS.strokeWidth) * 2 + 1;
    const painted = mapBox({ x: around.x - room, y: around.y - room, width: around.width + 2 * room, height: around.height + 2 * room }, m);
    if (box) {
      const [x, y] = [Math.min(box.x, painted.x), Math.min(box.y, painted.y)];
      box = { x, y, width: Math.max(box.x + box.width, painted.x + painted.width) - x, height: Math.max(box.y + box.height, painted.y + painted.height) - y };
    } else box = painted;
    const place = { ...placed(m), ...(opacity === 1 ? {} : { opacity }) };
    nodes.push(...(Object.keys(place).length ? [{ tag: 'g', attrs: place, children: stroke }] : stroke));
  }
  return nodes;
}

/**
 * @param {Doc} doc
 * @param {string | null} parent
 * @param {DrawContext} options
 * @returns {SvgNode[]}
 */
function drawChildren(doc, parent, options) {
  const holder = parent === null ? undefined : findObject(doc, parent);
  const variants = holder?.type === 'switch' ? variantsDrawn(doc, holder, options.showing) : undefined;
  if (holder?.type === 'mask') return drawMask(doc, holder, options);
  return drawAll(doc, childrenOf(doc, parent).filter((o) => !variants || variants.includes(o.id)), options);
}

/** Some siblings, bottom first, the ones that show. @param {Doc} doc @param {DocObject[]} objects @param {DrawContext} options @returns {SvgNode[]} */
function drawAll(doc, objects, options) {
  /** @type {SvgNode[]} */
  const nodes = [];
  for (const object of objects) {
    if (object.visible === false || (options.keep && !options.keep.has(object.id)) || options.out.has(object.id)) continue;
    if (object.type === 'bone') continue; // the editor shows bones; drawings do not
    if (isLayer(object)) {
      const transform = svgTransform(doc, object);
      const children = object.type === 'image' ? drawImage(object, options) : drawChildren(doc, object.id, options);
      const opacity = object.opacity !== undefined && object.opacity !== 1 ? { opacity: Number(object.opacity) } : {};
      nodes.push({ tag: 'g', attrs: { 'data-id': object.id, ...(transform ? { transform } : {}), ...opacity }, children });
      continue;
    }
    if (object.type === 'path') nodes.push(...drawPart(object, options.fillsOnly ? 'fill' : undefined)); // clips and params are not drawn
  }
  return nodes;
}

/**
 * An image layer's picture, from (0, 0) to (width, height) in its own coordinates.
 * @param {DocObject} layer @param {DrawContext} options
 * @returns {SvgNode[]}
 */
function drawImage(layer, options) {
  const href = typeof layer.src === 'string' ? options.assetUrl(layer.src) : null;
  if (!href) return [];
  /** @type {Record<string, string | number>} */
  const attrs = { href, width: Number(layer.width ?? 100), height: Number(layer.height ?? 100), preserveAspectRatio: 'none' };
  return [{ tag: 'image', attrs, children: [] }];
}

/**
 * The drawing of a document: its artboard size and the elements inside it.
 * @param {Doc} doc
 * @param {DrawOptions} [options]
 * @returns {{ width: number, height: number, background: string | null, nodes: SvgNode[] }}
 */
export function drawDocument(doc, { assetUrl = besideTheDocument, only, showing = {}, pose, idPrefix = 'mask-', out = new Set() } = {}) {
  doc = resolveDoc(posedDoc(doc, pose));
  if (only) showing = { ...showing, ...variantsHolding(doc, only) };
  const background = doc.meta.background === undefined ? '#ffffff' : doc.meta.background;
  return {
    width: Number(doc.meta.width ?? 800),
    height: Number(doc.meta.height ?? 600),
    background: background === null ? null : String(background),
    nodes: drawChildren(doc, null, { assetUrl, keep: only ? kept(doc, only) : null, showing, idPrefix, out }),
  };
}


/**
 * What drawing only some objects draws: each of them, everything inside it, and the layers that hold it.
 * @param {Doc} doc @param {string[]} ids @returns {Set<string>}
 */
export function kept(doc, ids) {
  /** @type {Set<string>} */
  const keep = new Set();
  for (const id of ids) {
    for (const o of subtree(doc, id)) keep.add(o.id);
    for (let o = findObject(doc, id); o?.parent; o = findObject(doc, o.parent)) keep.add(o.parent);
  }
  return keep;
}

/**
 * The drawing as SVG text (for previews and files): the artboard, or a region of it (in artboard coordinates; the
 * background is the artboard's, so a region beyond it is clear there).
 * @param {Doc} doc
 * @param {DrawOptions & { region?: Box }} [options]
 */
export function toSvg(doc, options = {}) {
  const { width, height, background, nodes } = drawDocument(doc, options);
  const view = options.region ?? { x: 0, y: 0, width, height };
  /** @param {string} text */
  const escape = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  /** @param {SvgNode} node @returns {string} */
  const write = (node) => {
    const attrs = Object.entries(node.attrs)
      .map(([k, v]) => ` ${k}="${escape(String(v))}"`)
      .join('');
    return node.children.length ? `<${node.tag}${attrs}>${node.children.map(write).join('')}</${node.tag}>` : `<${node.tag}${attrs}/>`;
  };
  const back = background ? `<rect width="${width}" height="${height}" fill="${background}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${r(view.width)}" height="${r(view.height)}" viewBox="${r(view.x)} ${r(view.y)} ${r(view.width)} ${r(view.height)}">${back}${nodes.map(write).join('')}</svg>`;
}
