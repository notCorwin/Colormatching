// Fixed palettes for offline use. The in-game helper reads the actual jars.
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
  const node = typeof module === 'object' && module.exports;
  const solver = node ? require('./match.user.js') : window.ColorMatching;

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
    const color = solver.toHex(solver.targetRGB(target));
    if (hex && hex.replace('#', '').toUpperCase() !== color.slice(1)) {
      throw new Error('色号与 RGB 不一致，请重新复制本题数据。');
    }
    return { palette: palettes[season], season, fixedSeason, target, hex: color };
  }

  function generate(input, season = 'all') {
    const { palette, season: mode, target } = parseTarget(input, season);
    const plan = solver.solve(palette.colors, target);
    if (!plan) throw new Error('这组颜料找不到对应配方。请核对游戏里的季节和色号。');
    return { ...plan, palette, season: mode };
  }

  function amounts(plan, counts) {
    return counts.flatMap((n, i) => n ? [plan.palette.names[i] + ' ×' + n] : []).join('、');
  }

  function format(plan) {
    const title = plan.hex + ' · ' + plan.palette.label;
    if (!plan.guaranteed) return title + ' · 仅凭色号无法保证满分，请使用游戏内助手或输入本题精确数据。';
    const lines = [title + ' · 100%'];
    if (plan.hex !== plan.mixedHex) lines.push('调出的色号为 ' + plan.mixedHex + '，对所有同色号目标均可得满分。');
    if (plan.halve) lines.push('先加 ' + amounts(plan, plan.before), '搅匀，倒掉一半，等待动画结束。');
    lines.push((plan.halve ? '再加 ' : '加入 ') + amounts(plan, plan.after), '搅匀后点「完成」。');
    return lines.join('\n');
  }

  const api = { generate, parseTarget, format, amounts, palettes };
  if (!node) {
    window.Recipes = api;
  } else {
    module.exports = api;
    if (require.main === module) {
      const [, , input, season] = process.argv;
      if (!input || input === '--help') {
        console.log("用法  node recipe.js '#5AA17D' [all|spring|summer|autumn|winter]\n也可传入 cm_match_cur 的 JSON，或用 - 从标准输入读取。");
        process.exitCode = input ? 0 : 1;
        return;
      }
      try {
        const plan = generate(input === '-' ? require('node:fs').readFileSync(0, 'utf8') : input, season);
        console.log(format(plan));
        if (!plan.guaranteed) process.exitCode = 2;
      } catch (e) {
        console.error(e.message);
        process.exitCode = 1;
      }
    }
  }
})();
