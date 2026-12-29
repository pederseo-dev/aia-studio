// Drawing a part again (aia path --redraw): the new outline in place of the old one, keeping what hangs from its
// points. A named point, a weld and a bone go on to the new point that takes the old one's place; what finds none is
// lost, and said.

import { holesOf, verticesOf, vertexBounds } from './geometry.js';
import { followsOthers, hiddenEdgesOf, pointOf } from './points.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./geometry.js').Vertex} Vertex
 * @typedef {{ point: string, index: number, moved: number }} Kept a point that goes on: its name (or the one it shares), its new index and how far from there it was drawn
 */

/** @param {Vertex} a @param {Vertex} b */
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Which old vertex each new one takes the place of, when both outlines have as many: in order, from the start and in
 * the direction that move them least (the same data may start elsewhere, or go round the other way).
 * @param {Vertex[]} old @param {Vertex[]} next @param {boolean} closed @returns {number[]} by new index
 */
function inOrder(old, next, closed) {
  const n = old.length;
  let best = { cost: Infinity, order: /** @type {number[]} */ ([]) };
  for (const way of [1, -1]) {
    for (let start = 0; start < (closed ? n : 1); start++) {
      const order = next.map((_, i) => (((way === 1 ? start + i : start - i - 1) % n) + n) % n);
      const cost = order.reduce((sum, o, i) => sum + apart(old[o], next[i]) ** 2, 0);
      if (cost < best.cost - 1e-6) best = { cost, order };
    }
  }
  return best.order;
}

/**
 * A part's new vertices, with the names, welds and bones of the old ones. With as many points as before, each takes the
 * place of one, in order; else each goes to the nearest new point, if there is one near. Names given come first.
 * @param {Doc} doc resolved (shared vertices with their x, y) @param {DocObject} part
 * @param {{ vertices: Vertex[], closed: boolean }} outline @param {string[]} names for the new points, in order
 * @param {(a: Vertex, b: Vertex) => number} [far] how far two places are, for `moved` (on the artboard)
 * @returns {{ vertices: Vertex[], kept: Kept[], welds: Kept[], lost: string[], unwelded: string[], unbound: number[] }}
 *   lost: the names gone; unwelded: the shared points it shares no more; unbound: the points left without a bone where others have one
 */
export function redrawn(doc, part, outline, names, far = apart) {
  const old = verticesOf(part);
  const next = outline.vertices;
  /** The old vertex each new one takes the place of. @type {(number | undefined)[]} */
  const from = next.map((_, i) => {
    const at = names[i] ? old.findIndex((v) => v.name === names[i]) : -1;
    return at >= 0 ? at : undefined;
  });
  const taken = new Set(from);
  if (old.length === next.length && (part.closed !== false) === outline.closed) {
    for (const [i, o] of inOrder(old, next, outline.closed).entries()) {
      if (names[i] || taken.has(o)) continue;
      from[i] = o;
      taken.add(o);
    }
  } else {
    const box = vertexBounds(old);
    const near = box ? Math.max(box.width, box.height) / 4 : 0;
    const pairs = old
      .flatMap((v, o) => (taken.has(o) || (!v.name && !v.ref) ? [] : next.map((w, i) => ({ o, i, d: apart(v, w) }))))
      .filter(({ i, d }) => !names[i] && d <= near)
      .sort((a, b) => a.d - b.d);
    for (const { o, i } of pairs) {
      if (from[i] !== undefined || taken.has(o)) continue;
      from[i] = o;
      taken.add(o);
    }
  }
  /** @param {Vertex} v */
  const boneAt = (v) => (v.ref ? pointOf(doc, v.ref)?.vertex.bone : v.bone);
  const bound = old.some(boneAt);
  /** @type {Kept[]} */
  const kept = [];
  /** @type {Kept[]} */
  const welds = [];
  /** @type {number[]} */
  const unbound = [];
  /** @type {Vertex[]} */
  const vertices = next.map((v, i) => {
    const was = from[i] === undefined ? undefined : old[/** @type {number} */ (from[i])];
    const handles = { ...(v.in ? { in: v.in } : {}), ...(v.out ? { out: v.out } : {}) };
    // A weld stays where its point is: drawing this part does not move the other.
    if (was?.ref && !names[i]) {
      welds.push({ point: String(was.ref), index: i, moved: far(was, v) });
      return { ref: was.ref, x: was.x, y: was.y, ...handles };
    }
    if (was?.name) kept.push({ point: was.name, index: i, moved: far(was, v) });
    const name = names[i] || was?.name;
    const bone = bound ? boneAt(was ?? old.reduce((a, b) => (apart(b, v) < apart(a, v) ? b : a))) : undefined;
    if (bound && !bone) unbound.push(i);
    return { x: v.x, y: v.y, ...handles, ...(name ? { name } : {}), ...(bone ? { bone } : {}) };
  });
  const has = new Set(vertices.map((v) => v.name));
  const shares = new Set(welds.map((w) => w.point));
  return {
    vertices,
    kept,
    welds,
    lost: old.flatMap((v) => (v.name && !has.has(v.name) ? [v.name] : [])),
    unwelded: old.flatMap((v) => (v.ref && !shares.has(String(v.ref)) ? [String(v.ref)] : [])),
    unbound,
  };
}

