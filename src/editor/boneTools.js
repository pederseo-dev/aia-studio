// Bones on the canvas (part 5 in docs/rebuild.md), as Moho's and as v1's editor had them (main: src/editor/bones.js).
// Bones are drawn in the overlay (they are not part of the drawing nor rows in Layers), each in its color (as Rive's),
// which also paints the points bound to it. The bone group has five tools:
// - Add Bone (B): only creates. Dragging on an empty place makes a bone: inside the picked bone, or a root bone of the
//   bone layer in use (with none, a bone layer is made). Dragging from the tip of the picked bone chains a new one at
//   that tip. A click on a bone picks it (to hang children on it).
// - Manipulate Bones (Z): only adjusts. Dragging a bone turns it around its joint (several picked bones turn
//   together); the joint handle moves it, the tip handle changes its direction and length (Shift: 15° steps). That
//   changes the setup, so what is bound stays. Shift + click picks several, and so does a box dragged from an empty
//   place. With Try on, dragging turns bones in a test pose that is never saved (state.turns), to see what is bound
//   follow them; Reset (Esc) puts them back. With Reach on, dragging a bone takes its joint to the pointer and turns the
//   two bones above it (a hand, with its shoulder and elbow). A bone with a Target (Inspector) shows a dotted line to it:
//   while posing (Try, Animate, Puppet) its rotation is not its own, and the Target is dragged by its joint, ringed.
// - Reparent Bone: a click picks a bone (Ctrl adds or takes out, a box picks several); Shift + click on another bone
//   hangs the picked ones from it. «Clear parent» makes them root bones. They do not move. The hierarchy is drawn.
// - Bind Layer (L): a click on a bone picks it; a click on the drawing (or on its row in Layers) binds its layer to it
//   whole, and another click unbinds it. Or the layers first: a click with no bone picked (or Shift + click) picks
//   them, then a bone, and Enter binds them all. Alt + click takes the layer it is in.
// - Bind Points (I): it works on one vector layer, the one picked last. Its points show in the color of their bone;
//   they are picked with a click (Shift adds or takes out) or a box (Shift adds, Alt takes out); a click on a bone
//   picks the bone, and Space (or Bind) binds the picked points to it.
// Every change is a batch of operations, and the math is the core's (core/skeleton.js), as `aia bone` and `aia bind`.

import { findObject, idFromName } from '../core/document.js';
import { apply, holesOf, multiply, round2, verticesOf } from '../core/geometry.js';
import { bindByProximityOps, bindPointsOps, boneColor, boneFrames, boneFromTo, boneLayerOf, boneOfPoint, bonesOf, bonesOnArtboard, followed, ownPointsOf, reachOf, reparentManyOps, targetsOf, targetTurning, turnsTogether, unbindOps } from '../core/skeleton.js';
import { apartNotes } from '../core/targetNotes.js';
import { contentBounds, invert, isLayer, worldOf } from '../core/transform.js';
import { addPainter, onToolDown, paintOverlay, render, showPreview } from './canvas.js';
import { newLayerPlace } from './layers.js';
import { isHidden, isLocked, notify, onChange, run, select, selectMany, shownDoc, state } from './state.js';
import { drag, element, screen, toDoc } from './view.js';

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/document.js').DocObject} DocObject
 * @typedef {import('../core/geometry.js').Point} Point
 * @typedef {import('../core/geometry.js').Matrix} Matrix
 * @typedef {import('../core/skeleton.js').PointAt} PointAt
 * @typedef {{ bone: DocObject, layer: DocObject, joint: Point, tip: Point }} PlacedBone
 * @typedef {{ icon: keyof typeof import('./icons.js').ICONS, text: string, title: string, onClick: () => void, disabled?: boolean, main?: boolean, on?: boolean, check?: boolean }} BarAction check: it is a checkbox
 */

/** The tools of the bone group. */
export const BONE_TOOLS = ['addBone', 'manipulate', 'reparent', 'bindLayer', 'bindPoints'];

const BONE_HIT = 6; // screen px, how near a bone a click takes it
const HANDLE_HIT = 8; // screen px, how near a handle of the picked bone a drag takes it
const POINT_HIT = 7; // screen px, how near a point Bind Points takes it

/** Whether a bone tool is on. */
const boneTool = () => BONE_TOOLS.includes(state.tool);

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
  const posed = shownDoc(doc);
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

