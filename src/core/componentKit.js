// What goes with an exported component in its .zip (decision 30 in docs/roadmap.md): a guide for who mounts it in an app, which is often an
// AI that has nothing else; a whole conversation that works, to copy from; and the licences. All three say only what this component has.

import { characterName, createName, exampleScript } from './component.js';
import { contractOf } from './contract.js';
import { PERSONALITY_FILE } from './personality.js';
import { isSpoken } from './voice.js';

/**
 * @typedef {import('./document.js').Doc} Doc
 * @typedef {import('./contract.js').Contract} Contract
 * @typedef {{ name: string, data: string | Uint8Array }} KitFile
 * @typedef {{ id: string, doc: Doc, base: string, voice: import('./voice.js').Voice | null, sounds: KitFile[], ears: KitFile[], licences: string[], personality: string }} Exported
 *   base: the component's name, without .js; voice: the one it takes along; sounds, ears: their files; licences: theirs; personality: who
 *   it is, or '' when it does not go
 */

/** Names that say what a clip is for: what moves all the time, and what it does while it talks. */
const BACKGROUND = /^(blink|breathe?|breathing|idle|sway|float)(ing)?$/i;
const TALKING = /^(chat|talk|speak|gesticulate)(ing)?$/i;

/** The clips an app turns on and off by itself, by their names. @param {Contract} contract */
function roles(contract) {
  const named = (/** @type {RegExp} */ name, /** @type {string[]} */ types) => Object.entries(contract).filter(([id, e]) => types.includes(e.type) && name.test(id)).map(([id]) => id);
  return { background: named(BACKGROUND, ['switch']), talking: named(TALKING, ['switch', 'hold'])[0] ?? null };
}

/** @param {number} bytes */
const megas = (bytes) => `${Math.max(0.1, Math.round(bytes / 1e5) / 10)} MB`;

/** @param {KitFile[]} files */
const weight = (files) => files.reduce((sum, { data }) => sum + data.length, 0);

/** @param {string} text */
const html = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Text as a piece of code inside a <script>. @param {string} text */
const code = (text) => JSON.stringify(text).replace(/</g, '\\u003c');

