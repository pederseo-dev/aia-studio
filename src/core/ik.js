// Target (decision 25 in docs/roadmap.md), as Moho's: a bone with a `target` reaches for that other bone of its bone
// layer with its tip, and its parent bone helps it: two bones, a thigh and a calf whose target is the foot. It is
// solved when the drawing is posed (skinned in skeleton.js), after clips, poses and params are blended, so whatever
// moves the hips, the foot stays where it is. The rotations keyed on those two bones are not used; the bones keep
// their length, so out of reach the leg goes straight and falls short.
//
// What the tip holds on to is the place it has in the rest pose, fixed to the target bone: its joint when they touch,
// so that giving a bone a target never moves the rest pose. The knee bends to the side it bends to in the rest pose
// (`flip`: to the other), always the same one, so a leg almost straight at rest never changes sides as it moves.
//
// Reach (reachOf in skeleton.js) is the same two bones (bend), solved once, for a joint taken somewhere.

import { apply, multiply, rotate, translate } from './geometry.js';
import { invert } from './transform.js';

/**
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {import('./geometry.js').Matrix} Matrix
 * @typedef {import('./geometry.js').Point} Point
 * @typedef {{ bone: string, helper: string, target: string, hold: Point, side: 1 | -1, bent: number }} Chain a bone with a
 *   target; hold: what its tip reaches for, in the target's frame; side: where the middle joint bends (1: clockwise);
 *   bent: how many degrees it bends in the rest pose, by its side there
 */

const DEGREES = 180 / Math.PI;
/** Shorter than this (px) a stretch has no direction. */
const NONE = 1e-6;

/** An angle, in degrees, of a direction. @param {Point} p */
const angleOf = (p) => Math.atan2(p.y, p.x) * DEGREES;

/** An angle as the turn nearest to another one (370 near 0 is 10). @param {number} angle @param {number} to */
export const nearAngle = (angle, to) => angle - 360 * Math.round((angle - to) / 360);

/** A bone's frame inside what it hangs from. @param {DocObject} bone @param {number} [rotation] instead of its own @returns {Matrix} */
export const ownFrame = (bone, rotation = Number(bone.rotation ?? 0)) => multiply(translate(Number(bone.x ?? 0), Number(bone.y ?? 0)), rotate(rotation));

/** A bone's joint, inside what it hangs from. @param {DocObject} bone @returns {Point} */
const jointIn = (bone) => ({ x: Number(bone.x ?? 0), y: Number(bone.y ?? 0) });

/** A bone's tip in its own frame, with the schema's default length (bone.json). @param {DocObject} bone @returns {Point} */
const tipOf = (bone) => ({ x: Number(bone.length ?? 100), y: 0 });

/**
 * A bone's frame in its bone layer, walking up from it.
 * @param {Map<string, DocObject>} byId the bones of the layer @param {string} id @param {Map<string, number>} [turned] rotations instead of their own
 * @returns {Matrix}
 */
function frameOf(byId, id, turned) {
  const bone = /** @type {DocObject} */ (byId.get(id));
  const own = ownFrame(bone, turned?.get(id));
  return bone.parent && byId.has(bone.parent) ? multiply(frameOf(byId, bone.parent, turned), own) : own;
}

/** A bone and the bones it hangs from, from it up. @param {Map<string, DocObject>} byId @param {string} id @returns {string[]} */
function lineage(byId, id) {
  const out = [];
  for (let b = byId.get(id); b; b = b.parent ? byId.get(b.parent) : undefined) out.push(b.id);
  return out;
}

/**
 * Two bones that take a point of the second one to a place.
 * @param {Point} goal from the first one's joint @param {number} upper the length of the first, joint to joint @param {number} lower the length from the second's joint to the point
 * @param {1 | -1} side where the middle joint bends
 * @returns {{ upper: number | null, lower: number | null, short: number } | null} the directions, in degrees, of both stretches (null:
 *   any, that one has no length), and how far from the goal it stays; null when the goal is the joint itself (no direction)
 */
export function bend(goal, upper, lower, side) {
  const far = Math.hypot(goal.x, goal.y);
  if (far < NONE) return null;
  const toGoal = angleOf(goal);
  if (upper < NONE) return { upper: null, lower: lower < NONE ? null : toGoal, short: Math.abs(far - lower) };
  const reach = Math.min(upper + lower, Math.max(Math.abs(upper - lower), far));
  const cos = (upper * upper + reach * reach - lower * lower) / (2 * upper * reach);
  const first = toGoal - side * Math.acos(Math.min(1, Math.max(-1, cos))) * DEGREES;
  const at = { x: Math.cos(toGoal / DEGREES) * reach, y: Math.sin(toGoal / DEGREES) * reach };
  const middle = { x: Math.cos(first / DEGREES) * upper, y: Math.sin(first / DEGREES) * upper };
  const second = lower < NONE ? null : angleOf({ x: at.x - middle.x, y: at.y - middle.y });
  return { upper: first, lower: second, short: Math.abs(far - reach) };
}

/**
 * The rotations of two bones (the second inside the first) that take a point of the second to a place.
 * @param {DocObject} first @param {DocObject} second @param {Point} point in the second's frame @param {Point} goal in the frame the first hangs from
 * @param {1 | -1} side @returns {{ first: number, second: number, short: number }}
 */
export function turnsTo(first, second, point, goal, side) {
  const middle = jointIn(second);
  const from = jointIn(first);
  const [was, had] = [Number(first.rotation ?? 0), Number(second.rotation ?? 0)];
  const found = bend({ x: goal.x - from.x, y: goal.y - from.y }, Math.hypot(middle.x, middle.y), Math.hypot(point.x, point.y), side);
  if (!found) return { first: was, second: had, short: Math.abs(Math.hypot(middle.x, middle.y) - Math.hypot(point.x, point.y)) };
  const a = found.upper === null ? was : nearAngle(found.upper - angleOf(middle), was);
  return { first: a, second: found.lower === null ? had : nearAngle(found.lower - a - angleOf(point), had), short: found.short };
}

