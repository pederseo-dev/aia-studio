// The `aia` commands of one topic. Output and measures: a file to use elsewhere (export), a picture to check by eye
// (render: with a grid, a closer look or only some parts) and where things are, in numbers (bounds).

import path from 'node:path';
import { findObject, subtree } from '../../src/core/document.js';
import { createName } from '../../src/core/component.js';
import { undescribedIn } from '../../src/core/contract.js';
import { toSvg } from '../../src/core/draw.js';
import { apply as applyMatrix, IDENTITY, verticesOf } from '../../src/core/geometry.js';
import { measure, outOf, unionBox } from '../../src/core/measure.js';
import { contractOf } from '../../src/core/contract.js';
import { PERSONALITY_FILE } from '../../src/core/personality.js';
import { voiceOf } from '../../src/core/voice.js';
import { framesNote } from '../../src/core/drawings.js';
import { isDrawn, variantsHolding } from '../../src/core/switches.js';
import { worldOf } from '../../src/core/transform.js';
import { resolveDoc } from '../../src/core/points.js';
import { kindOf } from '../../src/core/shapes.js';
import { boneColor, bonesOnArtboard, posedDoc, targetsOf } from '../../src/core/skeleton.js';
import { isLive, momentFlags, momentText, momentValues, sayText } from './moment.js';
import { boneText, shortTexts, turnsFlag } from './bones.js';
import { svgToPng } from '../png.js';
import { EXPORT_FORMATS, exportFile } from '../export.js';
import { AiaError, boxLine, ok, short } from './common.js';

/** What bounds says of a Target its bone reaches. @param {ReturnType<typeof targetsOf>[number] | undefined} t @param {boolean} posed */
const targetText = (t, posed) => `Target ${t?.target}${posed ? ', reached' : ''}${t && t.apart > 0.5 ? ` (its tip keeps ${short(Math.round(t.apart * 10) / 10)} px from that joint, as at rest)` : ''}`;

/**
 * @typedef {import('./common.js').Command} Command
 * @typedef {import('./common.js').Context} Context
 * @typedef {import('../../src/core/operations.js').Operation} Operation
 * @typedef {import('../../src/core/document.js').Doc} Doc
 * @typedef {import('../../src/core/document.js').DocObject} DocObject
 * @typedef {import('../../src/core/geometry.js').Box} Box
 * @typedef {import('../../src/core/geometry.js').Point} Point
 */

const RENDER_MAX = 2000;
/** The flags each export format takes (besides --format and --out); another one is refused, not ignored. */
const EXPORT_FLAGS = /** @type {Record<import('../export.js').ExportFormat, string[]>} */ ({
  png: ['scale', 'background', 'context'],
  svg: ['background', 'context'],
  html: ['clip'],
  json: ['resolved'],
  component: ['voice', 'ears', 'personality'],
  'test-page': ['voice', 'ears'],
  aia: [],
  runtime: [],
  project: [],
  mp4: ['clip', 'fps', 'scale', 'background'],
  webm: ['clip', 'fps', 'scale', 'background'],
  gif: ['clip', 'fps', 'scale', 'background'],
  sprites: ['clips', 'fps', 'scale', 'padding', 'pivot', 'switch', 'tint'],
});

/** Endings of files a sprite sheet is not. */
const OTHER_FILES = /^\.(gif|svg|jpe?g|webp|webm|mp4|html?|js|aia|aiaproj|zip)$/i;

/** The flags only a sprite sheet takes, with its files' name from --out. @param {Record<string, string | true>} flags */
function sheetFlags(flags) {
  const { clips, padding, pivot, out } = flags;
  const values = { clips: 'walk,hit', pivot: 'foot_l.sole', switch: 'hat=straw', tint: 'shirt' };
  for (const [flag, example] of Object.entries(values)) if (flags[flag] === true) throw new AiaError(`--${flag} needs a value: --${flag} ${example}`);
  const words = (/** @type {string | true | undefined} */ value) => (typeof value === 'string' ? value.split(',').map((c) => c.trim()).filter(Boolean) : undefined);
  const list = words(clips);
  if (list && !list.length) throw new AiaError('--clips names the clips of the sheet: --clips walk,hit');
  if (padding !== undefined && !/^\d+$/.test(String(padding))) throw new AiaError('--padding is a whole number of px, 0 or more');
  const tint = words(flags.tint);
  if (tint && !tint.length) throw new AiaError('--tint names the parts or layers the game colors: --tint shirt,sleeve_l');
  const pairs = words(flags.switch)?.map((pair) => pair.split('=').map((w) => w.trim()));
  if (pairs?.some((p) => p.length !== 2 || !p[0] || !p[1]) || pairs?.length === 0) throw new AiaError('--switch takes switches and their variant: --switch hat=straw,mouth=smile');
  let name;
  if (typeof out === 'string') {
    const extension = path.extname(out);
    if (OTHER_FILES.test(extension)) throw new AiaError(`--out names two files, a .png and a .json: --out ${path.basename(out, extension)}`);
    // Any other ending is part of the name (hero.v2).
    name = path.basename(out, /^\.(png|json)$/i.test(extension) ? extension : '');
    if (!name || name.startsWith('.') || /[\\/]$/.test(out)) throw new AiaError('--out names the files: --out game/hero writes hero.png and hero.json in game');
  }
  return {
    ...(list ? { clips: list } : {}),
    ...(padding === undefined ? {} : { padding: Number(padding) }),
    ...(typeof pivot === 'string' ? { pivot } : {}),
    ...(tint ? { tint } : {}),
    ...(pairs ? { switches: Object.fromEntries(pairs) } : {}),
    ...(name ? { name } : {}),
  };
}

/** From this side on, in px, some old phones and tablets cannot take a picture. */
const SHEET_BIG = 2048;

