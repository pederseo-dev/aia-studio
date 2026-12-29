// Copies of parts, for the editor (Ctrl+D, Ctrl+C / Ctrl+V, Alt+drag) and for `aia copy`. A copy gets a free name
// from its original (rect_1 → rect_2) and does not share the original's points: its shared vertices stay where they
// are, as its own (so copies are taken from a resolved document, where shared vertices have x, y). A shape that
// follows lines is copied as it is drawn: its outline and holes with the curves it follows, as points of its own.
// A layer is copied whole (copyLayerOps: the editor's Ctrl+D on a layer, `aia copy` of a layer), right above it.

import { childrenOf, findObject, idFromName, subtree } from './document.js';
import { IDENTITY, holeOutlinesOf, holesOf, outlineOf, transformPart } from './geometry.js';
import { hiddenEdgesOf, nextPointName, pointOf, strokedOutlines } from './points.js';
import { hiddenFlags } from './edges.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./geometry.js').Matrix} Matrix
 * @typedef {import('./operations.js').Operation} Operation
 * @typedef {import('./geometry.js').Vertex} Vertex
 */

/** A vertex of a copy: where it is, as a point of its own. @param {Vertex} v @returns {Vertex} */
const own = ({ ref: _ref, follow: _follow, way: _way, ...v }) => v;

/**
 * A vertex of a copy as a point of its own that keeps following the bone it followed: a shared one, its point's.
 * @param {Doc} doc @returns {(v: Vertex) => Vertex}
 */
const ownWithBone = (doc) => (v) => {
  const bone = v.bone ?? (v.ref ? pointOf(doc, v.ref)?.vertex.bone : undefined);
  return { ...own(v), ...(bone ? { bone } : {}) };
};

/**
 * The hidden edges of a copy: the same stretches of its own outline (its points at their ends named if they have no
 * name). A hole's points take no names, so stretches hidden in holes are not copied.
 * @param {DocObject} part resolved @param {string} id the copy's @param {Vertex[]} vertices the copy's (its drawn outline)
 * @returns {{ vertices: Vertex[], hiddenEdges?: [string, string][] }}
 */
function copiedEdges(part, id, vertices) {
  const [outline] = strokedOutlines(part);
  const hidden = hiddenFlags(part, outline);
  const named = vertices.map((v) => ({ ...v }));
  const copy = { id, type: 'path', parent: null, vertices: named };
  const n = named.length;
  /** @param {number} i */
  const nameOf = (i) => (named[i].name ??= nextPointName(copy));
  /** @type {[string, string][]} */
  const edges = [];
  hidden.forEach((h, k) => {
    if (h) edges.push([`${id}.${nameOf(k)}`, `${id}.${nameOf((k + 1) % n)}`]);
  });
  return { vertices: named, ...(edges.length ? { hiddenEdges: edges } : {}) };
}

/**
 * The ops that create copies of parts, each moved by `m`, in the layer `layer` (or each in its own layer).
 * @param {Doc} doc
 * @param {DocObject[]} parts
 * @param {Matrix | ((part: DocObject) => Matrix)} m the same for all, or one for each part (in its layer's coordinates)
 * @param {string} [layer]
 * @param {string[]} [names] the copies' ids, in the order of `parts` (by default a free name from each original)
 * @returns {{ ops: Operation[], ids: string[] }}
 */
export function copyOps(doc, parts, m, layer, names = []) {
  /** @type {Set<string>} */
  const used = new Set();
  /** @type {Operation[]} */
  const ops = [];
  for (const [k, part] of parts.entries()) {
    const id = names[k] ?? idFromName(part.id, (x) => x === 'meta' || !!findObject(doc, x) || used.has(x));
    used.add(id);
    // What is drawn, not what is stored: a shape's followed stretches become its own points.
    /** @type {DocObject} */
    const drawn = { ...part, vertices: outlineOf(part), ...(holesOf(part).length ? { holes: holeOutlinesOf(part) } : {}) };
    const { id: _id, type, parent, hiddenEdges: _hidden, ...props } = structuredClone(drawn);
    const matrix = typeof m === 'function' ? m(part) : m;
    Object.assign(props, matrix === IDENTITY ? {} : transformPart(drawn, matrix));
    // A copy does not share the original's points: its shared vertices stay where they are, as its own.
    if (Array.isArray(props.vertices)) props.vertices = props.vertices.map(ownWithBone(doc));
    // Names the core gave after the original (wing_l_3) take the copy's name (wing_r_3); names given by hand stay.
    const given = new RegExp(`^${part.id}_(\\d+)$`);
    if (Array.isArray(props.vertices)) {
      props.vertices = props.vertices.map((/** @type {Vertex} */ v) => (v.name && given.test(v.name) ? { ...v, name: v.name.replace(given, `${id}_$1`) } : v));
    }
    if (Array.isArray(props.holes)) props.holes = props.holes.map((/** @type {Vertex[]} */ hole) => hole.map(ownWithBone(doc)));
    if (hiddenEdgesOf(part).length) Object.assign(props, copiedEdges(part, id, /** @type {Vertex[]} */ (props.vertices)));
    ops.push({ op: 'create', type, id, parent: layer ?? parent, props });
  }
  return { ops, ids: [...used] };
}

