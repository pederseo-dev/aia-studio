// SVG path data ("M 10 10 C … Z") read as outlines of editable vertices with their curve handles, for `aia path`.
// Every command of SVG is read, absolute and relative: lines (L H V), curves (C S Q T), arcs (A) and Z. What the
// drawing cannot keep is refused with the reason (a PathDataError). Also an outline said only by its points, whose curves
// are worked out here (partFromPoints).

import { isSmooth, insidePolygon, nearestOnOutline, pointOnStretch, roundVertex, sampledOutline, vertexBounds } from './geometry.js';

/**
 * @typedef {import('./geometry.js').Point} Point
 * @typedef {import('./geometry.js').Vertex} Vertex
 * @typedef {{ vertices: Vertex[], closed: boolean }} Outline
 * @typedef {{ c1: Point | null, c2: Point | null, to: Point }} Stretch a stretch to a point: a curve by its two controls, or a line (null)
 */

export class PathDataError extends Error {}

/** How many numbers each command takes. @type {Record<string, number>} */
const TAKES = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
/** Two places nearer than this are the same point. */
const SAME = 0.005;
/** How far out of its outline a hole may touch, in units (rounded curves). */
const TOUCH = 0.5;

/** @param {Point} a @param {Point} b */
const same = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < SAME;

/** The commands of path data with their numbers, one set each (repeated numbers repeat the command). @param {string} d */
function commandsOf(d) {
  /** @type {{ command: string, n: number[] }[]} */
  const out = [];
  let i = 0;
  const skip = (comma = true) => {
    while (i < d.length && (/\s/.test(d[i]) || (comma && d[i] === ','))) i++;
  };
  skip(false);
  while (i < d.length) {
    let command = d[i];
    const takes = TAKES[command.toUpperCase()];
    if (takes === undefined) {
      throw new PathDataError(`"${d.slice(i, i + 12)}" at character ${i + 1} is not a command (M L H V C S Q T A Z, or lowercase from the last point)`);
    }
    if (!out.length && command.toUpperCase() !== 'M') throw new PathDataError('it must start with M x,y: where the outline starts');
    i++;
    skip(false);
    if (!takes) {
      out.push({ command, n: [] });
      continue;
    }
    let sets = 0;
    while (sets === 0 || (i < d.length && /[-+.\d]/.test(d[i]))) {
      /** @type {number[]} */
      const n = [];
      for (let k = 0; k < takes; k++) {
        // An arc's two flags may be written with no space: "a5 5 0 01 10 10".
        if (command.toUpperCase() === 'A' && (k === 3 || k === 4)) {
          if (d[i] !== '0' && d[i] !== '1') throw new PathDataError(`the arc ${command} (command ${out.length + 1}) needs 0 or 1 in its flags: rx ry rotation large-arc sweep x y`);
          n.push(Number(d[i++]));
        } else {
          NUMBER.lastIndex = i;
          const match = NUMBER.exec(d);
          if (!match) throw new PathDataError(`${command} (command ${out.length + 1}) takes ${takes} number${takes > 1 ? 's' : ''} and has ${k}`);
          if (!Number.isFinite(Number(match[0]))) throw new PathDataError(`${match[0]} is too big`);
          n.push(Number(match[0]));
          i = NUMBER.lastIndex;
        }
        skip();
      }
      out.push({ command, n });
      sets++;
      // More places after an M are lines.
      if (command === 'M') command = 'L';
      if (command === 'm') command = 'l';
    }
  }
  if (!out.length) throw new PathDataError('it is empty: "M x,y …"');
  return out;
}

/**
 * An SVG arc as curves of a quarter turn at most (SVG 1.1, F.6).
 * @param {Point} from @param {number[]} n rx, ry, rotation, large arc, sweep @param {Point} to @returns {Stretch[]}
 */
