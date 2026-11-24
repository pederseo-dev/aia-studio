// Connect AI (decision 11 in docs/rebuild.md): Claude Desktop or another AI, one at a time. Both run the same stdio MCP
// server (mcp/server.js); the entry each one gets carries AIA_CLIENT, and the person's choice of the active one is
// kept in <documents>/.aia/ai.json, so an MCP server whose client is not the active one refuses its commands.
//   GET    /api/ai           the active AI, Claude Desktop's config and its state, the running MCP servers, the JSON
//   POST   /api/ai/claude    adds (or updates) our entry in Claude Desktop's config and makes Claude the active AI
//   DELETE /api/ai/claude    takes our entry out (and Claude stops being the active AI)
//   POST   /api/ai/other     makes another AI the active one (the editor calls it when the JSON is copied)

import fs from 'node:fs/promises';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SERVER_NAME = 'aia-studio';
export const MCP_ENTRY = fileURLToPath(new URL('../mcp/server.js', import.meta.url));
const CONFIG_FILE = 'claude_desktop_config.json';

/** @typedef {'claude' | 'other'} Client */
/** @typedef {{ command: string, args: string[], env: Record<string, string> }} McpEntry */

export const CLIENTS = /** @type {const} */ (['claude', 'other']);
const LABELS = { claude: 'Claude Desktop', other: 'another AI' };
/** @param {Client} client */
export const clientLabel = (client) => LABELS[client] ?? client;

const stateFolder = (documents) => path.join(documents, '.aia');
const choiceFile = (documents) => path.join(stateFolder(documents), 'ai.json');
const markers = (documents) => path.join(stateFolder(documents), 'mcp');

/**
 * The entry that starts our MCP server for `client` on this documents folder. In Electron its own executable runs
 * the server as plain Node, so the person needs no Node of their own.
 * @param {string} documents @param {Client} client @returns {McpEntry}
 */
export function mcpEntry(documents, client, { execPath = process.execPath, electron = !!process.versions.electron } = {}) {
  return {
    command: execPath,
    args: [MCP_ENTRY],
    env: { ...(electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}), AIA_DOCUMENTS: path.resolve(documents), AIA_CLIENT: client },
  };
}

// The active AI

/** @param {string} documents @returns {Client | null} */
export function activeClient(documents) {
  try {
    const { active } = JSON.parse(readFileSync(choiceFile(documents), 'utf8'));
    return CLIENTS.includes(active) ? active : null;
  } catch {
    return null;
  }
}

/** @param {string} documents @param {Client | null} client */
export function setActiveClient(documents, client) {
  mkdirSync(stateFolder(documents), { recursive: true });
  writeFileSync(choiceFile(documents), JSON.stringify({ active: client }) + '\n');
}

/**
 * Why an MCP server started for `client` may not run commands now, or null. An MCP server without a client (started
 * from the repo for development) and a folder where no AI was picked yet are not restricted.
 * @param {string | undefined} client @param {Client | null} active
 */
export function clientRefusal(client, active) {
  if (!client || !active || client === active) return null;
  return (
    `aia-studio is connected to ${clientLabel(active)} right now, and only one AI works on the documents at a time. ` +
    `Ask the person to pick this AI in the editor's Connect AI dialog if they want to use it here.`
  );
}

// Running MCP servers: each one leaves <documents>/.aia/mcp/<pid>.json while it runs.

/**
 * Leaves this process's marker until it exits.
 * @param {string} documents @param {{ client?: string, pid?: number }} info
 */
export function markRunning(documents, { client, pid = process.pid }) {
  const file = path.join(markers(documents), `${pid}.json`);
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ pid, client: client ?? null, started: new Date().toISOString() }));
  } catch (e) {
    console.error(`aia-studio: could not write the MCP status marker (${e.message})`);
  }
  const remove = () => {
    try {
      unlinkSync(file);
    } catch {}
  };
  process.once('exit', remove);
  for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) process.once(signal, () => process.exit(0));
  return remove;
}

