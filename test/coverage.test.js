'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { enumerate, split } = require('../match.user.js');
const { palettes } = require('../recipe.js');

// Independent oracle: choose the total number of times each jar is tapped,
// then try every placement before/after a cut. No parity-based pruning.
// Four bits per amount suffice (max 7 taps on a single jar => 14 units).
function referenceShapes() {
  const indices = new Map();
  function place(kinds, budget, before, after, key) {
    if (!kinds) {
      if (before !== 1 && after && !indices.has(key)) indices.set(key, indices.size);
      return;
    }
    for (let taps = 1; taps <= budget - kinds + 1; taps++) {
      for (let pre = 0; pre <= taps; pre++) {
        const post = taps - pre;
        place(kinds - 1, budget - taps, before + pre, after + post, 16 * key + pre + 2 * post);
      }
    }
  }
  place(4, 10, 0, 0, 0);
  place(5, 10, 0, 0, 0);
  return indices;
}

test('covers every legal weight vector once and decodes it into legal taps', () => {
  const shapes = referenceShapes();
  // There are 126 ways to choose four jars and 126 to choose five.
  const expected = 126 * shapes.size;
  const seen = new Uint8Array(512 * shapes.size);
  let count = 0;
  enumerate(palettes.all.colors, units => {
    const { before, after, taps, halve } = split(units);
    let pre = 0, post = 0, mask = 0, key = 0;
    for (let i = 0; i < 9; i++) {
      if (units[i]) {
        mask |= 1 << i;
        key = key * 16 + units[i];
      }
      pre += before[i];
      post += after[i];
      if (before[i] + 2 * after[i] !== units[i]) assert.fail('wrong reconstructed amount');
    }
    if (pre === 1 || !post || pre + post > 10 || taps !== pre + post || halve !== (pre > 0)) {
      assert.fail('invalid actions for ' + units);
    }
    const shape = shapes.get(key);
    if (shape === undefined) assert.fail('unreachable weights ' + units);
    const slot = mask * shapes.size + shape;
    if (seen[slot]) assert.fail('duplicate weights ' + units);
    seen[slot] = 1;
    count++;
  });
  assert.equal(count, expected);
  assert.equal(count, 1_317_456);
});

// Replay all candidates with the game's ordinary drop counts and its
// paint ID order, independently of the solver's recursive accumulators.
for (const [season, palette] of Object.entries(palettes)) {
  test('every replay matches all three channels in ' + season, () => {
    const colors = palette.colors.map(hex => hex.slice(1).match(/../g).map(s => parseInt(s, 16) / 255));
    const absorb = colors.map(rgb => rgb.map(x => -Math.log(Math.max(x, 0.02))));
    const order = [1, 6, 3, 4, 7, 0, 5, 8, 2];
    let count = 0;
    enumerate(palette.colors, (units, red, green, blue) => {
      let n = 0;
      const linear = [0, 0, 0], absorption = [0, 0, 0];
      for (const i of order) {
        const amount = units[i] / 2;
        if (!amount) continue;
        n += amount;
        for (let c = 0; c < 3; c++) {
          linear[c] += amount * colors[i][c];
          absorption[c] += amount * absorb[i][c];
        }
      }
      const expected = [red, green, blue];
      for (let c = 0; c < 3; c++) {
        const channel = Math.exp(-absorption[c] / n) * 0.82 + 0.18 * linear[c] / n;
        if (channel !== expected[c]) assert.fail('channel mismatch for ' + units);
      }
      count++;
    });
    assert.equal(count, 1_317_456);
  });
}