function arcStretches(from, [rx0, ry0, degrees, large, sweep], to) {
  if (same(from, to)) return [];
  let [rx, ry] = [Math.abs(rx0), Math.abs(ry0)];
  if (!rx || !ry) return [{ c1: null, c2: null, to }];
  const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  const [dx, dy] = [(from.x - to.x) / 2, (from.y - to.y) / 2];
  const [x, y] = [cos * dx + sin * dy, -sin * dx + cos * dy];
  const over = Math.sqrt((x / rx) ** 2 + (y / ry) ** 2);
  if (over > 1) [rx, ry] = [rx * over, ry * over];
  const below = (rx * y) ** 2 + (ry * x) ** 2;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, ((rx * ry) ** 2 - below) / below));
  const [cx, cy] = [(k * rx * y) / ry, (-k * ry * x) / rx];
  const start = Math.atan2((y - cy) / ry, (x - cx) / rx);
  let turn = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - start;
  if (sweep && turn < 0) turn += 2 * Math.PI;
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  const center = { x: cos * cx - sin * cy + (from.x + to.x) / 2, y: sin * cx + cos * cy + (from.y + to.y) / 2 };
  /** @param {number} u @param {number} v a place on the circle of radius 1 */
  const at = (u, v) => ({ x: center.x + cos * rx * u - sin * ry * v, y: center.y + sin * rx * u + cos * ry * v });
  const count = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-6));
  const step = turn / count;
  const h = (4 / 3) * Math.tan(step / 4);
  return Array.from({ length: count }, (_, i) => {
    const [a, b] = [start + i * step, start + (i + 1) * step];
    return {
      c1: at(Math.cos(a) - h * Math.sin(a), Math.sin(a) + h * Math.cos(a)),
      c2: at(Math.cos(b) + h * Math.sin(b), Math.sin(b) - h * Math.cos(b)),
      to: i === count - 1 ? to : at(Math.cos(b), Math.sin(b)),
    };
  });
}

/** A stretch cut in two at its middle, the same shape. @param {Point} from @param {Stretch} s @returns {[Stretch, Stretch]} */
function halves(from, { c1, c2, to }) {
  /** @param {Point} a @param {Point} b */
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  if (!c1 || !c2) return [{ c1: null, c2: null, to: mid(from, to) }, { c1: null, c2: null, to }];
  const [a, b, c] = [mid(from, c1), mid(c1, c2), mid(c2, to)];
  const [ab, bc] = [mid(a, b), mid(b, c)];
  return [{ c1: a, c2: ab, to: mid(ab, bc) }, { c1: bc, c2: c, to }];
}

/** An outline of its stretches. @param {Point} start @param {Stretch[]} stretches @param {boolean} closed @param {string} which @returns {Outline} */
function outlineFrom(start, stretches, closed, which) {
  if (!stretches.length) throw new PathDataError(`${which} is one point: it draws nothing`);
  const list = [...stretches];
  if (closed && !same(list[list.length - 1].to, start)) list.push({ c1: null, c2: null, to: start });
  if (closed && list.length < 3) {
    if (!list.some((s) => s.c1)) throw new PathDataError(`${which} closes on 2 points, so it has no inside: add a point or a curve, or leave out Z for a line`);
    // A leaf or a drop: an outline closes with 3 points or more, so its curves get one at their middle.
    while (list.length < 3) {
      const i = Math.max(0, list.findIndex((s) => s.c1));
      list.splice(i, 1, ...halves(i ? list[i - 1].to : start, list[i]));
    }
  }
  /** @type {Vertex[]} */
  const vertices = [{ x: start.x, y: start.y }];
  /** @param {Point} c @param {Point} p */
  const handle = (c, p) => ({ x: c.x - p.x, y: c.y - p.y });
  for (const [i, { c1, c2, to }] of list.entries()) {
    const from = vertices[vertices.length - 1];
    if (c1 && !same(c1, from)) from.out = handle(c1, from);
    const last = closed && i === list.length - 1;
    /** @type {Vertex} */
    const next = last ? vertices[0] : { x: to.x, y: to.y };
    if (c2 && !same(c2, to)) next.in = handle(c2, to);
    if (!last) vertices.push(next);
  }
  return { vertices: vertices.map(roundVertex), closed };
}

