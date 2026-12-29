// What to say after a bone is given a Target, or left without one (decision 25): the same words in the editor's notice
// and in the answer of `aia bone`.

import { tracksOf } from './pose.js';
import { targetsOf } from './skeleton.js';

/** @typedef {import('./document.js').Doc} Doc */

/** Under this many degrees the rest pose is as good as straight: which side it bends to is hard to see. */
const STRAIGHT = 5;

/** @param {number} n */
const round = (n) => Math.round(n * 10) / 10 || 0;

/** The clips that key a property of some bones. @param {Doc} doc @param {string[]} bones @param {string} [property] any, when not said */
const clipsWith = (doc, bones, property) =>
  doc.objects
    .filter((o) => o.type === 'clip' && bones.some((b) => (property ? tracksOf(o)[b]?.[property] : tracksOf(o)[b])))
    .map((o) => o.id);

/**
 * What a change of the setup did to the bones with a Target: each one whose tip is now farther from the Target's joint.
 * @param {Doc} before @param {Doc} after @returns {{ bone: string, target: string, text: string }[]}
 */
export function apartNotes(before, after) {
  const was = new Map(targetsOf(before).map((t) => [`${t.bone} ${t.target}`, t.apart]));
  return targetsOf(after)
    .filter((t) => t.apart > 0.5 && t.apart > (was.get(`${t.bone} ${t.target}`) ?? Infinity) + 0.5)
    .map(({ bone, target, apart }) => ({ bone, target, text: `The tip of ${bone} is ${round(apart)} px from the joint of ${target}, its Target, at rest now, and it keeps that distance when it moves: take the tip to that joint to join them.` }));
}

/**
 * @param {Doc} doc the setup after the change @param {string} boneId @param {string | null} freed the bone its target hung from, if it came loose
 * @returns {string[]}
 */
export function targetNotes(doc, boneId, freed) {
  const found = targetsOf(doc).find((t) => t.bone === boneId);
  if (!found) return [];
  const { helper, target, bent, side, apart } = found;
  const flipped = bent < 0 ? side === 1 : side === -1;
  const unused = clipsWith(doc, [boneId, helper], 'rotation');
  const stale = freed ? clipsWith(doc, [target]) : [];
  return [
    freed ? `${target} hung from ${freed}, and so from the bones that turn to reach it: it is a root bone now, and it did not move.` : '',
    apart > 0.5 ? `At rest the tip of ${boneId} is ${round(apart)} px from the joint of ${target}: it keeps that place on it, so nothing moved.` : '',
    flipped && Math.abs(bent) >= STRAIGHT ? `The rest pose bends ${round(Math.abs(bent))}° to the other side: Design keeps it, and Animate and Puppet show it flipped from the start.` : '',
    Math.abs(bent) < STRAIGHT ? `The rest pose is almost straight there (${round(Math.abs(bent))}°): look at which side it bends to when it moves, and Flip changes it.` : '',
    unused.length ? `The rotation of ${helper} and ${boneId} is not used any more, and ${unused.join(', ')} key${unused.length === 1 ? 's' : ''} it.` : '',
    stale.length ? `The keys of ${target} in ${stale.join(', ')} were relative to ${freed}: set them again.` : '',
  ].filter(Boolean);
}
