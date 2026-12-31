// The script of ▶ Live (decision 21), under the canvas: what the character says, with marks of what it does at each word,
// and it acts it as the exported component will (src/core/perform.js); over it, a box for the clips, one for the
// params, one for how the voice speaks and one for pauses, each with a + that writes its mark. Typing "{" offers the same, as a code editor does (src/core/scriptEdit.js). The text is kept per
// document in this browser.

import { contractOf } from '../core/contract.js';
import { isOver, letterAt } from '../core/perform.js';
import { MANNERS } from '../core/manners.js';
import { placeMark, spaceAfter, suggest } from '../core/scriptEdit.js';
import { voiceOf } from '../core/voice.js';
import { liveHush, liveSay, liveScript, scriptKey, state } from './state.js';

/**
 * @typedef {import('../core/contract.js').ContractEntry} ContractEntry
 * @typedef {import('../core/scriptEdit.js').Suggestion} Suggestion
 */

const area = /** @type {HTMLTextAreaElement} */ (document.getElementById('script-text'));
const play = /** @type {HTMLButtonElement} */ (document.getElementById('script-play'));
const progress = /** @type {HTMLElement} */ (document.getElementById('script-progress'));
const voiceNote = /** @type {HTMLElement} */ (document.getElementById('script-voice'));
const issues = /** @type {HTMLElement} */ (document.getElementById('script-issues'));
const adders = /** @type {HTMLElement} */ (document.getElementById('script-add'));

/** @type {string | null} the document whose text is in the box */
let shownDoc = null;
/** @type {string} what the boxes were last built from */
let builtFrom = '';
/** @type {import('../core/document.js').Doc | null} the document its contract was last read from */
let readFrom = null;
/** @type {{ acting: import('../core/perform.js').Acting, at: number } | null} the script and the letter shown */
let told = null;
/** @type {import('../core/contract.js').Contract} */
let contract = {};
/** Whether its voice does the manners (manners.js). */
let acts = false;
/** @type {import('../core/perform.js').Acting | null} the script whose ignored marks are listed */
let listed = null;

/** @param {string} tag @param {string} [className] @param {string} [text] */
function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** @param {string} text @param {string} title @param {() => void} click */
function button(text, title, click) {
  const b = /** @type {HTMLButtonElement} */ (el('button', '', text));
  b.type = 'button';
  b.title = title;
  b.addEventListener('click', click);
  return b;
}

/** @param {number} n */
const short = (n) => String(Math.round(n * 100) / 100 || 0);

// ---------- The text ----------

/** Writes over a piece of the text; Ctrl+Z in it takes it back. @param {number} from @param {number} to @param {string} text */
function replace(from, to, text) {
  area.focus();
  area.setSelectionRange(from, to);
  // The only way to write that the text's own undo knows.
  if (!document.execCommand('insertText', false, text)) {
    area.setRangeText(text, from, to, 'end');
    area.dispatchEvent(new Event('input'));
  }
}

/** Writes a mark where the caret is. @param {string} mark */
function writeMark(mark) {
  const { from, to, write } = placeMark(area.value, area.selectionStart, area.selectionEnd, mark);
  replace(from, to, write);
  closeOffers();
}

// ---------- What is offered while a mark is typed ----------

const offers = el('ul', 'script-offers');
offers.id = 'script-offers';
offers.setAttribute('role', 'listbox');
offers.hidden = true;

/** @type {{ from: number, to: number, items: Suggestion[], at: number } | null} */
let offered = null;

function closeOffers() {
  offered = null;
  offers.hidden = true;
  area.setAttribute('aria-expanded', 'false');
  area.removeAttribute('aria-activedescendant');
}