/** Whether bones are being posed (Try, Animate, Puppet), not the setup adjusted: their Targets hold. */
const posing = () => state.trying || state.mode !== 'design';

/** The handle at a place ('joint' or 'tip'): of the main picked bone or, while posing, of a Target; or null. @param {Doc} doc @param {Point} p */
function handleAt(doc, p) {
  const shown = shownBones(doc);
  if (posing()) {
    const targets = new Set(targetsOf(doc).map((t) => t.target));
    const held = shown.reverse().find((b) => targets.has(b.bone.id) && !isLocked(b.layer.id) && Math.hypot(p.x - b.joint.x, p.y - b.joint.y) <= screen(HANDLE_HIT));
    if (held) return { placed: held, handle: /** @type {'joint'} */ ('joint') };
  }
  const main = shown.find((b) => b.bone.id === state.selected);
  if (!main || isLocked(main.layer.id)) return null;
  if (!state.trying && Math.hypot(p.x - main.tip.x, p.y - main.tip.y) <= screen(HANDLE_HIT)) return { placed: main, handle: /** @type {'tip'} */ ('tip') };
  if (Math.hypot(p.x - main.joint.x, p.y - main.joint.y) <= screen(HANDLE_HIT)) return { placed: main, handle: /** @type {'joint'} */ ('joint') };
  return null;
}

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
  if (active && isHidden(active.id)) return notify(`The layer "${active.id}" is hidden: show it to add bones to it`);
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
        const id = idFromName('skeleton_1', taken);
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
  const handle = handleAt(doc, at);
  const hit = handle?.placed ?? boneAt(doc, at);
  if (!hit) return boxBones(event, at, () => state.trying || select(activeBoneLayer(doc)?.id ?? null));
  const { bone, layer, joint } = hit;
  const ids = pickedBones(doc).map((b) => /** @type {DocObject} */ (b).id);
  // Shift + click adds a bone to the picked ones or takes it out.
  if (event.shiftKey && !handle) return selectMany(ids.includes(bone.id) ? ids.filter((id) => id !== bone.id) : [...ids, bone.id]);
  if (state.reach && handle?.handle !== 'tip') return reachDown(event, doc, hit);
  // A bone a Target turns has no rotation of its own while posing.
  const held = posing() && handle?.handle !== 'joint' ? targetTurning(doc, bone.id) : undefined;
  if (held) {
    select(bone.id);
    return notify(`${bone.id} turns by itself to reach ${held.target}, ${held.bone === bone.id ? 'its Target' : `the Target of ${held.bone}`}: turning it has no effect. Drag the joint of ${held.target} instead.`);
  }
  // Dragging one of several picked bones turns them all by the same angle; another bone is picked alone.
  const turning = ids.includes(bone.id) && !handle ? [...ids.filter((id) => id !== bone.id && !isLocked(id) && !(posing() && targetTurning(doc, id))), bone.id] : [bone.id];
  if (state.selected !== bone.id || turning.length !== ids.length) selectMany(turning);
  /** How much each turning bone turns when the grabbed one turns by `delta`. @param {number} delta */
  const deltas = (delta) => turnsTogether(doc, turning, bone.id, delta);
  const parent = parentBone(doc, bone);
  const toLayer = invert(worldOf(shownDoc(doc), layer.id));
  // Angles in the bone layer's own coordinates, so a flipped bone layer turns the way the pointer goes.
  const angle = (/** @type {Point} */ p) => angleTo(apply(toLayer, joint), apply(toLayer, p));
  const from = angle(at);
  /** @param {number} delta @param {boolean} snap */
  const step = (delta, snap) => (snap ? Math.round(delta / 15) * 15 : delta);
  const shown = shownDoc(doc);
  const back = invert(parentFrameOf(shown, layer, parent));
  if (state.trying && handle) {
    return drag(
      event,
      (p) => {
        const local = apply(back, p);
        state.places = { ...state.places, [bone.id]: { x: round2(local.x), y: round2(local.y), inside: bone.parent } };
        render();
      },
      () => select(bone.id),
    );
  }
  if (state.trying) {
    const before = Object.fromEntries(turning.map((id) => [id, state.turns[id] ?? 0]));
    return drag(
      event,
      (p, e) => {
        const each = deltas(step(((angle(p) - from + 540) % 360) - 180, e.shiftKey));
        state.turns = { ...state.turns, ...Object.fromEntries(turning.map((id) => [id, round2(before[id] + Number(each.get(id)))])) };
        render();
      },
      () => selectMany(turning),
    );
  }
  /** @type {Map<string, Record<string, number>> | null} */
  let changes = null;
  drag(
    event,
    (p, e) => {
      if (handle?.handle === 'joint') {
        const local = apply(back, p);
        changes = new Map([[bone.id, { x: round2(local.x), y: round2(local.y) }]]);
      } else if (handle?.handle === 'tip') {
        const turned = boneFromTo(shown, layer, parent, apply(toLayer, joint), apply(toLayer, p));
        changes = new Map([[bone.id, { rotation: e.shiftKey ? Math.round(turned.rotation / 15) * 15 : turned.rotation, length: turned.length }]]);
      } else {
        const each = deltas(step(((angle(p) - from + 540) % 360) - 180, e.shiftKey));
        changes = new Map(turning.map((id) => [id, { rotation: round2(Number(findObject(doc, id)?.rotation ?? 0) + Number(each.get(id))) }]));
      }
      const now = /** @type {Map<string, Record<string, number>>} */ (changes);
      showPreview({ ...doc, objects: doc.objects.map((o) => (now.has(o.id) ? { ...o, ...now.get(o.id) } : o)) });
    },
    () => {
      if (!changes) return showPreview(null);
      const verb = handle?.handle === 'joint' ? 'Move' : handle?.handle === 'tip' ? 'Adjust' : 'Turn';
      // The preview stays until the saved document arrives, so the bones never jump back for a moment.
      run([...changes].map(([target, props]) => ({ op: 'set', target, props })), { select: turning, note: `${verb} ${turning.join(', ')}` })
        .then(() => sayApart(doc))
        .finally(() => showPreview(null));
    },
  );
}

