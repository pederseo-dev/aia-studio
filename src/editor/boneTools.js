// Bones on the canvas (part 5 in docs/rebuild.md), as Moho's and as v1's editor had them (main: src/editor/bones.js).
// Bones are drawn in the overlay (they are not part of the drawing nor rows in Layers), each in its color (as Rive's),
// which also paints the points bound to it. The bone group has five tools:
// - Add Bone (B): only creates. Dragging on an empty place makes a bone: inside the picked bone, or a root bone of the
//   bone layer in use (with none, a bone layer is made). Dragging from the tip of the picked bone chains a new one at
//   that tip. A click on a bone picks it (to hang children on it).
// - Manipulate Bones (Z): only adjusts. Dragging a bone turns it around its joint; the joint handle moves it, the tip
//   handle changes its direction and length (Shift: 15° steps). That changes the setup, so what is bound stays. With
//   Try on, dragging turns bones in a test pose that is never saved (state.turns), to see what is bound follow them;
//   Reset (Esc) puts them back.
// - Reparent Bone: a click only picks (Shift or Ctrl + click adds or takes out, a click on an empty place drops them).
//   The bar makes the change: «Parent to …» hangs the picked ones from the last one picked, «Clear parent» makes them
//   root bones. They do not move. While it is on, the hierarchy is drawn.
// - Bind Layer (L): a click on a bone picks it; a click on the drawing (or on its row in Layers) binds its layer to it
//   whole, and another click unbinds it. Alt + click takes the layer it is in.
// - Bind Points (I): it works on one vector layer, the one picked last. Its points show in the color of their bone;
//   they are picked with a click (Shift adds or takes out) or a box (Shift adds, Alt takes out); a click on a bone
//   picks the bone, and Space (or Bind) binds the picked points to it.
// Every change is a batch of operations, and the math is the core's (core/skeleton.js), as `aia bone` and `aia bind`.

import { findObject, idFromName } from '../core/document.js';
import { apply, holesOf, multiply, round2, verticesOf } from '../core/geometry.js';
import { bindByProximityOps, bindPointsOps, boneColor, boneFrames, boneFromTo, boneLayerOf, boneOfPoint, bonesOf, bonesOnArtboard, ownPointsOf, posedDoc, reparentOps } from '../core/skeleton.js';
import { invert, isLayer, worldOf } from '../core/transform.js';
import { addPainter, onToolDown, paintOverlay, render, showPreview } from './canvas.js';
import { newLayerPlace } from './layers.js';
import { isHidden, isLocked, notify, onChange, run, select, selectMany, state, testPose } from './state.js';
import { drag, element, screen, svg, toDoc } from './view.js';

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/document.js').DocObject} DocObject
 * @typedef {import('../core/geometry.js').Point} Point
 * @typedef {import('../core/geometry.js').Matrix} Matrix
 * @typedef {import('../core/skeleton.js').PointAt} PointAt
 * @typedef {{ bone: DocObject, layer: DocObject, joint: Point, tip: Point }} PlacedBone
 * @typedef {{ icon: keyof typeof import('./icons.js').ICONS, text: string, title: string, onClick: () => void, disabled?: boolean, main?: boolean, on?: boolean }} BarAction
 */

/** The tools of the bone group. */
export const BONE_TOOLS = ['addBone', 'manipulate', 'reparent', 'bindLayer', 'bindPoints'];

const BONE_HIT = 6; // screen px, how near a bone a click takes it
const HANDLE_HIT = 8; // screen px, how near a handle of the picked bone a drag takes it
const POINT_HIT = 7; // screen px, how near a point Bind Points takes it

/** Whether a bone tool is on. */
const boneTool = () => BONE_TOOLS.includes(state.tool);

/** The document as the canvas shows it: posed while Manipulate Bones tries. @param {Doc} doc */
const seen = (doc) => posedDoc(doc, testPose());

/**
 * The bone layer in use: the selected one, or the one the selected object is in.
 * @param {Doc} doc
 */
function activeBoneLayer(doc) {
  const selected = state.selected ? findObject(doc, state.selected) : undefined;
  if (!selected) return undefined;
  return selected.type === 'skeleton' ? selected : boneLayerOf(doc, selected);
}

/** The picked bones, the main one (the last picked) last. @param {Doc} doc */
const pickedBones = (doc) => state.selection.map((id) => findObject(doc, id)).filter((o) => o?.type === 'bone');

