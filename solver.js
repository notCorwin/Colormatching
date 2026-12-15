// Game palettes, target parsing and colour calculations shared by the page and its worker.
(() => {
  'use strict';
  const palettes = {
    all: {
      label: '全部',
      names: ['黄色', '金色', '红色', '品红', '紫罗兰', '钴蓝', '绿松石', '白色', '黑色'],
      colors: ['#FFDA00', '#E3A62A', '#DC2A1E', '#D91F7A', '#5A2FC8', '#1D4EC6', '#16BFA3', '#F6F3EE', '#2A2A30'],
    },
    spring: {
      label: '春',
      names: ['鲑鱼粉', '黄色', '春绿', '绿松石色', '宝蓝', '钴蓝', '玫瑰红', '象牙白', '青铜色'],
      colors: ['#F88379', '#FFD300', '#4CBB17', '#30C9B0', '#1E90FF', '#8A4FFF', '#FF4F79', '#FEFCF0', '#8C6A38'],
    },
    summer: {
      label: '夏',
      names: ['淡橄榄', '青瓷色', '天蓝', '长春花蓝', '桑葚紫', '亮粉红', '藕荷色', '白色', '午夜蓝'],
      colors: ['#D9D77E', '#6AA88B', '#9CC9E8', '#6A8BD0', '#8E5B8C', '#C24D7C', '#A97A7E', '#F8FAF8', '#30384E'],
    },
    autumn: {
      label: '秋',
      names: ['灰玫瑰', '绯红', '鲑鱼粉', '柿子橙', '蕨绿', '牛仔蓝', '茄子紫', '沙色', '黑色'],
      colors: ['#B07A7A', '#A52A2A', '#D9826B', '#CC5500', '#4F7942', '#005878', '#5C3A5E', '#DECCBE', '#321626'],
    },
    winter: {
      label: '冬',
      names: ['朱红', '黄色', '绿色', '松绿', '牛仔蓝', '钴蓝', '紫红', '白色', '黑色'],
      colors: ['#FF0000', '#FFF700', '#50C878', '#00674F', '#007BA7', '#8F00FF', '#FF00FF', '#FFFFFF', '#000000'],
    },
  };

  // Jar positions in the order the game sums paint channels (by paint ID).
  const order = [1, 6, 3, 4, 7, 0, 5, 8, 2];
  const sum = values => values.reduce((a, b) => a + b, 0);

  function bytes(hex) {
    if (typeof hex !== 'string' || !/^#?[\da-f]{6}$/i.test(hex.trim())) {
      throw new Error('请输入六位色号，如 #5AA17D。');
    }
    return hex.trim().replace('#', '').match(/../g).map(s => parseInt(s, 16));
  }

  function toHex(rgb) {
    return '#' + rgb.map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  function lab(rgb) {
    const [r, g, b] = rgb.map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
    const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  }

  function distance(a, b) {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  }

  const score = delta => Math.max(0, Math.round(100 - 0.95 * delta));

  // Enclose a score's Lab ball in RGB for pruning. Keep the common change
  // in L across all three XYZ components when projecting onto a channel.
  function scoreWindow([l, a, b], points) {
    if (points === 0) return { low: [0, 0, 0], high: [1, 1, 1] };
    const radius = (100.5 - points) / 0.95;
    const y = (l + 16) / 116;
    // The inverse Lab transfer is linear below the knee, cubic above.
    // Its second derivative on v ± width is at most 6(v + width).
    // Pad the Taylor bound for the game's rounded constants.
    function inverse(v, gradient) {
      const width = radius * gradient, knee = 6 / 29;
      return {
        center: v > knee ? v ** 3 : 3 * knee ** 2 * (v - 4 / 29),
        slope: 3 * Math.max(v, knee) ** 2,
        error: 3 * (v + width) * width ** 2 + 1e-6,
      };
    }
    const X = inverse(y + a / 500, Math.hypot(1 / 116, 1 / 500));
    const Y = inverse(y, 1 / 116);
    const Z = inverse(y - b / 200, Math.hypot(1 / 116, 1 / 200));
    const gamma = v => v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
    const low = [], high = [];
    function channel(x, y, z) {
      const center = x * X.center + y * Y.center + z * Z.center;
      const dx = x * X.slope, dy = y * Y.slope, dz = z * Z.slope;
      const width = radius * Math.hypot((dx + dy + dz) / 116, dx / 500, dz / 200) +
        Math.abs(x) * X.error + Math.abs(y) * Y.error + Math.abs(z) * Z.error;
      low.push(gamma(center - width) - 1e-6);
      high.push(gamma(center + width) + 1e-6);
    }
    // Inverse of lab()'s RGB-to-XYZ matrix including white normalization.
    channel(3.08011730, -1.53720797, -0.54292178);
    channel(-0.92093958, 1.87575606, 0.04520553);
    channel(0.05295080, -0.20402105, 1.15088889);
    return { low, high };
  }

  function paintChannels(palette) {
    if (!Array.isArray(palette) || palette.length !== 9) throw new Error('需要九种颜料。');
    return palette.map(hex => {
      const rgb = bytes(hex).map(v => v / 255);
      return [...rgb, ...rgb.map(v => -Math.log(Math.max(0.02, v)))];
    });
  }

  // Enumerate final ratios, never permutations of the same paint taps.
  // One unit is half a drop. For u units we need at least ceil(u/2)
  // taps: u%2 before the cut and floor(u/2) after. Reuse the working
  // array. Visitors retaining a result must copy it.
  function enumerate(palette, visit, filter = null, radius = 0, wholeOnly = false) {
    const paints = paintChannels(palette);
    const units = Array(9).fill(0);
    const step = wholeOnly ? 2 : 1;

    function emit(total, r, g, b, x, y, z) {
      const red = 0.82 * Math.exp(-x / total) + 0.18 * r / total;
      if (filter && Math.abs(red - filter[0]) > radius) return;
      const green = 0.82 * Math.exp(-y / total) + 0.18 * g / total;
      if (filter && Math.abs(green - filter[1]) > radius) return;
      const blue = 0.82 * Math.exp(-z / total) + 0.18 * b / total;
      if (!filter || Math.abs(blue - filter[2]) <= radius) visit(units, red, green, blue);
    }

    function walk(start, kinds, left, total, r, g, b, x, y, z) {
      if (kinds >= 4) {
        // A cut in the question generator follows >=2 taps and precedes
        // >=1 tap. One odd weight requires moving one whole drop before
        // the cut as two taps. All weights equal to 1 need no cut at all.
        const odd = 2 * (10 - left) - total;
        if (total > kinds && (odd !== 1 || left > 0)) emit(total, r, g, b, x, y, z);
      }
      if (kinds === 5 || !left) return;
      const reserve = Math.max(0, 3 - kinds);
      for (let id = start; id < 9 - reserve; id++) {
        const slot = order[id];
        const p = paints[slot];
        for (let u = step; u <= 2 * (left - reserve); u += step) {
          units[slot] = u;
          walk(id + 1, kinds + 1, left - Math.ceil(u / 2), total + u,
            r + p[0] * u, g + p[1] * u, b + p[2] * u,
            x + p[3] * u, y + p[4] * u, z + p[5] * u);
        }
        units[slot] = 0;
      }
    }
    walk(0, 0, 10, 0, 0, 0, 0, 0, 0, 0);
  }

  function split(units) {
    const before = units.map(u => u % 2);
    const after = units.map(u => Math.floor(u / 2));
    if (sum(before) === 1) {
      const i = after.findIndex(n => n > 0);
      before[i] += 2;
      after[i]--;
    }
    return { before, after, halve: sum(before) > 0, taps: sum(before) + sum(after) };
  }

  function targetRGB(target) {
    if (!Array.isArray(target)) return bytes(target).map(x => x / 255);
    if (target.length !== 3 || !target.every(x => Number.isFinite(x) && x >= 0 && x <= 1)) {
      throw new Error('本题 RGB 应为三个 0 到 1 之间的数。');
    }
    return target;
  }

  function findTargets(palette, target) {
    const precise = Array.isArray(target);
    const filter = targetRGB(target);
    // Include rounding boundaries conservatively across JS math libraries.
    const radius = (precise ? 0 : 0.5 / 255) + 1e-12;
    const matches = [];
    const collect = (units, r, g, b) => {
      const rgb = [r, g, b];
      matches.push({ units: units.slice(), rgb, lab: lab(rgb) });
    };
    // A whole-drop match is already optimal for a known target. HEX
    // alone still needs the full search, including half-drop targets.
    if (precise) enumerate(palette, collect, filter, radius, true);
    if (!matches.length) enumerate(palette, collect, filter, radius);
    return { precise, filter, matches };
  }

  function parseTarget(input, season = 'all') {
    let target = input.trim();
    let hex;
    let fixedSeason = false;
    if (target.startsWith('{') || target.startsWith('[')) {
      let data;
      try { data = JSON.parse(target); }
      catch { throw new Error('本题数据不完整，请重新复制。'); }
      if (Array.isArray(data)) target = data;
      else {
        target = data.rgb;
        fixedSeason = data.season != null;
        season = data.season ?? season;
        hex = data.hex;
      }
      if (!Array.isArray(target)) throw new Error('本题数据中缺少 RGB。');
    } else {
      hex = target;
    }
    if (typeof season !== 'string' || !Object.hasOwn(palettes, season)) {
      throw new Error('请选择全部、春、夏、秋或冬。');
    }
    if (hex !== undefined && (typeof hex !== 'string' || !/^#?[\da-f]{6}$/i.test(hex))) {
      throw new Error('请输入六位色号，如 #5AA17D，或粘贴完整的本题数据。');
    }
    const color = toHex(targetRGB(target));
    if (hex && hex.replace('#', '').toUpperCase() !== color.slice(1)) {
      throw new Error('色号与 RGB 不一致，请重新复制本题数据。');
    }
    return { palette: palettes[season], season, fixedSeason, target, hex: color };
  }

  // A nearby colour can score 100 for every possible target of a rounded
  // hex code, even when no mixture matching that exact code does.
  function nearbyUnits(palette, filter, delta) {
    const choices = [];
    enumerate(palette, (units, ...rgb) => {
      const error = delta(rgb);
      if (score(error) < 100) return;
      const { halve, taps } = split(units);
      choices.push({ units: units.slice(), halve, taps, error });
    }, filter, 8 / 255);
    choices.sort((a, b) => a.halve - b.halve || a.taps - b.taps || a.error - b.error);
    return choices[0]?.units;
  }

  const api = { palettes, order, parseTarget, targetRGB, toHex, lab, distance, score, scoreWindow,
    paintChannels, enumerate, split, findTargets, nearbyUnits };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.ColorMatching = api;
})();
