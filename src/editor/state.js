// The editor's state: the open tabs, the active document and what is selected. Panels read it and listen for
// changes; every change to a document goes through `run` (a batch of operations on the server), `undo` or `redo`.

import { api } from './api.js';
import { findObject, idFromName } from '../core/document.js';
import { drawingsOf, unseenText } from '../core/drawings.js';
import { resolveDoc } from '../core/points.js';
import { isDrawn, variantsHolding } from '../core/switches.js';
import { evaluate, isPose, isScene, isPuppet, paramsAt, restOf, tracksOf, turnValues } from '../core/pose.js';
import { scenesOf } from '../core/film.js';
import { posedDoc, skinned, withValues } from '../core/skeleton.js';
import { keyedBatch, paramEntries, paramOffsets, withKeys } from '../core/clips.js';
import { advance as advanceLive, createLive, frame as liveFrame, isBusy, momentOf as liveMoment, play as playLive, set as setLiveParams, shownOf, stop as stopLive, waitingOf } from '../core/live.js';
import { act, createActing, finish, hush, isOver, say } from '../core/perform.js';
import { voiceOf } from '../core/voice.js';
import { speaker, stopTrying } from './voice.js';

/**
 * @typedef {import('../core/document.js').Doc} Doc
 * @typedef {import('../core/operations.js').Operation} Operation
 * @typedef {{ id: string, name: string }} Tab
 * @typedef {'design' | 'animate' | 'puppet'} Mode
 * @typedef {'select' | 'move' | 'scale' | 'rotate' | 'pen' | 'rect' | 'ellipse' | 'shape' | 'edge' | 'shapeSelect' | 'addBone' | 'manipulate' | 'reparent' | 'bindLayer' | 'bindPoints'} Tool
 */

const TABS_KEY = 'aia.tabs';

/** Where Live's script of a document is kept, in this browser. @param {string | null} id */
export const scriptKey = (id) => `aia-script:${id}`;

export const state = {
  /** @type {Tab[]} */
  tabs: [],
  /** @type {string | null} */
  active: null,
  /**
   * @type {Doc | null} the active document as the editor's tools see it: shared points resolved (see core/points.js);
   * in Animate and Puppet, with the open clip's values at the playhead (the working document: core/skeleton.js'
   * withValues), so what a tool changes is read against what is seen, and keyed (see `run`)
   */
  document: null,
  /** @type {Doc | null} the active document exactly as it is saved */
  saved: null,
  canUndo: false,
  canRedo: false,
  /** @type {string | null} the main selected object: a layer or a part (the last one picked) */
  selected: null,
  /** @type {string[]} everything selected: one layer, or one or more parts; `selected` is the last one */
  selection: [],
  /** @type {Tool} the canvas tool */
  tool: 'select',
  /** @type {string | null} the vector layer whose points are being edited (a second click on a picked part) */
  editing: null,
  /** @type {string[]} the picked points while editing, as "part:index" (rect_1:2 is the third vertex of rect_1) */
  points: [],
  /** @type {string} the last message for the person (an error or what happened) */
  notice: '',
  /** @type {boolean} Manipulate Bones' Try: dragging turns bones in a test pose instead of adjusting the setup */
  trying: false,
  /** @type {Record<string, number>} the test pose: degrees some bones turn from the setup (never saved) */
  turns: {},
  /** @type {Record<string, { x: number, y: number, inside: unknown }>} the test pose: where some bones' joints are, as x, y in what each hangs from (inside; never saved) */
  places: {},
  /** @type {boolean} Manipulate Bones' Reach: dragging a bone takes its joint to the pointer, turning the two bones above it */
  reach: false,
  /** @type {string[]} the points Bind Points picked, as "part:index" (or "part:index:hole") */
  bindPicked: [],
  /**
   * Design works on the setup; Animate on scenes (timelines to export, only keys); Puppet on what an app plays live
   * (puppet clips, poses and params), as v1's three modes.
   * @type {Mode}
   */
  mode: /** @type {Mode} */ ('design'),
  /** @type {string | null} the clip open in the timeline: a scene in Animate, a puppet clip (or none) in Puppet */
  clip: null,
  /** @type {number} the playhead, in seconds inside the open clip */
  time: 0,
  /** @type {boolean} the open clip is playing */
  playing: false,
  /** @type {import('../core/pose.js').Params} Puppet: the params' values from the sliders (never saved; the others rest) */
  params: {},
  /** @type {boolean} Puppet's ▶ Live: clips play and the params move on top; nothing is saved and the canvas does not edit */
  live: false,
  /** @type {{ id: string, value: import('../core/pose.js').Params[string] } | null} a param's control dragged in an open puppet clip: shown keyed, keyed on release */
  scrub: null,
};

/** @type {Set<() => void>} */
const listeners = new Set();
/** @type {Set<(drawn: boolean) => void>} */
const frameListeners = new Set();