/** Where a character of the text is on the screen: the text drawn again in a box alike, with a mark in that place. @param {number} index */
function placeOf(index) {
  const style = getComputedStyle(area);
  const copy = el('div');
  for (const p of ['font', 'letterSpacing', 'lineHeight', 'padding', 'border', 'boxSizing', 'tabSize']) copy.style.setProperty(p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), /** @type {any} */ (style)[p]);
  Object.assign(copy.style, { position: 'fixed', visibility: 'hidden', top: '0', left: '0', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', width: `${area.clientWidth + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth)}px` });
  const mark = el('span', '', '{');
  copy.append(area.value.slice(0, index), mark, area.value.slice(index + 1));
  document.body.append(copy);
  const box = area.getBoundingClientRect();
  const at = mark.getBoundingClientRect();
  copy.remove();
  return { left: box.left + at.left, top: box.top + at.top - area.scrollTop, bottom: box.top + at.bottom - area.scrollTop };
}

/** Offers what the mark at the caret can be, if one is being typed. */
function showOffers() {
  const found = area.selectionStart === area.selectionEnd ? suggest(contract, area.value, area.selectionStart, acts) : null;
  if (!found?.items.length) return closeOffers();
  offered = { ...found, at: 0 };
  offers.replaceChildren(
    ...found.items.map((item, i) => {
      const li = el('li');
      li.id = `script-offer-${i}`;
      li.setAttribute('role', 'option');
      li.append(el('span', 'write', item.more ? `${item.write}…}` : item.write), el('span', 'about', item.about));
      // Before the text loses the focus.
      li.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        accept(i);
      });
      return li;
    }),
  );
  offers.hidden = false;
  area.setAttribute('aria-expanded', 'true');
  const at = placeOf(found.from);
  const { width, height } = offers.getBoundingClientRect();
  offers.style.left = `${Math.max(4, Math.min(at.left, innerWidth - width - 4))}px`;
  offers.style.top = `${at.top - height - 4 >= 0 ? at.top - height - 4 : at.bottom + 4}px`;
  choose(0);
}

/** @param {number} i */
function choose(i) {
  if (!offered) return;
  offered.at = (i + offered.items.length) % offered.items.length;
  [...offers.children].forEach((li, n) => li.setAttribute('aria-selected', String(n === offered?.at)));
  const li = offers.children[offered.at];
  li.scrollIntoView({ block: 'nearest' });
  area.setAttribute('aria-activedescendant', li.id);
}

/** Writes an offer: a name that takes a value goes on to its values. @param {number} i */
function accept(i) {
  if (!offered) return;
  const { from, to, items } = offered;
  const { write, more } = items[i];
  replace(from, to, more ? write : `${write}${spaceAfter(area.value, to)}`);
  if (more) showOffers();
  else closeOffers();
}

/** @param {KeyboardEvent} e @param {() => void} start */
function onKey(e, start) {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) start();
  else if (!offered || e.isComposing) return;
  else if (e.key === 'ArrowDown') choose(offered.at + 1);
  else if (e.key === 'ArrowUp') choose(offered.at - 1);
  else if (e.key === 'Enter' || e.key === 'Tab') accept(offered.at);
  else if (e.key === 'Escape') closeOffers();
  else return;
  e.preventDefault();
}

// ---------- What adds a mark ----------

/** The clip and the param picked. */
const picked = { clip: '', param: '' };
/** @type {Record<string, string>} the value picked for each name, kept while others are */
const values = {};

/**
 * A box that adds a mark: its name, what picks it and a + that says the mark it writes.
 * @param {string} name @param {Node[]} pickers @param {() => string} mark @returns {{ box: HTMLElement, say: () => void }}
 */
function adder(name, pickers, mark) {
  const add = button('', 'Write it where the cursor is', () => writeMark(mark()));
  add.className = 'add';
  const say = () => (add.textContent = `+ ${mark()}`);
  say();
  const box = el('div', 'adder');
  box.append(el('span', 'label', name), ...pickers, add);
  return { box, say };
}

/** @param {string} label @param {[string, string, string?][]} options value, text and title @param {string} value @param {(value: string) => void} change */
function picker(label, options, value, change) {
  const select = /** @type {HTMLSelectElement} */ (el('select'));
  select.setAttribute('aria-label', label);
  for (const [v, text, title] of options) {
    const option = new Option(text, v);
    if (title) option.title = title;
    select.add(option);
  }
  select.value = value;
  select.title = options.find(([v]) => v === value)?.[2] ?? '';
  select.addEventListener('change', () => change(select.value));
  return select;
}

/** The value of a mark to start from, by the type of what it is for. @param {ContractEntry} entry */
function firstValue(entry) {
  if (entry.type === 'option') return entry.options.find((o) => o !== entry.rest) ?? entry.rest ?? '';
  if (entry.type === 'number') return short(entry.rest === entry.max ? entry.min : entry.max);
  return entry.type === 'point' ? '1, 0' : 'on';
}

