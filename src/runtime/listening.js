// An exported component that also listens (decision 30 in docs/roadmap.md): what component.js does, and the ears over it. A
// component exported without ears has component.js alone, and nothing of this.

import { EARS_PARTS } from '../core/ears.js';
import { createEars } from './ears.js';
import { makeCharacter } from './component.js';
import { filesOf, loadAll } from './files.js';

/** Seconds its ears stay covered after it talks: the echo of the room. */
const ECHO = 0.3;

/** The ears of each place they are in: one microphone for the page. @type {Map<string, { files: import('./files.js').Files, prepare: () => Promise<unknown>, ears: import('./ears.js').Ears }>} */
const known = new Map();

/** @param {import('./files.js').Source} source @param {import('./files.js').Given} [given] */
function earsOf(source, given) {
  const files = filesOf(source, given, 'ears');
  let found = known.get(files.key);
  if (!found) {
    const ears = createEars((part) => files.bring(EARS_PARTS.indexOf(part)));
    found = { files, ears, prepare: ears.prepare };
    known.set(files.key, found);
  }
  return found;
}

/**
 * @param {Element} element @param {unknown} file @param {import('./component.js').Called & { ears: import('./files.js').Source }} called
 * @param {{ voice?: import('./files.js').Given, ears?: import('./files.js').Given }} [options] ears: where the app has their files, when they are not beside the component
 */
export function createCharacter(element, file, called, options = {}) {
  const { character, things } = makeCharacter(element, file, called, options);
  const its = earsOf(called.ears, options.ears);
  /** @type {import('./ears.js').Hearing | null} */
  let hearing = null;
  /** The script that is said, or about to be. @type {import('./player.js').Performance | null} */
  let talk = null;
  let placed = false;
  const isGone = () => {
    if (element.isConnected) placed = true;
    return placed && !element.isConnected;
  };
  return {
    ...character,
    /** @type {typeof character.perform} */
    perform(script, how) {
      const mine = character.perform(script, how);
      // One that comes in pieces is covered from its start: its first words are about to come.
      if (script !== undefined && !/[\p{L}\p{N}]/u.test(mine.text)) return mine;
      talk = mine;
      hearing?.cover(true);
      void mine.finished.then(() => setTimeout(() => {
        if (talk !== mine) return;
        talk = null;
        hearing?.cover(false);
      }, ECHO * 1000));
      return mine;
    },
    /** @param {import('./ears.js').ListenOptions & { onProgress?: (share: number) => void }} [how] onProgress: how much of its files has come, from 0 to 1 */
    async listen({ onProgress, ...how } = {}) {
      const leave = onProgress && its.files.watch(() => onProgress(its.files.come / its.files.bytes));
      try {
        const now = await its.ears.listen({ hints: called.name, ...how }, isGone);
        // Stopped meanwhile, by another listen.
        if (now.listening) hearing = now;
        now.cover(talk !== null);
        onProgress?.(1);
        return {
          stop: now.stop,
          get level() {
            return now.level;
          },
          get listening() {
            return now.listening;
          },
        };
      } finally {
        leave?.();
      }
    },
    /** @param {{ ears?: boolean, onProgress?: (share: number) => void }} [options] ears: the ears too, which come only when they are used */
    load: async ({ ears = false, onProgress } = {}) => {
      return loadAll(ears ? [...things, its] : things, onProgress);
    },
  };
}
