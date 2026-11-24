import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  activeClient,
  addEntry,
  clientRefusal,
  createConnect,
  entryStatus,
  MCP_ENTRY,
  mcpEntry,
  removeEntry,
  runningClients,
  setActiveClient,
} from '../server/connect.js';

const temp = () => fs.mkdtemp(path.join(os.tmpdir(), 'aia-connect-'));

test('mcpEntry runs the MCP server with the documents folder and the client; in Electron as plain Node', () => {
  const plain = mcpEntry('docs', 'claude', { execPath: 'node', electron: false });
  assert.deepEqual(plain, { command: 'node', args: [MCP_ENTRY], env: { AIA_DOCUMENTS: path.resolve('docs'), AIA_CLIENT: 'claude' } });
  const electron = mcpEntry('docs', 'other', { execPath: 'aia-studio.exe', electron: true });
  assert.equal(electron.env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(electron.env.AIA_CLIENT, 'other');
});

test('only the active AI may run commands; development servers and a folder with no choice are free', () => {
  assert.equal(clientRefusal('claude', 'claude'), null);
  assert.equal(clientRefusal(undefined, 'claude'), null);
  assert.equal(clientRefusal('other', null), null);
  assert.match(clientRefusal('other', 'claude'), /connected to Claude Desktop.*Connect AI/);
  assert.match(clientRefusal('claude', 'other'), /connected to another AI/);
});

test('the active AI is kept in the documents folder', async () => {
  const documents = await temp();
  assert.equal(activeClient(documents), null);
  setActiveClient(documents, 'other');
  assert.equal(activeClient(documents), 'other');
  setActiveClient(documents, null);
  assert.equal(activeClient(documents), null);
  await fs.writeFile(path.join(documents, '.aia', 'ai.json'), '{"active":"someone"}');
  assert.equal(activeClient(documents), null);
});

test('our entry is added, updated and taken out of a config, leaving the rest as it was', () => {
  const entry = mcpEntry('docs', 'claude', { execPath: 'node', electron: false });
  const text = '﻿{"theme":"dark","mcpServers":{"other":{"command":"x","args":[]}}}';
  assert.equal(entryStatus(text, entry), 'missing');
  const added = addEntry(text, entry);
  assert.equal(added.changed, true);
  assert.equal(entryStatus(added.text, entry), 'current');
  const config = JSON.parse(added.text);
  assert.equal(config.theme, 'dark');
  assert.deepEqual(config.mcpServers.other, { command: 'x', args: [] });
  assert.equal(addEntry(added.text, entry).changed, false);
  assert.equal(entryStatus(added.text, mcpEntry('elsewhere', 'claude', { execPath: 'node', electron: false })), 'outdated');
  const removed = JSON.parse(removeEntry(added.text).text);
  assert.deepEqual(removed, { theme: 'dark', mcpServers: { other: { command: 'x', args: [] } } });
  assert.throws(() => addEntry('{ not json', entry), /not valid JSON.*not changed/);
});

test('Connect: Claude Desktop is connected and disconnected, another AI picked, one active at a time', async () => {
  const root = await temp();
  const documents = path.join(root, 'documents');
  const config = path.join(root, 'Claude', 'claude_desktop_config.json');
  await fs.mkdir(path.dirname(config));
  await fs.writeFile(config, '{"theme":"dark"}');
  const connect = createConnect({ documents, findConfig: () => config });

  let status = /** @type {any} */ (await connect('GET', undefined));
  assert.equal(status.active, null);
  assert.deepEqual(status.claudeDesktop, { config, status: 'missing' });
  assert.equal(JSON.parse(status.otherJson).mcpServers['aia-studio'].env.AIA_CLIENT, 'other');

  status = await connect('POST', 'claude');
  assert.equal(status.active, 'claude');
  assert.equal(status.claudeDesktop.status, 'current');
  const written = JSON.parse(await fs.readFile(config, 'utf8'));
  assert.equal(written.theme, 'dark');
  assert.equal(written.mcpServers['aia-studio'].env.AIA_CLIENT, 'claude');
  assert.equal(await fs.readFile(`${config}.aia-backup`, 'utf8'), '{"theme":"dark"}');

  status = await connect('POST', 'other');
  assert.equal(status.active, 'other');
  assert.equal(status.claudeDesktop.status, 'current', 'picking another AI leaves Claude Desktop set up');

  status = await connect('POST', 'claude');
  status = await connect('DELETE', 'claude');
  assert.equal(status.active, null);
  assert.equal(status.claudeDesktop.status, 'missing');
  assert.equal(await connect('PUT', 'claude'), null);

  const missing = createConnect({ documents, findConfig: () => null });
  assert.equal((/** @type {any} */ (await missing('GET', undefined))).claudeDesktop, null);
  await assert.rejects(missing('POST', 'claude'), (/** @type {any} */ e) => e.status === 404 && /not found/.test(e.message));
});

test('running MCP servers are read from their markers, and dead ones are cleaned up', async () => {
  const documents = await temp();
  const folder = path.join(documents, '.aia', 'mcp');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, '1.json'), JSON.stringify({ pid: 1, client: 'claude' }));
  await fs.writeFile(path.join(folder, '2.json'), JSON.stringify({ pid: 2, client: null }));
  assert.deepEqual((await runningClients(documents, { isAlive: (pid) => pid === 1 })).sort(), ['claude']);
  assert.deepEqual(await fs.readdir(folder), ['1.json']);
});

test('the MCP server refuses commands while another AI is active, and leaves its marker while it runs', async () => {
  const documents = await temp();
  setActiveClient(documents, 'claude');
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [MCP_ENTRY], env: { ...process.env, AIA_DOCUMENTS: documents, AIA_CLIENT: 'other' } }),
  );
  try {
    assert.deepEqual(await runningClients(documents), ['other']);
    const refused = /** @type {any} */ (await client.callTool({ name: 'aia', arguments: { command: 'list' } }));
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /connected to Claude Desktop/);
    setActiveClient(documents, 'other');
    const allowed = /** @type {any} */ (await client.callTool({ name: 'aia', arguments: { command: 'list' } }));
    assert.equal(allowed.isError, undefined);
  } finally {
    await client.close();
  }
});