/**
 * The outlines of some path data, in order: each M starts one, and Z closes it.
 * @param {string} d @returns {Outline[]}
 */
export function outlinesOf(d) {
  /** @type {Outline[]} */
  const outlines = [];
  let at = { x: 0, y: 0 };
  let start = at;
  /** @type {Stretch[] | null} */
  let stretches = null;
  /** The last control, for S and T to go on from. @type {{ kind: string, point: Point } | null} */
  let last = null;
  /** @param {boolean} closed */
  const end = (closed) => {
    if (stretches) outlines.push(outlineFrom(start, stretches, closed, `outline ${outlines.length + 1}`));
    stretches = null;
  };
  for (const { command, n } of commandsOf(d)) {
    const kind = command.toUpperCase();
    const from = at;
    /** The place at numbers i, i + 1. @param {number} i */
    const place = (i) => (command === kind ? { x: n[i], y: n[i + 1] } : { x: from.x + n[i], y: from.y + n[i + 1] });
    if (kind === 'M') {
      end(false);
      at = start = place(0);
      stretches = [];
      last = null;
      continue;
    }
    if (kind === 'Z') {
      if (!stretches) throw new PathDataError('Z closes an outline already closed');
      end(true);
      at = start;
      last = null;
      continue;
    }
    // After Z, what goes on starts where the closed outline did.
    if (!stretches) {
      start = at;
      stretches = [];
    }
    /** @type {{ kind: string, point: Point } | null} */
    const before = last;
    /** The last control on the other side of the point, or the point. @param {string} of */
    const mirrored = (of) => (before?.kind === of ? { x: 2 * from.x - before.point.x, y: 2 * from.y - before.point.y } : from);
    last = null;
    if (kind === 'L' || kind === 'H' || kind === 'V') {
      const to = kind === 'L' ? place(0) : kind === 'H' ? { x: command === 'H' ? n[0] : from.x + n[0], y: from.y } : { x: from.x, y: command === 'V' ? n[0] : from.y + n[0] };
      // A line to where it is draws nothing.
      if (!same(from, to)) stretches.push({ c1: null, c2: null, to });
      at = to;
    } else if (kind === 'C' || kind === 'S') {
      const c1 = kind === 'C' ? place(0) : mirrored('C');
      const c2 = place(kind === 'C' ? 2 : 0);
      at = place(kind === 'C' ? 4 : 2);
      if (!(same(from, at) && same(c1, at) && same(c2, at))) stretches.push({ c1, c2, to: at });
      last = { kind: 'C', point: c2 };
    } else if (kind === 'Q' || kind === 'T') {
      const q = kind === 'Q' ? place(0) : mirrored('Q');
      at = place(kind === 'Q' ? 2 : 0);
      /** @param {Point} p */
      const third = (p) => ({ x: p.x + (2 / 3) * (q.x - p.x), y: p.y + (2 / 3) * (q.y - p.y) });
      if (!(same(from, at) && same(q, at))) stretches.push({ c1: third(from), c2: third(at), to: at });
      last = { kind: 'Q', point: q };
    } else {
      at = place(5);
      stretches.push(...arcStretches(from, n, at));
    }
  }
  end(false);
  return outlines;
}

/** The longest handle, as a part of its stretch: a quarter of a circle takes 0.39. */
const HANDLE_MAX = 0.4;
const PLACE = /^([+-]?(?:\d+\.?\d*|\.\d+)),([+-]?(?:\d+\.?\d*|\.\d+))(!?)$/;

/**
 * A smooth outline through some points: at each one the line goes the way from the point before to the one after, with
 * handles as long as an arc's (4 points around a center make a circle). A corner, and the ends of an open line, have no
 * way of their own: the curve leaves them toward its other end, and between two of them the line is straight.
 * @param {{ x: number, y: number, corner: boolean }[]} points @param {boolean} closed @returns {Outline}
 */