/** What picks the value of a clip's or a param's mark. @param {string} id @param {ContractEntry} entry @param {() => void} changed @returns {Node[]} */
function valueOf(id, entry, changed) {
  const set = (/** @type {string} */ value) => {
    values[id] = value;
    changed();
  };
  if (entry.type === 'switch' || entry.type === 'hold') return [picker(`${id}: on or off`, [['on', 'on'], ['off', 'off']], values[id], set)];
  if (entry.type === 'option') return [picker(`${id}'s value`, entry.options.map((o) => [o, o]), values[id], set)];
  if (entry.type === 'number') {
    const slider = /** @type {HTMLInputElement} */ (el('input'));
    slider.type = 'range';
    [slider.min, slider.max, slider.step] = [String(entry.min), String(entry.max), String((entry.max - entry.min) / 100 || 1)];
    slider.value = values[id];
    slider.title = `From ${short(entry.min)} to ${short(entry.max)}`;
    slider.setAttribute('aria-label', `${id}'s value`);
    slider.addEventListener('input', () => set(short(Number(slider.value))));
    return [slider];
  }
  return entry.type === 'point' ? [pointPicker(id, set)] : [];
}

/** A small pad: its point, by the pointer or the arrows. @param {string} id @param {(value: string) => void} set */
function pointPicker(id, set) {
  let [x, y] = values[id].split(',').map(Number);
  const pad = el('div', 'mini-pad');
  pad.tabIndex = 0;
  pad.title = `Where ${id} goes: drag the point, or use the arrows`;
  pad.setAttribute('role', 'slider');
  pad.setAttribute('aria-label', `${id}'s value`);
  const dot = el('span', 'dot');
  pad.append(dot);
  const show = () => {
    dot.style.left = `${((x + 1) / 2) * 100}%`;
    dot.style.top = `${((1 - y) / 2) * 100}%`;
    pad.setAttribute('aria-valuetext', `${x}, ${y}`);
  };
  const move = (/** @type {number} */ toX, /** @type {number} */ toY) => {
    [x, y] = [toX, toY].map((n) => Math.round(Math.min(1, Math.max(-1, n)) * 10) / 10 || 0);
    show();
    set(`${x}, ${y}`);
  };
  const drag = (/** @type {PointerEvent} */ e) => {
    const box = pad.getBoundingClientRect();
    move(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
  };
  pad.addEventListener('pointerdown', (e) => {
    pad.setPointerCapture(e.pointerId);
    drag(e);
  });
  pad.addEventListener('pointermove', (e) => {
    if (pad.hasPointerCapture(e.pointerId)) drag(e);
  });
  pad.addEventListener('keydown', (e) => {
    const by = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    move(x + by[0], y + by[1]);
  });
  show();
  return pad;
}

/** The box of the clips or of the params: which one, its value and the +. Null when there is none. @param {'clip' | 'param'} what */
function entryAdder(what) {
  const isClip = (/** @type {ContractEntry} */ e) => e.type === 'action' || e.type === 'hold' || e.type === 'switch';
  const entries = Object.entries(contract).filter(([, e]) => e.type !== 'lipsync' && isClip(e) === (what === 'clip'));
  if (!entries.length) return null;
  if (!entries.some(([id]) => id === picked[what])) picked[what] = entries[0][0];
  const id = picked[what];
  const entry = contract[id];
  // A value kept from before may not fit any more: an option renamed, a clip that loops now.
  const fits = entry.type === 'option' ? entry.options.includes(values[id]) : entry.type === 'number' ? Number(values[id]) >= entry.min && Number(values[id]) <= entry.max : entry.type === 'point' ? /,/.test(values[id]) : ['on', 'off'].includes(values[id]);
  if (!fits) values[id] = firstValue(entry);
  const mark = () => (isClip(entry) ? (entry.type !== 'action' && values[id] === 'off' ? `{${id}: false}` : `{${id}}`) : `{${id}: ${values[id]}}`);
  const which = picker(what === 'clip' ? 'Clip' : 'Parameter', entries.map(([name, e]) => [name, name, e.about]), id, (next) => {
    picked[what] = next;
    buildAdders();
    /** @type {HTMLElement | null} */ (adders.querySelector(`select[aria-label="${what === 'clip' ? 'Clip' : 'Parameter'}"]`))?.focus();
  });
  const made = adder(what === 'clip' ? 'Clip' : 'Parameter', [which, ...valueOf(id, entry, () => made.say())], mark);
  return made.box;
}

/** The pause's box, with the seconds typed before. */
let pause = '0.5';
function pauseAdder() {
  const seconds = /** @type {HTMLInputElement} */ (el('input'));
  Object.assign(seconds, { type: 'number', min: '0', max: '30', step: '0.1', value: pause });
  seconds.setAttribute('aria-label', 'Seconds of the pause');
  seconds.addEventListener('input', () => {
    pause = seconds.value;
    made.say();
  });
  const made = adder('Pause', [seconds], () => `{wait: ${Math.min(30, Math.max(0, Number(pause) || 0))}}`);
  return made.box;
}

/** The box of how the voice speaks, with the manner picked before. Null when its voice does none. */
let manner = 'happy';
function mannerAdder() {
  if (!acts) return null;
  const names = Object.keys(MANNERS).map((name) => /** @type {[string, string, string]} */ ([name, name, MANNERS[name]]));
  const which = picker('How the voice speaks', names, manner, (next) => {
    manner = next;
    which.title = MANNERS[next];
    made.say();
  });
  const made = adder('Voice', [which], () => `{voice: ${manner}}`);
  return made.box;
}

function buildAdders() {
  adders.replaceChildren(...[entryAdder('clip'), entryAdder('param'), mannerAdder(), pauseAdder()].filter((box) => box !== null));
}

// ---------- The view ----------

/** Acts the script (none written: nothing), or stops the one that goes on: ▶ Act / ■ Stop, as the Space key does. @returns {boolean} whether it did something */
export function toggleScript() {
  const now = liveScript();
  if (now && !now.over) liveHush();
  else if (area.value.trim()) start();
  else return false;
  return true;
}

/** Acts the script from how it starts. */
let start = () => {};

/** @param {() => void} run the frames of Live */
export function setupScriptView(run) {
  document.body.append(offers);
  start = () => {
    closeOffers();
    if (!area.value.trim()) return;
    liveSay(area.value);
    run();
  };
  area.addEventListener('input', () => {
    try {
      localStorage.setItem(scriptKey(shownDoc), area.value);
    } catch {
      // Not kept: it still acts.
    }
    showOffers();
  });
  area.addEventListener('keydown', (e) => onKey(e, start));
  // The caret moved: what is offered is of another place.
  area.addEventListener('keyup', (e) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) showOffers();
  });
  area.addEventListener('click', showOffers);
  area.addEventListener('blur', closeOffers);
  area.addEventListener('scroll', closeOffers);
  play.addEventListener('click', () => {
    if (!toggleScript()) area.focus();
  });
}

