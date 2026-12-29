// `aia` commands for bones and binding (decision 13 in docs/rebuild.md), the editor's bone tools by command: make a
// bone layer and bones (Add Bone), move and reparent them (Manipulate Bones, Reparent Bone), and bind layers, parts and
// points to them (Bind Layer, Bind Points). Trying a binding (a test pose) is `render --turn` and `bounds --turn`, and
// `render --bones` draws the bones (output.js).

import { findObject, subtree } from '../../src/core/document.js';
import { apply, holesOf, verticesOf } from '../../src/core/geometry.js';
import { takenBy } from '../../src/core/operations.js';
import { pointsNamed } from '../../src/core/points.js';
import { bindByProximityOps, bindPointsOps, boneFrames, boneFromTo, boneLayerOf, boneOnArtboard, bonesOf, lengthOf, ownPointsOf, reparentOps, shortOf, targetOps, targetsOf, targetTurning, unbindOps } from '../../src/core/skeleton.js';
import { apartNotes, targetNotes } from '../../src/core/targetNotes.js';
import { holdsLayers, isLayer, worldOf } from '../../src/core/transform.js';
import { AiaError, ok } from './common.js';

/**
 * @typedef {import('../../src/core/document.js').Doc} Doc
 * @typedef {import('../../src/core/document.js').DocObject} DocObject
 * @typedef {import('../../src/core/operations.js').Operation} Operation
 * @typedef {import('../../src/core/geometry.js').Matrix} Matrix
 */

/** @param {number} n */
const round = (n) => Math.round(n * 10) / 10 || 0;

/**
 * A bone on the artboard, for an answer: "upper: joint 100,100 → tip 200,100" (take a posed document to have it posed).
 * @param {Doc} doc @param {DocObject} bone
 */
export function boneText(doc, bone) {
  const at = boneOnArtboard(doc, bone);
  if (!at) return `${bone.id}: not in a bone layer`;
  return `${bone.id}: joint ${round(at.joint.x)},${round(at.joint.y)} → tip ${round(at.tip.x)},${round(at.tip.y)}`;
}

/** Whether a frame mirrors what is in it. @param {Matrix} m */
const turnedOver = (m) => m[0] * m[3] - m[1] * m[2] < 0;

/**
 * How far from its Target each bone that has one stays in a posed document, on the artboard, for an answer: "knee_l stays 12
 * px short of ankle_l"; the ones that reach it are left out.
 * @param {Doc} setup @param {Doc} posed @returns {Map<string, string>} by the bone with the Target
 */
export function shortTexts(setup, posed) {
  const short = shortOf(setup, posed);
  /** @type {Map<string, string>} */
  const out = new Map();
  for (const { bone, helper, target } of targetsOf(setup)) {
    const layer = boneLayerOf(posed, /** @type {DocObject} */ (findObject(posed, bone)));
    const m = worldOf(posed, /** @type {DocObject} */ (layer).id);
    const px = Number(short.get(bone) ?? 0) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    if (px > 0.5) out.set(bone, `${bone} stays ${round(px)} px short of its Target, ${target}: ${helper} and ${bone} reach no further`);
  }
  return out;
}

/** A bone's parent bone, or null for a root bone. @param {Doc} doc @param {DocObject} bone */
const parentBone = (doc, bone) => (bone.parent && findObject(doc, bone.parent)?.type === 'bone' ? bone.parent : null);

/** The bones of a bone layer, for a message. @param {Doc} doc @param {DocObject | undefined} layer */
const bonesList = (doc, layer) => (layer?.type === 'skeleton' ? bonesOf(doc, layer).map((b) => b.id).join(', ') : '') || 'none yet';

