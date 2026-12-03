// The tool selector: one button per group showing the group's current tool (a click picks it), and a small arrow
// that opens the group's menu with all its tools and their keys. And the Design / Animate / Puppet switch.

import { icon } from './icons.js';
import { setMode, setTool, state } from './state.js';

const modes = /** @type {HTMLElement} */ (document.getElementById('modes'));

/** @typedef {import('./state.js').Tool} Tool */

/** @type {Record<Tool, { name: string, key: string, icon: Parameters<typeof icon>[0], help: string }>} */
export const TOOLS = {
  select: { name: 'Select', key: 'V', icon: 'select', help: 'Pick, move, scale and rotate parts; Shift+click or a marquee for several; click a picked part again to edit its points' },
  move: { name: 'Move', key: 'M', icon: 'move', help: 'Drag anywhere to move the picked parts (Shift: straight; Alt: a copy)' },
  scale: { name: 'Scale', key: 'S', icon: 'scale', help: 'Drag anywhere to scale the picked parts from their center, or drag a handle' },
  rotate: { name: 'Rotate', key: 'T', icon: 'rotate', help: 'Drag anywhere to rotate the picked parts around their center (Shift: 15° steps)' },
  pen: { name: 'Pen', key: 'P', icon: 'pen', help: 'Click for corners, drag for curves; the first point closes, Enter ends a line, Esc cancels' },
  rect: { name: 'Rectangle', key: 'R', icon: 'rect', help: 'Drag on the canvas for a rectangular path; Shift for a square' },
  ellipse: { name: 'Ellipse', key: 'E', icon: 'ellipse', help: 'Drag on the canvas for an elliptical path; Shift for a circle' },
  shapeSelect: { name: 'Select Shape', key: 'Q', icon: 'selectShape', help: 'Shows what a click takes (an element whole, or a shape’s fill or stroke) and takes it; Alt+click goes down through what is under it. ↑ / ↓ raise or lower it in its layer (Shift: to the top or bottom)' },
  edge: { name: 'Hide Edge', key: 'H', icon: 'hideEdge', help: 'Click a stretch of a stroke to hide it, without touching the fill (Moho’s Hide Edge), or drag from anywhere across several; click a hidden one, shown dashed, to show it again (a drag that first crosses a hidden one shows them). Works on elements and on the strokes of shapes; Alt: the stroke under the topmost one (a shape’s stroke under its line)' },
  addBone: { name: 'Add Bone', key: 'B', icon: 'addBone', help: 'Drag on an empty place to add a bone: inside the picked bone, or a root bone of the bone layer in use (a new one if there is none). Drag from the tip of the picked bone to chain one there. Click a bone to pick it' },
  manipulate: { name: 'Manipulate Bones', key: 'Z', icon: 'manipulate', help: 'Drag a bone to turn it (several picked turn together: Shift + click or a box); drag its joint to move it, its tip for direction and length (Shift: 15° steps). It adjusts the setup: what is bound stays. With Try on, dragging turns bones in a test pose that is never saved, to see what is bound follow (Esc puts them back)' },
  reparent: { name: 'Reparent Bone', key: '', icon: 'reparent', help: 'Click a bone (Ctrl adds, a box picks several), then Shift + click its new parent: it hangs from it without moving. «Clear parent» makes the picked ones root bones. The hierarchy shows while it is on' },
  bindLayer: { name: 'Bind Layer', key: 'L', icon: 'bindLayer', help: 'Click a bone, then the drawing (or its row in Layers): its layer follows the bone whole; click again to unbind. Or pick the drawing first (Shift adds), then the bone, and Enter binds them all. Alt: the layer it is in' },
  bindPoints: { name: 'Bind Points', key: 'I', icon: 'bindPoints', help: 'Pick a vector layer of a bone layer; its points show in the color of their bone. Pick points (click, Shift, a box; Alt takes out), click a bone, and Bind (Space). Nearest binds each to its nearest bone' },
  shape: { name: 'Create Shape', key: 'F', icon: 'bean', help: 'Pick the points around a shape (click, a box, or a click inside a gap; Shift adds or takes out, also dragging over points); a checkerboard shows when they close it, and Create shape (Enter) makes it. A click on a ring welds two crossing lines there. Esc clears the picks' },
};

