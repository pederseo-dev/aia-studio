// The component (decision 21 in docs/roadmap.md): a puppet as one ES module an app imports, with everything inside.
//
//   import { createPip, contract, instructions } from './pip.js';
//
// It is generated from the document on export, never kept as a second copy: the character (its .aia), the runtime
// (src/runtime/component.js over the player), the contract as data and the same contract as text, for the prompt of
// the AI that writes the scripts. componentPage is its test page (componentPage.js).

import { aiaFileOf } from './aiaFile.js';
import { contractOf } from './contract.js';
import { LETTERS_PER_SECOND } from './perform.js';
import { WAIT_MAX } from './script.js';
import { MANNERS } from './manners.js';
import { isSpoken, voiceOf } from './voice.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./contract.js').Contract} Contract
 * @typedef {import('./contract.js').ContractEntry} ContractEntry
 */

/** The function that makes a character: createPip for pip, createRobotDog for robot_dog. @param {string} id the document's */
export const createName = (id) =>
  `create${id.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((word) => word[0].toUpperCase() + word.slice(1)).join('')}`;

/** What people call the character: its document's name. @param {string} id @param {Doc} doc */
export const characterName = (id, doc) => String(doc.meta.name ?? '').replace(/\s+/g, ' ').trim() || id;

/** An option worth showing: the first that is not the resting one. @param {{ options: string[], rest: string | null }} entry */
const shownOption = ({ options, rest }) => options.find((o) => o !== rest) ?? options[0];

/** @param {{ seconds: number }} entry */
const seconds = (entry) => Math.round(entry.seconds * 10) / 10;

/** How a thing of the contract is written in a script, and what it takes. @param {string} id @param {ContractEntry} entry */
function markLine(id, entry) {
  switch (entry.type) {
    case 'number': return `{${id}: ${entry.max}}: a number from ${entry.min} to ${entry.max} (${entry.rest} at the start).`;
    case 'option': return `{${id}: ${shownOption(entry)}}: one of ${entry.options.join(', ')}${entry.rest === null ? '' : ` (${entry.rest} at the start)`}.`;
    case 'point': return `{${id}: 1, 0}: a point x, y, each from -1 to 1 (x 1 is right, y 1 is up; 0, 0 at the start).`;
    case 'switch': return `{${id}}: turns it on; {${id}: false} turns it off (off at the start).`;
    case 'action': return `{${id}}: a gesture, ${seconds(entry)} s.`;
    case 'hold': return `{${id}}: a gesture that stays until {${id}: false}, the next gesture or your next answer (at least ${seconds(entry)} s).`;
    default: return '';
  }
}

/** A short script with what this character has, in its voice's language. @param {Contract} contract @param {import('./voice.js').Voice | null} [voice] */
export function exampleScript(contract, voice = null) {
  const entries = Object.entries(contract);
  const option = entries.flatMap(([id, e]) => (e.type === 'option' && e.options.length ? [`{${id}: ${shownOption(e)}} `] : []))[0] ?? '';
  const action = entries.flatMap(([id, e]) => (e.type === 'action' ? [`{${id}} `] : []))[0] ?? '';
  if (voice?.kind === 'expressive') return `{voice: happy} ¡Hola! ${action}Te estaba esperando. {wait: 0.5} ${option}{voice: secret} Ven, que te cuento algo.`;
  if (isSpoken(voice)) return `¡Hola! ${action}Te estaba esperando. {wait: 0.5} ${option}Qué bueno verte.`;
  return `Hello! ${action}I was waiting for you. {wait: 0.5} ${option}It is good to see you.`;
}

/** The mark of a voice that acts, for who writes its scripts. */
export const VOICE_MARK = `- {voice: happy}: how the voice sounds from there on, until another one. It does not change the face nor the body, and what changes them does not change the voice: when the feeling changes, write both. Put it at the start of a sentence, and say at least four words that way: it says fewer badly. One of: ${Object.entries(MANNERS).map(([name, about]) => `${name} (${about})`).join('; ')}.`;

/**
 * The contract as text, for the prompt of the AI that writes what the character says. Who it is and how it talks is the
 * app's to add.
 * @param {string} name @param {Contract} contract @param {import('./voice.js').Voice | null} [voice] the character's own
 * @param {boolean} [hears] whether what the person says comes through its ears
 */
