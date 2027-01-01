// The personality in Puppet's Character panel (decision 30), under its voice: who it is, as free text for the prompt of the app's AI. It is exported beside the
// component, as personality.md, for the app to use, change or leave out.

import { run, state } from './state.js';

const box = /** @type {HTMLTextAreaElement} */ (document.getElementById('personality'));

/** The document the text shown is of. @type {string | null} */
let of = null;

export function renderPersonalityPanel() {
  const meta = state.saved?.meta;
  if (!meta || state.mode !== 'puppet' || state.live) return;
  // What is being written stays; it is saved on leaving the box.
  if (document.activeElement === box && of === state.active) return;
  of = state.active;
  const text = String(meta.personality ?? '');
  if (box.value !== text) box.value = text;
}

export function setupPersonalityPanel() {
  box.addEventListener('change', () => {
    const personality = box.value.trim();
    if (personality === String(state.saved?.meta.personality ?? '')) return;
    void run([{ op: 'set', target: 'meta', props: { personality } }], { note: 'Personality' }).then(renderPersonalityPanel);
  });
  box.addEventListener('keydown', (e) => e.stopPropagation());
}
