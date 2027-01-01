// The thin MCP server (stdio), for AI clients without a terminal (the Claude Desktop chat). Two tools over the same
// interpreter as the CLI, in process and without a shell: only `aia` commands exist here.
//   aia(command)   any command, "guide start", "render face", or several, one on each line (all or nothing)
//   render(doc)    the document as an image, to check the work by eye
// --documents <folder> or AIA_DOCUMENTS choose the documents folder (as for the app and the CLI). AIA_CLIENT (claude or
// other, set by Connect AI) says which AI started it: while another one is the active AI, every command is refused
// (decision 11 in docs/rebuild.md).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createAia } from '../server/aia.js';
import { activeClient, clientRefusal, markRunning } from '../server/connect.js';
import { resolveDocumentsFolder } from '../server/folder.js';
import { loadSchema } from '../server/schema.js';
import { createStore } from '../server/store.js';

const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const folder = resolveDocumentsFolder();
fs.mkdirSync(folder, { recursive: true });
const schema = loadSchema();
const aia = createAia({ store: createStore({ folder, schema }), schema });
const client = process.env.AIA_CLIENT || undefined;
markRunning(folder, { client });

/** Runs a command unless another AI is the active one. @param {string | string[]} command */
async function run(command) {
  const refused = clientRefusal(client, activeClient(folder));
  return reply(refused ? { ok: false, text: refused } : await aia.run(command));
}

const server = new McpServer(
  { name: 'aia-studio', version },
  {
    instructions:
      'aia-studio is a 2D vector drawing and animation tool. Everything is done with `aia` commands through the aia tool: ' +
      'start with "help" and "guide start"; read "guide design" before drawing a character and "guide acting" before moving one. Send several commands in one call, one on each line: draw one zone (head, then ' +
      'torso) and end with render, to see it in the same answer. Before changing a document, look at "history <doc>": steps by "user" are the ' +
      'person’s own touch-ups and must be kept. Measure instead of guessing: "bounds <doc>" gives where each part is on ' +
      'the artboard, in numbers. After a visible change, look at it with the render tool (grid: true numbers it; crop ' +
      'looks closer).',
  },
);

/** A file bigger than this (a component, a .aia with pictures, a page) is saved to disk, not read back as text. */
const FILE_INLINE_MAX = 50_000;

/** Pictures over this, together, are not shown, only saved: clients refuse an answer of about 1 MB. */
const IMAGE_INLINE_MAX = 600_000;

/** @param {import('../server/aia.js').Result} result */
function reply(result) {
  /** @type {any[]} */
  const content = [{ type: 'text', text: result.text }];
  if (result.image) content.push({ type: 'image', data: result.image.toString('base64'), mimeType: 'image/png' });
  if (result.files) {
    // Files that go together (a sprite sheet and its JSON): saved under their own names, and shown when not too big.
    const to = path.join(os.tmpdir(), `aia-${path.parse(result.files[0].name).name}`);
    fs.mkdirSync(to, { recursive: true });
    let room = IMAGE_INLINE_MAX;
    for (const { name, data } of result.files) {
      const file = path.join(to, name);
      fs.writeFileSync(file, data);
      const inline = typeof data === 'string' ? data.length <= FILE_INLINE_MAX : name.endsWith('.png') && data.byteLength <= room;
      if (inline && typeof data !== 'string') room -= data.byteLength;
      content.push({ type: 'text', text: `Saved to ${file}${inline ? '' : ' (too big to show here)'}.` });
      if (inline) content.push(typeof data === 'string' ? { type: 'text', text: data } : { type: 'image', data: Buffer.from(data).toString('base64'), mimeType: 'image/png' });
    }
  }
  if (result.file && (Buffer.isBuffer(result.file.data) || result.file.data.length > FILE_INLINE_MAX)) {
    const file = path.join(os.tmpdir(), `aia-${result.file.name}`);
    fs.writeFileSync(file, result.file.data);
    content.push({ type: 'text', text: `Saved to ${file}${Buffer.isBuffer(result.file.data) ? '' : ' (too big to read back here)'}.` });
  } else if (result.file) content.push({ type: 'text', text: result.file.data });
  return { content, ...(result.ok ? {} : { isError: true }) };
}