/**
 * The bones shown on the canvas, from the bottom up, each with its joint and tip on the artboard (posed while trying).
 * @param {Doc} doc
 * @returns {PlacedBone[]}
 */
function shownBones(doc) {
  const active = activeBoneLayer(doc);
  const posed = seen(doc);
  /** @type {PlacedBone[]} */
  const placed = [];
  for (const layer of posed.objects) {
    if (layer.type !== 'skeleton' || isHidden(layer.id) || (!boneTool() && layer.id !== active?.id)) continue;
    for (const b of bonesOnArtboard(posed, layer)) placed.push({ ...b, layer });
  }
  return placed;
}

/** How far a point is from the stretch a → b. @param {Point} p @param {Point} a @param {Point} b */
function fromStretch(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const long = dx * dx + dy * dy;
  const t = long ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / long)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** The topmost bone at a place that can be picked (its bone layer not locked), or null. @param {Doc} doc @param {Point} p */
function boneAt(doc, p) {
  return shownBones(doc).reverse().find((b) => !isLocked(b.layer.id) && fromStretch(p, b.joint, b.tip) <= screen(BONE_HIT)) ?? null;
}

/** The handle of the main picked bone at a place ('joint' or 'tip'), or null. @param {Doc} doc @param {Point} p */
function handleAt(doc, p) {
  const main = shownBones(doc).find((b) => b.bone.id === state.selected);
  if (!main || isLocked(main.layer.id)) return null;
  if (Math.hypot(p.x - main.tip.x, p.y - main.tip.y) <= screen(HANDLE_HIT)) return { placed: main, handle: /** @type {'tip'} */ ('tip') };
  if (Math.hypot(p.x - main.joint.x, p.y - main.joint.y) <= screen(HANDLE_HIT)) return { placed: main, handle: /** @type {'joint'} */ ('joint') };
  return null;
}

/** A document with some props of one object changed (a drag's preview). @param {Doc} doc @param {string} id @param {Record<string, unknown>} props */
const withProps = (doc, id, props) => ({ ...doc, objects: doc.objects.map((o) => (o.id === id ? { ...o, ...props } : o)) });

/** A bone's parent bone, or null for a root bone. @param {Doc} doc @param {DocObject} bone */
const parentBone = (doc, bone) => (bone.parent && findObject(doc, bone.parent)?.type === 'bone' ? bone.parent : null);