function smoothOutline(points, closed) {
  const n = points.length;
  /** @param {Point} a @param {Point} b the direction from a to b, null when they are the same place */
  const toward = (a, b) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    return length < SAME ? null : { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  };
  const ways = points.map((p, i) => (p.corner || (!closed && (i === 0 || i === n - 1)) ? null : toward(points[(i + n - 1) % n], points[(i + 1) % n])));
  /** @type {Vertex[]} */
  const vertices = points.map(({ x, y }) => ({ x, y }));
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n;
    const [from, to] = [points[i], points[j]];
    const line = toward(from, to);
    if (!line || (!ways[i] && !ways[j])) continue;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    /** The control of an end, `side` 1 from its start and -1 from its end. @param {Point} p @param {Point | null} way @param {number} side */
    const control = (p, way, side) => {
      if (!way) return null;
      const reach = side * length * Math.min(HANDLE_MAX, 2 / (3 * (1 + Math.max(0, way.x * line.x + way.y * line.y))));
      return { x: p.x + way.x * reach, y: p.y + way.y * reach };
    };
    /** Halfway to the other control. @param {Point} p @param {Point | null} other */
    const half = (p, other) => ({ x: (p.x + /** @type {Point} */ (other).x) / 2, y: (p.y + /** @type {Point} */ (other).y) / 2 });
    const [c1, c2] = [control(from, ways[i], 1), control(to, ways[j], -1)];
    const [a, b] = [c1 ?? half(from, c2), c2 ?? half(to, c1)];
    vertices[i].out = { x: a.x - from.x, y: a.y - from.y };
    vertices[j].in = { x: b.x - to.x, y: b.y - to.y };
  }
  return { vertices: vertices.map(roundVertex), closed };
}

/**
 * The outlines said by their points, "200,120 260,90 300,140! Z": smooth through each one, a corner where it ends in "!";
 * Z closes the outline, and what goes on after it is another.
 * @param {string} text @returns {Outline[]}
 */
export function outlinesThrough(text) {
  /** @type {Outline[]} */
  const outlines = [];
  /** @type {{ x: number, y: number, corner: boolean }[]} */
  let points = [];
  /** @param {boolean} closed */
  const end = (closed) => {
    const which = `outline ${outlines.length + 1}`;
    // Back to where it started: Z does that.
    if (closed && points.length > 1 && same(points[0], points[points.length - 1])) {
      const last = points.pop();
      points[0].corner ||= !!last?.corner;
    }
    const twice = points.findIndex((p, i) => i > 0 && same(p, points[i - 1]));
    if (twice > 0) throw new PathDataError(`points ${twice} and ${twice + 1} of ${which} are the same place, ${points[twice].x},${points[twice].y}: leave one`);
    if (closed && points.length < 3) throw new PathDataError(`${which} closes with ${points.length} point${points.length === 1 ? '' : 's'}: it takes 3 or more, or no Z for a line`);
    if (points.length < 2) throw new PathDataError(`${which} is one point: it draws nothing`);
    outlines.push(smoothOutline(points, closed));
    points = [];
  };
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    const glued = word.length > 1 && /z$/i.test(word);
    const place = glued ? word.slice(0, -1) : word;
    if (!/^z$/i.test(word)) {
      const match = PLACE.exec(place);
      if (!match) throw new PathDataError(`"${word}" is not a point: write each one as x,y with no space inside, x,y! for a corner, and Z at the end to close`);
      points.push({ x: Number(match[1]), y: Number(match[2]), corner: match[3] === '!' });
    }
    if (glued || /^z$/i.test(word)) end(true);
  }
  if (points.length) end(false);
  if (!outlines.length) throw new PathDataError('it is empty: "x,y x,y …"');
  return outlines;
}

/**
 * A part said by its points, as outlinesThrough takes them, and how far from it that draws (0 when it was drawn so; more
 * when its handles were shaped otherwise).
 * @param {Outline[]} outlines the part's, its holes after it
 * @returns {{ text: string, off: number }} off: Infinity when its points cannot say it (two in the same place, too few)
 */