/** What a sprite sheet has, as the answer says it. @param {NonNullable<import('../../src/core/export.js').ExportFile['sprites']>} plan @param {{ name: string }[]} files */
function sheetText(plan, files) {
  const { frames, tags, width, height, sheet, pivot } = plan;
  const lines = tags.map((t) => {
    const n = t.to - t.from + 1;
    const shown = frames.slice(t.from, t.to + 1).map((f) => f.ms);
    const [least, most] = [Math.min(...shown), Math.max(...shown)];
    const plays = t.pose ? 'a pose' : `${short(shown.reduce((a, b) => a + b) / 1000)} s, ${t.loop}${t.loop === 'pingpong' ? ' (the way there: the game plays it back)' : ''}`;
    return `  ${t.name}: ${n} ${n === 1 ? 'frame' : 'frames'} (${t.from}${n === 1 ? '' : `-${t.to}`}) of ${least === most ? least : `${least}-${most}`} ms, ${plays}`;
  });
  for (const t of tags) if (t.jumps) lines.push(`Note: ${t.name} loops but does not end as it starts, so its cycle will jump: key its end as its start.`);
  if (plan.darkTint) lines.push('Note: what is tinted is dark, so every color will come out dark: draw it in white or a light gray.');
  if (Math.max(sheet.width, sheet.height) > SHEET_BIG) lines.push(`Note: a side over ${SHEET_BIG} px may not load on old tablets: a smaller --scale or --fps, or fewer clips.`);
  const memory = Math.round((sheet.width * sheet.height * 4) / 104857.6) / 10;
  return (
    `${files.map((f) => f.name).join(', ').replace(/, ([^,]*)$/, ' and $1')}: ${frames.length} ${frames.length === 1 ? 'frame' : 'frames'} of ${width} × ${height} px in a sheet of ` +
    `${sheet.width} × ${sheet.height} px (${memory} MB in memory once loaded${plan.tint ? ', and as much for the tint' : ''}); pivot ${pivot.x},${pivot.y} in each frame.${lines.length ? `\n${lines.join('\n')}` : ''}`
  );
}

