// `aia` commands for bones and binding (decision 13 in docs/rebuild.md): make bones in a bone layer, and bind layers,
// parts and points to them. Trying a binding (a test pose) is `render --turn` and `bounds --turn` (output.js).

import { findObject } from '../../src/core/document.js';
import { apply, verticesOf } from '../../src/core/geometry.js';
import { pointsNamed } from '../../src/core/points.js';
import { boneFromTo, boneFrames, boneLayerOf, boneOnArtboard, bonesOf, inBoneLayer, nearestBone } from '../../src/core/skeleton.js';
import { holdsLayers, isLayer } from '../../src/core/transform.js';
import { AiaError, ok } from './common.js';

/**
 * @typedef {import('../../src/core/document.js').Doc} Doc
 * @typedef {import('../../src/core/document.js').DocObject} DocObject
 * @typedef {import('../../src/core/operations.js').Operation} Operation
 */

/** @param {number} n */
const round = (n) => Math.round(n * 10) / 10 || 0;

/**
 * A bone on the artboard, for an answer: "upper: joint 100,100 → tip 200,100".
 * @param {Doc} doc @param {DocObject} bone @param {import('../../src/core/skeleton.js').Turns} [turns]
 */
export function boneText(doc, bone, turns) {
  const at = boneOnArtboard(doc, bone, turns);
  if (!at) return `${bone.id}: not in a bone layer`;
  return `${bone.id}: joint ${round(at.joint.x)},${round(at.joint.y)} → tip ${round(at.tip.x)},${round(at.tip.y)}`;
}

