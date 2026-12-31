// Bones and binding (decision 13 in docs/rebuild.md), as Moho's: a bone layer (`skeleton`) holds the bones and the
// drawing they move. A bone's joint is at x, y in its parent bone's frame (the joint at 0,0, the bone along +x), or in
// the bone layer's coordinates for a root bone, and it points along its rotation.
//
// What is stored is the rest pose (the setup). A layer or a part with `bone` (Bind Layer), or a vertex with `bone`
// (Bind Points), follows that bone by its delta: the matrix that takes the bone from where it is in the setup to
// where it is now. In the setup every delta is the identity, so binding moves nothing. "Now" is what a clip and the
// params animate (evaluate in pose.js), or a test pose that is not saved (bones turned by some degrees, as the
// editor's Manipulate Bones with Try and `aia render --turn` give it: turnValues). posedDoc gives the document posed
// (the bones moved, the drawing following them), and everything reads it: drawing, measuring, the editor, `aia` and
// the runtime.

import { childrenOf, findObject, subtree } from './document.js';
import { apply, applyVector, bounds, holesOf, IDENTITY, multiply, originOf, round2, roundVertex, verticesOf } from './geometry.js';
import { bendOf, chainsOf, nearAngle, ownFrame, sideOf, solved, targetsError, turnsTo } from './ik.js';
import { pointOf, storedVertex } from './points.js';
import { BONE_DELTA, contentBounds, invert, isLayer, isTransformed, layerMatrix, pivotOf, worldOf } from './transform.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./geometry.js').Matrix} Matrix
 * @typedef {import('./geometry.js').Point} Point
 * @typedef {import('./geometry.js').Vertex} Vertex
 * @typedef {import('./operations.js').Operation} Operation
 * @typedef {Record<string, number>} Turns degrees some bones turn from the setup, by bone id (a test pose)
 * @typedef {import('./pose.js').Values} Values
 * @typedef {{ part: string, index: number, hole?: number }} PointAt a vertex of a part: of its outline, or of hole `hole`
 */

// One color per bone (as Rive's, and v1's), to see which points and which drawing follow which: the editor paints
// bones and the points bound to them with it, and render --bones too.
const BONE_COLORS = ['#ff6b6b', '#ffa94d', '#e9d94a', '#69db7c', '#3bc9db', '#5c9dff', '#b197fc', '#f783ac'];

/** A bone's color, by its place among the document's bones. @param {Doc} doc @param {string} id */
export function boneColor(doc, id) {
  const i = doc.objects.filter((o) => o.type === 'bone').findIndex((b) => b.id === id);
  return i < 0 ? '#9a98a8' : BONE_COLORS[i % BONE_COLORS.length];
}

/** A bone's length, with the schema's default (bone.json). @param {DocObject} bone */
export const lengthOf = (bone) => Number(bone.length ?? 100);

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
 * @param {Doc} doc @param {DocObject} layer
 * @returns {Map<string, Matrix>}
 */
export function boneFrames(doc, layer) {
  /** @type {Map<string, Matrix>} */
  const frames = new Map();
  for (const bone of bonesOf(doc, layer)) {
    const parent = bone.parent ? frames.get(bone.parent) : undefined;
    frames.set(bone.id, parent ? multiply(parent, ownFrame(bone)) : ownFrame(bone));
  }
  return frames;
}

/**
 * Every bone of a bone layer on the artboard, in tree order, with its joint and tip (take a posed document to have
 * them posed).
 * @param {Doc} doc @param {DocObject} layer
 * @returns {{ bone: DocObject, joint: Point, tip: Point }[]}
 */
export function bonesOnArtboard(doc, layer) {
  const world = worldOf(doc, layer.id);
  const frames = boneFrames(doc, layer);
  return bonesOf(doc, layer).map((bone) => {
    const m = multiply(world, /** @type {Matrix} */ (frames.get(bone.id)));
    return { bone, joint: apply(m, { x: 0, y: 0 }), tip: apply(m, { x: lengthOf(bone), y: 0 }) };
  });
}

/**
 * A bone's joint and tip on the artboard (take a posed document to have them posed).
 * @param {Doc} doc @param {DocObject} bone
 * @returns {{ joint: Point, tip: Point } | null}
 */
export function boneOnArtboard(doc, bone) {
  const layer = boneLayerOf(doc, bone);
  const placed = layer ? bonesOnArtboard(doc, layer).find((b) => b.bone.id === bone.id) : undefined;
  return placed ? { joint: placed.joint, tip: placed.tip } : null;
}


/**
 * The document as some animated values pose it (evaluate in pose.js gives them; turnValues turns a test pose into
 * them): the setup with those values (withValues), drawn as its bones move it (skinned). Without values (undefined), the
 * setup as it is stored; with none animated ({}), the same, but for a bone with Flip, which bends as when it moves, so
 * it does not jump when something starts to play. Take it before resolveDoc.
 * @param {Doc} doc @param {Values} [values]
 * @returns {Doc}
 */
export function posedDoc(doc, values) {
  if (!values || (!Object.keys(values).length && !boneRigOf(doc).layers.some((l) => l.bones.some((b) => b.flip === true)))) return doc;
  return skinned(doc, withValues(doc, values));
}

