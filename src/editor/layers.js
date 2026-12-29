// The Layers panel, as in Moho: the layer on top of the list is drawn on top. Click selects, double click or F2
// renames, the eye hides, the padlock locks, and dragging reorders (on the middle of a group, a switch or a mask: into it).
// A switch layer's ▾ picks which of its layers shows; the ones it does not show are dimmed (a picked one shows on the
// canvas anyway, to edit it). In a mask, the row at the bottom is marked: it is the shape that cuts the others.

import { childrenOf, findObject, idFromName } from '../core/document.js';
import { holdsLayers, isLayer } from '../core/transform.js';
import { boneLayerOf } from '../core/skeleton.js';
import { toggleBinding } from './boneTools.js';
import { orderOps } from '../core/order.js';
import { isHiddenVariant, showNewVariant, variantOf } from '../core/switches.js';
import { shapeOf } from '../core/masks.js';
import { icon } from './icons.js';
import { chooseImages } from './images.js';
import { isLocked, notify, run, select, state, toggleSelect } from './state.js';
import { canContain, isPart } from './schema.js';

/**
 * @typedef {import('../core/document.js').DocObject} DocObject
 * @typedef {import('../core/operations.js').Operation} Operation
 */

const tree = /** @type {HTMLUListElement} */ (document.getElementById('tree'));
/** Groups folded in Layers (per session). */
const folded = new Set();
/** @type {string | null} */
let dragged = null;
/** @type {ReturnType<typeof setTimeout> | undefined} a Bind Layer click on a row, waiting to see it is not a double click */
let bindLater;
const DOUBLE_CLICK = 250; // ms

const taken = (/** @type {string} */ id) => !!state.document && (id === 'meta' || !!findObject(state.document, id));

/**
 * Where a new layer goes, as in Moho: above the selected layer, or inside it (on top) if it is a group, a switch or a mask; with a part
 * selected, next to its vector layer; at the top of the root with nothing selected.
 * @returns {{ parent: string | null, index?: number }}
 */
export function newLayerPlace() {
  const doc = state.document;
  let selected = doc && state.selected ? findObject(doc, state.selected) : undefined;
  if (!doc || !selected) return { parent: null };
  if (isPart(selected.type)) selected = findObject(doc, /** @type {string} */ (selected.parent));
  if (!selected) return { parent: null };
  if (holdsLayers(selected)) {
    folded.delete(selected.id);
    return { parent: selected.id };
  }
  return { parent: selected.parent, index: childrenOf(doc, selected.parent).indexOf(selected) + 1 };
}

/** @param {'vector' | 'group' | 'switch' | 'mask' | 'skeleton'} type */
export function addLayer(type) {
  if (!state.document) return;
  const id = idFromName(`${{ vector: 'layer', skeleton: 'skeleton' }[type] ?? type}_1`, taken);
  const { parent, index } = newLayerPlace();
  /** @type {Operation} */
  const create = { op: 'create', type, id };
  if (parent) create.parent = parent;
  if (index !== undefined) create.index = index;
  // Then its name is asked right away (optional), as for parts.
  run([create, ...showNewVariant(state.document, parent, id)], { select: id, note: `New ${type} layer` }).then(() => state.selected === id && renameSelected());
}

export function deleteSelected() {
  const doc = state.document;
  const selected = doc && state.selected ? findObject(doc, state.selected) : undefined;
  if (!selected) return;
  const ids = state.selection;
  run(
    ids.map((id) => ({ op: 'delete', target: id })),
    { select: selected.parent, note: ids.length > 1 ? `Delete ${ids.length} parts` : `Delete ${selected.id}` },
  );
}

const ORDER_NOTES = { up: 'Raise', down: 'Lower', top: 'Raise to the top', bottom: 'Lower to the bottom' };

/**
 * Raises or lowers what is selected among its siblings (Moho's Raise / Lower shape): Page Up / Page Down one place,
 * with Shift to the top or bottom. Several move together and keep their order.
 * @param {import('../core/order.js').OrderMove} how
 */
export function orderSelected(how) {
  const doc = state.document;
  orderObjects(state.selection.filter((id) => doc && findObject(doc, id)), how);
}

/**
 * Raises or lowers some parts or layers (the Inspector's ▲ ▼ for an element or a shape's fill or stroke).
 * @param {string[]} ids @param {import('../core/order.js').OrderMove} how
 */
export function orderObjects(ids, how) {
  const doc = state.document;
  if (!doc || !ids.length) return;
  if (ids.some(isLocked)) return notify('Unlock it first');
  const ops = orderOps(doc, ids, how);
  if (!ops.length) return notify(how === 'up' || how === 'top' ? 'Already on top' : 'Already at the bottom');
  const what = ids.length > 1 ? `${ids.length} ${ids.every((id) => isPart(findObject(doc, id)?.type ?? '')) ? 'parts' : 'objects'}` : ids[0];
  run(ops, { note: `${ORDER_NOTES[how]} ${what}` });
}