/** @param {ReturnType<typeof import('./common.js').createContext>} ctx */
export function bonesCommands(ctx) {
  const { store, ORIGIN, need, pair, resolved } = ctx;
  return {
    bone: {
      usage: 'aia bone <doc> <bone layer> <id> --to x,y [--from x,y] [--parent <bone>] [--in group|switch|bone layer]',
      summary: 'Makes a bone in a bone layer (made if there is none), from its joint to its tip',
      details:
        'A bone layer (Moho’s) holds the bones and the drawing they move; aia bind binds the drawing to them. --from is\n' +
        'the joint, --to the tip, in the bone layer’s coordinates (the artboard’s, unless the bone layer is moved). A\n' +
        'bone inside another (--parent) starts at its parent’s tip unless --from says where. A new bone layer goes on\n' +
        'top of the root (--in: of a group, a switch or another bone layer). Bones are not drawn in renders; aia bounds\n' +
        'lists them, and render --turn bone=degrees tries the binding without changing anything.\n' +
        'Example: aia bone puppet body arm_upper_l --from 300,200 --to 300,280; aia bone puppet body arm_lower_l\n' +
        '--parent arm_upper_l --to 300,350',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const layerId = need(args, 1, 'the bone layer');
        const boneId = need(args, 2, 'the new bone’s id');
        const doc = (await store.get(id, ORIGIN)).document;
        const layer = findObject(doc, layerId);
        if (layer && layer.type !== 'skeleton') throw new AiaError(`${layerId} is a ${layer.type === 'path' ? 'part' : `${layer.type} layer`}, not a bone layer: name a bone layer, or a new one`);
        const taken = findObject(doc, boneId);
        if (taken) throw new AiaError(`"${boneId}" is already taken (layers, parts and bones share one set of ids): pick another name`);
        const into = args.flags.in;
        if (into !== undefined) {
          if (layer) throw new AiaError(`${layerId} already is a bone layer: --in only says where a new one goes`);
          if (typeof into !== 'string' || !holdsLayers(findObject(doc, into))) throw new AiaError(`--in names a group, switch or bone layer, and ${id} has none called "${into}"`);
        }
        const parentId = typeof args.flags.parent === 'string' ? args.flags.parent : null;
        if (args.flags.parent !== undefined && parentId === null) throw new AiaError('--parent names a bone');
        const parent = parentId ? findObject(doc, parentId) : undefined;
        if (parentId && (parent?.type !== 'bone' || !layer || boneLayerOf(doc, parent)?.id !== layerId)) {
          const bones = layer?.type === 'skeleton' ? bonesOf(doc, layer).map((b) => b.id) : [];
          throw new AiaError(`${parentId} is not a bone of ${layerId} (its bones: ${bones.join(', ') || 'none yet'})`);
        }
        const to = pair(args, 'to');
        if (!to) throw new AiaError('Say where its tip goes: --to x,y (in the bone layer’s coordinates)');
        let from = pair(args, 'from');
        if (!from && parent && layer) from = apply(/** @type {any} */ (boneFrames(doc, layer).get(parent.id)), { x: Number(parent.length ?? 100), y: 0 });
        if (!from) throw new AiaError('Say where its joint is: --from x,y (a bone inside another, --parent, starts at its tip)');
        /** @type {Operation[]} */
        const ops = [];
        const boneLayer = layer ?? { id: layerId, type: 'skeleton', parent: typeof into === 'string' ? into : null };
        if (!layer) ops.push({ op: 'create', type: 'skeleton', id: layerId, ...(typeof into === 'string' ? { parent: into } : {}) });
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
        '(aia add-point) before binding them. --near binds each point of the parts named (or of the parts of a\n' +
        'layer named) to the bone nearest to it. --none unbinds: a layer or part then follows the layer it is in, a\n' +
        'point its part. Only bones of the bone layer the drawing is in. Nothing moves until a bone turns: try it with\n' +
        'aia render <doc> --turn <bone>=30.\n' +
        'Example: aia bind puppet hand_l --bone arm_lower_l; aia bind puppet sleeve_l --near',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const names = args.positional.slice(1);
        if (!names.length) throw new AiaError('Name what to bind: layers, parts or points');
        const unknown = Object.keys(args.flags).filter((f) => !['bone', 'near', 'none'].includes(f));
        if (unknown.length) throw new AiaError(`aia bind has no --${unknown[0]} (only --bone, --near, --none)`);
        const chosen = ['bone', 'near', 'none'].filter((f) => args.flags[f] !== undefined);
        if (chosen.length !== 1) throw new AiaError('Say one of: --bone <bone>, --near or --none');
        const bone = args.flags.bone === undefined ? null : String(args.flags.bone);
        if (args.flags.bone === true) throw new AiaError('--bone names a bone');
        const doc = await resolved(id);
        /** @type {Map<string, Map<number, string | null>>} the points to bind, by part and vertex index */
        const pointBones = new Map();
        /** @type {Operation[]} */
        const ops = [];
        /** @type {string[]} */
        const done = [];
        for (const name of names) {
          const object = name.includes('.') ? undefined : findObject(doc, name);
          if (!name.includes('.') && !object) throw new AiaError(`${id} has no object "${name}"`);
          if (object && object.type === 'bone') throw new AiaError(`${name} is a bone: bind drawing to it (aia bind ${id} <layer or part> --bone ${name})`);
          const boneLayer = object ? boneLayerOf(doc, object) : undefined;
          if (object && !boneLayer) throw new AiaError(`${name} is not inside a bone layer: move it into one first (aia ops, move), then bind it`);
          if (args.flags.near) {
            const parts = object ? (object.type === 'path' ? [object] : doc.objects.filter((o) => o.type === 'path' && o.parent === object.id)) : [];
            if (!object) throw new AiaError('--near takes parts or vector layers, not points: aia bind <doc> <part> --near');
            if (!parts.length) throw new AiaError(`${name} has no parts to bind point by point (--near binds the points of parts)`);
            const layer = /** @type {DocObject} */ (boneLayer);
            if (!bonesOf(doc, layer).length) throw new AiaError(`${layer.id} has no bones yet: aia bone ${id} ${layer.id} <id> --from x,y --to x,y`);
            for (const part of parts) {
              const m = inBoneLayer(doc, /** @type {DocObject} */ (findObject(doc, /** @type {string} */ (part.parent))), layer);
              const near = verticesOf(part).map((v) => (v.ref ? null : (nearestBone(doc, layer, apply(m, v))?.id ?? null)));
              const bones = pointBones.get(part.id) ?? new Map();
              near.forEach((b, i) => b && bones.set(i, b));
              pointBones.set(part.id, bones);
              done.push(`${part.id}: ${[...new Set(near.filter(Boolean))].join(', ')}`);
            }
            continue;
          }
          if (object) {
            if (!isLayer(object) && object.type !== 'path') throw new AiaError(`${name} cannot be bound`);
            ops.push({ op: 'set', target: name, props: { bone } });
            done.push(name);
            continue;
          }
          let found;
          try {
            found = pointsNamed(doc, [name]);
          } catch (e) {
            throw new AiaError(e.message);
          }
          for (const p of found) {
            const bones = pointBones.get(p.part) ?? new Map();
            bones.set(p.index, bone);
            pointBones.set(p.part, bones);
          }
          done.push(name);
        }
        const raw = (await store.get(id, ORIGIN)).document;
        for (const [partId, bones] of pointBones) {
          const part = /** @type {DocObject} */ (findObject(raw, partId));
          const vertices = verticesOf(part).map((v, i) => {
            if (!bones.has(i)) return v;
            const { bone: _old, ...rest } = v;
            const b = bones.get(i);
            return b ? { ...rest, bone: b } : rest;
          });
          ops.push({ op: 'set', target: partId, props: { vertices } });
        }
        const what = args.flags.none ? 'Unbound' : args.flags.near ? 'Bound each point to its nearest bone' : `Bound to ${bone}`;
        await store.apply(id, ops, { origin: ORIGIN, note: `${what}: ${names.join(', ')}` });
        return ok(`${what}: ${done.join(args.flags.near ? '; ' : ', ')}.${args.flags.none ? '' : ` Try it: aia render ${id} --turn ${args.flags.near ? '<bone>' : bone}=30.`}`);
      },
    },
  };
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
    turns[bone.trim()] = n;
  }
  return turns;
}