/** @param {() => void} listener */
export function onChange(listener) {
  listeners.add(listener);
}

/**
 * Hears each frame of Live, where only what plays moves: the document, the selection and the tabs are the same, so only
 * what shows the pose or the script draws again (everything else would take the time the frame has).
 * @param {(drawn: boolean) => void} listener drawn: whether the pose changed too (not between two drawings per second)
 */
export function onFrame(listener) {
  frameListeners.add(listener);
}

function changed() {
  try {
    localStorage.setItem(TABS_KEY, JSON.stringify({ tabs: state.tabs, active: state.active }));
  } catch {}
  for (const listener of listeners) listener();
}

/** @param {string} text */
export function notify(text) {
  state.notice = text;
  changed();
}

/** @param {import('./api.js').DocumentState} result */
function take(result) {
  state.saved = result.document;
  state.document = workingDoc();
  state.canUndo = result.canUndo;
  state.canRedo = result.canRedo;
  setSelection(state.selection.filter((id) => findObject(result.document, id)));
  // The open clip and the params' values belong to what is still there.
  if (state.clip && findObject(result.document, state.clip)?.type !== 'clip') {
    state.clip = null;
    state.playing = false;
  }
  state.params = Object.fromEntries(Object.entries(state.params).filter(([id]) => findObject(result.document, id)?.type === 'param'));
  state.document = workingDoc();
  const tab = state.tabs.find((t) => t.id === state.active);
  if (tab) tab.name = String(result.document.meta.name ?? tab.id);
}

/** @param {() => Promise<void>} task */
async function guarded(task) {
  try {
    state.notice = '';
    await task();
  } catch (e) {
    state.notice = e.message;
  }
  changed();
}

/** @type {number} batches of this editor on their way to the server */
let sending = 0;

/**
 * Live: when the open document changes on disk from elsewhere (the AI, with aia), loads it again. A change of this
 * editor's own comes back too; it is the same document, so nothing moves.
 */
export function followChanges() {
  // The web version has no AI, so nothing else changes its documents.
  if (api.web || typeof EventSource === 'undefined') return;
  const events = new EventSource('/api/events');
  events.addEventListener('document', async (event) => {
    const { id } = JSON.parse(/** @type {MessageEvent} */ (event).data);
    if (id !== state.active || sending) return;
    try {
      const result = await api.get(id);
      if (id !== state.active || sending) return;
      if (JSON.stringify(result.document) === JSON.stringify(state.saved) && result.canUndo === state.canUndo) return;
      take(result);
      changed();
    } catch {}
  });
  events.addEventListener('deleted', (event) => {
    const { id } = JSON.parse(/** @type {MessageEvent} */ (event).data);
    if (state.tabs.some((t) => t.id === id)) {
      close(id);
      notify(`${id} was deleted`);
    }
  });
}

/** Reopens the tabs of the last session (the ones whose documents still exist). */
export async function restore() {
  let saved = { tabs: [], active: null };
  try {
    saved = JSON.parse(localStorage.getItem(TABS_KEY) ?? '') ?? saved;
  } catch {}
  const existing = new Set((await api.list().catch(() => [])).map((d) => d.id));
  state.tabs = (saved.tabs ?? []).filter((t) => existing.has(t.id));
  const active = state.tabs.find((t) => t.id === saved.active) ?? state.tabs[0];
  if (active) await open(active.id);
  else changed();
}

/** @param {string} id */
export function open(id) {
  return guarded(async () => {
    const result = await api.get(id);
    if (!state.tabs.some((t) => t.id === id)) state.tabs.push({ id, name: String(result.document.meta.name ?? id) });
    if (state.active !== id) leaveDocument();
    state.active = id;
    setSelection([]);
    take(result);
    // Opening a document never writes into it: Animate shows its first scene, if it has one.
    if (state.mode === 'animate' && !state.clip) state.clip = firstScene();
  });
}

/** Another document comes: the test pose, the picked points, the open clip and Live belong to the one they were in. */
function leaveDocument() {
  state.turns = {};
  state.places = {};
  state.bindPicked = [];
  state.clip = null;
  state.time = 0;
  state.playing = false;
  state.params = {};
  state.live = false;
  state.scrub = null;
  dropScript();
  stopTrying();
  liveLayer = createLive();
}

/** The first scene of the active document. */
const firstScene = () => (state.document ? scenesOf(state.document)[0]?.id ?? null : null);

/** Whether a clip belongs to a mode: scenes to Animate, puppet clips to Puppet. @param {string | null} id @param {Mode} mode */
function clipOfMode(id, mode) {
  const clip = id && state.document ? findObject(state.document, id) : undefined;
  return clip?.type === 'clip' && (mode === 'animate' ? isScene(clip) : mode === 'puppet' && !isScene(clip));
}

