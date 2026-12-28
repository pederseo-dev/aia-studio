// Spanish text as the phonemes the normal voice was trained with (the ones espeak-ng writes), from the rules of Spanish
// spelling: no dictionary. Latin American: c and z before e and i as s, ll as y. Checked against espeak's own answers in
// tests/voice.test.js.

/**
 * @typedef {{ p: string, at: number, vowel: boolean, acute?: boolean, y?: boolean, glide?: boolean, stress?: string, last?: boolean }} Sound
 *   p: the phoneme; at: the letter of the word it comes from; acute: it had a written accent; y: written with y;
 *   glide: the weak vowel after the strong one of its syllable; last: its stress is in one of the last two syllables
 */

const ACUTE = /** @type {Record<string, string>} */ ({ á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u' });
const PLAIN = /** @type {Record<string, string>} */ ({ b: 'b', v: 'b', w: 'w', j: 'x', ñ: 'ɲ', ç: 's' });

/** @param {string | undefined} c */
const isVowel = (c) => !!c && 'aeiouáéíóúü'.includes(c);
/** Whether a letter makes the c or g before it soft. @param {string | undefined} c */
const isFront = (c) => !!c && 'eiéí'.includes(c);

/** Words said with no stress of their own, and with a light one. */
const FLAT = new Set('el la los las lo le les me te se nos os a de del al en con por y e o u que si mi tu su mis tus sus ni sin'.split(' '));
const LIGHT = new Set('para pero cuando porque entre como hasta aunque sobre hacia nuestro nuestra nuestros nuestras desde donde vuestro vuestra contra'.split(' '));

const UNITS = 'cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte veintiuno veintidós veintitrés veinticuatro veinticinco veintiséis veintisiete veintiocho veintinueve'.split(' ');
const TENS = ',,,treinta,cuarenta,cincuenta,sesenta,setenta,ochenta,noventa'.split(',');
const HUNDREDS = ',ciento,doscientos,trescientos,cuatrocientos,quinientos,seiscientos,setecientos,ochocientos,novecientos'.split(',');

/** What a letter is called, for words with no vowel (an acronym). */
const NAMES = /** @type {Record<string, string>} */ ({ b: 'be', c: 'ce', d: 'de', f: 'efe', g: 'ge', h: 'ache', j: 'jota', k: 'ka', l: 'ele', m: 'eme', n: 'ene', ñ: 'eñe', p: 'pe', q: 'cu', r: 'erre', s: 'ese', t: 'te', v: 'uve', w: 'uve doble', x: 'equis', z: 'ceta' });

/** The one letter the voice writes these pairs of vowels with. */
const PAIRS = /** @type {Record<string, string>} */ ({ ai: 'I', au: 'W', ei: 'A', eu: 'eʊ', oi: 'oɪ', ou: 'O' });

/** A whole number in words. @param {number} n @returns {string} */
export function numberWords(n) {
  const short = (/** @type {string} */ words) => words.replace(/veintiuno$/, 'veintiún').replace(/uno$/, 'un');
  /** The words of the thousands or millions, and what is left. @param {number} unit @param {string} one @param {string} many */
  const big = (unit, one, many) => {
    const count = Math.floor(n / unit);
    return `${count === 1 ? one : `${short(numberWords(count))} ${many}`}${n % unit ? ` ${numberWords(n % unit)}` : ''}`;
  };
  if (n < 30) return UNITS[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` y ${UNITS[n % 10]}` : ''}`;
  if (n === 100) return 'cien';
  if (n < 1000) return `${HUNDREDS[Math.floor(n / 100)]}${n % 100 ? ` ${numberWords(n % 100)}` : ''}`;
  return n < 1e6 ? big(1000, 'mil', 'mil') : big(1e6, 'un millón', 'millones');
}

/** Money and signs, for one and for more. */
const MONEY = /** @type {Record<string, [string, string]>} */ ({ '€': ['euro', 'euros'], $: ['dólar', 'dólares'], '₲': ['guaraní', 'guaraníes'] });
const SIGNS = /** @type {Record<string, string>} */ ({ '%': 'por ciento', '&': 'y', '+': 'más', '=': 'igual a', '@': 'arroba', '°': 'grados' });

/** A number, with its thousands, its decimals and the money before or after it. */
const NUMBER = /([€$₲]\s?)?(\d{1,3}(?:\.\d{3})+(?!\d)|\d+)(?:(,)(\d+)(?!,?\d)|(?<!\d\.\d+)(\.)(\d{1,2})(?!\.?\d))?(\s?[€$₲])?/;

/** Digits in words: one by one when they are a phone, a code or longer than a number is said. @param {string} digits */
const digitsWords = (digits) => ((digits.length > 1 && digits[0] === '0') || digits.length > 12 ? [...digits].map((d) => UNITS[Number(d)]).join(' ') : numberWords(Number(digits)));

/** @param {string} token @returns {string} */
function amountWords(token) {
  const [, before, whole, comma, tenths, , cents, after] = /** @type {RegExpExecArray} */ (NUMBER.exec(token));
  const money = MONEY[(before ?? after ?? '').trim()];
  const digits = whole.replaceAll('.', '');
  const decimals = tenths ?? cents;
  let words = digitsWords(digits);
  if (decimals) words += ` ${comma ? 'coma' : 'punto'} ${digitsWords(decimals)}`;
  if (!money) return words;
  if (!decimals) words = words.replace(/veintiuno$/, 'veintiún').replace(/uno$/, 'un');
  return `${words}${/mill(ón|ones)$/.test(words) ? ' de' : ''} ${money[digits === '1' && !decimals ? 0 : 1]}`;
}

/** The sounds of a word's letters. @param {string} word @returns {Sound[]} */
function lettersOf(word) {
  /** @type {Sound[]} */
  const out = [];
  const add = (/** @type {string} */ p, /** @type {number} */ at, vowel = false) => out.push({ p, at, vowel });
  for (let i = 0; i < word.length; i++) {
    const c = word[i];
    const next = word[i + 1];
    const start = i;
    /** One sound for two equal letters. @param {string} two @param {string} one */
    const pair = (two, one) => {
      if (next === c) i++;
      add(next === c ? two : one, start);
    };
    if (c === 'ü') add('w', i);
    else if (isVowel(c)) {
      add(ACUTE[c] ?? c, i, true);
      out[out.length - 1].acute = c in ACUTE;
    } else if (c === 'c') {
      if (next === 'h') i++;
      add(next === 'h' ? 'ʧ' : isFront(next) ? 's' : 'k', start);
    } else if (c === 'q') {
      if (next === 'u') i++;
      add('k', start);
    } else if (c === 'g') {
      if (next === 'u' && isFront(word[i + 2])) i++;
      add(isFront(next) ? 'x' : 'ɡ', start);
    } else if (c === 'l') pair('ʝ', 'l');
    else if (c === 'r') pair('r', i === 0 || 'nls'.includes(word[i - 1]) ? 'r' : 'ɾ');
    else if (c === 'z') pair('ʦ', 's');
    else if (c === 'x') {
      if (i > 0) add('k', i);
      add('s', i);
    } else if (c === 'y') {
      add(isVowel(next) ? 'ʝ' : 'i', i, !isVowel(next));
      out[out.length - 1].y = !isVowel(next);
    } else if (c === 'h') {
      if (next !== 'i' || word[i + 2] !== 'e') continue;
      i++;
      add('j', start);
    } else if (c in PLAIN || 'dfkmnpst'.includes(c)) add(PLAIN[c] ?? c, i);
  }
  return out;
}

/** Whether a vowel is said with the one next to it. @param {Sound | undefined} s */
const isWeak = (s) => !!s && s.vowel && (s.p === 'i' || s.p === 'u') && !s.acute;

/** The word's sounds with its syllables and stress. @param {string} word @param {boolean} flat it has no stress @returns {Sound[]} */
function stressed(word, flat) {
  const sounds = lettersOf(word);
  /** Each syllable's vowels, and its strong one. @type {{ main: Sound, run: Sound[] }[]} */
  const syllables = [];
  for (let i = 0; i < sounds.length; i++) {
    if (!sounds[i].vowel) continue;
    let j = i;
    while (sounds[j + 1]?.vowel && (isWeak(sounds[j]) || isWeak(sounds[j + 1])) && !(sounds[j].acute && sounds[j].p === 'i')) j++;
    let run = sounds.slice(i, j + 1);
    const strong = run.filter((s) => !isWeak(s));
    if (strong.length > 1) {
      // One strong vowel each: it is cut before the second, and before the weak one that goes with that.
      const second = run.indexOf(strong[1]);
      j = i + second - 1;
      if (isWeak(run[second - 1]) && second - 1 > run.indexOf(strong[0])) j--;
      run = sounds.slice(i, j + 1);
    }
    const end = run[run.length - 1];
    syllables.push({ main: strong[0] ?? (end.y ? run.at(-2) ?? end : end), run });
    i = j;
  }
  for (const { main, run } of syllables) {
    const middle = run.indexOf(main);
    run.forEach((s, k) => {
      const at = sounds.indexOf(s);
      // After "pl", "tr"… a weak vowel stays whole.
      const cluster = at > 1 && 'lɾ'.includes(sounds[at - 1].p) && 'pbtdkɡf'.includes(sounds[at - 2].p);
      if (k < middle && !cluster) s.p = s.p === 'i' ? 'j' : 'w';
      if (k > middle) {
        s.glide = true;
        if (s.y && main.p === 'u') s.p = 'j';
      }
    });
  }
  if (!syllables.length) return sounds;

  const written = syllables.findIndex(({ run }) => run.some((s) => s.acute));
  const last = word[word.length - 1];
  let at = written >= 0 ? written : isVowel(last) || last === 'n' || last === 's' ? Math.max(0, syllables.length - 2) : syllables.length - 1;
  // An adverb in -mente keeps the stress of its adjective, and has its own.
  const adjective = /^(.{3,})mente$/.exec(word)?.[1];
  if (adjective) {
    const own = stressed(adjective, false).findIndex((s) => s.stress);
    if (own >= 0 && sounds[own]) sounds[own].stress = 'ˈ';
    at = syllables.length - 2;
  }
  if (flat) return sounds;
  syllables[at].main.stress = LIGHT.has(word) ? 'ˌ' : 'ˈ';
  syllables[at].main.last = !adjective && at >= syllables.length - 2;
  // A long way to the stress: the first syllable takes a light one.
  if (at > 1 && !adjective) syllables[0].main.stress ??= 'ˌ';
  return sounds;
}

/** The pieces of a text: words, numbers, spaces and single signs. */
const TOKENS = new RegExp(`[a-záéíóúüñçàèìòù]+|${NUMBER.source}|\\s+|[^\\s\\d]`, 'gu');

/** The words a piece of text is read as: a number's, a sign's, an acronym's letters, or itself. @param {string} token */
function wordsOf(token) {
  if (/\d/.test(token)) return amountWords(token).split(' ');
  const sign = SIGNS[token] ?? MONEY[token]?.[1];
  if (sign) return sign.split(' ');
  if (token.length > 1 && !/[aeiouyáéíóúü]/.test(token)) return [...token].flatMap((c) => (NAMES[c] ?? '').split(' '));
  return [token];
}

/**
 * A text's phonemes, spaces and punctuation too, and the letter of the text each comes from (inside a number or
 * an acronym, said longer than written, a letter and a part).
 * @param {string} text @returns {{ sounds: string[], letters: number[] }}
 */
export function phonemes(text) {
  /** @type {string[]} */
  const sounds = [];
  /** @type {number[]} */
  const letters = [];
  const add = (/** @type {string} */ sound, /** @type {number} */ at) => {
    sounds.push(sound);
    letters.push(at);
  };
  /** The last sound, or '' after a pause. */
  let before = '';
  // Letter by letter, so each keeps its place.
  const low = Array.from({ length: text.length }, (_, i) => (text[i].toLowerCase().length === 1 ? text[i].toLowerCase() : text[i])).join('');
  for (const m of low.matchAll(TOKENS)) {
    const [token] = m;
    const at = m.index;
    if (/^\s/.test(token)) {
      if (sounds.length && sounds[sounds.length - 1] !== ' ') add(' ', at);
      continue;
    }
    if (/^[^\p{L}\d]/u.test(token) && !/\d/.test(token) && !(token in SIGNS) && !(token in MONEY)) {
      if (!';:,.!?—…“”"()'.includes(token)) continue;
      add(token, at);
      before = '';
      continue;
    }
    const words = wordsOf(token);
    const asWritten = words[0] === token;
    // Next to another one with no space between them, as in "50%" or "5kg".
    if (before && sounds[sounds.length - 1] !== ' ') add(' ', at);
    const first = sounds.length;
    words.forEach((word, w) => {
      if (w) add(' ', at);
      const said = stressed(word, FLAT.has(word));
      for (let i = 0; i < said.length; i++) {
        const { vowel, stress, last, at: letter } = said[i];
        let { p } = said[i];
        const next = said[i + 1];
        const nasal = !!before && 'mnŋɲ'.includes(before);
        // b, d and g are soft but after a pause or an m or n.
        if (p === 'b' && before && !nasal) p = 'β';
        else if (p === 'd' && before && !nasal && before !== 'l') p = 'ð';
        else if (p === 'ɡ' && before && !nasal) p = 'ɣ';
        else if (p === 'n') {
          // It takes the place of what follows, in the next word too.
          const word2 = words[w + 1] ?? /^\s+([a-záéíóúüñ]+)/.exec(low.slice(at + token.length))?.[1] ?? '';
          const after = next?.p ?? lettersOf(word2)[0]?.p;
          if (after === 'b' || after === 'p') p = 'm';
          else if (after === 'ɡ' || after === 'x') p = 'ŋ';
        } else if (p === 'e' && last && stress === 'ˈ' && next?.p === 'n' && said[i + 2] && !said[i + 2].vowel && !'jw'.includes(said[i + 2].p)) p = 'ɛ';
        const from = asWritten ? at + letter : at;
        if (stress) add(stress, from);
        const pair = vowel && next?.glide ? PAIRS[p + next.p] : undefined;
        if (pair) {
          for (const c of pair) add(c, from);
          before = 'i';
          i++;
        } else {
          add(p, from);
          before = p;
        }
      }
    });
    if (!asWritten) for (let i = first; i < letters.length; i++) letters[i] = at + ((i - first) / (letters.length - first)) * token.length;
  }
  return { sounds, letters };
}