/** @param {Context} ctx @returns {Record<string, Command>} */
export function outputCommands(ctx) {
  const { store, ORIGIN, need, number, points } = ctx;
  return {
    export: {
      usage: 'aia export <doc> [id…] --format png|svg|html|json|component|test-page|aia|runtime|project|mp4|webm|gif|sprites [--clip scene] [--clips c,…] [--fps n] [--scale n] [--background none] [--context] [--resolved] [--padding px] [--pivot part.point|x,y] [--switch s=variant,…] [--tint id,…] [--voice none] [--ears] [--personality none] [--out file]',
      checksFlags: true,
      summary: 'The document, or some of its parts and layers, as a file to use outside aia-studio',
      details:
        'png: the drawing as an image, --scale px per unit (1 by default; 2 for a sharper one). svg: the same drawing as\n' +
        'vector graphics. --background none leaves them clear instead of the document’s background. html: one page that\n' +
        'plays a scene over and over in any browser with nothing else (--clip, or the first scene; none: the setup, still;\n' +
        'its window.player plays what is asked), with the same drawing code as the editor. json: the\n' +
        'objects as they are saved, with what is inside them (--resolved: shared points with their x, y).\n' +
        'component: the puppet for an app, in a .zip (--out puppet.zip) with a guide to mount it, a conversation that works and the\n' +
        'licences; --out app/puppet.js writes only the component and its voice and ears beside it. With no --out, all of it in a\n' +
        'temp folder. The component is one <doc>.js with the drawing and what moves it inside: import { createPuppet, contract,\n' +
        'instructions } from "./puppet.js"; createPuppet(element).perform("Hello {wave}") acts a script (text with marks).\n' +
        'contract is what it takes and instructions the same as text, for the prompt of the app’s AI; its top says the rest.\n' +
        'With a voice (aia voice <doc> babble, or normal or expressive, which speak Spanish), perform says the script too. The\n' +
        'normal voice is a second file, <doc>.voice (14 MB), that goes beside the .js; the expressive one, two: <doc>.voice and\n' +
        '<doc>-2.voice (60 MB). --voice none leaves it out: it acts in silence, or with the app’s own audio. --ears makes it listen:\n' +
        'character.listen({ onSaid }) gives the app what a person says into the microphone, as text, in the browser (Spanish, English, Italian\n' +
        'or Portuguese), and it does not hear itself; two files more, <doc>.ears and <doc>-2.ears (35 MB). It calls no AI: the app does.\n' +
        'Who the character is (aia personality) goes in the .zip as personality.md, apart from the component, for the app to use or not;\n' +
        '--personality none leaves it out.\n' +
        'test-page: one page to try that component, script box included, from a double click (--voice none, --ears too: all goes inside).\n' +
        'The advanced way, for many characters or characters loaded as data, is aia and runtime.\n' +
        'aia: the file an app loads to have the character live: the document as it plays, its pictures inside (no\n' +
        'history). runtime: aia-runtime.js, the script that plays it in any web page with no dependencies\n' +
        '(aiaRuntime.load(svg, "character.aia"), then perform, play, stop, set and contract; its top says how). These four\n' +
        'are for the whole document, without ids.\n' +
        'project: the document with its history and all its pictures (<id>.aiaproj), to open in aia-studio again (the\n' +
        'web version or another computer): aia import <file>, or Open project file… in the editor. Without ids.\n' +
        'mp4, webm, gif: a scene of Animate as a video, from its start to its end (a loop once round). --clip says\n' +
        'which scene (needed when there are several), --fps its frames a second (30; a gif 15), --scale px per unit\n' +
        '(1). --background none: clear, in a webm or a gif (an mp4 has no clear). Whole artboard, without ids.\n' +
        'sprites: a sprite sheet for a 2D game: every frame of --clips walk,hit (scenes, puppet clips or poses, in that\n' +
        'order; none: the drawing, still) in one clear PNG, and a JSON in Aseprite’s array form that says where each\n' +
        'frame is, how many ms it shows and which frames are each clip’s (frameTags). All the frames have one size and\n' +
        'the same place, so the character does not shake from one clip to another. --fps 12 by default, --scale px\n' +
        'per unit, --padding clear px between frames (2). A loop leaves out its end (its start again); once has both\n' +
        'ends, so it shows one frame longer than the clip; a pingpong is only the way there, and the game plays it back.\n' +
        'The fps fits each clip’s length in whole frames, so it may change a little. --pivot foot_l.sole (a named point) or\n' +
        '400,560 (a place on the artboard) is what the game puts on the ground, in the JSON’s "pivot" slice: say it, as\n' +
        'without it the pivot is the frame’s bottom center, which changes with the clips. A named point is taken where it is\n' +
        'in the setup, not followed as the clips move it. --out hero writes hero.png\n' +
        'and hero.json. Up to 4096 px a side.\n' +
        '--switch hat=straw shows that variant in the sheet, as if the document had it (which does not change); a clip\n' +
        'that keys the switch wins. --tint shirt,sleeve_l adds hero.tint.png, laid out the same (meta.tintImage): only\n' +
        'what is seen of those parts, in grays, outline included. The game mixes both sheets with a color, so one drawing\n' +
        'gives shirts of any color: draw them in white or a light gray, as a dark one stays dark. The code for the game\n' +
        '(playing a tag, the pivot, coloring with clean edges) is in aia guide sprites.\n' +
        'With ids, only those objects (and what is inside them) are drawn, framed around them with room for their\n' +
        'strokes; --context draws everything in that frame instead. The editor’s Export section does the same.\n' +
        'From the CLI the file goes to --out, or to the temp folder (the path is printed); over MCP a png comes back\n' +
        'as an image, a sprite sheet is saved to the temp folder and shown, and the other formats come as text, or saved\n' +
        'to the temp folder when big (the path is said).\n' +
        'Each format takes only its own flags; another is refused. A still moment of a clip or a pose as an image is\n' +
        'aia render <doc> --clip <clip> --at t --out file.png.\n' +
        'Examples: aia export face head eye_l eye_r --format png --scale 2 --background none;\n' +
        'aia export demo --format mp4 --clip intro;\n' +
        'aia export hero --format sprites --clips walk_down,walk_side,hit --scale 3 --pivot foot_l.sole --out game/hero',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const format = args.flags.format ?? 'svg';
        if (typeof format !== 'string' || !EXPORT_FORMATS.includes(/** @type {any} */ (format))) throw new AiaError(`--format is one of: ${EXPORT_FORMATS.join(', ')}`);
        for (const flag of Object.keys(args.flags)) {
          if (flag === 'format' || flag === 'out' || EXPORT_FLAGS[/** @type {import('../export.js').ExportFormat} */ (format)].includes(flag)) continue;
          const moment = ['at', 'times', 'param', 'live', 'say', 'turn'].includes(flag) ? ' (a moment of a clip as an image: aia render <doc> --clip <clip> --at t --out file.png)' : '';
          throw new AiaError(`--${flag} does nothing for ${format}${moment}; ${format} takes ${EXPORT_FLAGS[/** @type {import('../export.js').ExportFormat} */ (format)].map((f) => `--${f}`).join(', ') || 'no other flags'}`);
        }
        const background = args.flags.background;
        if (background !== undefined && background !== 'none') throw new AiaError('--background takes only none (by default it is the document’s)');
        const sheet = format === 'sprites' ? sheetFlags(args.flags) : {};
        const { document } = await store.get(id, ORIGIN);
        if (args.flags.voice !== undefined && args.flags.voice !== 'none') throw new AiaError('--voice takes only none, to leave it out (which voice it has is the character’s: aia voice)');
        if (args.flags.personality !== undefined && args.flags.personality !== 'none') throw new AiaError('--personality takes only none, to leave it out (aia personality <doc> "…" writes it)');
        const voice = args.flags.voice === 'none' ? null : voiceOf(document);
        const out = format === 'component' && typeof args.flags.out === 'string' ? path.parse(args.flags.out) : null;
        if (out && !(['.js', '.zip'].includes(out.ext) && out.name)) throw new AiaError(`--out is the component with what goes beside it, ${out.name || id}.js, or all of it with its guide, ${out.name || id}.zip`);
        const file = await exportFile(store, id, document, {
          format: /** @type {import('../export.js').ExportFormat} */ (format),
          ids: args.positional.slice(1),
          scale: number(args, 'scale') ?? 1,
          background: background !== 'none',
          around: args.flags.context === true,
          resolved: args.flags.resolved === true,
          ...(typeof args.flags.clip === 'string' ? { clip: args.flags.clip } : {}),
          ...(number(args, 'fps') === undefined ? {} : { fps: number(args, 'fps') }),
          ...sheet,
          ...(out ? { name: out.name } : {}),
          voice: voice !== null,
          ears: args.flags.ears === true,
          personality: args.flags.personality !== 'none',
        });
        const uneven = file.sprites && number(args, 'fps') !== undefined ? framesNote(document, Number(number(args, 'fps'))) : '';
        if (file.sprites && file.files) return { ok: true, text: `${sheetText(file.sprites, file.files)}${uneven && `\nNote: ${uneven}`}`, files: file.files };
        const { x, y, width, height } = file.box;
        const main = file.files?.[0] ?? file;
        const size = typeof main.data === 'string' ? main.data.length : main.data.byteLength;
        const kb = `${main.name}: ${Math.round(size / 102.4) / 10} KB`;
        const v = file.video;
        const beside = (/** @type {string} */ what) => {
          const its = (file.files ?? []).filter((f) => f.name.endsWith(`.${what}`));
          return its.length ? ` The ${what === 'ears' ? 'ears are' : 'voice is'} ${its.map((f) => `${f.name} (${(f.data.length / 1e6).toFixed(1)} MB)`).join(' and ')}: keep ${its.length > 1 ? 'them' : 'it'} beside the .js.` : '';
        };
        const lacking = format === 'component' ? undescribedIn(document) : [];
        const driven = Object.values(contractOf(document));
        const still = format !== 'component' ? '' : !driven.length ? '\nNothing to drive: it has no param nor puppet clip, so a script moves nothing (aia guide animation).' : !driven.some((e) => e.type === 'lipsync') ? '\nIts mouth does not move with what it says: no param is the lipsync (aia param <doc> viseme --lipsync).' : '';
        const text = v
          ? `${kb}, the scene ${v.scene}: ${short(v.seconds)} s, ${v.frames} frames at ${v.fps} fps, ${v.width} × ${v.height} px.${framesNote(document, v.fps) && `\nNote: ${framesNote(document, v.fps)}`}`
          : format === 'component'
            ? `${kb}, the character as a component: import { ${createName(id)}, contract, instructions } (how to use it is at its top; --format test-page tries it).` +
              (voice ? `\nIt speaks with its own voice (${voice.kind}).${beside('voice')}` : voiceOf(document) ? '\nIts voice is left out: it acts in silence.' : '') +
              (args.flags.ears ? `\nIt listens: character.listen({ onSaid }).${beside('ears')}` : '') +
              (file.kit?.some((f) => f.name === PERSONALITY_FILE) && out?.ext !== '.js' ? `\nWho it is goes apart, in ${PERSONALITY_FILE}.` : '') +
              (lacking.length ? `\nNo description: ${lacking.join(', ')}. The app’s AI chooses by it: add one with --description.` : '') +
              still
          : format === 'test-page'
            ? `${kb}, a page to try the component: it opens with a double click.`
          : format === 'aia'
            ? `${kb}, the whole document as an app plays it (aia contract says what it takes).`
            : format === 'runtime'
              ? `${kb}, the runtime that plays a .aia in a web page (how to use it is at its top).`
              : format === 'project'
                ? `${kb}, the document with its history and pictures, to open again with aia import or Open project file….`
                : `${kb}, the region ${x},${y},${width},${height} of the artboard.`;
        if (out?.ext === '.zip') return { ok: true, text: `${text}\nREADME.md in the .zip says how to mount it.`, file: { name: file.name, data: Buffer.from(/** @type {Uint8Array} */ (file.data)) } };
        if (file.files) return { ok: true, text, files: out ? file.files : file.kit ?? file.files };
        if (format === 'png' && Buffer.isBuffer(file.data)) return { ok: true, text, image: file.data, name: file.name };
        return { ok: true, text, file: { name: file.name, data: Buffer.isBuffer(file.data) ? file.data : String(file.data) } };
      },
    },

    render: {
      usage: 'aia render <doc> [--width N] [--grid [step]] [--crop x,y,w,h | <id>,…] [--only <id>,…] [--labels] [--bones] [--silhouette] [--turn bone=deg,…] [--clip c [--at t | --times a,b,…]] [--live "script" --at t | --times a,b,…] [--say "text" [--at t | --times a,b,…]] [--param p=v,…] [--out file.png]',
      summary: 'A PNG of the document, to check your work by eye; with a grid, a closer look, or only some parts',
      details:
        'The image is the artboard as the editor and the export draw it, --width px wide (the artboard’s width by\n' +
        `default; 800 for a closer look; neither side goes over ${RENDER_MAX} px: for more, aia export --scale). The\n` +
        'answer says which region of the artboard it shows and its scale.\n' +
        '--grid draws lines every step units (a round step by itself, or --grid 50) and numbers them in a margin on the\n' +
        'top and left, in artboard units: read places off it as you would off a ruler.\n' +
        '--crop x,y,w,h shows only that region of the artboard, bigger; --crop eye_l (or eye_l,eye_r) shows the\n' +
        'region around those objects, with what is around them.\n' +
        '--only eye_l,pupil_l draws only those parts or layers (and what is inside them), framed around them.\n' +
        '--labels names each element at its center, marks the named points (labeled) and the shared ones (rings).\n' +
        '--silhouette fills all that is drawn with black on white, to see whether the figure alone tells who it is and what it\n' +
        'does; with a clip or a script too, and with --width 80 as small as it may be seen. --only leaves the scenery out.\n' +
        '--bones draws the bones over the drawing, as the editor shows them, each with its name and color.\n' +
        '--turn arm_l=30,neck=-10 turns those bones by those degrees from the setup (clockwise), to see how what is\n' +
        'bound to them follows; the document does not change.\n' +
        '--clip wave --at 0.3 draws a clip at a moment (at its end without --at); --times 0,0.3,0.6,0.9 draws a strip of\n' +
        'frames side by side in one image, each with its time, to see the motion. --param head_turn=0.5,viseme=o sets\n' +
        'params, so the poses they blend show (aia guide animation).\n' +
        '--live "0 play idle; 0.5 play talk; 1 set look=1,0; 2 stop talk" plays puppet clips as an app does, stacked,\n' +
        'each coming in and going out with its fade; --at or --times say which moments to draw, and the answer says what\n' +
        'plays at each one and its weight. Steps: <time> play <clip>, <time> stop [<clip>] (none: all), <time> set p=v,….\n' +
        '--say "Hello {mood: happy} good to see you! {wave}" acts a script as an app does: the text moves the mouth (the\n' +
        'lipsync param), and each mark is done when the text reaches it. Nothing starts by itself. With no\n' +
        '--at or --times, 8 moments from start to end. The answer says when each mark comes and which were ignored, and\n' +
        'why (aia guide animation, Scripts).\n' +
        'From the CLI it is saved to --out, or to aia-<doc>.png in the temp folder (the path is printed); over MCP it\n' +
        'comes back as an image. Measures in numbers: aia bounds.\n' +
        'Example: aia render face --crop eye_l --grid',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const stored = (await store.get(id, ORIGIN)).document;
        const turns = turnsFlag(stored, args.flags.turn);
        const moment = momentFlags(stored, args.flags);
        const times = moment?.times ?? [0];
        // With --turn, a clip or params, everything below sees the drawing as they pose it (the first time of a strip).
        const frames = times.map((t) => posedDoc(stored, momentValues(stored, moment, t, turns)));
        const document = frames[0];
        if (frames.length > 1 && (args.flags.grid !== undefined || args.flags.labels !== undefined)) throw new AiaError('--grid and --labels go on one moment, not on a strip of --times');
        const artboard = { x: 0, y: 0, width: Number(document.meta.width ?? 800), height: Number(document.meta.height ?? 600) };
        const only = idList(document, args.flags.only, '--only');
        /** @type {Box} */
        let region = artboard;
        if (typeof args.flags.crop === 'string') {
          const words = args.flags.crop.split(',').map((v) => v.trim());
          const numbers = words.map(Number);
          if (words.every((w) => w !== '' && Number.isFinite(Number(w))) && numbers.length !== 4) throw new AiaError('--crop x,y,w,h takes 4 numbers (or ids: --crop eye_l)');
          if (numbers.length === 4 && numbers.every(Number.isFinite)) {
            if (numbers[2] <= 0 || numbers[3] <= 0) throw new AiaError('--crop x,y,w,h needs a width and a height above 0');
            region = { x: numbers[0], y: numbers[1], width: numbers[2], height: numbers[3] };
          } else region = framedAll(frames, /** @type {string[]} */ (idList(document, args.flags.crop, '--crop')));
        } else if (args.flags.crop !== undefined) throw new AiaError('--crop is x,y,w,h or ids: --crop 300,200,200,150 or --crop eye_l');
        else if (only) region = framedAll(frames, only);
        const whole = region === artboard;
        const silhouette = args.flags.silhouette === true;
        if (frames.length > 1) return strip(id, frames, times, region, whole, { only, silhouette, bones: args.flags.bones === true, width: number(args, 'width'), assets: await store.assetUrls(id, document), moment: /** @type {any} */ (moment), stored });
        const asked = number(args, 'width');
        let width = Math.min(RENDER_MAX, asked ?? (whole ? artboard.width : 800));
        // The height stays within the limit too.
        width = Math.max(1, Math.min(width, Math.floor((RENDER_MAX * region.width) / region.height)));
        const unit = region.width / width; // artboard units per image px
        const step = gridStep(args.flags.grid, region);
        const assets = await store.assetUrls(id, document);
        const inner = drawnIn(document, region, { assets, only, silhouette });
        const labels = args.flags.labels === true ? labelMarks(document, unit, only) : '';
        const bones = args.flags.bones === true ? boneMarks(document, unit) : '';
        const margin = step ? RULER * unit : 0;
        const view = { x: region.x - margin, y: region.y - margin, width: region.width + margin, height: region.height + margin };
        const outWidth = Math.round(width + (step ? RULER : 0));
        const outHeight = Math.round((outWidth * view.height) / view.width);
        const grid = step ? gridMarks(region, step, unit) : '';
        const svg =
          `<svg xmlns="http://www.w3.org/2000/svg" width="${outWidth}" height="${outHeight}" viewBox="${view.x} ${view.y} ${view.width} ${view.height}">` +
          (step ? `<rect x="${view.x}" y="${view.y}" width="${view.width}" height="${view.height}" fill="#ececf0"/>` : '') +
          (step && !whole ? `<rect x="${region.x}" y="${region.y}" width="${region.width}" height="${region.height}" fill="#ffffff"/>` : '') +
          `${inner}${grid}${bones}${labels}</svg>`;
        const image = svgToPng(svg, outWidth, { text: !!labels || !!step || !!bones });
        const zoom = 1 / unit;
        const scaleText = Math.abs(zoom - 1) < 0.005 ? '1 px = 1 unit' : zoom > 1 ? `1 unit = ${round(zoom)} px (${round(zoom)}×)` : `1 px = ${round(unit)} units`;
        const shows = whole ? `the whole artboard (${artboard.width} × ${artboard.height})` : `the region ${round(region.x)},${round(region.y)},${round(region.width)},${round(region.height)} of the ${artboard.width} × ${artboard.height} artboard`;
        const turned = turns ? Object.entries(turns).map(([b, d]) => `${b} ${d > 0 ? '+' : ''}${d}°`).join(', ') : '';
        const posedAt = moment ? momentText(stored, moment, moment.clip || isLive(moment) ? times[0] : undefined) : '';
        const notes = [step ? `grid every ${step} units, numbered on the top and left` : '', only ? `only ${only.join(', ')}` : '', silhouette ? 'as a silhouette' : '', posedAt, turned ? `bones turned: ${turned} (not saved)` : ''].filter(Boolean);
        return { ok: true, text: `${id}: ${outWidth} × ${outHeight} px showing ${shows}; ${scaleText}${asked && width < Math.floor(asked) ? `; --width ${asked} would go over the limit, ${RENDER_MAX} px a side (aia export --scale makes bigger ones, --crop looks closer)` : ''}${notes.length ? `; ${notes.join('; ')}` : ''}.${moment?.say === undefined ? '' : `\n${sayText(stored, moment.say)}`}`, image, name: `${id}.png` };
      },
    },

    bounds: {
      usage: 'aia bounds <doc> [id…] [--turn bone=deg,…] [--clip c [--at t]] [--live "script" --at t] [--say "text" --at t] [--param p=v,…]',
      summary: 'Where parts and layers are on the artboard: the box and center of each, in numbers',
      details:
        'Each box is x,y,width,height on the artboard, as --box takes it, around what is drawn (curves where they go,\n' +
        'not where their handles reach; strokes not counted), through every layer transform. Without ids it lists\n' +
        'every layer and part, inside each other; a part of a shape says which (fill or stroke). Hidden ones are\n' +
        'measured where they would be, and marked. The commands that take a place take\n' +
        'these. Only the vertices that aia ops and aia show give are in the layer’s own coordinates: a layer where they\n' +
        'differ says so.\n' +
        'A bone says where its joint and tip are, and whether it reaches its Target at that moment. --turn measures with bones turned, as render --turn draws them;\n' +
        '--clip, --at, --live, --say and --param measure a moment of the animation, as render draws it.\n' +
        'Example: aia bounds face head eye_l eye_r',
      run: async (args) => {
        const id = need(args, 0, 'the document id');
        const stored = (await store.get(id, ORIGIN)).document;
        const turns = turnsFlag(stored, args.flags.turn);
        const moment = momentFlags(stored, args.flags);
        if (moment && moment.times.length > 1) throw new AiaError('bounds measures one moment: say which with --at t (a strip of moments is aia render’s)');
        const document = posedDoc(stored, momentValues(stored, moment, moment?.times[0] ?? 0, turns));
        const ids = args.positional.slice(1);
        for (const n of ids) if (!findObject(document, n)) throw new AiaError(`${id} has no object "${n}"`);
        const resolvedDoc = resolveDoc(document);
        /** @param {DocObject} o */
        const depth = (o) => {
          let d = 0;
          for (let p = o.parent; p; p = findObject(document, p)?.parent ?? null) d++;
          return d;
        };
        const targets = new Map(targetsOf(stored).map((t) => [t.bone, t]));
        const short = moment || turns ? shortTexts(stored, document) : new Map();
        const lines = measure(document, ids.length ? ids : undefined).map((m) => {
          const object = /** @type {DocObject} */ (findObject(resolvedDoc, m.id));
          const indent = ids.length ? '' : '  '.repeat(depth(object));
          if (object.type === 'bone') return `${indent}${boneText(document, object)} (bone${object.parent && findObject(stored, object.parent)?.type === 'bone' ? `, inside ${object.parent}` : ''})${targets.has(object.id) ? `; ${short.get(object.id) ?? targetText(targets.get(object.id), !!(moment || turns))}` : ''}`;
          const kind = object.type === 'path' ? kindOf(object) : object.type === 'skeleton' ? 'bone' : object.type;
          const what =
            kind === 'element' ? '' : kind === 'fill' || kind === 'stroke' ? ` (a shape’s ${kind})` : ` (${kind} layer${worldOf(stored, m.id).some((v, i) => Math.abs(v - IDENTITY[i]) > 1e-9) ? ', transformed, or in one that is: the vertices in show and ops are in its own coordinates' : ''})`;
          return `${indent}${boxLine(m)}${what}`;
        });
        const artboard = `${document.meta.width ?? 800} × ${document.meta.height ?? 600}`;
        if (!lines.length) return ok(`${id} is empty (artboard ${artboard}).`);
        const at = moment ? momentText(stored, moment, moment.clip || isLive(moment) ? moment.times[0] : undefined) : '';
        const posedAt = !moment ? '' : isLive(moment) ? ` ${at[0].toUpperCase()}${at.slice(1)}.` : ` At ${at}.`;
        return ok(`Artboard ${artboard}.${posedAt} Boxes are x,y,width,height on it:\n${lines.join('\n')}`);
      },
    },
  };
}


