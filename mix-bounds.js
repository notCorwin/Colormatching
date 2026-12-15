// Enclose the game's Lab colour for any bowl inside the display rounding
// intervals. No sampling or fixed upper limit on the number of past pours.
(() => {
  'use strict';
  const X = [0.4124 / 0.95047, 0.3576 / 0.95047, 0.1805 / 0.95047];
  const Y = [0.2126, 0.7152, 0.0722];
  const Z = [0.0193 / 1.08883, 0.1192 / 1.08883, 0.9505 / 1.08883];
  const linear = x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  const dot = (v, rgb) => v[0] * rgb[0] + v[1] * rgb[1] + v[2] * rgb[2];

  // Use the continuous, concave Lab transfer function. The game truncates
  // its breakpoint and slope, changing f by less than 0.000001 on [0,1].
  const f = x => x > (6 / 29) ** 3 ? Math.cbrt(x) : x * (841 / 108) + 4 / 29;
  const epsilon = 0.000001;

  // Bound f(A)-f(B) without treating the two XYZ channels as independent.
  // With D an upper bound on A-B, f(B+D)-f(B) decreases with B for D>=0
  // and increases with B otherwise, by concavity.
  function upperDifference(a, b, lo, hi) {
    let d = 0;
    for (let j = 0; j < 3; j++) {
      const weight = a[j] - b[j];
      d += weight * (weight >= 0 ? hi[j] : lo[j]);
    }
    const base = dot(b, d >= 0 ? lo : hi);
    return f(base + d) - f(base) + 2 * epsilon;
  }

  function labBounds(paints, low, high) {
    const total = low.reduce((a, b) => a + b, 0);
    const min = [], max = [];
    for (let j = 0; j < 6; j++) {
      let center = 0;
      for (let i = 0; i < 9; i++) center += low[i] * paints[i][j];
      center /= total;
      // Adding uncertain amounts t to the lower corner changes the mean by
      // sum(t[i] * (paint[i] - center)) / (total + sum(t)). Bound each sign
      // separately using the smallest possible denominator.
      let negative = 0, positive = 0;
      for (let i = 0; i < 9; i++) {
        const shift = (high[i] - low[i]) * (paints[i][j] - center);
        if (shift < 0) negative += shift;
        else positive += shift;
      }
      min[j] = center + negative / total;
      max[j] = center + positive / total;
    }
    const lo = [], hi = [];
    for (let j = 0; j < 3; j++) {
      lo[j] = linear(Math.max(0, 0.82 * Math.exp(-max[j + 3]) + 0.18 * min[j]));
      hi[j] = linear(Math.min(1, 0.82 * Math.exp(-min[j + 3]) + 0.18 * max[j]));
    }
    return {
      low: [116 * (f(dot(Y, lo)) - epsilon) - 16,
        -500 * upperDifference(Y, X, lo, hi), -200 * upperDifference(Z, Y, lo, hi)],
      high: [116 * (f(dot(Y, hi)) + epsilon) - 16,
        500 * upperDifference(X, Y, lo, hi), 200 * upperDifference(Y, Z, lo, hi)],
    };
  }

  function distanceBounds(paints, low, high, targets) {
    const box = labBounds(paints, low, high);
    let near = Infinity, far = 0;
    for (const target of targets) {
      let a = 0, b = 0;
      for (let j = 0; j < 3; j++) {
        const left = box.low[j] - target[j];
        const right = target[j] - box.high[j];
        a += Math.max(0, left, right) ** 2;
        b += Math.max(Math.abs(left), Math.abs(right)) ** 2;
      }
      near = Math.min(near, a);
      far = Math.max(far, b);
    }
    return { near: Math.sqrt(near), far: Math.sqrt(far) };
  }

  if (typeof module === 'object' && module.exports) module.exports = distanceBounds;
  else window.mixDistanceBounds = distanceBounds;
})();
