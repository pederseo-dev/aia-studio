// The editor's entry point: the top bar (tools, the options of the selection, Design / Animate / Puppet), Layers, the
// canvas and the Inspector; the timeline in Animate and Puppet; Clips and Parameters in
// Puppet.

import { findObject } from '../core/document.js';
import { placeIcons } from './icons.js';
import { actions, renderHeader, setupDropdowns, setupHeader } from './header.js';
import { deleteSelected, orderSelected, render as renderLayers, renameSelected, setupLayers } from './layers.js';
import { render as renderCanvas, setupCanvas } from './canvas.js';
import { cancelPen, setupDrawTools } from './drawTools.js';
import { clearPicks, createPicked, setupShapeTool } from './shapeTool.js';
import { setupHideEdgeTool } from './hideEdgeTool.js';
import { setupSelectShapeTool } from './selectShapeTool.js';
import { bindPicked, bindPickedLayers, resetPose, setupBoneTools } from './boneTools.js';
import { nudgeSelection, setupSelectTool } from './selectTool.js';
import { deletePoints, nudgePoints, setupPointEdit, stopEditing } from './pointEdit.js';
import { copy, cut, duplicate, paste } from './clipboard.js';
import { renderToolbar, setupToolbar } from './toolbar.js';
import { renderOptions } from './options.js';
import { renderInspector } from './inspector.js';
import { setupPanels } from './panels.js';
import { setupConnectAi } from './connectAi.js';
import { setupDesktopApp } from './desktopApp.js';
import { api } from './api.js';
import { setupAbout } from './about.js';
import { movePuppetPanels, renderPuppetPanels, setupPuppetPanels } from './puppetPanels.js';
import { copyKeys, cutKeys, deletePickedKeys, forgetCopiedKeys, pasteKeys, renderTimeline, setupTimeline, stepKey, togglePlay } from './timeline.js';
import { toggleScript } from './scriptView.js';
import { setupImageDrop } from './images.js';
import { setupNavigation, useSpace, zoomActual, zoomFit, zoomSelection, zoomStep } from './navigate.js';
import { followChanges, onChange, onFrame, redo, restore, setTool, state, undo, walkParts } from './state.js';

// The web version (decision 19) has no AI: the Desktop app button stands where Connect AI is.
if (api.web) document.body.setAttribute('data-web', '');
placeIcons(document);
setupPanels();
setupDropdowns();
setupHeader();
setupToolbar();
setupLayers();
setupCanvas();
setupDrawTools();
setupShapeTool();
setupHideEdgeTool();
setupSelectShapeTool();
setupBoneTools();
setupSelectTool();
setupPointEdit();
setupImageDrop();
if (api.web) setupDesktopApp();
else setupConnectAi();
setupAbout();
// A tap of Space: in Live, the script's ▶ Act / ■ Stop; else the open clip, as Enter.
setupNavigation(renderCanvas, () => {
  if (state.live) toggleScript();
  else if (state.mode !== 'design') togglePlay();
});
setupPuppetPanels();
setupTimeline(renderCanvas);

let lastTool = state.tool;
onChange(() => {
  if (state.tool !== lastTool) {
    lastTool = state.tool;
    if (state.tool !== 'pen') cancelPen();
  }
  renderHeader();
  renderToolbar();
  renderOptions();
  renderInspector();
  renderLayers();
  renderPuppetPanels();
  renderCanvas();
  renderTimeline();
});
// A frame of Live. The timeline and the Inspector are not seen in it.
onFrame((drawn) => {
  movePuppetPanels();
  if (!drawn) return;
  if (state.selection.length) renderOptions();
  renderLayers();
  renderCanvas();
});

/** @type {Record<string, typeof state.tool>} */
const TOOL_KEYS = { v: 'select', m: 'move', s: 'scale', t: 'rotate', p: 'pen', r: 'rect', e: 'ellipse', f: 'shape', h: 'edge', q: 'shapeSelect', b: 'addBone', z: 'manipulate', l: 'bindLayer', i: 'bindPoints' };
/** @type {Record<string, [number, number]>} */
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