/**
 * The setup with some animated values in it: each object's animated properties, and each animated point where it is
 * keyed (in its layer, before any bone moves it). It is the document the editor's tools edit in Animate and Puppet,
 * so what they change is read against what is seen; a layer transformed without an origin gets the pivot it has in
 * the setup. The same document when nothing is animated.
 * @param {Doc} doc the setup @param {Values} [values]
 * @returns {Doc}
 */
export function withValues(doc, values) {
  if (!values || !Object.keys(values).length) return doc;
  const rig = boneRigOf(doc);
  /** @type {Map<string, Record<string, unknown>>} the animated points of each part, by name */
  const pointsOf = new Map();
  for (const [target, v] of Object.entries(values)) {
    const dot = target.indexOf('.');
    if (dot < 0) continue;
    const part = target.slice(0, dot);
    if (!pointsOf.has(part)) pointsOf.set(part, {});
    /** @type {Record<string, unknown>} */ (pointsOf.get(part))[target.slice(dot + 1)] = v;
  }
  return {
    ...doc,
    objects: doc.objects.map((o) => {
      const own = values[o.id];
      const points = pointsOf.get(o.id);
      if (!own && !points) return o;
      const copy = own ? { ...o, ...own } : { ...o };
      // Its pivot would follow its posed content otherwise.
      if (isLayer(o) && !originOf(o) && isTransformed(copy)) {
        const p = rig.pivot(o);
        Object.assign(copy, { originX: p.x, originY: p.y });
      }
      if (points) {
        copy.vertices = verticesOf(o).map((v) => {
          const at = v.name ? /** @type {{ x?: number, y?: number } | undefined} */ (points[v.name]) : undefined;
          return at ? { ...v, x: at.x ?? v.x, y: at.y ?? v.y } : v;
        });
      }
      return copy;
    }),
  };
}

/**
 * How a working document (the setup with animated values: withValues, or a tool's preview of it) is drawn: the
 * vertices bound to a bone that moved from the setup moved in their layer, and the layers bound to one with a delta
 * their matrix applies (BONE_DELTA in transform.js). Shared points follow their owner's bone, their handles turning
 * with it. A transformed layer without an origin keeps the pivot it has in the setup. A copy.
 * @param {Doc} setup @param {Doc} working
 * @returns {Doc}
 */
export function skinned(setup, working) {
  const rig = boneRigOf(setup);
  /** @type {Map<string, DocObject>} */
  const copies = new Map();
  const posed = {
    ...working,
    objects: working.objects.map((o) => {
      const copy = { ...o };
      if (isLayer(o) && !originOf(o) && isTransformed(o)) {
        const before = rig.byId.get(o.id);
        const p = before ? rig.pivot(before) : pivotOf(working, o);
        Object.assign(copy, { originX: p.x, originY: p.y });
      }
      copies.set(o.id, copy);
      return copy;
    }),
  };
  for (const layer of rig.layers) poseBoneLayer(posed, copies, layer, rig);
  return posed;
}

/** How the bones move each vertex of a posed part, in its layer's coordinates (set by `skinned` on its copies; never saved). */
const POINT_MOVE = Symbol('pointMove');

/** How far a vertex may be from where it was and still be the same one: what rounding to a hundredth moves it. */
const SAME_PLACE = 0.0051;

/** @param {Point | undefined} a @param {Point | undefined} b */
const samePlace = (a, b) => Math.abs((a?.x ?? 0) - (b?.x ?? 0)) < SAME_PLACE && Math.abs((a?.y ?? 0) - (b?.y ?? 0)) < SAME_PLACE;

/** @param {Vertex} a @param {Vertex} b */
const sameVertex = (a, b) => samePlace(a, b) && samePlace(a.in, b.in) && samePlace(a.out, b.out);

/**
 * The vertices a tool changed where a part is seen (posed by its bones), back where the working document keeps them:
 * before any bone moves them, which is what a clip keys. Those it did not change are the working part's own.
 * @param {DocObject} working the part in the working document @param {DocObject} seen the same part posed (skinned)
 * @param {Vertex[]} vertices the seen part's, changed; one more when a point was added
 * @returns {Vertex[]}
 */
export function unposedVertices(working, seen, vertices) {
  const [own, posed] = [verticesOf(working), verticesOf(seen)];
  const added = vertices.length - posed.length;
  const moveOf = /** @type {((v: Vertex) => Matrix | null) | undefined} */ (/** @type {any} */ (seen)[POINT_MOVE]);
  return vertices.map((v, i) => {
    for (const k of added > 0 ? [i, i - added] : [i]) if (posed[k] && sameVertex(posed[k], v)) return own[k];
    const m = moveOf?.(v);
    if (!m) return roundVertex(v);
    const back = invert(m);
    return roundVertex({ ...turnHandles(v, back), ...apply(back, v) });
  });
}

/**
 * @typedef {{ layer: DocObject, bones: DocObject[], members: DocObject[], setupFrames: Map<string, Matrix>, setupOf: Map<string, Matrix>, chains: import('./ik.js').Chain[] }} BoneLayerRig
 * @typedef {{ layers: BoneLayerRig[], byId: Map<string, DocObject>, pivot: (layer: DocObject) => Point }} BoneRig
 */

