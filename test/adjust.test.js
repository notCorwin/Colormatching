'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readAmounts, resolveBowl, formatAmount, recommend, addDrop, addBlockReason } = require('../adjust.js');
const { palettes, lab, score, distance, toHex, paintChannels, findTargets } = require('../solver.js');

const empty = () => Array(9).fill(0);
const total = c => c.reduce((a, b) => a + b, 0);
const visible = n => n ? String(Math.round(n * 100) / 100) : '';
const pink = [0.8702049853763574, 0.6953104526953291, 0.6726394083416456];

// Independently apply the displayed steps to the original bowl. In
// particular, a half operation affects *every* jar, including old paint.
function simulate(plan, start, targets) {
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
  const rgb = [1, 3, 5].map(offset => {
    let linear = 0, log = 0;
    plan.palette.colors.forEach((hex, i) => {
      const x = parseInt(hex.slice(offset, offset + 2), 16) / 255;
      linear += x * counts[i];
      log += Math.log(Math.max(0.02, x)) * counts[i];
    });
    return 0.82 * Math.exp(log / total(counts)) + 0.18 * linear / total(counts);
  });
  const scores = targets.map(t => score(distance(lab(t), lab(rgb))));
  return { counts, rgb, scores };
}

function replay(plan, start, targets) {
  const { counts, rgb, scores } = simulate(plan, start, targets);
  assert.ok(counts.every((n, i) => Math.abs(n - plan.projected.counts[i]) < 1e-12));
  assert.equal(plan.projected.hex, toHex(rgb));
  assert.ok(rgb.every((v, i) => Math.abs(v - plan.projected.rgb[i]) < 1e-12));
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

test('a full bowl is halved and topped up automatically', () => {
  const start = [0, 2, 0, 0, 0, 0, 4, 4, 0];
  const p = recommend('5AA17D', start);
  assert.deepEqual(p.steps, [{ type: 'halve' }, { type: 'add', counts: empty().with(8, 1) }]);
  replay(p, start, [[0.35468519579286295, 0.6316910422410663, 0.4918514667615649]]);
  assert.deepEqual(p.direct, p.current);
  assert.equal(p.projected.min, 100);
});

test('the planner chooses a better legal pour over a partial add-only improvement', () => {
  const start = [0, 1, 1, 0, 1, 0, 0, 0, 0];
  const p = recommend('DEB1AC', start);
  assert.deepEqual(p.direct.counts, start.with(7, 7));
  assert.equal(p.direct.min, 98);
  assert.deepEqual(p.steps, [{ type: 'halve' }, { type: 'add', counts: empty().with(7, 4) }]);
  assert.equal(p.projected.min, 100);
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

  // A three-line alternative also displays 99–100, but it scores 99
  // instead of 100 on the first target. Preserve each target's score
  // while still folding redundant alternating batches.
  const exact = [2, 0, 0, 1, 0, 0, 0, 3, 0];
  const split = recommend('46549D', exact, 'all', 'exact');
  assert.deepEqual(simulate(split, exact, colors).scores, [100, 99]);
  assert.ok(instructions(split) <= 3);
  const rounded = [0, .5, 1, 0, 2, .5, 0, 1, 0];
  const uncertain = recommend('46549D', rounded.map(visible), 'all', 'infer');
  assert.deepEqual(simulate(uncertain, rounded, colors).scores, [99, 100]);
});

test('out-of-palette HEX gives an estimate for the supplied colour', () => {
  const start = empty().with(0, 1.25);
  const p = recommend('FFFFFF', start);
  assert.equal(p.custom, true);
  assert.ok(p.projected.min > p.current.min && p.projected.max < 100);
  replay(p, start, [[1, 1, 1]]);
});

const trio = amount => [0, amount, amount, 0, amount, 0, 0, 0, 0];

// The page groups consecutive pours, but each one must still be legal.
const instructions = p => p.steps.filter((s, i) => s.type !== p.steps[i - 1]?.type).length;

test('a rounded bowl can use one pour and eight taps instead of two pours and eleven taps', () => {
  const target = [0.35468519579286295, 0.6316910422410663, 0.4918514667615649];
  const p = recommend('5AA17D', trio('.13'), 'all', 'infer');
  assert.equal(p.projected.min, 100);
  assert.ok(p.taps <= 8 && p.halves <= 1 && instructions(p) <= 3);
  for (const a of [.125, 17 / 128, .135]) for (const b of [.125, 17 / 128, .135]) {
    for (const c of [.125, 17 / 128, .135]) {
      const real = trio(a).with(2, b).with(4, c);
      assert.deepEqual(simulate(p, real, [target]).scores, [100]);
    }
  }
});

test('a full bowl reaches the same score with fewer batches and no extra pours', () => {
  const start = [0, 2, 0, 0, 0, 0, 4, 4, 0];
  const p = recommend('DEB1AC', start.map(visible), 'all', 'infer');
  // The previous plan alternated four pours and four additions (12 taps).
  assert.ok(instructions(p) <= 4 && p.steps.length <= 6);
  assert.ok(p.taps <= 9 && p.halves <= 4);
  assert.equal(p.projected.min, 100);
  replay(p, start, [pink]);
  assert.deepEqual(simulate(p, p.start.low, [pink]).scores, [100]);
});

test('a shorter plan must keep full marks for both possible targets and the whole rounding cell', () => {
  const targets = [[0.727937732755566, 0.6986935152194387, 0.7855995485397664],
    [0.7313507235775226, 0.6965689318050806, 0.7847928039312415]];
  const p = recommend('BAB2C8', empty().with(0, '1'), 'summer', 'infer');
  assert.equal(p.targetCount, 2);
  assert.equal(p.projected.min, 100);
  assert.ok(instructions(p) <= 3 && p.taps <= 7 && p.halves <= 2);
  for (const n of [.995, 1, 1.005]) {
    assert.deepEqual(simulate(p, empty().with(0, n), targets).scores, [100, 100]);
  }
});

test('a busy autumn bowl needs only two batches for all six targets', () => {
  const start = [0, 0, 0, 0, 2, 3, 1, 0, 0];
  const p = recommend('735851', start, 'autumn', 'exact');
  const targets = findTargets(palettes.autumn.colors, '735851').matches.map(m => m.rgb);
  assert.equal(p.targetCount, 6);
  assert.equal(p.projected.min, 100);
  assert.ok(instructions(p) <= 3 && p.taps <= 10 && p.halves <= 4);
  replay(p, start, targets);
});

test('progressive shortening collapses long alternating plans across uncertain bowls without losing score', () => {
  // Previously 5 rows / 2 pours; certifying pours finds a 3-row / 1-pour route.
  const blueStart = ['0.13', '', '', '', '', '0.25', '1', '', ''];
  const blue = recommend('4359A3', blueStart, 'winter', 'infer');
  const blueTargets = findTargets(palettes.winter.colors, '4359A3').matches.map(m => m.rgb);
  assert.equal(blue.projected.min, 100);
  assert.ok(instructions(blue) <= 3 && blue.halves <= 1);
  assert.ok(simulate(blue, blue.start.low, blueTargets).scores.every(s => s === 100));
  assert.ok(simulate(blue, blue.start.high, blueTargets).scores.every(s => s === 100));

  // Previously 5 rows / 9 taps; consecutive pours reduce this to 2 rows / 8 taps.
  const warmStart = ['1', '1.75', '', '0.75', '0.5', '', '1', '0.5', '1'];
  const warm = recommend('BE654A', warmStart, 'autumn', 'infer');
  const warmTargets = findTargets(palettes.autumn.colors, 'BE654A').matches.map(m => m.rgb);
  assert.equal(warm.projected.min, 100);
  assert.ok(instructions(warm) <= 2 && warm.taps <= 8 && warm.halves <= 3);
  assert.ok(simulate(warm, warm.start.low, warmTargets).scores.every(s => s === 100));
  assert.ok(simulate(warm, warm.start.high, warmTargets).scores.every(s => s === 100));

  // Previously exhausted the shortening budget and stayed at 11 rows (5 pours, 16 taps)
  // and 9 rows (5 pours, 14 taps) for the six-target #735851 autumn HEX.
  const sixTargets = findTargets(palettes.autumn.colors, '735851').matches.map(m => m.rgb);
  const crowded = recommend('735851', ['1', '1', '', '1', '1', '1', '', '', ''], 'autumn', 'infer');
  assert.equal(crowded.projected.min, 100);
  assert.ok(instructions(crowded) <= 4 && crowded.halves <= 4 && crowded.taps <= 13);
  assert.ok(simulate(crowded, crowded.start.low, sixTargets).scores.every(s => s === 100));
  assert.ok(simulate(crowded, crowded.start.high, sixTargets).scores.every(s => s === 100));

  const mixed = recommend('735851', ['1', '', '', '0.5', '0.25', '', '0.25', '', '0.75'], 'autumn', 'infer');
  assert.equal(mixed.projected.min, 100);
  assert.ok(instructions(mixed) <= 3 && mixed.halves <= 5);
  assert.ok(simulate(mixed, mixed.start.low, sixTargets).scores.every(s => s === 100));
  assert.ok(simulate(mixed, mixed.start.high, sixTargets).scores.every(s => s === 100));
});

test('a custom colour below 100 can use fewer batches without lowering the score', () => {
  const start = [0, 2, 0, 0, 0, 0, 4, 4, 0];
  const p = recommend('123456', start, 'all', 'exact');
  assert.ok(p.custom && p.projected.min >= 96);
  assert.ok(instructions(p) <= 2 && p.taps <= 7 && p.halves <= 5);
  replay(p, start, [[0x12 / 255, 0x34 / 255, 0x56 / 255]]);
});

function tap(values, slot) {
  const { text, remainder } = addDrop(values, palettes.all, slot);
  return values.with(slot, remainder ?? text);
}

test('taps from an empty bowl are exact across all nine jars and stop at ten', () => {
  let fields = Array(9).fill('');
  for (let n = 1; n <= 10; n++) {
    const slot = (n - 1) % 9;
    fields = tap(Object.freeze(fields), slot);
    const bowl = resolveBowl(structuredClone(fields), palettes.all, 'infer');
    assert.equal(bowl.minTotal, n);
    assert.equal(bowl.maxTotal, n);
    assert.equal(bowl.counts[slot], n === 10 ? 2 : 1);
    assert.equal(!!addBlockReason(bowl), n === 10);
  }
  for (let i = 0; i < 9; i++) assert.throws(() => tap(fields, i), /剩余容量/);
  const half = resolveBowl(fields, palettes.all, 'infer', 1);
  const refill = resolveBowl(tap(half.remainders, 1), palettes.all, 'infer');
  assert.equal(refill.minTotal, 6);
  assert.equal(refill.maxTotal, 6);
  assert.equal(refill.counts[1], 1.5);
});

test('a tap validates all fields, the shared volume and the game tolerance before changing a jar', () => {
  const withJar = v => empty().with(3, v);
  assert.throws(() => tap(withJar('1/0'), 2), e => e.slot === 3);
  assert.throws(() => tap(withJar('10').with(1, '1'), 2), /总量/);
  assert.throws(() => tap(Array(9).fill('.88'), 1), /核对/);
  assert.throws(() => tap(withJar('9.002'), 3), /剩余容量/);
  assert.throws(() => tap(withJar('9'), 3), /取整误差/);
  assert.throws(() => tap(withJar('8.5').with(4, '.5'), 8), /取整误差/);
  assert.equal(addDrop(withJar('9.000'), palettes.all, 3).text, '10');
  assert.equal(addDrop(withJar('9.001'), palettes.all, 3).text, '10.001');
  assert.equal(addDrop(withJar('8.99'), palettes.all, 3).text, '9.99');
});

test('adding one preserves exact fractions, badge rounding and uncertainty across manual cuts', () => {
  for (const [before, after] of [['', '1'], ['1/8', '1.125'], ['２／３', '5/3'],
    ['.140', '1.140'], ['0.13', '1.13'], ['０，１４', '1.14'], ['×0.5', '1.5']]) {
    assert.equal(addDrop(empty().with(0, before), palettes.all, 0).text, after);
  }
  const shown = trio('.13');
  const advanced = resolveBowl(tap(shown, 1), palettes.all, 'infer');
  assert.equal(advanced.counts[1], 1.125);
  assert.equal(advanced.low[1], 1.125);
  assert.equal(advanced.high[1], 1.135);
  const half = resolveBowl(shown, palettes.all, 'infer', 1);
  const plus = structuredClone(tap(half.remainders, 1));
  const after = resolveBowl(plus, palettes.all, 'infer');
  assert.deepEqual(after.low, half.low.with(1, half.low[1] + 1));
  assert.deepEqual(after.high, half.high.with(1, half.high[1] + 1));
  const trace = resolveBowl(tap(empty().with(0, '×0').with(1, '1/2'), 0), palettes.all, 'infer');
  assert.equal(trace.low[0], 1);
  assert.equal(trace.high[0], 1.005);
  const plan = recommend('DEB1AC', plus, 'all', 'infer');
  for (const amount of [1 / 8, 17 / 128]) {
    const real = trio(amount / 2).with(1, 1 + amount / 2);
    const [points] = simulate(plan, real, [pink]).scores;
    assert.ok(points >= plan.projected.min && points <= plan.projected.max);
  }
});

// Start from an empty bowl, add the listed whole drops, stir and pour
// after each stage. This is independent of the planner's reverse search.
function play(stages) {
  const counts = empty();
  for (const stage of stages) {
    stage.forEach((n, i) => {
      assert.ok(Number.isInteger(n) && n >= 0);
      counts[i] += n;
    });
    assert.ok(total(counts) > .6 && total(counts) <= 10.001);
    counts.forEach((n, i) => { counts[i] = n / 2; });
  }
  return counts;
}

test('nine nonzero decimal badges and even the exact total cannot distinguish five from seven cuts', () => {
  const rest = [0, 0, 1, 1, 1, 1, 1, 1, 1];
  const five = play([[4, 3], [], [], [], rest]);
  const seven = play([[1, 3], [], [4, 2], [], [], [], rest]);
  const shown = ['0.13', '0.09', ...Array(7).fill('0.5')];
  assert.deepEqual(five.map(visible), shown);
  assert.deepEqual(seven.map(visible), shown);
  assert.equal(total(five), total(seven));
  assert.deepEqual(five.slice(0, 2), [16 / 128, 12 / 128]);
  assert.deepEqual(seven.slice(0, 2), [17 / 128, 11 / 128]);
  const p = recommend('DEB1AC', shown, 'all', 'infer');
  assert.equal(p.start.minimumHalves, 5);
  assert.equal(p.projected.min, 100);
  for (const real of [five, seven]) {
    assert.ok(real.every((n, i) => p.start.low[i] <= n && n <= p.start.high[i]));
    assert.deepEqual(simulate(p, real, [pink]).scores, [100]);
  }
});

test('joint inference uses the shared capacity at earlier cuts and detects impossible badges', () => {
  const infer = values => resolveBowl(values, palettes.all, 'infer');
  assert.equal(infer(empty().with(0, '.84')).minimumHalves, 5);
  assert.equal(infer(empty().with(0, '.80')).minimumHalves, 6);
  // Individually compatible with six cuts, but the six reconstructed
  // fractions sum to 321/64. That would require pouring from 10.03125.
  const together = ['.84', '.84', '.84', '.84', '.84', '.80', '', '', ''];
  const result = infer(together);
  assert.equal(result.minimumHalves, 7);
  assert.equal(result.maxTotal, 10.001 / 2);
  assert.ok(result.candidatesAtMinimum > 1);
  assert.ok(infer(Array(9).fill('.88')).incompatible);
  // The last cut alone permits these amounts, the preceding one cannot.
  assert.ok(infer(Array(9).fill('.44')).incompatible);
  assert.equal(infer(empty().with(0, '.13')).minimumHalves, undefined);
  assert.equal(infer(empty().with(0, '.13').with(1, '.38')).minimumHalves, 3);
  assert.equal(infer(empty().with(0, '.12').with(1, '.5')).minimumHalves, 7);
  assert.equal(infer(empty().with(0, '1')).minimumHalves, 0);
  for (const v of ['0', '×0']) {
    const residual = infer(empty().with(0, v).with(1, '1'));
    assert.equal(residual.minimumHalves, 8);
    assert.ok(residual.high[0] >= 1 / 256 && residual.high[2] === 0);
  }
});

test('the inferred lower bound and ranges retain legal histories well beyond seven cuts', () => {
  let seed = 5158619;
  function pick(n) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor(n * seed / 2 ** 32);
  }
  for (let game = 0; game < 40; game++) {
    const counts = empty();
    for (let k = 0; k <= 24; k++) {
      const room = Math.floor(10.001 - total(counts));
      const drops = Math.max(total(counts) > .6 ? 0 : 1, pick(room + 1));
      for (let j = 0; j < drops; j++) counts[pick(9)]++;
      assert.ok(total(counts) > .6 && total(counts) <= 10.001);
      const bowl = resolveBowl(counts.map(visible), palettes.all, 'infer');
      assert.ok(bowl.minimumHalves <= k);
      assert.ok(bowl.minTotal <= total(counts) && total(counts) <= bowl.maxTotal);
      assert.ok(counts.every((n, i) => bowl.low[i] <= n && n <= bowl.high[i]));
      counts.forEach((n, i) => { counts[i] = n / 2; });
    }
  }
});