/**
 * The bones over the drawing (aia render --bones), as the editor draws them: a thin diamond from a round joint, each in
 * its color (boneColor), with its name.
 * @param {Doc} doc posed @param {number} unit artboard units per image px
 */
function boneMarks(doc, unit) {
  /** @type {string[]} */
  const marks = [];
  /** @param {string} text */
  const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  for (const layer of doc.objects) {
    if (layer.type !== 'skeleton' || !isDrawn(doc, layer)) continue;
    const placed = bonesOnArtboard(doc, layer);
    for (const { bone, joint, tip } of placed) {
      // Its Target: a dotted line to it.
      const to = placed.find((b) => b.bone.id === bone.target);
      if (to) marks.push(`<path d="M${(joint.x + tip.x) / 2} ${(joint.y + tip.y) / 2}L${to.joint.x} ${to.joint.y}" fill="none" stroke="#f0a23a" stroke-width="${1.6 * unit}" stroke-dasharray="${3 * unit}"/><circle cx="${to.joint.x}" cy="${to.joint.y}" r="${7 * unit}" fill="none" stroke="#f0a23a" stroke-width="${1.6 * unit}" stroke-dasharray="${3 * unit}"/>`);
      const color = boneColor(doc, bone.id);
      const dx = tip.x - joint.x;
      const dy = tip.y - joint.y;
      const long = Math.hypot(dx, dy) || 1;
      const wide = Math.min(5 * unit, long * 0.2);
      const at = Math.min(long * 0.2, 16 * unit);
      /** @param {number} s */
      const side = (s) => `${joint.x + (dx / long) * at - (dy / long) * wide * s},${joint.y + (dy / long) * at + (dx / long) * wide * s}`;
      marks.push(`<polygon points="${joint.x},${joint.y} ${side(1)} ${tip.x},${tip.y} ${side(-1)}" fill="${color}" fill-opacity="0.45" stroke="${color}" stroke-width="${1.2 * unit}"/>`);
      marks.push(`<circle cx="${joint.x}" cy="${joint.y}" r="${3 * unit}" fill="#ffffff" stroke="${color}" stroke-width="${1.2 * unit}"/>`);
      marks.push(`<text x="${(joint.x + tip.x) / 2}" y="${(joint.y + tip.y) / 2 - 7 * unit}" font-family="Arial" font-size="${11 * unit}" fill="${color}" stroke="#ffffff" stroke-width="${3 * unit}" paint-order="stroke" text-anchor="middle">${escape(bone.id)}</text>`);
    }
  }
  return marks.join('');
}

