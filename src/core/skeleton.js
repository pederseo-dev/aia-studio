// Bones and binding (decision 13 in docs/rebuild.md), as Moho's: a bone layer (`skeleton`) holds the bones and the
// drawing they move. A bone's joint is at x, y in its parent bone's frame (the joint at 0,0, the bone along +x), or in
// the bone layer's coordinates for a root bone, and it points along its rotation.
//
// What is stored is the rest pose (the setup). A layer or a part with `bone` (Bind Layer), or a vertex with `bone`
// (Bind Points), follows that bone by its delta: the matrix that takes the bone from where it is in the setup to
// where it is now. In the setup every delta is the identity, so binding moves nothing. Until poses exist (part 6),
// "now" is a test pose that is not saved: some bones turned by some degrees (`turns`), as the editor's Manipulate
// Bones and `aia render --turn` give it. One rule for every side: drawing, measuring, the editor, `aia` and the
// runtime ask posedDoc.

import { findObject, subtree } from './document.js';
import { apply, applyVector, holesOf, IDENTITY, multiply, rotate, round2, translate, verticesOf } from './geometry.js';
import { pointOf, storedVertex } from './points.js';
import { BONE_DELTA, invert, isLayer, layerMatrix, worldOf } from './transform.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./geometry.js').Matrix} Matrix
 * @typedef {import('./geometry.js').Point} Point
 * @typedef {import('./geometry.js').Vertex} Vertex
 * @typedef {Record<string, number>} Turns degrees some bones turn from the setup, by bone id (a test pose)
 */

/**
 * The bone layer an object is in (the nearest one around it, not itself), or undefined.
 * @param {Doc} doc @param {DocObject} object
 */
export function boneLayerOf(doc, object) {
  for (let o = object.parent ? findObject(doc, object.parent) : undefined; o; o = o.parent ? findObject(doc, o.parent) : undefined) {
    if (o.type === 'skeleton') return o;
  }
  return undefined;
}

/** The bones of a bone layer, in tree order (each after its parent); not those of a bone layer inside it. @param {Doc} doc @param {DocObject} layer */
export const bonesOf = (doc, layer) => subtree(doc, layer.id).filter((o) => o.type === 'bone' && boneLayerOf(doc, o)?.id === layer.id);

/**
 * Where each bone of a bone layer is: the matrix from its frame to the bone layer's coordinates, by bone id.
 * @param {Doc} doc @param {DocObject} layer @param {Turns} [turns]
 * @returns {Map<string, Matrix>}
 */
export function boneFrames(doc, layer, turns = {}) {
  /** @type {Map<string, Matrix>} */
  const frames = new Map();
  for (const bone of bonesOf(doc, layer)) {
    const parent = bone.parent ? frames.get(bone.parent) : undefined;
    const own = multiply(translate(Number(bone.x ?? 0), Number(bone.y ?? 0)), rotate(Number(bone.rotation ?? 0) + (turns[bone.id] ?? 0)));
    frames.set(bone.id, parent ? multiply(parent, own) : own);
  }
  return frames;
}

/**
 * A bone's joint and tip on the artboard, as the setup has them (or with a test pose).
 * @param {Doc} doc @param {DocObject} bone @param {Turns} [turns]
 * @returns {{ joint: Point, tip: Point } | null}
 */
export function boneOnArtboard(doc, bone, turns) {
  const layer = boneLayerOf(doc, bone);
  const frame = layer ? boneFrames(doc, layer, turns).get(bone.id) : undefined;
  if (!layer || !frame) return null;
  const m = multiply(worldOf(doc, layer.id), frame);
  return { joint: apply(m, { x: 0, y: 0 }), tip: apply(m, { x: Number(bone.length ?? 100), y: 0 }) };
}

/** Whether a test pose turns any bone. @param {Turns | undefined} turns */
const turnsAny = (turns) => !!turns && Object.values(turns).some((t) => t !== 0);

/**
 * The document as the bones turned by `turns` move it (a copy; the same document when nothing turns): the vertices
 * bound to a turned bone move in their layer, and the layers bound to one get a delta their matrix applies
 * (BONE_DELTA in transform.js). Shared points follow their owner's bone, their handles turning with it. Take it
 * before resolveDoc.
 * @param {Doc} doc @param {Turns} [turns]
 * @returns {Doc}
 */
