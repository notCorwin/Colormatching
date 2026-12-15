'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { generate, format, palettes } = require('../recipe.js');
const solver = require('../match.user.js');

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

test('reproduces real targets in all five modes using the unrounded channels', () => {
  for (const [season, hex, rgb] of examples) {
    const plan = generate(JSON.stringify({ season, rgb, hex, rec: {} }));
    assert.equal(plan.precise, true);
    assert.equal(plan.guaranteed, true, hex);
    assert.equal(plan.hex, hex);
    assert.equal(plan.season, season);
    assert.ok(plan.delta < 1e-9, hex);
    assert.ok(plan.rgb.every((c, i) => Math.abs(c - rgb[i]) < 1e-12), hex);
    const manual = generate(hex, season);
    if (manual.guaranteed) {
      const distance = solver.distance(solver.lab(manual.rgb), solver.lab(rgb));
      assert.equal(solver.score(distance), 100);
    }
  }
});

test('simple recipe, in the same order as the jars on screen', () => {
  const plan = generate('  5aa17d ');
  assert.equal(plan.halve, false);
  assert.equal(plan.taps, 6);
  assert.deepEqual(plan.after, [0, 1, 0, 0, 0, 0, 2, 2, 1]);
  assert.match(format(plan), /金色 ×1、绿松石 ×2、白色 ×2、黑色 ×1/);
});

test('half steps, remaining taps, undo, clear and completion', () => {
  const plan = generate('#DEB1AC');
  const progress = current => solver.progress(plan, current);
  const empty = Array(9).fill(0);
  assert.equal(plan.halve, true);
  assert.equal(plan.taps, 7);
  assert.deepEqual(plan.before, [0, 1, 1, 0, 1, 0, 0, 0, 0]);
  assert.deepEqual(plan.after, [0, 0, 0, 0, 0, 0, 0, 4, 0]);
  assert.equal(progress(empty).left, 3);
  assert.equal(progress(empty.with(0, 1)).action, 'undo');
  assert.equal(progress(empty.with(1, 1)).left, 2);
  assert.equal(progress(plan.before).action, 'halve');
  const halved = plan.before.map(c => c / 2);
  assert.deepEqual(progress(halved).remaining, plan.after);
  assert.equal(progress(halved.with(7, 4)).action, 'done');
  assert.equal(progress(halved.with(7, 5)).action, 'undo');
  assert.equal(progress(halved.map(c => c / 2)).action, 'undo');
  assert.equal(progress(empty).first, true);
  assert.match(format(plan), /倒掉一半.*\n再加 白色 ×4/);
});

test('a single odd weight is realized by moving one whole drop before the cut', () => {
  const units = [1, 4, 4, 4, 4, 0, 0, 0, 0];
  const { before, after, taps } = solver.split(units);
  assert.equal(taps, 10);
  assert.equal(before.reduce((a, b) => a + b), 3);
  assert.deepEqual(before.map((n, i) => n + 2 * after[i]), units);
});

test('a neighboring color can cover all targets even when a same-HEX recipe cannot', () => {
  const collisions = [];
  const bin = [0xba, 0xb2, 0xc8].map(x => x / 255);
  solver.enumerate(palettes.summer.colors, (_, ...rgb) => collisions.push(rgb), bin, 0.5 / 255);
  const plan = generate('#BAB2C8', 'summer');
  assert.ok(collisions.length >= 2);
  assert.equal(plan.guaranteed, true);
  assert.equal(plan.hex, '#BAB2C8');
  assert.equal(plan.mixedHex, '#BBB2C8');
  assert.match(format(plan), /#BBB2C8/);
  for (const rgb of collisions) {
    assert.equal(solver.toHex(rgb), '#BAB2C8');
    assert.equal(generate(JSON.stringify(rgb), 'summer').exact, true);
    assert.equal(solver.score(solver.distance(solver.lab(plan.rgb), solver.lab(rgb))), 100);
  }
  // Another bin has multiple targets but a recipe that scores 100 for all.
  const shared = generate('AAAB9E', 'summer');
  assert.equal(shared.guaranteed, true);
  assert.equal(shared.exact, false);
});

test('two reachable targets can have the same HEX but disjoint full-score regions', () => {
  const a = [0.2726303365600219, 0.3307049693765506, 0.614165044052849];
  const b = [0.27559961562207635, 0.32757935289370416, 0.6169801788534328];
  for (const rgb of [a, b]) {
    assert.equal(solver.toHex(rgb), '#46549D');
    assert.equal(generate(JSON.stringify(rgb)).exact, true);
  }
  assert.ok(solver.distance(solver.lab(a), solver.lab(b)) > 2 * (0.5 / 0.95));
  const result = generate('#46549D');
  assert.equal(result.guaranteed, false);
  assert.equal(result.after, undefined);
  assert.doesNotMatch(format(result), /100%|×/);
});

test('Lab distance uses rounding, not truncation or rounded RGBs', () => {
  assert.equal(solver.score(0), 100);
  assert.equal(solver.score(0.52631), 100);
  assert.equal(solver.score(0.52632), 99);
  assert.equal(solver.score(200), 0);
  assert.deepEqual(solver.lab([0, 0, 0]), [0, 0, 0]);
});

test('bad inputs fail without returning a spurious recipe', () => {
  for (const input of ['#fff', 'xyz123', '#00ff000', '', '{}', '[3,0,0]', '[0,1]', '[0,1,null]', '{bad']) {
    assert.throws(() => generate(input), Error, input);
  }
  assert.throws(() => generate('#5AA17D', 'constructor'), /请选择/);
  assert.throws(() => generate('#FFFFFF'), /找不到/);
  assert.throws(() => generate(JSON.stringify({ rgb: examples[0][2], hex: '#ABACAD' })), /不一致/);
  assert.throws(() => solver.solve(['#ffffff'], '#ffffff'), /九种/);
});
