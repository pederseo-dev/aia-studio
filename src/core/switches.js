// Switch layers, as Moho's: a layer that shows one of the layers inside it (its variants) at a time, the one its
// `active` names, or the first (the one at the back) when it is null. One rule for every side: drawing, measuring,
// picking, the editor and the `aia` commands all ask `variantOf` and `isDrawn`.

import { childrenOf, findObject } from './document.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 */

/**
 * The id of the variant a switch shows: its `active` if that is one of its layers, otherwise the first one (null
 * when it is empty). `showing` overrides it ({ switch id: variant id }; the editor shows a picked hidden variant).
 * @param {Doc} doc @param {DocObject} switchLayer @param {Record<string, string>} [showing]
 * @returns {string | null}
 */
export function variantOf(doc, switchLayer, showing) {
  const children = childrenOf(doc, switchLayer.id);
  const wanted = showing?.[switchLayer.id] ?? switchLayer.active;
  if (typeof wanted === 'string' && children.some((c) => c.id === wanted)) return wanted;
  return children[0]?.id ?? null;
}

/**
 * The variants that must show so some objects can be seen: for each switch they are in, the layer of it that holds
 * them ({ switch id: variant id }). Drawing only some objects shows them; the editor shows a picked hidden variant.
 * @param {Doc} doc @param {string[]} ids
 * @returns {Record<string, string>}
 */
export function variantsHolding(doc, ids) {
  /** @type {Record<string, string>} */
  const showing = {};
  for (const id of ids) {
    for (let o = findObject(doc, id); o?.parent; o = findObject(doc, o.parent)) {
      if (findObject(doc, o.parent)?.type === 'switch') showing[o.parent] = o.id;
    }
  }
  return showing;
}

/** Whether an object is a variant its switch does not show. @param {Doc} doc @param {DocObject} object @param {Record<string, string>} [showing] */
export function isHiddenVariant(doc, object, showing) {
  const parent = object.parent ? findObject(doc, object.parent) : undefined;
  return parent?.type === 'switch' && variantOf(doc, parent, showing) !== object.id;
}

/**
 * Whether an object is drawn: neither it nor a layer it is in is hidden, and every switch on the way shows the
 * variant it is in.
 * @param {Doc} doc @param {DocObject} object @param {Record<string, string>} [showing]
 */
export function isDrawn(doc, object, showing) {
  for (let o = /** @type {DocObject | undefined} */ (object); o; o = o.parent ? findObject(doc, o.parent) : undefined) {
    if (o.visible === false || isHiddenVariant(doc, o, showing)) return false;
  }
  return true;
}

/**
 * The switch that does not show an object (it is in a variant that switch does not show), or null.
 * @param {Doc} doc @param {DocObject} object
 * @returns {string | null}
 */
export function switchHiding(doc, object) {
  for (let o = /** @type {DocObject | undefined} */ (object); o; o = o.parent ? findObject(doc, o.parent) : undefined) {
    if (isHiddenVariant(doc, o)) return /** @type {string} */ (o.parent);
  }
  return null;
}

/**
 * What is wrong with the switches of a document, or null: an `active` that names no layer inside its switch.
 * @param {Doc} doc
 */
export function switchError(doc) {
  for (const o of doc.objects) {
    if (o.type !== 'switch' || o.active === undefined || o.active === null) continue;
    const children = childrenOf(doc, o.id).map((c) => c.id);
    if (!children.includes(String(o.active))) {
      return `switch ${o.id} shows "${o.active}", but that is not a layer inside it (inside it: ${children.join(', ') || 'nothing'})`;
    }
  }
  return null;
}

/**
 * The `set`s that mend the switches a batch left showing a layer it took away (deleted, or moved out): they show
 * the first one again (null). A switch whose `active` the batch set itself is not mended (a typo is refused).
 * @param {Doc} before @param {Doc} after
 * @returns {{ op: 'set', target: string, props: { active: null } }[]}
 */
export function mendSwitches(before, after) {
  return after.objects
    .filter((o) => {
      if (o.type !== 'switch' || typeof o.active !== 'string') return false;
      if (childrenOf(after, o.id).some((c) => c.id === o.active)) return false;
      const old = findObject(before, o.id);
      return old?.type === 'switch' && old.active === o.active && childrenOf(before, o.id).some((c) => c.id === o.active);
    })
    .map((o) => ({ op: 'set', target: o.id, props: { active: null } }));
}
