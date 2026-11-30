// Bones on the canvas (step 2 of part 5 in docs/rebuild.md), as Moho's: the bones of a bone layer are drawn over the
// drawing (those of the bone layer in use always; all of them while a bone tool is on), the selected one in the
// accent color. Two tools:
// - Transform Bone (Z): a click picks a bone; dragging it moves its joint, dragging the tip of the picked one turns it
//   and changes its length (Shift: 15° steps). Its child bones go with it. This changes the setup, so what is bound
//   does not move (Manipulate Bones, step 3, tries the binding).
// - Add Bone (B): drag from the joint to the tip. It goes into the bone layer in use (a new one if there is none),
//   inside the picked bone if there is one, and is picked, so the next drag chains on.
// - Manipulate Bones (X): dragging a bone turns it around its joint in a test pose (state.turns) that is never saved:
//   the canvas shows what is bound following it, as `aia render --turn` does. Reset (Esc) puts the bones back.
// While editing points in a bone layer, the bones the picked points follow are marked (Bind Points).
// Where bones are comes from the core (core/skeleton.js), as for the AI's `aia bone`.

import { findObject, idFromName } from '../core/document.js';
import { apply, multiply, round2 } from '../core/geometry.js';
import { boneFrames, boneFromTo, boneLayerOf, boneOfPoint, bonesOf } from '../core/skeleton.js';
import { pointOf } from '../core/points.js';
import { invert, worldOf } from '../core/transform.js';
import { addPainter, onToolDown, paintOverlay, render, showPreview } from './canvas.js';
import { newLayerPlace } from './layers.js';
import { isHidden, isLocked, notify, onChange, run, select, state } from './state.js';
import { drag, element, screen, toDoc } from './view.js';

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/document.js').DocObject} DocObject
 * @typedef {import('../core/geometry.js').Point} Point
 * @typedef {import('../core/geometry.js').Matrix} Matrix
 * @typedef {{ bone: DocObject, layer: DocObject, joint: Point, tip: Point }} PlacedBone
 */

const BONE_HIT = 6; // screen px, how near a bone a click takes it
const TIP_HIT = 8; // screen px, how near the tip of the picked bone a drag turns it

/** Whether a bone tool is on. */
const boneTool = () => state.tool === 'bone' || state.tool === 'addBone' || state.tool === 'manipulate';

/** The test pose, while Manipulate Bones is on. */
const turnsNow = () => (state.tool === 'manipulate' ? state.turns : undefined);

/**
 * The bone layer in use: the selected one, or the one the selected object is in.
 * @param {Doc} doc
 */
export function activeBoneLayer(doc) {
  const selected = state.selected ? findObject(doc, state.selected) : undefined;
  if (!selected) return undefined;
  return selected.type === 'skeleton' ? selected : boneLayerOf(doc, selected);
}

/**
 * The bones shown on the canvas, from the bottom up, each with its joint and tip on the artboard.
 * @param {Doc} doc
 * @returns {PlacedBone[]}
 */
function shownBones(doc) {
  const active = activeBoneLayer(doc);
  /** @type {PlacedBone[]} */
  const placed = [];
  for (const layer of doc.objects) {
    if (layer.type !== 'skeleton' || isHidden(layer.id) || (!boneTool() && layer.id !== active?.id)) continue;
    const world = worldOf(doc, layer.id);
    const frames = boneFrames(doc, layer, turnsNow());
    for (const bone of bonesOf(doc, layer)) {
      const m = multiply(world, /** @type {Matrix} */ (frames.get(bone.id)));
      placed.push({ bone, layer, joint: apply(m, { x: 0, y: 0 }), tip: apply(m, { x: Number(bone.length ?? 100), y: 0 }) });
    }
  }
  return placed;
}

/** How far a point is from the stretch a → b, and where along it (0 at a, 1 at b). @param {Point} p @param {Point} a @param {Point} b */
function fromStretch(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const long = dx * dx + dy * dy;
  const t = long ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / long)) : 0;
  return { distance: Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy), t };
}

/**
 * What a press at a place takes: the tip of the picked bone (to turn it), or the topmost bone there (to move it).
 * @param {Doc} doc @param {Point} p
 * @returns {{ placed: PlacedBone, tip: boolean } | null}
 */