test('automatic scoring keeps simple recipes when safe and covers deeper histories otherwise', () => {
  for (const n of [.5, .25]) {
    const p = recommend('DEB1AC', trio(String(n)), 'all', 'infer');
    assert.deepEqual(p.steps, [{ type: 'add', counts: empty().with(7, 8 * n) }]);
    assert.equal(p.projected.min, 100);
    assert.equal(p.shortcut, undefined);
    for (let mask = 0; mask < 8; mask++) {
      const real = trio(n);
      [1, 2, 4].forEach((i, j) => { real[i] += mask & (1 << j) ? .005 : -.005; });
      assert.deepEqual(simulate(p, real, [pink]).scores, [100]);
    }
  }
  const p = recommend('DEB1AC', trio('.13'), 'all', 'infer');
  assert.equal(p.start.minimumHalves, 3);
  assert.deepEqual(p.current.counts, trio(.125));
  assert.equal(p.projected.min, 100);
  assert.deepEqual(p.shortcut, { maxHalves: 6, drops: empty().with(7, 1) });
  assert.ok(p.taps <= 8 && p.halves <= 1);
  for (const n of [.125, 17 / 128, 69 / 512]) {
    assert.deepEqual(simulate(p, trio(n), [pink]).scores, [100]);
  }
  const cut = resolveBowl(trio('.13'), palettes.all, 'infer', 1);
  assert.deepEqual(cut.counts, trio(.0625));
  const edited = resolveBowl(cut.remainders.with(7, '1/2'), palettes.all, 'infer');
  assert.deepEqual(edited.counts, cut.counts.with(7, .5));
  assert.deepEqual(edited.high, cut.high.with(7, .5));
  assert.equal(edited.minimumHalves, undefined);
  assert.deepEqual(resolveBowl(trio('0.130'), palettes.all, 'infer').counts, trio(.13));
});

