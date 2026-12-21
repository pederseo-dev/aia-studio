// About aia-studio (☰ menu): the version, where the documents live and the licenses, FFmpeg's GPL included. And the
// update notice (decision 18): a link at the right of the tabs row when GitHub has a newer release. Only a link:
// the user downloads and installs it by hand.

import { api } from './api.js';

const $ = (/** @type {string} */ selector) => /** @type {HTMLElement} */ (document.querySelector(selector));

export function setupAbout() {
  const dialog = /** @type {HTMLDialogElement} */ ($('#about-dialog'));
  for (const button of dialog.querySelectorAll('[data-close]')) button.addEventListener('click', () => dialog.close());
  $('#menu').addEventListener('click', async (event) => {
    if (!(/** @type {HTMLElement} */ (event.target).closest('[data-about]'))) return;
    const status = await api.status().catch(() => null);
    $('#about-version').textContent = status ? `Version ${status.version}` : '';
    $('#about-documents').textContent = status?.documents ?? '';
    dialog.showModal();
  });

  // The web version is always the latest; the update notice is the desktop app's.
  if (api.web) return;
  api
    .update()
    .then(({ latest, url }) => {
      if (!latest || !url) return;
      const link = /** @type {HTMLAnchorElement} */ ($('#update-link'));
      link.href = url;
      link.textContent = `Version ${latest} is out`;
      link.title = `aia-studio ${latest} is available: download its installer and run it (your documents stay)`;
      link.hidden = false;
    })
    .catch(() => {});
}
