// Where the documents live. Everything that reads or writes documents (the editor server today; the CLI and the MCP
// later) resolves the folder here, so they always agree. In order:
// 1. the `--documents <folder>` argument,
// 2. the AIA_DOCUMENTS environment variable (the installed desktop app sets it to its user data folder),
// 3. the repo's documents/ folder (running from source).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_DOCUMENTS = fileURLToPath(new URL('../documents/', import.meta.url));

/**
 * @param {{ argv?: string[], env?: Record<string, string | undefined> }} [from]
 * @returns {string} an absolute path
 */
export function resolveDocumentsFolder({ argv = process.argv, env = process.env } = {}) {
  const i = argv.indexOf('--documents');
  const chosen = (i >= 0 && argv[i + 1]) || env.AIA_DOCUMENTS;
  return path.resolve(chosen || REPO_DOCUMENTS);
}

/**
 * v1 installed with the same app id and kept its documents in the same folder, in a format this version cannot read:
 * its `document.json` has a `format` field and no `aia` field. Each such document folder is moved, whole, to
 * `<target>/<name>` (a free name: `_2`, `_3`… when taken), so it is kept but out of the documents list. Nothing is
 * deleted; a folder that cannot be read or moved stays where it is (decision 18).
 * @param {string} documents the documents folder
 * @param {string} target where the v1 documents go
 * @returns {string[]} the names of the folders moved
 */
export function moveV1Documents(documents, target) {
  let entries;
  try {
    entries = fs.readdirSync(documents, { withFileTypes: true });
  } catch {
    return [];
  }
  const moved = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const from = path.join(documents, entry.name);
    if (!isV1Document(path.join(from, 'document.json'))) continue;
    try {
      fs.mkdirSync(target, { recursive: true });
      let name = entry.name;
      for (let n = 2; fs.existsSync(path.join(target, name)); n++) name = `${entry.name}_${n}`;
      fs.renameSync(from, path.join(target, name));
      moved.push(entry.name);
    } catch {}
  }
  return moved;
}

/** @param {string} file */
function isV1Document(file) {
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    return !!doc && typeof doc === 'object' && 'format' in doc && !('aia' in doc);
  } catch {
    return false;
  }
}