/** @param {ReturnType<typeof import('./common.js').createContext>} ctx */
export function bonesCommands(ctx) {
  const { store, ORIGIN, need, pair, resolved, inside } = ctx;

  /** --from and --to, from the artboard to a bone layer's coordinates. @param {import('./common.js').Args} args @param {Doc} doc @param {string | null} at the bone layer, or what a new one goes in */
  const placesOf = (args, doc, at) => ['from', 'to'].map((flag) => {
    const p = pair(args, flag);
    return p && apply(inside(doc, at), p);
  });

  /**
   * `aia bone` on a bone that is there: Reparent Bone (--parent, --root) without it moving, then Manipulate Bones in
   * the setup (--from moves the joint, keeping its direction and length; --to moves the tip).
   * @param {import('./common.js').Args} args @param {string} id @param {Doc} doc @param {DocObject} layer @param {DocObject} bone
   */
  const changeBone = async (args, id, doc, layer, bone) => {
    if (args.flags.in !== undefined) throw new AiaError(`${bone.id} already is a bone: --in only says where a new bone layer goes`);
    if (args.flags.target !== undefined || args.flags.flip || args.flags['no-flip']) {
      const others = ['from', 'to', 'parent', 'root', 'delete'].filter((f) => args.flags[f] !== undefined);
      if (others.length) throw new AiaError(`--target and --flip go by themselves: do --${others[0]} in another command`);
      if (args.flags.flip && args.flags['no-flip']) throw new AiaError('Say --flip or --no-flip, not both');
      const target = args.flags.target === undefined ? bone.target : args.flags.target;
      if (typeof target !== 'string') throw new AiaError(args.flags.target === undefined ? `${bone.id} has no Target, and --flip says which side a bone with one bends to: aia bone ${id} ${layer.id} ${bone.id} --target <bone>` : '--target names a bone of the same bone layer, or none');
      const flip = args.flags.flip ? true : args.flags['no-flip'] ? false : undefined;
      if (target === 'none' && flip !== undefined) throw new AiaError('--flip goes with a Target, not with --target none');
      let change;
      try {
        change = targetOps(doc, bone.id, target === 'none' ? null : target, flip);
      } catch (e) {
        throw new AiaError(e.message);
      }
      if (!change.ops.length) return ok(target === 'none' ? `${bone.id} has no Target.` : `${bone.id} already reaches for ${target}.`);
      const { document: after } = await store.apply(id, change.ops, { origin: ORIGIN, note: target === 'none' ? `No Target for ${bone.id}` : `Target of ${bone.id}: ${target}` });
      if (target === 'none') return ok(`${bone.id} has no Target now: it turns by its own keys again. ${bone.target} stays where it is; to hang it again: aia bone ${id} ${layer.id} ${bone.target} --parent <bone>.`);
      const chain = targetsOf(after).find((t) => t.bone === bone.id);
      const notes = targetNotes(after, bone.id, change.freed);
      const mirrored = turnedOver(worldOf(after, layer.id));
      const bends = `Its knee, the joint of ${bone.id}, bends ${(chain?.side === 1) !== mirrored ? 'clockwise' : 'counterclockwise'}${findObject(after, bone.id)?.flip ? ' (flipped)' : ''}.`;
      return ok(`The tip of ${bone.id} reaches for ${target} now, ${chain?.helper} helping: whatever moves the body, it stays on ${target}. ${bends} Move it by keying ${target} (aia reach puts it at an artboard place).${notes.map((n) => `\n${n}`).join('')}`, notes);
    }
    if (args.flags.delete) {
      const others = ['from', 'to', 'parent', 'root'].filter((f) => args.flags[f] !== undefined);
      if (others.length) throw new AiaError(`--delete takes nothing else (not --${others[0]})`);
      const { document: after } = await store.apply(id, [{ op: 'delete', target: bone.id }], { origin: ORIGIN, note: `Delete ${bone.id}` });
      const parentNow = parentBone(doc, bone);
      return ok(`Deleted the bone ${bone.id}${subtree(doc, bone.id).length > 1 ? ' and the bones inside it' : ''}. What followed it follows ${parentNow ?? 'no bone'} now. Bones of ${layer.id}: ${bonesList(after, layer)}.`);
    }
    if (args.flags.parent !== undefined && args.flags.root !== undefined) throw new AiaError('Say --parent <bone> or --root, not both');
    /** @type {Operation[]} */
    const ops = [];
    let parent = bone.parent && findObject(doc, bone.parent)?.type === 'bone' ? bone.parent : null;
    const hangTo = args.flags.root ? layer.id : typeof args.flags.parent === 'string' ? args.flags.parent : undefined;
    if (args.flags.parent === true) throw new AiaError('--parent names a bone');
    if (hangTo !== undefined) {
      try {
        ops.push(...reparentOps(doc, bone.id, hangTo));
      } catch (e) {
        throw new AiaError(`${e.message} (bones of ${layer.id}: ${bonesList(doc, layer)})`);
      }
      parent = hangTo === layer.id ? null : hangTo;
    }
    const [from, to] = placesOf(args, doc, layer.id);
    /** @type {string[]} */
    const notes = [];
    if (from || to) {
      const frames = boneFrames(doc, layer);
      const frame = /** @type {Matrix} */ (frames.get(bone.id));
      const joint = apply(frame, { x: 0, y: 0 });
      const tip = apply(frame, { x: lengthOf(bone), y: 0 });
      const newJoint = from ?? joint;
      const newTip = to ?? { x: newJoint.x + tip.x - joint.x, y: newJoint.y + tip.y - joint.y };
      try {
        ops.push({ op: 'set', target: bone.id, props: boneFromTo(doc, layer, parent, newJoint, newTip) });
      } catch (e) {
        throw new AiaError(e.message);
      }
      // A joint that sat at its parent's tip and left it: the chain has a gap now; say how to close it.
      const above = parent ? findObject(doc, parent) : undefined;
      if (from && above && hangTo === undefined) {
        const parentTip = apply(/** @type {Matrix} */ (frames.get(above.id)), { x: lengthOf(above), y: 0 });
        const near = (/** @type {{ x: number, y: number }} */ p) => Math.hypot(p.x - parentTip.x, p.y - parentTip.y) < 0.5;
        if (near(joint) && !near(newJoint)) {
          const [was, now] = [parentTip, newJoint].map((p) => apply(worldOf(doc, layer.id), p));
          notes.push(`Its joint left ${above.id}'s tip (${round(was.x)},${round(was.y)}): to keep the chain, aia bone ${id} ${layer.id} ${above.id} --to ${round(now.x)},${round(now.y)}.`);
        }
      }
      notes.push(`Points bound with --near keep their bones: to bind them to the nearest again, aia bind ${id} <part> --near.`);
    }
    if (!ops.length) {
      if (hangTo !== undefined) return ok(`${bone.id} already hangs from ${hangTo}. ${boneText(doc, bone)}.`);
      throw new AiaError(`${bone.id} is already a bone: to change it, say --from x,y (its joint), --to x,y (its tip), --parent <bone>, --root or --target <bone>`);
    }
    const what = [hangTo !== undefined ? (parent ? `hangs from ${parent}` : 'is a root bone') : '', from || to ? 'moved' : ''].filter(Boolean).join(' and ');
    const { document: after } = await store.apply(id, ops, { origin: ORIGIN, note: `${bone.id} ${what}` });
    for (const { bone: held, target, text } of apartNotes(doc, after)) {
      const at = /** @type {{ joint: import('../../src/core/geometry.js').Point }} */ (boneOnArtboard(after, /** @type {DocObject} */ (findObject(after, target)))).joint;
      notes.push(`${text} aia bone ${id} ${layer.id} ${held} --to ${round(at.x)},${round(at.y)}.`);
    }
    return ok(`${bone.id} ${what}: ${boneText(after, /** @type {DocObject} */ (findObject(after, bone.id))).slice(bone.id.length + 2)} on the artboard. It changes the setup: what is bound to it does not move.${notes.map((n) => `\n${n}`).join('')}`, notes);
  };

  return {
    bone: {
      usage: 'aia bone <doc> <bone layer> [<bone> [--to x,y] [--from x,y] [--parent <bone> | --root] [--in group|switch|mask|bone layer] | <bone> --target <bone>|none [--flip | --no-flip] | <bone> --delete]',
      summary: 'Makes a bone layer, or a bone in it (from its joint to its tip); moves or reparents a bone that is there, or gives it a Target',
      details:
        'A bone layer (Moho’s) holds the bones and the drawing they move; aia bind binds the drawing to them.\n' +
        'With the bone layer alone, it makes it (on top of the root; --in: of a group, a switch, a mask or another bone layer),\n' +
        'so the drawing can go in it with --in before there are bones.\n' +
        'A new bone: --from is the joint, --to the tip, on the artboard. Inside another bone (--parent) it starts at its parent’s tip unless --from says where.\n' +
        'A bone that is there (Manipulate Bones, Reparent Bone): --from moves its joint (keeping direction and length),\n' +
        '--to its tip; --parent <bone> hangs it from another bone of its bone layer and --root makes it a root bone,\n' +
        'without it moving. Its child bones go with it. That changes the setup: what is bound does not move. A child\n' +
        'bone does not drag its parent: moving its joint off its parent’s tip leaves a gap (the answer says how to\n' +
        'close it). --delete deletes a bone (and the bones in it); what followed it follows its parent bone.\n' +
        '--target <bone>: its tip reaches for that other bone, its parent helping (a calf whose target is the foot, helped by the\n' +
        'thigh), so the foot stays wherever clips, poses and params take the body; those two bones turn by themselves. A\n' +
        'target that hangs from them comes loose (a root bone), without moving. The knee bends to the side of the rest pose;\n' +
        '--flip bends it to the other, --no-flip back. --target none takes it off. aia guide bones says when to use it.\n' +
        'Name a bone after its joint (shoulder_l, elbow_l): layers, parts and bones share one set of ids.\n' +
        'Bones are not drawn in renders unless asked (render --bones); aia bounds lists them; render --turn tries.\n' +
        'Example: aia bone puppet body; aia bone puppet body shoulder_l --from 300,200 --to 300,280;\n' +
        'aia bone puppet body elbow_l --parent shoulder_l --to 300,350',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const layerId = need(args, 1, 'the bone layer');
        const boneId = args.positional[2];
        const doc = (await store.get(id, ORIGIN)).document;
        const layer = findObject(doc, layerId);
        if (layer && layer.type !== 'skeleton') throw new AiaError(`${layerId} is ${takenBy(layer)}, not a bone layer: name a bone layer, or a new one`);
        const into = args.flags.in;
        if (into !== undefined) {
          if (layer) throw new AiaError(`${layerId} already is a bone layer: --in only says where a new one goes`);
          if (typeof into !== 'string' || !holdsLayers(findObject(doc, into))) throw new AiaError(`--in names a group, switch, mask or bone layer, and ${id} has none called "${into}"`);
        }
        /** @type {Operation[]} */
        const ops = [];
        if (!layer) ops.push({ op: 'create', type: 'skeleton', id: layerId, ...(typeof into === 'string' ? { parent: into } : {}) });
        if (boneId === undefined) {
          if (layer) return ok(`${layerId} is a bone layer; its bones: ${bonesList(doc, layer)}.`);
          await store.apply(id, ops, { origin: ORIGIN, note: `Bone layer ${layerId}` });
          return ok(`Made the bone layer ${layerId}. Draw into it with --in ${layerId} (aia rect ${id} <layer> <part> --box … --in ${layerId}), then add bones: aia bone ${id} ${layerId} <bone> --from x,y --to x,y.`);
        }
        const existing = findObject(doc, boneId);
        if (existing?.type === 'bone') {
          if (!layer || boneLayerOf(doc, existing)?.id !== layerId) throw new AiaError(`${boneId} is a bone of ${boneLayerOf(doc, existing)?.id}, not of ${layerId}`);
          return changeBone(args, id, doc, layer, existing);
        }
        if (existing) throw new AiaError(`"${boneId}" is already ${takenBy(existing)} (layers, parts and bones share one set of ids): pick another name`);
        if (args.flags.target !== undefined || args.flags.flip || args.flags['no-flip']) throw new AiaError(`make ${boneId} first, and then give it its Target in another command (aia run takes both in one call)`);
        if (args.flags.root !== undefined) throw new AiaError('--root is for a bone that is there; a new bone without --parent is a root bone');
        const parentId = typeof args.flags.parent === 'string' ? args.flags.parent : null;
        if (args.flags.parent !== undefined && parentId === null) throw new AiaError('--parent names a bone');
        const parent = parentId ? findObject(doc, parentId) : undefined;
        if (parentId && (parent?.type !== 'bone' || !layer || boneLayerOf(doc, parent)?.id !== layerId)) {
          throw new AiaError(`${parentId} is not a bone of ${layerId} (its bones: ${bonesList(doc, layer)})`);
        }
        const [given, to] = placesOf(args, doc, layer ? layerId : typeof into === 'string' ? into : null);
        if (!to) throw new AiaError('Say where its tip goes: --to x,y');
        let from = given;
        if (!from && parent && layer) from = apply(/** @type {Matrix} */ (boneFrames(doc, layer).get(parent.id)), { x: lengthOf(parent), y: 0 });
        if (!from) throw new AiaError('Say where its joint is: --from x,y (a bone inside another, --parent, starts at its tip)');
        const boneLayer = layer ?? { id: layerId, type: 'skeleton', parent: typeof into === 'string' ? into : null };
        let props;
        try {
          props = boneFromTo(layer ? doc : { ...doc, objects: [...doc.objects, boneLayer] }, boneLayer, parentId, from, to);
        } catch (e) {
          throw new AiaError(e.message);
        }
        ops.push({ op: 'create', type: 'bone', id: boneId, parent: parentId ?? layerId, props });
        const { document: after } = await store.apply(id, ops, { origin: ORIGIN, note: `Bone ${boneId}` });
        const bone = /** @type {DocObject} */ (findObject(after, boneId));
        const where = `${layer ? `in ${layerId}` : `in ${layerId} (a new bone layer)`}${parentId ? `, inside ${parentId}` : ''}`;
        return ok(`Made the bone ${boneId} ${where}: ${boneText(after, bone).slice(boneId.length + 2)} on the artboard (length ${props.length}). Next: aia bind ${id} <layer or part> --bone ${boneId}.`);
      },
    },

    bind: {
      usage: 'aia bind <doc> <layer | part | part.point>... --bone <bone> | --near | --none',
      summary: 'Binds drawing to a bone of its bone layer (Bind Layer, Bind Points), or unbinds it',
      details:
        'Layers and parts (Bind Layer) follow the bone rigidly, everything in them too: a hand, a head. Points\n' +
        '(part.point, part.index, layer.group; Bind Points) each follow their bone, so a line bends where its points\n' +
        'follow different bones: an elbow, a neck. A line bends only at its points: give it points where it bends\n' +
        '(aia add-point) before binding them.\n' +
        '--near on a bone layer binds each piece that follows no bone to the bone nearest the center of its box, as\n' +
        'large pieces as it can (Moho’s and v1’s «Bind all by proximity»). --near on a part or a vector layer binds\n' +
        'each of their points (holes too) to the bone nearest to it; a point where two bones meet goes to the parent.\n' +
        'The answer says which bone each point got.\n' +
        '--none unbinds: a layer or part then follows the layer it is in, and its points (and those of the parts in it)\n' +
        'lose their own bone too; a point then follows its part; on a bone layer, everything in it. Only bones of the\n' +
        'bone layer the drawing is in (not of a bone layer inside it).\n' +
        'Nothing moves until a bone turns: try it with aia render <doc> --turn <bone>=30 --bones.\n' +
        'Example: aia bind puppet hand_l --bone elbow_l; aia bind puppet sleeve_l --near; aia bind puppet body --near',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const names = args.positional.slice(1);
        if (!names.length) throw new AiaError('Name what to bind: layers, parts or points');
        const chosen = ['bone', 'near', 'none'].filter((f) => args.flags[f] !== undefined);
        if (chosen.length !== 1) throw new AiaError('Say one of: --bone <bone>, --near or --none');
        if (args.flags.bone === true) throw new AiaError('--bone names a bone');
        const bone = args.flags.bone === undefined ? null : String(args.flags.bone);
        const doc = await resolved(id);
        /** @type {import('../../src/core/skeleton.js').PointAt[]} the points to bind */
        const points = [];
        /** @type {Operation[]} */
        const ops = [];
        /** @type {string[]} */
        const done = [];
        for (const name of names) {
          const object = name.includes('.') ? undefined : findObject(doc, name);
          if (!name.includes('.') && !object) throw new AiaError(`${id} has no object "${name}"`);
          if (object?.type === 'bone') throw new AiaError(`${name} is a bone: bind drawing to it (aia bind ${id} <layer or part> --bone ${name})`);
          if (object?.type === 'skeleton' && args.flags.none) {
            // Everything in the bone layer (not in a bone layer inside it) stops following its bones.
            const unbound = unbindOps(doc, object);
            ops.push(...unbound.ops);
            points.push(...unbound.points);
            done.push(`everything in ${name}`);
            continue;
          }
          if (object?.type === 'skeleton' && args.flags.near) {
            const pieces = bindByProximityOps(doc, object);
            if (!bonesOf(doc, object).length) throw new AiaError(`${name} has no bones yet: aia bone ${id} ${name} <bone> --from x,y --to x,y`);
            ops.push(...pieces.ops);
            done.push(pieces.chosen.length ? pieces.chosen.map((c) => `${c.id} → ${c.bone}`).join(', ') : `nothing in ${name} was left unbound`);
            continue;
          }
          const boneLayer = object ? boneLayerOf(doc, object) : undefined;
          if (object && !boneLayer) throw new AiaError(`${name} is not inside a bone layer${object.type === 'skeleton' ? ` (it is one: --near binds its pieces, --none unbinds them)` : ': move it into one first (aia ops, move), then bind it'}`);
          if (object && args.flags.near) {
            if (object.type !== 'path' && object.type !== 'vector') throw new AiaError(`--near binds the points of a part or a vector layer, or the pieces of a bone layer; ${name} is ${takenBy(object)}`);
            const own = ownPointsOf(doc, object);
            if (!own.length) throw new AiaError(`${name} has no points of its own to bind`);
            if (!bonesOf(doc, /** @type {DocObject} */ (boneLayer)).length) throw new AiaError(`${boneLayer?.id} has no bones yet: aia bone ${id} ${boneLayer?.id} <bone> --from x,y --to x,y`);
            points.push(...own);
            continue;
          }
          if (object) {
            if (!isLayer(object) && object.type !== 'path') throw new AiaError(`${name} cannot be bound`);
            if (args.flags.none) {
              // Unbinding a piece unbinds its points too, so nothing in it follows a bone of its own.
              const unbound = unbindOps(doc, object);
              ops.push(...unbound.ops);
              points.push(...unbound.points);
            } else if (object.bone !== bone) ops.push({ op: 'set', target: name, props: { bone } });
            done.push(name);
            continue;
          }
          try {
            points.push(...pointsNamed(doc, [name]));
          } catch (e) {
            throw new AiaError(e.message);
          }
          done.push(name);
        }
        const bound = bindPointsOps(doc, points, args.flags.near ? { near: true } : { bone });
        ops.push(...bound.ops);
        if (args.flags.near && bound.chosen.length) done.push(pointsByBone(doc, bound.chosen));
        if (!ops.length) return ok('Nothing to change.');
        const what = args.flags.none ? 'Unbound' : args.flags.near ? 'Bound by proximity' : `Bound to ${bone}`;
        await store.apply(id, ops, { origin: ORIGIN, note: `${what}: ${names.join(', ')}` });
        const points_ = args.flags.none && bound.chosen.length ? ` (and ${bound.chosen.length} point${bound.chosen.length === 1 ? '' : 's'} of their own)` : '';
        return ok(`${what}: ${done.join('; ')}${points_}.${args.flags.none ? '' : ` Try it: aia render ${id} --turn ${bone ?? '<bone>'}=30 --bones.`}`);
      },
    },
  };
}

