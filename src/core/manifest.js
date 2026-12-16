// The manifest (decision 16 in docs/rebuild.md): what an app's AI reads to drive a character live. Its params (what
// `set` takes) and its puppet clips (what `play` and `stop` take), each with what the person or the AI wrote about it.
// Scenes and poses are left out: an app does not play them, and the params blend the poses. Shown by
// `aia manifest <doc>` and by the runtime's `manifest()`, from this one function.

import { findObject } from './document.js';
import { fadeOf } from './live.js';
import { PAD_CELLS, isPuppet, rangeOf, restOf, stopsOf, tracksOf } from './pose.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {{ id: string, kind: 'number', min: number, max: number, rest: number, description: string, poses: { at: number, pose: string }[] }
 *   | { id: string, kind: 'enum', options: string[], rest: string | null, description: string, poses: { at: string, pose: string }[] }
 *   | { id: string, kind: 'pad', places: string[], rest: { x: number, y: number }, description: string, poses: { at: string, pose: string }[] }} ManifestParam
 *   a pad's value is { x, y }, each from -1 to 1 (up is y 1); its poses are at its places
 * @typedef {{ id: string, description: string, duration: number, loop: string, fade: number, params: string[], animates: string[] }} ManifestClip
 *   fade: the one it plays with (a once clip's is at most half its length); params: the params it keys while it plays
 *   (they win over the app's values by its weight); animates: the rest it keys, so two clips that key the same can be told
 * @typedef {{ params: ManifestParam[], clips: ManifestClip[] }} Manifest
 */

/** @param {unknown} text */
const described = (text) => (typeof text === 'string' ? text : '');

/**
 * What an app's AI needs to drive the document live.
 * @param {Doc} doc @returns {Manifest}
 */
export function manifestOf(doc) {
  const params = doc.objects
    .filter((o) => o.type === 'param')
    .map((param) => {
      const poses = stopsOf(param).flatMap((s) => (s.pose ? [{ at: s.at, pose: s.pose }] : []));
      const { id } = param;
      const description = described(param.description);
      const rest = restOf(param);
      if (param.kind === 'enum') return { id, kind: 'enum', options: Array.isArray(param.options) ? param.options.map(String) : [], rest, description, poses };
      if (param.kind === 'pad') return { id, kind: 'pad', places: Object.keys(PAD_CELLS), rest, description, poses };
      const [min, max] = rangeOf(param);
      return { id, kind: 'number', min, max, rest, description, poses };
    });
  const clips = doc.objects
    .filter((o) => o.type === 'clip' && isPuppet(o))
    .map((clip) => {
      const targets = Object.keys(tracksOf(clip));
      const isParam = (/** @type {string} */ id) => findObject(doc, id)?.type === 'param';
      return {
        id: clip.id,
        description: described(clip.description),
        duration: Number(clip.duration ?? 1),
        loop: String(clip.loop ?? 'once'),
        fade: fadeOf(clip),
        params: targets.filter(isParam),
        animates: targets.filter((id) => !isParam(id)),
      };
    });
  return /** @type {Manifest} */ ({ params, clips });
}