test('a conditional shortcut needs a verified history and stays separate from the main recipe', () => {
  const p = recommend('DEB1AC', trio('.24'), 'all', 'infer');
  assert.equal(p.start.minimumHalves, 7);
  assert.deepEqual(p.shortcut, { maxHalves: 7, drops: empty().with(7, 2) });
  const direct = { ...p, steps: [{ type: 'add', counts: p.shortcut.drops }], taps: 2, halves: 0 };
  assert.deepEqual(simulate(direct, trio(31 / 128), [pink]).scores, [100]);
  assert.ok(simulate(direct, trio(61 / 256), [pink]).scores[0] < 100);
  assert.deepEqual(simulate(p, trio(61 / 256), [pink]).scores, [100]);
  for (const amount of ['1/8', '0.130']) {
    assert.equal(recommend('DEB1AC', trio(amount), 'all', 'infer').shortcut, undefined);
  }
  assert.equal(recommend('DEB1AC', trio('.13'), 'all', 'infer', 1).shortcut, undefined);
});

test('manual halving uses recovered amounts, supports repeated cuts and respects exact input', () => {
  const values = Object.freeze(['', '0.13', '1/8', '0', '０．５', '×1.25', '2', '.75', '1.13']);
  const counts = [0, .125, .125, 0, .5, 1.25, 2, .75, 1.125];
  for (const times of [1, 2, 6, 20]) {
    const bowl = resolveBowl(values, palettes.all, 'auto', times);
    assert.deepEqual(bowl.counts, counts.map(n => n / 2 ** times));
    assert.equal(bowl.minTotal, total(counts) / 2 ** times);
    assert.equal(bowl.maxTotal, bowl.minTotal);
  }
  assert.deepEqual(resolveBowl(trio('.13'), palettes.all, 'exact', 1).counts, trio(.065));
  assert.throws(() => resolveBowl(trio('1/0'), palettes.all, 'auto', 1), e => e.slot === 1);
});