/** How many degrees the second of two bones bends from the line of the first, seen by the joints and a point of the second. @param {DocObject} second @param {Point} point in its frame */
export function bendOf(second, point) {
  const middle = jointIn(second);
  const next = apply(rotate(Number(second.rotation ?? 0)), point);
  if (Math.hypot(middle.x, middle.y) < NONE || Math.hypot(next.x, next.y) < NONE) return 0;
  return nearAngle(angleOf(next) - angleOf(middle), 0);
}

/** The side a bend goes to: 1 clockwise, also for a straight one. @param {number} degrees @returns {1 | -1} */
export const sideOf = (degrees) => (degrees < 0 ? -1 : 1);

/**
 * Why the targets of a bone layer's bones cannot be, or null.
 * @param {DocObject[]} bones the bones of the layer
 */
export function targetsError(bones) {
  const byId = new Map(bones.map((b) => [b.id, b]));
  /** @type {Map<string, string>} each bone a target turns, and the bone that has the target */
  const turnedBy = new Map();
  for (const bone of bones) {
    if (typeof bone.target !== 'string') continue;
    const { id, target } = bone;
    const off = `take the Target off ${id} first`;
    if (!byId.has(target)) return `${id} has "${target}" as its Target, but that is not a bone of its bone layer (its bones: ${bones.map((b) => b.id).join(', ')})`;
    if (target === id) return `${id} cannot be its own Target`;
    const helper = bone.parent && byId.has(bone.parent) ? bone.parent : null;
    if (!helper) return `${id} has a Target (${target}), so it needs a parent bone to help it reach: hang it from one, or ${off}`;
    if (target === helper) return `${id} cannot have its own parent, ${target}, as its Target: ${target} turns to help it`;
    const above = lineage(byId, target).find((b) => b === id || b === helper);
    if (above) return `${target} hangs from ${above}, which turns to reach it: a Target cannot hang from the bones that look for it (make it a root bone, or ${off})`;
    for (const b of [id, helper]) {
      const other = turnedBy.get(b);
      if (other) return `${b} cannot reach for two Targets: ${other} and ${id} both turn it (a Target turns its bone and the parent of that bone)`;
      turnedBy.set(b, id);
    }
  }
  const { waiting } = inOrder(byId);
  return waiting.length ? `${waiting.join(' and ')} wait for each other: each one's Target moves with the other` : null;
}

/**
 * The bones with a target, each after the ones that move what it hangs from or what it looks for.
 * @param {Map<string, DocObject>} byId @returns {{ order: DocObject[], waiting: string[] }} waiting: the ones in a circle
 */
function inOrder(byId) {
  let left = [...byId.values()].filter((b) => typeof b.target === 'string' && byId.has(b.target) && !!b.parent && byId.has(b.parent));
  /** @type {DocObject[]} */
  const order = [];
  while (left.length) {
    const next = left.filter((bone) => {
      const needs = new Set([...lineage(byId, /** @type {string} */ (bone.target)), ...lineage(byId, /** @type {string} */ (bone.parent)).slice(1)]);
      return !left.some((other) => other !== bone && (needs.has(other.id) || needs.has(/** @type {string} */ (other.parent))));
    });
    if (!next.length) break;
    order.push(...next);
    left = left.filter((b) => !next.includes(b));
  }
  return { order, waiting: left.map((b) => b.id) };
}

/**
 * What the targets of a bone layer need from its rest pose, in the order they are solved.
 * @param {DocObject[]} bones the bones of the layer, in the setup @returns {Chain[]}
 */
export function chainsOf(bones) {
  if (!bones.some((b) => typeof b.target === 'string')) return [];
  const byId = new Map(bones.map((b) => [b.id, b]));
  return inOrder(byId).order.map((bone) => {
    const target = /** @type {string} */ (bone.target);
    const bent = bendOf(bone, tipOf(bone));
    const side = sideOf(bent);
    return {
      bone: bone.id,
      helper: /** @type {string} */ (bone.parent),
      target,
      hold: apply(invert(frameOf(byId, target)), apply(frameOf(byId, bone.id), tipOf(bone))),
      side: bone.flip === true ? /** @type {1 | -1} */ (-side) : side,
      bent,
    };
  });
}

/**
 * The rotations the targets give to the bones of a posed bone layer, and how far each one stays from what it reaches for.
 * @param {DocObject[]} bones posed @param {Chain[]} chains the setup's
 * @returns {{ rotations: Map<string, number>, short: Map<string, number> }} short: by the bone with the target
 */
export function solved(bones, chains) {
  /** @type {Map<string, number>} */
  const rotations = new Map();
  /** @type {Map<string, number>} */
  const short = new Map();
  if (!chains.length) return { rotations, short };
  const byId = new Map(bones.map((b) => [b.id, b]));
  for (const chain of chains) {
    const [first, second] = [byId.get(chain.helper), byId.get(chain.bone)];
    if (!first || !second || !byId.has(chain.target)) continue;
    const goal = apply(frameOf(byId, chain.target, rotations), chain.hold);
    const back = first.parent && byId.has(first.parent) ? invert(frameOf(byId, first.parent, rotations)) : null;
    const turns = turnsTo(first, second, tipOf(second), back ? apply(back, goal) : goal, chain.side);
    rotations.set(first.id, turns.first);
    rotations.set(second.id, turns.second);
    short.set(chain.bone, turns.short);
  }
  return { rotations, short };
}