/** The angle from one point to another, in degrees. @param {Point} from @param {Point} to */
const angleTo = (from, to) => (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;

// ---------- Add Bone (B) ----------

/** @type {{ from: Point, to: Point } | null} the bone being drawn */
let rubber = null;

/** @param {PointerEvent} event @param {Point} at */
function addDown(event, at) {
  const doc = state.document;
  if (!doc) return;
  const picked = findObject(doc, state.selected ?? '');
  const placedPick = picked?.type === 'bone' ? shownBones(doc).find((b) => b.bone.id === picked.id) : undefined;
  const chained = placedPick && Math.hypot(at.x - placedPick.tip.x, at.y - placedPick.tip.y) <= screen(HANDLE_HIT * 1.5);
  if (!chained) {
    const hit = boneAt(doc, at);
    if (hit) return select(hit.bone.id);
  }
  const active = activeBoneLayer(doc);
  if (active && isLocked(active.id)) return notify(`The layer "${active.id}" is locked`);
  const parent = picked?.type === 'bone' && active && boneLayerOf(doc, picked)?.id === active.id ? picked.id : null;
  const start = chained && placedPick ? placedPick.tip : at;
  rubber = { from: start, to: start };
  drag(
    event,
    (p) => {
      rubber = { from: start, to: p };
      paintOverlay();
    },
    (p) => {
      rubber = null;
      paintOverlay();
      if (Math.hypot(p.x - start.x, p.y - start.y) < screen(6)) {
        if (!chained) select(active?.id ?? null);
        return;
      }
      /** @param {string} id */
      const taken = (id) => id === 'meta' || !!findObject(doc, id);
      /** @type {import('../core/operations.js').Operation[]} */
      const ops = [];
      let layer = active;
      let world;
      if (!layer) {
        const place = newLayerPlace();
        const id = idFromName('bones_1', taken);
        layer = { id, type: 'skeleton', parent: place.parent };
        ops.push({ op: 'create', type: 'skeleton', id, ...(place.parent ? { parent: place.parent } : {}), ...(place.index !== undefined ? { index: place.index } : {}) });
        world = worldOf(doc, place.parent);
      } else world = worldOf(doc, layer.id);
      const toLayer = invert(world);
      const known = active ? doc : { ...doc, objects: [...doc.objects, layer] };
      const props = boneFromTo(known, layer, parent, apply(toLayer, start), apply(toLayer, p));
      const id = idFromName('bone_1', (x) => taken(x) || x === layer?.id);
      ops.push({ op: 'create', type: 'bone', id, parent: parent ?? layer.id, props });
      run(ops, { select: id, note: active ? `New bone ${id}` : `New bone layer ${layer.id} with ${id}` }).then(() => {
        if (!active) notify(`Bones live in a bone layer, so ${layer?.id} was made: draw in it (or drag layers into it in Layers), then bind the drawing.`);
      });
    },
  );
}

// ---------- Manipulate Bones (Z) ----------

/** @param {PointerEvent} event @param {Point} at */
function manipulateDown(event, at) {
  const doc = state.document;
  if (!doc) return;
  const handle = state.trying ? null : handleAt(doc, at);
  const hit = handle?.placed ?? boneAt(doc, at);
  if (!hit) {
    if (!state.trying) select(activeBoneLayer(doc)?.id ?? null);
    return;
  }
  const { bone, layer, joint } = hit;
  if (state.selected !== bone.id) select(bone.id);
  const parent = parentBone(doc, bone);
  const toLayer = invert(worldOf(seen(doc), layer.id));
  // Angles in the bone layer's own coordinates, so a flipped bone layer turns the way the pointer goes.
  const angle = (/** @type {Point} */ p) => angleTo(apply(toLayer, joint), apply(toLayer, p));
  const from = angle(at);
  if (state.trying) {
    const before = state.turns[bone.id] ?? 0;
    return drag(
      event,
      (p, e) => {
        let turn = before + ((angle(p) - from + 540) % 360) - 180;
        if (e.shiftKey) turn = Math.round(turn / 15) * 15;
        state.turns = { ...state.turns, [bone.id]: round2(turn) };
        render();
      },
      () => select(bone.id),
    );
  }
  /** @type {Record<string, number> | null} */
  let props = null;
  const back = invert(parentFrameOf(doc, layer, parent));
  const rotation = Number(bone.rotation ?? 0);
  drag(
    event,
    (p, e) => {
      if (handle?.handle === 'joint') {
        const local = apply(back, p);
        props = { x: round2(local.x), y: round2(local.y) };
      } else if (handle?.handle === 'tip') {
        const turned = boneFromTo(doc, layer, parent, apply(toLayer, joint), apply(toLayer, p));
        props = { rotation: e.shiftKey ? Math.round(turned.rotation / 15) * 15 : turned.rotation, length: turned.length };
      } else {
        let turned = rotation + ((angle(p) - from + 540) % 360) - 180;
        if (e.shiftKey) turned = Math.round(turned / 15) * 15;
        props = { rotation: round2(turned) };
      }
      showPreview(withProps(doc, bone.id, props));
    },
    () => {
      showPreview(null);
      if (props) run([{ op: 'set', target: bone.id, props }], { select: bone.id, note: `${handle?.handle === 'joint' ? 'Move' : handle?.handle === 'tip' ? 'Adjust' : 'Turn'} ${bone.id}` });
    },
  );
}

/** From a bone's parent frame (its parent bone's, or its bone layer's) to the artboard. @param {Doc} doc @param {DocObject} layer @param {string | null} parent */
function parentFrameOf(doc, layer, parent) {
  const world = worldOf(doc, layer.id);
  const frame = parent ? boneFrames(doc, layer).get(parent) : undefined;
  return frame ? multiply(world, frame) : world;
}

/** Try on or off: Manipulate Bones turns bones in a test pose that is never saved. */
export function toggleTrying() {
  state.trying = !state.trying;
  if (!state.trying) state.turns = {};
  select(state.selected);
}

/** Puts the test pose's bones back where the setup has them. @returns {boolean} whether there was a pose */
export function resetPose() {
  if (!Object.keys(state.turns).length) return false;
  state.turns = {};
  select(state.selected);
  return true;
}

// ---------- Reparent Bone ----------

/** @param {PointerEvent} event @param {Point} at */
function reparentDown(event, at) {
  const doc = state.document;
  if (!doc) return;
  const hit = boneAt(doc, at);
  if (!hit) return select(null);
  if (event.shiftKey || event.ctrlKey || event.metaKey) {
    const ids = pickedBones(doc).map((b) => /** @type {DocObject} */ (b).id);
    return selectMany(ids.includes(hit.bone.id) ? ids.filter((id) => id !== hit.bone.id) : [...ids, hit.bone.id]);
  }
  select(hit.bone.id);
}

/**
 * What the Reparent Bone buttons would do: hang the picked bones from the main one (the last picked), or make them
 * root bones.
 * @param {Doc} doc
 */
function reparentPlan(doc) {
  const picked = /** @type {DocObject[]} */ (pickedBones(doc));
  const main = picked.at(-1);
  const children = picked.slice(0, -1);
  /** @type {{ ops: import('../core/operations.js').Operation[], problem: string }} */
  const parent = { ops: [], problem: '' };
  try {
    let current = doc;
    for (const child of children) {
      const ops = reparentOps(current, child.id, /** @type {DocObject} */ (main).id);
      parent.ops.push(...ops);
      current = { ...current, objects: current.objects.map((o) => (o.id === child.id ? { ...o, parent: /** @type {DocObject} */ (main).id } : o)) };
    }
  } catch (e) {
    parent.problem = /** @type {Error} */ (e).message;
  }
  const loose = picked.filter((b) => parentBone(doc, b));
  const clear = loose.flatMap((b) => reparentOps(doc, b.id, /** @type {DocObject} */ (boneLayerOf(doc, b)).id));
  return { main, children, parent, loose, clear };
}

// ---------- Bind Layer (L) ----------

/** The bone Bind Layer binds to: the picked one. @param {Doc} doc */
const boneToBind = (doc) => {
  const picked = findObject(doc, state.selected ?? '');
  return picked?.type === 'bone' ? picked : undefined;
};

/**
 * Binds an object to the picked bone, or unbinds it if it was bound to it (Bind Layer). Used by the canvas and Layers.
 * @param {string} id
 */
export function toggleBinding(id) {
  const doc = state.document;
  if (!doc) return;
  const bone = boneToBind(doc);
  if (!bone) return notify('Bind Layer: first click the bone the drawing should follow');
  const object = findObject(doc, id);
  if (!object) return;
  const layer = boneLayerOf(doc, bone);
  if (boneLayerOf(doc, object)?.id !== layer?.id) return notify(`${id} is not in ${layer?.id}: only drawing of a bone layer follows its bones`);
  if (isLocked(id)) return notify(`The layer "${id}" is locked`);
  const unbind = object.bone === bone.id;
  run([{ op: 'set', target: id, props: { bone: unbind ? null : bone.id } }], { select: bone.id, note: unbind ? `Unbind ${id}` : `Bind ${id} to ${bone.id}` });
}

/** @param {PointerEvent} event @param {Point} at */
function bindLayerDown(event, at) {
  const doc = state.document;
  if (!doc) return;
  const hit = boneAt(doc, at);
  if (hit) return select(hit.bone.id);
  const target = /** @type {Element} */ (event.target).closest?.('[data-id]');
  const drawn = target ? findObject(doc, target.getAttribute('data-id') ?? '') : undefined;
  if (!drawn) return;
  // A part is drawn by its vector layer: the layer is what follows the bone (Alt: the layer it is in).
  let object = drawn.type === 'path' ? findObject(doc, /** @type {string} */ (drawn.parent)) : drawn;
  if (event.altKey && object?.parent && findObject(doc, object.parent)?.type !== 'skeleton') object = findObject(doc, object.parent);
  if (object && isLayer(object)) toggleBinding(object.id);
}

// ---------- Bind Points (I) ----------

/** @type {string | null} the vector layer whose points Bind Points binds */
let bindTarget = null;

/** The layer Bind Points works on, if it is still there, in a bone layer and not locked. @param {Doc} doc */
function bindLayerOf(doc) {
  const layer = bindTarget ? findObject(doc, bindTarget) : undefined;
  return layer?.type === 'vector' && boneLayerOf(doc, layer) && !isLocked(layer.id) ? layer : undefined;
}

/** A point's key in state.bindPicked: "part:index", or "part:index:hole" for a hole's. @param {PointAt} p */
const keyOf = (p) => (p.hole === undefined ? `${p.part}:${p.index}` : `${p.part}:${p.index}:${p.hole}`);

/** @param {string} key @returns {PointAt} */
function pointOfKey(key) {
  const [part, index, hole] = key.split(':');
  return hole === undefined ? { part, index: Number(index) } : { part, index: Number(index), hole: Number(hole) };
}

/**
 * The points of the Bind Points layer on the artboard (posed while trying), with the bone each follows.
 * @param {Doc} doc @param {DocObject} layer
 */
function pointsOnArtboard(doc, layer) {
  const posed = seen(doc);
  const m = worldOf(posed, layer.id);
  return ownPointsOf(doc, layer).map((p) => {
    const part = /** @type {DocObject} */ (findObject(posed, p.part));
    const v = p.hole === undefined ? verticesOf(part)[p.index] : holesOf(part)[p.hole][p.index];
    const own = findObject(doc, p.part);
    const stored = own ? (p.hole === undefined ? verticesOf(own)[p.index] : holesOf(own)[p.hole][p.index]) : v;
    return { point: p, at: apply(m, v), bone: typeof stored.bone === 'string' ? stored.bone : null };
  });
}

/** Binds the picked points to the picked bone, or unbinds them (null), or each to its nearest bone. @param {{ bone: string | null } | { near: true }} how */
export function bindPicked(how) {
  const doc = state.document;
  const layer = doc ? bindLayerOf(doc) : undefined;
  if (!doc || !layer) return notify('Bind Points: pick the vector layer whose points you bind (in Layers, or click its drawing)');
  const keys = state.bindPicked.length ? state.bindPicked : 'near' in how ? ownPointsOf(doc, layer).map(keyOf) : [];
  if (!keys.length) return notify('Bind Points: pick points first (click them or drag a box around them)');
  const { ops } = bindPointsOps(doc, keys.map(pointOfKey), how);
  const n = keys.length;
  const which = `${n} point${n === 1 ? '' : 's'} of ${layer.id}`;
  if (ops.length) run(ops, { note: 'near' in how ? `Bind ${which} to their nearest bones` : how.bone ? `Bind ${which} to ${how.bone}` : `Unbind ${which}` });
}

/** @param {PointerEvent} event @param {Point} at */
function bindPointsDown(event, at) {
  const doc = state.document;
  if (!doc) return;
  const layer = bindLayerOf(doc);
  const points = layer ? pointsOnArtboard(doc, layer) : [];
  const near = points.find((p) => Math.hypot(p.at.x - at.x, p.at.y - at.y) <= screen(POINT_HIT));
  if (near) {
    const key = keyOf(near.point);
    const picked = new Set(event.shiftKey ? state.bindPicked : []);
    if (event.shiftKey && picked.has(key)) picked.delete(key);
    else picked.add(key);
    state.bindPicked = [...picked];
    return refresh();
  }
  const target = /** @type {Element} */ (event.target).closest?.('[data-id]');
  const drawn = target ? findObject(doc, target.getAttribute('data-id') ?? '') : undefined;
  const drawnLayer = drawn?.type === 'path' ? findObject(doc, /** @type {string} */ (drawn.parent)) : undefined;
  const takeLayer = () => {
    bindTarget = /** @type {DocObject} */ (drawnLayer).id;
    state.bindPicked = [];
    refresh();
  };
  const otherLayer = drawnLayer?.type === 'vector' && drawnLayer.id !== bindTarget && !!boneLayerOf(doc, drawnLayer);
  // With no layer to bind yet, the drawing wins over a bone lying on it.
  if (otherLayer && !layer) return takeLayer();
  const hit = boneAt(doc, at);
  if (hit) return select(hit.bone.id);
  if (otherLayer) return takeLayer();
  if (!layer) return notify('Bind Points: pick the vector layer whose points you bind (in Layers, or click its drawing)');
  // A box over the points.
  let box = { from: at, to: at };
  marquee = box;
  drag(
    event,
    (p) => {
      box = { from: at, to: p };
      marquee = box;
      paintOverlay();
    },
    (p, e) => {
      marquee = null;
      const adding = event.shiftKey || e.shiftKey;
      const removing = event.altKey || e.altKey;
      if (Math.hypot(p.x - at.x, p.y - at.y) < screen(4)) {
        if (!adding && !removing) state.bindPicked = [];
        return refresh();
      }
      const [x0, x1] = [Math.min(at.x, p.x), Math.max(at.x, p.x)];
      const [y0, y1] = [Math.min(at.y, p.y), Math.max(at.y, p.y)];
      const inside = points.filter((q) => q.at.x >= x0 && q.at.x <= x1 && q.at.y >= y0 && q.at.y <= y1).map((q) => keyOf(q.point));
      const picked = new Set(adding || removing ? state.bindPicked : []);
      for (const key of inside) {
        if (removing) picked.delete(key);
        else picked.add(key);
      }
      state.bindPicked = [...picked];
      refresh();
    },
  );
}

/** Redraws what shows Bind Points' layer and picks: the overlay and the options bar. */
const refresh = () => selectMany(state.selection);

/** @type {{ from: Point, to: Point } | null} the box Bind Points is drawing */
let marquee = null;

// ---------- The options bar ----------

/**
 * What the options bar shows for the bone tool on: a hint and its buttons.
 * @returns {{ hint: string, actions: BarAction[] } | null}
 */
export function boneOptions() {
  const doc = state.document;
  if (!doc || !boneTool()) return null;
  const active = activeBoneLayer(doc);
  /** @type {BarAction[]} */
  const proximity = active
    ? [{ icon: 'bindLayer', text: 'Bind all by proximity', title: `Each piece of ${active.id} that follows no bone goes to the bone nearest its middle, as large pieces as it can`, onClick: () => bindAllByProximity(active.id), disabled: !bonesOf(doc, active).length }]
    : [];
  if (state.tool === 'addBone') return { hint: 'Drag to add a bone (from the tip of the picked one: chained). Click a bone to pick it.', actions: proximity };
  if (state.tool === 'manipulate') {
    /** @type {BarAction[]} */
    const actions = [{ icon: 'manipulate', text: 'Try', title: 'On: dragging turns bones in a test pose that is never saved, to see what is bound follow them. Off: dragging adjusts the setup', onClick: toggleTrying, on: state.trying }];
    if (state.trying) actions.push({ icon: 'rotate', text: 'Reset', title: 'Put every bone back where the setup has it (Esc)', onClick: () => void resetPose(), disabled: !Object.keys(state.turns).length });
    return { hint: state.trying ? 'Test pose: not saved.' : 'Drag a bone to turn it; its joint to move it; its tip for direction and length.', actions: [...actions, ...proximity] };
  }
  if (state.tool === 'reparent') {
    const plan = reparentPlan(doc);
    return {
      hint: plan.main ? '' : 'Click the child bones, then the new parent last (Shift: add).',
      actions: [
        { icon: 'reparent', text: plan.main && plan.children.length ? `Parent to ${plan.main.id}` : 'Parent to…', title: plan.parent.problem || 'Hang the picked bones from the last one picked, without moving them', onClick: () => plan.parent.ops.length && run(plan.parent.ops, { select: plan.main?.id, note: `Parent ${plan.children.map((c) => c.id).join(', ')} to ${plan.main?.id}` }), disabled: !plan.children.length || !!plan.parent.problem },
        { icon: 'reparent', text: 'Clear parent', title: 'Make the picked bones root bones, without moving them', onClick: () => plan.clear.length && run(plan.clear, { note: `Clear the parent of ${plan.loose.map((b) => b.id).join(', ')}` }), disabled: !plan.clear.length },
      ],
    };
  }
  if (state.tool === 'bindLayer') {
    const bone = boneToBind(doc);
    return { hint: bone ? `Click the drawing (or its row in Layers) to bind it to ${bone.id}; again to unbind. Alt: the layer it is in.` : 'Click the bone the drawing should follow.', actions: proximity };
  }
  const layer = bindLayerOf(doc);
  const bone = boneToBind(doc);
  const n = state.bindPicked.length;
  return {
    hint: layer ? `${layer.id}: ${n ? `${n} picked` : 'click points or drag a box (Shift adds, Alt takes out)'}${bone ? `; bone ${bone.id}` : '; click a bone'}.` : 'Pick a vector layer of a bone layer (click its drawing).',
    actions: [
      { icon: 'bindPoints', text: 'Bind', title: 'Bind the picked points to the picked bone (Space)', onClick: () => bindPicked({ bone: bone?.id ?? null }), disabled: !n || !bone, main: true },
      { icon: 'bindPoints', text: 'Unbind', title: 'The picked points follow their part again', onClick: () => bindPicked({ bone: null }), disabled: !n },
      { icon: 'bindPoints', text: 'Nearest', title: 'Bind each picked point (all, with none picked) to the bone nearest to it', onClick: () => bindPicked({ near: true }), disabled: !layer },
    ],
  };
}

/** «Bind all by proximity» for a bone layer. @param {string} id */
function bindAllByProximity(id) {
  const doc = state.document;
  const layer = doc ? findObject(doc, id) : undefined;
  if (!doc || !layer) return;
  const { ops, chosen } = bindByProximityOps(doc, layer);
  if (!ops.length) return notify(`Everything in ${id} already follows a bone`);
  run(ops, { note: `Bind ${chosen.length} piece${chosen.length === 1 ? '' : 's'} of ${id} by proximity` });
}

// ---------- Drawing ----------

/**
 * A bone as Moho draws it: a long thin diamond from the joint to the tip, and a dot at the joint, in its color.
 * @param {Point} joint @param {Point} tip @param {string} kind @param {string} color
 */
function boneShape(joint, tip, kind, color) {
  const dx = tip.x - joint.x;
  const dy = tip.y - joint.y;
  const long = Math.hypot(dx, dy) || 1;
  const u = { x: dx / long, y: dy / long };
  const wide = Math.min(screen(6), Math.max(screen(2), long * 0.12));
  const at = long * 0.2;
  const side = (/** @type {number} */ s) => `${joint.x + u.x * at - u.y * wide * s},${joint.y + u.y * at + u.x * wide * s}`;
  const g = element('g', { class: `bone ${kind}`, style: `--c: ${color}` });
  g.append(
    element('polygon', { points: `${joint.x},${joint.y} ${side(1)} ${tip.x},${tip.y} ${side(-1)}`, class: 'bone-body' }),
    element('circle', { cx: joint.x, cy: joint.y, r: screen(3), class: 'bone-joint' }),
  );
  return g;
}

/** @param {SVGGElement} overlay @param {Doc} doc */
function paint(overlay, doc) {
  const active = activeBoneLayer(doc);
  const placed = shownBones(doc);
  const byId = new Map(placed.map((b) => [b.bone.id, b]));
  const main = findObject(doc, state.selected ?? '');
  const picked = new Set(pickedBones(doc).map((b) => /** @type {DocObject} */ (b).id));
  const bound = state.editing ? bonesOfPicks(doc) : new Set();
  // Reparent Bone: the whole hierarchy, a line from each bone to the middle of its parent.
  if (state.tool === 'reparent') {
    for (const { bone, joint } of placed) {
      const parent = byId.get(parentBone(doc, bone) ?? '');
      if (parent) overlay.append(element('line', { x1: joint.x, y1: joint.y, x2: (parent.joint.x + parent.tip.x) / 2, y2: (parent.joint.y + parent.tip.y) / 2, class: 'bone-hierarchy' }));
    }
  }
  for (const { bone, layer, joint, tip } of placed) {
    // A dotted line from the parent's tip when the bone does not start there.
    const parent = byId.get(parentBone(doc, bone) ?? '');
    if (parent && Math.hypot(parent.tip.x - joint.x, parent.tip.y - joint.y) > screen(2)) {
      overlay.append(element('line', { x1: parent.tip.x, y1: parent.tip.y, x2: joint.x, y2: joint.y, class: 'bone-union' }));
    }
    const kinship =
      state.tool === 'reparent' && picked.size > 1 ? (bone.id === main?.id ? ' new-parent' : '') : main?.type === 'bone' && bone.id === main.parent ? ' parent' : main?.type === 'bone' && bone.parent === main.id ? ' child' : '';
    const kind = `${picked.has(bone.id) ? 'picked' : bound.has(bone.id) ? 'bound' : layer.id === active?.id || boneTool() ? '' : 'faint'}${kinship}`;
    overlay.append(boneShape(joint, tip, kind, boneColor(doc, bone.id)));
  }
  // The handles of the main picked bone: with Manipulate, joint and tip; with Add Bone, the tip to chain.
  const handled = main?.type === 'bone' ? byId.get(main.id) : undefined;
  if (handled && !isLocked(handled.layer.id) && ((state.tool === 'manipulate' && !state.trying) || state.tool === 'addBone')) {
    if (state.tool === 'manipulate') overlay.append(element('circle', { cx: handled.joint.x, cy: handled.joint.y, r: screen(5), class: 'handle bone-handle' }));
    overlay.append(element('circle', { cx: handled.tip.x, cy: handled.tip.y, r: screen(5), class: `handle bone-handle${state.tool === 'addBone' ? ' chain' : ''}` }));
  }
  // Bind Layer: what the picked bone moves, outlined.
  if ((state.tool === 'bindLayer' || state.tool === 'manipulate') && main?.type === 'bone') {
    const posed = seen(doc);
    for (const o of posed.objects) {
      if (o.bone !== main.id || !isLayer(o)) continue;
      const g = document.querySelector(`#canvas .content [data-id="${o.id}"]`);
      const box = g instanceof SVGGraphicsElement ? g.getBBox() : null;
      if (!box || (!box.width && !box.height)) continue;
      const m = worldOf(posed, o.id);
      const corners = [apply(m, { x: box.x, y: box.y }), apply(m, { x: box.x + box.width, y: box.y }), apply(m, { x: box.x + box.width, y: box.y + box.height }), apply(m, { x: box.x, y: box.y + box.height })];
      overlay.append(element('polygon', { points: corners.map((c) => `${c.x},${c.y}`).join(' '), class: 'bone-bound', style: `--c: ${boneColor(doc, main.id)}` }));
    }
  }
  // Bind Points: the points of its layer, in the color of their bone; the picked ones ringed.
  if (state.tool === 'bindPoints') {
    const layer = bindLayerOf(doc);
    const chosen = new Set(state.bindPicked);
    for (const p of layer ? pointsOnArtboard(doc, layer) : []) {
      const isPicked = chosen.has(keyOf(p.point));
      overlay.append(element('circle', { cx: p.at.x, cy: p.at.y, r: screen(isPicked ? 5 : 4), class: `bone-point${p.bone ? '' : ' free'}${isPicked ? ' picked' : ''}`, ...(p.bone ? { style: `--c: ${boneColor(doc, p.bone)}` } : {}) }));
    }
    if (marquee) {
      const { from, to } = marquee;
      overlay.append(element('rect', { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y), class: 'marquee' }));
    }
  }
  if (rubber) overlay.append(boneShape(rubber.from, rubber.to, 'picked new', '#f0a23a'));
}

