import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO_DOCUMENTS, moveV1Documents, resolveDocumentsFolder } from '../server/folder.js';

test('the --documents argument wins over AIA_DOCUMENTS', () => {
  const folder = resolveDocumentsFolder({ argv: ['node', 'x', '--documents', 'from-arg'], env: { AIA_DOCUMENTS: 'from-env' } });
  assert.equal(folder, path.resolve('from-arg'));
});

test('AIA_DOCUMENTS is used when there is no argument', () => {
  assert.equal(resolveDocumentsFolder({ argv: [], env: { AIA_DOCUMENTS: 'from-env' } }), path.resolve('from-env'));
});

test("without either, the repo's documents/ folder", () => {
  assert.equal(resolveDocumentsFolder({ argv: [], env: {} }), path.resolve(REPO_DOCUMENTS));
  assert.equal(path.basename(REPO_DOCUMENTS), 'documents');
});

test('--documents without a folder after it is ignored', () => {
  assert.equal(resolveDocumentsFolder({ argv: ['--documents'], env: { AIA_DOCUMENTS: 'from-env' } }), path.resolve('from-env'));
});

test('the result is always absolute', () => {
  assert.ok(path.isAbsolute(resolveDocumentsFolder({ argv: ['--documents', 'relative/folder'], env: {} })));
});

/** A temporary folder with document folders: name → the document.json text (or null for none). */
function folderWith(/** @type {Record<string, string | null>} */ docs) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aia-folder-'));
  const documents = path.join(root, 'documents');
  for (const [name, text] of Object.entries(docs)) {
    fs.mkdirSync(path.join(documents, name, 'assets'), { recursive: true });
    if (text !== null) fs.writeFileSync(path.join(documents, name, 'document.json'), text);
    fs.writeFileSync(path.join(documents, name, 'history.jsonl'), '{}\n');
  }
  return { root, documents, target: path.join(root, 'documents-v1') };
}

test('v1 documents move, whole, to the target; the others stay', () => {
  const { root, documents, target } = folderWith({
    old: JSON.stringify({ format: 'aia-1', meta: {}, objects: [] }),
    current: JSON.stringify({ aia: 1, meta: {}, objects: [] }),
    broken: '{ not json',
    empty: null,
  });
  try {
    assert.deepEqual(moveV1Documents(documents, target), ['old']);
    assert.deepEqual(fs.readdirSync(documents).sort(), ['broken', 'current', 'empty']);
    assert.deepEqual(fs.readdirSync(path.join(target, 'old')).sort(), ['assets', 'document.json', 'history.jsonl']);
    assert.deepEqual(moveV1Documents(documents, target), [], 'the second start moves nothing');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a name already taken in the target gets a suffix', () => {
  const v1 = JSON.stringify({ format: 'aia-1', objects: [] });
  const { root, documents, target } = folderWith({ old: v1 });
  try {
    fs.mkdirSync(path.join(target, 'old'), { recursive: true });
    assert.deepEqual(moveV1Documents(documents, target), ['old']);
    assert.ok(fs.existsSync(path.join(target, 'old_2', 'document.json')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a documents folder that does not exist moves nothing', () => {
  assert.deepEqual(moveV1Documents(path.join(os.tmpdir(), 'aia-no-such-folder'), path.join(os.tmpdir(), 'aia-no-target')), []);
});