/**
 * Which bone each point got, by part and bone: "sleeve: upper ← sleeve.0, sleeve.elbow; lower ← sleeve.2".
 * @param {Doc} doc @param {{ point: import('../../src/core/skeleton.js').PointAt, bone: string | null }[]} chosen
 */
function pointsByBone(doc, chosen) {
  /** @type {Map<string, Map<string, string[]>>} */
  const byPart = new Map();
  for (const { point, bone } of chosen) {
    const part = findObject(doc, point.part);
    const v = part ? (point.hole === undefined ? verticesOf(part)[point.index] : holesOf(part)[point.hole]?.[point.index]) : undefined;
    const name = point.hole === undefined ? `${point.part}.${v?.name ?? point.index}` : `${point.part} hole ${point.hole} point ${point.index}`;
    const bones = byPart.get(point.part) ?? new Map();
    bones.set(String(bone), [...(bones.get(String(bone)) ?? []), name]);
    byPart.set(point.part, bones);
  }
  return [...byPart].map(([part, bones]) => `${part}: ${[...bones].map(([b, ps]) => `${b} ← ${ps.join(', ')}`).join('; ')}`).join('; ');
}

/**
 * The test pose --turn asks for ("arm_l=30,neck=-10": degrees each bone turns from the setup), each a bone; undefined
 * when the flag is not given.
 * @param {Doc} doc @param {unknown} value
 * @returns {import('../../src/core/skeleton.js').Turns | undefined}
 */
export function turnsFlag(doc, value) {
  if (value === undefined) return undefined;
  const example = '--turn takes bones and degrees: --turn arm_l=30,neck=-10';
  if (typeof value !== 'string' || !value.trim()) throw new AiaError(example);
  /** @type {Record<string, number>} */
  const turns = {};
  for (const item of value.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [bone, degrees, ...rest] = item.split('=');
    const n = Number(degrees);
    if (rest.length || !bone || degrees === undefined || degrees.trim() === '' || !Number.isFinite(n)) throw new AiaError(`"${item}": ${example}`);
    if (findObject(doc, bone.trim())?.type !== 'bone') throw new AiaError(`there is no bone "${bone.trim()}" (--turn)`);
    const held = targetTurning(doc, bone.trim());
    if (held) throw new AiaError(`${bone.trim()} turns by itself to reach ${held.target}, ${held.bone === bone.trim() ? 'its Target' : `the Target of ${held.bone}`}: --turn has no effect on it. Move ${held.target} instead (aia reach)`);
    turns[bone.trim()] = n;
  }
  return turns;
}