export function instructionsOf(name, contract, voice = null, hears = false) {
  // The lipsync is not the AI's: the text moves it.
  const marks = Object.entries(contract).filter(([, e]) => e.type !== 'lipsync');
  const background = marks.flatMap(([id, e]) => (e.type === 'switch' ? [`{${id}}`] : []));
  const gestures = marks.some(([, e]) => e.type === 'action' || e.type === 'hold');
  return [
    `You give voice and body to ${name}, a character on the screen. Write only what ${name} says, as plain text to be spoken (no Markdown, lists or emoji), with marks between braces for what ${name} does.${isSpoken(voice) ? ' Write in Spanish: the voice speaks only Spanish.' : ''}`,
    '',
    'A mark happens when the voice reaches it: put it right before the words it goes with. Marks are never shown nor spoken. What a mark sets or turns on (not a gesture) stays, in your next answers too, until another mark changes it. Use only these marks, written exactly like this:',
    '',
    `- {wait: 0.5}: a pause, in seconds (up to ${WAIT_MAX}).`,
    ...(voice?.kind === 'expressive' ? [VOICE_MARK] : []),
    ...marks.map(([id, e]) => `- ${markLine(id, e)} ${e.about.replace(/\s+/g, ' ')}`),
    '',
    ...(gestures ? [`Gestures go one at a time, in order, and each plays to its end; the voice does not wait for them. One that comes too soon waits for the one before, and arrives late for its words: count the seconds of each (about ${LETTERS_PER_SECOND} letters are said in a second), and leave enough words or a wait before the next.`, ''] : []),
    `A few marks are enough: change a feeling back when it no longer fits.${background.length ? ` What goes on in the background, as breathing or blinking, starts only when a mark turns it on: do it once, in your first answer, with the ones of ${background.join(' ')} that are for that, unless you are told that the app does it.` : ''}`,
    '',
    ...(hears ? ['What the person says may come from a speech recognizer, with small mistakes: go by what makes sense, and do not mention them.', ''] : []),
    `Example: ${exampleScript(contract, voice)}`,
  ].join('\n');
}

/** How a character that speaks is used, at the top of its file. @param {string} create @param {import('./voice.js').Voice} voice @param {string[] | null} files the voice's, beside it */
const spokenHelp = (create, voice, files) =>
  `//   It has its own voice (${isSpoken(voice) ? 'it speaks Spanish' : 'it babbles'}): perform says the script, the mouth and the marks go with the sound, and a {wait}
//   is a real pause. Browsers let a page sound only after a click or a key in it: before that it acts in silence.
//   perform(script, { voice: false })  acts it in silence; with an audio of the page's, { delay, duration } in seconds
//   fit its length, or character.sync(letter) follows it, and the character's own voice is not heard.
${files === null ? '' : `//   The voice is in ${files.join(' and ')}: keep ${files.length > 1 ? 'both' : 'it'} beside this file (a bundler such as Vite takes ${files.length > 1 ? 'them' : 'it'} by itself),
//   or say where: ${create}(element, { voice: url })${files.length > 1 ? ', the first one\'s address with the other next to it, or [url, url2]' : ''}.
//   await character.load({ onProgress: (share) => … })  waits for it, to show how much has come (from 0 to 1;
//   at 1 it still takes some seconds to get ready). It rejects with error.code no-file if it is not there.
`}//   The voice is ${voice.kind === 'expressive' ? 'Tiny-TTS' : 'Kitten TTS 2 Nano'} (Apache 2.0)${isSpoken(voice) ? ', run by ONNX Runtime Web (MIT)' : ', recorded'}: their licences are inside its file.
`;

/** How a character that listens is used, at the top of its file. @param {string} create @param {string[] | null} files the ears', beside it */
const earsHelp = (create, files) => `//
//   It listens, in the browser: no sound leaves the computer. From a click, as the browser asks for the microphone:
//   const ears = await character.listen({
//     onHearing(text) { … },   what the person says, as it is understood (each time, the whole turn so far)
//     onSaid(text) { … },      they finished: what to answer
//     onProblem(error) { … },  it stopped by itself
//     language: 'es',          or 'en', 'it', 'pt'
//     hints: 'Ana, Madrid',    names worth knowing
//     onProgress(share) { … }, its files coming, from 0 to 1: they are asked for the first time it listens
//   });
//   ears.stop()              closes the microphone; ears.listening, and ears.level (0 to 1), say how it is
//   listen rejects, and onProblem is called, with an error.code: no-permission, no-microphone, no-file, needs-click,
//   unsupported (the page has to be on https or localhost) or failed.
//   It does not hear itself: it is covered from perform until 0.3 s after its end. Call perform() before asking the AI, and always
//   talk.end(): until then it hears nobody.
${files === null ? '' : `//   Its ears are in ${files.join(' and ')}: keep both beside this file, or say where: ${create}(element, { ears: url }), as the voice.
//   await character.load({ ears: true, onProgress })  brings them before they are needed.
`}//   Its ears are tinyasr (Apache 2.0) with Silero VAD (MIT): their licences are inside its files.
`;

