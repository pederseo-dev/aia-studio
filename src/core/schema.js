// The schema: the definitions in schema/*.json, resolved (inheritance included). It is the single source of truth for
// which types exist and which properties they have; validation, the editor and the AI's help come from here. The
// core never reads files: Node (server/schema.js) and the editor (import.meta.glob) load the JSON and pass it in.

/**
 * @typedef {{
 *   type: 'string' | 'number' | 'boolean' | 'color' | 'asset' | 'vertices' | 'holes' | 'pointGroups' | 'edges' | 'choice' | 'child' | 'bone' | 'tracks' | 'stops' | 'names',
 *   default: unknown, nullable?: boolean, min?: number, max?: number, values?: string[],
 *   description: string, help: string,
 * }} PropertySpec
 * @typedef {{
 *   name: string, extends?: string, abstract?: boolean, childTypes?: string[],
 *   description: string, help: string, properties?: Record<string, PropertySpec>,
 * }} TypeDefinition
 * @typedef {{
 *   name: string, abstract: boolean, childTypes: string[], description: string, help: string,
 *   properties: Record<string, PropertySpec>,
 * }} ResolvedType
 * @typedef {Map<string, ResolvedType>} Schema
 */

/**
 * @param {TypeDefinition[]} definitions
 * @returns {Schema}
 */
export function resolveSchema(definitions) {
  const byName = new Map(definitions.map((d) => [d.name, d]));
  /** @type {Schema} */
  const schema = new Map();
  /** @param {string} name @param {string[]} seen @returns {ResolvedType} */
  const resolve = (name, seen) => {
    if (schema.has(name)) return schema.get(name);
    const definition = byName.get(name);
    if (!definition) throw new Error(`Unknown type "${name}" in the schema`);
    if (seen.includes(name)) throw new Error(`The schema extends in a circle: ${[...seen, name].join(' → ')}`);
    const base = definition.extends ? resolve(definition.extends, [...seen, name]) : null;
    const type = {
      name,
      abstract: !!definition.abstract,
      childTypes: definition.childTypes ?? [],
      description: definition.description,
      help: definition.help,
      properties: { ...base?.properties, ...definition.properties },
    };
    schema.set(name, type);
    return type;
  };
  for (const definition of definitions) resolve(definition.name, []);
  return schema;
}

import { ID } from './document.js';
import { POINT_REF, edgeKey, groupsError } from './points.js';
import { easeError } from './pose.js';

const COLOR = /^#[0-9a-f]{6}$/i;

/** The name of a file in a document's assets folder: "face_ref.png". */
export const ASSET_FILE = /^[a-z0-9][a-z0-9_-]{0,63}\.(png|jpg|webp|svg)$/;

/**
 * Why a value does not fit a property, or null if it does.
 * @param {PropertySpec} spec
 * @param {unknown} value
 */
