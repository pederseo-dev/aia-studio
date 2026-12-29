// Several `aia` commands in one call, one on each line (decision 24 in docs/roadmap.md): the same commands as always, on one
// document, all or nothing and one step to undo. They run on a copy of the document in memory (the store's batch), each
// one seeing what the ones before did; it is saved once, when all have gone well.

import { findObject } from '../../src/core/document.js';
import { isLayer } from '../../src/core/transform.js';
import { AiaError, changes, placedText, sameDocument, tokenize } from './common.js';

/**
 * @typedef {import('../../src/core/document.js').Doc} Doc
 * @typedef {import('../../src/core/operations.js').Operation} Operation
 * @typedef {import('./common.js').Args} Args
 * @typedef {import('./common.js').Command} Command
 * @typedef {import('./common.js').Result} Result
 * @typedef {ReturnType<typeof import('../store.js').createStore>} Store
 * @typedef {{ name: string, command: Command, args: Args }} Prepared a command ready to run
 * @typedef {Prepared & { line: number, text: string }} Line
 */

/** The commands that do not go in a batch, and why. @type {Record<string, string>} */
const ALONE = {
  new: 'it makes another document: run it first, alone, then send the lines that draw in it',
  delete: 'it cannot be undone: run it alone',
  import: 'it makes another document: run it alone',
  image: 'it copies a file next to the document, which undo does not take away: run it alone, before the batch',
  export: 'it gives a file back: run it alone, after the batch',
  undo: 'a batch is one step of its own: run it alone',
  redo: 'a batch is one step of its own: run it alone',
  run: 'one batch cannot run another: put its lines here',
};
/** The commands with no document. */
const NO_DOCUMENT = ['help', 'guide', 'list'];
/** The answers that were asked for, whole up to here (characters, all of them together). */
const ANSWERS_MAX = 6000;
/** How many names, notes and wrong lines are said. */
const [NAMES_MAX, NOTES_MAX, WRONG_MAX, LAYERS_MAX] = [12, 12, 8, 8];

/**
 * The commands of a text, one a line, with the line each starts at. A JSON batch and a text in quotes may go on over
 * several lines; so does a command whose next line starts with "--", a quote or a JSON value. Empty lines and the ones that start with # are skipped.
 * @param {string} text @returns {{ line: number, text: string }[]}
 */
