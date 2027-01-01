// What every group of `aia` commands shares: the errors, reading a command line, the answers, and the helpers
// that work on the store (a context made once per interpreter).

import { findObject } from '../../src/core/document.js';
import { apply, applyVector, around, IDENTITY, multiply, originOf, rotate, round2, roundVertex, scale, shapePoint, transformPart, translate, verticesOf } from '../../src/core/geometry.js';
import { holdsLayers, invert, isLayer, layerThrough, transformOf, transformProps, worldOf } from '../../src/core/transform.js';
import { partsToMove } from '../../src/core/shapes.js';
import { pointsNamed, resolveDoc } from '../../src/core/points.js';
import { shapeOf } from '../../src/core/masks.js';
import { measure, unionBox } from '../../src/core/measure.js';
import { variantOf } from '../../src/core/switches.js';
import { takenBy } from '../../src/core/operations.js';

/**
 * @typedef {import('../../src/core/operations.js').Operation} Operation
 * @typedef {import('../../src/core/geometry.js').Matrix} Matrix
 * @typedef {{ ok: boolean, text: string, notes?: string[], image?: Buffer, name?: string, file?: { name: string, data: string | Buffer }, files?: { name: string, data: string | Uint8Array }[] }} Result
 *   notes: what in the answer needs a look (something lost, not shown…): with many commands in one call, only this is said
 *   files: several files that go together, under these names (one names another)
 *   image: a PNG to look at; file: something to save (the CLI writes it, the MCP returns it)
 * @typedef {{ positional: string[], flags: Record<string, string | true> }} Args
 * @typedef {{ usage: string, summary: string, details?: string, words?: number, checksFlags?: boolean, run: (args: Args) => Promise<Result> }} Command
 *   usage: names every flag it takes (another one is refused); words: how many words it takes at most;
 *   checksFlags: it refuses the wrong ones itself
 * @typedef {ReturnType<typeof createContext>} Context the helpers the commands share
 */

export class AiaError extends Error {}

/** Flags whose value may be left out (--grid or --grid 50): they take the next word only when it is a number. */
const OPTIONAL_NUMBER_FLAGS = new Set(['grid']);

/** Flags whose value may be left out (aia clip … --pose, or aia key … --pose <clip>): they take the next word unless it is a flag. */
const OPTIONAL_WORD_FLAGS = new Set(['pose']);

const BOOLEAN_FLAGS = new Set(['yes', 'all', 'join', 'long', 'off', 'none', 'add', 'remove', 'delete', 'resolved', 'apply', 'skip', 'labels', 'up', 'down', 'top', 'bottom', 'hide', 'show', 'context', 'first', 'near', 'root', 'flip', 'no-flip', 'bones', 'stretch', 'scene', 'puppet', 'setup', 'pad', 'lipsync', 'enum', 'redraw', 'silhouette', 'ears']);

/**
 * Splits one command line as a shell would (quotes group words), except that an unquoted [ or { starts a JSON value
 * that takes the rest of the line, so a batch needs no quoting: `ops face [{"op":"delete","target":"x"}]`.
 * A leading "aia" is dropped.
 * @param {string} line
 */
export function tokenize(line) {
  /** @type {string[]} */
  const tokens = [];
  let i = 0;
  while (i < line.length) {
    while (i < line.length && /\s/.test(line[i])) i++;
    if (i >= line.length) break;
    const c = line[i];
    if (c === '[' || c === '{') {
      tokens.push(line.slice(i).trim());
      break;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let out = '';
      while (j < line.length && line[j] !== c) {
        if (c === '"' && line[j] === '\\' && j + 1 < line.length) {
          out += line[j + 1];
          j += 2;
          continue;
        }
        out += line[j++];
      }
      if (j >= line.length) throw new AiaError(`A ${c} quote is not closed`);
      tokens.push(out);
      i = j + 1;
      continue;
    }
    let j = i;
    while (j < line.length && !/\s/.test(line[j])) j++;
    tokens.push(line.slice(i, j));
    i = j;
  }
  if (tokens[0] === 'aia') tokens.shift();
  return tokens;
}