function boneAt(doc, p) {
  const bones = shownBones(doc).reverse();
  const picked = bones.find((b) => b.bone.id === state.selected);
  if (picked && Math.hypot(p.x - picked.tip.x, p.y - picked.tip.y) <= screen(TIP_HIT)) return { placed: picked, tip: true };
  const hit = bones.find((b) => fromStretch(p, b.joint, b.tip).distance <= screen(BONE_HIT));
  return hit ? { placed: hit, tip: false } : null;
}

/** A document with some props of one object changed (a drag's preview). @param {Doc} doc @param {string} id @param {Record<string, unknown>} props */
const withProps = (doc, id, props) => ({ ...doc, objects: doc.objects.map((o) => (o.id === id ? { ...o, ...props } : o)) });

/** From a bone's parent frame (its parent bone's, or its bone layer's) to the artboard. @param {Doc} doc @param {DocObject} layer @param {string | null} parent */
function parentFrameOf(doc, layer, parent) {
  const world = worldOf(doc, layer.id);
  const frame = parent ? boneFrames(doc, layer).get(parent) : undefined;
  return frame ? multiply(world, frame) : world;
}

/** Transform Bone (Z). @param {PointerEvent} event @param {Point} at */
function transformDown(event, at) {
  const doc = state.document;
  if (!doc) return;
  const hit = boneAt(doc, at);
  if (!hit) {
    // An empty place: back to the bone layer in use, so Add Bone starts a new root bone.
    const layer = activeBoneLayer(doc);
    select(layer?.id ?? null);
    return;
  }
  const { bone, layer, joint } = hit.placed;
  if (state.selected !== bone.id) select(bone.id);
  if (isLocked(layer.id)) return notify(`The layer "${layer.id}" is locked`);
  const parent = bone.parent && findObject(doc, bone.parent)?.type === 'bone' ? bone.parent : null;
  const back = invert(parentFrameOf(doc, layer, parent));
  const toLayer = invert(worldOf(doc, layer.id));
  /** @type {Record<string, number> | null} */
  let props = null;
  drag(
    event,
    (p, e) => {
      if (hit.tip) {
        const turned = boneFromTo(doc, layer, parent, apply(toLayer, joint), apply(toLayer, p));
        const rotation = e.shiftKey ? Math.round(turned.rotation / 15) * 15 : turned.rotation;
        props = { rotation, length: turned.length };
      } else {
        const local = apply(back, { x: joint.x + p.x - at.x, y: joint.y + p.y - at.y });
        props = { x: round2(local.x), y: round2(local.y) };
      }
      showPreview(withProps(doc, bone.id, props));
    },
    () => {
      showPreview(null);
      if (props) run([{ op: 'set', target: bone.id, props }], { select: bone.id, note: hit.tip ? `Turn ${bone.id}` : `Move ${bone.id}` });
    },
  );
}

/**
 * Manipulate Bones (X): turns the bone under the pointer around its joint, in the test pose.
 * @param {PointerEvent} event @param {Point} at
 */
function manipulateDown(event, at) {
  const doc = state.document;
  if (!doc) return;
  const hit = boneAt(doc, at);
  if (!hit) return;
  const { bone, layer, joint } = hit.placed;
  if (state.selected !== bone.id) select(bone.id);
  // Angles in the bone layer's own coordinates, so a flipped bone layer turns the way the pointer goes.
  const toLayer = invert(worldOf(doc, layer.id));
  const angle = (/** @type {Point} */ p) => {
    const a = apply(toLayer, p);
    const j = apply(toLayer, joint);
    return (Math.atan2(a.y - j.y, a.x - j.x) * 180) / Math.PI;
  };
  const from = angle(at);
  const before = state.turns[bone.id] ?? 0;
  drag(
    event,
    (p, e) => {
      let turn = before + angle(p) - from;
      if (e.shiftKey) turn = Math.round(turn / 15) * 15;
      state.turns = { ...state.turns, [bone.id]: Math.round(turn * 100) / 100 };
      render();
    },
    () => select(bone.id),
  );
}

/** Puts the test pose's bones back where the setup has them. @returns {boolean} whether there was a pose */
export function resetPose() {
  if (!Object.keys(state.turns).length) return false;
  state.turns = {};
  select(state.selected);
  return true;
}

