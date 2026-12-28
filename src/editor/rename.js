// Names in the timeline and Puppet's panels: a free id for something new, and the inline field that renames a
// clip, a scene or a param (as Layers renames).

import { findObject, idFromName } from '../core/document.js';
import { renamedInScript } from '../core/scriptEdit.js';
import { refresh, run, scriptKey, state } from './state.js';

/** @typedef {import('../core/document.js').Doc} Doc */

/** A free id like "clip_1" in a document. @param {Doc} doc @param {string} base */
export const freeId = (doc, base) => idFromName(base, (id) => !!findObject(doc, id));

/** Renames; the open clip stays open, and the marks of the document's script follow. @param {string} id @param {string} next */
async function rename(id, next) {
  const { active } = state;
  if (state.clip === id) state.clip = next;
  await run([{ op: 'rename', target: id, id: next }], { note: `Rename ${id}` });
  if (state.active !== active) return;
  if (!state.saved || !findObject(state.saved, next)) {
    // Refused (a name scripts keep for themselves): the notice says why.
    if (state.clip === next) state.clip = id;
    return refresh();
  }
  try {
    const text = localStorage.getItem(scriptKey(active));
    if (text) localStorage.setItem(scriptKey(active), renamedInScript(text, id, next));
  } catch {
    // Not kept: nothing to follow.
  }
}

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
    void rename(id, next);
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') finish(true);
    else if (event.key === 'Escape') finish(false);
    event.stopPropagation();
  });
  // Clicks in the field are the field's, not the row's.
  for (const type of ['pointerdown', 'click', 'dblclick']) input.addEventListener(type, (event) => event.stopPropagation());
  input.addEventListener('blur', () => finish(true));
}
