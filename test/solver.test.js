'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { recommend } = require('../adjust.js');
const solver = require('../solver.js');

// Real game targets, including a toss-half round and a ten-tap round.
const examples = [
  ['all', '#5AA17D', [0.35468519579286295, 0.6316910422410663, 0.4918514667615649]],
  ['spring', '#EB675F', [0.9225935300222049, 0.40253279360625077, 0.3740513068456198]],
  ['summer', '#AAAB9E', [0.6683239485148498, 0.6722121427731216, 0.6202045496630545]],
  ['autumn', '#AA542B', [0.6652832313250403, 0.33108271113148263, 0.1669401683134949]],
  ['winter', '#3E5FBC', [0.24493957294022234, 0.37427198866405365, 0.7387571789228855]],
  ['all', '#E97783', [0.9130078472287748, 0.4671383358468518, 0.5143198379760201]],
  ['spring', '#8A81D6', [0.5409366537595093, 0.5065935473202743, 0.8405590701091645]],
  ['summer', '#BAB2C8', [0.727937732755566, 0.6986935152194388, 0.7855995485397664]],
  ['autumn', '#BE654A', [0.7444179246807742, 0.397668189194931, 0.28892108588882986]],
  ['winter', '#4359A3', [0.2607851164289251, 0.3472689347214828, 0.6382734134527794]],
  ['all', '#DEB1AC', [0.8702049853763574, 0.6953104526953291, 0.6726394083416456]],
  ['winter', '#443B34', [0.2680379628038532, 0.23318482001058133, 0.20430999457055782]],
];

const fromEmpty = (input, season) => recommend(input, Array(9).fill(''), season, 'infer');

test('precise game data selects the right palette and retains unrounded channels in all five modes', () => {
  for (const [season, hex, rgb] of examples) {
    const input = JSON.stringify({ season, rgb, hex, rec: {} });
    const { target, palette, fixedSeason } = solver.parseTarget(input);
    assert.equal(fixedSeason, true);
    assert.deepEqual(target, rgb);
    const { matches } = solver.findTargets(palette.colors, target);
    assert.ok(matches.some(m => m.rgb.every((c, i) => Math.abs(c - rgb[i]) < 1e-12)), hex);
    const plan = fromEmpty(input);
    assert.equal(plan.precise, true);
    assert.equal(plan.hex, hex);
    assert.equal(plan.season, season);
    assert.equal(plan.projected.min, 100, hex);
    const manual = fromEmpty(hex, season);
    const actual = solver.score(solver.distance(solver.lab(manual.projected.rgb), solver.lab(rgb)));
    assert.ok(manual.projected.min <= actual && actual <= manual.projected.max, hex);
  }
});

test('a whole-drop adjustment follows the on-screen jar order', () => {
  const plan = fromEmpty('  5aa17d ');
  assert.equal(plan.halves, 0);
  assert.equal(plan.taps, 6);
  assert.deepEqual(plan.steps, [{ type: 'add', counts: [0, 1, 0, 0, 0, 0, 2, 2, 1] }]);
  assert.equal(plan.projected.min, 100);
});

test('the empty bowl example shows exactly when to halve and add white', () => {
  const plan = fromEmpty('#DEB1AC');
  assert.equal(plan.halves, 1);
  assert.equal(plan.taps, 7);
  assert.deepEqual(plan.steps, [
    { type: 'add', counts: [0, 1, 1, 0, 1, 0, 0, 0, 0] },
    { type: 'halve' },
    { type: 'add', counts: [0, 0, 0, 0, 0, 0, 0, 4, 0] },
  ]);
  assert.equal(plan.projected.min, 100);
});

test('a single odd weight is realized by moving one whole drop before the cut', () => {
  const units = [1, 4, 4, 4, 4, 0, 0, 0, 0];
  const { before, after, taps } = solver.split(units);
  assert.equal(taps, 10);
  assert.equal(before.reduce((a, b) => a + b), 3);
  assert.deepEqual(before.map((n, i) => n + 2 * after[i]), units);
});