export function pointsText(outlines) {
  const tenth = (/** @type {number} */ v) => Math.round(v * 10) / 10 || 0;
  let off = 0;
  const words = outlines.map(({ vertices, closed }) => {
    const points = vertices.map((v, i) => ({ x: tenth(v.x), y: tenth(v.y), corner: !isSmooth(v) && (closed || (i > 0 && i < vertices.length - 1)) }));
    const drawn = smoothOutline(points, closed).vertices;
    for (let i = 0; i < vertices.length - (closed ? 0 : 1); i++) {
      const j = (i + 1) % vertices.length;
      for (const t of [0.25, 0.5, 0.75]) {
        const [a, b] = [pointOnStretch(vertices[i], vertices[j], t), pointOnStretch(drawn[i], drawn[j], t)];
        off = Math.max(off, Math.hypot(a.x - b.x, a.y - b.y));
      }
    }
    return `${points.map((p) => `${p.x},${p.y}${p.corner ? '!' : ''}`).join(' ')}${closed ? ' Z' : ''}`;
  });
  const text = words.join(' ');
  try {
    const read = outlinesThrough(text);
    if (read.some((o, i) => o.vertices.length !== outlines[i].vertices.length)) off = Infinity;
  } catch {
    off = Infinity;
  }
  return { text, off };
}

/** Path data as one part. @param {string} d */
export const partFromPath = (d) => partOf(outlinesOf(d));

/** Points as one part, its curves worked out. @param {string} text */
export const partFromPoints = (text) => partOf(outlinesThrough(text));

/**
 * Some outlines as one part: its outline, and the closed outlines inside it as its holes, in any order.
 * @param {Outline[]} outlines @returns {Outline & { holes: Vertex[][] }}
 */
function partOf(outlines) {
  if (outlines.length === 1) return { ...outlines[0], holes: [] };
  const open = outlines.findIndex((o) => !o.closed);
  if (open >= 0) throw new PathDataError(`it has ${outlines.length} outlines and number ${open + 1} is open (no Z): a part is one line, or one closed outline with its holes. Draw each line as a part of its own`);
  const polygons = outlines.map((o) => sampledOutline(o.vertices, true));
  const sizes = outlines.map((o) => vertexBounds(o.vertices)).map((b) => (b ? b.width * b.height : 0));
  const outer = sizes.indexOf(Math.max(...sizes));
  /** Whether a place is inside an outline, and how far from its line. @param {number} i @param {Point} p */
  const inside = (i, p) => insidePolygon(polygons[i], p);
  /** @param {number} i @param {Point} p */
  const far = (i, p) => (nearestOnOutline(/** @type {any} */ (outlines[i]), p)?.distance ?? Infinity) > TOUCH;
  /** The places looked at along an outline: also at the middle of its straight stretches. @param {number} i */
  const places = (i) => {
    const v = outlines[i].vertices;
    return [...polygons[i], ...v.map((a, k) => pointOnStretch(a, v[(k + 1) % v.length], 0.5))];
  };
  for (const i of outlines.keys()) {
    if (i === outer) continue;
    if (places(i).some((p) => !inside(outer, p) && far(outer, p))) {
      throw new PathDataError(`outline ${i + 1} is not all inside outline ${outer + 1}: a part is one outline, and the ones inside it are its holes. Draw what is apart as a part of its own`);
    }
    for (const j of outlines.keys()) {
      if (j !== i && j !== outer && places(i).some((p) => inside(j, p) && far(j, p))) {
        throw new PathDataError(`outlines ${Math.min(i, j) + 1} and ${Math.max(i, j) + 1} are both holes and overlap: join them, or draw what is inside a hole as a part of its own`);
      }
    }
  }
  return { ...outlines[outer], holes: outlines.filter((_, i) => i !== outer).map((o) => o.vertices) };
}