/** Shows the text of this document, what its character does, and where the script is. */
export function renderScriptView() {
  if (!state.live || !state.saved) {
    shownDoc = null;
    listed = null;
    closeOffers();
    return;
  }
  if (shownDoc !== state.active) {
    shownDoc = state.active;
    try {
      area.value = localStorage.getItem(scriptKey(shownDoc)) ?? '';
    } catch {
      area.value = '';
    }
  }
  const now = liveScript();
  const speaking = !!now && !now.over;
  // The character may be edited while this shows, by an AI for one.
  if (readFrom !== state.saved) {
    readFrom = state.saved;
    const next = contractOf(state.saved);
    acts = voiceOf(state.saved)?.kind === 'expressive';
    const key = JSON.stringify([next, acts]);
    if (key !== builtFrom) {
      builtFrom = key;
      contract = next;
      buildAdders();
    }
  }
  const does = speaking ? '■ Stop' : '▶ Act';
  if (play.textContent !== does) {
    play.textContent = does;
    play.title = speaking ? 'Stop the script and its clips (Space)' : 'Act the script from how it starts (Space, or Ctrl+Enter while writing)';
  }
  const { state: saying, problem } = now?.line ?? {};
  const note = problem ? `No voice: ${problem}` : speaking && saying === 'preparing' ? 'Getting the voice ready…' : '';
  voiceNote.hidden = !note;
  if (voiceNote.textContent !== note) voiceNote.textContent = note;
  progress.hidden = !now;
  if (now) {
    const at = isOver(now.acting) ? now.acting.text.length : letterAt(now.acting);
    if (told?.acting !== now.acting || told.at !== at) {
      told = { acting: now.acting, at };
      progress.replaceChildren(el('span', 'said', now.acting.text.slice(0, at)), now.acting.text.slice(at));
    }
  }
  if (listed === (now?.acting ?? null)) return;
  listed = now?.acting ?? null;
  issues.replaceChildren(...(listed?.marks ?? []).flatMap((m) => (m.problem ? [el('li', '', `Ignored ${m.mark}: ${m.problem}`)] : m.action?.taken ? [el('li', '', `${m.mark} is out of range: acted as ${m.action.taken}`)] : [])));
}