export function renameSelected() {
  const row = tree.querySelector(`[data-id="${CSS.escape(state.selected ?? '')}"] .name`);
  if (row) return startRename(/** @type {HTMLElement} */ (row));
  // A part is not in the list: its name is in the options bar.
  const field = /** @type {HTMLInputElement | null} */ (document.querySelector('.options input'));
  field?.focus();
  field?.select();
}

/** @param {HTMLElement} label */
function startRename(label) {
  const id = /** @type {HTMLElement} */ (label.closest('[data-id]')).dataset.id;
  const input = document.createElement('input');
  input.className = 'rename';
  input.value = id;
  let done = false;
  const finish = (/** @type {boolean} */ save) => {
    if (done) return;
    done = true;
    const typed = input.value.trim();
    input.replaceWith(label);
    if (!save || !typed || typed === id) return;
    const next = idFromName(typed, (candidate) => candidate !== id && taken(candidate));
    run([{ op: 'rename', target: id, id: next }], { select: next, note: `Rename ${id}` });
  };
  input.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Enter') finish(true);
    if (event.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  label.replaceWith(input);
  input.focus();
  input.select();
}

/**
 * Where a drop on a row puts the dragged layer: above it, below it, or inside it (groups only).
 * @param {DragEvent} event @param {HTMLElement} row
 * @returns {'above' | 'below' | 'inside'}
 */
function dropPlace(event, row) {
  const box = row.getBoundingClientRect();
  const y = (event.clientY - box.top) / box.height;
  const moving = dragged && state.document ? findObject(state.document, dragged) : undefined;
  if (moving && canContain(row.dataset.type ?? '', moving.type)) return y < 0.25 ? 'above' : y > 0.75 ? 'below' : 'inside';
  return y < 0.5 ? 'above' : 'below';
}

/** @param {string} target @param {'above' | 'below' | 'inside'} place @returns {Operation | null} */
function moveFor(target, place) {
  const doc = state.document;
  const moving = dragged && doc ? findObject(doc, dragged) : undefined;
  const over = doc ? findObject(doc, target) : undefined;
  if (!doc || !moving || !over || moving === over) return null;
  if (place === 'inside') return { op: 'move', target: moving.id, parent: over.id };
  // The list shows the top layer first, so «above» a row is one index higher among its siblings.
  const siblings = childrenOf(doc, over.parent).filter((o) => o !== moving);
  const index = siblings.indexOf(over) + (place === 'above' ? 1 : 0);
  return { op: 'move', target: moving.id, parent: over.parent, index };
}

/** @param {DocObject} object @param {number} depth */
function row(object, depth) {
  const item = document.createElement('li');
  item.setAttribute('role', 'treeitem');
  const line = document.createElement('div');
  line.className = 'row';
  line.dataset.id = object.id;
  line.dataset.type = object.type;
  line.draggable = true;
  line.style.paddingLeft = `${6 + depth * 14}px`;

  const fold = document.createElement('button');
  fold.type = 'button';
  fold.className = 'fold';
  // Only layers show here; a layer's parts and a bone layer's bones are picked on the canvas and named in the options bar.
  const children = childrenOf(/** @type {import('../core/document.js').Doc} */ (state.document), object.id).filter(isLayer);
  const container = holdsLayers(object);
  if (container) {
    fold.innerHTML = icon('chevron');
    fold.classList.toggle('open', !folded.has(object.id));
    fold.title = folded.has(object.id) ? 'Expand' : 'Collapse';
    fold.addEventListener('click', (event) => {
      event.stopPropagation();
      if (folded.has(object.id)) folded.delete(object.id);
      else folded.add(object.id);
      render();
    });
  } else fold.disabled = true;

  const kind = document.createElement('span');
  kind.className = 'kind';
  // Layers lists only layers (a part is named in the options bar).
  kind.title = { group: 'Group layer', vector: 'Vector layer', image: 'Image layer', switch: 'Switch layer: shows one of its layers', mask: 'Mask layer: its bottom layer is the shape, the others show only inside it', skeleton: 'Bone layer: holds bones and the drawing they move' }[object.type] ?? object.type;
  kind.innerHTML = icon(/** @type {any} */ (object.type === 'skeleton' ? 'skeleton' : object.type in { group: 1, vector: 1, image: 1, switch: 1, mask: 1 } ? object.type : 'vector'));

  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = object.id;
  name.addEventListener('dblclick', () => startRename(name));

  // How it is, on or off, is said by showRow.
  const toggle = (/** @type {'visible' | 'locked'} */ prop) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.prop = prop;
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      const now = state.document && findObject(state.document, object.id);
      if (now) run([{ op: 'set', target: object.id, props: { [prop]: !isOn(now, prop) } }]);
    });
    return button;
  };

  line.append(fold, kind, name);
  if (object.type === 'switch') line.append(variantButton(object.id));
  const cuts = shapeMark(object);
  if (cuts) line.append(cuts);
  line.append(toggle('locked'), toggle('visible'));
  line.addEventListener('click', (event) => {
    // Bind Layer: a row binds its layer to the picked bone (or unbinds it), or picks it, as a click on its drawing does.
    // It waits a moment: the clicks of a double click (renaming) bind nothing.
    if (state.tool === 'bindLayer' && isLayer(object) && state.document && boneLayerOf(state.document, object)) {
      clearTimeout(bindLater);
      if (event.detail === 1) {
        const picking = event.shiftKey;
        bindLater = setTimeout(() => toggleBinding(object.id, picking), DOUBLE_CLICK);
      }
      return;
    }
    if (event.shiftKey || event.ctrlKey || event.metaKey) toggleSelect(object.id);
    else if (state.selection.length !== 1 || object.id !== state.selected) select(object.id);
  });

  line.addEventListener('dragstart', (event) => {
    dragged = object.id;
    event.dataTransfer?.setData('text/plain', object.id);
  });
  line.addEventListener('dragend', () => {
    dragged = null;
    clearDropMarks();
  });
  line.addEventListener('dragover', (event) => {
    if (!dragged || dragged === object.id) return;
    event.preventDefault();
    clearDropMarks();
    line.classList.add(`drop-${dropPlace(event, line)}`);
  });
  line.addEventListener('drop', (event) => {
    event.preventDefault();
    const operation = moveFor(object.id, dropPlace(event, line));
    const moved = dragged;
    clearDropMarks();
    if (operation) run([operation], { select: moved, note: `Move ${moved}` });
  });

  item.append(line);
  if (container && !folded.has(object.id) && children.length) {
    const list = document.createElement('ul');
    list.setAttribute('role', 'group');
    list.append(...[...children].reverse().map((child) => row(child, depth + 1)));
    item.append(list);
  }
  return item;
}

