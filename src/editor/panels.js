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

const HEIGHT_KEY = 'aia.panels.time';

/** The panel under the canvas (the timeline, or Live's script) takes the height its top edge is dragged to. */
function setupHeight() {
  const edge = /** @type {HTMLElement} */ (document.getElementById('time-size'));
  const space = /** @type {HTMLElement} */ (document.getElementById('space'));
  const [least, usual] = [140, 240];
  /** @param {number | null} to null: as it was */
  const set = (to) => {
    // The canvas keeps some room, in a small window too.
    const height = to === null ? usual : Math.round(Math.max(least, Math.min(to, space.clientHeight - 160)));
    document.body.style.setProperty('--time', `${height}px`);
    try {
      localStorage.setItem(HEIGHT_KEY, String(height));
    } catch {
      // Not kept: as usual next time.
    }
  };
  const now = () => parseFloat(getComputedStyle(document.body).getPropertyValue('--time')) || usual;
  try {
    const kept = Number(localStorage.getItem(HEIGHT_KEY));
    if (kept >= least) document.body.style.setProperty('--time', `${kept}px`);
  } catch {
    // As usual.
  }
  edge.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    edge.setPointerCapture(e.pointerId);
  });
  edge.addEventListener('pointermove', (e) => {
    if (edge.hasPointerCapture(e.pointerId)) set(space.getBoundingClientRect().bottom - e.clientY);
  });
  edge.addEventListener('dblclick', () => set(null));
  edge.addEventListener('keydown', (e) => {
    const by = { ArrowUp: 20, ArrowDown: -20 }[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    set(now() + by);
  });
}

/** Makes every panel (a section with data-panel) fold by its title. */
export function setupPanels() {
  setupHeight();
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