/** @param {string} id */
export async function close(id) {
  const i = state.tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  state.tabs.splice(i, 1);
  if (state.active !== id) return changed();
  const next = state.tabs[Math.min(i, state.tabs.length - 1)];
  leaveDocument();
  state.active = null;
  state.document = null;
  state.saved = null;
  setSelection([]);
  if (next) await open(next.id);
  else changed();
}

/** @param {Record<string, unknown>} meta */
export function createDocument(meta) {
  return guarded(async () => {
    const { id, ...result } = await api.create(meta);
    state.tabs.push({ id, name: String(result.document.meta.name ?? id) });
    leaveDocument();
    state.active = id;
    setSelection([]);
    take(result);
  });
}

/**
 * Opens a project file (core/project.js) as a new document, in a tab of its own. Its id may differ from the one it
 * was saved with, when that one is taken here: the notice says so.
 * @param {File} file
 */
export async function openProject(file) {
  let project;
  try {
    project = JSON.parse(await file.text());
  } catch {
    return notify(`${file.name} is not a project file`);
  }
  try {
    const { id } = await api.importProject(project);
    await open(id);
    const saved = typeof project?.id === 'string' ? project.id : '';
    if (!state.notice) notify(saved && saved !== id ? `Opened ${file.name} as ${id} (${saved} is taken here)` : `Opened ${file.name}`);
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e));
  }
}

/** @param {string} id */
export async function deleteDocument(id) {
  try {
    await api.remove(id);
  } catch (e) {
    return notify(e.message);
  }
  try {
    localStorage.removeItem(scriptKey(id));
  } catch {
    // Not kept: nothing to forget.
  }
  await close(id);
}

/**
 * Applies a batch to the active document. The tools write it against `state.document` (shared vertices with x, y);
 * the store settles it for the saved document (see settleOps in core/points.js). In Animate and Puppet the batch is
 * keyed into the open clip at the playhead (keyedBatch in core/clips.js, as v1's autokey): what cannot be animated
 * has no effect there, and a notice says so.
 * @param {Operation[]} ops
 * @param {{ note?: string, select?: string | string[] | null }} [options] select: what to select after it applies
 */
export function run(ops, { note, select } = {}) {
  const id = state.active;
  if (!id) return Promise.resolve();
  /** @type {string} */
  let notice = '';
  if (state.live) return guarded(async () => refuseLive());
  if (state.mode !== 'design' && state.saved && state.document) {
    const keyed = keyedBatch(state.saved, state.document, ops, state.clip ?? '', state.time, { offsets: state.mode === 'puppet' && paramsMode() !== 'off' ? paramOffsets(state.saved, moment()) : {} });
    const where = state.mode === 'animate' ? 'Animate' : 'Puppet';
    if (keyed.keyed.length && !state.clip) notice = state.mode === 'animate' ? 'Make or open a scene to animate (+ over the timeline).' : 'Open a clip on the right to key it: without one, the canvas shows the parameters’ blend.';
    else if (keyed.ignored.length) notice = `In ${where}, ${keyed.ignored.join(', ')} ${keyed.ignored.length === 1 ? 'has' : 'have'} no effect: ${keyed.keyed.length ? 'the rest was keyed' : 'that is Design’s'}.`;
    ops = keyed.ops;
    if (keyed.keyed.length && state.clip) note = `Key ${state.clip} at ${Math.round(state.time * 100) / 100} s: ${keyed.keyed.join(', ')}`;
    if (!ops.length) return guarded(async () => {
      throw new Error(notice || `In ${where}, that has no effect.`);
    });
  }
  return guarded(async () => {
    sending++;
    const result = await api.ops(id, ops, note).finally(() => sending--);
    // Fewer drawings a second may leave keys that none shows.
    const lost = state.saved && result.document && drawingsOf(result.document) !== drawingsOf(state.saved) ? unseenText(result.document) : '';
    if (notice || lost) state.notice = [notice, lost].filter(Boolean).join(' ');
    take(result);
    if (select !== undefined) setSelection(Array.isArray(select) ? select : select ? [select] : []);
  });
}

/** @type {string | null} the document whose last undo was refused: undoing again skips that step */
let refusedUndo = null;

/** Undo: the person's last step. When it was refused (it would undo the AI's later work), undoing again skips it. */
export const undo = () =>
  state.active &&
  state.canUndo &&
  guarded(async () => {
    refuseLive();
    const id = /** @type {string} */ (state.active);
    const skip = refusedUndo === id;
    refusedUndo = null;
    try {
      take(await api.undo(id, skip));
      if (skip) state.notice = 'Skipped that step: it stays as it is. Undo goes on with the older ones.';
    } catch (e) {
      refusedUndo = id;
      throw new Error(e.message.replace(/ Skip it to undo older steps \(.*\)\.$/, ' Undo again to skip it and go on with older steps.'));
    }
  });
export const redo = () =>
  state.active &&
  state.canRedo &&
  guarded(async () => {
    refuseLive();
    take(await api.redo(/** @type {string} */ (state.active)));
  });