/** Pixels of the margin where the grid's numbers go. */
const RULER = 34;

/** @param {number} n */
const round = (n) => Math.round(n * 100) / 100 || 0;

/**
 * Ids from a flag ("eye_l,pupil_l"), each one checked; undefined when the flag is not given.
 * @param {Doc} doc @param {string | true | undefined} value @param {string} flag
 */
function idList(doc, value, flag) {
  if (value === undefined) return undefined;
  if (value === true || !value.trim()) throw new AiaError(`${flag} needs ids, comma-separated: ${flag} eye_l,pupil_l`);
  const ids = value.split(',').map((v) => v.trim()).filter(Boolean);
  for (const n of ids) if (!findObject(doc, n)) throw new AiaError(`there is no object "${n}" (${flag})`);
  return ids;
}

/**
 * The region around some objects, with room around them (a fifth of their size, at least 10 units), never thinner
 * than a third of its length, so a line still shows its surroundings.
 * @param {Doc} doc @param {string[]} ids @returns {Box}
 */
function framed(doc, ids) {
  const box = unionBox(measure(doc, ids).map((m) => m.box));
  if (!box) throw new AiaError(`${ids.join(', ')} ${ids.length === 1 ? 'draws' : 'draw'} nothing to frame`);
  const long = Math.max(box.width, box.height, 1);
  const pad = Math.max(10, long / 5);
  const width = Math.max(box.width + 2 * pad, long / 3);
  const height = Math.max(box.height + 2 * pad, long / 3);
  // Whole numbers, so the answer reads clean.
  const x = Math.floor(box.x + box.width / 2 - width / 2);
  const y = Math.floor(box.y + box.height / 2 - height / 2);
  return { x, y, width: Math.ceil(box.x + box.width / 2 + width / 2) - x, height: Math.ceil(box.y + box.height / 2 + height / 2) - y };
}