export function valueError(spec, value) {
  if (value === null) return spec.nullable ? null : 'cannot be empty (null)';
  switch (spec.type) {
    case 'string':
      return typeof value === 'string' ? null : 'must be text';
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be true or false';
    case 'color':
      return typeof value === 'string' && COLOR.test(value) ? null : `must be a color like "#ff8800"${spec.nullable ? ', or null for none' : ''}`;
    case 'asset':
      return typeof value === 'string' && ASSET_FILE.test(value)
        ? null
        : 'must be the name of a file in the assets folder, like "face_ref.png" (lowercase letters, digits, _ and -; png, jpg, webp or svg)';
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'must be a number';
      if (spec.min !== undefined && value < spec.min) return `must be at least ${spec.min}`;
      if (spec.max !== undefined && value > spec.max) return `must be at most ${spec.max}`;
      return null;
    case 'vertices':
      return verticesError(value);
    case 'holes':
      return holesError(value);
    case 'pointGroups':
      return groupsError(value);
    case 'edges':
      return edgesError(value);
    case 'child':
      return typeof value === 'string' && ID.test(value) ? null : 'must be the id of a layer inside it, like "mouth_o"';
    case 'bone':
      return typeof value === 'string' && ID.test(value) ? null : 'must be the id of a bone of its bone layer, like "arm_l"';
    case 'tracks':
      return tracksError(value);
    case 'stops':
      return stopsError(value);
    case 'names':
      if (!Array.isArray(value) || value.some((n) => typeof n !== 'string' || !ID.test(n))) return 'must be a list of names, like ["rest", "a", "o"] (lowercase letters, digits and _)';
      return new Set(value).size === value.length ? null : 'has a name twice';
    case 'choice':
      return typeof value === 'string' && (spec.values ?? []).includes(value) ? null : `must be one of: ${(spec.values ?? []).join(', ')}`;
    default:
      return `has an unknown property type "${spec.type}"`;
  }
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/** A clip's tracks: { target: { property: [ { t, value, ease? } ] } }, times in order. @param {unknown} value */
function tracksError(value) {
  const example = 'must be { target: { property: [ { "t": 0.5, "value": 30 } ] } }';
  if (!isRecord(value)) return example;
  for (const [target, properties] of Object.entries(value)) {
    if (!ID.test(target) && !POINT_REF.test(target)) return `"${target}" is not an object's id or a named point ("jaw.chin")`;
    if (!isRecord(properties) || !Object.keys(properties).length) return `${target} ${example}`;
    for (const [property, keys] of Object.entries(properties)) {
      const where = `${target}.${property}`;
      if (!Array.isArray(keys) || !keys.length) return `${where} must be a list of keys [ { "t": 0.5, "value": 30 } ]`;
      for (const [i, key] of keys.entries()) {
        if (!isRecord(key)) return `${where} key ${i} must be { t, value, ease? }`;
        const { t, value: v, ease, ...rest } = key;
        if (Object.keys(rest).length) return `${where} key ${i} has unknown fields: ${Object.keys(rest).join(', ')} (fields: t, value, ease)`;
        if (typeof t !== 'number' || !Number.isFinite(t) || t < 0) return `${where} key ${i}: t must be a time in seconds, 0 or more`;
        if (!('value' in key) || v === undefined) return `${where} key ${i} has no value`;
        if (i > 0 && t <= Number(keys[i - 1].t)) return `${where}: the keys must go in time order, each at its own time (key ${i} at ${t})`;
        const problem = ease === undefined ? null : easeError(ease);
        if (problem) return `${where} key ${i}: ease ${problem}`;
      }
    }
  }
  return null;
}

/** A param's stops: [ { at: a value or an option, pose: a pose's id or null } ], each pair once. @param {unknown} value */
function stopsError(value) {
  const example = 'must be a list like [ { "at": 0, "pose": null }, { "at": 1, "pose": "smile" } ]';
  if (!Array.isArray(value)) return example;
  /** @type {Set<string>} */
  const seen = new Set();
  for (const [i, stop] of value.entries()) {
    if (!isRecord(stop)) return `stop ${i} ${example}`;
    const { at, pose, ...rest } = stop;
    if (Object.keys(rest).length) return `stop ${i} has unknown fields: ${Object.keys(rest).join(', ')} (fields: at, pose)`;
    const number = typeof at === 'number' && Number.isFinite(at);
    if (!number && !(typeof at === 'string' && ID.test(at))) return `stop ${i}: at must be a value (a number param), an option (an enum) or a place of its grid (a pad), like 1, "o" or "up"`;
    if (pose !== null && !(typeof pose === 'string' && ID.test(pose))) return `stop ${i}: pose must be a pose's id, or null for the setup`;
    const key = JSON.stringify([at, pose]);
    if (seen.has(key)) return `stop ${i} repeats the stop at ${at} with ${pose ?? 'the setup'}`;
    seen.add(key);
  }
  return null;
}

/** A list of hidden edges: pairs of two different named points. @param {unknown} value */
function edgesError(value) {
  const example = 'must be a list of pairs of points, like [["head.p2", "head.p3"]]';
  if (!Array.isArray(value)) return example;
  /** @type {Set<string>} */
  const seen = new Set();
  for (const [i, edge] of value.entries()) {
    if (!Array.isArray(edge) || edge.length !== 2 || edge.some((p) => typeof p !== 'string' || !POINT_REF.test(p))) return `edge ${i} ${example}`;
    if (edge[0] === edge[1]) return `edge ${i} names the same point twice`;
    const key = edgeKey(edge[0], edge[1]);
    if (seen.has(key)) return `edge ${i} is there twice (${edge[0]} – ${edge[1]})`;
    seen.add(key);
  }
  return null;
}

/** @param {unknown} value */
const isPoint = (value) =>
  !!value &&
  typeof value === 'object' &&
  Object.keys(value).every((k) => k === 'x' || k === 'y') &&
  Number.isFinite(/** @type {any} */ (value).x) &&
  Number.isFinite(/** @type {any} */ (value).y);

/** A list of holes: closed outlines of vertices without names. @param {unknown} value */
function holesError(value) {
  if (!Array.isArray(value)) return 'must be a list of holes, each a list of vertices [[{ x, y }, …], …]';
  for (const [h, hole] of value.entries()) {
    const problem = verticesError(hole);
    if (problem) return `hole ${h}: ${problem}`;
    if (hole.length < 2 || (hole.length === 2 && !hole.some((v) => v.follow))) return `hole ${h} needs at least 3 vertices, or 2 that follow lines`;
    if (hole.some((v) => v.name !== undefined)) return `hole ${h}: the points of a hole take no names (name them in a line and share them)`;
  }
  return null;
}

/** @param {unknown} value */
function verticesError(value) {
  if (!Array.isArray(value)) return 'must be a list of vertices [{ x, y }]';
  for (const [i, vertex] of value.entries()) {
    if (!vertex || typeof vertex !== 'object') return `vertex ${i} must be { x, y }`;
    const { x, y, in: before, out: after, name, ref, follow, way, bone, ...rest } = vertex;
    const extra = Object.keys(rest);
    if (extra.length) return `vertex ${i} has unknown fields: ${extra.join(', ')} (fields: x, y, in, out, name, ref, follow, way, bone)`;
    if (bone !== undefined && (typeof bone !== 'string' || !ID.test(bone))) return `vertex ${i}: "bone" must be the id of a bone, like "arm_l"`;
    if (bone !== undefined && ref !== undefined) return `vertex ${i} shares "${ref}", so it follows the bone of that point: bind that one`;
    if (follow !== undefined && (typeof follow !== 'string' || !ID.test(follow))) return `vertex ${i}: "follow" must be the id of a part, like "jaw"`;
    if (way !== undefined && (way !== 'long' || follow === undefined)) return `vertex ${i}: "way" can only be "long", next to "follow"`;
    if (ref !== undefined) {
      if (typeof ref !== 'string' || !POINT_REF.test(ref)) return `vertex ${i}: "ref" must name a point of another part, like "jaw.chin"`;
      if (x !== undefined || y !== undefined) return `vertex ${i} shares "${ref}", so it has no x, y of its own (it is where that point is)`;
      if (name !== undefined) return `vertex ${i} shares "${ref}", so it takes no name of its own (use "${ref}")`;
    } else if (!Number.isFinite(x) || !Number.isFinite(y)) return `vertex ${i} needs numbers x and y`;
    if (name !== undefined && (typeof name !== 'string' || !ID.test(name))) {
      return `vertex ${i}: a point name is lowercase letters, digits and _, starting with a letter`;
    }
    if (before !== undefined && !isPoint(before)) return `vertex ${i}: "in" must be { x, y } relative to the vertex`;
    if (after !== undefined && !isPoint(after)) return `vertex ${i}: "out" must be { x, y } relative to the vertex`;
  }
  return null;
}