/** Live only plays: what would change the document says so. */
function refuseLive() {
  if (state.live) throw new Error('Live only plays: pick Edit, over the panels on the right, to change it.');
}

/** @param {string[]} ids */
function setSelection(ids) {
  state.selection = [...new Set(ids)];
  state.selected = state.selection.at(-1) ?? null;
  // Point editing lasts while what is selected is one part of the edited layer.
  const doc = state.document;
  const inLayer = state.selection.length === 1 && !!doc && findObject(doc, state.selection[0])?.parent === state.editing;
  if (state.editing && !inLayer) {
    state.editing = null;
    state.points = [];
  }
}

/**
 * Enters point editing of a part's vector layer, with that part as the main one; null leaves it.
 * @param {string | null} part
 */
export function editPoints(part) {
  const doc = state.document;
  const object = part && doc ? findObject(doc, part) : undefined;
  state.editing = object?.parent ?? null;
  state.points = [];
  if (object) setSelection([object.id]);
  changed();
}

/**
 * Picks points while editing; `main` becomes the selected part (its name shows in the options bar).
 * @param {string[]} keys "part:index" @param {string} [main]
 */
export function pickPoints(keys, main) {
  state.points = [...new Set(keys)];
  if (main) setSelection([main]);
  changed();
}

/**
 * The test pose the canvas shows, as animated values: while Manipulate Bones tries, else none (the setup).
 * @param {import('../core/document.js').Doc} doc
 */
export function testPose(doc) {
  if (state.tool !== 'manipulate' || !state.trying) return undefined;
  const values = turnValues(doc, state.turns) ?? {};
  for (const [id, { x, y, inside }] of Object.entries(state.places)) if (findObject(doc, id)?.parent === inside) values[id] = { ...values[id], x, y };
  return values;
}

/**
 * What the params' controls do in Puppet now: `blend` (nothing open, or Live: they blend their poses on top), `key`
 * (a puppet clip open: the clip's own keys show, and moving one keys it at the playhead) or `off` (a pose open: it
 * shows alone, so what is placed stays where it is put; moving a control closes it). Elsewhere, `off`.
 * @returns {'blend' | 'key' | 'off'}
 */
export function paramsMode() {
  if (state.mode !== 'puppet') return 'off';
  if (state.live || !state.clip) return 'blend';
  const clip = state.saved ? findObject(state.saved, state.clip) : undefined;
  return clip && isPuppet(clip) ? 'key' : 'off';
}

/** Playing, the seconds since the clip's start: the playhead's, and the rounds it went. */
let played = 0;

/** The moment the working document shows: Animate, the scene; Puppet, the clip (or none), with the params only when they blend. */
const moment = () => {
  if (state.live && state.saved) return liveMoment(liveLayer, state.saved);
  const mode = paramsMode();
  // Playing, the drawings the document has a second; still, the very moment of the playhead, where the keys are.
  const at = state.playing ? { t: played } : { t: state.time, exact: true };
  if (mode === 'blend') return { clip: state.clip, ...at, params: state.params };
  // A pose being edited shows alone: no param blends its poses in, not even at their rest.
  return { clip: state.clip, ...at, poses: mode === 'key' || state.mode !== 'puppet' };
};

/**
 * The value a param's control shows, which «+ Pose» and ◆ Key use too: with nothing open (or Live) its slider's; in
 * an open puppet clip, what the clip keys at the playhead (or the value being dragged); with a pose open, its rest.
 * @param {import('../core/document.js').DocObject} param
 */
export function shownParam(param) {
  const mode = paramsMode();
  if (mode === 'blend') return state.params[param.id] ?? restOf(param);
  if (mode === 'key') {
    if (state.scrub?.id === param.id) return state.scrub.value;
    if (state.saved) return paramsAt(state.saved, { clip: state.clip, t: state.time, exact: true })[param.id] ?? restOf(param);
  }
  return restOf(param);
}

/** The saved document, with a param being dragged in the open clip keyed at the playhead (not saved yet). @param {Doc} saved */
function scrubbed(saved) {
  const scrub = state.scrub;
  const clip = scrub && state.clip ? findObject(saved, state.clip) : undefined;
  if (!scrub || !clip) return saved;
  const tracks = withKeys(tracksOf(clip), state.time, paramEntries(scrub.id, scrub.value));
  return { ...saved, objects: saved.objects.map((o) => (o === clip ? { ...o, tracks } : o)) };
}

/**
 * The document the tools work on (see `state.document`): the saved one with its shared points resolved; in Animate
 * and Puppet, with the values the open clip and the params give at the playhead.
 * @returns {Doc | null}
 */
function workingDoc() {
  const saved = state.saved;
  if (!saved) return null;
  return resolveDoc(state.mode === 'design' ? saved : withValues(saved, evaluate(scrubbed(saved), moment())));
}