/** @type {{ id: string, name: string, tools: Tool[] }[]} */
const GROUPS = [
  { id: 'transform', name: 'Transform', tools: ['select', 'move', 'scale', 'rotate'] },
  { id: 'draw', name: 'Draw', tools: ['pen', 'rect', 'ellipse'] },
  { id: 'shape', name: 'Create Shape', tools: ['shape', 'shapeSelect', 'edge'] },
  { id: 'bones', name: 'Bones', tools: ['addBone', 'manipulate', 'reparent', 'bindLayer', 'bindPoints'] },
];

/** @type {Record<string, Tool>} the tool each group shows (the last one used in it) */
const current = Object.fromEntries(GROUPS.map((g) => [g.id, g.tools[0]]));

const bar = /** @type {HTMLElement} */ (document.getElementById('tools'));

/** @param {Tool} tool */
const tip = (tool) => `${TOOLS[tool].name}${TOOLS[tool].key ? ` (${TOOLS[tool].key})` : ''}: ${TOOLS[tool].help}`;

export function setupToolbar() {
  for (const group of GROUPS) {
    const wrap = document.createElement('div');
    wrap.className = 'tools-group dropdown';
    wrap.dataset.group = group.id;
    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'icon main';
    main.addEventListener('click', () => setTool(current[group.id]));
    wrap.append(main);
    if (group.tools.length > 1) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'more';
      more.title = `${group.name} tools`;
      more.setAttribute('aria-label', `${group.name} tools`);
      more.setAttribute('aria-haspopup', 'menu');
      more.setAttribute('aria-expanded', 'false');
      more.innerHTML = '<svg viewBox="0 0 8 8" width="8" height="8" aria-hidden="true"><path d="M1 2.5 4 5.5 7 2.5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';
      const menu = document.createElement('div');
      menu.className = 'menu';
      menu.setAttribute('role', 'menu');
      menu.hidden = true;
      for (const tool of group.tools) {
        const item = document.createElement('button');
        item.type = 'button';
        item.setAttribute('role', 'menuitem');
        item.title = TOOLS[tool].help;
        item.innerHTML = `<span class="with-icon">${icon(TOOLS[tool].icon)}${TOOLS[tool].name}</span>${TOOLS[tool].key ? `<kbd>${TOOLS[tool].key}</kbd>` : ''}`;
        item.addEventListener('click', () => setTool(tool));
        menu.append(item);
      }
      wrap.append(more, menu);
    }
    bar.append(wrap);
  }
  for (const button of modes.querySelectorAll('button[data-mode]')) {
    button.addEventListener('click', () => void setMode(/** @type {import('./state.js').Mode} */ (/** @type {HTMLElement} */ (button).dataset.mode)));
  }
  renderToolbar();
}

export function renderToolbar() {
  document.body.dataset.mode = state.mode;
  for (const button of modes.querySelectorAll('button[data-mode]')) {
    const on = /** @type {HTMLElement} */ (button).dataset.mode === state.mode;
    button.classList.toggle('active', on);
    button.setAttribute('aria-selected', String(on));
  }
  for (const group of GROUPS) {
    if (group.tools.includes(/** @type {Tool} */ (state.tool))) current[group.id] = /** @type {Tool} */ (state.tool);
    const wrap = /** @type {HTMLElement} */ (bar.querySelector(`[data-group="${group.id}"]`));
    const main = /** @type {HTMLButtonElement} */ (wrap.querySelector('.main'));
    const tool = current[group.id];
    main.innerHTML = icon(TOOLS[tool].icon);
    main.title = tip(tool);
    main.setAttribute('aria-label', TOOLS[tool].name);
    wrap.classList.toggle('active', group.tools.includes(/** @type {Tool} */ (state.tool)));
    for (const item of wrap.querySelectorAll('[role="menuitem"]')) {
      item.classList.toggle('current', item.textContent?.startsWith(TOOLS[state.tool].name) ?? false);
    }
  }
}
