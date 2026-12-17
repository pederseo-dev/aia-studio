// The columns beside the canvas are stacks of panels (Layers on the left; Clips, Poses, Parameters and the Inspector on
// the right), each folded or unfolded by a click on its title, as the property groups of Rive. A folded panel keeps only
// its header, so the others take its room. What is folded is kept per person in the browser.

const KEY = 'aia.panels';

/** @returns {Record<string, boolean>} folded panels by name */
function loadFolded() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return saved && typeof saved === 'object' ? saved : {};
  } catch {
    return {};
  }
}

/** @param {Record<string, boolean>} folded */
function keep(folded) {
  try {
    localStorage.setItem(KEY, JSON.stringify(folded));
  } catch {
    // Not kept: every panel opens unfolded next time.
  }
}

/** @param {HTMLElement} section @param {boolean} fold */
function setFolded(section, fold) {
  section.classList.toggle('folded', fold);
  const toggle = section.querySelector(':scope > .header > .panel-toggle');
  toggle?.setAttribute('aria-expanded', String(!fold));
  if (toggle instanceof HTMLElement) toggle.title = `${fold ? 'Unfold' : 'Fold'} ${section.querySelector('h2')?.textContent ?? 'the panel'}`;
}

/** Makes every panel (a section with data-panel) fold by its title. */
export function setupPanels() {
  const folded = loadFolded();
  for (const section of document.querySelectorAll('section[data-panel]')) {
    if (!(section instanceof HTMLElement)) continue;
    const name = section.dataset.panel ?? '';
    setFolded(section, folded[name] === true);
    section.querySelector(':scope > .header > .panel-toggle')?.addEventListener('click', () => {
      const fold = !section.classList.contains('folded');
      setFolded(section, fold);
      folded[name] = fold;
      keep(folded);
    });
  }
}