/**
 * The document as the canvas draws it, from one the tools see (state.document, or a drag's preview of it): in Design,
 * posed while Manipulate Bones tries; in Animate and Puppet, as the bones move what is bound to them.
 * @param {Doc} doc
 */
export function shownDoc(doc) {
  if (state.mode === 'design') return posedDoc(doc, testPose(doc));
  return state.saved ? skinned(state.saved, doc) : doc;
}

/** @type {WeakMap<Doc, { saved: Doc | null, seen: Doc }>} */
const seenDocs = new WeakMap();

/**
 * The working document (or a drag's preview of it) where it is seen: in Animate and Puppet, with what the bones move
 * where they take it. The Transform tools and point editing measure and paint on it, and give back what they change
 * with `unposedVertices` (skeleton.js). In Design, the same document.
 * @param {Doc} doc
 */
export function seenDoc(doc) {
  if (state.mode === 'design') return doc;
  const known = seenDocs.get(doc);
  if (known && known.saved === state.saved) return known.seen;
  const seen = resolveDoc(shownDoc(doc));
  seenDocs.set(doc, { saved: state.saved, seen });
  return seen;
}

/**
 * Moves the playhead without telling the panels (playing and scrubbing redraw only the canvas and the timeline).
 * @param {number} t @param {number} [since] playing: the seconds since the clip's start, with the rounds it went
 */
export function atTime(t, since = t) {
  // A drag of a param left without a key (let go where it began) ends when the playhead moves.
  state.scrub = null;
  state.time = Math.max(0, t);
  played = Math.max(0, since);
  state.document = workingDoc();
}

/**
 * Design, Animate or Puppet. Animate opens the first scene, or makes an empty one when there is none (as v1's and
 * Rive's «Timeline 1»), so there is always a timeline to animate on; Puppet starts with no clip open (the params'
 * blend) unless the open one is a puppet clip.
 * @param {Mode} mode
 */
export async function setMode(mode) {
  if (mode === state.mode) return;
  state.mode = mode;
  state.playing = false;
  // Out of Live as its Edit button does: the params are again as they were in Edit.
  if (state.live) setLive(false);
  state.scrub = null;
  // Animate and Puppet show what plays; editing points and the tools are Design's.
  state.editing = null;
  state.points = [];
  state.trying = false;
  if (!clipOfMode(state.clip, mode)) {
    state.clip = mode === 'animate' ? firstScene() : null;
    state.time = 0;
  }
  state.document = workingDoc();
  changed();
  const doc = state.document;
  if (mode === 'animate' && !state.clip && doc) {
    await newScene();
  }
}

/** Makes a puppet clip, or a pose, and opens it. @param {'puppet' | 'pose'} [usage] */
export async function newPuppetClip(usage = 'puppet') {
  const doc = state.document;
  if (!doc) return;
  const id = idFromName(usage === 'pose' ? 'pose_1' : 'clip_1', (x) => !!findObject(doc, x));
  await run([{ op: 'create', type: 'clip', id, props: { usage } }], { note: `New ${usage === 'pose' ? 'pose' : 'clip'} ${id}` });
  if (state.document && findObject(state.document, id)) openClip(id);
}

/** Makes an empty scene (5 s, as v1's and Rive's «Timeline 1») and opens it. */
export async function newScene() {
  const doc = state.document;
  if (!doc) return;
  const id = idFromName('scene_1', (x) => !!findObject(doc, x));
  await run([{ op: 'create', type: 'clip', id, props: { usage: 'scene', duration: 5 } }], { note: `New scene ${id}` });
  if (state.mode === 'animate' && clipOfMode(id, 'animate')) openClip(id);
}

/** Opens a clip in the timeline, at its start. @param {string | null} id */
export function openClip(id) {
  state.scrub = null;
  state.clip = id;
  // A pose opens at its end, where its keys go (time 0 is the setup).
  const clip = id && state.document ? findObject(state.document, id) : undefined;
  state.time = clip && isPose(clip) ? Number(clip.duration ?? 1) : 0;
  state.playing = false;
  state.document = workingDoc();
  changed();
}

/** Moves the playhead (seconds inside the open clip). @param {number} t */
export function setTime(t) {
  atTime(t);
  changed();
}

/**
 * A param's value from its slider (only in the view: never saved); undefined puts it back at its rest.
 * @param {string} id @param {import('../core/pose.js').Params[string] | undefined} value
 */
export function setParam(id, value) {
  if (state.live) {
    cutScript();
    setLiveParams(liveLayer, { [id]: value });
  }
  if (value === undefined) delete state.params[id];
  else state.params[id] = value;
  state.document = workingDoc();
  changed();
}

/**
 * A param's control dragged in an open puppet clip: the canvas shows it at the playhead. Let go (`done`), it is keyed
 * (one step to undo) when the clip already animates it; else it stays tried, picked, for ◆ Key.
 * @param {string} id @param {import('../core/pose.js').Params[string]} value @param {boolean} [done]
 */
