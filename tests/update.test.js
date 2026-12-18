import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RELEASES, createUpdateCheck, isNewer, versionOf } from '../server/update.js';

test('versionOf reads plain versions, with or without v', () => {
  assert.deepEqual(versionOf('v0.8.0'), [0, 8, 0]);
  assert.deepEqual(versionOf('1.10.2'), [1, 10, 2]);
  for (const tag of ['0.8', 'v1.0.0-beta.1', 'latest', '', null, 8]) assert.equal(versionOf(tag), null, String(tag));
});

test('isNewer compares part by part, numbers not text', () => {
  assert.equal(isNewer('v0.9.0', '0.8.0'), true);
  assert.equal(isNewer('v0.10.0', '0.9.0'), true);
  assert.equal(isNewer('v1.0.0', '0.99.99'), true);
  assert.equal(isNewer('v0.8.0', '0.8.0'), false);
  assert.equal(isNewer('v0.7.5', '0.8.0'), false);
  assert.equal(isNewer('nonsense', '0.8.0'), false);
});

/** A fake fetch that answers with a release (or fails), counting the calls. */
function fakeFetch(/** @type {unknown} */ release, { ok = true, fail = false } = {}) {
  const calls = { count: 0 };
  const fetch = /** @type {typeof globalThis.fetch} */ (
    /** @type {unknown} */ (
      async () => {
        calls.count++;
        if (fail) throw new Error('offline');
        return { ok, json: async () => release };
      }
    )
  );
  return { fetch, calls };
}

test('a newer release gives its version and page; GitHub is asked once', async () => {
  const { fetch, calls } = fakeFetch({ tag_name: 'v0.9.0', html_url: `${RELEASES}/tag/v0.9.0` });
  const check = createUpdateCheck({ current: '0.8.0', fetch });
  assert.deepEqual(await check(), { current: '0.8.0', latest: '0.9.0', url: `${RELEASES}/tag/v0.9.0` });
  await check();
  assert.equal(calls.count, 1);
});

test('nothing newer when the release is the same, a pre-release, a draft, or GitHub fails', async () => {
  const cases = [
    fakeFetch({ tag_name: 'v0.8.0', html_url: `${RELEASES}/tag/v0.8.0` }),
    fakeFetch({ tag_name: 'v0.9.0', prerelease: true }),
    fakeFetch({ tag_name: 'v0.9.0', draft: true }),
    fakeFetch({ message: 'Not Found' }, { ok: false }),
    fakeFetch(null, { fail: true }),
  ];
  for (const { fetch } of cases) assert.deepEqual(await createUpdateCheck({ current: '0.8.0', fetch })(), { current: '0.8.0' });
});

test('a page outside the releases is not linked: the releases list is', async () => {
  const { fetch } = fakeFetch({ tag_name: 'v0.9.0', html_url: 'https://evil.example/download' });
  assert.equal((await createUpdateCheck({ current: '0.8.0', fetch })()).url, RELEASES);
});
