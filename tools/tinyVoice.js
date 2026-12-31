// Makes public/voices/expressive.voice and expressive-2.voice, the voice that acts (decision 29 in docs/roadmap.md):
//
//   node tools/tinyVoice.js <folder>
//
// The folder has Tiny-TTS (https://huggingface.co/Scicom-intl/Tiny-TTS, Apache 2.0) as para-aia-studio/codigo/modelos has it:
// tiny/am-1.bin and am-2.bin (its am.int8.onnx, which also gives the lengths, cut in two), tiny/voc.bin (its voc.int8.onnx),
// tiny/voz.json (its symbols, speakers and styles); and ONNX Runtime Web 1.31.1 (MIT), ort.mjs and ort.wasm.
// What is known of where its voices come from: decision 29.

import fs from 'node:fs';
import path from 'node:path';
import { MANNERS, NORMAL } from '../src/core/manners.js';
import { ACTORS, VOICES } from '../src/core/speakers.js';
import { packVoice } from '../src/core/voicePack.js';
import { withPace } from './onnxPace.js';

const folder = process.argv[2];
if (!folder) throw new Error('node tools/tinyVoice.js <folder with the voice’s files>');
const read = (/** @type {string} */ name) => fs.readFileSync(path.join(folder, name));
const OUT = new URL('../public/voices/', import.meta.url);

/**
 * How the model is asked for each manner: the two speakers that take directions, by the first one they know; the others, by the
 * first emotion they know, from the one that fits best to one nearly all have; and a sound that goes first, for these.
 * Left out, as they swallow words: "shouting angrily, losing control" and "extremely excited, shouting with joy".
 * @type {Record<string, { directions: string[], emotions: string[], opens?: string }>}
 */
const WAYS = {
  happy: { directions: ['happy'], emotions: ['joy', 'cheerfulness', 'happiness'] },
  ecstatic: { directions: ['very excited, fast and high voice'], emotions: ['exhilaration', 'jubilation', 'excitement', 'happiness'] },
  sad: { directions: ['very sad, on the verge of tears'], emotions: ['sadness', 'sorrow'] },
  crying: { directions: ['crying'], emotions: ['grief', 'anguish', 'sorrow'] },
  angry: { directions: ['angry'], emotions: ['anger', 'fury', 'rage', 'disappointment'] },
  shout: { directions: ['shouting'], emotions: ['fury', 'rage', 'anger', 'surprise'] },
  scared: { directions: ['terrified, trembling, about to cry'], emotions: ['terror', 'panic', 'fear'] },
  surprised: { directions: ['shocked, cannot believe it, high voice'], emotions: ['astonishment', 'surprise'] },
  awe: { directions: ['awe, whispering in wonder'], emotions: ['awe', 'wonder', 'surprise'] },
  loving: { directions: ['breathy', 'happy'], emotions: ['infatuation', 'adoration', 'happiness'] },
  shy: { directions: ['very embarrassed, giggling nervously'], emotions: ['shyness', 'embarrassment', 'fear'] },
  teasing: { directions: ['teasing, sing-song'], emotions: ['teasing', 'ribbing', 'happiness'] },
  laughing: { directions: ['laughing'], emotions: ['laughter', 'amusement', 'happiness'], opens: 'chuckle' },
  childish: { directions: ['childish, whining'], emotions: ['peevishness', 'impatience', 'surprise'] },
  dramatic: { directions: ['theatrical, exaggerated drama'], emotions: ['anguish', 'desperation', 'sorrow'] },
  villain: { directions: ['evil laugh, sinister'], emotions: ['malevolence/malice', 'malice', 'disappointment'] },
  commanding: { directions: ['commanding, stern, like an army officer'], emotions: ['determination', 'impatience', 'disappointment'] },
  whisper: { directions: ['whisper'], emotions: [], opens: 'hushed_whisper' },
  secret: { directions: ['secretive, hushed, afraid of being heard'], emotions: [], opens: 'hushed_whisper' },
  sleepy: { directions: ['half asleep, very slow and mumbling'], emotions: ['lethargy', 'weariness'] },
  bored: { directions: ['bored, monotone, dragging every word'], emotions: ['boredom', 'weariness'] },
  breathless: { directions: ['running, breathing hard'], emotions: ['fatigue/exhaustion', 'weariness'] },
};

