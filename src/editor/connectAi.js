// Connect AI (decision 11 in docs/rebuild.md): the button at the right of the tabs row shows the active AI (a dot while
// its MCP server runs) and opens the dialog with the two ways, Claude Desktop and another AI. The server does the work
// (server/connect.js); this only shows its status and calls it.

import { notify } from './state.js';

const $ = (/** @type {string} */ selector) => /** @type {HTMLElement} */ (document.querySelector(selector));

/**
 * @typedef {'claude' | 'other'} Client
 * @typedef {{
 *   active: Client | null,
 *   claudeDesktop: { config: string, status: 'missing' | 'current' | 'outdated' | 'invalid' } | null,
 *   running: (string | null)[],
 *   otherJson: string,
 * }} Status
 */

const dialog = /** @type {HTMLDialogElement} */ ($('#connect-dialog'));
const LABELS = { claude: 'Claude Desktop', other: 'Another AI' };

/** @param {string} method @param {string} [target] @returns {Promise<Status>} */
async function call(method, target) {
  const response = await fetch(`/api/ai${target ? `/${target}` : ''}`, { method });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `${response.status} ${response.statusText}`);
  return data;
}

/** @param {Status} status */
function show(status) {
  const runs = (/** @type {Client} */ client) => status.running.includes(client);
  $('#connect-label').textContent = status.active ? LABELS[status.active] : 'Connect AI';
  $('#connect-dot').hidden = !(status.active && runs(status.active));
  $('#connect-button').title = status.active
    ? `${LABELS[status.active]} is the active AI${runs(status.active) ? ' and is connected now' : ''}. Click to change it`
    : 'Connect AI: Claude Desktop or another AI';

  for (const section of dialog.querySelectorAll('.connect-way')) {
    const client = /** @type {Client} */ (section.getAttribute('data-client'));
    section.classList.toggle('active', status.active === client);
    /** @type {HTMLElement} */ (section.querySelector('.badge')).hidden = status.active !== client;
  }

  const claude = /** @type {HTMLElement} */ (dialog.querySelector('[data-client="claude"]'));
  const state = /** @type {HTMLElement} */ (claude.querySelector('.connect-state'));
  const text = /** @type {HTMLElement} */ (claude.querySelector('.connect-text'));
  const connect = /** @type {HTMLButtonElement} */ (claude.querySelector('[data-connect="claude"]'));
  const disconnect = /** @type {HTMLButtonElement} */ (claude.querySelector('[data-connect="disconnect"]'));
  const desktop = status.claudeDesktop;
  connect.disabled = !desktop;
  disconnect.hidden = !desktop || desktop.status === 'missing' || desktop.status === 'invalid';
  if (!desktop) {
    state.textContent = 'Not found';
    text.textContent = 'Install Claude Desktop from claude.ai/download and open it once, then come back here.';
    connect.textContent = 'Connect';
  } else if (desktop.status === 'missing') {
    state.textContent = 'Not connected';
    text.textContent = 'Adds aia-studio to Claude Desktop’s settings (everything else in them stays as it is). Restart Claude Desktop afterwards.';
    connect.textContent = 'Connect';
  } else if (desktop.status === 'outdated') {
    state.textContent = 'Needs an update';
    text.textContent = 'Its entry points to another documents folder or an older place of aia-studio. Update it, then restart Claude Desktop.';
    connect.textContent = 'Update';
  } else if (desktop.status === 'invalid') {
    state.textContent = 'Settings unreadable';
    text.textContent = `Claude Desktop’s settings file is not valid JSON, so it is not touched: ${desktop.config}`;
    connect.textContent = 'Connect';
  } else {
    state.textContent = runs('claude') ? 'Connected now' : 'Set up';
    text.textContent = runs('claude')
      ? 'Claude Desktop is running aia-studio’s MCP server.'
      : 'In Claude Desktop’s settings. Restart Claude Desktop if it was open when you connected it.';
    connect.textContent = 'Use Claude';
    connect.hidden = status.active === 'claude';
  }
  if (desktop?.status !== 'current') connect.hidden = false;

  const other = /** @type {HTMLElement} */ (dialog.querySelector('[data-client="other"]'));
  /** @type {HTMLElement} */ (other.querySelector('.connect-state')).textContent = runs('other') ? 'Connected now' : '';
  $('#connect-json').textContent = status.otherJson;
}

async function refresh() {
  try {
    show(await call('GET'));
  } catch {
    // The server is not there (it went away for a moment): the next refresh tries again.
  }
}

/** @param {string} method @param {Client | 'claude'} target */
async function act(method, target) {
  try {
    show(await call(method, target));
  } catch (e) {
    notify(e.message);
  }
}

/** Copies the JSON; where the clipboard API is refused, by selecting it and the old copy command. */
async function copyJson() {
  const pre = $('#connect-json');
  try {
    await navigator.clipboard.writeText(pre.textContent ?? '');
    return true;
  } catch {
    const range = document.createRange();
    range.selectNodeContents(pre);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    return document.execCommand('copy');
  }
}

export function setupConnectAi() {
  $('#connect-button').addEventListener('click', () => {
    refresh();
    dialog.showModal();
  });
  for (const button of dialog.querySelectorAll('[data-close]')) button.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', async (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest('[data-connect]');
    const what = button?.getAttribute('data-connect');
    if (what === 'claude') act('POST', 'claude');
    if (what === 'disconnect') act('DELETE', 'claude');
    if (what === 'other') {
      if (!(await copyJson())) notify('The JSON could not be copied: select it and copy it by hand.');
      act('POST', 'other');
    }
  });
  refresh();
  // The dot follows the MCP servers starting and stopping (an AI client opened or closed).
  setInterval(refresh, 10000);
  window.addEventListener('focus', refresh);
}