test('a nearby mixture can cover all targets when no exact hex match can', () => {
  const { colors } = solver.palettes.summer;
  const { filter, matches } = solver.findTargets(colors, '#BAB2C8');
  assert.ok(matches.length >= 2);
  const delta = rgb => Math.max(...matches.map(m => solver.distance(m.lab, solver.lab(rgb))));
  for (const m of matches) {
    assert.equal(solver.toHex(m.rgb), '#BAB2C8');
    assert.ok(solver.score(delta(m.rgb)) < 100);
  }
  const shared = solver.nearbyUnits(colors, filter, delta);
  const plan = fromEmpty('#BAB2C8', 'summer');
  assert.equal(plan.targetCount, 2);
  assert.equal(plan.projected.hex, '#BBB2C8');
  assert.equal(plan.projected.min, 100);
  assert.equal(solver.score(delta(plan.projected.rgb)), 100);
  assert.deepEqual(shared, plan.projected.counts.map(n => n * 2));
  assert.equal(fromEmpty('AAAB9E', 'summer').projected.min, 100);
});

test('a rounded target cannot guarantee 100% when its scoring regions are disjoint', () => {
  const a = [0.2726303365600219, 0.3307049693765506, 0.614165044052849];
  const b = [0.27559961562207635, 0.32757935289370416, 0.6169801788534328];
  for (const rgb of [a, b]) {
    assert.equal(solver.toHex(rgb), '#46549D');
    assert.equal(fromEmpty(JSON.stringify(rgb)).projected.min, 100);
  }
  assert.ok(solver.distance(solver.lab(a), solver.lab(b)) > 2 * (0.5 / 0.95));
  const plan = fromEmpty('#46549D');
  assert.equal(plan.targetCount, 2);
  assert.equal(plan.projected.min, 99);
});

test('Lab distance uses rounding, not truncation or rounded RGBs', () => {
  assert.equal(solver.score(0), 100);
  assert.equal(solver.score(0.52631), 100);
  assert.equal(solver.score(0.52632), 99);
  assert.equal(solver.score(200), 0);
  assert.deepEqual(solver.lab([0, 0, 0]), [0, 0, 0]);
});

test('the search window contains qualifying colours, including dark and saturated channels', () => {
  const colors = [[0, 0, 0], [1, 1, 1], [.04045, .04045, .04045], [.0922, .0922, .0922],
    ...Object.values(solver.palettes).flatMap(p => p.colors.map(solver.targetRGB))];
  for (const rgb of colors) {
    const target = solver.lab(rgb);
    const nearby = [-.008, -.002, .002, .008].flatMap(d =>
      rgb.map((x, i) => rgb.with(i, Math.max(0, Math.min(1, x + d)))));
    for (const candidate of [...colors, ...nearby]) {
      const points = solver.score(solver.distance(target, solver.lab(candidate)));
      const { low, high } = solver.scoreWindow(target, points);
      assert.ok(candidate.every((v, i) => low[i] <= v && v <= high[i]), String(candidate));
    }
  }
});

test('the page rejects invalid colour data and accepts custom colours', () => {
  for (const input of ['#fff', 'xyz123', '#00ff000', '', '{}', '[3,0,0]', '[0,1]', '[0,1,null]', '{bad']) {
    assert.throws(() => solver.parseTarget(input), Error, input);
  }
  assert.throws(() => solver.parseTarget('#5AA17D', 'constructor'), /请选择/);
  assert.throws(() => solver.parseTarget(JSON.stringify({ rgb: examples[0][2], hex: '#ABACAD' })), /不一致/);
  assert.throws(() => solver.findTargets(['#ffffff'], '#ffffff'), /九种/);
  assert.equal(fromEmpty('#FFFFFF').custom, true);
});