/** @param {number} pid */
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/**
 * The clients of the MCP servers running on this documents folder (null: one without a client). A marker whose process
 * is gone (a crash) is removed.
 * @param {string} documents @param {{ isAlive?: (pid: number) => boolean }} [options]
 * @returns {Promise<(string | null)[]>}
 */
export async function runningClients(documents, { isAlive = alive } = {}) {
  const folder = markers(documents);
  const running = [];
  for (const name of (await fs.readdir(folder).catch(() => [])).filter((n) => /^\d+\.json$/.test(n))) {
    const file = path.join(folder, name);
    try {
      const marker = JSON.parse(await fs.readFile(file, 'utf8'));
      if (isAlive(marker.pid)) running.push(marker.client ?? null);
      else await fs.rm(file, { force: true });
    } catch {
      // half written: read again on the next check
    }
  }
  return running;
}

// Claude Desktop's config: { mcpServers: { name: { command, args, env } }, …other settings }. Only our own entry is
// ever added, changed or taken out; everything else stays exactly as it was.

/**
 * Where Claude Desktop keeps its config, most likely first. On Windows it depends on how it was installed: the
 * classic installer uses %APPDATA%\Claude, the Microsoft Store (MSIX) build a virtualized copy of it under
 * %LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude, and newer builds %LOCALAPPDATA%\Claude-Data\<package>.
 * @param {{ platform?: string, env?: Record<string, string | undefined>, home?: string, list?: (dir: string) => string[] }} [system]
 * @returns {string[]}
 */