/**
 * The region around some objects in every frame of a strip (or the one moment). @param {Doc[]} frames @param {string[]} ids @returns {Box}
 */
function framedAll(frames, ids) {
  const box = /** @type {Box} */ (unionBox(frames.map((doc) => framed(doc, ids))));
  return { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.width), height: Math.ceil(box.height) };
}

/**
 * What is drawn in a region, as the inside of an SVG; as a silhouette, all of it black on white (render --silhouette).
 * @param {Doc} doc @param {Box} region
 * @param {{ assets: Record<string, string>, only?: string[], silhouette: boolean }} options
 */
function drawnIn(doc, region, { assets, only, silhouette }) {
  const shown = silhouette ? { ...doc, meta: { ...doc.meta, background: null } } : doc;
  const drawn = toSvg(shown, { assetUrl: (src) => assets[src] ?? null, only, region, out: outOf(shown, region) });
  const inner = drawn.slice(drawn.indexOf('>') + 1, drawn.lastIndexOf('</svg>'));
  if (!silhouette) return inner;
  const box = `x="${region.x}" y="${region.y}" width="${region.width}" height="${region.height}"`;
  return (
    `<rect ${box} fill="#ffffff"/><filter id="silhouette" filterUnits="userSpaceOnUse" ${box}>` +
    `<feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"/></filter><g filter="url(#silhouette)">${inner}</g>`
  );
}

