// Names in the timeline and Puppet's panels: a free id for something new, and the inline field that renames a
// clip, a scene or a param (as Layers renames).

import { findObject, idFromName } from '../core/document.js';
import { run, state } from './state.js';

/** @typedef {import('../core/document.js').Doc} Doc */

/** A free id like "clip_1" in a document. @param {Doc} doc @param {string} base */
export const freeId = (doc, base) => idFromName(base, (id) => !!findObject(doc, id));

/**
 * An inline field to rename a clip, a scene or a param (as Layers renames); Enter or leaving it renames, Esc cancels.
 * @param {HTMLElement} label the name to replace while editing @param {string} id @param {() => void} cancel redraws
 */
export function renameInline(label, id, cancel) {
  const doc = state.document;
  if (!doc) return;
  const input = document.createElement('input');
  input.className = 'rename';
  input.value = id;
  input.spellcheck = false;
  label.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  /** @param {boolean} keep */
  const finish = (keep) => {
    if (done) return;
    done = true;
    const next = keep ? idFromName(input.value, (candidate) => candidate !== id && !!findObject(doc, candidate)) : id;
    if (next === id) return cancel();
    if (state.clip === id) state.clip = next;
    void run([{ op: 'rename', target: id, id: next }], { note: `Rename ${id}` });
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') finish(true);
    else if (event.key === 'Escape') finish(false);
    event.stopPropagation();
  });
  input.addEventListener('pointerdown', (event) => event.stopPropagation());
  input.addEventListener('blur', () => finish(true));
}