/** The guide to mount it. @param {Exported} exported */
export function guideOf({ id, doc, base, voice, sounds, ears, personality }) {
  const contract = contractOf(doc);
  const name = characterName(id, doc);
  const create = createName(id);
  const { background, talking } = roles(contract);
  const beside = [...sounds, ...ears];
  const hears = ears.length > 0;
  const lines = [
    `# ${name}: how to mount it in an app`,
    '',
    `${name} is a character drawn and animated in aia-studio, as one JavaScript module with no dependencies. It acts **scripts**: text with marks of what it does at each word, such as \`${exampleScript(contract, voice)}\`.`,
    '',
    `**It does not call any AI.** The app connects its own, gives it \`instructions\` (exported by the module) as its prompt, and hands its answer over to \`perform\`.${hears ? ' What the person says comes to the app as text.' : ''}`,
    '',
    '## Files',
    '',
    '| File | What it is |',
    '|---|---|',
    `| \`${base}.js\` | The component. How to use it is at its top. |`,
    ...(sounds.length ? [`| ${sounds.map((f) => `\`${f.name}\``).join(', ')} | Its voice (${megas(weight(sounds))}), made in the browser. |`] : []),
    ...(hears ? [`| ${ears.map((f) => `\`${f.name}\``).join(', ')} | Its ears (${megas(weight(ears))}): speech to text in the browser. They come only when \`listen\` or \`load({ ears: true })\` is called. |`] : []),
    ...(personality ? [`| \`${PERSONALITY_FILE}\` | Who ${name} is, written by who made it: text for the prompt. The app uses it, changes it or leaves it out; the component knows nothing of it. |`] : []),
    '| `example.html` | A whole conversation that works, with a made-up AI. **Start from it.** |',
    '| `LICENCES.txt` | Ship it with the app. |',
    '',
    '## Mount it',
    '',
    beside.length
      ? `1. Copy \`${base}.js\` and ${beside.map((f) => `\`${f.name}\``).join(', ')} into **one folder of the app's source**, with these names. Nothing else: Vite and webpack 5 find the files in the component, copy them and rename them by themselves.`
      : `1. Copy \`${base}.js\` into the app's source.`,
    '2. Give it an element with a size (its width is enough) and create it:',
    '',
    '```js',
    `import { ${create}, instructions } from './${base}.js';`,
    `const character = ${create}(document.querySelector('#character'));`,
    '```',
    '',
    `3. Serve the page over http: a page opened from a file cannot import modules (\`npx serve .\` or \`python -m http.server\` in this folder opens \`example.html\`).${hears ? ' Outside localhost it has to be **https**, or the browser gives no microphone.' : ''}`,
    '4. Write `askTheAI` of the example with the AI of the app. Keep its key in a server: never in the page.',
    '',
    ...(beside.length
      ? [
          `If the files are elsewhere (a \`public/\` folder, a CDN), say where: \`${create}(element, { ${[sounds.length && `voice: '/files/${sounds[0].name}'`, hears && `ears: '/files/${ears[0].name}'`].filter(Boolean).join(', ')} })\`.${beside.some((f) => /-2\.\w+$/.test(f.name)) ? ' It is the address of the first one, with the `-2` next to it; if they were renamed, a list with both: `[url, url2]`.' : ''} With a bundler that leaves \`new URL(…, import.meta.url)\` as it is (esbuild), copy them beside the bundle.`,
          '',
          `With a Content-Security-Policy, it needs \`worker-src blob:\` and \`script-src 'self' blob: 'wasm-unsafe-eval'\`.`,
          '',
        ]
      : []),
    'In React, create it in an effect on a `ref`, and keep it in another ref:',
    '',
    '```jsx',
    `useEffect(() => { character.current = ${create}(box.current); return () => character.current.stop(); }, []);`,
    '```',
    '',
    `Created again in the same element, it takes the place of the one before. Taken out of the page, it stops${hears ? ' and closes the microphone' : ''}. On a server (SSR) the module can be imported, but \`${create}\` needs a page.`,
    '',
    '## The conversation',
    '',
    '1. The prompt has three parts:',
    '   - `instructions`, from the component: how to move it. Technical, and always as it is.',
    personality
      ? `   - **Who it is**: the text of \`${PERSONALITY_FILE}\`. Keep it where the prompt is made, best in the server; change it as the app needs.`
      : '   - **Who it is**, which the app writes: its character, how it talks and how it treats people.',
    '   - What the app adds: how long it answers (spoken, one or two sentences), what it knows, what it is there for.',
    "2. For each answer: `const talk = character.perform()`, then `talk.add(piece)` for each piece as the AI writes it (marks may come cut in two), and **always `talk.end()`**. `await talk.finished` is the end of its talking. `talk.text` is what it says, without marks, to show it. It runs ahead of the voice: for captions in step with it, show `talk.text.slice(0, talk.letter)` on each frame.",
    '3. Keep in the history what the AI wrote **with its marks**, so it goes on writing them.',
    `4. If the AI fails halfway: take the question out of the history, \`character.stop()\`, and tell the person.`,
    `5. Give a Stop button. It does **two** things: \`character.stop()\`, which silences it, and aborting the request to the AI, or its answer goes on coming and the turn stays taken. Then \`talk.end()\`, and keep in the history what it had written, without a mark cut in two (with nothing written, take the question out).${talking ? ` After a stop or a failure, perform \`{${talking}: false}\` again: the one at the end never came.` : ''}`,
    background.length
      ? `6. Nothing starts by itself. Once, at the start: \`character.perform('${background.map((b) => `{${b}}`).join('')}', { voice: false })\`, so it looks alive. \`instructions\` leaves it to the AI unless it is told that the app does it, so tell it, as the example does.`
      : '6. Nothing starts by itself: what goes on in the background is turned on with its mark.',
    ...(talking ? [`7. \`{${talking}}\` is how it moves while it talks: the app adds it before the first piece and \`{${talking}: false}\` after the last one, and the AI is told not to use it.`] : []),
    '',
  ];
  if (voice) {
    lines.push(
      '## Its voice',
      '',
      `- ${isSpoken(voice) ? 'It speaks **only Spanish**: the AI has to write in Spanish (`instructions` says so)' : 'It babbles: made-up syllables, for a text in any language'}.`,
      '- Browsers let a page sound only after a click or a key in it. Start the conversation from a button; before that, it acts in silence.',
      ...(sounds.length ? ['- Its files start to come when it is created. `await character.load({ onProgress: (share) => … })` waits for them, from 0 to 1. At 1 they have come, and it takes some seconds more to get ready: show that it goes on. If they are not found it rejects, with `error.code` `no-file`, and the character acts in silence.'] : []),
      '- `perform(script, { voice: false })` acts in silence.',
      '',
    );
  } else {
    lines.push('## Its voice', '', 'It has none here: it moves its mouth in silence, as fast as a calm voice. With an audio of the app: `perform(script, { duration })`, in seconds, takes as long as the audio; or `character.sync(letter)`, as the audio says at which letter of `talk.text` it is.', '');
  }
  if (hears) {
    lines.push(
      '## Its ears',
      '',
      '```js',
      '// From a click: the browser asks the person for the microphone.',
      'const ears = await character.listen({',
      '  onHearing: (text) => {},   // what they say, as it is understood: each time the whole turn so far',
      '  onSaid: (text) => {},      // they finished: answer this',
      '  onProblem: (error) => {},  // it stopped by itself: error.code',
      "  language: 'es',            // or 'en', 'it', 'pt'; one at a time. 'es' by default",
      "  hints: 'Ana, Madrid',      // names worth knowing (by default, the character's)",
      '  onProgress: (share) => {}, // its files coming, from 0 to 1, the first time',
      '});',
      'ears.stop();                 // closes the microphone; ears.listening and ears.level (0 to 1) say how it is',
      '```',
      '',
      '- No sound leaves the computer: the app gets only text.',
      '- **It does not hear itself**: it is covered from `perform` until 0.3 s after it ends. With `perform()` in pieces, that is from the call, so call it **before** asking the AI: nobody starts another turn while it thinks. Without `talk.end()` it stays deaf. So it cannot be interrupted by voice: give the Stop button.',
      '- `onSaid` comes about a second after the person stops. The text may have small mistakes: `instructions` tells the AI.',
      '- `listen` rejects, and `onProblem` is called, with an `error.code`:',
      '',
      '| `error.code` | What happened |',
      '|---|---|',
      '| `no-permission` | The person or the browser said no. They can allow it in the address bar and press again. |',
      '| `no-microphone` | There is none, another app has it, or it was unplugged. |',
      '| `no-file` | Its files were not found: `error.message` says where it looked. |',
      '| `needs-click` | It was not called from a click. |',
      '| `unsupported` | The page is not on https nor localhost, or the browser cannot. |',
      '| `failed` | It broke, or the computer is too slow. |',
      '',
      'Always leave a way to write: not everybody has, or wants, a microphone.',
      '',
      'Tried in Chrome on a computer. Not tried yet: phones, Safari and Firefox.',
      '',
    );
  }
  lines.push(
    '## Check it',
    '',
    `- ${name} shows and moves${sounds.length ? ', and is heard after a click' : ''}; the console has no error.`,
    '- `talk.ignored` is empty: it lists the marks that do nothing, and why.',
    ...(beside.length ? [`- In the **built** app (not only in development), the network panel shows ${beside.length === 1 ? 'its file' : `its ${beside.length} files`} with status 200.`] : []),
    ...(hears ? ['- A whole turn by voice: it answers once, and not to itself.'] : []),
    '',
  );
  return lines.join('\n');
}

