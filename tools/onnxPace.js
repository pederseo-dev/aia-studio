// Gives Tiny-TTS's model an input of its own for how long each sound lasts ("pace": 2 is twice as long), which it does not
// have: its lengths are multiplied by it just before they are rounded. An .onnx is a protobuf, read here only as far as
// that needs: https://github.com/onnx/onnx/blob/main/onnx/onnx.proto

/** @typedef {{ field: number, all: Uint8Array, body: Uint8Array }} Field all: with its tag; body: what is inside, if it has a length */

const text = new TextDecoder();
const bytes = new TextEncoder();

/** @param {Uint8Array} from @param {number} at @returns {[number, number]} the number, and where it ends */
function varint(from, at) {
  let [value, by] = [0, 1];
  for (;;) {
    const b = from[at++];
    value += (b & 127) * by;
    if (b < 128) return [value, at];
    by *= 128;
  }
}

/** @param {Uint8Array} message @returns {Field[]} */
function fieldsOf(message) {
  const out = [];
  for (let at = 0; at < message.length; ) {
    const start = at;
    let tag, size;
    [tag, at] = varint(message, at);
    const kind = tag & 7;
    let from = at;
    if (kind === 0) at = varint(message, at)[1];
    else if (kind === 1) at += 8;
    else if (kind === 5) at += 4;
    else {
      [size, from] = varint(message, at);
      at = from + size;
    }
    out.push({ field: Math.floor(tag / 8), all: message.subarray(start, at), body: message.subarray(from, at) });
  }
  return out;
}

/** @param {number} n */
function number(n) {
  const out = [];
  for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) + 128);
  return Uint8Array.from([...out, n]);
}

/** @param {Uint8Array[]} parts */
const joined = (parts) => new Uint8Array(Buffer.concat(parts));

/** A field with a length: a text or a message. @param {number} field @param {Uint8Array | string} body */
function put(field, body) {
  const inside = typeof body === 'string' ? bytes.encode(body) : body;
  return joined([number(field * 8 + 2), number(inside.length), inside]);
}

const [GRAPH, NODE, INPUT] = [7, 1, 11];
const PACE = 'pace';

/**
 * @param {Uint8Array} model @param {string} lengths the output of the node that rounds the lengths
 * @returns {Uint8Array} the model with the input "pace" (a float, [1]), which also gives `lengths`
 */
export function withPace(model, lengths) {
  let found = false;
  const graph = (/** @type {Uint8Array} */ body) => {
    const out = [];
    for (const f of fieldsOf(body)) {
      const parts = f.field === NODE ? fieldsOf(f.body) : [];
      if (!parts.some((p) => p.field === 2 && text.decode(p.body) === lengths)) {
        out.push(f.all);
        continue;
      }
      found = true;
      const from = parts.filter((p) => p.field === 1).map((p) => text.decode(p.body));
      if (from.length !== 1) throw new Error(`${lengths} is not made by a rounding`);
      out.push(put(NODE, joined([put(1, from[0]), put(1, PACE), put(2, 'lengths_paced'), put(3, 'paced'), put(4, 'Mul')])));
      out.push(put(NODE, joined(parts.map((p) => (p.field === 1 ? put(1, 'lengths_paced') : p.all)))));
    }
    // A float tensor of one number: type { tensor_type { elem_type: 1, shape { dim { dim_value: 1 } } } }.
    const shape = put(2, put(1, Uint8Array.from([8, 1])));
    out.push(put(INPUT, joined([put(1, PACE), put(2, put(1, joined([Uint8Array.from([8, 1]), shape])))])));
    return joined(out);
  };
  const made = joined(fieldsOf(model).map((f) => (f.field === GRAPH ? put(GRAPH, graph(f.body)) : f.all)));
  if (!found) throw new Error(`The model has no ${lengths}`);
  return made;
}