/** Why a part cannot be drawn again, or null. @param {DocObject} part */
export const redrawError = (part) =>
  followsOthers(part)
    ? `${part.id} goes along other lines (a shape of Create Shape): redraw the line it follows and it goes with it, or delete it and draw another`
    : null;

/** What hangs from a named point: who shares it, its groups, the clips that key it. @param {Doc} doc @param {string} point "part.point" */
export function hangsFrom(doc, point) {
  const sharing = doc.objects.filter((o) => [verticesOf(o), ...holesOf(o)].some((list) => list.some((v) => v.ref === point))).map((o) => o.id);
  const groups = doc.objects.flatMap((o) =>
    Object.entries(/** @type {Record<string, string[]>} */ (o.groups ?? {})).flatMap(([g, members]) => (members.includes(point) ? [`${o.id}.${g}`] : [])),
  );
  const clips = doc.objects.filter((o) => o.type === 'clip' && point in /** @type {object} */ (o.tracks ?? {})).map((o) => o.id);
  return { sharing, groups, clips };
}

/** The parts that go along a part with some stretch, and how many. @param {Doc} doc @param {string} id @returns {Map<string, number>} */
const followers = (doc, id) =>
  new Map(
    doc.objects.flatMap((o) => {
      const count = [verticesOf(o), ...holesOf(o)].flat().filter((v) => v.follow === id).length;
      return count ? [/** @type {[string, number]} */ ([o.id, count])] : [];
    }),
  );

/**
 * What a part drawn again took from the rest besides its points: stretches that followed it, hidden edges, its holes.
 * @param {Doc} before @param {Doc} after @param {string} id @returns {string[]}
 */
export function alsoLost(before, after, id) {
  /** @type {string[]} */
  const lost = [];
  const now = followers(after, id);
  for (const [other, count] of followers(before, id)) {
    if ((now.get(other) ?? 0) < count) lost.push(`${other} no longer goes along all of it (a stretch of it is straight now)`);
  }
  for (const o of before.objects) {
    const gone = hiddenEdgesOf(o).length - hiddenEdgesOf(after.objects.find((n) => n.id === o.id) ?? o).length;
    if (gone > 0) lost.push(`${gone} hidden edge${gone > 1 ? 's' : ''} of ${o.id} show${gone > 1 ? '' : 's'} again`);
  }
  /** @param {Doc} doc */
  const holes = (doc) => holesOf(/** @type {DocObject} */ (doc.objects.find((o) => o.id === id))).length;
  if (holes(before) && !holes(after)) lost.push(`its hole${holes(before) > 1 ? 's' : ''} (draw them in the same --d or --points)`);
  return lost;
}