/** @param {string[]} words @returns {Args} */
export function parseArgs(words) {
  /** @type {Args} */
  const args = { positional: [], flags: {} };
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word.startsWith('--') && word.length > 2) {
      const name = word.slice(2);
      if (BOOLEAN_FLAGS.has(name)) args.flags[name] = true;
      else if (OPTIONAL_NUMBER_FLAGS.has(name)) args.flags[name] = i + 1 < words.length && /^-?[\d.]+$/.test(words[i + 1]) ? words[++i] : true;
      else if (OPTIONAL_WORD_FLAGS.has(name)) args.flags[name] = i + 1 < words.length && !words[i + 1].startsWith('--') ? words[++i] : true;
      else {
        if (i + 1 >= words.length) throw new AiaError(`--${name} needs a value`);
        args.flags[name] = words[++i];
      }
    } else args.positional.push(word);
  }
  return args;
}

/** Whose the changes of every command are. */
export const ORIGIN = 'ai';

/** @param {string} text @param {(string | false | '')[]} [notes] @returns {Result} */
export const ok = (text, notes = []) => {
  const kept = /** @type {string[]} */ (notes.filter(Boolean)).map((note) => note.trim());
  return { ok: true, text, ...(kept.length ? { notes: kept } : {}) };
};

/** Whether two versions of a document say the same. @param {import('../../src/core/document.js').Doc} a @param {import('../../src/core/document.js').Doc} b */
export const sameDocument = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** A number as the answers say it, to a thousandth. @param {number} n */
export const short = (n) => String(Math.round(n * 1000) / 1000 || 0);

/** A value as the answers say it: a number, none, a pad's x,y or a word. @param {unknown} v */
export const said = (v) =>
  typeof v === 'number' ? short(v) : v === null ? 'none' : typeof v === 'object' ? `${short(Number(/** @type {any} */ (v).x))},${short(Number(/** @type {any} */ (v).y))}` : String(v);

/** A time in seconds from a flag. @param {string | true | undefined} value @param {string} flag */
export function timeFlag(value, flag) {
  const n = Number(value);
  if (typeof value !== 'string' || value.trim() === '' || !Number.isFinite(n) || n < 0) throw new AiaError(`${flag} is a time in seconds, 0 or more (for example ${flag} 0.5)`);
  return n;
}

/** @param {number} n */
const tenth = (n) => Math.round(n * 10) / 10 || 0;

/**
 * One object's place on the artboard, as --box takes it: "head: box 250,120,300,360 · center 400,300".
 * @param {import('../../src/core/measure.js').Measure} m
 */
export function boxLine(m) {
  if (!m.box || !m.center) return `${m.id}: draws nothing`;
  const { x, y, width, height } = m.box;
  return `${m.id}: box ${tenth(x)},${tenth(y)},${tenth(width)},${tenth(height)} · center ${tenth(m.center.x)},${tenth(m.center.y)}${hiddenText(m)}`;
}

/**
 * What being in a mask does to a new layer, for the answer that made it: '' when it is not in one.
 * @param {import('../../src/core/document.js').Doc} doc @param {string | null} into @param {string} layer
 */
export function maskText(doc, into, layer) {
  const mask = into ? findObject(doc, into) : undefined;
  if (mask?.type !== 'mask') return '';
  const shape = shapeOf(doc, mask)?.id;
  return shape === layer ? `\n${layer} is the shape of the mask ${into}: the layers put over it show only inside it.` : `\n${layer} shows only inside ${shape}, the shape of the mask ${into}.`;
}

/** Why an object is not drawn or is cut, for its line. @param {import('../../src/core/measure.js').Measure} m */
function hiddenText(m) {
  if (m.shown && m.cutBy) {
    if (!m.seen) return ` (nothing of it shows: outside the shape of the mask ${m.cutBy})`;
    return ` (cut by the mask ${m.cutBy}: what shows is within ${[m.seen.x, m.seen.y, m.seen.width, m.seen.height].map(tenth).join(',')})`;
  }
  if (m.shown) return '';
  return m.hiddenBy ? ` (hidden: ${m.hiddenBy} shows another layer; aia switch)` : ' (hidden)';
}