/** In Design, says which bones a change of the setup took away from their Targets. @param {Doc} before */
function sayApart(before) {
  if (state.mode !== 'design' || state.notice || !state.document) return;
  const apart = apartNotes(before, state.document);
  if (apart.length) notify(`${apart.map((n) => n.text).join(' ')} With Reach on, dragging ${apart[0].target} moves the leg with it.`);
}

/**
 * Reach: the grabbed bone's joint goes to the pointer, the two bones above it turning (reachOf). It gives plain
 * rotations: in the test pose while trying, in the setup in Design, keyed in Animate and Puppet.
 * @param {PointerEvent} event @param {Doc} doc @param {PlacedBone} hit
 */
function reachDown(event, doc, { bone, layer }) {
  select(bone.id);
  const setup = state.mode === 'design' ? doc : (state.saved ?? doc);
  const posed = shownDoc(doc);
  const toLayer = invert(worldOf(posed, layer.id));
  /** @type {1 | -1 | undefined} the side the elbow bends to, the same for the whole drag */
  let side;
  /** @type {Record<string, Record<string, number>> | null} */
  let values = null;
  let short = 0;
  drag(
    event,
    (p) => {
      try {
        ({ values, short, side } = reachOf(setup, posed, bone.id, apply(toLayer, p), { side }));
        // In the setup nothing holds the legs to their Targets: they are turned and saved with them.
        if (state.mode === 'design' && !state.trying) values = followed(doc, values);
      } catch (e) {
        if (state.notice !== e.message) notify(e.message);
        return;
      }
      if (state.trying) {
        for (const [id, set] of Object.entries(values)) {
          if ('rotation' in set) state.turns = { ...state.turns, [id]: round2(set.rotation - Number(findObject(doc, id)?.rotation ?? 0)) };
          else state.places = { ...state.places, [id]: { x: set.x, y: set.y, inside: findObject(doc, id)?.parent } };
        }
        return render();
      }
      const now = values;
      showPreview({ ...doc, objects: doc.objects.map((o) => (now[o.id] ? { ...o, ...now[o.id] } : o)) });
    },
    () => {
      if (!values) return showPreview(null);
      const far = short > 0.5 ? `${bone.id} stays ${Math.round(short)} px short: the bones above it do not reach further.` : '';
      if (state.trying) {
        select(bone.id);
        return far && notify(far);
      }
      run(Object.entries(values).map(([target, props]) => ({ op: 'set', target, props })), { select: bone.id, note: `Reach with ${bone.id}` })
        .then(() => (far && !state.notice ? notify(far) : sayApart(doc)))
        .finally(() => showPreview(null));
    },
  );
}

