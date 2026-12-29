// The `aia` command language (decision 9 in docs/rebuild.md): one interpreter for every way an AI reaches
// aia-studio. The CLI (bin/aia.js) passes it its arguments; the MCP (mcp/server.js) passes it one string, a command or
// several, one on each line (server/aia/batch.js). It knows
// nothing of either: it takes a command and gives back text, and an image for `render`.
// Everything it changes has the origin "ai", so the person's own steps are never undone by the AI.
// The commands live in server/aia/, one file per topic; this file puts them together and runs a command.

import fs from 'node:fs/promises';
import { guide } from '../src/core/guide.js';
import { AiaError, createContext, ok, ORIGIN, parseArgs, tokenize } from './aia/common.js';
import { commandsIn, createBatch } from './aia/batch.js';
import { documentsCommands } from './aia/documents.js';
import { pointsCommands } from './aia/points.js';
import { shapesCommands } from './aia/shapes.js';
import { outputCommands } from './aia/output.js';
import { bonesCommands } from './aia/bones.js';
import { animationCommands } from './aia/animation.js';

export { AiaError, compactJson, tokenize } from './aia/common.js';

/**
 * @typedef {import('./aia/common.js').Result} Result
 * @typedef {import('./aia/common.js').Command} Command
 */

/** The flags a command takes: the ones its usage names. @param {Command} command */
const flagsOf = ({ usage }) => [...new Set([...usage.matchAll(/--([a-z][\w-]*)/g)].map(([, flag]) => flag))];

/**
 * @param {{ store: ReturnType<typeof import('./store.js').createStore>, schema: import('../src/core/schema.js').Schema }} options
 */
export function createAia({ store, schema }) {
  const commands = commandsOn(store);

  /** The commands over a store: the documents', or a batch's copy in memory. @param {ReturnType<typeof import('./store.js').createStore>} store */
  function commandsOn(store) {
    const ctx = createContext({ store, schema });

    /** @type {Record<string, Command>} */
    const commands = {
      help: {
        usage: 'aia help [command]',
        summary: 'This list, or one command in detail',
        run: async (args) => {
          const name = args.positional[0];
          if (!name) {
            const lines = Object.values(commands).map((c) => `  ${c.usage}\n      ${c.summary}`);
            return ok(`aia: draw and animate with aia-studio documents.\n\n${lines.join('\n')}\n\nSeveral commands go in one call, one on each line (aia help run). New here? aia guide start`);
          }
          const command = commands[name];
          if (!command) throw new AiaError(`There is no command "${name}" (aia help lists them)`);
          return ok(`${command.usage}\n\n${command.summary}.${command.details ? `\n\n${command.details}` : ''}`);
        },
      },

      guide: {
        usage: 'aia guide [topic]',
        summary: 'How documents work: start, ops, paths, points, types, or a type',
        run: async (args) => {
          const text = guide(schema, args.positional[0]);
          if (text === null) throw new AiaError(`There is no guide topic "${args.positional[0]}" (aia guide lists them)`);
          return ok(text);
        },
      },

      run: {
        usage: 'aia run <file> | -',
        words: 1,
        summary: 'Several commands in one call, one on each line: all or nothing, and one step to undo',
        details:
          'Over MCP, write the lines straight in the command. From a terminal, aia run <file>, or aia run - reads them from\n' +
          'stdin. They are the same commands as always (the leading "aia" may be left out), all on one document, each one\n' +
          'seeing what the ones before did. If one fails nothing changes, and the answer says the wrong lines and why.\n' +
          'It can end in render: its image comes back in the same answer (from a terminal, --out says where to).\n' +
          'The answer is short: what is new and changed, where the layers are, and what needs a look; bounds, show and the\n' +
          'other questions answer in their place. new, delete, import, image, export, undo and redo go alone.\n' +
          'Empty lines and the ones that start with # are skipped; a line that starts with -- goes on from the one before.\n' +
          'Draw a zone in each call (the head, then the torso) and look at it before the next.\n' +
          'Example:\n' +
          '  ellipse face head skull --box 200,100,300,340 --fill #f2c79b\n' +
          '  path face hair tuft --points "240,140 260,60 340,40 330,100! Z" --fill #3a2a20\n' +
          '  render face',
        run: async (args) => {
          const file = args.positional[0];
          if (file === undefined) throw new AiaError('Missing the file with the commands, one on each line (over MCP, write the lines straight in the command)');
          if (file === '-') throw new AiaError('aia run - reads from a terminal’s stdin; here, write the lines straight in the command');
          let text;
          try {
            text = await fs.readFile(file, 'utf8');
          } catch (e) {
            throw new AiaError(`Cannot read ${file}: ${e.message}`);
          }
          return batch(commandsIn(text.replace(/^\uFEFF/, '')));
        },
      },

      ...documentsCommands(ctx),
      ...pointsCommands(ctx),
      ...shapesCommands(ctx),
      ...outputCommands(ctx),
      ...bonesCommands(ctx),
      ...animationCommands(ctx),
    };
    return commands;
  }

  const batch = createBatch({ store, origin: ORIGIN, prepare, commandsOn });

  /** A command read from its words, its name and flags checked. @param {string[]} words */
  function prepare([name = 'help', ...rest]) {
    const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
    if (!command) throw new AiaError(`There is no command "${name}" (aia help lists them)`);
    const args = parseArgs(rest);
    const takes = flagsOf(command);
    const wrong = Object.keys(args.flags).find((flag) => !takes.includes(flag));
    if (wrong && !command.checksFlags) throw new AiaError(`aia ${name} has no --${wrong} (${takes.length ? `it takes ${takes.map((flag) => `--${flag}`).join(', ')}` : 'it takes none'})`);
    if (command.words !== undefined && args.positional.length > command.words) throw new AiaError(`"${args.positional[command.words]}" is a word too many: ${command.usage}`);
    return { name, command, args };
  }

  /**
   * Runs a command, or several (one on each line, all or nothing): a text (the MCP) or the words of one (the CLI). Failures come back as a result with ok false and the
   * reason, so the AI reads it and tries again.
   * @param {string | string[]} input
   * @returns {Promise<Result>}
   */
  async function run(input) {
    try {
      const several = typeof input === 'string' ? commandsIn(input) : [];
      if (several.length > 1) return await batch(several);
      const { command, args } = prepare(typeof input === 'string' ? tokenize(several[0]?.text ?? '') : input);
      return await command.run(args);
    } catch (e) {
      return { ok: false, text: e.message };
    }
  }

  /** Runs the commands of a text, one on each line, all or nothing. @param {string} text @returns {Promise<Result>} */
  async function runLines(text) {
    try {
      return await batch(commandsIn(text));
    } catch (e) {
      return { ok: false, text: e.message };
    }
  }

  return { run, runLines, commands };
}
