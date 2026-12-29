// The lists that name a bone of the same bone layer (Parent, Target) and Target with its Flip, for the two places that
// show them: the Inspector and the options bar of Manipulate Bones. They are the rig: changed in Design only.

import { boneLayerOf, bonesOf, targetOps } from '../core/skeleton.js';
import { targetNotes } from '../core/targetNotes.js';
import { schema } from './schema.js';
import { isLocked, notify, refresh, run, state } from './state.js';

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/document.js').DocObject} DocObject
 * @typedef {{ ops: import('../core/operations.js').Operation[], note: string, freed?: string | null }} Change
 */

/** Whether a bone's rig cannot be changed now. @param {DocObject} bone */
const isFixed = (bone) => state.mode !== 'design' || isLocked(bone.id);

/** What a rig control's help adds outside Design. */
export const changedWhere = () => (state.mode === 'design' ? '' : ' (changed in Design)');

/** What these controls are built from: with the same key they are the same. @param {Doc} doc @param {DocObject} bone */
export const boneKey = (doc, bone) => JSON.stringify([state.active, state.mode, isFixed(bone), bone, doc.objects.filter((o) => o.type === 'bone').map((o) => [o.id, o.parent, o.target])]);

/**
 * A list of the other bones of a bone's layer.
 * @param {Doc} doc @param {DocObject} bone @param {string} none the option for no bone @param {unknown} value @param {(id: string | null) => void} onChange
 */
export function boneList(doc, bone, none, value, onChange) {
  const layer = boneLayerOf(doc, bone);
  const others = layer ? bonesOf(doc, layer).filter((b) => b.id !== bone.id) : [];
  const pick = document.createElement('select');
  pick.append(new Option(none, ''), ...others.map((b) => new Option(b.id, b.id)));
  pick.value = others.some((b) => b.id === value) ? String(value) : '';
  pick.disabled = isFixed(bone);
  pick.addEventListener('change', () => onChange(pick.value || null));
  return pick;
}

/**
 * Runs what a change of a bone's rig needs and says what matters about its Target, or says why it cannot be and shows
 * what there was.
 * @param {DocObject} bone @param {() => Change} make @param {() => void} forget makes the place that asked build its controls again
 */
export function changeRig(bone, make, forget) {
  try {
    const { ops, note, freed = null } = make();
    if (!ops.length) return;
    run(ops, { select: bone.id, note }).then(() => {
      if (state.notice) {
        forget();
        return refresh();
      }
      const notes = state.document ? targetNotes(state.document, bone.id, freed) : [];
      if (notes.length) notify(notes.join(' '));
    });
  } catch (e) {
    forget();
    notify(e.message);
  }
}

/** What Target is, for a tooltip. */
export const targetHelp = () => `${schema.get('bone')?.properties.target.help}${changedWhere()}`;

/**
 * Target: the list of bones and, when there is one, its Flip.
 * @param {Doc} doc @param {DocObject} bone @param {() => void} forget as in changeRig @returns {HTMLElement[]}
 */
export function targetControls(doc, bone, forget) {
  const list = boneList(doc, bone, 'None', bone.target, (id) => changeRig(bone, () => ({ ...targetOps(doc, bone.id, id), note: id ? `Target of ${bone.id}: ${id}` : `No Target for ${bone.id}` }), forget));
  list.setAttribute('aria-label', 'Target');
  if (typeof bone.target !== 'string') return [list];
  const flip = document.createElement('label');
  flip.className = 'bar-check';
  flip.title = `${schema.get('bone')?.properties.flip.help}${changedWhere()}`;
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = bone.flip === true;
  box.disabled = isFixed(bone);
  box.addEventListener('change', () => changeRig(bone, () => ({ ops: [{ op: 'set', target: bone.id, props: { flip: box.checked } }], note: `Flip ${bone.id}` }), forget));
  flip.append(box, 'Flip');
  return [list, flip];
}
