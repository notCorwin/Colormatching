// Plan legal moves from an existing, possibly fractional, mixing bowl.
(() => {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const solver = node ? require('./solver.js') : window.ColorMatching;
  // Cached pre-bundle HTML lacks solver.js. Its next script loads the new page.
  if (!solver) return;
  const distanceBounds = node ? require('./mix-bounds.js') : window.mixDistanceBounds;
  const { score, lab, distance, toHex, order } = solver;
  const limit = 10.001; // The game's drop gate, including its rounding tolerance.
  const canHalve = total => total > 0.6 + 1e-12;
  const sum = counts => counts.reduce((a, b) => a + b, 0);
  const empty = () => Array(9).fill(0);
  const HALF = -1;

  // Keep the precision of taps and cuts when another jar changes. Plain
  // data also survives structured cloning into the calculation worker.
  function portion(value, low = value, high = value) {
    return { value, low, high, exact: low === high };
  }

  function remainder(start, i) {
    const column = start.rows?.map(row => row[i]);
    const low = column ? Math.min(...column) : start.low?.[i] ?? start.counts[i];
    const high = column ? Math.max(...column) : start.high?.[i] ?? start.counts[i];
    return portion(Math.max(low, Math.min(high, start.entered[i])), low, high);
  }

  function parseAmount(raw, name, i) {
    if (raw && typeof raw === 'object' && [raw.low, raw.value, raw.high].every(Number.isFinite) &&
        0 <= raw.low && raw.low <= raw.value && raw.value <= raw.high && raw.high <= limit) {
      return portion(raw.value, raw.low, raw.high);
    }
    let value = raw;
    let exact = raw === 0;
    let residual = false;
    if (typeof raw === 'string') {
      const text = raw.trim().normalize('NFKC').replace(/^×\s*(?=\d)/, '')
        .replace(/[,。]/, '.').replace('⁄', '/');
      const fraction = text.match(/^(\d+)\s*\/\s*(\d+)$/);
      if (fraction && Number.isSafeInteger(+fraction[1]) && Number.isSafeInteger(+fraction[2])) {
        value = Number(fraction[1]) / Number(fraction[2]);
        exact = true;
      } else {
        value = !text ? 0 : /^(?:\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN;
        exact = !text || /\.\d{3,}$/.test(text);
        // A visible ×0 badge can be a tiny positive remainder after 8+
        // pours. A blank field always means the jar wasn't used.
        residual = value === 0 && /^\s*×/.test(raw);
      }
    }
    if (!Number.isFinite(value) || value < 0 || value > limit) {
      const error = new Error(name + '的份数应在 0 到 10 之间，可填小数或分数，如 0.5 或 1/8。');
      error.slot = i;
      throw error;
    }
    const cents = Math.round(value * 100);
    return { value, cents, residual, exact: exact || cents / 100 !== value };
  }

  // Use plain decimals the input parser can read, even for tiny amounts.
  // Prefer a shorter fraction only when it reproduces the same number.
  const editable = new Intl.NumberFormat('en-US', { useGrouping: false, maximumSignificantDigits: 17 });
  function simpleFraction(n) {
    for (let d = 1; d <= 1024; d++) {
      const p = Math.round(n * d);
      if (p / d === n) return [p, d];
    }
  }

  function formatAmount(n, mode = 'auto') {
    const text = editable.format(n);
    const fraction = text.length > 6 && simpleFraction(n)?.join('/');
    if (fraction && fraction.length < text.length) {
      return fraction;
    }
    // Keep an explicit 0.260 / 2 exact after editing a different jar.
    if (mode !== 'exact' && !Number.isInteger(n * 64) && /^\d+\.\d{1,2}$/.test(text)) return n.toFixed(3);
    return text;
  }

  function checkCapacity(total, entered) {
    if (total <= limit) return;
    const error = new Error('总量超过 10 份，请核对各罐的份数。');
    error.total = sum(entered);
    error.entered = entered;
    throw error;
  }

  function addBlockReason(start) {
    if (start.incompatible) return '这些份数无法从空盘调出，请先核对各罐。';
    if (start.maxTotal + 1 <= limit) return '';
    if (start.minTotal + 1 > limit) return '剩余容量不足 1 份，暂时无法加料。';
    return '考虑取整误差后，再加 1 份可能超量。若知道准确份数，请填分数或至少三位小数。';
  }

  function addDrop(values, palette, i) {
    const start = resolveBowl(values, palette, 'infer');
    const reason = addBlockReason(start);
    if (reason) throw new Error(reason);
    const entry = parseAmount(values[i], palette.names[i], i);
    // A positive badge keeps exactly the same rounding cell, shifted by
    // one. Use cents so 0.14 + 1 never turns into 1.1400000000000001.
    if (!entry.exact && entry.cents > 0) return { text: String((entry.cents + 100) / 100) };
    // Shift exact fractions before division, so 2/3 becomes 5/3 and
    // 0.140 + 1 does not display a floating-point tail.
    const [p, d] = simpleFraction(entry.value) ?? [entry.value, 1];
    const next = entry.exact ? portion((p + d) / d) :
      portion(entry.value + 1, (entry.low ?? 0) + 1, (entry.high ?? 0.005) + 1);
    return { text: formatAmount(next.value, next.exact ? 'auto' : 'exact'), remainder: next };
  }

  // A displayed c/100 covers [(2c-1)/200, (2c+1)/200). Use integer
  // numerators so a tie such as 1/8 belongs to 0.13, never to 0.12.
  function gridValues({ value, cents, exact, residual }, scale) {
    if (exact) return Number.isInteger(value * scale) ? [value] : [];
    if (residual) return [];
    const first = Math.ceil((2 * cents - 1) * scale / 200);
    const end = Math.ceil((2 * cents + 1) * scale / 200);
    return Array.from({ length: end - first }, (_, i) => (first + i) / scale);
  }

  // Each jar has at most one candidate through six cuts and at most
  // two at seven. The jars share the same cuts AND the same capacity.
  function possibleBowls(entries, cuts) {
    const scale = 2 ** cuts;
    const options = entries.map(e => gridValues(e, scale));
    const rows = [];
    const row = empty();
    function visit(i, total) {
      if (total > limit) return;
      if (i === row.length) {
        if (schedule(row.map(x => x * scale), cuts, 0)) rows.push(row.slice());
        return;
      }
      for (const n of options[i]) {
        row[i] = n;
        visit(i + 1, total + n);
      }
    }
    if (options.every(o => o.length)) visit(0, 0);
    return rows;
  }

  function inferHistory(entries, low, high) {
    // A nonempty game bowl is above 0.3 after the last legal cut. A
    // partial form or a custom exact fraction need not have a game history.
    if (sum(high) <= 0.3 || entries.some(e => (!e.exact && e.low != null) ||
        (e.exact && !Number.isInteger(e.value * 128)))) return {};
    // At scale 2^j, drops added during the last j stages are integers.
    // The fractional parts all came from a single cut of at most 10.001.
    // This test also rules out some impossible inputs at arbitrary depth.
    let maxTotal = Math.min(sum(high), limit);
    for (let scale = 1; scale <= 64; scale *= 2) {
      const whole = high.map(n => Math.floor(n * scale));
      const fractions = low.map((n, i) => {
        return Math.floor(n * scale) === whole[i] ? n * scale - whole[i] : 0;
      });
      if (sum(fractions) > limit / 2 + 1e-12) return { incompatible: true };
      maxTotal = Math.min(maxTotal, (sum(whole) + limit / 2) / scale);
    }
    // Typing 0 for a visible ×0 is different from leaving a jar blank.
    if (entries.some(e => !e.exact && !e.value)) return { minimumHalves: 8, maxTotal };
    for (let k = 0; k <= 7; k++) {
      const rows = possibleBowls(entries, k);
      if (rows.length === 1) return { minimumHalves: k, counts: rows[0], maxTotal };
      if (rows.length) return { minimumHalves: k, candidatesAtMinimum: rows.length, maxTotal };
    }
    // No 0–7 cut solution. This is only a lower bound, not a claim that
    // eight cuts suffice. Longer histories are included in the bounds.
    return { minimumHalves: 8, maxTotal };
  }

  function resolveBowl(values, palette, mode = 'auto', halvings = 0) {
    // Resolve the original game display only once. Re-reading the halved
    // numbers as fresh badges would round them again or lose uncertainty.
    if (halvings) {
      const start = resolveBowl(values, palette, mode);
      const factor = 2 ** halvings;
      const scale = row => row.map(n => n / factor);
      start.entered = scale(start.source === 'infer' ? start.counts : start.entered);
      start.counts = scale(start.counts);
      start.minTotal /= factor;
      start.maxTotal /= factor;
      if (start.rows) start.rows = start.rows.map(scale);
      if (start.low) {
        start.low = scale(start.low);
        start.high = scale(start.high);
      }
      start.remainders = start.counts.map((_, i) => remainder(start, i));
      return start;
    }
    if (!Array.isArray(values) || values.length !== 9) throw new Error('需要九种颜料的份数。');
    const entries = Array.from(values, (v, i) => parseAmount(v, palette.names[i], i));
    const entered = entries.map(e => e.value);
    const displayed = sum(entered);
    function single(counts, source) {
      const total = sum(counts);
      checkCapacity(total, entered);
      return { entered, counts, source, minTotal: total, maxTotal: total };
    }
    if (!displayed || mode === 'exact' || entries.every(e => e.exact)) return single(entered, 'exact');

    // At most six pours: the 1/64 grid contains every coarser grid,
    // and each rounding cell contains at most one grid point.
    if (mode === 'auto' && !entries.some(e => !e.exact && e.low != null)) {
      const counts = entries.map(e => gridValues(e, 64)[0]);
      if (counts.every(Number.isFinite) && sum(counts) <= limit) {
        // Allow partially filled forms and small custom mixes as well.
        if (sum(counts) <= 0.3 || schedule(counts.map(x => x * 64), 6, 0)) return single(counts, 'auto');
      }
    }

    // With seven pours there are at most two possibilities per jar.
    // Eliminate combinations that cannot be made from an empty bowl.
    if (mode === 'seven') {
      const rows = possibleBowls(entries, 7);
      if (!rows.length) throw new Error('这些份数与倒半 7 次不符，请核对输入。');
      if (rows.length === 1) return single(rows[0], 'seven');
      const totals = rows.map(sum);
      return { entered, counts: rows[0], source: 'seven', rows,
        minTotal: Math.min(...totals), maxTotal: Math.max(...totals) };
    }

    // Unknown or deep histories can place arbitrarily many dyadic values
    // in one cell. Enclose the whole cell, including its open upper end.
    const low = entries.map(e => e.exact ? e.value : e.low ?? Math.max(0, (2 * e.cents - 1) / 200));
    const minTotal = sum(low);
    checkCapacity(minTotal, entered);
    const high = entries.map((e, i) => e.exact ? e.value :
      Math.min(e.high ?? (2 * e.cents + 1) / 200, low[i] + limit - minTotal));
    const history = mode === 'infer' ? inferHistory(entries, low, high) : {};
    const maxTotal = history.maxTotal ?? Math.min(sum(high), limit);
    // A representative colour for the preview. Scoring uses the full range.
    const ratio = displayed > maxTotal ? (maxTotal - minTotal) / (displayed - minTotal) : 1;
    const counts = ratio === 1 ? entered : entered.map((n, i) => low[i] + (n - low[i]) * ratio);
    const range = { entered, counts, source: 'range', low, high, minTotal, maxTotal };
    // The shortest feasible explanation gives a useful preview, never
    // an upper bound on the history. Score against the full intervals.
    if (mode === 'infer') return { ...range, source: 'infer', ...history };
    return range;
  }

  function readAmounts(values, palette, mode) {
    return resolveBowl(values, palette, mode).counts;
  }

  // Sum in game paint-ID order, keeping all digits until display.
  function mixer(palette) {
    const paints = solver.paintChannels(palette.colors);
    return counts => {
      let n = 0, r = 0, g = 0, b = 0, x = 0, y = 0, z = 0;
      for (const i of order) {
        const c = counts[i];
        if (!c) continue;
        const p = paints[i];
        n += c;
        r += c * p[0]; g += c * p[1]; b += c * p[2];
        x += c * p[3]; y += c * p[4]; z += c * p[5];
      }
      if (!n) return null;
      return [0.82 * Math.exp(-x / n) + 0.18 * r / n,
        0.82 * Math.exp(-y / n) + 0.18 * g / n, 0.82 * Math.exp(-z / n) + 0.18 * b / n];
    };
  }

  // For k halvings, a tap after j halvings contributes 2^j units of
  // 1/2^k to the final amount. Schedule low bits first, whole drops last.
  function schedule(units, k, total, minimum = total) {
    const stages = Array.from({ length: k + 1 }, (_, j) =>
      units.map(n => j === k ? n >> j : (n >> j) & 1));
    const moves = [];
    for (let j = 0; j <= k; j++) {
      const stage = stages[j];
      if (j < k && !canHalve(minimum + sum(stage))) {
        // The bowl is too empty to pour. Move a later tap back as two
        // drops, topping it up once per intervening cut to keep its weight.
        const later = stages.findIndex((s, i) => i > j && s.some(Boolean));
        if (later < 0) return null;
        const slot = stages[later].findIndex(Boolean);
        stages[later][slot]--;
        stage[slot] = 2;
        for (let i = j + 1; i < later; i++) stages[i][slot] = 1;
      }
      const drops = sum(stage);
      total += drops;
      if (total > limit) return null;
      stage.forEach((count, i) => {
        for (let t = 0; t < count; t++) moves.push(i);
      });
      if (j < k) {
        moves.push(HALF);
        total /= 2;
        minimum = (minimum + drops) / 2;
      }
    }
    return moves;
  }

  function stepsFor(moves) {
    const steps = [];
    for (const move of moves) {
      if (move === HALF) {
        steps.push({ type: 'halve' });
      } else {
        if (steps.at(-1)?.type !== 'add') steps.push({ type: 'add', counts: empty() });
        steps.at(-1).counts[move]++;
      }
    }
    return steps;
  }

  // Check a short inferred route against the entire rounding interval too.
  // If a longer history could change its result, offer a conservative route.
  function checkLongerHistory(start, steps, paints, targets) {
    let { low, high, minTotal, maxTotal } = start;
    for (const step of steps) {
      if (step.type === 'halve') {
        if (!canHalve(minTotal)) return { feasible: false };
        minTotal /= 2;
        maxTotal /= 2;
        low = low.map(x => x / 2);
        high = high.map(x => x / 2);
      } else {
        const drops = sum(step.counts);
        minTotal += drops;
        maxTotal += drops;
        if (maxTotal > limit) return { feasible: false };
        low = low.map((x, i) => x + step.counts[i]);
        high = high.map((x, i) => x + step.counts[i]);
      }
    }
    const { near, far } = distanceBounds(paints, low, high, targets);
    return { feasible: true, min: score(far), max: score(near) };
  }

  // Work backwards from the final amount. Search whole additions first,
  // then refine promising ratios by moving half, quarter, ... drops
  // between paints. Only keep results schedulable as legal game moves.
  function refine(k, total, evaluate) {
    const factor = 2 ** k;
    const room = Math.floor(limit * factor - total);
    const width = 64;
    const trim = rows => rows.sort((a, b) => a.d - b.d).slice(0, width);
    const seen = new Set();
    function tryMix(u, n, rows) {
      const key = u.join(',');
      if (seen.has(key)) return;
      seen.add(key);
      rows.push({ u, n, d: evaluate(u, k) });
    }
    let frontier = [{ u: empty(), n: 0, d: Infinity }];
    const candidates = [];
    for (let n = factor; n <= room; n += factor) {
      seen.clear();
      const rows = [];
      for (const { u } of frontier) {
        for (let i = 0; i < 9; i++) {
          const next = u.slice();
          next[i] += factor;
          tryMix(next, n, rows);
        }
      }
      frontier = trim(rows);
      candidates.push(...frontier);
    }
    frontier = trim(candidates);
    for (let step = factor / 2; step >= 1; step /= 2) {
      for (let round = 0; round < 2; round++) {
        seen.clear();
        const rows = frontier.slice();
        for (const row of rows) seen.add(row.u.join(','));
        // -1 is unused capacity: include adding and removing a unit as
        // well as transferring one between two colours.
        for (const { u, n } of frontier) {
          for (let from = -1; from < 9; from++) {
            if (from >= 0 && u[from] < step) continue;
            for (let to = -1; to < 9; to++) {
              if (from === to) continue;
              const size = n + (from < 0 ? step : to < 0 ? -step : 0);
              if (size > room || !size) continue;
              const next = u.slice();
              if (from >= 0) next[from] -= step;
              if (to >= 0) next[to] += step;
              tryMix(next, size, rows);
            }
          }
        }
        frontier = trim(rows);
      }
    }
  }

  // Choose outlying paints first. Once their amounts have been fixed, the
  // remaining jars span a smaller RGB box and more branches can be skipped.
  function paintRanges(paints) {
    const remaining = paints.map((_, i) => i);
    const range = (slots, fn) => paints[0].map((_, j) => fn(...slots.map(i => paints[i][j])));
    const ranges = [];
    while (remaining.length) {
      const low = range(remaining, Math.min), high = range(remaining, Math.max);
      let first = 0, smallest = Infinity;
      for (let i = 0; remaining.length > 1 && i < remaining.length; i++) {
        const others = remaining.filter((_, j) => j !== i);
        const lo = range(others, Math.min), hi = range(others, Math.max);
        const volume = [0, 1, 2].reduce((v, j) => v * (hi[j] - lo[j] + 1 / 255), 1);
        if (volume < smallest) { first = i; smallest = volume; }
      }
      ranges.push({ low, high, slot: remaining.splice(first, 1)[0] });
    }
    return ranges;
  }

  // The colour search works in final ratios. It can miss a shorter route
  // within the same score band, especially one with consecutive pours.
  // Search by the number of instructions the player sees, keeping the
  // original route as a fallback and as a cap on both taps and pours.
  function shorten(start, paints, windows, plan, verify) {
    const rows = plan.steps.filter((step, i) => step.type !== plan.steps[i - 1]?.type).length;
    const goal = {
      low: [0, 1, 2].map(j => Math.max(...windows.map(w => w.low[j]))),
      high: [0, 1, 2].map(j => Math.min(...windows.map(w => w.high[j]))),
    };
    const ranges = paintRanges(paints);
    const all = ranges[0];
    const base = paints[0].map((_, j) => sum(paints.map((p, i) => p[j] * start.counts[i])));
    const groups = [], steps = [];
    // Count complete score checks more heavily than partial assignments.
    // Custom colours can have very wide windows and pass most RGB filters.
    let budget = 1_250_000;
    let halves, taps, bowl, inverseTotal;
    let result = plan;

    // Unassigned drops in this batch can use only the remaining jars.
    // Earlier batches can still use any jar. Bound both linear and log
    // contributions, since the game's mixer combines the two means.
    function channel(raw, absorption) {
      return 0.82 * Math.exp(-absorption * inverseTotal) + 0.18 * raw * inverseTotal;
    }
    function outside(j, raw, absorption, { low, high }, left, earlier) {
      return channel(raw + left * high[j] + earlier * all.high[j],
        absorption + left * low[j + 3] + earlier * all.low[j + 3]) < goal.low[j] ||
        channel(raw + left * low[j] + earlier * all.low[j],
          absorption + left * high[j + 3] + earlier * all.high[j + 3]) > goal.high[j];
    }

    // Fill the last (heaviest) batch first. Only a complete recipe is
    // scored, using the original unrounded targets and all possible bowls.
    function assign(index, i, left, r, g, b, x, y, z) {
      if (--budget < 0) return true;
      const group = groups[index], range = ranges[i];
      const { weight, earlier, perJar } = group;
      if (left > (ranges.length - i) * perJar) return false;
      const mass = left * weight;
      if (outside(0, r, x, range, mass, earlier) || outside(1, g, y, range, mass, earlier) ||
          outside(2, b, z, range, mass, earlier)) return false;
      if (!left) {
        if (index) return assign(index - 1, 0, groups[index - 1].size, r, g, b, x, y, z);
        budget -= 10;
        const checked = verify(bowl, halves, steps);
        if (!checked) return false;
        result = { steps, taps, halves, ...checked };
        return true;
      }
      const { slot } = range, paint = paints[slot], before = bowl[slot];
      const least = Math.max(0, left - (ranges.length - i - 1) * perJar);
      for (let n = least; n <= left && n <= perJar; n++) {
        const v = n * weight;
        group.counts[slot] = n;
        bowl[slot] = before + v;
        if (assign(index, n === left ? 0 : i + 1, left - n,
          r + v * paint[0], g + v * paint[1], b + v * paint[2],
          x + v * paint[3], y + v * paint[4], z + v * paint[5])) return true;
      }
      group.counts[slot] = 0;
      bowl[slot] = before;
      return false;
    }

    // A useful plan ends with an addition. Counting backwards, every even
    // row is a run of pours and every odd row is a batch of whole drops.
    function layout(rows, cuts, drops, min, max, earlier) {
      if (--budget < 0) return true;
      if (rows % 2 === 0) {
        const before = steps.length;
        for (let n = 1; n <= cuts - rows / 2 + 1 && canHalve(min); n++) {
          steps.push({ type: 'halve' });
          min /= 2;
          max /= 2;
          if (rows === 2 && n < cuts) continue;
          if (layout(rows - 1, cuts - n, drops, min, max, earlier)) return true;
        }
        steps.length = before;
        return false;
      }
      const weight = 2 ** -cuts;
      // Two drops before a pour can be replaced by one afterwards (four
      // before two pours, etc.). Skip these duplicates only if removing
      // that drop from the bowl would still allow the last pour.
      const previous = groups.at(-1);
      if (previous) previous.perJar = canHalve(2 * (min - 1)) ? weight / previous.weight - 1 : previous.size;
      const available = drops - (rows - 1) / 2;
      for (let n = rows === 1 ? drops : 1; n <= available && max + n <= limit; n++) {
        const counts = empty();
        groups.push({ size: n, weight, earlier, perJar: n, counts });
        steps.push({ type: 'add', counts });
        if (rows === 1) {
          inverseTotal = 1 / (sum(bowl) + earlier + n);
          if (assign(groups.length - 1, 0, n, ...base.map(v => v / 2 ** halves))) return true;
        } else if (layout(rows - 1, cuts, drops - n, min + n, max + n, earlier + n * weight)) {
          return true;
        }
        steps.pop();
        groups.pop();
      }
      return false;
    }

    for (let size = 2; size <= rows; size++) {
      for (halves = Math.floor(size / 2); halves <= plan.halves; halves++) {
        bowl = start.counts.map(n => n / 2 ** halves);
        for (taps = Math.ceil(size / 2); taps <= plan.taps; taps++) {
          if (size === rows && halves === plan.halves && taps === plan.taps) return plan;
          if (layout(size, halves, taps, start.minTotal, start.maxTotal, 0)) return result;
        }
      }
    }
    return plan;
  }

  function recommend(input, values, season = 'all', amountMode = 'auto', halvings = 0) {
    const { palette, season: mode, target, hex } = solver.parseTarget(input, season);
    const start = resolveBowl(values, palette, amountMode, halvings);
    const { counts, maxTotal: total } = start;
    const mix = mixer(palette);
    const paints = solver.paintChannels(palette.colors);
    const { precise, filter, matches } = solver.findTargets(palette.colors, target);
    // A custom colour is still a useful target even if the generator never
    // produces it. A rounded game colour may cover several precise targets.
    const targets = [];
    if (precise || !matches.length) targets.push(lab(filter));
    else for (const match of matches) {
      if (!targets.some(t => distance(t, match.lab) < 1e-9)) targets.push(match.lab);
    }
    // No colour can be nearer to both ends of a pair than half their
    // separation. This can rule out a shared 100% score for ambiguous HEX.
    let ceiling = 100;
    for (const a of targets) {
      for (const b of targets) ceiling = Math.min(ceiling, score(distance(a, b) / 2));
    }
    function delta(rgb) {
      if (!rgb) return Infinity;
      const color = lab(rgb);
      let worst = 0;
      for (const t of targets) worst = Math.max(worst, distance(color, t));
      return worst;
    }

    // A single interval can overestimate the error enough to discard a
    // short recipe. Prove 100% on smaller boxes before asking for extra
    // pours. If the proof budget runs out, keep the wider bound.
    function certifyPerfect(low, high, box) {
      let remaining = 512;
      function visit(lo, hi, { near, far }) {
        if (score(far) === 100) return far;
        if (score(near) < 100 || --remaining < 0) return Infinity;
        let i = 0;
        for (let j = 1; j < 9; j++) if (hi[j] - lo[j] > hi[i] - lo[i]) i = j;
        const mid = (lo[i] + hi[i]) / 2;
        if (mid === lo[i] || mid === hi[i]) return Infinity;
        const left = hi.slice(), right = lo.slice();
        left[i] = right[i] = mid;
        const a = visit(lo, left, distanceBounds(paints, lo, left, targets));
        if (!Number.isFinite(a)) return Infinity;
        return Math.max(a, visit(right, hi, distanceBounds(paints, right, hi, targets)));
      }
      return Math.min(box.far, visit(low, high, box));
    }

    // All possible starts receive the same additions. Only the old paint
    // differs, and that difference shrinks by 1/2 with each new pour.
    function bounds(amounts, halves, certify, goals = targets) {
      const factor = 2 ** halves;
      const replay = row => row.map((n, i) => amounts[i] + (n - counts[i]) / factor);
      if (start.low) {
        const low = replay(start.low), high = replay(start.high);
        const box = distanceBounds(paints, low, high, goals);
        if (certify && ceiling === 100 && score(box.far) < 100 && score(delta(mix(amounts))) === 100) {
          box.far = certifyPerfect(low, high, box);
        }
        return box;
      }
      let near = Infinity, far = 0;
      for (const row of start.rows ?? [counts]) {
        const color = lab(mix(row === counts ? amounts : replay(row)));
        for (const target of goals) {
          const d = distance(color, target);
          near = Math.min(near, d);
          far = Math.max(far, d);
        }
      }
      return { near, far };
    }
    function describe(amounts, halves = 0) {
      const rgb = mix(amounts);
      if (!rgb) return null;
      const { near, far } = bounds(amounts, halves, true);
      return { counts: amounts, rgb, hex: toHex(rgb), total: sum(amounts),
        min: score(far), max: score(near) };
    }

    // Prefer an equally good no-pour route. Pour animations take longer
    // than taps, so count each pour as three taps for other ties.
    const current = describe(counts);
    let quickAdd;
    let best = { counts, moves: [], halves: 0, cost: 0, points: current?.min ?? -1,
      delta: delta(current?.rgb) };
    function consider(amounts, moves, halves, d) {
      // The representative bowl is a cheap upper bound on the worst score.
      // Only candidates still in contention need a full uncertainty check.
      const previewScore = score(d);
      if (previewScore < best.points) return;
      // Remember a direct recipe for the preview without letting it
      // displace the plan that covers every possible history.
      if (!halves && !halvings && start.minimumHalves <= 7 && previewScore === 100 &&
          (!quickAdd || moves.length < quickAdd.length)) quickAdd = moves.slice();
      if (start.rows || start.low) d = bounds(amounts, halves, !halves).far;
      const points = score(d);
      const cost = moves.length + 2 * halves;
      if (points < best.points) return;
      if (points === best.points) {
        if (!best.halves && halves) return;
        if (cost > best.cost || (cost === best.cost && d >= best.delta)) return;
      }
      best = { counts: amounts.slice(), moves: moves.slice(), halves, cost, points, delta: d };
    }

    // Exhaust every combination that fits without pouring, not permutations.
    const bowl = counts.slice(), path = [];
    function addOnly(start) {
      if (total + path.length + 1 > limit || (best.points === ceiling && path.length >= best.cost)) return;
      for (let i = start; i < 9; i++) {
        const before = bowl[i];
        bowl[i]++;
        path.push(i);
        consider(bowl, path, 0, delta(mix(bowl)));
        addOnly(i);
        path.pop();
        bowl[i] = before;
      }
    }
    addOnly(0);
    const direct = best;
    if (best.points < ceiling) {
      const worthTrying = k => best.points < ceiling || 3 * k < best.cost;
      function evaluate(units, k) {
        const factor = 2 ** k;
        const amounts = units.map((n, i) => (n + counts[i]) / factor);
        const d = delta(mix(amounts));
        const points = score(d);
        if (points > best.points || (points === best.points && best.halves &&
            Math.ceil(sum(units) / factor) + 3 * k <= best.cost)) {
          const moves = schedule(units, k, total, start.minTotal);
          if (moves?.length && moves.at(-1) !== HALF) consider(amounts, moves, k, d);
        }
        return d;
      }

      // A known recipe can be approached from any starting mix: after k
      // cuts, only 1/2^k of the old paint remains. Try several scales and
      // subtract the paint already present before scheduling whole drops.
      function aim(units) {
        while (units.every(n => n % 2 === 0)) units = units.map(n => n / 2);
        const weight = sum(units);
        for (let k = 1; k <= 14 && worthTrying(k); k++) {
          const factor = 2 ** k;
          const stride = Math.max(1, factor / 8);
          const maxScale = 10 * factor / weight;
          for (let scale = stride; scale <= maxScale; scale += stride) {
            const desired = units.map(n => n * scale);
            const adjusted = desired.map((n, i) => Math.max(0, n - Math.round(counts[i])));
            evaluate(adjusted, k);
            evaluate(desired, k);
          }
          // Fractional paint can make an intermediate scale much cheaper.
          // Anchor one jar at its existing amount plus whole units, then
          // round only the additions for the others. Keep this fine search
          // to the same five levels as the neighbourhood search below.
          if (k <= 5) {
            for (let i = 0; i < 9; i++) {
              if (!units[i] || !counts[i]) continue;
              for (let n = counts[i]; n <= maxScale * units[i]; n++) {
                const scale = n / units[i];
                evaluate(units.map((w, j) => Math.max(0, Math.round(w * scale - counts[j]))), k);
              }
            }
          }
        }
      }
      for (const m of matches) aim(m.units);
      if (!matches.length) {
        // A custom target near a single jar may need more than five cuts.
        const nearest = palette.colors.map((_, i) => {
          const units = empty();
          units[i] = 1;
          return { units, d: delta(mix(units)) };
        }).sort((a, b) => a.d - b.d)[0];
        aim(nearest.units);
      }
      // All exact-hex mixtures have already been tried above.
      if (targets.length > 1 && ceiling === 100 && best.points < ceiling &&
          !matches.some(m => score(delta(m.rgb)) === 100)) {
        const shared = solver.nearbyUnits(palette.colors, filter, delta);
        if (shared) aim(shared);
      }

      for (let k = 1; k <= 5 && worthTrying(k); k++) refine(k, total, evaluate);
    }
    const history = start.source === 'auto' && counts.some((n, i) => n !== start.entered[i])
      ? resolveBowl(values, palette, 'range', halvings) : null;
    const checkHistory = steps => history && checkLongerHistory(history, steps, paints, targets);
    const steps = stepsFor(best.moves);
    const original = { steps, taps: best.moves.length - best.halves, halves: best.halves,
      projected: describe(best.counts, best.halves), longerHistory: checkHistory(steps) };
    let plan = original;
    if (best.halves) {
      const { min, max } = original.projected;
      // Keeping a 99–100 range could still swap which target scores 100.
      // For each target, cover even the best score of the old bowl range.
      const required = min === max ? null : targets.map(t =>
        score(bounds(best.counts, best.halves, false, [t]).near));
      const windows = targets.map((t, i) => solver.scoreWindow(t, required?.[i] ?? min));
      plan = shorten(start, paints, windows, original, (amounts, halves, steps) => {
        if (score(delta(mix(amounts))) < min) return;
        const projected = describe(amounts, halves);
        if (projected.min < min || projected.max < max) return;
        if (required && projected.min < max &&
            targets.some((t, i) => score(bounds(amounts, halves, false, [t]).far) < required[i])) return;
        const longerHistory = checkHistory(steps);
        if (original.longerHistory?.feasible &&
            (!longerHistory.feasible || longerHistory.min < original.longerHistory.max)) return;
        return { projected, longerHistory };
      });
    }
    let shortcut;
    if (quickAdd && quickAdd.length < plan.taps + plan.halves) {
      const drops = stepsFor(quickAdd)[0].counts;
      // The seven-cut grid includes shorter histories. If one of its
      // bowls fails, only the unique <=6-cut reconstruction can be used.
      const seven = resolveBowl(values, palette, 'seven');
      const safe = (seven.rows ?? [seven.counts]).every(row =>
        score(delta(mix(row.map((n, i) => n + drops[i])))) === 100);
      if (safe || start.minimumHalves <= 6) shortcut = { maxHalves: safe ? 7 : 6, drops };
    }
    return { palette, season: mode, hex, precise, custom: !matches.length,
      targetCount: targets.length, start, current, direct: describe(direct.counts),
      ...plan, shortcut };
  }

  const api = { recommend, readAmounts, resolveBowl, formatAmount, mixer, addDrop, addBlockReason };
  if (node) module.exports = api;
  else window.Adjust = api;
})();