/**
 * Where some objects are now, on the artboard, a line each: what the commands that draw or move answer, so the AI
 * reads the result without measuring it again.
 * @param {import('../../src/core/document.js').Doc} doc @param {string[]} ids
 */
export const placedText = (doc, ids) => ['On the artboard:', ...measure(doc, ids).map((m) => `  ${boxLine(m)}`)].join('\n');

const LINE = 100;

/**
 * JSON with each small object or list on one line (a vertex is one line, not seven), so a document reads short.
 * @param {unknown} value @param {string} [indent]
 * @returns {string}
 */
export function compactJson(value, indent = '') {
  const flat = JSON.stringify(value);
  if (value === null || typeof value !== 'object' || flat.length + indent.length <= LINE) return flat;
  const inner = `${indent}  `;
  if (Array.isArray(value)) return `[\n${value.map((v) => inner + compactJson(v, inner)).join(',\n')}\n${indent}]`;
  const entries = Object.entries(value).map(([k, v]) => `${inner}${JSON.stringify(k)}: ${compactJson(v, inner)}`);
  return `{\n${entries.join(',\n')}\n${indent}}`;
}

/**
 * Each object's place among its siblings ("parent index"), to tell a reordered object.
 * @param {import('../../src/core/document.js').Doc} doc @returns {Map<string, string>}
 */
function places(doc) {
  /** @type {Map<string | null, number>} */
  const counts = new Map();
  /** @type {Map<string, string>} */
  const place = new Map();
  for (const o of doc.objects) {
    const n = counts.get(o.parent) ?? 0;
    counts.set(o.parent, n + 1);
    place.set(o.id, `${o.parent} ${n}`);
  }
  return place;
}

/**
 * What a batch changed, in a line: created, renamed, changed, moved in the order, deleted ids. A renamed object (and
 * the shapes renamed with it) is said as renamed, not as gone and created.
 * @param {import('../../src/core/document.js').Doc} before @param {import('../../src/core/document.js').Doc} after
 * @param {Operation[]} [ops] the batch, for its renames
 * @param {(names: string[]) => string} [listed] how the ids are said
 */
export function changes(before, after, ops = [], listed = (names) => names.join(', ')) {
  const was = new Map(before.objects.map((o) => [o.id, JSON.stringify(o)]));
  const now = new Set(after.objects.map((o) => o.id));
  let created = after.objects.filter((o) => !was.has(o.id)).map((o) => o.id);
  let deleted = before.objects.filter((o) => !now.has(o.id)).map((o) => o.id);
  /** @type {string[]} */
  const renamed = [];
  for (const op of ops) {
    if (op.op !== 'rename' || typeof op.target !== 'string' || typeof op.id !== 'string') continue;
    const [from, to] = [op.target, op.id];
    // The object itself, and what was renamed with it (head_fill → face_fill).
    const olds = deleted.filter((d) => d === from || d.startsWith(`${from}_`)).sort((a, b) => Number(b === from) - Number(a === from));
    for (const old of olds) {
      const next = to + old.slice(from.length);
      if (!created.includes(next)) continue;
      renamed.push(`${old} → ${next}`);
      deleted = deleted.filter((d) => d !== old);
      created = created.filter((c) => c !== next);
    }
  }
  const changed = after.objects.filter((o) => was.has(o.id) && was.get(o.id) !== JSON.stringify(o)).map((o) => o.id);
  const placeBefore = places(before);
  const placeAfter = places(after);
  // What the batch moved, not the siblings that shifted a place because of it.
  const movedIds = new Set(ops.filter((op) => op.op === 'move').map((op) => String(op.target)));
  const moved = after.objects
    .filter((o) => movedIds.has(o.id) && was.has(o.id) && !changed.includes(o.id) && placeBefore.get(o.id) !== placeAfter.get(o.id))
    .map((o) => o.id);
  const metaChanged = JSON.stringify(before.meta) !== JSON.stringify(after.meta) ? ['meta'] : [];
  const parts = [
    created.length ? `created: ${listed(created)}` : '',
    renamed.length ? `renamed: ${listed(renamed)}` : '',
    [...metaChanged, ...changed].length ? `changed: ${listed([...metaChanged, ...changed])}` : '',
    moved.length ? `moved in the order: ${listed(moved)}` : '',
    deleted.length ? `gone: ${listed(deleted)}` : '',
  ].filter(Boolean);
  return parts.length ? `${parts.join('; ')}.` : 'Nothing changed.';
}