test('manual halving changes the starting bowl without forcing another pour', () => {
  const p = recommend('DEB1AC', trio('0.5'), 'all', 'auto', 1);
  assert.deepEqual(p.start.counts, trio(.25));
  assert.equal(p.current.hex, '#A84844');
  assert.deepEqual(p.steps, [{ type: 'add', counts: empty().with(7, 2) }]);
  replay(p, trio(.25), [pink]);
});

test('halved values fit common inputs and remain exact when edited again', () => {
  assert.equal(formatAmount(.0625), '0.0625');
  assert.equal(formatAmount(.03125), '1/32');
  assert.equal(formatAmount(1 / 6), '1/6');
  assert.equal(formatAmount(.13), '0.130');
  assert.equal(formatAmount(.13, 'exact'), '0.13');
  for (const n of [0, .13, 1 / 6, 2 ** -25, ...Array.from({ length: 641 }, (_, i) => i / 128)]) {
    const text = formatAmount(n);
    assert.deepEqual(readAmounts(empty().with(0, text), palettes.all), empty().with(0, n), text);
  }
});

test('manual halving preserves possible bowls and scales the uncertainty of visible zeros', () => {
  const shown = trio('.13');
  const rows = resolveBowl(shown, palettes.all, 'seven').rows;
  const p = recommend('DEB1AC', shown, 'all', 'seven', 1);
  assert.deepEqual(p.start.rows, rows.map(row => row.map(n => n / 2)));
  for (const row of p.start.rows) assert.deepEqual(simulate(p, row, [pink]).scores, [100]);
  const visibleZero = shown.with(0, '×0').with(3, '').with(7, '1/2');
  const before = resolveBowl(visibleZero, palettes.all, 'range');
  const after = resolveBowl(visibleZero, palettes.all, 'range', 2);
  assert.deepEqual(after.low, before.low.map(n => n / 4));
  assert.deepEqual(after.high, before.high.map(n => n / 4));
  assert.equal(after.minTotal, before.minTotal / 4);
  assert.equal(after.maxTotal, before.maxTotal / 4);
  assert.ok(after.high[0] > 0);
  assert.equal(after.high[3], 0);
  const edited = resolveBowl(after.remainders.with(3, '1/4'), palettes.all, 'range');
  assert.deepEqual(edited.low, after.low.with(3, .25));
  assert.deepEqual(edited.high, after.high.with(3, .25));
  const added = resolveBowl(p.start.remainders.with(7, '1'), palettes.all, 'range');
  for (const row of p.start.rows) {
    assert.ok(row.every((n, i) => i === 7 || (added.low[i] <= n && n <= added.high[i])));
  }
});

