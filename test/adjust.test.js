'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readAmounts, recommend } = require('../adjust.js');
const { palettes } = require('../recipe.js');
const { lab, score, distance, toHex } = require('../match.user.js');

const empty = () => Array(9).fill(0);
const total = c => c.reduce((a, b) => a + b, 0);
const pink = [0.8702049853763574, 0.6953104526953291, 0.6726394083416456];

// Independently apply the displayed steps to the original bowl. In
// particular, a half operation affects *every* jar, including old paint.
function replay(plan, start, targets) {
  const counts = start.slice();
  let taps = 0, halves = 0;
  for (const step of plan.steps) {
    if (step.type === 'halve') {
      assert.ok(total(counts) > 0.6);
      for (let i = 0; i < 9; i++) counts[i] /= 2;
      halves++;
    } else {
      assert.equal(step.type, 'add');
      assert.equal(step.counts.length, 9);
      assert.ok(total(step.counts) > 0);
      step.counts.forEach((n, i) => {
        assert.ok(Number.isInteger(n) && n >= 0);
        counts[i] += n;
        taps += n;
        assert.ok(total(counts) <= 10.001);
      });
    }
  }
  assert.equal(plan.taps, taps);
  assert.equal(plan.halves, halves);
  assert.notEqual(plan.steps.at(-1)?.type, 'halve');
  assert.ok(counts.every((n, i) => Math.abs(n - plan.projected.counts[i]) < 1e-12));
  const rgb = [1, 3, 5].map(offset => {
    let linear = 0, log = 0;
    plan.palette.colors.forEach((hex, i) => {
      const x = parseInt(hex.slice(offset, offset + 2), 16) / 255;
      linear += x * counts[i];
      log += Math.log(Math.max(0.02, x)) * counts[i];
    });
    return 0.82 * Math.exp(log / total(counts)) + 0.18 * linear / total(counts);
  });
  assert.equal(plan.projected.hex, toHex(rgb));
  assert.ok(rgb.every((v, i) => Math.abs(v - plan.projected.rgb[i]) < 1e-12));
  const scores = targets.map(t => score(distance(lab(t), lab(rgb))));
  assert.equal(plan.projected.min, Math.min(...scores));
  assert.equal(plan.projected.max, Math.max(...scores));
}

test('blank, decimal and localized amounts retain the entered precision', () => {
  const values = [' ', '0.125', '.5', '1,25', '０．７５', '2.', 1.125, '0', ''];
  assert.deepEqual(readAmounts(values, palettes.all), [0, .125, .5, 1.25, .75, 2, 1.125, 0, 0]);
  for (const v of [-1, '1x', '1.2.3', '1e1', '#', '.', Infinity, NaN, null, 11]) {
    assert.throws(() => readAmounts(empty().with(2, v), palettes.all),
      error => error.slot === 2 && error.message.includes('红色'));
  }
  assert.throws(() => readAmounts([], palettes.spring), /九种/);
  assert.throws(() => recommend('#DEB1AC', empty().with(0, 9.5).with(6, .625)), /总量/);
  assert.throws(() => recommend('zzzzzz', empty()), /色号/);
  assert.throws(() => recommend('{"hex":"#DEB1AC","rgb":[1,0,0]}', empty()), /不一致/);
});

test('fractional paint is reused without rounding or adding unnecessary drops', () => {
  for (const amount of [.125, .5]) {
    const start = Object.freeze([0, amount, amount, 0, amount, 0, 0, 0, 0]);
    const p = recommend('deb1ac', start);
    assert.equal(p.current.hex, '#A84844');
    assert.equal(p.current.min, 60);
    assert.deepEqual(p.steps, [{ type: 'add', counts: empty().with(7, 8 * amount) }]);
    assert.equal(p.projected.min, 100);
    replay(p, start, [pink]);
    const done = recommend('DEB1AC', p.projected.counts);
    assert.equal(done.current.min, 100);
    assert.deepEqual(done.steps, []);
  }
});

test('a full bowl can be halved and topped up, or kept as-is when pouring is disabled', () => {
  const start = [0, 2, 0, 0, 0, 0, 4, 4, 0];
  const p = recommend('5AA17D', start);
  assert.deepEqual(p.steps, [{ type: 'halve' }, { type: 'add', counts: empty().with(8, 1) }]);
  replay(p, start, [[0.35468519579286295, 0.6316910422410663, 0.4918514667615649]]);
  const limited = recommend('#5AA17D', start, 'all', false);
  assert.deepEqual(limited.steps, []);
  assert.deepEqual(limited.projected, limited.current);
  assert.deepEqual(p.direct, limited.projected);
});

test('add-only mode finds a useful partial improvement under the capacity limit', () => {
  const start = [0, 1, 1, 0, 1, 0, 0, 0, 0];
  const p = recommend('DEB1AC', start, 'all', false);
  assert.deepEqual(p.steps, [{ type: 'add', counts: empty().with(7, 7) }]);
  assert.equal(p.projected.min, 98);
  replay(p, start, [pink]);
});

test('empty bowls and small amounts never trigger an illegal first pour', () => {
  for (const n of [0, .01, .6]) {
    const start = empty().with(0, n);
    const p = recommend('#DEB1AC', start);
    assert.equal(p.steps[0].type, 'add');
    assert.equal(p.projected.min, 100);
    if (!n) assert.equal(p.current, null);
    replay(p, start, [pink]);
  }
});

test('precise game data selects its palette and gives executable routes from unrelated paint', () => {
  const cases = [
    ['all', pink],
    ['spring', [0.9225935300222049, 0.40253279360625077, 0.3740513068456198]],
    ['summer', [0.6683239485148498, 0.6722121427731216, 0.6202045496630545]],
    ['autumn', [0.6652832313250403, 0.33108271113148263, 0.1669401683134949]],
    ['winter', [0.24493957294022234, 0.37427198866405365, 0.7387571789228855]],
  ];
  for (const [season, rgb] of cases) {
    const start = [3.125, .375, 0, .5, 3, 1.125, 1, .875, 0];
    const p = recommend(JSON.stringify({ season, rgb }), start);
    assert.equal(p.season, season);
    assert.ok(p.precise && !p.custom);
    assert.equal(p.projected.min, 100);
    assert.ok(p.halves > 0);
    replay(p, start, [rgb]);
  }
});

test('ambiguous targets are scored against both unrounded colours', () => {
  const colors = [[0.2726303365600219, 0.3307049693765506, 0.614165044052849],
    [0.27559961562207635, 0.32757935289370416, 0.6169801788534328]];
  const start = empty().with(0, .125);
  const p = recommend('#46549D', start);
  assert.equal(p.targetCount, 2);
  assert.equal(p.projected.min, 99);
  replay(p, start, colors);
  const precise = recommend(JSON.stringify(colors[0]), start);
  assert.equal(precise.targetCount, 1);
  assert.equal(precise.projected.min, 100);
  replay(precise, start, [colors[0]]);
});

test('out-of-palette HEX gives an estimate for the supplied colour', () => {
  const start = empty().with(0, 1.25);
  const p = recommend('FFFFFF', start);
  assert.equal(p.custom, true);
  assert.ok(p.projected.min > p.current.min && p.projected.max < 100);
  replay(p, start, [[1, 1, 1]]);
});