/**
 * The helpers the commands share, on one store.
 * @param {{ store: ReturnType<typeof import('../store.js').createStore>, schema: import('../../src/core/schema.js').Schema }} options
 */
export function createContext({ store, schema }) {

  /** @param {Args} args @param {number} index @param {string} what */
  const need = (args, index, what) => {
    const value = args.positional[index];
    if (!value) throw new AiaError(`Missing ${what}`);
    return value;
  };

  /** @param {Args} args @param {string} name */
  const number = (args, name) => {
    const value = args.flags[name];
    if (value === undefined) return undefined;
    const n = Number(value);
    if (typeof value !== 'string' || !Number.isFinite(n) || n <= 0) throw new AiaError(`--${name} must be a positive number`);
    return n;
  };

  /** The document with shared points resolved (where each shared vertex is). @param {string} id */
  const resolved = async (id) => resolveDoc((await store.get(id, ORIGIN)).document);

  /** Points by name, each a vertex of its own (a shared vertex is itself, not the point it shares). @param {any} doc @param {string[]} names */
  const points = (doc, names) => {
    try {
      return pointsNamed(doc, names, { own: true });
    } catch (e) {
      throw new AiaError(e.message);
    }
  };

  /** One point by name (part.point or part.index, not a group). @param {any} doc @param {string} name */
  const onePoint = (doc, name) => {
    const found = points(doc, [name]);
    if (found.length !== 1) throw new AiaError(`"${name}" is ${found.length} points (a group?): name one point, part.point or part.index`);
    return found[0];
  };

  /** Runs a weld function and turns its WeldError into an answer. @template T @param {() => T} task @returns {T} */
  const welding = (task) => {
    try {
      return task();
    } catch (e) {
      throw new AiaError(e.message);
    }
  };

  /**
   * From the artboard's coordinates to the ones an object's vertices are in (a part's: its layer's; a layer's own).
   * Every place a command takes is on the artboard, as every place it says.
   * @param {any} doc @param {string | null} at the object, or null for the root @returns {Matrix}
   */
  const inside = (doc, at) => {
    const m = worldOf(doc, at);
    if (Math.abs(m[0] * m[3] - m[1] * m[2]) < 1e-9) {
      const object = findObject(doc, at);
      throw new AiaError(`${object?.type === 'path' ? object.parent : at} is scaled to nothing, or a layer it is in is: give it a size first (aia ops, scaleX and scaleY)`);
    }
    return m.every((v, i) => v === IDENTITY[i]) ? IDENTITY : invert(m);
  };

  /** --move, --rotate and --scale. @param {Args} args */
  const motion = (args) => {
    const move = pair(args, 'move') ?? { x: 0, y: 0 };
    const degrees = args.flags.rotate === undefined ? 0 : Number(args.flags.rotate);
    if (!Number.isFinite(degrees)) throw new AiaError('--rotate must be a number of degrees');
    const scaleText = args.flags.scale;
    const [sx, sy = sx] = typeof scaleText === 'string' ? scaleText.split(',').map(Number) : [1, 1];
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !sx || !sy) throw new AiaError('--scale must be a number (or sx,sy), not 0');
    return { move, degrees, sx, sy, turns: degrees !== 0 || sx !== 1 || sy !== 1 };
  };

  /**
   * Layers and parts, of any layers, moved, turned and scaled together as one piece on the artboard.
   * @param {Args} args @param {string} id @param {any} doc @param {string[]} names
   */
  const transformTogether = async (args, id, doc, names) => {
    const { move, degrees, sx, sy, turns } = motion(args);
    if (!turns && !move.x && !move.y) throw new AiaError('Say what to do: --move dx,dy, --rotate deg or --scale s');
    if (!turns && args.flags.around !== undefined) throw new AiaError('--around is the point to turn or scale around: it goes with --rotate or --scale');
    const objects = [...new Set(names)].map((n) => {
      const object = findObject(doc, n);
      if (!object) throw new AiaError(`${id} has no object "${n}"`);
      if (object.type !== 'path' && !isLayer(object)) throw new AiaError(`${n} is a ${object.type}: only layers and parts transform${object.type === 'bone' ? ' (aia bone moves bones)' : ''}`);
      return object;
    });
    // What is inside a layer also named goes with it, once.
    const chosen = new Set(objects.map((o) => o.id));
    /** @param {any} o @returns {boolean} */
    const carried = (o) => !!o.parent && (chosen.has(o.parent) || carried(findObject(doc, o.parent)));
    const alone = objects.filter((o) => !carried(o));
    const box = unionBox(measure(doc, alone.map((o) => o.id)).map((m) => m.box));
    const origin = alone.length === 1 && alone[0].type === 'path' ? originOf(alone[0]) : null;
    const center = origin ? apply(worldOf(doc, alone[0].id), origin) : box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : { x: 0, y: 0 };
    const pivot = pair(args, 'around') ?? center;
    const m = multiply(translate(move.x, move.y), around(pivot, multiply(rotate(degrees), scale(sx, sy))));
    // A fill moves the lines it follows; the ones in a layer that already goes along stay in their place in it.
    const parts = partsToMove(doc, alone.filter((o) => o.type === 'path')).filter((part) => !carried(part));
    /** @type {import('../../src/core/operations.js').Operation[]} */
    const ops = parts.map((part) => ({ op: 'set', target: part.id, props: transformPart(part, multiply(inside(doc, part.id), multiply(m, worldOf(doc, part.id)))) }));
    for (const layer of alone) {
      if (layer.type === 'path') continue;
      let next;
      if (turns) {
        inside(doc, layer.parent);
        const { transform, whole } = layerThrough(doc, layer, m);
        if (!whole && sx === sy) throw new AiaError(`${layer.id} is in a group scaled unevenly, so turning it with others would skew it, and a layer has no skew: turn it alone, or the whole group`);
        if (!whole) throw new AiaError(`${layer.id} is turned, so scaling it unevenly with others would skew it, and a layer has no skew: scale it alone, or with one number for both sides`);
        next = transform;
      } else {
        const t = transformOf(layer);
        const by = applyVector(inside(doc, layer.parent), move);
        next = { ...t, x: round2(t.x + by.x), y: round2(t.y + by.y) };
      }
      ops.push({ op: 'set', target: layer.id, props: transformProps(doc, layer, next) });
    }
    const { document: after } = await store.apply(id, ops, { origin: ORIGIN, note: `Transform ${names.join(', ')}` });
    return ok(`Transformed ${names.join(', ')}${turns ? ` around ${round(pivot.x)}, ${round(pivot.y)}` : ''}.\n${placedText(after, names)}`);
  };

  /** @param {number} n */
  const round = (n) => Math.round(n * 100) / 100;

  /** --box x,y,w,h. @param {Args} args */
  const boxFlag = (args) => {
    const value = args.flags.box;
    const n = typeof value === 'string' ? value.split(',').map((v) => Number(v.trim())) : [];
    if (n.length !== 4 || n.some((v) => !Number.isFinite(v)) || n[2] <= 0 || n[3] <= 0) {
      throw new AiaError('--box must be x,y,width,height (for example 100,80,200,150)');
    }
    return { x: n[0], y: n[1], width: n[2], height: n[3] };
  };

  /** --id: what a new shape's parts are named after (name_fill, name_stroke), instead of its main line. @param {Args} args */
  const shapeName = (args) => {
    const name = args.flags.id;
    if (name === undefined) return undefined;
    if (typeof name !== 'string' || !/^[a-z][a-z0-9_]*$/.test(name)) throw new AiaError('--id is a name: lowercase letters, digits and _, starting with a letter');
    return name;
  };

  /** What a new shape is, for the answer. @param {string[]} ids */
  const madeShape = (ids) => `Made ${ids.join(' and ')}${ids.length > 1 ? ' (its fill and its stroke, each with its own place in the order)' : ''}.`;

  /**
   * --fill, --stroke (a color or none), --stroke-width, --fill-opacity, --stroke-opacity (0 to 1), --stroke-cap and
   * --stroke-join, as part props.
   * @param {Args} args
   */
  const styleFlags = (args) => {
    /** @type {Record<string, unknown>} */
    const props = {};
    for (const key of ['fill', 'stroke']) {
      const value = args.flags[key];
      if (typeof value === 'string') props[key] = value === 'none' ? null : value;
    }
    const width = args.flags['stroke-width'];
    if (width !== undefined) {
      const n = Number(width);
      if (!Number.isFinite(n) || n < 0) throw new AiaError('--stroke-width must be a number, 0 or more');
      props.strokeWidth = n;
    }
    for (const [flag, key] of [['fill-opacity', 'fillOpacity'], ['stroke-opacity', 'strokeOpacity']]) {
      if (args.flags[flag] === undefined) continue;
      const n = Number(args.flags[flag]);
      if (!Number.isFinite(n) || n < 0 || n > 1) throw new AiaError(`--${flag} must be a number from 0 to 1`);
      props[key] = n;
    }
    for (const [flag, key] of [['stroke-cap', 'strokeCap'], ['stroke-join', 'strokeJoin']]) {
      const value = args.flags[flag];
      if (value === undefined) continue;
      const values = /** @type {string[]} */ (schema.get('part')?.properties[key]?.values ?? []);
      if (typeof value !== 'string' || !values.includes(value)) throw new AiaError(`--${flag} is one of: ${values.join(', ')}`);
      props[key] = value;
    }
    return props;
  };

  /** --names: the names of a new outline's points, in order ('' = none). @param {Args} args @param {number} count */
  const namesFor = (args, count) => {
    const names = typeof args.flags.names === 'string' ? args.flags.names.split(',').map((n) => n.trim()) : [];
    if (names.length > count) throw new AiaError(`--names has ${names.length} names for ${count} points`);
    return names;
  };

  /**
   * Draws a shape's vertices as a new part of a vector layer (made if there is none: on top of the root, or with --in
   * of a group, a switch or a mask).
   * @param {Args} args @param {string} id @param {import('../../src/core/geometry.js').Vertex[]} vertices @param {string} kind
   * @param {{ props?: Record<string, unknown>, taken?: string }} [options] props: the part's, besides its
   *   vertices and style; taken: what else to do when the id is a part of that layer
   */
  const drawShape = async (args, id, vertices, kind, { props = {}, taken: orElse = '' } = {}) => {
    const layer = need(args, 1, 'the vector layer');
    const partId = need(args, 2, 'the new part’s id');
    const doc = (await store.get(id, ORIGIN)).document;
    const holder = findObject(doc, layer);
    if (holder && holder.type !== 'vector') {
      const inside = holdsLayers(holder) ? `; to draw in a new layer inside it: aia ${kind === 'rectangle' ? 'rect' : kind} ${id} <new layer> ${partId} --in ${layer} …` : '';
      throw new AiaError(`${layer} is a ${holder.type} layer: shapes go into a vector layer${inside}`);
    }
    const into = args.flags.in;
    if (into !== undefined) {
      const box = typeof into === 'string' ? findObject(doc, into) : undefined;
      if (!holdsLayers(box)) throw new AiaError(`--in names a group, switch, mask or bone layer, and ${id} has none called "${into}"`);
      if (holder && holder.parent !== into) throw new AiaError(`${layer} already is a layer, in ${holder.parent ?? 'the root'}: --in only says where a new layer goes`);
    }
    // Layers and parts share one set of ids: say it here, not as a failed operation the AI never wrote.
    if (partId === layer) throw new AiaError(`the part cannot be called ${layer} like its layer (layers and parts share one set of ids): name it, for example, ${partId}_shape`);
    const taken = findObject(doc, partId);
    if (taken) throw new AiaError(`"${partId}" is already ${taken.type === 'path' ? `a part in ${taken.parent}` : takenBy(taken)} (layers, parts and bones share one set of ids): pick another name${taken.type === 'path' && taken.parent === layer ? orElse : ''}`);
    const names = namesFor(args, vertices.length);
    const placed = transformPart({ id: partId, type: 'path', parent: layer, ...props, vertices }, inside(doc, holder ? layer : typeof into === 'string' ? into : null));
    const shaped = placed.vertices.map((v, i) => roundVertex(names[i] ? { ...v, name: names[i] } : v));
    /** @type {import('../../src/core/operations.js').Operation[]} */
    const ops = [
      ...(holder ? [] : [{ op: 'create', type: 'vector', id: layer, ...(typeof into === 'string' ? { parent: into } : {}) }]),
      { op: 'create', type: 'path', id: partId, parent: layer, props: { ...props, vertices: shaped, ...('holes' in placed ? { holes: placed.holes } : {}), ...styleFlags(args) } },
    ];
    const { document: after } = await store.apply(id, ops, { origin: ORIGIN, note: `Draw ${kind} ${partId}` });
    const named = names.filter(Boolean).length ? `, named ${names.filter(Boolean).map((n) => `${partId}.${n}`).join(', ')}` : '';
    // A new layer in a switch is one more of its layers: say which one it shows.
    const sw = typeof into === 'string' && !holder ? findObject(after, into) : undefined;
    const shows = sw?.type === 'switch' ? variantOf(after, sw) : null;
    const variant = sw?.type === 'switch' && shows !== layer ? `\n${into} shows ${shows}, not ${layer}: aia switch ${id} ${into} ${layer} to show it.` : '';
    const masked = holder ? '' : maskText(after, typeof into === 'string' ? into : null, layer);
    return ok(`Drew the ${kind} ${partId} in ${layer}${holder ? '' : ` (a new layer${typeof into === 'string' ? ` in ${into}` : ''})`}: ${shaped.length} points${named}.\n${placedText(after, [partId])}${variant}${masked}`, [variant, masked]);
  };

  /** curve / corner: reshapes points as point editing does. @param {Args} args @param {boolean} corner */
  const shapeCommand = async (args, corner) => {
    const id = need(args, 0, 'the document id');
    const doc = await resolved(id);
    const names = args.positional.slice(1);
    if (!names.length) throw new AiaError(`Missing the points to make ${corner ? 'corners' : 'curves'}`);
    /** @type {Map<string, import('../../src/core/geometry.js').Vertex[]>} */
    const changes = new Map();
    for (const at of points(doc, names)) {
      const part = /** @type {any} */ (findObject(doc, at.part));
      const vertices = changes.get(at.part) ?? verticesOf(part).map((v) => ({ ...v }));
      shapePoint(vertices, at.index, part.closed !== false, corner);
      changes.set(at.part, vertices);
    }
    const ops = [...changes].map(([target, vertices]) => ({ op: 'set', target, props: { vertices: vertices.map(roundVertex) } }));
    await store.apply(id, ops, { origin: ORIGIN, note: `${corner ? 'Corner' : 'Curve'} at ${names.join(', ')}` });
    return ok(`${names.join(', ')}: ${corner ? 'corners' : 'smooth curves'} now.`);
  };

  /** A flag with two numbers, "10,-5". @param {Args} args @param {string} name */
  const pair = (args, name) => {
    const value = args.flags[name];
    if (value === undefined) return undefined;
    const [x, y, ...rest] = String(value).split(',').map((s) => Number(s.trim()));
    if (rest.length || !Number.isFinite(x) || !Number.isFinite(y)) throw new AiaError(`--${name} must be two numbers: x,y (for example 10,-5)`);
    return { x, y };
  };


  return { store, schema, ORIGIN, need, number, resolved, points, onePoint, welding, inside, motion, transformTogether, round, boxFlag, shapeName, madeShape, styleFlags, drawShape, namesFor, shapeCommand, pair };
}