export function claudeDesktopCandidates({ platform = process.platform, env = process.env, home = os.homedir(), list = safeList } = {}) {
  if (platform === 'darwin') return [path.join(home, 'Library', 'Application Support', 'Claude', CONFIG_FILE)];
  if (platform !== 'win32') return [path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude', CONFIG_FILE)];
  const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const packages = list(path.join(local, 'Packages')).filter((d) => /^Claude_/i.test(d));
  const data = list(path.join(local, 'Claude-Data')).filter((d) => /^claude_/i.test(d));
  return [
    ...data.map((d) => path.win32.join(local, 'Claude-Data', d, CONFIG_FILE)),
    ...packages.map((d) => path.win32.join(local, 'Packages', d, 'LocalCache', 'Roaming', 'Claude', CONFIG_FILE)),
    path.win32.join(roaming, 'Claude', CONFIG_FILE),
  ];
}

/** @param {string} dir */
function safeList(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * The Claude Desktop config this machine uses, or null if Claude Desktop does not seem to be installed. An existing
 * config file wins (the most recently written one); otherwise the first candidate whose folder exists.
 * @param {Parameters<typeof claudeDesktopCandidates>[0] & { exists?: (p: string) => boolean, modified?: (p: string) => number }} [system]
 * @returns {string | null}
 */
export function findClaudeDesktopConfig(system = {}) {
  const { exists = existsSync, modified = (p) => statSync(p).mtimeMs } = system;
  const candidates = claudeDesktopCandidates(system);
  const files = candidates.filter((c) => exists(c));
  if (files.length) return files.sort((a, b) => modified(b) - modified(a))[0];
  return candidates.find((c) => exists(path.dirname(c))) ?? null;
}

/** @param {string | null | undefined} text @returns {Record<string, any>} */
function parseConfig(text) {
  // A file saved with Notepad may start with a byte order mark.
  text = text?.replace(/^﻿/, '');
  if (!text?.trim()) return {};
  let config;
  try {
    config = JSON.parse(text);
  } catch (e) {
    throw new Error(`The Claude Desktop config is not valid JSON (${e.message}); fix it or move it away first. It was not changed.`);
  }
  if (config == null || typeof config !== 'object' || Array.isArray(config)) throw new Error('The Claude Desktop config is not a JSON object; it was not changed.');
  if (config.mcpServers != null && (typeof config.mcpServers !== 'object' || Array.isArray(config.mcpServers))) {
    throw new Error('"mcpServers" in the Claude Desktop config is not an object; it was not changed.');
  }
  return config;
}

// Key order does not matter (Claude Desktop may rewrite the file with its own order).
const canonical = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : Array.isArray(v) ? v.map(canonical) : v);
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const format = (config) => JSON.stringify(config, null, 2) + '\n';

/**
 * Our entry in a config text: 'missing', 'current' (exactly `entry`) or 'outdated' (there, but for example pointing at
 * another documents folder or an older place of the app).
 * @param {string | null | undefined} text @param {McpEntry} entry
 * @returns {'missing' | 'current' | 'outdated'}
 */
export function entryStatus(text, entry) {
  const ours = parseConfig(text).mcpServers?.[SERVER_NAME];
  if (!ours) return 'missing';
  return same(ours, entry) ? 'current' : 'outdated';
}

/** The config text with our entry added or replaced. @param {string | null | undefined} text @param {McpEntry} entry */
export function addEntry(text, entry) {
  const config = parseConfig(text);
  if (same(config.mcpServers?.[SERVER_NAME], entry)) return { text: text ?? format(config), changed: false };
  config.mcpServers = { ...(config.mcpServers ?? {}), [SERVER_NAME]: entry };
  return { text: format(config), changed: true };
}

/** The config text without our entry. @param {string | null | undefined} text */
export function removeEntry(text) {
  const config = parseConfig(text);
  if (!config.mcpServers?.[SERVER_NAME]) return { text: text ?? '', changed: false };
  const { [SERVER_NAME]: _removed, ...rest } = config.mcpServers;
  config.mcpServers = rest;
  return { text: format(config), changed: true };
}

/** @param {string} file */
const readText = (file) => fs.readFile(file, 'utf8').catch((e) => (e.code === 'ENOENT' ? null : Promise.reject(e)));

/**
 * Applies `change` to the config file (a missing file counts as empty), keeping what was there in
 * `<file>.aia-backup` and writing through a temp file.
 * @param {string} file @param {(text: string | null) => { text: string, changed: boolean }} change
 */
async function updateConfig(file, change) {
  const before = await readText(file);
  const { text, changed } = change(before);
  if (!changed) return;
  await fs.mkdir(path.dirname(file), { recursive: true });
  if (before != null) await fs.writeFile(`${file}.aia-backup`, before);
  await fs.writeFile(`${file}.tmp`, text);
  await fs.rename(`${file}.tmp`, file);
}

/** The JSON another AI's MCP settings take. @param {McpEntry} entry */
export const otherJson = (entry) => JSON.stringify({ mcpServers: { [SERVER_NAME]: entry } }, null, 2);

/**
 * @param {{ documents: string, findConfig?: () => string | null, entry?: (client: Client) => McpEntry }} options
 *   `findConfig` and `entry` for tests
 * @returns {(method: string | undefined, target: string | undefined) => Promise<unknown | null>} null: not a route
 */
export function createConnect({ documents, findConfig = () => findClaudeDesktopConfig(), entry = (client) => mcpEntry(documents, client) }) {
  async function status() {
    const config = findConfig();
    let claude = null;
    if (config) {
      let state;
      try {
        state = entryStatus(await readText(config), entry('claude'));
      } catch (e) {
        state = 'invalid';
      }
      claude = { config, status: state };
    }
    return { active: activeClient(documents), claudeDesktop: claude, running: await runningClients(documents), otherJson: otherJson(entry('other')) };
  }

  return async (method, target) => {
    if (!target && method === 'GET') return status();
    if (target === 'claude' && (method === 'POST' || method === 'DELETE')) {
      const config = findConfig();
      if (!config) throw Object.assign(new Error('Claude Desktop was not found on this computer. Install it from claude.ai/download and open it once.'), { status: 404 });
      if (method === 'POST') {
        await updateConfig(config, (text) => addEntry(text, entry('claude')));
        setActiveClient(documents, 'claude');
      } else {
        await updateConfig(config, removeEntry);
        if (activeClient(documents) === 'claude') setActiveClient(documents, null);
      }
      return status();
    }
    if (target === 'other' && method === 'POST') {
      setActiveClient(documents, 'other');
      return status();
    }
    return null;
  };
}