/** Pixels under each frame of a strip, for its time. */
const STRIP_LABEL = 22;

/**
 * A strip of frames (render --times): each moment of the clip drawn in the same region, side by side, its time under it.
 * @param {string} id @param {Doc[]} frames posed @param {number[]} times @param {Box} region @param {boolean} whole
 * @param {{ only?: string[], silhouette: boolean, bones: boolean, width?: number, assets: Record<string, string>, moment: import('./moment.js').MomentFlags, stored: Doc }} options
 * @returns {import('./common.js').Result}
 */
function strip(id, frames, times, region, whole, { only, silhouette, bones, width: asked, assets, moment, stored }) {
  const gap = 8;
  let width = asked ?? Math.min(300, region.width);
  const wanted = width;
  // The whole strip within the limit, in both directions.
  width = Math.max(40, Math.min(width, Math.floor((RENDER_MAX - gap * (frames.length - 1)) / frames.length), Math.floor((RENDER_MAX * region.width) / region.height)));
  const unit = region.width / width;
  const height = Math.round((width * region.height) / region.width);
  const outWidth = frames.length * width + gap * (frames.length - 1);
  const outHeight = height + STRIP_LABEL;
  const cells = frames.map((doc, i) => {
    const inner = drawnIn(doc, region, { assets, only, silhouette });
    const marks = bones ? boneMarks(doc, unit) : '';
    const x = i * (width + gap);
    return (
      `<svg x="${x}" y="0" width="${width}" height="${height}" viewBox="${region.x} ${region.y} ${region.width} ${region.height}">${inner}${marks}</svg>` +
      `<text x="${x + width / 2}" y="${height + 16}" font-family="Arial" font-size="13" fill="#3a3a48" text-anchor="middle">${round(times[i])} s</text>`
    );
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${outWidth}" height="${outHeight}" viewBox="0 0 ${outWidth} ${outHeight}"><rect width="${outWidth}" height="${outHeight}" fill="#ececf0"/>${cells.join('')}</svg>`;
  const image = svgToPng(svg, outWidth, { text: true });
  const shows = whole ? 'the whole artboard' : `the region ${round(region.x)},${round(region.y)},${round(region.width)},${round(region.height)}`;
  const head = `${id}: a strip of ${frames.length} frames (${times.map(round).join(', ')} s), each ${width} × ${height} px showing ${shows}${asked && width < Math.floor(wanted) ? ` (--width ${asked} each is over the limit, ${RENDER_MAX} px for the whole strip)` : ''}${silhouette ? '; as silhouettes' : ''}`;
  if (isLive(moment)) return { ok: true, text: `${head}${only ? `; only ${only.join(', ')}` : ''}:\n${times.map((t) => `  ${momentText(stored, moment, t)}`).join('\n')}${moment.say === undefined ? '' : `\n${sayText(stored, moment.say)}`}`, image, name: `${id}.png` };
  const posed = momentText(stored, moment);
  return { ok: true, text: `${head}; ${posed}${only ? `; only ${only.join(', ')}` : ''}.`, image, name: `${id}.png` };
}

/**
 * The grid's step: the one asked for, or a round one (1, 2 or 5 times a power of 10) that cuts the longer side of the
 * region in about 8 to 12; null without --grid.
 * @param {string | true | undefined} value @param {Box} region
 */
function gridStep(value, region) {
  if (value === undefined) return null;
  if (value !== true) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) throw new AiaError('--grid takes a step above 0, or nothing: --grid 50');
    if (Math.max(region.width, region.height) / n > 200) throw new AiaError(`--grid ${value} would draw too many lines here: use a bigger step`);
    return n;
  }
  const rough = Math.max(region.width, region.height) / 10;
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map((k) => k * power).find((s) => s >= rough * 0.75) ?? 10 * power;
}