// ---------- A box over bones (Manipulate Bones, Reparent Bone) ----------

/**
 * Drags a box from an empty place and picks the bones lying whole inside it (Shift adds, Alt takes out). A click
 * without dragging runs `onClick`.
 * @param {PointerEvent} event @param {Point} at @param {() => void} onClick
 */
function boxBones(event, at, onClick) {
  const doc = /** @type {Doc} */ (state.document);
  marquee = { from: at, to: at };
  drag(
    event,
    (p) => {
      marquee = { from: at, to: p };
      paintOverlay();
    },
    (p, e) => {
      marquee = null;
      if (Math.hypot(p.x - at.x, p.y - at.y) < screen(4)) {
        paintOverlay();
        return onClick();
      }
      const adding = event.shiftKey || e.shiftKey;
      const removing = event.altKey || e.altKey;
      const [x0, x1] = [Math.min(at.x, p.x), Math.max(at.x, p.x)];
      const [y0, y1] = [Math.min(at.y, p.y), Math.max(at.y, p.y)];
      const inBox = (/** @type {Point} */ q) => q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1;
      const inside = shownBones(doc).filter((b) => !isLocked(b.layer.id) && inBox(b.joint) && inBox(b.tip)).map((b) => b.bone.id);
      const picked = new Set(adding || removing ? pickedBones(doc).map((b) => /** @type {DocObject} */ (b).id) : []);
      for (const id of inside) {
        if (removing) picked.delete(id);
        else picked.add(id);
      }
      selectMany([...picked]);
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
  if (!state.trying) {
    state.turns = {};
    state.places = {};
  }
  select(state.selected);
}

/** Whether the test pose has any bone out of its place. */
const hasTestPose = () => Object.keys(state.turns).length + Object.keys(state.places).length > 0;

/** Puts the test pose's bones back where the setup has them. @returns {boolean} whether there was a pose */
export function resetPose() {
  if (!hasTestPose()) return false;
  state.turns = {};
  state.places = {};
  select(state.selected);
  return true;
}

// ---------- Reparent Bone ----------

/** @param {PointerEvent} event @param {Point} at */
function reparentDown(event, at) {
  const doc = state.document;
  if (!doc) return;
  const hit = boneAt(doc, at);
  if (!hit) return boxBones(event, at, () => select(null));
  const ids = pickedBones(doc).map((b) => /** @type {DocObject} */ (b).id);
  // Shift + click: the picked bones hang from this one, at once.
  if (event.shiftKey) return parentTo(doc, ids, hit.bone.id);
  if (event.ctrlKey || event.metaKey) return selectMany(ids.includes(hit.bone.id) ? ids.filter((id) => id !== hit.bone.id) : [...ids, hit.bone.id]);
  select(hit.bone.id);
}

/**
 * Hangs bones from another one, without moving them.
 * @param {Doc} doc @param {string[]} children @param {string} parentId
 */
function parentTo(doc, children, parentId) {
  const locked = children.find((id) => isLocked(id));
  if (locked) return notify(`${locked} is in a locked layer`);
  const hanging = children.filter((id) => id !== parentId);
  if (!hanging.length) return notify('Reparent Bone: click the bone to hang first, then Shift + click its new parent');
  /** @type {import('../core/operations.js').Operation[]} */
  let ops;
  try {
    ops = reparentManyOps(doc, hanging, parentId);
  } catch (e) {
    return notify(/** @type {Error} */ (e).message);
  }
  if (!ops.length) return notify(`${hanging.join(', ')} already hang${hanging.length === 1 ? 's' : ''} from ${parentId}`);
  run(ops, { select: hanging, note: `Parent ${hanging.join(', ')} to ${parentId}` });
}

/** What «Clear parent» would do: make the picked bones that hang from a bone (not locked) root bones. @param {Doc} doc */
function clearPlan(doc) {
  const loose = /** @type {DocObject[]} */ (pickedBones(doc)).filter((b) => parentBone(doc, b) && !isLocked(b.id));
  return { loose, ops: reparentManyOps(doc, loose.map((b) => b.id), null) };
}

// ---------- Bind Layer (L) ----------

/** The bone Bind Layer binds to: the picked one. @param {Doc} doc */
const boneToBind = (doc) => {
  const picked = findObject(doc, state.selected ?? '');
  return picked?.type === 'bone' ? picked : undefined;
};

/** @type {string[]} the layers Bind Layer picked, to bind them all at once (Enter) */
let layerPicks = [];

/** Why a layer cannot follow a bone, or '' when it can. @param {Doc} doc @param {DocObject} bone @param {string} id */
function bindProblem(doc, bone, id) {
  const object = findObject(doc, id);
  const layer = boneLayerOf(doc, bone);
  if (!object || boneLayerOf(doc, object)?.id !== layer?.id) return `${id} is not in ${layer?.id}: only drawing of a bone layer follows its bones`;
  if (isLocked(id)) return `The layer "${id}" is locked`;
  return '';
}

/**
 * A click on a layer (its drawing on the canvas or its row in Layers) with Bind Layer. With a bone picked, it binds the
 * layer to the bone (or unbinds it if it was bound to it). Shift, or no bone picked, picks the layer instead (or takes
 * it out), to bind the picked ones at once with Enter.
 * @param {string} id @param {boolean} [picking]
 */
export function toggleBinding(id, picking = false) {
  const doc = state.document;
  const object = doc ? findObject(doc, id) : undefined;
  if (!doc || !object) return;
  const bone = boneToBind(doc);
  if (picking || !bone) {
    if (layerPicks.includes(id)) layerPicks = layerPicks.filter((x) => x !== id);
    else if (!boneLayerOf(doc, object)) return notify(`${id} is not in a bone layer: only drawing of a bone layer follows bones`);
    else if (isLocked(id)) return notify(`The layer "${id}" is locked`);
    else layerPicks = [...layerPicks, id];
    return refresh();
  }
  const problem = bindProblem(doc, bone, id);
  if (problem) return notify(problem);
  if (object.bone !== bone.id) return void run([{ op: 'set', target: id, props: { bone: bone.id } }], { select: bone.id, note: `Bind ${id} to ${bone.id}` });
  // Unbinding, as aia bind --none: the layer and the points of its own of the parts in it.
  const unbound = unbindOps(doc, object);
  run([...unbound.ops, ...bindPointsOps(doc, unbound.points, { bone: null }).ops], { select: bone.id, note: `Unbind ${id}` });
}

/** Binds the layers Bind Layer picked to the picked bone (Enter). @returns {boolean} whether there was something to bind */
export function bindPickedLayers() {
  const doc = state.document;
  if (!doc || !layerPicks.length) return false;
  const bone = boneToBind(doc);
  if (!bone) {
    notify('Bind Layer: click the bone the picked layers should follow, then Enter');
    return true;
  }
  const problems = layerPicks.map((id) => bindProblem(doc, bone, id)).filter(Boolean);
  if (problems.length) {
    notify(problems[0]);
    return true;
  }
  const ids = layerPicks.filter((id) => findObject(doc, id)?.bone !== bone.id);
  layerPicks = [];
  if (!ids.length) {
    notify(`They already follow ${bone.id}`);
    refresh();
    return true;
  }
  run(
    ids.map((id) => ({ op: 'set', target: id, props: { bone: bone.id } })),
    { select: bone.id, note: `Bind ${ids.join(', ')} to ${bone.id}` },
  );
  return true;
}

/** @param {PointerEvent} event @param {Point} at */
function bindLayerDown(event, at) {
  const doc = state.document;
  if (!doc) return;
  const hit = boneAt(doc, at);
  if (hit) return select(hit.bone.id);
  const target = /** @type {Element} */ (event.target).closest?.('[data-id]');
  const drawn = target ? findObject(doc, target.getAttribute('data-id') ?? '') : undefined;
  if (!drawn) {
    // A click on an empty place lets the picked layers go.
    if (layerPicks.length) {
      layerPicks = [];
      refresh();
    }
    return;
  }
  // A part is drawn by its vector layer: the layer is what follows the bone (Alt: the layer it is in).
  let object = drawn.type === 'path' ? findObject(doc, /** @type {string} */ (drawn.parent)) : drawn;
  if (event.altKey && object?.parent && findObject(doc, object.parent)?.type !== 'skeleton') object = findObject(doc, object.parent);
  if (object && isLayer(object)) toggleBinding(object.id, event.shiftKey);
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
  const posed = shownDoc(doc);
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
  if (!ops.length) return notify('Nothing to change: those points already follow that');
  run(ops, { note: 'near' in how ? `Bind ${which} to their nearest bones` : how.bone ? `Bind ${which} to ${how.bone}` : `Unbind ${which}` });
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
    if (isLocked(/** @type {DocObject} */ (drawnLayer).id)) return notify(`The layer "${drawnLayer?.id}" is locked`);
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

/** @type {{ from: Point, to: Point } | null} the box being drawn over points (Bind Points) or bones (Manipulate, Reparent) */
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
    // Try is Design's: in Animate and Puppet turning a bone keys it.
    const actions = state.mode === 'design' ? [{ icon: 'manipulate', text: 'Try', title: 'On: dragging turns bones in a test pose that is never saved, to see what is bound follow them. Off: dragging adjusts the setup', onClick: toggleTrying, on: state.trying }] : [];
    if (state.trying) actions.push({ icon: 'rotate', text: 'Reset', title: 'Put every bone back where the setup has it (Esc)', onClick: () => void resetPose(), disabled: !hasTestPose() });
    actions.push({
      icon: 'bone',
      text: 'Reach',
      title: 'On: dragging a bone takes its joint to the pointer and turns the two bones above it (a hand, with its shoulder and elbow). Off: dragging a bone turns it',
      onClick: () => {
        state.reach = !state.reach;
        refresh();
      },
      check: state.reach,
    });
    const how = state.reach ? 'Drag a bone: its joint goes to the pointer and the two bones above it follow.' : 'Drag a bone to turn it; its joint to move it; its tip for direction and length.';
    return { hint: state.trying ? `Test pose: not saved. ${state.reach ? how : 'Drag a bone to turn it, or its joint to move it.'}` : how, actions: [...actions, ...proximity] };
  }
  if (state.tool === 'reparent') {
    const plan = clearPlan(doc);
    const n = pickedBones(doc).length;
    return {
      hint: n ? `${n} picked: Shift + click the bone they hang from.` : 'Click a bone (Ctrl adds, or drag a box), then Shift + click its new parent.',
      actions: [{ icon: 'reparent', text: 'Clear parent', title: 'Make the picked bones root bones, without moving them', onClick: () => plan.ops.length && run(plan.ops, { note: `Clear the parent of ${plan.loose.map((b) => b.id).join(', ')}` }), disabled: !plan.ops.length }],
    };
  }
  if (state.tool === 'bindLayer') {
    const bone = boneToBind(doc);
    const n = layerPicks.length;
    const picks = n ? `${n} layer${n === 1 ? '' : 's'} picked (${layerPicks.join(', ')})` : '';
    const hint = bone
      ? n
        ? `${picks}: Enter binds them to ${bone.id}.`
        : `Click the drawing (or its row in Layers) to bind it to ${bone.id}; again to unbind. Shift: pick several, then Enter. Alt: the layer it is in.`
      : n
        ? `${picks}: click the bone they follow, then Enter.`
        : 'Click a bone, then the drawing it moves. Or pick the drawing first (Shift adds), then the bone, and Enter.';
    return {
      hint,
      actions: [
        { icon: 'bindLayer', text: 'Bind', title: 'Bind the picked layers to the picked bone (Enter)', onClick: () => void bindPickedLayers(), disabled: !n || !bone, main: true },
        ...proximity,
      ],
    };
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
  if (isLocked(id)) return notify(`The layer "${id}" is locked`);
  const { ops, chosen } = bindByProximityOps(doc, layer, isLocked);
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
    const kinship = main?.type === 'bone' && bone.id === main.parent ? ' parent' : main?.type === 'bone' && bone.parent === main.id ? ' child' : '';
    const kind = `${picked.has(bone.id) ? 'picked' : bound.has(bone.id) ? 'bound' : layer.id === active?.id || boneTool() ? '' : 'faint'}${kinship}`;
    overlay.append(boneShape(joint, tip, kind, boneColor(doc, bone.id)));
  }
  // Each Target: a dotted line from the bone to it, and a ring on its joint, by which it is dragged while posing.
  // The saved ones: no drag nor clip changes them, and they are found once, not each frame.
  for (const { bone, target } of targetsOf(state.saved ?? doc)) {
    const [from, to] = [byId.get(bone), byId.get(target)];
    if (!from || !to) continue;
    overlay.append(
      element('line', { x1: (from.joint.x + from.tip.x) / 2, y1: (from.joint.y + from.tip.y) / 2, x2: to.joint.x, y2: to.joint.y, class: 'bone-target' }),
      element('circle', { cx: to.joint.x, cy: to.joint.y, r: screen(7), class: 'bone-target' }),
    );
  }
  // The handles of the main picked bone: with Manipulate, joint and tip; with Add Bone, the tip to chain.
  const handled = main?.type === 'bone' ? byId.get(main.id) : undefined;
  if (handled && !isLocked(handled.layer.id) && (state.tool === 'manipulate' || state.tool === 'addBone')) {
    if (state.tool === 'manipulate') overlay.append(element('circle', { cx: handled.joint.x, cy: handled.joint.y, r: screen(5), class: 'handle bone-handle' }));
    if (!state.trying) overlay.append(element('circle', { cx: handled.tip.x, cy: handled.tip.y, r: screen(5), class: `handle bone-handle${state.tool === 'addBone' ? ' chain' : ''}` }));
  }
  // Bind Layer: what the picked bone moves, outlined in its color; the picked layers, dashed.
  const posed = shownDoc(doc);
  /** @param {string} id @param {string} kind @param {string} [color] */
  const outline = (id, kind, color) => {
    const g = document.querySelector(`#canvas .content [data-id="${id}"]`);
    // A mask is as big as its shape, whatever it cuts.
    const layer = findObject(posed, id);
    const box = !(g instanceof SVGGraphicsElement) ? null : layer?.type === 'mask' ? contentBounds(posed, layer) : g.getBBox();
    if (!box || (!box.width && !box.height)) return;
    const m = worldOf(posed, id);
    const corners = [apply(m, { x: box.x, y: box.y }), apply(m, { x: box.x + box.width, y: box.y }), apply(m, { x: box.x + box.width, y: box.y + box.height }), apply(m, { x: box.x, y: box.y + box.height })];
    overlay.append(element('polygon', { points: corners.map((c) => `${c.x},${c.y}`).join(' '), class: kind, ...(color ? { style: `--c: ${color}` } : {}) }));
  };
  if ((state.tool === 'bindLayer' || state.tool === 'manipulate') && main?.type === 'bone') {
    for (const o of posed.objects) if (o.bone === main.id && isLayer(o)) outline(o.id, 'bone-bound', boneColor(doc, main.id));
  }
  if (state.tool === 'bindLayer') for (const id of layerPicks) outline(id, 'bone-layer-pick');
  // Bind Points: the points of its layer, in the color of their bone; the picked ones ringed.
  if (state.tool === 'bindPoints') {
    const layer = bindLayerOf(doc);
    const chosen = new Set(state.bindPicked);
    for (const p of layer ? pointsOnArtboard(doc, layer) : []) {
      const isPicked = chosen.has(keyOf(p.point));
      overlay.append(element('circle', { cx: p.at.x, cy: p.at.y, r: screen(isPicked ? 5 : 4), class: `bone-point${p.bone ? '' : ' free'}${isPicked ? ' picked' : ''}`, ...(p.bone ? { style: `--c: ${boneColor(doc, p.bone)}` } : {}) }));
    }
  }
  if (marquee && boneTool()) {
    const { from, to } = marquee;
    overlay.append(element('rect', { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y), class: 'marquee' }));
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
  /** @type {string | null} the document the picks below were made in */
  let pickedIn = null;
  onChange(() => {
    const doc = state.document;
    // Another document: what was picked in the one before (by ids that may repeat here) is let go.
    if (state.active !== pickedIn) {
      pickedIn = state.active;
      layerPicks = [];
      bindTarget = null;
    }
    if (!doc) return;
    // Neither a place of a bone that is gone or hangs from something else now (it was a place in there).
    const places = Object.entries(state.places).filter(([id, at]) => findObject(doc, id)?.type === 'bone' && findObject(doc, id)?.parent === at.inside);
    if (places.length !== Object.keys(state.places).length) state.places = Object.fromEntries(places);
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
    if (layerPicks.some((id) => !findObject(doc, id))) layerPicks = layerPicks.filter((id) => findObject(doc, id));
    if (bindTarget && !findObject(doc, bindTarget)) {
      bindTarget = null;
      state.bindPicked = [];
    }
  });
}