test('every displayed 1/64 quantity through ten drops decodes, including half-cent ties', () => {
  for (let units = 0; units <= 640; units++) {
    const n = units / 64;
    assert.equal(readAmounts(empty().with(1, visible(n)), palettes.all)[1], n, String(n));
  }
  // 0.125 rounds up. It cannot belong to the 0.12 cell.
  assert.equal(resolveBowl(trio('0.12'), palettes.all).source, 'range');
  const values = ['×0.13', '.38', '.63', '.88', '０，０６', '0.19', '0.31', '1.13', ''];
  assert.deepEqual(readAmounts(values, palettes.all),
    [.125, .375, .625, .875, .0625, .1875, .3125, 1.125, 0]);
});

test('explicit precision, fractions and the literal override survive inference', () => {
  for (const value of ['1/8', '１／８', '⅛', '0.125', 0.125]) {
    assert.deepEqual(readAmounts(trio(value), palettes.all, 'range'), trio(.125));
  }
  assert.deepEqual(readAmounts(trio('0.130'), palettes.all), trio(.13));
  assert.deepEqual(readAmounts(trio('.13'), palettes.all, 'exact'), trio(.13));
  for (const bad of ['1/0', '0/0', '-1/4', '2/3/8', '2/', '×', '100/2']) {
    assert.throws(() => readAmounts(trio(bad), palettes.all), e => e.slot === 1);
  }
});