/** The bones the picked points follow while editing points, to mark them. @param {Doc} doc */
function bonesOfPicks(doc) {
  /** @type {Set<string>} */
  const bones = new Set();
  for (const key of state.points) {
    const [id, index] = key.split(':');
    const part = findObject(doc, id);
    const v = part ? verticesOf(part)[Number(index)] : undefined;
    const bone = part && v ? boneOfPoint(doc, part, v) : null;
    if (bone) bones.add(bone);
  }
  return bones;
}

export function setupBoneTools() {
  onToolDown('addBone', (event) => addDown(event, toDoc(event)));
  onToolDown('manipulate', (event) => manipulateDown(event, toDoc(event)));
  onToolDown('reparent', (event) => reparentDown(event, toDoc(event)));
  onToolDown('bindLayer', (event) => bindLayerDown(event, toDoc(event)));
  onToolDown('bindPoints', (event) => bindPointsDown(event, toDoc(event)));
  addPainter((overlay, doc) => paint(overlay, doc));
  svg.addEventListener('pointermove', (event) => {
    if (state.tool !== 'manipulate' || event.buttons || !state.document) return;
    svg.dataset.over = handleAt(state.document, toDoc(event)) ? 'handle' : boneAt(state.document, toDoc(event)) ? 'bone' : '';
  });
  onChange(() => {
    const doc = state.document;
    if (!doc) return;
    // A test pose is for trying: a bone it turned that is gone is forgotten.
    if (Object.keys(state.turns).length) {
      const kept = Object.fromEntries(Object.entries(state.turns).filter(([id]) => findObject(doc, id)?.type === 'bone'));
      if (Object.keys(kept).length !== Object.keys(state.turns).length) state.turns = kept;
    }
    // Picking a vector layer of a bone layer, or a part of one, makes it the layer of Bind Points.
    const picked = findObject(doc, state.selected ?? '');
    const layer = picked?.type === 'path' ? findObject(doc, /** @type {string} */ (picked.parent)) : picked;
    if (layer?.type === 'vector' && boneLayerOf(doc, layer) && layer.id !== bindTarget) {
      bindTarget = layer.id;
      state.bindPicked = [];
    }
    if (bindTarget && !findObject(doc, bindTarget)) {
      bindTarget = null;
      state.bindPicked = [];
    }
  });
}

