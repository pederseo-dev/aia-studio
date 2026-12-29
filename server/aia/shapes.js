// The `aia` commands of one topic. Shapes: rectangles, ellipses and free paths, copies, Create Shape (shape, fill, crossings),
// what is at a place, style, order and transform.

import { childrenOf, findObject } from '../../src/core/document.js';
import { around, bounds, ellipsePoints, ellipseVertices, IDENTITY, multiply, originOf, rectVertices, rotate, scale, transformPart, translate } from '../../src/core/geometry.js';
import { copyLayerOps, copyOps } from '../../src/core/copy.js';
import { ORDER_MOVES, orderOps } from '../../src/core/order.js';
import { fillOps, nodeKeys, shapeFromPointsOps } from '../../src/core/fill.js';
import { elementOf, partsToMove } from '../../src/core/shapes.js';
import { PathDataError, partFromPath, partFromPoints } from '../../src/core/pathData.js';
import { alsoLost, hangsFrom, redrawError, redrawn } from '../../src/core/redraw.js';
import { partsAt } from '../../src/core/pick.js';
import { crossingsOf, weldCrossingOps } from '../../src/core/crossings.js';
import { applyTransformOps, isLayer as isLayerObject, transformOf, transformProps } from '../../src/core/transform.js';
import { followedLines, resolveDoc, settleOps } from '../../src/core/points.js';
import { applyOps, takenBy } from '../../src/core/operations.js';
import { AiaError, ok, placedText, short } from './common.js';
import { variantOf } from '../../src/core/switches.js';

/**
 * @typedef {import('./common.js').Command} Command
 * @typedef {import('./common.js').Context} Context
 * @typedef {import('../../src/core/operations.js').Operation} Operation
 */

const WHERE = { up: 'up one place', down: 'down one place', top: 'to the top', bottom: 'to the bottom' };
/** How near a stroke a place counts for aia at, in artboard units besides half its width. */
const AT_REACH = 2;
/** What `aia shape` and `aia fill` make, for their help. */
const SHAPE_PARTS =
  'A shape is made of two\n' +
  'parts that follow those lines (bend a line and they bend with it), just under the lowest of them: <line>_fill (only\n' +
  'the fill) and <line>_stroke (only the stroke; none without --stroke), named after the line it goes along most, or\n' +
  '--id name (name_fill, name_stroke). Each has its own place in the order (aia order). Shapes add up, as in Moho: a\n' +
  'second one on the same gap is <line>_fill_2; change its colors with a set op (aia ops). Renaming the line renames\n' +
  'its shapes. Example: aia fill face ink --at 120,80 --fill #f0c040 --stroke #8a5a3c';

