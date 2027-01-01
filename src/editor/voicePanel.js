// The voice in Puppet's Character panel (decision 21): the one the character says its scripts with, in Live and in the exported
// component: none, normal (it speaks), expressive (it speaks and acts) or babble, how high, how fast and how much it acts, and ▶ Listen to hear it.

import { ACTORS } from '../core/speakers.js';
import { isSpoken, speakersOf, voiceOf } from '../core/voice.js';
import { schema } from './schema.js';
import { run, state } from './state.js';
import { stopTrying, tryVoice } from './voice.js';

const panel = /** @type {HTMLElement} */ (document.getElementById('voice'));
const listen = /** @type {HTMLButtonElement} */ (document.getElementById('voice-try'));

/** What ▶ Listen says: the normal voice speaks only Spanish. */
const SAMPLE = '¡Hola! Así suena mi voz. ¿Te gusta?';

const KINDS = [
  ['none', 'None', 'Its scripts are silent: the app gives the sound, if any'],
  ['normal', 'Normal', 'It speaks, in Spanish. It adds a file of 14 MB to the exported character'],
  ['expressive', 'Expressive', 'It speaks, in Spanish, and acts what the script asks: {voice: scared}. It weighs 60 MB'],
  ['babble', 'Babble', 'Made-up syllables, one for each of the text’s, whatever its language. It adds 0.5 MB'],
];
/** The speakers whose voice is high; the other ones' is low. */
const HIGH = new Set(['sofia', 'elena', 'woman', 'alma', 'bruna', 'carla', 'dana', 'emma', 'flora', 'gala', 'ines', 'julia', 'lola']);

/** The names written with an accent. @type {Record<string, string>} */
const ACCENTED = { sofia: 'Sofía', ines: 'Inés', adrian: 'Adrián', dario: 'Darío', felix: 'Félix', ivan: 'Iván' };

/** Who can speak: value, text and title. @param {import('../core/voice.js').VoiceKind} kind */
const speakerOptions = (kind) =>
  speakersOf(kind).map((id) => {
    const name = ACCENTED[id] ?? id[0].toUpperCase() + id.slice(1);
    const about = HIGH.has(id) ? 'high' : 'low';
    return [id, kind === 'normal' ? name : ACTORS.includes(id) ? `${name} · acts best` : `${name} · ${about}`, `A ${about} voice`];
  });

/** @type {string} what the panel was last built from */
let builtFrom = '';
let trying = false;
/** @type {string | null} why it could not be heard */
let problem = null;

/** @param {Record<string, unknown>} props @param {string} note */
function save(props, note) {
  stopTrying();
  problem = null;
  // Built again even when it was refused, so it shows what is saved.
  void run([{ op: 'set', target: 'meta', props }], { note }).then(() => {
    builtFrom = '';
    renderVoicePanel();
  });
}

/** @param {string} label @param {string} name the property @param {string[][]} options value, text and title @param {unknown} [now] */
function choice(label, name, options, now = state.saved?.meta[name]) {
  const select = document.createElement('select');
  select.setAttribute('aria-label', label);
  for (const [value, text, title] of options) {
    const option = new Option(text, value);
    option.title = title;
    select.add(option);
  }
  select.value = String(now ?? options[0][0]);
  select.title = select.selectedOptions[0]?.title ?? '';
  select.addEventListener('change', () => save({ [name]: select.value }, `Voice: ${select.value}`));
  return [caption(label), select];
}

/** @param {string} text */
function caption(text) {
  const span = document.createElement('span');
  span.textContent = text;
  return span;
}

/** @param {string} label @param {'voicePitch' | 'voiceSpeed' | 'voiceIntensity'} name */
function slider(label, name) {
  const { min, max, help } = /** @type {import('../core/schema.js').PropertySpec} */ (schema.get('meta')?.properties[name]);
  const input = document.createElement('input');
  // As far to the lower half as to its double.
  Object.assign(input, { type: 'range', min: String(Math.log2(Number(min))), max: String(Math.log2(Number(max))), step: '0.01' });
  input.title = `${help} Double click: back to 1`;
  input.setAttribute('aria-label', `Voice ${label.toLowerCase()}`);
  const shown = document.createElement('output');
  const value = () => Math.round(2 ** Number(input.value) * 100) / 100;
  const show = (/** @type {number} */ n) => {
    shown.textContent = `${n}×`;
    input.setAttribute('aria-valuetext', shown.textContent);
  };
  const now = Number(state.saved?.meta[name] ?? 1);
  input.value = String(Math.log2(now));
  show(now);
  input.addEventListener('input', () => show(value()));
  input.addEventListener('change', () => save({ [name]: value() }, `Voice ${label.toLowerCase()}: ${value()}`));
  input.addEventListener('dblclick', () => save({ [name]: 1 }, `Voice ${label.toLowerCase()}: 1`));
  return [caption(label), input, shown];
}

export function renderVoicePanel() {
  const meta = state.saved?.meta;
  if (!meta || state.mode !== 'puppet' || state.live) return;
  const voice = voiceOf(/** @type {import('../core/document.js').Doc} */ (state.saved));
  listen.hidden = !voice;
  listen.textContent = trying ? '■ Stop' : '▶ Listen';
  const key = JSON.stringify([state.active, voice, problem]);
  if (key === builtFrom) return;
  builtFrom = key;
  // Built again under a control in use (a slider moved with the arrows), it keeps the focus.
  const focused = panel.contains(document.activeElement) ? document.activeElement?.getAttribute('aria-label') : null;
  const note = document.createElement('p');
  note.className = 'note';
  note.textContent = problem ? `No voice: ${problem}` : isSpoken(voice) ? 'It speaks only Spanish.' : '';
  panel.replaceChildren(
    ...choice('Voice', 'voice', KINDS),
    ...(voice && isSpoken(voice) ? choice('Who', 'voiceSpeaker', speakerOptions(voice.kind), voice.speaker) : []),
    ...(voice ? [...slider('Pitch', 'voicePitch'), ...slider('Speed', 'voiceSpeed')] : []),
    ...(voice?.kind === 'expressive' ? slider('Acting', 'voiceIntensity') : []),
    ...(note.textContent ? [note] : []),
  );
  if (focused) /** @type {HTMLElement | null} */ (panel.querySelector(`[aria-label="${focused}"]`))?.focus();
}

export function setupVoicePanel() {
  listen.addEventListener('click', () => {
    if (trying) return stopTrying();
    const voice = state.saved && voiceOf(state.saved);
    if (!voice) return;
    problem = null;
    tryVoice(SAMPLE, voice, (saying, why) => {
      trying = saying !== 'over';
      if (why) problem = why;
      renderVoicePanel();
    });
  });
}