/** Where files are, in the component's code. @param {{ data: string[] } | { files: string[], bytes: number } | null} its */
const sourceOf = (its) => !its ? 'null' : 'data' in its ? `{ data: [${its.data.map((part) => `'${part}'`).join(', ')}] }` : `{ urls: [${its.files.map((name) => `() => new URL(${JSON.stringify(`./${encodeURIComponent(name)}`)}, import.meta.url)`).join(', ')}], bytes: ${its.bytes} }`;

/** Text inside a template literal. @param {string} text */
const literal = (text) => `\`${text.replace(/[\\`]|\$(?=\{)/g, '\\$&')}\``;

/**
 * The component's file.
 * @param {string} id @param {Doc} doc @param {Record<string, string>} assets data URLs by name
 * @param {string} runtime the bundled component runtime, an expression (runtimeBundle.js)
 * @param {{ data: string[] } | { files: string[], bytes: number } | null} [sound] its voice's files: in base64, to go inside, or their
 *   names beside the component and what they weigh
 * @param {string} [file] its own name
 * @param {{ data: string[] } | { files: string[], bytes: number } | null} [ears] the same of its ears (none: it does not listen); its
 *   runtime is then the one that listens
 */
export function componentModule(id, doc, assets, runtime, sound = null, file = `${id}.js`, ears = null) {
  const contract = contractOf(doc);
  const voice = sound && voiceOf(doc);
  const name = characterName(id, doc);
  const create = createName(id);
  const background = Object.entries(contract).flatMap(([key, { type }]) => (type === 'switch' ? [`{${key}}`] : [])).slice(0, 3).join(' ');
  const entries = Object.entries(contract).map(([key, entry]) => `  ${JSON.stringify(key)}: ${JSON.stringify(entry)},\n`);
  return `// ${name}, a character made with aia-studio, as a component with no dependencies. Made on export: change the character
// there and export it again.
//
//   import { ${create}, contract, instructions } from ${file.includes("'") ? JSON.stringify(`./${file}`) : `'./${file}'`};
//
//   const character = ${create}(document.querySelector('#character'));  // an element of the page: it fills it
//   const talk = character.perform('Hello {wait: 0.5} there');  // acts a script: text with marks of what it does
//   talk.text                 the text without its marks, to show it or to give it to a voice
//   talk.ignored              the marks that do nothing: [{ mark, problem }]
//   talk.letter               the letter of the text it is at
//   await talk.finished       true when it ends; false when another script or stop() took its place
//
//   In pieces, as an AI writes it: const talk = character.perform(); talk.add(piece) for each one; talk.end().
${voice ? spokenHelp(create, voice, 'files' in sound ? sound.files : null) : `//   With a voice, which the page plays: perform(script, { delay, duration }), in seconds, fits the voice's length;
//   or character.sync(letter) as the voice says at which letter of talk.text it is.
`}${ears ? earsHelp(create, 'files' in ears ? ears.files : null) : ''}//   character.set({ … })      params at once, for what moves all the time (a number, an option, or { x, y })
//   character.stop()          it stops talking and its gestures end; the background stays on
//
//   A new script replaces the one that plays; the gesture it was in ends, and the ones that waited are dropped. Nothing starts by itself: a mark turns on what goes on in the background${background ? `,
//   once: character.perform('${background}')` : ''}.
//   contract                  what it takes, as data
//   instructions              the same as text, for the prompt of the AI that writes the scripts
//   These two can be read without a page (in Node too).

export const contract = {
${entries.join('')}};

export const instructions = ${literal(instructionsOf(name, contract, voice, !!ears))};

/** The character inside an element of the page. */
export const ${create} = (element, options) => runtime.createCharacter(element, character, { name: ${JSON.stringify(name)}, create: ${JSON.stringify(create)}, source: voice${ears ? ', ears' : ''} }, options);

const character = ${JSON.stringify(aiaFileOf(doc, assets))};

// Its voice: its file, inside or beside this one (none: the page gives the sound).
const voice = ${sourceOf(sound)};
${ears ? `
// Its ears: the same.
const ears = ${sourceOf(ears)};
` : ''}
// The aia-studio runtime (built from src/runtime/${ears ? 'listening' : 'component'}.js).
const runtime = ${runtime};
`;
}