server.registerTool(
  'aia',
  {
    description:
      'Runs aia commands, one on each line, written as on the command line without the leading "aia". Many in one call ' +
      'are faster and better than one by one: they are all or nothing (a line that fails changes nothing, and the answer ' +
      'says which and why), each sees what the ones before did, and all are one step to undo. End with "render <doc>" and ' +
      'the image comes in the same answer. Work by zones: the head, look; the torso, look. For example:\n' +
      'path face hair tuft --points "200,120! 215,60 290,40! 258,75 260,120! Z" --fill #3a2a20\n' +
      'ellipse face eyes eye_l --box 210,180,60,50 --fill #ffffff\n' +
      'render face\n' +
      'One alone: "help", "guide start", ' +
      '"list", "show face", "ops face [{\\"op\\":\\"create\\",\\"type\\":\\"vector\\",\\"id\\":\\"face\\"}]" (a JSON batch ' +
      'needs no quoting), "undo face", "history face".',
    inputSchema: { command: z.string().describe('one command, or several, one on each line; for example: guide paths') },
  },
  async ({ command }) => run(command),
);

server.registerTool(
  'render',
  {
    description:
      'The document as a PNG image (the artboard as the editor draws it), to check the work by eye; the same as the ' +
      '"render" command (help render). The answer says which region of the artboard it shows and its scale. ' +
      'Measures in numbers: the command "bounds <doc>".',
    inputSchema: {
      doc: z.string().describe('document id'),
      width: z.number().int().positive().max(2000).optional().describe('width in px, 2000 at most (as the height); the artboard width by default, 800 for a closer look'),
      grid: z
        .union([z.boolean(), z.number().positive()])
        .optional()
        .describe('true: lines every round step, numbered in a margin in artboard units, to read places off; or the step, for example 50'),
      crop: z.string().optional().describe('a closer look: a region of the artboard "x,y,w,h", or ids "eye_l,eye_r" for the region around them'),
      only: z.string().optional().describe('ids, comma-separated: draw only these parts or layers, framed around them'),
      labels: z.boolean().optional().describe('name each element at its center and mark the named and shared points'),
      bones: z.boolean().optional().describe('draw the bones over the drawing, each with its name'),
      silhouette: z.boolean().optional().describe('all that is drawn in black on white, to check that the figure alone reads'),
      turn: z.string().optional().describe('a test pose, not saved: bones and degrees, "arm_l=30,neck=-10"'),
      clip: z.string().optional().describe('a clip to draw at a moment (at its end unless at or times say when)'),
      at: z.number().nonnegative().optional().describe('the moment of the clip or of the live script, in seconds'),
      times: z.string().optional().describe('several moments of the clip or of the live script, "0,0.25,0.5": a strip of frames side by side'),
      live: z.string().optional().describe('puppet clips played as an app plays them, stacked: "0 play idle; 0.5 play talk; 1 set look=1,0; 2 stop talk" (with at or times)'),
      say: z.string().optional().describe('a script acted as an app does, the text with its marks: "Hello {mood: happy} there {wave}" (8 moments of it, or at or times)'),
      param: z.string().optional().describe('params and values, "head_turn=0.5,viseme=o": the poses they blend show'),
    },
  },
  async ({ doc, width, grid, crop, only, labels, bones, silhouette, turn, clip, at, times, live, say, param }) =>
    run([
      'render',
      doc,
      ...(width ? ['--width', String(width)] : []),
      ...(grid === true ? ['--grid'] : typeof grid === 'number' ? ['--grid', String(grid)] : []),
      ...(crop ? ['--crop', crop] : []),
      ...(only ? ['--only', only] : []),
      ...(labels ? ['--labels'] : []),
      ...(bones ? ['--bones'] : []),
      ...(silhouette ? ['--silhouette'] : []),
      ...(turn ? ['--turn', turn] : []),
      ...(clip ? ['--clip', clip] : []),
      ...(at !== undefined ? ['--at', String(at)] : []),
      ...(times ? ['--times', times] : []),
      ...(live ? ['--live', live] : []),
      ...(say ? ['--say', say] : []),
      ...(param ? ['--param', param] : []),
    ]),
);

await server.connect(new StdioServerTransport());
