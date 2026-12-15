// Plan legal moves from an existing, possibly fractional, mixing bowl.
(() => {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const recipes = node ? require('./recipe.js') : window.Recipes;
  const solver = node ? require('./match.user.js') : window.ColorMatching;
  const { score, lab, distance, toHex } = solver;
  const order = solver.ids.map((_, id) => solver.ids.indexOf(id));
  const limit = 10.001; // The game's drop gate, including its rounding tolerance.
  const canHalve = total => total > 0.6 + 1e-12;
  const sum = counts => counts.reduce((a, b) => a + b, 0);
  const empty = () => Array(9).fill(0);
  const HALF = -1;

  function readAmounts(values, palette) {
    if (!Array.isArray(values) || values.length !== 9) throw new Error('需要九种颜料的份数。');
    const counts = Array.from(values, (value, i) => {
      if (typeof value === 'string') {
        const text = value.trim().normalize('NFKC').replace(/[,。]/, '.');
        value = !text ? 0 : /^(?:\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN;
      }
      if (!Number.isFinite(value) || value < 0 || value > limit) {
        const error = new Error(palette.names[i] + '的份数应在 0 到 10 之间，可填小数。');
        error.slot = i;
        throw error;
      }
      return value;
    });
    if (sum(counts) > limit) {
      const error = new Error('总量超过 10 份，请核对各罐的份数。');
      error.total = sum(counts);
      throw error;
    }
    return counts;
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
  function schedule(units, k, total) {
    const stages = Array.from({ length: k + 1 }, (_, j) =>
      units.map(n => j === k ? n >> j : (n >> j) & 1));
    const moves = [];
    for (let j = 0; j <= k; j++) {
      const stage = stages[j];
      if (j < k && !canHalve(total + sum(stage))) {
        // The bowl is too empty to pour. Move a later tap back as two
        // drops, topping it up once per intervening cut to keep its weight.
        const later = stages.findIndex((s, i) => i > j && s.some(Boolean));
        if (later < 0) return null;
        const slot = stages[later].findIndex(Boolean);
        stages[later][slot]--;
        stage[slot] = 2;
        for (let i = j + 1; i < later; i++) stages[i][slot] = 1;
      }
      total += sum(stage);
      if (total > limit) return null;
      stage.forEach((count, i) => {
        for (let t = 0; t < count; t++) moves.push(i);
      });
      if (j < k) {
        moves.push(HALF);
        total /= 2;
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

  function recommend(input, values, season = 'all', allowHalf = true) {
    const { palette, season: mode, target, hex } = recipes.parseTarget(input, season);
    const counts = readAmounts(values, palette);
    const total = sum(counts);
    const mix = mixer(palette);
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
    function describe(amounts) {
      const rgb = mix(amounts);
      if (!rgb) return null;
      const color = lab(rgb);
      const scores = targets.map(t => score(distance(color, t)));
      return { counts: amounts, rgb, hex: toHex(rgb), total: sum(amounts),
        min: Math.min(...scores), max: Math.max(...scores) };
    }

    // Prefer an equally good no-pour route. Pour animations take longer
    // than taps, so count each pour as three taps for other ties.
    const current = describe(counts);
    let best = { counts, moves: [], halves: 0, cost: 0, points: current?.min ?? -1,
      delta: delta(current?.rgb) };
    function consider(amounts, moves, halves, d) {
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
    if (allowHalf && best.points < ceiling) {
      const worthTrying = k => best.points < ceiling || 3 * k < best.cost;
      function evaluate(units, k) {
        const factor = 2 ** k;
        const amounts = units.map((n, i) => (n + counts[i]) / factor);
        const d = delta(mix(amounts));
        const points = score(d);
        if (points > best.points || (points === best.points && best.halves &&
            Math.ceil(sum(units) / factor) + 3 * k <= best.cost)) {
          const moves = schedule(units, k, total);
          if (moves?.length && moves.at(-1) !== HALF) consider(amounts, moves, k, d);
        }
        return d;
      }

      // A known recipe can be approached from any starting mix: after k
      // cuts, only 1/2^k of the old paint remains. Try several scales and
      // subtract the paint already present before scheduling whole drops.
      function aim(units) {
        while (units.every(n => n % 2 === 0)) units = units.map(n => n / 2);
        for (let k = 1; k <= 14 && worthTrying(k); k++) {
          const factor = 2 ** k;
          const stride = Math.max(1, factor / 8);
          for (let scale = stride; scale * sum(units) <= 10 * factor; scale += stride) {
            const desired = units.map(n => n * scale);
            const adjusted = desired.map((n, i) => Math.max(0, n - Math.round(counts[i])));
            evaluate(adjusted, k);
            evaluate(desired, k);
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
      if (targets.length > 1 && best.points < ceiling) {
        const shared = solver.solve(palette.colors, target);
        if (shared.guaranteed) aim(shared.before.map((n, i) => n + 2 * shared.after[i]));
      }

      for (let k = 1; k <= 5 && worthTrying(k); k++) refine(k, total, evaluate);
    }
    return { palette, season: mode, hex, precise, custom: !matches.length,
      targetCount: targets.length, current, projected: describe(best.counts),
      direct: describe(direct.counts), steps: stepsFor(best.moves),
      taps: best.moves.length - best.halves, halves: best.halves, allowHalf };
  }

  const api = { recommend, readAmounts, mixer };
  if (node) module.exports = api;
  else window.Adjust = api;
})();
