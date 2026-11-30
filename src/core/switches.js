// Switch layers, as Moho's: a layer that shows one of the layers inside it (its variants) at a time, the one its
// `active` names, or the first (the one at the back) when it is null. One rule for every side: drawing, measuring,
// picking, the editor and the `aia` commands all ask `variantOf` and `isDrawn`.

import { childrenOf, findObject, subtree } from './document.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./document.js').DocObject} DocObject
 * @typedef {Record<string, string[]>} Showing the variants some switches draw instead ({ switch id: variant ids }):
 *   the editor shows the picked hidden variants, and drawing only some objects shows the ones that hold them.
 */

/**
 * The id of the variant a switch shows: its `active` if that is one of its layers, otherwise the first one (null
 * when it is empty).
 * @param {Doc} doc @param {DocObject} switchLayer
 * @returns {string | null}
 */
export function variantOf(doc, switchLayer) {
  const children = childrenOf(doc, switchLayer.id);
  const wanted = switchLayer.active;
  if (typeof wanted === 'string' && children.some((c) => c.id === wanted)) return wanted;
  return children[0]?.id ?? null;
}

/**
 * The ids of the variants a switch draws: the ones `showing` names for it, otherwise the one it shows.
 * @param {Doc} doc @param {DocObject} switchLayer @param {Showing} [showing]
 * @returns {string[]}
 */
export function variantsDrawn(doc, switchLayer, showing) {
  const named = showing?.[switchLayer.id];
  if (named) return named;
  const shown = variantOf(doc, switchLayer);
  return shown === null ? [] : [shown];
}

/**
 * The variants that must show so some objects can be seen whole: for each switch they are in, the layer of it that
 * holds them, and for each switch inside them, the one it shows (so asking for a switch draws it as it is).
 * @param {Doc} doc @param {string[]} ids
 * @returns {Showing}
 */
export function variantsHolding(doc, ids) {
  /** @type {Record<string, Set<string>>} */
  const showing = {};
  /** @param {string} sw @param {string | null} variant */
  const add = (sw, variant) => {
    if (variant !== null) (showing[sw] ??= new Set()).add(variant);
  };
  for (const id of ids) {
    for (let o = findObject(doc, id); o?.parent; o = findObject(doc, o.parent)) {
      if (findObject(doc, o.parent)?.type === 'switch') add(o.parent, o.id);
    }
    for (const o of subtree(doc, id)) if (o.type === 'switch') add(o.id, variantOf(doc, o));
  }
  return Object.fromEntries(Object.entries(showing).map(([sw, variants]) => [sw, [...variants]]));
}

/** Whether an object is a variant its switch does not draw. @param {Doc} doc @param {DocObject} object @param {Showing} [showing] */
export function isHiddenVariant(doc, object, showing) {
  const parent = object.parent ? findObject(doc, object.parent) : undefined;
  return parent?.type === 'switch' && !variantsDrawn(doc, parent, showing).includes(object.id);
}

/**
 * Whether an object is drawn: neither it nor a layer it is in is hidden, and every switch on the way shows the
 * variant it is in.
 * @param {Doc} doc @param {DocObject} object @param {Showing} [showing]
 */
export function isDrawn(doc, object, showing) {
  for (let o = /** @type {DocObject | undefined} */ (object); o; o = o.parent ? findObject(doc, o.parent) : undefined) {
    if (o.visible === false || isHiddenVariant(doc, o, showing)) return false;
  }
  return true;
}

/**
 * The switch that does not show an object (it is in a variant that switch does not show), or null; the outermost
 * one when several do, since showing an inner one would not show it yet.
 * @param {Doc} doc @param {DocObject} object
 * @returns {string | null}
 */
export function switchHiding(doc, object) {
  /** @type {string | null} */
  let hiding = null;
  for (let o = /** @type {DocObject | undefined} */ (object); o; o = o.parent ? findObject(doc, o.parent) : undefined) {
    if (isHiddenVariant(doc, o)) hiding = /** @type {string} */ (o.parent);
  }
  return hiding;
}

/**
 * The ops that make a layer the editor creates inside a switch the one it shows, so what is drawn in it is seen.
 * @param {Doc} doc @param {string | null | undefined} parent where the new layer goes @param {string} id its id
 * @returns {{ op: 'set', target: string, props: { active: string } }[]}
 */
export function showNewVariant(doc, parent, id) {
  return parent && findObject(doc, parent)?.type === 'switch' ? [{ op: 'set', target: parent, props: { active: id } }] : [];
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
 * the first one again (null). A switch whose `active` the batch sets itself is not mended (a typo is refused); one
 * whose shown layer the batch renamed and then took away is.
 * @param {Doc} before @param {Doc} after @param {import('./operations.js').Operation[]} ops the batch
 * @returns {{ op: 'set', target: string, props: { active: null } }[]}
 */
export function mendSwitches(before, after, ops) {
  /** @type {Set<string>} the switches whose active the batch sets (by the id the set names) */
  const setHere = new Set(
    ops.filter((op) => op.op === 'set' && op.props && typeof op.props === 'object' && 'active' in op.props).map((op) => String(op.target)),
  );
  return after.objects
    .filter((o) => {
      if (o.type !== 'switch' || typeof o.active !== 'string' || setHere.has(o.id)) return false;
      if (childrenOf(after, o.id).some((c) => c.id === o.active)) return false;
      const old = findObject(before, o.id);
      return old?.type === 'switch' && typeof old.active === 'string' && childrenOf(before, o.id).some((c) => c.id === old.active);
    })
    .map((o) => ({ op: 'set', target: o.id, props: { active: null } }));
}