/** A page with a whole conversation, its AI made up. @param {Exported} exported */
export function exampleOf({ id, doc, base, voice, sounds, ears, personality }) {
  const contract = contractOf(doc);
  const name = characterName(id, doc);
  const create = createName(id);
  const { background, talking } = roles(contract);
  const hears = ears.length > 0;
  const own = [talking, ...background].filter(Boolean).map((mark) => `{${mark}}`);
  const loads = sounds.length || hears;
  const spanish = isSpoken(voice);
  return `<!doctype html>
<!-- A whole conversation with ${html(name).replace(/--/g, '- -')}. The AI is made up: write askTheAI with the app's own. Serve it over http (README.md). -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${html(name)}</title>
<style>
body { max-width: 560px; margin: 0 auto; padding: 16px; font: 16px/1.5 system-ui, sans-serif; }
#character { width: min(100%, 420px); margin: auto; }
#log p { margin: 6px 0; } #log .me { text-align: right; color: #446; } #log .note { color: #a4311b; }
form { display: flex; flex-wrap: wrap; gap: 8px; } input { flex: 1; } input, button { font: inherit; padding: 6px 12px; }
</style>
</head>
<body>
<div id="character"></div>
<p id="state" role="status"></p>
<div id="log" aria-live="polite"></div>
<button id="start">Start</button>
<form id="form" hidden>
  <input id="text" autocomplete="off" aria-label="Your message">
  <button>Send</button>
  <button type="button" id="stop">Stop</button>${hears ? '\n  <button type="button" id="mic" aria-pressed="false">Talk</button>' : ''}
</form>
<script type="module">
import { ${create}, instructions } from ${code(`./${base}.js`)};

const get = (id) => document.getElementById(id);

// ---------- The AI: the one thing to write ----------

${personality ? `/** Who it is: the app's to use, change or leave out. */
const personality = await fetch('./${PERSONALITY_FILE}').then((file) => (file.ok ? file.text() : ''));

` : ''}/** What it can do, who it is, and how it answers here. */
const PROMPT = \`\${instructions}

${personality ? 'Who you are:\n\${personality}\n' : 'Who you are: (write here who the character is, and how it treats people).'}
This is a ${hears ? 'spoken ' : ''}conversation: answer in one or two short sentences.${own.length ? ` Do not use ${own.join(', ')}: the app does.` : ''}\`;

/**
 * The AI's answer, in pieces as it writes it, until signal says to stop. messages: [{ role: 'user' | 'assistant', content }], the last one the person's.
 * With a server of the app, which has the key and answers the text as it comes:
 *
 *   const response = await fetch('/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ system, messages }), signal });
 *   if (!response.ok) throw new Error('the AI answered ' + response.status);
 *   const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
 *   for (let { done, value } = await reader.read(); !done; { done, value } = await reader.read()) yield value;
 */
async function* askTheAI(system, messages, signal) {
  const madeUp = ${code(exampleScript(contract, voice))};
  for (let i = 0; i < madeUp.length; i += 9) {
    await new Promise((next) => setTimeout(next, 60));
    signal.throwIfAborted();
    yield madeUp.slice(i, i + 9);
  }
}

// ---------- The character ----------

const character = ${create}(get('character'));
${background.length ? `// Nothing starts by itself: what makes it look alive, once.\ncharacter.perform('${background.map((b) => `{${b}}`).join('')}', { voice: false });\n` : ''}
/** What was said, the AI's with its marks, so it goes on writing them. */
const history = [];
let busy = false;
/** Stops the AI's answer that is coming. */
let asking = new AbortController();

function note(text, who = '') {
  const line = document.createElement('p');
  line.className = who;
  line.textContent = text;
  get('log').append(line);
  line.scrollIntoView({ block: 'nearest' });
  return line;
}
const state = (text) => (get('state').textContent = text);
const rest = () => state(${hears ? "ears?.listening ? 'Listening' : ''" : "''"});

/** Answers the person: one answer at a time. */
async function answer(text) {
  text = text.trim();
  if (!text || busy) return;
  busy = true;
  asking = new AbortController();
  const { signal } = asking;
  state('Thinking');
  note(text, 'me');
  history.push({ role: 'user', content: text });
  ${hears ? '// Now, before asking: from here until it ends, it hears nobody, nor itself.\n  ' : ''}const talk = character.perform();
  let said = '';
  let line;
  try {
    // The last ones are enough; an odd number, so the first is the person's.
    for await (const piece of askTheAI(PROMPT, history.slice(-19), signal)) {
      if (!line) {
        line = note('');
        state('Talking');${talking ? `\n        talk.add('{${talking}}');` : ''}
      }
      said += piece;
      talk.add(piece);
      line.textContent = talk.text; // without the marks
    }
    if (!said.trim()) throw new Error('the AI said nothing');
    history.push({ role: 'assistant', content: said });${talking ? `\n    talk.add('{${talking}: false}');` : ''}
    talk.end();
    if (talk.ignored.length) console.warn('Marks that do nothing:', talk.ignored);
    if (!(await talk.finished)) ${talking ? `character.perform('{${talking}: false}', { voice: false })` : 'return'}; // stopped halfway
  } catch (error) {
    character.stop();
    const kept = said.replace(/\\{[^}]*$/, ''); // without a mark cut in two
    // Stopped by the person: it keeps what it had written. If not, the question goes too: two in a row, and many AIs refuse the next one.
    if (signal.aborted && kept.trim()) history.push({ role: 'assistant', content: kept });
    else history.pop();${talking ? `\n    character.perform('{${talking}: false}', { voice: false });` : ''}
    if (!signal.aborted) note('No answer came (' + error.message + '). Try again.', 'note');
  } finally {
    talk.end();
    busy = false;
    rest();
  }
}

get('form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (busy) return;
  void answer(get('text').value);
  get('text').value = '';
});
get('stop').addEventListener('click', () => {
  asking.abort();
  character.stop();
});
${hears ? `
// ---------- Its ears ----------

const WHY = {
  'no-permission': 'There is no permission for the microphone: allow it in the address bar and press Talk again.',
  'no-microphone': 'No microphone was found.',
  unsupported: 'This browser cannot listen here.',
};
let ears = null;
let hearing = null; // the line of what is being said
const forget = () => {
  hearing?.remove();
  hearing = null;
};
const shown = () => {
  get('mic').setAttribute('aria-pressed', String(!!ears?.listening));
  get('mic').textContent = ears?.listening ? 'Stop listening' : 'Talk';
  if (!busy) rest();
};
const failed = (error) => {
  forget();
  note((WHY[error.code] ?? error.message + '.') + ' You can write instead.', 'note');
  shown();
};

/** From a click: the browser asks the person for the microphone. */
async function listen() {
  get('mic').disabled = true;
  try {
    ears = await character.listen({
      onHearing(text) {
        hearing ??= note('', 'me');
        hearing.textContent = text + '…';
      },
      onSaid(text) {
        forget();
        void answer(text);
      },
      onProblem: failed,
      onProgress: (share) => share < 1 && state('Getting its ears: ' + Math.round(share * 100) + ' %'),
    });
    shown();
  } catch (error) {
    failed(error);
  } finally {
    get('mic').disabled = false;
  }
}
get('mic').addEventListener('click', () => {
  if (!ears?.listening) return void listen();
  ears.stop();
  forget();
  shown();
});
` : ''}
// ---------- The start: a click, which browsers need to let the page sound${hears ? ' and listen' : ''} ----------