/** @type {WeakMap<Doc, BoneRig>} */
const BONE_RIGS = new WeakMap();

/**
 * What posing a document needs from its setup, found once per document object (a document is never changed in place:
 * operations give a new one), so each frame only walks it: the objects by id, and for each bone layer its bones, what
 * it moves, where its bones are and each of its layers' matrix in the setup; layers' pivots as they are asked for.
 * @param {Doc} doc @returns {BoneRig}
 */
function boneRigOf(doc) {
  const known = BONE_RIGS.get(doc);
  if (known) return known;
  const byId = new Map(doc.objects.map((o) => [o.id, o]));
  /** @type {Map<string, Point>} */
  const pivots = new Map();
  /** @type {BoneLayerRig[]} */
  const layers = [];
  for (const layer of doc.objects) {
    if (layer.type !== 'skeleton') continue;
    const inside = subtree(doc, layer.id).slice(1).filter((o) => boneLayerOf(doc, o)?.id === layer.id);
    const bones = inside.filter((o) => o.type === 'bone');
    const members = inside.filter((o) => o.type !== 'bone' && (isLayer(o) || o.type === 'path'));
    /** @type {Map<string, Matrix>} */
    const setupOf = new Map([[layer.id, IDENTITY]]);
    for (const o of members) {
      const parent = setupOf.get(/** @type {string} */ (o.parent));
      if (parent && isLayer(o)) setupOf.set(o.id, multiply(parent, layerMatrix(doc, o)));
    }
    layers.push({ layer, bones, members, setupFrames: boneFrames(doc, layer), setupOf, chains: chainsOf(bones) });
  }
  /** @type {BoneRig} */
  const rig = {
    layers,
    byId,
    pivot: (o) => {
      if (!pivots.has(o.id)) pivots.set(o.id, pivotOf(doc, o));
      return /** @type {Point} */ (pivots.get(o.id));
    },
  };
  BONE_RIGS.set(doc, rig);
  return rig;
}

/**
 * Poses what one bone layer holds, into `posed` (its copies of the objects).
 * @param {Doc} posed @param {Map<string, DocObject>} copies the posed objects by id @param {BoneLayerRig} layerRig @param {BoneRig} rig
 */
function poseBoneLayer(posed, copies, layerRig, rig) {
  const { layer, bones, members, setupFrames: setup, setupOf, chains } = layerRig;
  // The targets first: what follows, and whoever reads the posed document, finds their bones turned.
  for (const [id, rotation] of solved(bones.map((b) => copies.get(b.id) ?? b), chains).rotations) {
    const copy = copies.get(id);
    if (copy) copy.rotation = rotation;
  }
  /** @type {Map<string, Matrix>} */
  const now = new Map();
  for (const bone of bones) {
    const b = copies.get(bone.id) ?? bone;
    const parent = b.parent ? now.get(b.parent) : undefined;
    now.set(b.id, parent ? multiply(parent, ownFrame(b)) : ownFrame(b));
  }
  /** @type {Map<string, Matrix | null>} */
  const deltas = new Map();
  /** The delta of a bone of this layer, or null. @param {unknown} id @returns {Matrix | null} */
  const deltaOf = (id) => {
    if (typeof id !== 'string') return null;
    if (!deltas.has(id)) {
      const from = setup.get(id);
      const to = now.get(id);
      deltas.set(id, from && to ? multiply(to, invert(from)) : null);
    }
    return /** @type {Matrix | null} */ (deltas.get(id));
  };
  // From each layer's coordinates to the bone layer's, posed.
  const posedOf = new Map([[layer.id, IDENTITY]]);
  for (const o of members) {
    const copy = copies.get(o.id);
    if (!copy) continue;
    const inSetup = setupOf.get(/** @type {string} */ (o.parent));
    const inPose = posedOf.get(/** @type {string} */ (o.parent));
    if (!inSetup || !inPose) continue;
    if (isLayer(o)) {
      const own = layerMatrix(posed, copy);
      const delta = deltaOf(o.bone);
      // Seen from its parent (which may follow another bone): what takes it where the bone takes it.
      const local = delta ? multiply(invert(inPose), multiply(delta, inSetup)) : null;
      if (local) /** @type {any} */ (copy)[BONE_DELTA] = local;
      posedOf.set(o.id, local ? multiply(inPose, multiply(local, own)) : multiply(inPose, own));
      continue;
    }
    const back = invert(inPose);
    /** @type {Map<unknown, Matrix | null>} */
    const maps = new Map();
    /** How a bone moves a point of this part, in its layer's coordinates. @param {unknown} bone */
    const mapOf = (bone) => {
      if (!maps.has(bone)) {
        const delta = deltaOf(bone);
        maps.set(bone, delta ? multiply(back, multiply(delta, inSetup)) : null);
      }
      return /** @type {Matrix | null} */ (maps.get(bone));
    };
    /** How its bone moves a vertex: a shared one goes with its owner's. @param {Vertex} v */
    const moveOf = (v) => {
      if (!v.ref) return mapOf(pointBone(o, v));
      const [partId, name] = String(v.ref).split('.');
      const owner = rig.byId.get(partId);
      const vertex = owner ? verticesOf(owner).find((w) => w.name === name) : undefined;
      return owner && vertex ? mapOf(pointBone(owner, vertex)) : null;
    };
    /** @param {Vertex} v @returns {Vertex} */
    const moved = (v) => {
      const m = moveOf(v);
      if (!m) return v;
      // Where a shared one is comes from its owner (resolveDoc); its handles turn with the owner's bone. The owner is
      // in the same layer, whose own bone the layer's delta already applies.
      return v.ref ? turnHandles(v, m) : { ...turnHandles(v, m), ...apply(m, v) };
    };
    /** @type {any} */ (copy)[POINT_MOVE] = moveOf;
    copy.vertices = verticesOf(copy).map(moved);
    if (holesOf(o).length) copy.holes = holesOf(o).map((hole) => hole.map(moved));
  }
}

