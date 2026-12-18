// Is there a newer aia-studio (decision 18)? Only a notice: the installed app asks GitHub for the latest release once
// per run, and the editor shows a link to it when its version is newer. Nothing downloads or installs by itself. When
// the repo cannot be reached (no network, a private repo, GitHub refusing) the answer is simply "nothing newer".

export const RELEASES = 'https://github.com/pederseo-dev/aia-studio/releases';
const LATEST = 'https://api.github.com/repos/pederseo-dev/aia-studio/releases/latest';

/** "v0.8.0" or "0.8.0" → [0, 8, 0]; anything else (a pre-release, a name) → null. @param {unknown} tag */
export function versionOf(tag) {
  const match = typeof tag === 'string' ? /^v?(\d+)\.(\d+)\.(\d+)$/.exec(tag.trim()) : null;
  return match ? match.slice(1).map(Number) : null;
}

/** @param {unknown} latest @param {string} current @returns {boolean} */
export function isNewer(latest, current) {
  const a = versionOf(latest);
  const b = versionOf(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/**
 * @typedef {{ current: string, latest?: string, url?: string }} UpdateStatus latest and url only when newer
 * @param {{ current: string, fetch?: typeof globalThis.fetch }} options
 * @returns {() => Promise<UpdateStatus>} asks GitHub the first time, then answers the same
 */
export function createUpdateCheck({ current, fetch = globalThis.fetch }) {
  /** @type {Promise<UpdateStatus> | undefined} */
  let answer;
  async function ask() {
    try {
      const response = await fetch(LATEST, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'aia-studio' },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return { current };
      const release = await response.json();
      if (release?.draft || release?.prerelease || !isNewer(release?.tag_name, current)) return { current };
      const url = typeof release.html_url === 'string' && release.html_url.startsWith(`${RELEASES}/`) ? release.html_url : RELEASES;
      return { current, latest: String(release.tag_name).replace(/^v/, ''), url };
    } catch {
      return { current };
    }
  }
  return () => (answer ??= ask());
}