/** Whether a layer shows, or is locked. @param {DocObject} object @param {'visible' | 'locked'} prop */
const isOn = (object, prop) => (prop === 'visible' ? object.visible !== false : object.locked === true);

/**
 * How a row looks now: picked, hidden, locked, and what a switch shows. A clip that plays changes these, so they change
 * in the row, which stays.
 * @param {import('../core/document.js').Doc} doc @param {HTMLElement} line @param {string[]} holding the layers that hold what is selected
 */
function showRow(doc, line, holding) {
  const object = findObject(doc, line.dataset.id ?? '');
  if (!object) return;
  const selected = state.selection.includes(object.id);
  line.classList.toggle('selected', selected);
  line.classList.toggle('holds-selection', !selected && holding.includes(object.id));
  line.classList.toggle('hidden-layer', object.visible === false);
  // A variant its switch does not show is dimmed.
  line.classList.toggle('off-variant', isHiddenVariant(doc, object));
  for (const button of /** @type {NodeListOf<HTMLElement>} */ (line.querySelectorAll('[data-prop]'))) {
    const prop = /** @type {'visible' | 'locked'} */ (button.dataset.prop);
    const on = isOn(object, prop);
    if (button.getAttribute('aria-pressed') === String(on)) continue;
    button.className = `toggle${on ? ' on' : ''}`;
    button.title = prop === 'visible' ? (on ? 'Hide' : 'Show') : on ? 'Unlock' : 'Lock on the canvas';
    button.setAttribute('aria-pressed', String(on));
    button.innerHTML = icon(prop === 'visible' ? (on ? 'eye' : 'eyeOff') : on ? 'lock' : 'openLock');
  }
  const variant = /** @type {HTMLButtonElement | null} */ (line.querySelector('.variant'));
  if (!variant) return;
  const shown = variantOf(doc, object);
  const label = /** @type {HTMLElement} */ (variant.firstElementChild);
  if (label.textContent === (shown ?? '—')) return;
  label.textContent = shown ?? '—';
  variant.title = shown ? `Shows ${shown}: pick another of its layers` : 'Nothing inside it yet';
  variant.disabled = !shown;
}

/** The mark of a mask's shape on its row, or null for any other layer. @param {DocObject} object */
function shapeMark(object) {
  const doc = state.document;
  const mask = doc && object.parent ? findObject(doc, object.parent) : undefined;
  if (!doc || mask?.type !== 'mask' || shapeOf(doc, mask) !== object) return null;
  const mark = document.createElement('span');
  mark.className = 'shape-mark';
  mark.innerHTML = icon('cuts');
  mark.title = `The shape of ${mask.id}: the layers over it show only inside it. Drag another layer to the bottom to cut with that one`;
  return mark;
}