test('rounding is resolved before capacity validation', () => {
  const shown = empty().with(1, '.13').with(7, '9.88');
  const full = empty().with(1, .125).with(7, 9.875);
  for (const mode of ['auto', 'seven']) {
    assert.deepEqual(readAmounts(shown, palettes.all, mode), full);
  }
  assert.throws(() => readAmounts(shown, palettes.all, 'exact'), /总量/);
  assert.throws(() => readAmounts(shown.with(7, '9.89'), palettes.all), /总量/);
});

test('the three displayed 0.13 jars need just one white drop after three pours', () => {
  const p = recommend('DEB1AC', Object.freeze(trio('0.13')));
  assert.deepEqual(p.current.counts, trio(.125));
  assert.deepEqual(p.steps, [{ type: 'add', counts: empty().with(7, 1) }]);
  assert.equal(p.projected.min, 100);
  assert.ok(p.longerHistory.min < 100);
  replay(p, trio(.125), [pink]);
});

test('the E97783 route is safe for the real yellow and gold amounts', () => {
  const rgb = [0.9130078472287748, 0.4671383358468518, 0.5143198379760201];
  const real = empty().with(0, .125).with(1, .25);
  const p = recommend('E97783', real.map(visible));
  assert.equal(p.projected.min, 100);
  replay(p, real, [rgb]);
  assert.deepEqual(p.current.counts, real);
  assert.equal(p.longerHistory.min, 100);
});