get('start').addEventListener('click', async () => {
  get('start').disabled = true;
${loads ? `  try {
    await character.load({ ${hears ? 'ears: true, ' : ''}onProgress: (share) => state(share < 1 ? 'Getting its files: ' + Math.round(share * 100) + ' %' : 'Getting ready…') });
  } catch (error) {
    note(error.message, 'note'); // it goes on ${sounds.length ? 'in silence' : 'without them'}
  }
` : ''}  get('start').remove();
  get('form').hidden = false;
  rest();
  const hello = ${code(spanish ? '¡Hola! Qué bueno que viniste a conversar conmigo.' : 'Hello! It is good to see you here.')};
  history.push({ role: 'user', content: '(The person has just arrived.)' }, { role: 'assistant', content: hello });
  note(hello);
  character.perform(hello);${hears ? '\n  void listen(); // it is covered while it says hello' : ''}
});
</script>
</body>
</html>
`;
}

const OWN = `The code inside the component that draws, moves and plays the character is aia-studio's (https://github.com/pederseo-dev/aia-studio),
under the MIT License. The character itself, its drawing and its animation, belongs to who made it.

MIT License

Copyright (c) 2026 pederseo-dev

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

/** Everything in the component's .zip, the guide first. @param {Exported} exported @param {string} component its .js @returns {KitFile[]} */
export function kitOf(exported, component) {
  const { base, sounds, ears, licences, personality } = exported;
  return [
    { name: 'README.md', data: guideOf(exported) },
    { name: `${base}.js`, data: component },
    ...sounds,
    ...ears,
    ...(personality ? [{ name: PERSONALITY_FILE, data: `${personality}\n` }] : []),
    { name: 'example.html', data: exampleOf(exported) },
    { name: 'LICENCES.txt', data: [OWN, ...licences].join(`\n${'='.repeat(120)}\n\n`) },
  ];
}