/** The ▾ of a switch layer's row: which of its layers it shows (showRow), and a menu to pick another. @param {string} id */
function variantButton(id) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'variant';
  button.innerHTML = `<span></span>${icon('chevron')}`;
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const sw = state.document && findObject(state.document, id);
    if (sw) openVariantMenu(sw, button);
  });
  return button;
}

/** @type {HTMLDivElement | null} */
let variantMenu = null;

/**
 * The menu of a switch's layers, from the top down as Layers lists them, the one it shows checked; a pick makes it
 * the one shown (one undo step). It floats over the panel, so the list's scrolling does not clip it.
 * @param {DocObject} sw @param {HTMLElement} button
 */
function openVariantMenu(sw, button) {
  const doc = state.document;
  if (!doc) return;
  variantMenu?.remove();
  const shown = variantOf(doc, sw);
  const menu = document.createElement('div');
  menu.className = 'menu variant-menu';
  menu.setAttribute('role', 'menu');
  for (const child of [...childrenOf(doc, sw.id)].reverse()) {
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitemradio');
    item.setAttribute('aria-checked', String(child.id === shown));
    item.innerHTML = `<span>${child.id}</span>${child.id === shown ? icon('check') : ''}`;
    item.addEventListener('click', () => {
      menu.remove();
      if (child.id === shown) return;
      if (isLocked(sw.id)) return notify(`The layer "${sw.id}" is locked`);
      run([{ op: 'set', target: sw.id, props: { active: child.id } }], { note: `${sw.id} shows ${child.id}` });
    });
    menu.append(item);
  }
  const box = button.getBoundingClientRect();
  menu.style.position = 'fixed';
  menu.style.top = `${box.bottom + 4}px`;
  menu.style.left = `${box.left}px`;
  document.body.append(menu);
  variantMenu = menu;
  // Any other click closes it.
  setTimeout(() => document.addEventListener('click', () => menu.remove(), { once: true }));
}

function clearDropMarks() {
  for (const el of tree.querySelectorAll('.drop-above, .drop-below, .drop-inside')) {
    el.classList.remove('drop-above', 'drop-below', 'drop-inside');
  }
}

/** The layers that hold the selected parts (highlighted softly, since parts are not listed). */
function partLayers() {
  const doc = state.document;
  if (!doc) return [];
  return state.selection
    .map((id) => findObject(doc, id))
    .flatMap((o) => (o && isPart(o.type) ? [/** @type {string} */ (o.parent)] : o?.type === 'bone' ? [boneLayerOf(doc, o)?.id ?? ''] : []));
}

/** What the list was last built from: when only how its rows look changes, they stay (so a double click works, and a clip plays smoothly). */
let builtFrom = '';
/** How the rows looked last. */
let looked = '';

/** Each row as it looks now. @param {import('../core/document.js').Doc} doc */
function showRows(doc) {
  const holding = partLayers();
  for (const line of tree.querySelectorAll('.row')) showRow(doc, /** @type {HTMLElement} */ (line), holding);
}

export function render() {
  const doc = state.document;
  const layerButtons = /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('#layer-new, #layer-delete'));
  layerButtons[0].disabled = !doc;
  layerButtons[1].disabled = !state.selected;
  const layers = doc ? doc.objects.filter(isLayer) : [];
  const key = doc ? JSON.stringify([state.active, layers.map((o) => [o.id, o.type, o.parent]), [...folded]]) : '';
  const look = JSON.stringify([state.selection, partLayers(), layers.map((o) => [o.visible, o.locked, o.active])]);
  if (doc && key === builtFrom && tree.querySelector('.row')) {
    if (look !== looked) showRows(doc);
    looked = look;
    return;
  }
  builtFrom = key;
  looked = look;
  if (!doc) return tree.replaceChildren();
  const top = childrenOf(doc, null).filter(isLayer).reverse(); // clips and params are not layers
  if (top.length === 0) {
    tree.innerHTML = '<li class="empty">No layers yet. Add one with the folder button above, or draw on the canvas with a tool.</li>';
    return;
  }
  tree.replaceChildren(...top.map((object) => row(object, 0)));
  showRows(doc);
}

export function setupLayers() {
  for (const item of document.querySelectorAll('#layer-menu [data-type]')) {
    const type = item.getAttribute('data-type');
    item.addEventListener('click', () => (type === 'image' ? chooseImages() : addLayer(/** @type {'vector' | 'group' | 'switch' | 'mask' | 'skeleton'} */ (type))));
  }
  document.getElementById('layer-delete')?.addEventListener('click', deleteSelected);
  // A click on the empty part of the panel clears the selection, so a new layer goes to the root.
  tree.addEventListener('click', (event) => {
    if (event.target === tree) select(null);
  });
}