export function scrubParam(id, value, done = false) {
  state.scrub = { id, value };
  state.document = workingDoc();
  if (!done) return changed();
  const clip = state.saved && state.clip ? findObject(state.saved, state.clip) : undefined;
  if (!clip) {
    state.scrub = null;
    return changed();
  }
  // A param the clip does not animate yet is only tried: it shows until the playhead moves, and ◆ Key keys it (it is
  // picked for that). Moving one the clip animates keys it, as dragging a bone does.
  if (!tracksOf(clip)[id]) {
    setSelection([id]);
    return changed();
  }
  state.scrub = null;
  const shown = value !== null && typeof value === 'object' ? `${value.x}, ${value.y}` : value;
  void run([{ op: 'set', target: clip.id, props: { tracks: withKeys(tracksOf(clip), state.time, paramEntries(id, value)) } }], {
    note: `Key ${clip.id} at ${Math.round(state.time * 100) / 100} s: ${id} ${shown}`,
  });
}

/** A param's drag in an open clip ends without a key (cancelled, or let go where it began). */
export function cancelScrub() {
  if (!state.scrub) return;
  state.scrub = null;
  state.document = workingDoc();
  changed();
}

/** The puppet clips ▶ Live plays (decision 16, src/core/live.js): the editor's own, never saved. */
let liveLayer = createLive();

/** @type {import('../core/perform.js').Acting | null} the script Live acts, or acted last (decision 21) */
let acting = null;

/** Its voice, when the character has one. @type {import('../runtime/speaker.js').Line | null} */
let line = null;

/** @type {import('../core/pose.js').Params} the params as they were in Edit, put back when Live ends */
let editParams = {};

/**
 * ▶ Live on or off (Puppet): trying the character, by hand or with a script. It plays clips over each other, so the open
 * clip closes; leaving it stops them and leaves the params as they were. Nothing plays by itself: a click or a mark
 * starts it.
 * @param {boolean} on
 */
export function setLive(on) {
  state.playing = false;
  state.scrub = null;
  stopTrying();
  endScript();
  if (on && !state.live) editParams = state.params;
  if (!on && state.live) state.params = Object.fromEntries(Object.entries(editParams).filter(([id]) => state.saved && findObject(state.saved, id)?.type === 'param'));
  state.live = on;
  // Now, so its first words come soon.
  const voice = on && state.saved ? voiceOf(state.saved) : null;
  if (voice) speaker.prepare(voice.kind).catch(() => {});
  liveLayer = createLive();
  setLiveParams(liveLayer, state.params);
  if (on) state.clip = null;
  state.document = workingDoc();
  changed();
}

/** The gestures that wait their turn in Live, in order. */
export const liveWaiting = () => (state.live ? waitingOf(liveLayer) : []);

/** Whether Live needs its frames: something moves, or its next drawing is to come. */
export const liveGoes = () => state.live && !!state.saved && (isBusy(liveLayer) || (drawingsOf(state.saved) > 0 && !liveLayer.drawn));

/** What plays in Live, bottom first: each clip's weight and progress (for its bar). */
export const livePlaying = () => (state.live && state.saved ? shownOf(liveLayer, state.saved) : []);

/**
 * A click on a clip in Live: one that goes on until it is stopped, stops (a hold ends its round first); anything else
 * plays, a gesture after the ones before it.
 * @param {string} id
 */
export function liveClick(id) {
  const doc = state.saved;
  const clip = doc ? findObject(doc, id) : undefined;
  if (!doc || !clip || !state.live) return;
  const on = livePlaying().some((s) => s.clip === id && !s.stopping) || liveWaiting().includes(id);
  cutScript();
  if (on && (clip.loop ?? 'once') !== 'once') stopLive(liveLayer, doc, id);
  else playLive(liveLayer, doc, id);
  state.document = workingDoc();
  changed();
}

/** «Stop all» in Live: every clip goes out with its fade, and the script ends. */
export function liveStopAll() {
  if (!state.saved) return;
  endScript();
  stopLive(liveLayer, state.saved);
  changed();
}

/**
 * Live acts a script, from how the character starts: what played by hand or in the script before is gone, so the same
 * text always gives the same. @param {string} text
 */
export function liveSay(text) {
  if (!state.live || !state.saved) return;
  dropScript();
  state.params = {};
  setLive(true);
  const voice = voiceOf(state.saved);
  acting = createActing({ led: voice !== null });
  line = voice && speaker.speak(acting, voice);
  say(acting, state.saved, text);
  finish(acting);
  changed();
}

/** The script stops where it is, its clips with it. */
export function liveHush() {
  cutScript();
  changed();
}

/**
 * Stops a script still going, and the clips it plays, for what is tried by hand instead: the two never mix. Its params
 * stay as they are. One that is over leaves what it left.
 */
