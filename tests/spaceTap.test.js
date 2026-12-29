// The Space key (src/editor/spaceTap.js): a tap plays, held it moves the view.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSpaceTap, TAP } from '../src/editor/spaceTap.js';

test('Space: only a short press with nothing else done is a tap', () => {
  const space = createSpaceTap();
  space.press(0);
  assert.equal(space.held, true);
  assert.equal(space.release(100), true);
  assert.equal(space.held, false);
  assert.equal(space.release(110), false, 'once');

  space.press(1000);
  space.press(1000 + TAP);
  assert.equal(space.release(1000 + TAP + 50), false, 'held: its repeats do not start it again');

  space.press(3000);
  space.use();
  assert.equal(space.held, true, 'a drag goes on moving the view');
  assert.equal(space.release(3050), false, 'a drag');

  space.press(4000, false);
  assert.equal(space.release(4050), false, 'with Ctrl');
  space.press(5000);
  assert.equal(space.release(5050), true, 'and it taps again');
});