document.addEventListener('keydown', (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  if (target.closest?.('input, textarea, select, dialog')) return;
  const ctrl = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  const arrow = ARROWS[event.key];
  // The view: Ctrl + / Ctrl − (by key or by place on the keyboard), Ctrl+0 fit, Ctrl+1 100 %, Shift+2 the selection.
  if (ctrl && (event.key === '+' || event.key === '=' || event.code === 'Equal' || event.code === 'NumpadAdd')) zoomStep(1);
  else if (ctrl && (event.key === '-' || event.code === 'Minus' || event.code === 'NumpadSubtract')) zoomStep(-1);
  else if (ctrl && (event.code === 'Digit0' || event.code === 'Numpad0')) zoomFit();
  else if (ctrl && (event.code === 'Digit1' || event.code === 'Numpad1')) zoomActual();
  else if (!ctrl && event.shiftKey && event.code === 'Digit2') zoomSelection();
  else if (ctrl && key === 'z') event.shiftKey ? redo() : undo();
  else if (ctrl && key === 'y') redo();
  else if (ctrl && key === 'd') duplicate();
  else if (ctrl && key === 'c') {
    // In the timeline, its picked keys; Ctrl+V pastes what was copied last.
    if (!copyKeys()) {
      if (!copy()) return;
      forgetCopiedKeys();
    }
  } else if (ctrl && key === 'x') {
    if (!cutKeys()) {
      if (!cut()) return;
      forgetCopiedKeys();
    }
  } else if (ctrl && key === 'v') {
    if (!pasteKeys() && !paste()) return;
  } else if (event.altKey && key === 'w') actions.close();
  else if (state.mode !== 'design' && event.key === 'Enter') togglePlay();
  else if (state.mode !== 'design' && (event.key === ',' || event.key === '.')) stepKey(event.key === ',' ? -1 : 1);
  else if (event.key === 'Escape' && state.tool === 'shape' && clearPicks()) {
    // the picked points were cleared
  } else if (event.key === 'Enter' && state.tool === 'shape' && createPicked()) {
    // the shape of the picked points was made
  } else if (event.key === ' ' && !event.repeat && state.tool === 'bindPoints' && (state.mode === 'design' || state.bindPicked.length) && state.document && state.selected && findObject(state.document, state.selected)?.type === 'bone') {
    useSpace();
    bindPicked({ bone: state.selected });
  } else if (event.key === 'Enter' && state.tool === 'bindLayer' && bindPickedLayers()) {
    // the picked layers were bound to the picked bone
  } else if (event.key === 'Escape' && state.tool === 'manipulate' && resetPose()) {
    // the test pose was cleared
  } else if (event.key === 'Escape' && stopEditing()) {
    // point editing ended
  } else if (state.tool === 'shapeSelect' && arrow && !ctrl) {
    // Select Shape: ↑ / ↓ order the selected part in its layer (Shift: to the top or bottom); the arrows move nothing.
    // Only parts are ordered here: a selected layer is left alone.
    const doc = state.document;
    if (!arrow[1] || !doc || !state.selection.length || state.selection.some((id) => findObject(doc, id)?.type !== 'path')) return;
    const up = arrow[1] < 0;
    orderSelected(event.shiftKey ? (up ? 'top' : 'bottom') : up ? 'up' : 'down');
  } else if (arrow && !ctrl) {
    const step = event.shiftKey ? 10 : 1;
    const done = state.editing ? nudgePoints(arrow[0] * step, arrow[1] * step) : nudgeSelection(arrow[0] * step, arrow[1] * step);
    if (!done) return;
  } else if ((event.key === 'Delete' || event.key === 'Backspace') && deletePickedKeys()) {
    // the picked keys of the timeline were deleted
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    if (state.editing) deletePoints();
    else deleteSelected();
  }
  else if (event.key === 'Tab' && !ctrl) {
    if (!walkParts(event.shiftKey)) return;
  } else if (event.key === 'F2') renameSelected();
  else if ((event.key === 'PageUp' || event.key === 'PageDown') && !ctrl) {
    const up = event.key === 'PageUp';
    orderSelected(event.shiftKey ? (up ? 'top' : 'bottom') : up ? 'up' : 'down');
  }
  else if (!ctrl && !event.altKey && TOOL_KEYS[key]) setTool(TOOL_KEYS[key]);
  else return;
  event.preventDefault();
});

await restore();
followChanges();