function cutScript() {
  const doc = state.saved;
  if (!doc || !acting || isOver(acting)) return;
  endScript();
  stopLive(liveLayer, doc);
}

/** Ends the script Live acts, if any: no mouth stays open, on the canvas nor in the params' controls. */
function endScript() {
  line?.stop();
  if (state.live && acting && state.saved) {
    hush(liveLayer, state.saved);
    state.params = { ...liveLayer.params };
  }
  dropScript();
}

/** No script any more, nor its voice. */
function dropScript() {
  line?.stop();
  line = acting = null;
}

/** The script Live acts, or acted last, its voice, and whether it is over. */
export const liveScript = () => (state.live && acting ? { acting, line, over: isOver(acting) } : null);

/**
 * A frame of Live: the clips and the script move on by dt seconds. False when nothing will move any more.
 * @param {number} dt
 */
export function liveTick(dt) {
  if (!state.live || !state.saved) return false;
  const doc = state.saved;
  const speaking = !!acting && !isOver(acting);
  const shows = () => livePlaying().filter((s) => s.weight > 0).length;
  const [before, playing] = [shows(), liveLayer.playing.length];
  const gliding = Object.keys(liveLayer.glides).length > 0;
  if (speaking) line?.step(dt);
  const drawn = liveFrame(liveLayer, doc, dt, (seconds, ahead) => (acting && speaking ? act(acting, liveLayer, doc, seconds, ahead) : advanceLive(liveLayer, doc, seconds)));
  // The params' controls show what the script sets.
  if (speaking) state.params = { ...liveLayer.params };
  // Between two blinks nothing changes: nothing to draw. Nor between two drawings, but the panels go on.
  const moves = speaking || gliding || before || shows() || playing !== liveLayer.playing.length;
  if (drawn && (moves || drawingsOf(doc))) state.document = workingDoc();
  if (drawn || moves) for (const listener of frameListeners) listener(drawn);
  return isBusy(liveLayer) || (!!acting && !isOver(acting));
}

/** Every param back at its rest. */
export function resetParams() {
  cutScript();
  setLiveParams(liveLayer, Object.fromEntries(Object.keys(liveLayer.params).map((id) => [id, undefined])));
  state.params = {};
  state.document = workingDoc();
  changed();
}

/** Tells every panel that the state changed (for what changes outside the functions here, as playing). */
export const refresh = () => changed();

/** @param {string | null} id */
export function select(id) {
  setSelection(id ? [id] : []);
  changed();
}

/** @param {string[]} ids */
export function selectMany(ids) {
  setSelection(ids);
  changed();
}

/**
 * Shift+click: adds a part to the selection or takes it out. Only parts gather; a layer is always selected alone.
 * @param {string} id
 */
export function toggleSelect(id) {
  const doc = state.document;
  const isPartId = (/** @type {string} */ x) => {
    const object = doc ? findObject(doc, x) : undefined;
    const parent = object?.parent && doc ? findObject(doc, object.parent) : undefined;
    return parent?.type === 'vector';
  };
  if (!isPartId(id)) return select(id);
  const parts = state.selection.filter(isPartId);
  setSelection(parts.includes(id) ? parts.filter((x) => x !== id) : [...parts, id]);
  changed();
}

/** @param {Tool} tool */
export function setTool(tool) {
  state.tool = tool;
  if (!['select', 'move', 'scale', 'rotate'].includes(tool)) {
    state.editing = null;
    state.points = [];
  }
  changed();
}

/**
 * The vector layer the drawing tools draw into: the selected one, or the one of the selected part.
 * @returns {import('../core/document.js').DocObject | undefined}
 */
export function activeVector() {
  const doc = state.document;
  const selected = doc && state.selected ? findObject(doc, state.selected) : undefined;
  if (!doc || !selected) return undefined;
  if (selected.type === 'vector') return selected;
  const parent = selected.parent ? findObject(doc, selected.parent) : undefined;
  return parent?.type === 'vector' ? parent : undefined;
}

/**
 * The variants of switches the editor shows instead of their own: the ones that hold what is selected, so a picked
 * hidden variant can be seen and edited. Only the view: the document does not change.
 */
export function showingNow() {
  return state.document ? variantsHolding(state.document, state.selection) : {};
}

/** Whether an object is not drawn: it or a layer it is in is hidden, or is a variant its switch does not show. @param {string} id */
export function isHidden(id) {
  const doc = state.document;
  const object = doc ? findObject(doc, id) : undefined;
  return !!doc && !!object && !isDrawn(doc, object, showingNow());
}

/**
 * Whether a part can be reached with the Transform tools and in point editing: its layer and the layers above it
 * are shown. A hidden part of a shown layer is drawn as a ghost outline, so it can still be picked and edited.
 * @param {string} id
 */
export function inShownLayer(id) {
  const parent = state.document && findObject(state.document, id)?.parent;
  return !parent || !isHidden(parent);
}