export function commandsIn(text) {
  /** @type {{ line: number, text: string }[]} */
  const found = [];
  /** Where a JSON value ends (its brackets closed), or the end of the text. @param {number} i */
  const jsonEnd = (i) => {
    let depth = 0;
    for (let quoted = false; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '\\') i++;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === '[' || c === '{') depth++;
      else if ((c === ']' || c === '}') && --depth === 0) return i + 1;
    }
    return i;
  };
  /** Where a word in quotes ends. @param {number} i @param {string} quote */
  const quoteEnd = (i, quote) => {
    for (i++; i < text.length && text[i] !== quote; i++) if (quote === '"' && text[i] === '\\') i++;
    return Math.min(text.length, i + 1);
  };
  let start = 0;
  let line = 1;
  const end = (/** @type {number} */ to) => {
    const raw = text.slice(start, to);
    const command = raw.trim();
    const at = line + (raw.slice(0, raw.length - raw.trimStart().length).match(/\n/g)?.length ?? 0);
    if (command && !command.startsWith('#')) found.push({ line: at, text: command });
    line += (raw.match(/\n/g)?.length ?? 0) + 1;
    start = to + 1;
  };
  for (let i = 0, fresh = true; i <= text.length; ) {
    const c = text[i];
    if (c === undefined || c === '\n') {
      if (c === '\n' && /^[^\S\n]*(?:--[a-z]|["'[{])/.test(text.slice(i + 1, i + 80)) && text.slice(start, i).trim() && !text.slice(start, i).trimStart().startsWith('#')) {
        i++;
        fresh = true;
        continue;
      }
      end(i);
      i++;
      fresh = true;
    } else if (/\s/.test(c)) {
      i++;
      fresh = true;
    } else if (fresh && c === '#' && !text.slice(start, i).trim()) {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (fresh && (c === '"' || c === "'")) i = quoteEnd(i, c);
    else if (fresh && (c === '[' || c === '{')) i = jsonEnd(i);
    else {
      i++;
      fresh = false;
    }
  }
  return found;
}

/** @param {string[]} names */
const listed = (names) => `${names.slice(0, NAMES_MAX).join(', ')}${names.length > NAMES_MAX ? ` and ${names.length - NAMES_MAX} more` : ''}`;
/** What a refused call answers. @param {string[]} wrong @param {string[]} [after] the ones that may be wrong only because of the others */
const refusal = (wrong, after = []) => {
  const more = wrong.length + after.length - WRONG_MAX;
  const shown = after.slice(0, Math.max(0, WRONG_MAX - wrong.length));
  return (
    `Nothing was changed${wrong.length > 1 ? `: ${wrong.length} lines are wrong` : ''}.\n${wrong.slice(0, WRONG_MAX).join('\n')}` +
    (shown.length ? `\nThese failed too, maybe only because of the above:\n${shown.join('\n')}` : '') +
    (more > 0 ? `\nand ${more} more` : '')
  );
};

/**
 * What a line works on: the ids it names or would make, and the layers those are in.
 * @param {Line} line @param {Doc | null} doc as it was then
 */
function worksOn({ args }, doc) {
  const words = args.positional.slice(1).flatMap((word) => {
    if (!/^[[{]/.test(word)) return word.split(/[.=]/, 1);
    try {
      return [JSON.parse(word)].flat().flatMap((op) => [op?.id, op?.target, op?.parent]);
    } catch {
      return [];
    }
  });
  const flags = ['id', 'in', 'to', 'on', 'bone', 'parent', 'target'].flatMap((name) => (typeof args.flags[name] === 'string' ? args.flags[name].split(',') : []));
  const ids = [...words, ...flags].filter((word) => typeof word === 'string' && /^[a-z][a-z0-9_]*$/.test(word));
  return new Set([...ids, ...ids.flatMap((o) => (doc && findObject(doc, o)?.parent) || [])]);
}

/** @param {string} text */
const clipped = (text) => (text.length > 70 ? `${text.slice(0, 69)}…` : text).replace(/\s+/g, ' ');

/**
 * @param {{ store: Store, origin: string, prepare: (words: string[]) => Prepared, commandsOn: (store: Store) => Record<string, Command> }} options
 *   prepare: reads a command and checks its name and flags; commandsOn: the commands over another store
 */
export function createBatch({ store, origin, prepare, commandsOn }) {
  /** Every line read and checked before any runs, so what is wrong is said at once. @param {{ line: number, text: string }[]} commands @returns {Line[]} */
  function read(commands) {
    /** @type {string[]} */
    const wrong = [];
    /** @type {Line[]} */
    const lines = [];
    /** @type {{ id: string, line: number } | null} the document of the batch, as its first line says it */
    let doc = null;
    for (const [i, { line, text }] of commands.entries()) {
      try {
        const prepared = prepare(tokenize(text));
        const { name, args } = prepared;
        if (ALONE[name]) throw new AiaError(`${name} does not go with other commands: ${ALONE[name]}`);
        if (args.flags.out !== undefined) throw new AiaError('--out does not go inside: the image comes back in the answer (from a terminal: aia run <file> --out file.png)');
        if (name === 'render' && i < commands.length - 1) throw new AiaError('render goes last, and only once: one call gives one image');
        const id = args.positional[0];
        if (!NO_DOCUMENT.includes(name) && id !== undefined) {
          doc ??= { id, line };
          if (id !== doc.id) throw new AiaError(`a call works on one document, and this is on "${id}" (line ${doc.line} is on "${doc.id}"): send its lines apart`);
        }
        lines.push({ ...prepared, line, text });
      } catch (e) {
        wrong.push(`Line ${line} (${clipped(text)}): ${e.message}`);
      }
    }
    if (wrong.length) throw new AiaError(refusal(wrong));
    return lines;
  }

  /** What changed, in few words: how many commands of each, what is new, where the layers drawn in are. @param {string} id @param {Doc} before @param {Doc} after @param {Line[]} changing @param {Operation[]} ops */
  function summary(id, before, after, changing, ops) {
    const was = new Map(before.objects.map((o) => [o.id, JSON.stringify(o)]));
    const touched = after.objects.filter((o) => was.get(o.id) !== JSON.stringify(o));
    const layers = [...new Set(touched.flatMap((o) => (isLayer(o) ? [o.id] : o.type === 'path' && o.parent ? [o.parent] : [])))];
    return [
      `${changing.length} command${changing.length > 1 ? 's' : ''} on ${id} as one step (${tally(changing)}); aia undo ${id} takes all of it back.`,
      changes(before, after, ops, listed),
      layers.length ? `${placedText(after, layers.slice(0, LAYERS_MAX))}${layers.length > LAYERS_MAX ? `\n  and ${layers.length - LAYERS_MAX} more layers (aia bounds ${id})` : ''}` : '',
    ].filter(Boolean);
  }

  /** "path ×12, order ×2" @param {Line[]} lines */
  function tally(lines) {
    /** @type {Map<string, number>} */
    const count = new Map();
    for (const { name } of lines) count.set(name, (count.get(name) ?? 0) + 1);
    return [...count].map(([name, n]) => `${name}${n > 1 ? ` ×${n}` : ''}`).join(', ');
  }

  /**
   * Runs the commands on a store, each after the ones before.
   * @param {Line[]} lines @param {Store} on @param {string | null} id the document
   * @param {Line[]} [changing] where to put the ones that change it
   */
  async function runOn(lines, on, id, changing = []) {
    /** @type {Operation[]} */
    const ops = [];
    /** @type {Store['apply']} */
    const apply = (doc, more, by) => {
      if (Array.isArray(more)) ops.push(...more);
      return on.apply(doc, more, by);
    };
    const commands = commandsOn({ ...on, apply });
    const document = async () => (id === null ? null : (await on.get(id, origin)).document);
    const before = await document();
    let last = before;
    changing.length = 0;
    /** @type {string[]} */
    const notes = [];
    /** @type {{ line: Line, text: string }[]} */
    const answers = [];
    /** @type {Result | null} */
    let picture = null;
    /** @type {string[]} */
    const wrong = [];
    /** @type {string[]} */
    const after = [];
    /** What the lines that failed work on. @type {Set<string>} */
    const doubtful = new Set();
    for (const line of lines) {
      // After a line fails the rest still runs on the copy, to say at once what else is wrong. One that fails on the same
      // things (or on what is named after them) may do so only because of the first.
      if (wrong.length && line.name === 'render') continue;
      let result;
      try {
        result = await commands[line.name].run(line.args);
      } catch (e) {
        const on = [...worksOn(line, last)];
        const follows = on.some((id) => doubtful.has(id) || [...doubtful].some((first) => id.startsWith(`${first}_`)));
        (follows ? after : wrong).push(`Line ${line.line} (${clipped(line.text)}): ${e.message}`);
        for (const id of on) doubtful.add(id);
        continue;
      }
      const now = await document();
      if (now && last && !sameDocument(now, last)) {
        changing.push(line);
        notes.push(...(result.notes ?? []).map((note) => `  line ${line.line}: ${note}`));
      } else if (line.name === 'render') picture = result;
      else answers.push({ line, text: result.text });
      last = now;
    }
    if (wrong.length) throw new AiaError(refusal(wrong, after));
    /** @type {string[]} */
    const said = changing.length && id && before && last ? summary(id, before, last, changing, ops) : [];
    if (changing.length && before && last && sameDocument(before, last)) said.splice(0, said.length, 'The lines undo each other: nothing changed, and there is no step to undo.');
    if (notes.length) said.push(`To look at:\n${notes.slice(0, NOTES_MAX).join('\n')}${notes.length > NOTES_MAX ? `\n  and ${notes.length - NOTES_MAX} more` : ''}`);
    let room = ANSWERS_MAX;
    for (const { line, text } of answers) {
      const shown = text.slice(0, Math.max(0, room));
      said.push(`Line ${line.line}, ${line.name}: ${shown}${shown.length < text.length ? '… (cut: run it alone)' : ''}`);
      room -= text.length;
    }
    if (picture) said.push(picture.text);
    return { ok: true, text: said.join('\n'), ...(picture ? { image: picture.image, name: picture.name } : {}) };
  }

  /** @param {{ line: number, text: string }[]} commands @returns {Promise<Result>} */
  return async function batch(commands) {
    if (!commands.length) throw new AiaError('There is no command in it: one on each line, as "path face hair tuft --points …"');
    const lines = read(commands);
    const id = lines.find((l) => !NO_DOCUMENT.includes(l.name) && l.args.positional[0] !== undefined)?.args.positional[0] ?? null;
    if (id === null) return runOn(lines, store, null);
    /** @type {Line[]} */
    const changing = [];
    const own = lines.map((l) => l.args.flags.note).filter((n) => typeof n === 'string');
    const note = () => `${own.length ? `${own.join('; ')} · ` : ''}${changing.length} command${changing.length > 1 ? 's' : ''}: ${tally(changing)}`;
    return store.batch(id, { origin, note }, (staged) => runOn(lines, { ...store, ...staged }, id, changing));
  };
}