/** The bones the picked points follow while editing points (Bind Points), to mark them. @param {Doc} doc */
function bonesOfPicks(doc) {
  /** @type {Set<string>} */
  const bones = new Set();
  for (const key of state.points) {
    const [id, index] = key.split(':');
    const part = findObject(doc, id);
    const v = part && Array.isArray(part.vertices) ? part.vertices[Number(index)] : undefined;
    if (!part || !v) continue;
    const bone = boneOfPoint(doc, part, v.ref ? (pointOf(doc, v.ref)?.vertex ?? v) : v);
    if (bone) bones.add(bone);
  }
  return bones;
}

/** @type {{ from: Point, to: Point } | null} the bone being drawn */
let rubber = null;

/** Add Bone (B). @param {PointerEvent} event @param {Point} at */
function addDown(event, at) {
  const doc = state.document;
  if (!doc) return;
  const active = activeBoneLayer(doc);
  if (active && isLocked(active.id)) return notify(`The layer "${active.id}" is locked`);
  const selected = state.selected ? findObject(doc, state.selected) : undefined;
  const parent = selected?.type === 'bone' && active && boneLayerOf(doc, selected)?.id === active.id ? selected.id : null;
  rubber = { from: at, to: at };
  drag(
    event,
    (p) => {
      rubber = { from: at, to: p };
      paintOverlay();
    },
    (p) => {
      rubber = null;
      paintOverlay();
      if (Math.hypot(p.x - at.x, p.y - at.y) < screen(4)) return;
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
      const props = boneFromTo(known, layer, parent, apply(toLayer, at), apply(toLayer, p));
      const id = idFromName('bone_1', (x) => taken(x) || x === layer?.id);
      ops.push({ op: 'create', type: 'bone', id, parent: parent ?? layer.id, props });
      run(ops, { select: id, note: `New bone ${id}` });
    },
  );
}

/**
 * A bone as Moho draws it: a long thin diamond from the joint to the tip, and a dot at the joint.
 * @param {Point} joint @param {Point} tip @param {string} kind
 */
function boneShape(joint, tip, kind) {
  const dx = tip.x - joint.x;
  const dy = tip.y - joint.y;
  const long = Math.hypot(dx, dy) || 1;
  const u = { x: dx / long, y: dy / long };
  const wide = Math.min(screen(5), long * 0.2);
  const at = Math.min(long * 0.2, screen(16));
  const side = (/** @type {number} */ s) => `${joint.x + u.x * at - u.y * wide * s},${joint.y + u.y * at + u.x * wide * s}`;
  const g = element('g', { class: `bone ${kind}` });
  g.append(
    element('polygon', { points: `${joint.x},${joint.y} ${side(1)} ${tip.x},${tip.y} ${side(-1)}`, class: 'bone-body' }),
    element('circle', { cx: joint.x, cy: joint.y, r: screen(3), class: 'bone-joint' }),
  );
  return g;
}

/** @param {SVGGElement} overlay @param {Doc} doc */
function paint(overlay, doc) {
  const active = activeBoneLayer(doc);
  const bound = state.editing ? bonesOfPicks(doc) : new Set();
  for (const { bone, layer, joint, tip } of shownBones(doc)) {
    const kind = bone.id === state.selected ? 'picked' : bound.has(bone.id) ? 'bound' : layer.id === active?.id ? '' : 'faint';
    overlay.append(boneShape(joint, tip, kind));
    if (kind === 'picked' && state.tool === 'bone') overlay.append(element('circle', { cx: tip.x, cy: tip.y, r: screen(4), class: 'bone-tip' }));
  }
  if (rubber) overlay.append(boneShape(rubber.from, rubber.to, 'picked new'));
}

export function setupBoneTools() {
  onToolDown('bone', (event) => transformDown(event, toDoc(event)));
  onToolDown('addBone', (event) => addDown(event, toDoc(event)));
  onToolDown('manipulate', (event) => manipulateDown(event, toDoc(event)));
  // A test pose is for trying: a bone it turned that is gone is forgotten.
  onChange(() => {
    const doc = state.document;
    if (!doc || !Object.keys(state.turns).length) return;
    const kept = Object.fromEntries(Object.entries(state.turns).filter(([id]) => findObject(doc, id)?.type === 'bone'));
    if (Object.keys(kept).length !== Object.keys(state.turns).length) state.turns = kept;
  });
  addPainter((overlay, doc) => paint(overlay, doc));
}