/** @param {Context} ctx @returns {Record<string, Command>} */
export function shapesCommands(ctx) {
  const { store, schema, ORIGIN, need, number, resolved, points, transformParts, round, boxFlag, shapeName, madeShape, styleFlags, drawShape, namesFor, pair } = ctx;

  /**
   * `aia copy` of a layer: a copy of it, whole, right above it.
   * @param {import('./common.js').Args} args @param {string} id @param {import('../../src/core/document.js').Doc} doc
   * @param {import('../../src/core/document.js').DocObject} layer
   */
  const copyLayer = async (args, id, doc, layer) => {
    for (const flag of ['to', 'move', 'mirror']) {
      if (args.flags[flag] !== undefined) throw new AiaError(`--${flag} copies parts; a layer is copied in place (then aia transform moves it)`);
    }
    const name = args.flags.id === undefined ? undefined : String(args.flags.id);
    if (name !== undefined) {
      if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new AiaError(`--id "${name}" is not a name: lowercase letters, digits and _, starting with a letter`);
      const taken = findObject(doc, name);
      if (taken) throw new AiaError(`"${name}" is already ${taken.type === 'path' ? `a part in ${taken.parent}` : takenBy(taken)} (layers, parts and bones share one set of ids): pick another name`);
    }
    const { ops, id: copy, ids } = copyLayerOps(doc, layer, name);
    const { document: after } = await store.apply(id, ops, { origin: ORIGIN, note: `Copy ${layer.id}` });
    const inside = [...ids.entries()].filter(([from]) => from !== layer.id).map(([from, to]) => `${from} → ${to}`);
    const holder = layer.parent ? findObject(after, layer.parent) : undefined;
    const shows = holder?.type === 'switch' ? `\n${holder.id} still shows ${variantOf(after, holder)}: aia switch ${id} ${holder.id} ${copy} to show the copy.` : '';
    return ok(`Made ${copy}, a copy of ${layer.id}, right above it in ${layer.parent ?? 'the root'}${inside.length ? `; inside it: ${inside.join(', ')}` : ''}.\n${placedText(after, [copy])}${shows}`, [shows]);
  };
  /**
   * `aia path --redraw`: a part drawn again, with what hangs from its points.
   * @param {import('./common.js').Args} args @param {string} id @param {ReturnType<typeof partFromPath>} drawn
   */
  const redraw = async (args, id, drawn) => {
    const [layer, partId] = [need(args, 1, 'the vector layer'), need(args, 2, 'the part’s id')];
    const doc = await resolved(id);
    const part = findObject(doc, partId);
    if (part?.type !== 'path') throw new AiaError(`--redraw draws again a part that is there, and there is no part "${partId}"${part ? ` (it is ${takenBy(part)})` : ': leave it out to draw a new one'}`);
    if (part.parent !== layer) throw new AiaError(`${partId} is in ${part.parent}, not in ${layer}`);
    if (args.flags.in !== undefined) throw new AiaError('--in says where a new layer goes: it does not go with --redraw');
    const problem = redrawError(part);
    if (problem) throw new AiaError(problem);
    const names = namesFor(args, drawn.vertices.length);
    const { vertices, kept, welds, lost, unwelded, unbound } = redrawn(doc, part, drawn, names);
    const props = { vertices, closed: drawn.closed, holes: drawn.holes, ...styleFlags(args) };
    const { document: after } = await store.apply(id, [{ op: 'set', target: partId, props }], { origin: ORIGIN, note: `Redraw ${partId}` });
    /** What goes along with a point, or is left without it. @param {string} point @param {boolean} gone */
    const hangs = (point, gone) => {
      const { sharing, groups, clips } = hangsFrom(doc, point);
      return [
        sharing.length ? `${sharing.join(', ')} ${gone ? 'shared it: unwelded, where it was' : `share${sharing.length > 1 ? '' : 's'} it and go${sharing.length > 1 ? '' : 'es'} along`}` : '',
        gone && groups.length ? `it left ${groups.join(', ')}` : '',
        clips.length ? (gone ? `its keys in ${clips.join(', ')} are gone` : `its keys in ${clips.join(', ')} keep their old places`) : '',
      ].filter(Boolean);
    };
    /** @param {string[]} notes */
    const noted = (notes) => (notes.length ? ` (${notes.join('; ')})` : '');
    const lines = [`Redrew ${partId} in ${layer}: ${vertices.length} points (it had ${/** @type {unknown[]} */ (part.vertices ?? []).length}).`];
    for (const k of kept) {
      const moved = k.moved > 0.05;
      const notes = moved ? hangs(`${partId}.${k.point}`, false) : [];
      lines.push(`  ${partId}.${k.point} is point ${k.index}${moved ? `, ${short(round(k.moved))} from where it was` : ''}${noted(notes)}`);
    }
    /** @type {string[]} */
    const look = [];
    for (const w of welds) lines.push(`  point ${w.index} still shares ${w.point}${w.moved > 0.05 ? `, so it stays there, ${short(round(w.moved))} from where you drew it (aia unweld ${id} ${partId}.${w.index} frees it)` : ''}`);
    const gone = [
      ...lost.map((n) => `${partId}.${n}${noted(hangs(`${partId}.${n}`, true))}`),
      ...unwelded.map((p) => `its weld to ${p}`),
      ...alsoLost(doc, after, partId),
    ];
    look.push(...welds.filter((w) => w.moved > 0.05).map((w) => `point ${w.index} of ${partId} still shares ${w.point}, so it stays there (aia unweld frees it)`));
    if (gone.length) look.push(`${partId} drawn again lost: ${gone.join('; ')}`);
    if (unbound.length) look.push(`points of ${partId} that follow no bone of their own: ${unbound.join(', ')} (aia bind)`);
    if (gone.length) lines.push(`Lost: ${gone.join('; ')}. --names gives a new point an old name, and then it keeps what hangs from it; aia undo ${id} takes this back.`);
    if (unbound.length) lines.push(`Points that follow no bone of their own: ${unbound.join(', ')} (aia bind).`);
    return ok(`${lines.join('\n')}\n${placedText(after, [partId])}`, look);
  };

  return {
    path: {
      usage: 'aia path <doc> <layer> <id> --points "x,y x,y x,y! … Z" | --d "M x,y C … Z" [--redraw] [--in group|switch|mask] [--names a,b,…] [--fill c|none] [--stroke c|none] [--stroke-width n] [--fill-opacity 0-1] [--stroke-opacity 0-1] [--stroke-cap round|square|butt] [--stroke-join round|miter|bevel]',
      words: 3,
      summary: 'Draws any outline or line, with curves, through the points you give (or from SVG path data) into a vector layer; or draws a part again',
      details:
        'The layer is made if there is none with that id (on top of the root; --in: of a group, a switch or a mask). Places\n' +
        'are in the layer’s coordinates (x right, y down).\n' +
        '--points is the easy way: only the points the outline goes through, in order, and the curves are worked out. It is\n' +
        'smooth at each one; x,y! makes a corner, and between two corners the line is straight. Put points where the\n' +
        'outline turns (4 make a circle), closer together where it bends more. Z at the end closes it.\n' +
        '--d is SVG path data, for exact curves: M start, L H V lines, C S Q T curves, A arcs, Z closes; lowercase counts from\n' +
        'the last point. Both are saved as editable points with their curve handles.\n' +
        'With Z it is a closed shape; without, an open line (no fill unless --fill is given). Closed outlines inside the\n' +
        'biggest one are its holes; outlines apart are parts of their own. A leaf or a drop (1 or 2 curves and Z) gets the\n' +
        'points it lacks to be 3, without changing its shape. --names names its points in order, from the start.\n' +
        'Several parts at once: one line each in the same call (aia help run).\n' +
        '--redraw draws again a part that is there, to correct it: its style, its place in the order, its bone and its keys\n' +
        'stay. Its named points, welds and bound points go on: with as many points as before, in order; else to the nearest\n' +
        'new point. The answer says where each went, and what was lost.\n' +
        'Example, a tuft of hair: aia path face hair tuft --points "200,120! 215,60 290,40! 258,75 260,120! Z" --fill #3a2a20\n' +
        'The same kind, by path data: aia path face hair tuft --d "M200,120 C190,60 240,30 290,40 C260,55 255,90 260,120 Z" --fill #3a2a20',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const d = args.flags.d;
        const places = args.flags.points;
        if (d !== undefined && places !== undefined) throw new AiaError('--points and --d both say the outline: give one');
        const flag = places !== undefined ? '--points' : '--d';
        const outline = places ?? d;
        if (typeof outline !== 'string') throw new AiaError('Missing --points: the points the outline goes through, for example --points "100,100! 150,60 200,100! Z" (! is a corner, Z closes); or --d with SVG path data');
        let drawn;
        try {
          drawn = flag === '--points' ? partFromPoints(outline) : partFromPath(outline);
        } catch (e) {
          if (e instanceof PathDataError) throw new AiaError(`${flag}: ${e.message}`);
          throw e;
        }
        if (args.flags.redraw) return redraw(args, id, drawn);
        const { vertices, closed, holes } = drawn;
        const props = { ...(closed ? {} : { closed: false, fill: null }), ...(holes.length ? { holes } : {}) };
        return drawShape(args, id, vertices, 'path', { props, flag, taken: ', or draw that part again with --redraw' });
      },
    },

    rect: {
      usage: 'aia rect <doc> <layer> <id> --box x,y,w,h [--in group|switch|mask] [--radius r] [--names a,b,c,d] [--fill c|none] [--stroke c|none] [--stroke-width n] [--fill-opacity 0-1] [--stroke-opacity 0-1] [--stroke-cap round|square|butt] [--stroke-join round|miter|bevel]',
      summary: 'Draws a rectangle (a path of 4 corners, or 8 points with rounded corners) into a vector layer',
      details:
        'The layer is made if there is none with that id (on top of the root; --in: of a group, a switch or a mask). The box is\n' +
        'in the layer’s coordinates. --names names its\n' +
        'points in order, clockwise from the top-left one. Without --fill or --stroke it gets the schema’s defaults.\n' +
        'A free shape, with curves: aia path. Several parts at once: one line each in the same call (aia help run).',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const box = boxFlag(args);
        const radius = args.flags.radius === undefined ? 0 : Number(args.flags.radius);
        if (!Number.isFinite(radius) || radius < 0) throw new AiaError('--radius must be a number, 0 or more');
        return drawShape(args, id, rectVertices(box, radius), 'rectangle');
      },
    },

    ellipse: {
      usage: 'aia ellipse <doc> <layer> <id> --box x,y,w,h [--in group|switch|mask] [--points n] [--names a,b,…] [--fill c|none] [--stroke c|none] [--stroke-width n] [--fill-opacity 0-1] [--stroke-opacity 0-1] [--stroke-cap round|square|butt] [--stroke-join round|miter|bevel]',
      summary: 'Draws an ellipse (a path of evenly round points, 4 by default) into a vector layer',
      details:
        'The layer is made if there is none with that id (on top of the root; --in: of a group, a switch or a mask). The box is\n' +
        'in the layer’s coordinates. --points gives more\n' +
        'points to weld or bind to (8, 12…); the first is at the top, then clockwise. --names names them in that order.\n' +
        'A free shape, with curves: aia path. Several parts at once: one line each in the same call (aia help run).',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const box = boxFlag(args);
        const count = args.flags.points === undefined ? 4 : Number(args.flags.points);
        if (!Number.isInteger(count) || count < 3 || count > 64) throw new AiaError('--points must be a whole number from 3 to 64');
        return drawShape(args, id, count === 4 ? ellipseVertices(box) : ellipsePoints(box, count), 'ellipse');
      },
    },

    copy: {
      usage: 'aia copy <doc> <part>... [--id name,…] [--to <layer>] [--move dx,dy] [--mirror x] | <layer> [--id name]',
      summary: 'Copies parts (into their layer, or another), moved by an offset or mirrored; or a layer, whole',
      details:
        'A layer is copied with everything inside it, right above it (in a switch, one more of its layers): its copy\n' +
        'gets --id or a free name, and so does each thing inside it (lip → lip_2). aia transform moves the copy.\n' +
        'Each copy gets --id (one name per part, comma-separated), or a free name from its original (ear_l_2).\n' +
        'Point names the core gave after the original (ear_l_3) take the copy’s name (ear_r_3); names given by hand stay.\n' +
        'A copy does not share the original’s points: its shared vertices stay where they are, as its own.\n' +
        '--mirror x flips the copy across the up-down line at x (the other side of a symmetrical drawing; x in the\n' +
        'layer’s coordinates, as the vertices): aia copy face ear_l --id ear_r --mirror 400.\n' +
        'Copies go on top of their layer (aia order moves them). The answer says where each is on the artboard.',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const doc = await resolved(id);
        const names = args.positional.slice(1);
        if (!names.length) throw new AiaError('Missing the parts to copy');
        const layer = names.length === 1 ? findObject(doc, names[0]) : undefined;
        if (layer && layer.type !== 'path') return copyLayer(args, id, doc, layer);
        const parts = names.map((n) => {
          const part = findObject(doc, n);
          if (!part) throw new AiaError(`there is no object "${n}"`);
          if (part.type !== 'path') throw new AiaError(`${n} is a ${part.type} layer: copy it alone (aia copy ${id} ${n}), or copy parts`);
          return part;
        });
        const to = typeof args.flags.to === 'string' ? args.flags.to : undefined;
        if (to && findObject(doc, to)?.type !== 'vector') throw new AiaError(`there is no vector layer "${to}"`);
        const move = pair(args, 'move') ?? { x: 0, y: 0 };
        let m = move.x || move.y ? translate(move.x, move.y) : IDENTITY;
        if (args.flags.mirror !== undefined) {
          const x = Number(args.flags.mirror);
          if (typeof args.flags.mirror !== 'string' || !Number.isFinite(x)) throw new AiaError('--mirror is the x of the line to mirror across, for example --mirror 400');
          m = multiply(m, around({ x, y: 0 }, scale(-1, 1)));
        }
        /** @type {string[]} */
        let given = [];
        if (args.flags.id !== undefined) {
          given = String(args.flags.id).split(',').map((n) => n.trim());
          if (given.length !== parts.length) throw new AiaError(`--id has ${given.length} name${given.length === 1 ? '' : 's'} for ${parts.length} part${parts.length === 1 ? '' : 's'}: one each, comma-separated`);
          for (const n of given) {
            if (!/^[a-z][a-z0-9_]*$/.test(n)) throw new AiaError(`--id "${n}" is not a name: lowercase letters, digits and _, starting with a letter`);
            const taken = findObject(doc, n);
            if (taken) throw new AiaError(`"${n}" is already ${taken.type === 'path' ? `a part in ${taken.parent}` : takenBy(taken)} (layers, parts and bones share one set of ids): pick another name`);
          }
          if (new Set(given).size !== given.length) throw new AiaError('--id has the same name twice');
        }
        const { ops, ids } = copyOps(doc, parts, m, to, given);
        const { document: after } = await store.apply(id, ops, { origin: ORIGIN, note: `Copy ${names.join(', ')}` });
        const layers = [...new Set(ids.map((n) => findObject(after, n)?.parent))].join(', ');
        return ok(`Made ${ids.join(', ')}, on top of ${layers} (aia order moves them).\n${placedText(after, ids)}`);
      },
    },

    shape: {
      usage: 'aia shape <doc> <layer> <point>... [--id name] [--fill c|none] [--stroke c|none] [--stroke-width n] [--fill-opacity 0-1] [--stroke-opacity 0-1] [--stroke-cap round|square|butt] [--stroke-join round|miter|bevel]',
      summary: 'Creates a shape from the points around it, as Moho’s Create Shape (the editor’s Create Shape tool)',
      details:
        'Name every point around the shape (part.point, part.index or layer.group), and the points around its holes\n' +
        'too. The stretches between two named points make the outline; points on dead ends are left out. ' + SHAPE_PARTS,
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const layer = need(args, 1, 'the vector layer');
        const doc = await resolved(id);
        const keys = nodeKeys(doc, layer);
        const nodes = points(doc, args.positional.slice(2)).map((p) => {
          const key = keys.get(`${p.part}:${p.index}`);
          if (!key) throw new AiaError(`${p.part}.${p.index} is not a point of a line of ${layer}`);
          return key.node;
        });
        if (!nodes.length) throw new AiaError('Name the points around the shape');
        let result;
        try {
          result = shapeFromPointsOps(doc, layer, nodes, { stroke: null, ...styleFlags(args) }, shapeName(args));
        } catch (e) {
          throw new AiaError(e.message);
        }
        const { document: after } = await store.apply(id, result.ops, { origin: ORIGIN, note: result.note });
        return ok(`${madeShape(result.ids)}\n${placedText(after, result.ids)}`);
      },
    },

    crossings: {
      usage: 'aia crossings <doc> <layer> [--weld n | --weld all]',
      summary: 'Where lines of a layer cross without a point, and welds them there (a point on each, shared)',
      details:
        'A shape turns from one line onto another only at a point (as in Moho), so where two lines cross without one\n' +
        'nothing can be filled on either side. Without --weld it lists the crossings, numbered; --weld n welds one,\n' +
        '--weld all welds them all. Both lines keep their shape; from then on they are welded there.',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const layer = need(args, 1, 'the vector layer');
        let doc = await resolved(id);
        if (findObject(doc, layer)?.type !== 'vector') throw new AiaError(`there is no vector layer "${layer}"`);
        const list = crossingsOf(doc, layer);
        const which = args.flags.weld;
        if (which === undefined) {
          if (!list.length) return ok(`The lines of ${layer} cross nowhere without a point.`);
          return ok(list.map((c, i) => `${i + 1}. ${c.a.part} × ${c.b.part} at ${round(c.x)}, ${round(c.y)}`).join('\n'));
        }
        const count = which === 'all' ? list.length : 1;
        if (!list.length) throw new AiaError(`The lines of ${layer} cross nowhere without a point: there is nothing to weld`);
        if (which !== 'all' && !(Number(which) >= 1 && Number(which) <= list.length)) throw new AiaError(`--weld is a number from 1 to ${list.length}, or all`);
        /** @type {Operation[]} */
        const ops = [];
        // One at a time on a copy, since each weld adds points (the next crossings move to other stretches).
        let stored = (await store.get(id, ORIGIN)).document;
        for (let k = 0; k < count; k++) {
          const crossing = which === 'all' ? crossingsOf(doc, layer)[0] : list[Number(which) - 1];
          if (!crossing) break;
          const step = settleOps(stored, weldCrossingOps(doc, crossing).ops, (d, o) => applyOps(schema, d, o, { checkPoints: false }).document);
          stored = applyOps(schema, stored, step).document;
          doc = resolveDoc(stored);
          ops.push(...step);
        }
        await store.apply(id, ops, { origin: ORIGIN, note: `Weld ${count === 1 ? 'a crossing' : `${count} crossings`} of ${layer}` });
        return ok(`Welded ${count === 1 ? 'the crossing' : `${count} crossings`}; the shapes on each side can be made now.`);
      },
    },

    fill: {
      usage: 'aia fill <doc> <layer> --at x,y [--id name] [--fill c|none] [--stroke c|none] [--stroke-width n] [--fill-opacity 0-1] [--stroke-opacity 0-1] [--stroke-cap round|square|butt] [--stroke-join round|miter|bevel]',
      summary: 'Creates a shape in the gap around x,y that the lines of a vector layer close (a click inside it in Create Shape)',
      details:
        'x,y is in the layer’s coordinates (after moving a layer, they move with it). Shapes inside the gap that do not\n' +
        'touch its lines (the middle of a donut) become holes, each following its shape. Only welded points join lines:\n' +
        'two lines that cross without a point do not close a gap (aia crossings). ' + SHAPE_PARTS,
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const layer = need(args, 1, 'the vector layer');
        const at = pair(args, 'at');
        if (!at) throw new AiaError('Say where: --at x,y (in the layer’s coordinates)');
        const doc = await resolved(id);
        let result;
        try {
          result = fillOps(doc, layer, at, { stroke: null, ...styleFlags(args) }, shapeName(args));
        } catch (e) {
          throw new AiaError(e.message);
        }
        await store.apply(id, result.ops, { origin: ORIGIN, note: result.note });
        const part = findObject((await store.get(id, ORIGIN)).document, result.id);
        const lines = [...followedLines(/** @type {any} */ (part))].join(', ');
        const holes = (/** @type {any[][]} */ (part?.holes ?? [])).length;
        return ok(`${madeShape(result.ids)} It follows ${lines}${holes ? `, with ${holes === 1 ? 'a hole' : `${holes} holes`}` : ''}.\n${placedText((await store.get(id, ORIGIN)).document, result.ids)}`);
      },
    },

    at: {
      usage: 'aia at <doc> x,y',
      summary: 'What is drawn at a place, from the top down: each part as an element, a shape’s fill or a shape’s stroke',
      details:
        'x,y is on the artboard (as aia render shows it). A part is there when the place is inside what it fills or\n' +
        `within ${AT_REACH} units plus half its stroke width of a stretch its stroke draws (hidden parts and hidden\n` +
        'stretches do not count), so a place just outside an edge may still name the part. An element is a part drawn\n' +
        'with its own fill and stroke (rect, ellipse, the Pen): it is one part, taken whole. A shape’s fill and its stroke\n' +
        'are two parts (aia shape, aia fill), named apart. This is what the editor’s Select Shape tool shows (Alt+click\n' +
        'goes down the same list). To measure where parts are, use aia bounds. Then: aia order, aia style, aia edge.',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const where = need(args, 1, 'the place, x,y');
        const [x, y, ...rest] = where.split(',').map((s) => Number(s.trim()));
        if (rest.length || !Number.isFinite(x) || !Number.isFinite(y)) throw new AiaError('The place is two numbers: x,y (for example 120,80)');
        const doc = await resolved(id);
        const found = partsAt(doc, { x, y }, AT_REACH);
        if (!found.length) return ok(`Nothing is drawn at ${x},${y}.`);
        const lines = found.map(({ id: partId, kind }, i) => {
          const part = /** @type {any} */ (findObject(doc, partId));
          const what = kind === 'element' ? 'an element (its own fill and stroke, one part)' : `a shape’s ${kind} (on ${elementOf(doc, part).id})`;
          return `${i + 1}. ${partId}: ${what}, in ${part.parent}`;
        });
        return ok(`At ${x},${y}, from the top:\n${lines.join('\n')}`);
      },
    },

    style: {
      usage:
        'aia style <doc> <part>... [--fill c|none] [--stroke c|none] [--stroke-width n] [--fill-opacity 0-1] [--stroke-opacity 0-1] [--stroke-cap round|square|butt] [--stroke-join round|miter|bevel]',
      summary: 'Changes the fill and stroke of parts already drawn, as the Inspector does (one step)',
      details:
        'The same style flags as aia rect and aia fill. For a shape, its fill and its stroke are two parts\n' +
        '(head_fill, head_stroke): style the one you mean. Example: aia style face head_stroke --stroke-cap butt',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const ids = args.positional.slice(1);
        if (!ids.length) throw new AiaError('Name the parts to style');
        const props = styleFlags(args);
        if (!Object.keys(props).length) throw new AiaError('Say what to change: --fill, --stroke, --stroke-width, --fill-opacity, --stroke-opacity, --stroke-cap or --stroke-join');
        const doc = (await store.get(id, ORIGIN)).document;
        for (const partId of ids) if (findObject(doc, partId)?.type !== 'path') throw new AiaError(`there is no part "${partId}"`);
        await store.apply(id, ids.map((target) => ({ op: 'set', target, props })), { origin: ORIGIN, note: `Style ${ids.join(', ')}` });
        return ok(`Styled ${ids.join(', ')}: ${Object.entries(props).map(([k, v]) => `${k} ${v ?? 'none'}`).join(', ')}.`);
      },
    },

    order: {
      usage: 'aia order <doc> <id>... --up | --down | --top | --bottom',
      summary: 'Raises or lowers parts (or layers) among their siblings: one place, or to the top or bottom',
      details:
        'Inside a layer, a part higher in the order is drawn over the ones below it. Several move together and keep\n' +
        'their order among themselves; each moves inside its own layer. Example: aia order face mouth --top',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const doc = await resolved(id);
        const names = args.positional.slice(1);
        if (!names.length) throw new AiaError('Missing the parts or layers to raise or lower');
        const hows = ORDER_MOVES.filter((how) => args.flags[how] === true);
        if (hows.length !== 1) throw new AiaError('Say one of --up, --down, --top or --bottom');
        const [how] = hows;
        let ops;
        try {
          ops = orderOps(doc, names, how);
        } catch (e) {
          throw new AiaError(e.message);
        }
        const where = WHERE[how];
        if (!ops.length) return ok(`${names.join(', ')}: already ${how === 'up' || how === 'top' ? 'on top' : 'at the bottom'}, nothing changed.`);
        await store.apply(id, ops, { origin: ORIGIN, note: `Order ${names.join(', ')} ${where}` });
        const after = (await store.get(id, ORIGIN)).document;
        const parents = [...new Set(names.map((n) => findObject(after, n)?.parent ?? null))];
        const lines = parents.map((p) => `${p ?? 'the document'}, bottom to top: ${childrenOf(after, p).map((o) => o.id).join(', ')}`);
        return ok(`Moved ${names.join(', ')} ${where}.\n${lines.join('\n')}`);
      },
    },

    transform: {
      usage: 'aia transform <doc> <id>... [--move dx,dy] [--rotate deg] [--scale s | sx,sy] [--around x,y] | --apply',
      summary: 'Moves, turns and scales a layer (its own transform) or a part (its vertices), around its origin',
      details:
        'A layer (vector, image, group, switch, mask or bone layer) keeps its drawing and changes its x, y, rotation, scaleX, scaleY; the first time,\n' +
        'its origin is fixed where its center is, so it stays put when its content changes. A part is only geometry:\n' +
        'its vertices are rewritten. --move is in the coordinates the object lives in (a part: its layer’s).\n' +
        'Several parts of one layer turn and scale together around the center of their box, or --around x,y.\n' +
        '--apply puts a vector layer’s transform into its parts’ vertices and leaves it without one.\n' +
        '--rotate turns clockwise for a positive angle (y points down), counterclockwise for a negative one.\n' +
        '--scale -1,1 flips horizontally and --scale 1,-1 vertically (the editor’s Flip). Example: aia transform robot arm_l --rotate -20',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const target = need(args, 1, 'the layer or part');
        const doc = await resolved(id);
        const many = args.positional.slice(1);
        const only = many.length === 1 ? findObject(doc, target) : undefined;
        if (only && isLayerObject(only) && args.flags.around !== undefined) throw new AiaError(`--around is for parts: the layer ${target} turns around its own origin (leave --around out)`);
        if (many.length > 1 || args.flags.around !== undefined) return transformParts(args, id, doc, many);
        const object = findObject(doc, target);
        if (!object) throw new AiaError(`${id} has no object "${target}"`);
        const isLayer = isLayerObject(object);
        if (args.flags.apply === true) {
          let ops;
          try {
            ops = applyTransformOps(doc, object);
          } catch (e) {
            throw new AiaError(e.message);
          }
          if (!ops.length) return ok(`${target} has no transform to apply.`);
          await store.apply(id, ops, { origin: ORIGIN, note: `Apply the transform of ${target}` });
          return ok(`Applied the transform of ${target} to its parts' vertices.`);
        }
        const move = pair(args, 'move') ?? { x: 0, y: 0 };
        const degrees = args.flags.rotate === undefined ? 0 : Number(args.flags.rotate);
        if (!Number.isFinite(degrees)) throw new AiaError('--rotate must be a number of degrees');
        const scaleText = args.flags.scale;
        const [sx, sy = sx] = typeof scaleText === 'string' ? scaleText.split(',').map(Number) : [1, 1];
        if (!Number.isFinite(sx) || !Number.isFinite(sy) || !sx || !sy) throw new AiaError('--scale must be a number (or sx,sy), not 0');
        if (!move.x && !move.y && !degrees && sx === 1 && sy === 1 && ['move', 'rotate', 'scale'].some((flag) => args.flags[flag] !== undefined)) throw new AiaError(`That leaves ${target} as it is: --move, --rotate and --scale change it from where it is now`);
        if (!move.x && !move.y && !degrees && sx === 1 && sy === 1) throw new AiaError('Say what to do: --move dx,dy, --rotate deg, --scale s (or --apply)');
        /** @type {import('../../src/core/operations.js').Operation[]} */
        let ops;
        if (isLayer) {
          const t = transformOf(object);
          const next = { x: t.x + move.x, y: t.y + move.y, rotation: t.rotation + degrees, scaleX: t.scaleX * sx, scaleY: t.scaleY * sy };
          ops = [{ op: 'set', target, props: transformProps(doc, object, next) }];
        } else if (object.type === 'path') {
          const box = bounds([object]);
          const pivot = originOf(object) ?? (box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : { x: 0, y: 0 });
          const m = multiply(translate(move.x, move.y), around(pivot, multiply(rotate(degrees), scale(sx, sy))));
          // A fill moves the lines it follows.
          ops = partsToMove(doc, [object]).map((part) => ({ op: 'set', target: part.id, props: transformPart(part, m) }));
        } else throw new AiaError(`${target} is a ${object.type}: only layers and parts transform`);
        const { document: after } = await store.apply(id, ops, { origin: ORIGIN, note: `Transform ${target}` });
        const now = findObject(after, target);
        if (isLayer && now) {
          const t = transformOf(now);
          return ok(`${target}: x ${t.x}, y ${t.y}, rotation ${t.rotation}, scale ${t.scaleX}, ${t.scaleY} (its vertices are unchanged).\n${placedText(after, [target])}`);
        }
        return ok(`Transformed ${target}'s vertices.\n${placedText(after, [target])}`);
      },
    },
  };
}
