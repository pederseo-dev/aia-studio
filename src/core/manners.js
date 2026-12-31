// The ways of speaking a script asks a voice for (decision 29 in docs/roadmap.md): {voice: scared}. One list, the same for
// every character and every speaker, apart from the moods and gestures of the drawing, which each character names its own way.
// How each speaker does each one is in its voice's file (tools/voices.js): here are only the names, which scripts keep.

/** Speaking with no manner: how every script starts. */
export const NORMAL = 'normal';

/** Each manner, and what it is for. @type {Record<string, string>} */
export const MANNERS = {
  [NORMAL]: 'calm, with no emotion',
  happy: 'glad, cheerful',
  ecstatic: 'very excited, fast and high',
  sad: 'close to tears',
  crying: 'crying as it speaks',
  angry: 'angry, not shouting',
  shout: 'shouting',
  scared: 'trembling with fear',
  surprised: 'it cannot believe it',
  awe: 'in wonder, almost whispering',
  loving: 'tender, in love',
  shy: 'embarrassed',
  teasing: 'making fun, sing-song',
  laughing: 'laughing as it speaks',
  childish: 'a child that whines',
  dramatic: 'theatrical, exaggerated',
  villain: 'evil, sinister',
  commanding: 'stern, giving orders',
  whisper: 'whispering',
  secret: 'a secret nobody else may hear',
  sleepy: 'half asleep, slow',
  bored: 'bored, dragging the words',
  breathless: 'out of breath, as after running',
};