/**
 * Tab / Shift+Tab: picks the next or previous part of the active layer (hidden ones too), wrapping around.
 * @param {boolean} back
 */
export function walkParts(back) {
  const doc = state.document;
  const layer = activeVector();
  if (!doc || !layer || isLocked(layer.id)) return false;
  const parts = doc.objects.filter((o) => o.parent === layer.id);
  if (!parts.length) return false;
  const at = parts.findIndex((p) => p.id === state.selected);
  const next = at < 0 ? (back ? parts[parts.length - 1] : parts[0]) : parts[(at + (back ? -1 : 1) + parts.length) % parts.length];
  if (state.editing) pickPoints(state.points, next.id);
  else select(next.id);
  return true;
}

/** Whether an object or one of its ancestors is locked. @param {string} id */
export function isLocked(id) {
  const doc = state.document;
  for (let object = doc ? findObject(doc, id) : undefined; object; object = object.parent ? findObject(doc, object.parent) : undefined) {
    if (object.locked === true) return true;
  }
  return false;
}

/** The selected parts (not layers), in drawing order. @returns {import('../core/document.js').DocObject[]} */
export function selectedParts() {
  const doc = state.document;
  if (!doc) return [];
  return doc.objects.filter((o) => {
    if (!state.selection.includes(o.id) || !o.parent) return false;
    return findObject(doc, o.parent)?.type === 'vector';
  });
}

const STYLE_KEY = 'aia.style';

/**
 * The style new shapes get from the drawing tools (Moho's auto fill and auto stroke): null turns it off. An open
 * line never gets a fill. Kept per person in this browser.
 * @type {{ fill: string | null, stroke: string | null, strokeWidth: number, fillOpacity: number, strokeOpacity: number }}
 */
export const drawStyle = (() => {
  const fallback = { fill: '#c8c2d4', stroke: '#2b2926', strokeWidth: 2, fillOpacity: 1, strokeOpacity: 1 };
  try {
    return { ...fallback, ...JSON.parse(localStorage.getItem(STYLE_KEY) ?? '{}') };
  } catch {
    return fallback;
  }
})();

/** @param {Partial<typeof drawStyle>} changes */
export function setDrawStyle(changes) {
  Object.assign(drawStyle, changes);
  try {
    localStorage.setItem(STYLE_KEY, JSON.stringify(drawStyle));
  } catch {}
  changed();
}

/** Whether the tool draws new shapes. @param {Tool} tool */
export const isDrawTool = (tool) => tool === 'pen' || tool === 'rect' || tool === 'ellipse';

const SHAPE_STYLE_KEY = 'aia.shapeStyle';

/**
 * The style the Create Shape tool gives the shapes it creates, kept apart from the drawing tools' (such a
 * shape usually has no stroke: the lines around it have theirs). Kept per person in this browser.
 * @type {typeof drawStyle}
 */
export const shapeStyle = (() => {
  const fallback = { fill: '#c8c2d4', stroke: null, strokeWidth: 2, fillOpacity: 1, strokeOpacity: 1 };
  try {
    // aia.fillStyle: where it was kept while the tool was called Fill & Stroke.
    return { ...fallback, ...JSON.parse(localStorage.getItem(SHAPE_STYLE_KEY) ?? localStorage.getItem('aia.fillStyle') ?? '{}') };
  } catch {
    return fallback;
  }
})();

/** @param {Partial<typeof shapeStyle>} changes */
export function setShapeStyle(changes) {
  Object.assign(shapeStyle, changes);
  try {
    localStorage.setItem(SHAPE_STYLE_KEY, JSON.stringify(shapeStyle));
  } catch {}
  changed();
}

/** Auto weld (point editing): an open end dropped on another open end welds them. Kept per person in this browser. */
export const autoWeld = { on: (() => { try { return localStorage.getItem('aia.autoWeld') !== 'off'; } catch { return true; } })() };

/** The Pen's Sharp corners: new points are corners instead of smooth curves. Kept per person in this browser. */
export const penOptions = { sharp: (() => { try { return localStorage.getItem('aia.penSharp') === 'on'; } catch { return false; } })() };

export function toggleSharpCorners() {
  penOptions.sharp = !penOptions.sharp;
  try {
    localStorage.setItem('aia.penSharp', penOptions.sharp ? 'on' : 'off');
  } catch {}
  changed();
}

/**
 * Point editing's Add point, as Moho's Add Point: while it is on, a click on a line adds a point there; while it is
 * off, a click on a line or inside a shape picks all its points. Off when the editor starts.
 */
export const addPoint = { on: false };

export function toggleAddPoint() {
  addPoint.on = !addPoint.on;
  changed();
}

export function toggleAutoWeld() {
  autoWeld.on = !autoWeld.on;
  try {
    localStorage.setItem('aia.autoWeld', autoWeld.on ? 'on' : 'off');
  } catch {}
  changed();
}