test('shortening an inferred recipe preserves its guarantee for longer histories', () => {
  const rgb = [0.9225935300222049, 0.40253279360625077, 0.3740513068456198];
  const shown = ['2.09', '.09', '.69', '.66', '1.72', '.06', '1', '1.06', '.13'];
  const p = recommend(JSON.stringify(rgb), shown, 'spring');
  assert.equal(p.projected.min, 100);
  assert.deepEqual(p.longerHistory, { feasible: true, min: 100, max: 100 });
  assert.ok(instructions(p) <= 4 && p.halves <= 3 && p.taps <= 12);
  replay(p, p.start.counts, [rgb]);
});

test('seven pours score all eight feasible bowls, including the add-only alternative', () => {
  const shown = trio('.13');
  const p = recommend('DEB1AC', shown, 'all', 'seven');
  assert.equal(p.start.rows.length, 8);
  assert.equal(p.projected.min, 100);
  assert.ok(p.taps <= 8 && p.halves <= 1);
  assert.deepEqual(p.direct.counts, p.start.counts.with(7, 1));
  const direct = { palette: p.palette, steps: [{ type: 'add', counts: empty().with(7, 1) }], taps: 1, halves: 0 };
  const scores = [];
  for (let mask = 0; mask < 8; mask++) {
    const real = trio(.125);
    [1, 2, 4].forEach((i, j) => { if (mask & (1 << j)) real[i] += 1 / 128; });
    assert.deepEqual(simulate(p, real, [pink]).scores, [100]);
    scores.push(...simulate(direct, real, [pink]).scores);
  }
  assert.equal(p.direct.min, Math.min(...scores));
  assert.equal(p.direct.max, Math.max(...scores));
  assert.throws(() => resolveBowl(Array(9).fill('.88'), palettes.all, 'seven'), /倒半 7 次/);
});

