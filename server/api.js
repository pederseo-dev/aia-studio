// The editor's local API, as a plain Node (req, res) handler. The Vite plugin mounts it in development and
// server/app.js in the desktop app, so both serve exactly the same routes. Everything done here has the origin "user".
//   GET    /api/status                      which app this is and where its documents live
//   GET    /api/update                      { current, latest?, url? }: a newer release, if any (update.js)
//   GET    /api/documents                   the documents: [{ id, name }]
//   POST   /api/documents                   { name, width?, height?, background? } → a new document
//   GET    /api/documents/<id>              { document, canUndo, canRedo }
//   DELETE /api/documents/<id>
//   POST   /api/documents/import            a project file (core/project.js) → it opened as a new document
//   POST   /api/documents/<id>/ops          { ops, note? } → applies a batch
//   POST   /api/documents/<id>/undo | redo   undo takes { skip: true } to drop a step that cannot be undone
//   POST   /api/documents/<id>/assets?name=<file name>   the picture's bytes → { src, naturalWidth, naturalHeight, … }
//   GET    /api/documents/<id>/assets/<name>             an asset file, as it is
//   POST   /api/documents/<id>/export   { format, ids?, scale?, background?, around?, resolved?, … } → the file (export.js;
//                                       a sprite sheet and its JSON, in one .zip)
//   GET    /api/events                      live notices of changes on disk (Server-Sent Events, see events.js)
//   /api/ai…                                 Connect AI (server/connect.js)

import { readFileSync } from 'node:fs';
import { IMAGE_MAX } from '../src/core/images.js';
import { StoreError } from './store.js';
import { exportFile } from './export.js';

// The app's version, from package.json: /api/status and the update check say it.
export const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const ORIGIN = 'user';
const BODY_MAX = 4 * 1024 * 1024;
/** A project file carries its pictures inside. */
const PROJECT_MAX = 256 * 1024 * 1024;

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {unknown} data
 */