export function posedDoc(doc, turns) {
  if (!turnsAny(turns)) return doc;
  const posed = { ...doc, objects: doc.objects.map((o) => ({ ...o })) };
  for (const layer of doc.objects) if (layer.type === 'skeleton') poseBoneLayer(doc, posed, layer, /** @type {Turns} */ (turns));
  return posed;
}

/**
 * Poses what one bone layer holds, into `posed` (its copies of the objects).
 * @param {Doc} doc the setup @param {Doc} posed @param {DocObject} layer @param {Turns} turns
 */
function poseBoneLayer(doc, posed, layer, turns) {
  const setup = boneFrames(doc, layer);
  const now = boneFrames(doc, layer, turns);
  /** The delta of a bone of this layer, or null. @param {unknown} id @returns {Matrix | null} */
  const deltaOf = (id) => {
    const from = typeof id === 'string' ? setup.get(id) : undefined;
    const to = typeof id === 'string' ? now.get(id) : undefined;
    return from && to ? multiply(to, invert(from)) : null;
  };
  // From each layer's coordinates to the bone layer's, in the setup and posed.
  const setupOf = new Map([[layer.id, IDENTITY]]);
  const posedOf = new Map([[layer.id, IDENTITY]]);
  for (const o of subtree(doc, layer.id).slice(1)) {
    if (boneLayerOf(doc, o)?.id !== layer.id || o.type === 'bone') continue;
    const copy = /** @type {DocObject} */ (findObject(posed, o.id));
    const inSetup = setupOf.get(/** @type {string} */ (o.parent));
    const inPose = posedOf.get(/** @type {string} */ (o.parent));
    if (!inSetup || !inPose) continue;
    if (isLayer(o)) {
      const own = layerMatrix(doc, o);
      setupOf.set(o.id, multiply(inSetup, own));
      const delta = deltaOf(o.bone);
      // Seen from its parent (which may follow another bone): what takes it where the bone takes it.
      const local = delta ? multiply(invert(inPose), multiply(delta, inSetup)) : null;
      if (local) /** @type {any} */ (copy)[BONE_DELTA] = local;
      posedOf.set(o.id, local ? multiply(inPose, multiply(local, own)) : multiply(inPose, own));
      continue;
    }
    if (o.type !== 'path') continue;
    /** How a bone moves a point of this part, in its layer's coordinates. @param {unknown} bone */
    const mapOf = (bone) => {
      const delta = deltaOf(bone);
      return delta ? multiply(invert(inPose), multiply(delta, inSetup)) : null;
    };
    const ofPart = mapOf(o.bone);
    /** @param {Vertex} v @returns {Vertex} */
    const moved = (v) => {
      if (v.ref) {
        // Where it is comes from its owner (resolveDoc); its handles turn with the owner's bone.
        const owner = pointOf(doc, v.ref);
        const m = owner ? (mapOf(owner.vertex.bone) ?? mapOf(owner.part.bone)) : null;
        return m ? turnHandles(v, m) : v;
      }
      const m = mapOf(v.bone) ?? ofPart;
      return m ? { ...turnHandles(v, m), ...apply(m, v) } : v;
    };
    copy.vertices = verticesOf(o).map(moved);
    if (holesOf(o).length) copy.holes = holesOf(o).map((hole) => hole.map(moved));
  }
}

/** A vertex with its handles through a matrix. @param {Vertex} v @param {Matrix} m @returns {Vertex} */
const turnHandles = (v, m) => ({ ...v, ...(v.in ? { in: applyVector(m, v.in) } : {}), ...(v.out ? { out: applyVector(m, v.out) } : {}) });

/** A vertex, for a message: its point ("arm.elbow") or its place ("arm's vertex 3"). @param {DocObject} part @param {Vertex} v @param {number} i */
const vertexLabel = (part, v, i) => (v.name ? `${part.id}.${v.name}` : `${part.id}'s vertex ${i}`);

/**
 * Why a `bone` does not fit where it is, or null: it must name a bone of the bone layer the object is in.
 * @param {Doc} doc @param {DocObject} object the layer or part, or the part a vertex is in @param {string} bone @param {string} who
 */
function bindingError(doc, object, bone, who) {
  const layer = boneLayerOf(doc, object);
  if (!layer) return `${who} is bound to "${bone}", but it is not inside a bone layer`;
  const named = findObject(doc, bone);
  if (named?.type === 'bone' && boneLayerOf(doc, named)?.id === layer.id) return null;
  const bones = bonesOf(doc, layer).map((b) => b.id);
  return `${who} is bound to "${bone}", but that is not a bone of ${layer.id} (its bones: ${bones.join(', ') || 'none yet'})`;
}

