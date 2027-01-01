// The component's test page (decision 21 in docs/roadmap.md): one .html that works from a double click, to try a
// character before putting it in an app: a box for the script, whole or in pieces, and what it takes. A page opened from
// a file cannot import a module, so the component's file goes inside, and what follows it uses it as an app would.

import { characterName, createName, exampleScript } from './component.js';
import { contractOf } from './contract.js';
import { voiceOf } from './voice.js';

/** @param {string} text */
const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Code inside a <script>: nothing in it ends it. @param {string} code */
const inScript = (code) => code.replace(/<(?=\/script|script|!--)/gi, '\\x3c');

const STYLE = `:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; font: 15px/1.5 system-ui, sans-serif; color: light-dark(#22212a, #ecebf2); background: light-dark(#f4f3f8, #201f27); }
main { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; max-width: 1200px; margin: 0 auto; padding: 24px; }
@media (max-width: 760px) { main { grid-template-columns: minmax(0, 1fr); } }
h1 { margin: 0 0 12px; font-size: 24px; }
h2 { margin: 24px 0 6px; font-size: 16px; }
p { margin: 6px 0; }
#character { overflow: hidden; border-radius: 10px; }
textarea { width: 100%; min-height: 110px; padding: 10px; font: inherit; color: inherit; background: light-dark(#fff, #2b2a33); border: 1px solid #8886; border-radius: 8px; resize: vertical; }
button { padding: 5px 12px; font: inherit; color: inherit; background: light-dark(#fff, #34333e); border: 1px solid #8886; border-radius: 7px; cursor: pointer; }
button.main { color: #fff; background: #6a4fd8; border-color: #6a4fd8; }
code, pre, .mark { font: 13px/1.5 ui-monospace, Consolas, monospace; }
.mark { margin: 0 4px 4px 0; padding: 2px 8px; }
.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 8px 0; }
#said { min-height: 3em; font-size: 17px; }
#said .to-say { opacity: 0.45; }
#ignored { margin: 0; padding-left: 18px; color: light-dark(#a4311b, #ffa08c); }
dt { margin-top: 10px; }
dd { margin: 0; opacity: 0.8; }
pre { white-space: pre-wrap; padding: 12px; background: light-dark(#fff, #2b2a33); border: 1px solid #8886; border-radius: 8px; }`;

/** What the page does with the component. `create` is the function that makes the character. */
const PAGE = `const get = (id) => document.getElementById(id);
const area = get('script');
const pet = create(get('character'));
let talk = null;

/** The pieces an AI sends: a few letters each, wherever they are cut. */
async function inPieces(text) {
  const mine = (talk = pet.perform());
  for (let i = 0; i < text.length && talk === mine; i += 7) {
    mine.add(text.slice(i, i + 7));
    await new Promise((next) => setTimeout(next, 60));
  }
  mine.end();
}
function act() {
  if (get('pieces').checked) inPieces(area.value);
  else talk = pet.perform(area.value);
}
get('act').addEventListener('click', act);
get('stop').addEventListener('click', () => pet.stop());
area.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) act();
});

// What it says, the part said marked, and the marks that do nothing.
let shown = '';
(function show() {
  requestAnimationFrame(show);
  if (!talk) return;
  const now = JSON.stringify([talk.text, talk.letter, talk.ignored]);
  if (now === shown) return;
  shown = now;
  const rest = document.createElement('span');
  rest.className = 'to-say';
  rest.textContent = talk.text.slice(talk.letter);
  get('said').replaceChildren(talk.text.slice(0, talk.letter), rest);
  get('ignored').replaceChildren(...talk.ignored.map(({ mark, problem }) => {
    const line = document.createElement('li');
    line.textContent = 'Ignored ' + mark + ': ' + problem;
    return line;
  }));
})();

/** The marks of a thing of the contract. */
function marksOf(id, e) {
  if (e.type === 'option') return e.options.map((o) => '{' + id + ': ' + o + '}');
  if (e.type === 'number') return [...new Set([e.min, e.rest, e.max])].sort((a, b) => a - b).map((n) => '{' + id + ': ' + n + '}');
  if (e.type === 'point') return ['1, 0', '-1, 0', '0, 1', '0, -1', '0, 0'].map((p) => '{' + id + ': ' + p + '}');
  if (e.type === 'switch' || e.type === 'hold') return ['{' + id + '}', '{' + id + ': false}'];
  return e.type === 'action' ? ['{' + id + '}'] : [];
}
for (const [id, e] of [...Object.entries(contract), ['wait', { about: 'A pause, in seconds' }]]) {
  const name = document.createElement('dt');
  const marks = id === 'wait' ? ['{wait: 0.5}'] : marksOf(id, e);
  name.append(...marks.map((mark) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mark';
    button.textContent = mark;
    button.addEventListener('click', () => {
      area.setRangeText(mark + ' ', area.selectionStart, area.selectionEnd, 'end');
      area.focus();
    });
    return button;
  }));
  if (!marks.length) name.append(id);
  const about = document.createElement('dd');
  about.textContent = e.about;
  get('contract').append(name, about);
}
get('instructions').textContent = instructions;`;

/** The same, for one that listens. */
const EARS = `

let ears = null;
const heard = (text) => (get('heard').textContent = text);
const label = () => (get('listen').textContent = ears?.listening ? 'Stop listening' : 'Talk to it');
const failed = (error) => {
  heard(error.code + ': ' + error.message);
  label();
};
get('listen').addEventListener('click', async () => {
  if (ears?.listening) {
    ears.stop();
    heard('');
    return label();
  }
  get('listen').disabled = true;
  try {
    heard('Getting its ears…');
    ears = await pet.listen({ onHearing: (text) => heard(text + '…'), onSaid: (text) => heard('You said: ' + text), onProblem: failed });
    heard('Listening');
    label();
  } catch (error) {
    failed(error);
  }
  get('listen').disabled = false;
});`;

/**
 * The test page.
 * @param {string} id @param {import('./document.js').Doc} doc
 * @param {string} component the component's file (componentModule)
 * @param {{ voice?: import('./voice.js').Voice | null, ears?: boolean }} [takes] the voice it takes along, and whether it listens
 */
export function componentPage(id, doc, component, { voice = voiceOf(doc), ears = false } = {}) {
  const name = escape(characterName(id, doc));
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}: test page</title>
<style>
${STYLE}
</style>
</head>
<body>
<main>
<section>
<h1>${name}</h1>
<div id="character"></div>
</section>
<section>
<label for="script">What it says, with marks of what it does at that word</label>
<textarea id="script" spellcheck="false">${escape(exampleScript(contractOf(doc), voice))}</textarea>
<div class="row">
<button type="button" id="act" class="main" title="Ctrl+Enter">Act</button>
<button type="button" id="stop">Stop</button>
<label title="The script comes a few letters at a time, as an AI writes it"><input type="checkbox" id="pieces"> In pieces, as an AI writes it</label>
</div>${ears ? `
<div class="row"><button type="button" id="listen" title="It hears you, and here you see what it understands: who answers is the app">Talk to it</button><span id="heard" role="status"></span></div>` : ''}
<p id="said" aria-live="polite"></p>
<ul id="ignored"></ul>
<h2>What it takes</h2>
<p>A click writes the mark where the cursor is.</p>
<dl id="contract"></dl>
<details>
<summary>The instructions for the AI’s prompt</summary>
<pre id="instructions"></pre>
</details>
</section>
</main>
<script type="module">
${inScript(component)}
// ---------- The page, using the component as an app would ----------
{
const create = ${createName(id)};
${PAGE}${ears ? EARS : ''}
}
</script>
</body>
</html>
`;
}