export function respond(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

/** @param {import('node:http').IncomingMessage} req @param {number} [max] */
async function readBody(req, max = BODY_MAX) {
  let text = '';
  for await (const piece of req) {
    text += piece;
    if (text.length > max) throw new StoreError('The request is too big', 413);
  }
  try {
    return JSON.parse(text || '{}');
  } catch {
    throw new StoreError('The request body is not valid JSON', 400);
  }
}

/** The raw bytes of a request (an uploaded picture). @param {import('node:http').IncomingMessage} req */
async function readBytes(req) {
  /** @type {Buffer[]} */
  const pieces = [];
  let size = 0;
  for await (const piece of req) {
    size += piece.length;
    if (size > IMAGE_MAX) throw new StoreError(`The image is too big (at most ${IMAGE_MAX / 1048576} MB)`, 413);
    pieces.push(piece);
  }
  return new Uint8Array(Buffer.concat(pieces));
}

/**
 * The export options of a request body, checked: anything else is refused by exportFile.
 * @param {Record<string, unknown>} body @returns {import('./export.js').ExportOptions}
 */
function exportOptions(body) {
  const ids = Array.isArray(body.ids) ? body.ids : [];
  if (!ids.every((v) => typeof v === 'string')) throw new StoreError('ids is a list of ids', 400);
  const clips = Array.isArray(body.clips) ? body.clips : [];
  if (!clips.every((v) => typeof v === 'string')) throw new StoreError('clips is a list of ids', 400);
  const tint = Array.isArray(body.tint) ? body.tint : [];
  if (!tint.every((v) => typeof v === 'string')) throw new StoreError('tint is a list of ids', 400);
  const switches = body.switches && typeof body.switches === 'object' ? Object.entries(body.switches) : [];
  if (!switches.every(([, v]) => typeof v === 'string')) throw new StoreError('switches is a variant for each switch', 400);
  return {
    format: /** @type {import('./export.js').ExportFormat} */ (String(body.format ?? 'png')),
    ids: /** @type {string[]} */ (ids),
    scale: body.scale === undefined ? 1 : Number(body.scale),
    background: body.background !== false,
    around: body.around === true,
    resolved: body.resolved === true,
    voice: body.voice !== false,
    ears: body.ears === true,
    personality: body.personality !== false,
    ...(typeof body.clip === 'string' ? { clip: body.clip } : {}),
    ...(body.fps === undefined ? {} : { fps: Number(body.fps) }),
    ...(body.clips === undefined ? {} : { clips: /** @type {string[]} */ (clips) }),
    ...(body.padding === undefined ? {} : { padding: Number(body.padding) }),
    ...(typeof body.pivot === 'string' ? { pivot: body.pivot } : {}),
    ...(tint.length ? { tint: /** @type {string[]} */ (tint) } : {}),
    ...(switches.length ? { switches: /** @type {Record<string, string>} */ (Object.fromEntries(switches)) } : {}),
  };
}

/**
 * @param {{
 *   store: ReturnType<typeof import('./store.js').createStore>,
 *   events?: ReturnType<typeof import('./events.js').createEvents>,
 *   connect?: ReturnType<typeof import('./connect.js').createConnect>,
 *   update?: ReturnType<typeof import('./update.js').createUpdateCheck>,
 * }} options without update, GET /api/update never says there is a newer version (development)
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<boolean>}
 *   true when the request was an API route and has been answered
 */
export function createApi({ store, events, connect, update }) {
  /** @param {import('node:http').IncomingMessage} req @param {string[]} parts @param {URLSearchParams} query */
  async function route(req, parts, query) {
    const method = req.method;
    if (parts[0] === 'status' && parts.length === 1 && method === 'GET') {
      return { app: 'aia-studio', version, documents: store.folder };
    }
    if (parts[0] === 'update' && parts.length === 1 && method === 'GET') return update ? update() : { current: version };
    if (parts[0] === 'ai' && connect && parts.length <= 2) return connect(method, parts[1]);
    if (parts[0] !== 'documents') return null;
    const [, id, action] = parts;
    if (!id) {
      if (method === 'GET') return store.list();
      if (method === 'POST') return store.create(await readBody(req));
      return null;
    }
    if (!action) {
      if (id === 'import' && method === 'POST') return store.importProject(await readBody(req, PROJECT_MAX));
      if (method === 'GET') return store.get(id, ORIGIN);
      if (method === 'DELETE') return store.remove(id).then(() => ({ deleted: id }));
      return null;
    }
    if (action === 'assets' && parts.length === 3 && method === 'POST') {
      return store.saveAsset(id, query.get('name') ?? 'image', await readBytes(req));
    }
    if (method !== 'POST' || parts.length !== 3) return null;
    if (action === 'ops') {
      const { ops, note } = await readBody(req);
      return store.apply(id, ops, { origin: ORIGIN, note: typeof note === 'string' ? note : undefined });
    }
    if (action === 'undo') return store.undo(id, ORIGIN, { skip: (await readBody(req)).skip === true });
    if (action === 'redo') return store.redo(id, ORIGIN);
    return null;
  }

  return async (req, res) => {
    const pathname = (req.url ?? '/').split('?')[0];
    if (!pathname.startsWith('/api/')) return false;
    if (pathname === '/api/events' && req.method === 'GET' && events) {
      events.listen(res);
      return true;
    }
    try {
      const parts = pathname.slice('/api/'.length).split('/').filter(Boolean).map(decodeURIComponent);
      if (parts[0] === 'documents' && parts[2] === 'assets' && parts.length === 4 && req.method === 'GET') {
        const { bytes, mime } = await store.readAsset(parts[1], parts[3]);
        res.statusCode = 200;
        res.setHeader('Content-Type', mime);
        // An asset's name never gets other bytes (a new picture gets a new name), so it can be kept.
        res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (mime === 'image/svg+xml') res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
        res.end(bytes);
        return true;
      }
      if (parts[0] === 'documents' && parts[2] === 'export' && parts.length === 3 && req.method === 'POST') {
        const file = await exportFile(store, parts[1], (await store.get(parts[1], ORIGIN)).document, exportOptions(await readBody(req)));
        res.statusCode = 200;
        res.setHeader('Content-Type', file.mime);
        res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.end(file.data);
        return true;
      }
      const query = new URL(req.url ?? '/', 'http://localhost').searchParams;
      const result = await route(req, parts, query);
      if (result === null) respond(res, 404, { error: 'Not found' });
      else respond(res, 200, result);
    } catch (e) {
      respond(res, typeof e.status === 'number' ? e.status : 500, { error: e.message });
    }
    return true;
  };
}