/**
 * The ops that copy a layer with everything inside it, right above it in the same place. Every copy gets a free name
 * from its original (the layer `name` if given); a switch inside shows the copy of the layer it showed, and point
 * groups name the copies' points.
 * @param {Doc} doc resolved (as copyOps)
 * @param {DocObject} layer
 * @param {string} [name] the copy's id
 * @returns {{ ops: Operation[], id: string, ids: Map<string, string> }} ids: each original's copy
 */
export function copyLayerOps(doc, layer, name) {
  const all = subtree(doc, layer.id);
  /** @type {Map<string, string>} */
  const ids = new Map();
  const taken = (/** @type {string} */ x) => x === 'meta' || !!findObject(doc, x) || [...ids.values()].includes(x);
  for (const o of all) ids.set(o.id, o === layer && name ? name : idFromName(o.id, taken));
  /** A point "part.point" of an original, as its copy names it. @param {string} ref */
  const copiedPoint = (ref) => {
    const [part, point] = ref.split('.');
    const copy = ids.get(part);
    if (!copy || point === undefined) return ref;
    return `${copy}.${point.replace(new RegExp(`^${part}_(\\d+)$`), `${copy}_$1`)}`;
  };
  /** A vertex bound to a bone that is copied too, bound to its copy. @param {Vertex} v @returns {Vertex} */
  const reboundVertex = (v) => (v.bone && ids.has(v.bone) ? { ...v, bone: /** @type {string} */ (ids.get(v.bone)) } : v);
  /** A copied part's create, its bindings to the copied bones. @param {Operation} op @returns {Operation} */
  const rebound = (op) => {
    const props = { ...op.props };
    if (typeof props.bone === 'string') props.bone = ids.get(props.bone) ?? props.bone;
    if (Array.isArray(props.vertices)) props.vertices = props.vertices.map(reboundVertex);
    if (Array.isArray(props.holes)) props.holes = props.holes.map((/** @type {Vertex[]} */ hole) => hole.map(reboundVertex));
    return { ...op, props };
  };
  /** @type {Operation[]} */
  const ops = [];
  for (const o of all) {
    const id = /** @type {string} */ (ids.get(o.id));
    const parent = o === layer ? o.parent : ids.get(/** @type {string} */ (o.parent));
    if (o.type === 'path') {
      ops.push(...copyOps(doc, [o], IDENTITY, parent ?? undefined, [id]).ops.map(rebound));
      continue;
    }
    const { id: _id, type, parent: _parent, ...props } = structuredClone(o);
    // Bound to a bone that is copied too: to its copy.
    if (typeof props.bone === 'string') props.bone = ids.get(props.bone) ?? props.bone;
    if (typeof props.target === 'string') props.target = ids.get(props.target) ?? props.target;
    if (type === 'switch' && typeof props.active === 'string') props.active = ids.get(props.active) ?? null;
    if (props.pointGroups && typeof props.pointGroups === 'object') {
      props.pointGroups = Object.fromEntries(
        Object.entries(/** @type {Record<string, string[]>} */ (props.pointGroups)).map(([group, refs]) => [group, refs.map(copiedPoint)]),
      );
    }
    /** @type {Operation} */
    const create = { op: 'create', type, id, parent: parent ?? null, props };
    if (o === layer) create.index = childrenOf(doc, o.parent ?? null).indexOf(o) + 1;
    ops.push(create);
  }
  return { ops, id: /** @type {string} */ (ids.get(layer.id)), ids };
}
