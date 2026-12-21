// The web version's "Desktop app" button (decision 19), where the desktop app has Connect AI: it opens a dialog that
// says what only the desktop app does (the AI, MP4 and GIF, documents as files) and links to the releases.

const $ = (/** @type {string} */ selector) => /** @type {HTMLElement} */ (document.querySelector(selector));

export function setupDesktopApp() {
  const dialog = /** @type {HTMLDialogElement} */ ($('#desktop-dialog'));
  for (const button of dialog.querySelectorAll('[data-close]')) button.addEventListener('click', () => dialog.close());
  $('#connect-button').hidden = true;
  const button = $('#desktop-button');
  button.hidden = false;
  button.addEventListener('click', () => dialog.showModal());
}