/** The bone a vertex of its own follows within its layer: its own, or its part's (Bind Layer of the part). @param {DocObject} part @param {Vertex} v */
const pointBone = (part, v) => (typeof v.bone === 'string' ? v.bone : typeof part.bone === 'string' ? part.bone : null);

/**
 * The bone a point follows: its own, its part's, or the nearest layer's on the way to its bone layer; a shared point
 * follows its owner's. null when it follows none.
 * @param {Doc} doc @param {DocObject} part @param {Vertex} v
 * @returns {string | null}
 */
export function boneOfPoint(doc, part, v) {
  if (v.ref) {
    const owner = pointOf(doc, v.ref);
    return owner ? boneOfPoint(doc, owner.part, owner.vertex) : null;
  }
  const own = pointBone(part, v);
  if (own) return own;
  for (let o = part.parent ? findObject(doc, part.parent) : undefined; o && o.type !== 'skeleton'; o = o.parent ? findObject(doc, o.parent) : undefined) {
    if (typeof o.bone === 'string') return o.bone;
  }
  return null;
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
    if (o.type === 'skeleton') {
      const problem = targetsError(bonesOf(doc, o));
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
    if (o.type === 'bone' && o.target === from) o.target = to;
    if (verticesOf(o).some((v) => v.bone === from)) o.vertices = verticesOf(o).map(renamed);
    if (holesOf(o).flat().some((v) => v.bone === from)) o.holes = holesOf(o).map((hole) => hole.map(renamed));
  }
}

/**
 * The `set`s that mend what a batch left bound to a bone it took away: bound to that bone's nearest parent bone that
 * is still in its bone layer, or to none; and what the batch moved out of the bone layer of its bone, to none. A Target
 * that was taken away is none. A bone the batch renamed counts by its old id. A bone id that was never a bone is not mended (a typo is refused), nor what
 * the batch binds itself (a set of `bone`, or of a part's vertices or holes): a wrong bone there is refused.
 * @param {Doc} before @param {Doc} after @param {Operation[]} ops the batch
 * @returns {Operation[]}
 */
