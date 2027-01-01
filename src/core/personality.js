// Who a character is (decision 30 in docs/roadmap.md): a text for the prompt of the app's AI, kept in the document and given beside the
// component, never inside it: what the component says (its contract and instructions) is only how to move it.

/** The file it goes in, in a component's .zip. */
export const PERSONALITY_FILE = 'personality.md';

/** The document's personality, or '' when nobody wrote it. @param {import('./document.js').Doc} doc */
export const personalityOf = ({ meta }) => (typeof meta.personality === 'string' ? meta.personality.trim() : '');