test('uncertain history respects both the lowest pour volume and the highest fill volume', () => {
  const start = empty().with(0, '.6');
  const p = recommend('DEB1AC', start, 'all', 'range');
  assert.equal(p.steps[0].type, 'add');
  for (const n of [153 / 256, 154 / 256]) {
    const [points] = simulate(p, start.with(0, n), [pink]).scores;
    assert.ok(points >= p.projected.min && points <= p.projected.max);
  }
  const nearFull = [0, 1, 0, 0, 0, 0, 4, 4, 0];
  const rounded = recommend('5AA17D', nearFull, 'all', 'range');
  const exact = recommend('5AA17D', nearFull, 'all', 'exact');
  assert.deepEqual(rounded.direct, rounded.current);
  assert.equal(rounded.steps[0].type, 'halve');
  assert.equal(exact.direct.total, 10);
  assert.equal(rounded.projected.min, 100);
  assert.equal(exact.projected.min, 100);
});

test('a displayed zero can be residual paint, blank jars stay empty', () => {
  const shown = empty().with(1, '×0').with(2, '').with(7, '1/2');
  const p = resolveBowl(shown, palettes.all, 'range');
  assert.equal(resolveBowl(shown, palettes.all).source, 'range');
  assert.equal(p.low[1], 0);
  assert.ok(p.high[1] >= 1 / 256);
  assert.equal(p.high[2], 0);
  assert.equal(p.low[7], .5);
  assert.equal(p.high[7], .5);
});

test('unknown pour count covers intermediate values as well as the rounding boundaries', () => {
  const p = recommend('DEB1AC', trio('0.13'), 'all', 'range');
  assert.equal(p.projected.min, 100);
  assert.ok(p.taps <= 8 && p.halves <= 1);
  const values = [1 / 8, 33 / 256, 17 / 128, 69 / 512];
  for (const a of values) for (const b of values) for (const c of values) {
    const real = empty().with(1, a).with(2, b).with(4, c);
    assert.deepEqual(simulate(p, real, [pink]).scores, [100]);
  }
});

test('all five palettes enclose colour distances across a rounding interval and multiple targets', () => {
  const { mixer } = require('../adjust.js');
  const bounds = require('../mix-bounds.js');
  const shown = ['.13', '.06', '1.19', '0', '.38', '0.5', '1/8', '2', '.25'];
  const goals = [lab(pink), lab([0.2726303365600219, 0.3307049693765506, 0.614165044052849])];
  for (const palette of Object.values(palettes)) {
    const { low, high } = resolveBowl(shown, palette, 'range');
    const mix = mixer(palette);
    const { near, far } = bounds(paintChannels(palette.colors), low, high, goals);
    for (let mask = 0; mask < 512; mask++) {
      const counts = low.map((n, i) => mask & (1 << i) ? high[i] : n);
      const color = lab(mix(counts));
      for (const target of goals) {
        const d = distance(color, target);
        assert.ok(near <= d && d <= far);
      }
    }
  }
});