/**
 * What is wrong with the bindings of a document, or null.
 * @param {Doc} doc
 */
export function bonesError(doc) {
  for (const o of doc.objects) {
    if (typeof o.bone === 'string') {
      const problem = bindingError(doc, o, o.bone, o.id);
      if (problem) return problem;
    }
    for (const [i, v] of [...verticesOf(o), ...holesOf(o).flat()].entries()) {
      if (typeof v.bone !== 'string') continue;
      const problem = bindingError(doc, o, v.bone, vertexLabel(o, v, i));
      if (problem) return problem;
    }
  }
  return null;
}

/**
 * After a bone is renamed: what was bound to it is bound to its new id. Changes the document in place.
 * @param {Doc} doc @param {string} from @param {string} to
 */
export function renameBoneRefs(doc, from, to) {
  /** @param {Vertex} v */
  const renamed = (v) => (v.bone === from ? { ...v, bone: to } : v);
  for (const o of doc.objects) {
    if (o.bone === from) o.bone = to;
    if (verticesOf(o).some((v) => v.bone === from)) o.vertices = verticesOf(o).map(renamed);
    if (holesOf(o).flat().some((v) => v.bone === from)) o.holes = holesOf(o).map((hole) => hole.map(renamed));
  }
}

/**
 * The `set`s that mend what a batch left bound to a bone it took away: bound to that bone's nearest parent bone that
 * is still in its bone layer, or to none; and what the batch moved out of the bone layer of its bone, to none. A
 * bone id that was never a bone is not mended (a typo is refused).
 * @param {Doc} before @param {Doc} after
 * @returns {import('./operations.js').Operation[]}
 */
export function mendBones(before, after) {
  /** What a binding becomes: the same, another bone, or null. @param {DocObject} o @param {string} bone */
  const mended = (o, bone) => {
    if (!bindingError(after, o, bone, '')) return bone;
    const old = findObject(before, bone);
    if (old?.type !== 'bone') return bone;
    const layer = boneLayerOf(after, o);
    if (!layer || findObject(after, bone)) return null;
    for (let p = old.parent ? findObject(before, old.parent) : undefined; p?.type === 'bone'; p = p.parent ? findObject(before, p.parent) : undefined) {
      const now = findObject(after, p.id);
      if (now?.type === 'bone' && boneLayerOf(after, now)?.id === layer.id) return p.id;
    }
    return null;
  };
  /** @param {DocObject} o @param {Vertex} v @returns {Vertex} */
  const vertex = (o, v) => {
    if (typeof v.bone !== 'string') return v;
    const bone = mended(o, v.bone);
    if (bone === v.bone) return v;
    const { bone: _bone, ...rest } = v;
    return bone ? { ...rest, bone } : rest;
  };
  /** @type {import('./operations.js').Operation[]} */
  const ops = [];
  for (const o of after.objects) {
    /** @type {Record<string, unknown>} */
    const props = {};
    if (typeof o.bone === 'string') {
      const bone = mended(o, o.bone);
      if (bone !== o.bone) props.bone = bone;
    }
    const vertices = verticesOf(o).map((v) => vertex(o, v));
    if (vertices.some((v, i) => v !== verticesOf(o)[i])) props.vertices = vertices;
    const holes = holesOf(o).map((hole) => hole.map((v) => vertex(o, v)));
    if (holes.some((hole, h) => hole.some((v, i) => v !== holesOf(o)[h][i]))) props.holes = holes;
    if (Object.keys(props).length) ops.push({ op: 'set', target: o.id, props });
  }
  return ops;
}

/**
 * A bone's x, y, rotation and length from where its joint and tip go, in the bone layer's coordinates.
 * @param {Doc} doc @param {DocObject} layer the bone layer @param {string | null} parent its parent bone, or none
 * @param {Point} from @param {Point} to
 */
export function boneFromTo(doc, layer, parent, from, to) {
  const frame = parent ? boneFrames(doc, layer).get(parent) : undefined;
  const back = invert(frame ?? IDENTITY);
  const joint = apply(back, from);
  const along = applyVector(back, { x: to.x - from.x, y: to.y - from.y });
  const length = Math.hypot(along.x, along.y);
  if (length < 1e-6) throw new Error('the joint and the tip are at the same place: a bone needs a length');
  return { x: round2(joint.x), y: round2(joint.y), rotation: round2((Math.atan2(along.y, along.x) * 180) / Math.PI), length: round2(length) };
}