/**
 * The grid's lines over a region and their numbers in the margin (top and left), in artboard units.
 * @param {Box} region @param {number} step @param {number} unit artboard units per image px
 */
function gridMarks(region, step, unit) {
  /** @type {string[]} */
  const marks = [];
  const font = 10 * unit;
  // Lines at whole multiples of the step (counted, so they do not drift).
  const first = (/** @type {number} */ from) => Math.ceil(from / step - 1e-9);
  for (let k = first(region.x); k * step <= region.x + region.width + 1e-9; k++) {
    const x = round(k * step);
    marks.push(`<line x1="${x}" y1="${region.y}" x2="${x}" y2="${region.y + region.height}" stroke="#2f7cf6" stroke-opacity="${x === 0 ? 0.8 : 0.35}" stroke-width="${unit}"/>`);
    marks.push(`<text x="${x}" y="${region.y - 8 * unit}" font-family="Arial" font-size="${font}" fill="#3a3a48" text-anchor="middle">${x}</text>`);
  }
  for (let k = first(region.y); k * step <= region.y + region.height + 1e-9; k++) {
    const y = round(k * step);
    marks.push(`<line x1="${region.x}" y1="${y}" x2="${region.x + region.width}" y2="${y}" stroke="#2f7cf6" stroke-opacity="${y === 0 ? 0.8 : 0.35}" stroke-width="${unit}"/>`);
    marks.push(`<text x="${region.x - 4 * unit}" y="${y + 3.5 * unit}" font-family="Arial" font-size="${font}" fill="#3a3a48" text-anchor="end">${y}</text>`);
  }
  return marks.join('');
}

/**
 * Labels over the drawing (aia render --labels): each element's id at its center, the named points labeled and the
 * shared ones ringed where they are on the artboard. Names the core gave by itself (head_1) are left out: they say
 * nothing and crowd the picture.
 * @param {Doc} doc @param {number} unit artboard units per image px @param {string[]} [only] only these (and what is inside them)
 */
function labelMarks(doc, unit, only) {
  const shown = resolveDoc(doc);
  const inside = only ? new Set(only.flatMap((id) => subtree(shown, id).map((o) => o.id))) : null;
  /** @type {string[]} */
  const marks = [];
  /** @param {string} text */
  const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  /** @param {Point} p @param {string} text @param {string} color @param {string} [anchor] */
  const tag = (p, text, color, anchor = 'start') =>
    `<text x="${p.x}" y="${p.y}" font-family="Arial" font-size="${11 * unit}" fill="${color}" stroke="#ffffff" stroke-width="${3 * unit}" paint-order="stroke" text-anchor="${anchor}">${escape(text)}</text>`;
  const showing = only ? variantsHolding(shown, only) : undefined;
  const parts = shown.objects.filter((o) => o.type === 'path' && (!inside || inside.has(o.id)) && isDrawn(shown, o, showing));
  for (const part of parts) {
    const w = worldOf(shown, part.id);
    for (const v of verticesOf(part)) {
      if (v.ref) {
        const p = applyMatrix(w, v);
        marks.push(`<circle cx="${p.x}" cy="${p.y}" r="${4 * unit}" fill="none" stroke="#e0306a" stroke-width="${1.5 * unit}"/>`);
        continue;
      }
      if (!v.name || new RegExp(`^${part.id}_\\d+$`).test(String(v.name))) continue;
      const p = applyMatrix(w, v);
      marks.push(`<circle cx="${p.x}" cy="${p.y}" r="${3 * unit}" fill="#e0306a"/>`);
      marks.push(tag({ x: p.x + 5 * unit, y: p.y - 5 * unit }, `${part.id}.${v.name}`, '#e0306a'));
    }
  }
  for (const m of measure(doc, parts.filter((p) => kindOf(p) === 'element').map((p) => p.id))) {
    if (m.center) marks.push(tag({ x: m.center.x, y: m.center.y + 4 * unit }, m.id, '#1f4fd1', 'middle'));
  }
  return marks.join('');
}