export function mendBones(before, after, ops) {
  /** @type {Map<string, string>} each id the batch renamed to, back to the id it had before the batch */
  const renamedFrom = new Map();
  for (const op of ops) {
    if (op.op !== 'rename' || typeof op.id !== 'string' || typeof op.target !== 'string') continue;
    renamedFrom.set(op.id, renamedFrom.get(op.target) ?? op.target);
  }
  // What the batch binds itself is not mended: a wrong bone there is refused (as a typo), not quietly dropped.
  /** @type {Set<string>} */
  const setBone = new Set();
  /** @type {Set<string>} */
  const setPoints = new Set();
  /** @type {Set<string>} */
  const setTarget = new Set();
  for (const op of ops) {
    if (op.op !== 'set' || !op.props || typeof op.props !== 'object') continue;
    if ('bone' in op.props) setBone.add(String(op.target));
    if ('target' in op.props) setTarget.add(String(op.target));
    if ('vertices' in op.props || 'holes' in op.props) setPoints.add(String(op.target));
  }
  /** What a binding becomes: the same, another bone, or null. @param {DocObject} o @param {string} bone */
  const mended = (o, bone) => {
    if (!bindingError(after, o, bone, '')) return bone;
    const old = findObject(before, renamedFrom.get(bone) ?? bone);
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
  /** @type {Operation[]} */
  const mends = [];
  for (const o of after.objects) {
    /** @type {Record<string, unknown>} */
    const props = {};
    if (typeof o.bone === 'string' && !setBone.has(o.id)) {
      const bone = mended(o, o.bone);
      if (bone !== o.bone) props.bone = bone;
    }
    if (o.type === 'bone' && typeof o.target === 'string' && !setTarget.has(o.id)) {
      const there = findObject(after, o.target);
      if (there?.type !== 'bone' || boneLayerOf(after, there)?.id !== boneLayerOf(after, o)?.id) Object.assign(props, { target: null, flip: false });
    }
    if (!setPoints.has(o.id)) {
      const vertices = verticesOf(o).map((v) => vertex(o, v));
      if (vertices.some((v, i) => v !== verticesOf(o)[i])) props.vertices = vertices;
      const holes = holesOf(o).map((hole) => hole.map((v) => vertex(o, v)));
      if (holes.some((hole, h) => hole.some((v, i) => v !== holesOf(o)[h][i]))) props.holes = holes;
    }
    if (Object.keys(props).length) mends.push({ op: 'set', target: o.id, props });
  }
  return mends;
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
 * Reparent Bone: the ops that hang a bone from another bone of its bone layer, or make it a root bone (`parent` the
 * bone layer itself), without it moving: its x, y and rotation are recomputed in the new parent's frame. Its child
 * bones go with it.
 * @param {Doc} doc @param {string} boneId @param {string} parentId a bone, or the bone layer
 * @returns {Operation[]} none when it already hangs there
 */
export function reparentOps(doc, boneId, parentId) {
  const bone = findObject(doc, boneId);
  if (bone?.type !== 'bone') throw new Error(`${boneId} is not a bone`);
  const layer = /** @type {DocObject} */ (boneLayerOf(doc, bone));
  const parent = findObject(doc, parentId);
  const toRoot = parent?.id === layer.id;
  if (!toRoot && (parent?.type !== 'bone' || boneLayerOf(doc, parent)?.id !== layer.id)) {
    throw new Error(`${parentId} is not a bone of ${layer.id} (a bone hangs from a bone of its own bone layer, or from the bone layer itself as a root)`);
  }
  if (parentId === boneId || subtree(doc, boneId).some((o) => o.id === parentId)) throw new Error(`${parentId} hangs from ${boneId}: a bone cannot hang from itself or one of its children`);
  if (bone.parent === parentId) return [];
  const frames = boneFrames(doc, layer);
  const place = /** @type {Matrix} */ (frames.get(boneId));
  const local = toRoot ? place : multiply(invert(/** @type {Matrix} */ (frames.get(parentId))), place);
  const rotation = (Math.atan2(local[1], local[0]) * 180) / Math.PI;
  return [
    { op: 'move', target: boneId, parent: parentId },
    { op: 'set', target: boneId, props: { x: round2(local[4]), y: round2(local[5]), rotation: round2(rotation) } },
  ];
}

/**
 * Reparent Bone for several bones at once: each hangs from `parentId`, or (null) becomes a root bone of its own bone
 * layer, none of them moving. They go one after another, each from where the ones before left the document, so a
 * bone and its child can go together. Throws on the first that cannot (none then changes).
 * @param {Doc} doc @param {string[]} ids @param {string | null} parentId
 * @returns {Operation[]}
 */
export function reparentManyOps(doc, ids, parentId) {
  /** @type {Operation[]} */
  const ops = [];
  let current = doc;
  for (const id of ids) {
    const bone = findObject(current, id);
    const target = parentId ?? (bone ? boneLayerOf(current, bone)?.id : undefined) ?? id;
    const step = reparentOps(current, id, target);
    ops.push(...step);
    const props = step.find((op) => op.op === 'set')?.props;
    if (props) current = { ...current, objects: current.objects.map((o) => (o.id === id ? { ...o, ...props, parent: target } : o)) };
  }
  return ops;
}

/**
 * The Targets of a document: each bone with one, the parent that helps it, the bone it reaches for, how its knee bends
 * in the rest pose (degrees; `flip` bends it to the other side) and how far its tip is from the target's joint there.
 * @param {Doc} doc the setup
 * @returns {{ bone: string, helper: string, target: string, bent: number, side: 1 | -1, apart: number }[]}
 */
export const targetsOf = (doc) => boneRigOf(doc).layers.flatMap((l) => l.chains.map(({ hold, ...chain }) => ({ ...chain, apart: Math.hypot(hold.x, hold.y) })));

/** The Target that turns a bone (as the one that has it, or as the parent that helps), or undefined. @param {Doc} doc @param {string} id */
export const targetTurning = (doc, id) => targetsOf(doc).find((t) => t.bone === id || t.helper === id);

/**
 * How far each bone with a Target stays from it in a posed document, in the bone layer's units: 0 when it reaches it.
 * @param {Doc} setup @param {Doc} posed @returns {Map<string, number>} by the bone with the target
 */
export function shortOf(setup, posed) {
  const byId = new Map(posed.objects.map((o) => [o.id, o]));
  return new Map(boneRigOf(setup).layers.flatMap((l) => [...solved(l.bones.map((b) => byId.get(b.id) ?? b), l.chains).short]));
}

/**
 * Giving a bone a Target, or taking it off (null). A target that hangs from the bones that look for it (the foot, from
 * the calf) comes loose first, as a root bone, without moving. Throws when it cannot be.
 * @param {Doc} doc @param {string} boneId @param {string | null} target @param {boolean} [flip] left as it is when not said
 * @returns {{ ops: Operation[], freed: string | null }} freed: the bone it hung from
 */
export function targetOps(doc, boneId, target, flip) {
  const bone = findObject(doc, boneId);
  if (bone?.type !== 'bone') throw new Error(`${boneId} is not a bone`);
  if (target === null) return { ops: bone.target || bone.flip ? [{ op: 'set', target: boneId, props: { target: null, flip: false } }] : [], freed: null };
  const layer = /** @type {DocObject} */ (boneLayerOf(doc, bone));
  const wanted = findObject(doc, target);
  const set = { op: 'set', target: boneId, props: { target, ...(flip === undefined ? {} : { flip }) } };
  /** @type {Operation[]} */
  const ops = [];
  let current = doc;
  let freed = null;
  if (wanted?.type === 'bone' && target !== boneId && target !== bone.parent) {
    const line = new Set([boneId, bone.parent]);
    for (let p = wanted.parent; p && p !== layer.id && !freed; p = findObject(doc, p)?.parent ?? null) if (line.has(p)) freed = wanted.parent;
    if (freed) {
      ops.push(...reparentOps(doc, target, layer.id));
      const placed = /** @type {Operation} */ (ops.at(-1)).props;
      current = { ...doc, objects: doc.objects.map((o) => (o === wanted ? { ...o, ...placed, parent: layer.id } : o)) };
    }
  }
  current = { ...current, objects: current.objects.map((o) => (o.id === boneId ? { ...o, ...set.props } : o)) };
  const problem = targetsError(subtree(current, layer.id).filter((o) => o.type === 'bone' && boneLayerOf(current, o)?.id === layer.id));
  if (problem) throw new Error(problem);
  if (bone.target !== target || (flip !== undefined && (bone.flip === true) !== flip)) ops.push(set);
  return { ops, freed };
}

/**
 * Reach: takes a bone's joint to a place by turning the two bones above it (one, if there is only one), as they are
 * now. It ties nothing: these are plain rotations. A bone with none above it, or that is some bone's Target, moves there
 * itself, and what reaches for it follows. Throws when a Target already turns the bones it would turn.
 * @param {Doc} doc the setup @param {Doc} posed as the bones are now (skinned) @param {string} boneId @param {Point} goal in the bone layer's coordinates
 * @param {{ side?: 1 | -1, flip?: boolean }} [options] side: where the middle joint bends (else as it bends now, or in the rest pose when it is
 *   straight); flip: to the other side
 * @returns {{ values: Record<string, Record<string, number>>, short: number, side: 1 | -1 }} values: what each bone is
 *   set to; short: how far from the goal it stays, in the bone layer's units
 */
export function reachOf(doc, posed, boneId, goal, { side, flip = false } = {}) {
  const bone = findObject(posed, boneId);
  const layer = bone ? boneLayerOf(posed, bone) : undefined;
  if (bone?.type !== 'bone' || !layer) throw new Error(`${boneId} is not a bone`);
  const frames = boneFrames(posed, layer);
  /** @param {DocObject} b */
  const above = (b) => (b.parent && frames.has(b.parent) ? findObject(posed, b.parent) : undefined);
  /** The goal in the frame a bone hangs from. @param {DocObject} b */
  const inside = (b) => (above(b) ? apply(invert(/** @type {Matrix} */ (frames.get(/** @type {string} */ (b.parent)))), goal) : goal);
  const second = above(bone);
  const own = targetsOf(doc).find((t) => t.bone === boneId);
  if (own && targetsOf(doc).some((t) => t.target === boneId)) throw new Error(`${boneId} is a Target and turns to reach its own, ${own.target}, so it cannot be taken anywhere by itself: move ${own.target} instead`);
  if (!second || targetsOf(doc).some((t) => t.target === boneId)) {
    const at = inside(bone);
    return { values: { [boneId]: { x: round2(at.x), y: round2(at.y) } }, short: 0, side: 1 };
  }
  /** @param {string} id */
  const taken = (id) => targetTurning(doc, id);
  const held = taken(second.id);
  if (held) throw new Error(`${second.id} already turns to reach its Target, so it cannot take ${boneId} anywhere: move ${held.target} instead`);
  const point = { x: Number(bone.x ?? 0), y: Number(bone.y ?? 0) };
  const first = above(second);
  if (!first || taken(first.id)) {
    const to = inside(second);
    const from = { x: Number(second.x ?? 0), y: Number(second.y ?? 0) };
    const [far, long] = [Math.hypot(to.x - from.x, to.y - from.y), Math.hypot(point.x, point.y)];
    const angle = far < 1e-6 ? null : ((Math.atan2(to.y - from.y, to.x - from.x) - Math.atan2(point.y, point.x)) * 180) / Math.PI;
    const now = Number(second.rotation ?? 0);
    return { values: { [second.id]: { rotation: round2(angle === null ? now : nearAngle(angle, now)) } }, short: Math.abs(far - long), side: 1 };
  }
  const now = bendOf(second, point);
  const rest = findObject(doc, second.id);
  const chosen = side ?? /** @type {1 | -1} */ (sideOf(Math.abs(now) > 1 || !rest ? now : bendOf(rest, point)) * (flip ? -1 : 1));
  const turns = turnsTo(first, second, point, inside(first), chosen);
  return { values: { [first.id]: { rotation: round2(turns.first) }, [second.id]: { rotation: round2(turns.second) } }, short: turns.short, side: chosen };
}

/**
 * What else a change of the setup turns for the legs to stay on their Targets, where they were at rest: moving a foot in
 * Design moves its leg too. Without it the tip would stay behind, and that gap would be its rest from then on.
 * @param {Doc} doc the setup before @param {Record<string, Record<string, number>>} values what the change sets on some bones
 * @returns {Record<string, Record<string, number>>} the values, and the rotations that follow
 */
export function followed(doc, values) {
  const out = { ...values };
  for (const { bones, chains } of boneRigOf(doc).layers) {
    if (!bones.some((b) => values[b.id])) continue;
    // By the side of the rest pose: Flip is for posing, the setup keeps its own.
    const { rotations } = solved(bones.map((b) => ({ ...b, ...values[b.id] })), chains.map((c) => ({ ...c, side: sideOf(c.bent) })));
    for (const [id, rotation] of rotations) {
      const was = Number(bones.find((b) => b.id === id)?.rotation ?? 0);
      if (Math.abs(rotation - was) > 0.005) out[id] = { ...out[id], rotation: round2(rotation) };
    }
  }
  return out;
}

/**
 * How much each of several bones turns when the one grabbed turns by `degrees` (Manipulate Bones with several picked):
 * the same, but the other way round for a bone whose bone layer is mirrored and the grabbed one's is not (or the other
 * way), so on the artboard they all turn the way the pointer goes. Each turns relative to its parent, so a picked
 * child of a picked bone turns twice as much on the artboard (as in Moho).
 * @param {Doc} doc @param {string[]} ids @param {string} grabbed @param {number} degrees
 * @returns {Map<string, number>}
 */
export function turnsTogether(doc, ids, grabbed, degrees) {
  /** @param {string} id */
  const side = (id) => {
    const bone = findObject(doc, id);
    const layer = bone ? boneLayerOf(doc, bone) : undefined;
    const m = layer ? worldOf(doc, layer.id) : IDENTITY;
    return m[0] * m[3] - m[1] * m[2] < 0 ? -1 : 1;
  };
  const mine = side(grabbed);
  return new Map(ids.map((id) => [id, degrees * side(id) * mine]));
}

/**
 * Unbinding a piece (`aia bind --none`, and Bind Layer's second click): a layer or part stops following its bone, and
 * the points of its own of the parts in it stop too, so nothing in it follows a bone of its own. On a bone layer,
 * everything in it (not in a bone layer inside it). The points come back to be unbound together with others
 * (bindPointsOps with bone null).
 * @param {Doc} doc @param {DocObject} object
 * @returns {{ ops: Operation[], points: PointAt[] }} ops: only for what is bound
 */
export function unbindOps(doc, object) {
  /** @type {Operation[]} */
  const ops = [];
  /** @type {PointAt[]} */
  const points = [];
  const isSkeleton = object.type === 'skeleton';
  for (const o of subtree(doc, object.id)) {
    if (o.type === 'bone') continue;
    if (isSkeleton && (o.id === object.id || boneLayerOf(doc, o)?.id !== object.id)) continue;
    if (typeof o.bone === 'string' && (isSkeleton || o.id === object.id)) ops.push({ op: 'set', target: o.id, props: { bone: null } });
    if (o.type === 'path') points.push(...ownPointsOf(doc, o).filter((p) => typeof (p.hole === undefined ? verticesOf(o)[p.index] : holesOf(o)[p.hole][p.index])?.bone === 'string'));
  }
  return { ops, points };
}

/**
 * The bone of a bone layer nearest to a place (in the bone layer's coordinates): the one whose stretch from joint
 * to tip passes closest; at a joint, where two bones meet, the parent (the one listed first). undefined when it has
 * no bones.
 * @param {Doc} doc @param {DocObject} layer @param {Point} p
 */
export function nearestBone(doc, layer, p) {
  const frames = boneFrames(doc, layer);
  let best;
  let distance = Infinity;
  for (const bone of bonesOf(doc, layer)) {
    const local = apply(invert(/** @type {Matrix} */ (frames.get(bone.id))), p);
    const along = Math.max(0, Math.min(lengthOf(bone), local.x));
    const d = Math.hypot(local.x - along, local.y);
    if (d < distance - 1e-6) {
      distance = d;
      best = bone;
    }
  }
  return best;
}

/** From a layer's coordinates to its bone layer's, in the setup. @param {Doc} doc @param {DocObject} layer @param {DocObject} boneLayer */
const inBoneLayer = (doc, layer, boneLayer) => multiply(invert(worldOf(doc, boneLayer.id)), worldOf(doc, layer.id));

/**
 * The points of their own (not shared from another part) of a part, or of every part of a vector layer: its outlines'
 * and its holes'. What Bind Points binds "all of".
 * @param {Doc} doc @param {DocObject} object
 * @returns {PointAt[]}
 */
export function ownPointsOf(doc, object) {
  const parts = object.type === 'path' ? [object] : childrenOf(doc, object.id).filter((o) => o.type === 'path');
  return parts.flatMap((part) => [
    ...verticesOf(part).flatMap((v, index) => (v.ref ? [] : [{ part: part.id, index }])),
    ...holesOf(part).flatMap((hole, h) => hole.flatMap((v, index) => (v.ref ? [] : [{ part: part.id, index, hole: h }]))),
  ]);
}

/**
 * Bind Points: the `set`s that bind some points to a bone (`bone`), to none (null), or each to the bone of its bone
 * layer nearest to it (`near`). A vertex that shares a point binds the point it shares (its owner's vertex).
 * @param {Doc} doc resolved (shared vertices have x, y)
 * @param {PointAt[]} points
 * @param {{ bone: string | null } | { near: true }} how
 * @returns {{ ops: Operation[], chosen: { point: PointAt, bone: string | null }[] }} chosen: what each point got
 */
export function bindPointsOps(doc, points, how) {
  /** @type {Map<string, Map<string, string | null>>} by part, then "hole:index" ("-1:3" for the outline's vertex 3) */
  const byPart = new Map();
  /** @type {{ point: PointAt, bone: string | null }[]} */
  const chosen = [];
  for (const point of points) {
    let part = findObject(doc, point.part);
    const list = part ? (point.hole === undefined ? verticesOf(part) : (holesOf(part)[point.hole] ?? [])) : [];
    const v = list[point.index];
    if (!part || !v) continue;
    /** @type {PointAt} */
    let at = point;
    if (v.ref) {
      const owner = pointOf(doc, v.ref);
      if (!owner) continue;
      part = owner.part;
      at = { part: owner.part.id, index: owner.index };
    }
    let bone = 'bone' in how ? how.bone : null;
    if ('near' in how) {
      const layer = boneLayerOf(doc, part);
      const holder = part.parent ? findObject(doc, part.parent) : undefined;
      if (!layer || !holder) continue;
      const vertex = at.hole === undefined ? verticesOf(part)[at.index] : holesOf(part)[at.hole][at.index];
      bone = nearestBone(doc, layer, apply(inBoneLayer(doc, holder, layer), vertex))?.id ?? null;
      if (!bone) continue;
    }
    const forPart = byPart.get(part.id) ?? new Map();
    forPart.set(`${at.hole ?? -1}:${at.index}`, bone);
    byPart.set(part.id, forPart);
    chosen.push({ point: at, bone });
  }
  /** @type {Operation[]} */
  const ops = [];
  for (const [partId, forPart] of byPart) {
    const part = /** @type {DocObject} */ (findObject(doc, partId));
    let changed = false;
    /** @param {Vertex} v @param {number} i @param {number} hole */
    const bound = (v, i, hole) => {
      const stored = storedVertex(v);
      const key = `${hole}:${i}`;
      if (!forPart.has(key)) return stored;
      const { bone: old, ...rest } = stored;
      const bone = forPart.get(key);
      if ((old ?? null) !== (bone ?? null)) changed = true;
      return bone ? { ...rest, bone } : rest;
    };
    /** @type {Record<string, unknown>} */
    const props = { vertices: verticesOf(part).map((v, i) => bound(v, i, -1)) };
    if ([...forPart.keys()].some((k) => !k.startsWith('-1:'))) props.holes = holesOf(part).map((hole, h) => hole.map((v, i) => bound(v, i, h)));
    // A part whose points already follow those bones gives no step.
    if (changed) ops.push({ op: 'set', target: partId, props });
  }
  return { ops, chosen };
}

/**
 * «Bind all by proximity» (Bind Layer): each piece of a bone layer that follows no bone goes to the bone nearest the
 * center of its box, with pieces as large as possible: a layer with nothing bound inside goes whole; one with
 * something bound inside goes down to what is inside it (its layers, or a vector layer's parts). The box and not the
 * pivot, since a pivot tends to sit at the joint, right between two bones.
 * @param {Doc} doc resolved @param {DocObject} layer the bone layer
 * @param {(id: string) => boolean} [skip] what to leave alone (the editor's locked layers)
 * @returns {{ ops: Operation[], chosen: { id: string, bone: string }[] }}
 */
export function bindByProximityOps(doc, layer, skip = () => false) {
  /** @type {{ id: string, bone: string }[]} */
  const chosen = [];
  const back = invert(worldOf(doc, layer.id));
  /** Whether anything in an object (it included) already follows a bone. @param {DocObject} o */
  const bound = (o) =>
    subtree(doc, o.id).some((x) => x.type !== 'bone' && (typeof x.bone === 'string' || [...verticesOf(x), ...holesOf(x).flat()].some((v) => typeof v.bone === 'string')));
  /** The center of an object's box, in the bone layer's coordinates, or null when it draws nothing. @param {DocObject} o */
  const centerOf = (o) => {
    const box = isLayer(o) ? contentBounds(doc, o) : bounds([o]);
    if (!box) return null;
    const m = multiply(back, worldOf(doc, isLayer(o) ? o.id : /** @type {string} */ (o.parent)));
    return apply(m, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  };
  /** @param {DocObject} o */
  const visit = (o) => {
    if (o.type === 'bone' || skip(o.id)) return;
    // A bone layer inside follows a bone whole: what is in it follows its own bones.
    if (!bound(o) || (o.type === 'skeleton' && typeof o.bone !== 'string')) {
      const at = centerOf(o);
      const bone = at ? nearestBone(doc, layer, at) : undefined;
      if (bone) chosen.push({ id: o.id, bone: bone.id });
      return;
    }
    if (typeof o.bone === 'string' || o.type === 'path') return;
    for (const child of childrenOf(doc, o.id)) visit(child);
  };
  for (const child of childrenOf(doc, layer.id)) visit(child);
  return { ops: chosen.map(({ id, bone }) => ({ op: 'set', target: id, props: { bone } })), chosen };
}