/** The model's own names. Its 21 have the ones of Gemini's voices, which are Google's: here they have ours. @type {Record<string, string>} */
const NAMES = {
  man: 'malay_male', woman: 'malay_female',
  alma: 'Achernar', bruna: 'Aoede', carla: 'Autonoe', dana: 'Callirrhoe', emma: 'Despina', flora: 'Erinome', gala: 'Kore', ines: 'Laomedeia', julia: 'Leda', lola: 'Zephyr',
  adrian: 'Algenib', bruno: 'Algieba', ciro: 'Alnilam', dario: 'Charon', esteban: 'Enceladus', felix: 'Fenrir', gael: 'Iapetus', hugo: 'Orus', ivan: 'Puck', leo: 'Rasalgethi', marco: 'Umbriel',
};
/** The woman's voice goes too high at full strength, and its words are lost (measured: at 0.75 all of 36 sentences were understood). */
const CALM = { woman: 0.75 };

const data = JSON.parse(read('tiny/voz.json').toString());
const [human, humanOf] = data.humano;
/** @type {number[][]} */
const styles = [];
/** @param {number[]} style @param {string} name */
const keep = (style, name) => styles.push(style.map((x, i) => (i === human ? x || (humanOf[name] ?? 0) : x))) - 1;

/** @type {import('../src/core/expressiveVoice.js').Info} */
const info = { symbols: data.simbolos, language: data.idiomas.indexOf('es'), voices: {} };
for (const speaker of [...ACTORS, ...VOICES]) {
  const name = NAMES[speaker];
  const known = { ...data.emociones[name] };
  /** @type {Record<string, import('../src/core/expressiveVoice.js').Way>} */
  const ways = { [NORMAL]: { at: keep(Array(123).fill(0), name), guide: null, opens: [] } };
  for (const manner of Object.keys(MANNERS)) {
    if (manner === NORMAL) continue;
    const { directions, emotions, opens } = WAYS[manner];
    const role = directions.map((d) => data.papeles[name]?.[d]).find(Boolean);
    const emotion = emotions.find((e) => known[e]);
    if (role) ways[manner] = { at: keep(role.estilo, name), guide: role.guia, opens: role.abre };
    else if (emotion || !emotions.length) ways[manner] = { at: emotion ? keep(known[emotion], name) : ways[NORMAL].at, guide: null, opens: opens ? [opens] : [] };
    else throw new Error(`${name} has no way to do ${manner}`);
    for (const sound of ways[manner].opens) if (!data.simbolos.includes(`<${sound}>`)) throw new Error(`There is no sound ${sound}`);
  }
  info.voices[speaker] = { speaker: data.voces.indexOf(name), calm: CALM[speaker] ?? 1, ways };
}

const speech = withPace(Buffer.concat([read('tiny/am-1.bin'), read('tiny/am-2.bin')]), '/Round_output_0');
const code = `${fs.readFileSync(new URL('../src/core/tinyEngine.js', import.meta.url), 'utf8').replace(/^export /gm, '')}\nserve(self);\n`;
const licences = fs.readFileSync(new URL('NOTICE.txt', OUT));
// About as big each, compressed.
const cut = 14 * 2 ** 20;
for (const [name, what, parts] of /** @type {[string, Record<string, unknown>, Record<string, Uint8Array>][]} */ ([
  ['expressive', info, { speech1: speech.subarray(0, cut), sound: read('tiny/voc.bin'), engine: read('ort.mjs'), wasm: read('ort.wasm'), styles: Buffer.from(Float32Array.from(styles.flat()).buffer), worker: Buffer.from(code), licences }],
  ['expressive-2', {}, { speech2: speech.subarray(cut) }],
])) {
  const packed = await packVoice(what, parts);
  fs.writeFileSync(new URL(`${name}.voice`, OUT), packed);
  console.log(`${name}.voice: ${(packed.byteLength / 1e6).toFixed(1)} MB`);
}