/**
 * The bone of a bone layer nearest to a place (in the bone layer's coordinates): the one whose stretch from joint
 * to tip passes closest. undefined when it has no bones.
 * @param {Doc} doc @param {DocObject} layer @param {Point} p
 */
export function nearestBone(doc, layer, p) {
  const frames = boneFrames(doc, layer);
  let best;
  let distance = Infinity;
  for (const bone of bonesOf(doc, layer)) {
    const frame = /** @type {Matrix} */ (frames.get(bone.id));
    const local = apply(invert(frame), p);
    const along = Math.max(0, Math.min(Number(bone.length ?? 100), local.x));
    const d = Math.hypot(local.x - along, local.y);
    if (d < distance - 1e-9) {
      distance = d;
      best = bone;
    }
  }
  return best;
}

/**
 * From a layer's coordinates to its bone layer's, in the setup.
 * @param {Doc} doc @param {DocObject} layer @param {DocObject} boneLayer
 */
export const inBoneLayer = (doc, layer, boneLayer) => multiply(invert(worldOf(doc, boneLayer.id)), worldOf(doc, layer.id));

/** The bone a point follows: its own, or its part's, or the nearest layer's on the way to its bone layer; or null. @param {Doc} doc @param {DocObject} part @param {Vertex} v */
export function boneOfPoint(doc, part, v) {
  if (v.ref) {
    const owner = pointOf(doc, v.ref);
    return owner && owner.part !== part ? boneOfPoint(doc, owner.part, owner.vertex) : null;
  }
  if (typeof v.bone === 'string') return v.bone;
  for (let o = /** @type {DocObject | undefined} */ (part); o && o.type !== 'skeleton'; o = o.parent ? findObject(doc, o.parent) : undefined) {
    if (typeof o.bone === 'string') return o.bone;
  }
  return null;
}


/**
 * Bind Points: the `set`s that bind some points to a bone (`bone`), to none (null), or each to the bone of its bone
 * layer nearest to it (`near`). A vertex that shares a point binds the point it shares (its owner's vertex).
 * @param {Doc} doc resolved (shared vertices have x, y)
 * @param {{ part: string, index: number }[]} points
 * @param {{ bone: string | null } | { near: true }} how
 * @returns {{ ops: import('./operations.js').Operation[], bones: Map<string, Set<string>> }} bones: the bones each part's points got
 */
export function bindPointsOps(doc, points, how) {
  /** @type {Map<string, Map<number, string | null>>} */
  const chosen = new Map();
  /** @type {Map<string, Set<string>>} */
  const bones = new Map();
  for (let { part: partId, index } of points) {
    let part = findObject(doc, partId);
    const v = part ? verticesOf(part)[index] : undefined;
    if (!part || !v) continue;
    if (v.ref) {
      const owner = pointOf(doc, v.ref);
      if (!owner) continue;
      part = owner.part;
      index = owner.index;
    }
    let bone = 'bone' in how ? how.bone : null;
    if ('near' in how) {
      const layer = boneLayerOf(doc, part);
      const holder = part.parent ? findObject(doc, part.parent) : undefined;
      if (!layer || !holder) continue;
      const at = apply(inBoneLayer(doc, holder, layer), verticesOf(part)[index]);
      bone = nearestBone(doc, layer, at)?.id ?? null;
      if (!bone) continue;
    }
    const forPart = chosen.get(part.id) ?? new Map();
    forPart.set(index, bone);
    chosen.set(part.id, forPart);
    if (bone) bones.set(part.id, (bones.get(part.id) ?? new Set()).add(bone));
  }
  /** @type {import('./operations.js').Operation[]} */
  const ops = [];
  for (const [partId, forPart] of chosen) {
    const part = /** @type {DocObject} */ (findObject(doc, partId));
    const vertices = verticesOf(part).map((v, i) => {
      const stored = storedVertex(v);
      if (!forPart.has(i)) return stored;
      const { bone: _old, ...rest } = stored;
      const bone = forPart.get(i);
      return bone ? { ...rest, bone } : rest;
    });
    ops.push({ op: 'set', target: partId, props: { vertices } });
  }
  return { ops, bones };
}
