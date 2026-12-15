// ==UserScript==
// @name         Colormatching 满分配方
// @namespace    colormatching.recipe
// @version      1.0.0
// @description  按本题的精确颜色和颜料顺序生成配方，在游戏页提示下一步。
// @match        https://colormixing.aoidevlab.workers.dev/match/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  function createSolver() {
    // The game sums by numeric paint ID. The UI and every public array here
    // use visual order (top row left to right, then the bottom row).
    const ids = [5, 0, 8, 2, 3, 6, 1, 4, 7];
    const slots = ids.map((_, id) => ids.indexOf(id));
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
          const slot = slots[id];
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

    function solve(palette, target) {
      const { precise, filter, matches } = findTargets(palette, target);
      if (!matches.length) return null;

      // A HEX value can stand for several unrounded targets. To certify
      // such a recipe, score it against every possible target in that bin.
      const targets = precise ? [lab(target)] : matches.map(c => c.lab);
      const choices = [];
      function consider(units, rgb, color) {
        let delta = 0;
        for (const t of targets) {
          delta = Math.max(delta, distance(t, color));
          if (score(delta) < 100) return;
        }
        choices.push({ ...split(units), rgb, delta, exact: delta < 1e-9 });
      }
      for (const c of matches) consider(c.units, c.rgb, c.lab);

      // Two targets farther apart than twice the scoring radius cannot
      // share a solution. Otherwise try nearby HEX values too. This is a
      // fallback search only; every result must still pass the same check.
      if (!choices.length && !targets.some(a => targets.some(b => distance(a, b) > 1 / 0.95))) {
        enumerate(palette, (units, r, g, b) => {
          const rgb = [r, g, b];
          consider(units, rgb, lab(rgb));
        }, filter, 8 / 255);
      }
      const hex = toHex(filter);
      if (!choices.length) return { hex, precise, guaranteed: false };
      choices.sort((a, b) => b.exact - a.exact || a.halve - b.halve ||
        a.taps - b.taps || a.delta - b.delta);
      const best = choices[0];
      return { ...best, hex, mixedHex: toHex(best.rgb), precise, guaranteed: true };
    }

    function progress(plan, counts) {
      // Every cut recipe has an odd half-unit. After the cut at least one
      // counter stays fractional, even when more whole drops are added.
      const first = plan.halve && counts.every(Number.isInteger);
      const remaining = counts.map((n, i) => first
        ? plan.before[i] - n
        : plan.after[i] + plan.before[i] / 2 - n);
      if (remaining.some(n => !Number.isInteger(n) || n < 0)) return { action: 'undo' };
      const left = sum(remaining);
      if (left) return { action: 'add', remaining, left, first };
      return { action: first ? 'halve' : 'done' };
    }

    return { ids, solve, split, enumerate, score, lab, distance, toHex, progress,
      paintChannels, targetRGB, findTargets };
  }

  function assist(solver) {
    if (location.origin !== 'https://colormixing.aoidevlab.workers.dev' ||
        !/^\/match\/?$/.test(location.pathname)) {
      alert('请在 Colormatching 的 /match/ 游戏页使用这个书签。');
      return;
    }
    const find = s => document.querySelector(s);
    const previous = find('#cm-recipe');
    if (previous) {
      previous.shadowRoot.querySelector('button').click();
      return;
    }
    const target = find('#mTarget');
    const jars = find('#jars');
    if (!target || !jars) {
      alert('没有找到题目或颜料，请等游戏加载完成再试。');
      return;
    }

    const badgeStyle = document.createElement('style');
    badgeStyle.textContent = `
      #jars .jar[data-cm-add]::after {
        content: "+" attr(data-cm-add); position: absolute; bottom: 0; left: -4px;
        color: white; background: #05614c; padding: 2px 5px; pointer-events: none;
        border: 2px solid white; border-radius: 9px; font: bold 14px/17px system-ui;
        box-shadow: 0 2px 4px #0003;
      }`;
    document.head.append(badgeStyle);
    const host = document.createElement('aside');
    host.id = 'cm-recipe';
    host.lang = 'zh-CN';
    const narrow = matchMedia('(max-width: 540px)');
    function position() {
      // Preserve the height of the target panel: the game measures its
      // remaining canvas space before the observer runs on a new round.
      const parent = narrow.matches ? find('#mSeasonRow') || target : target;
      if (host.parentNode !== parent) parent.append(host);
    }
    narrow.addEventListener('change', position);
    // The game treats a pointer press outside a light-DOM button as a stir.
    host.addEventListener('pointerdown', event => event.stopPropagation());
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        :host { font: 14px/1.5 system-ui, sans-serif; color: #17352f;
          margin-left: auto; flex: 0 0 200px; min-width: 0 }
        button { min-height: 44px; cursor: pointer; color: inherit; border: 0; border-radius: 12px;
          background: #e6f5ee; padding: 6px 10px; font: bold 14px/1.4 system-ui; touch-action: manipulation }
        button:hover { background: #d6eee4 }
        button:focus-visible { outline: 3px solid #228364; outline-offset: 2px }
        #open { width: 100%; padding: 7px 3px; color: #07523f }
        #open span { display: block; font-size: 12px; font-weight: 500; margin-top: 2px }
        dialog { box-sizing: border-box; width: min(360px, 94vw); padding: 20px; border: 0;
          border-radius: 18px; color: inherit; background: white; max-height: 88dvh; overscroll-behavior: contain }
        dialog::backdrop { background: #18352d55 }
        h2 { font-size: 19px; margin: 0 0 12px }
        p { margin: 8px 0; color: #466158 }
        div { display: flex; gap: 8px; align-items: center; padding: 3px 0 }
        i { width: 20px; height: 20px; border: 1px solid #0002; border-radius: 50% }
        b { margin-left: auto }
        footer { display: flex; justify-content: space-between; margin-top: 16px }
        #stop { background: transparent; color: #566560 }
        @media (max-width: 540px) {
          :host { margin: 0; flex: 0 1 auto }
          #open { display: flex; align-items: center; gap: 6px; padding: 0 9px; min-height: 28px;
            white-space: nowrap; font-size: 11px; position: relative; border-radius: 14px }
          #open::before { content: ''; position: absolute; inset: -6px 0 }
          #open span { margin: 0; font-size: 11px }
        }
      </style>
      <button id="open" aria-haspopup="dialog" aria-label="查看本题配方" aria-describedby="remaining">
        <strong></strong><span role="status" id="remaining"></span>
      </button>
      <dialog aria-labelledby="title" lang="zh-CN">
        <h2 id="title"></h2><section></section>
        <footer><button id="stop">移除提示</button><button id="close" autofocus>返回游戏</button></footer>
      </dialog>`;
    const dialog = root.querySelector('dialog');
    const list = root.querySelector('section');
    const label = root.querySelector('strong');
    const message = root.querySelector('span');
    root.querySelector('#open').onclick = () => dialog.showModal();
    root.querySelector('#close').onclick = () => dialog.close();

    let plan, buttons, key;
    function describe(text) {
      const note = document.createElement('p');
      note.textContent = text;
      list.append(note);
    }

    function rows(counts, colors) {
      counts.forEach((n, i) => {
        if (!n) return;
        const row = document.createElement('div');
        const swatch = document.createElement('i');
        swatch.style.background = colors[i];
        const amount = document.createElement('b');
        amount.textContent = '× ' + n;
        const name = buttons[i].querySelector('.nm').textContent;
        row.append(swatch, (i + 1) + ' · ' + name, amount);
        list.append(row);
      });
    }

    function refresh() {
      position();
      const hex = target.querySelector('.hx')?.textContent.trim().toUpperCase();
      buttons = Array.from(jars.querySelectorAll('.jar'));
      const colors = buttons.map(b => b.querySelector('.blob')?.dataset.k?.split('|')[1]);
      let saved;
      try { saved = JSON.parse(localStorage.getItem('cm_match_cur')); } catch {}
      const stage = find('#mStage')?.textContent.match(/\d+/)?.[0];
      const rgb = saved?.hex === hex && Array.isArray(saved?.rgb) &&
        (!stage || +stage === saved.stage) && solver.toHex(saved.rgb) === hex ? saved.rgb : null;
      const next = JSON.stringify([hex, rgb, colors, buttons.map(b => b.querySelector('.nm')?.textContent)]);
      if (next === key) return;
      key = next;
      plan = null;
      list.replaceChildren();
      if (hex && buttons.length === 9 && buttons.every((b, i) => +b.dataset.pi === solver.ids[i])) {
        try { plan = solver.solve(colors, rgb || hex); } catch {}
      }
      root.querySelector('h2').textContent = (hex || '') + ' 配方';
      if (!plan?.guaranteed) {
        plan = null;
        label.textContent = '暂时无法确认';
        message.textContent = '查看原因 ›';
        describe('当前题目数据与颜料不匹配，或仅凭色号无法保证满分。请在同一个标签页重新打开这一题。');
        return;
      }
      label.textContent = '100% 配方 ›';
      describe('从空盘开始。颜料按从左到右、从上到下编号。绿色标记上的数字表示还需加几滴。');
      if (plan.mixedHex !== hex) describe('调出 ' + plan.mixedHex + '，按游戏计分仍为 100%。');
      if (plan.halve) {
        rows(plan.before, colors);
        describe('搅匀，点一次「倒掉一半」。等动画结束再加以下颜料。');
      }
      rows(plan.after, colors);
      describe('等颜料落下，搅匀后点「完成」。');
    }

    function update(records) {
      if (!records || records.some(r => r.target === target || r.target === jars)) refresh();
      const playing = plan && !find('#app')?.classList.contains('locked');
      const counts = buttons.map(b => Number(b.querySelector('.cnt')?.textContent.replace('×', '')));
      const step = playing && solver.progress(plan, counts);
      buttons.forEach((b, i) => {
        const n = step?.remaining?.[i];
        if (!n) b.removeAttribute('data-cm-add');
        else if (b.dataset.cmAdd !== String(n)) b.dataset.cmAdd = n;
      });
      if (!step) return;
      let hint;
      const falling = document.querySelectorAll('.drop').length;
      if (step.action === 'add') {
        const prefix = plan.halve ? (step.first ? '减半前' : '减半后') : '按标记';
        hint = prefix + '再加 ' + step.left + ' 滴';
        // The website counts in-flight drops again for the 10-drop gate.
        if (falling && counts.reduce((a, b) => a + b, 0) + falling > 9) hint = '等颜料落下再加';
      } else if (step.action === 'undo') {
        hint = '请撤销或清空';
      } else {
        const half = step.action === 'halve';
        const disabled = find(half ? '#halfBtn' : '#doneBtn')?.disabled;
        if (falling) hint = '等颜料落下';
        else if (half && disabled && find('#mixBar i')?.style.width === '100%') hint = '等待倒半完成';
        else hint = (disabled ? '搅匀后' : '现在') + (half ? '倒掉一半' : '点完成');
      }
      if (message.textContent !== hint) message.textContent = hint;
    }

    const observer = new MutationObserver(update);
    observer.observe(target, { childList: true });
    observer.observe(jars, { childList: true, subtree: true, characterData: true });
    for (const button of document.querySelectorAll('#halfBtn,#doneBtn')) {
      observer.observe(button, { attributes: true, attributeFilter: ['disabled'] });
    }
    root.querySelector('#stop').onclick = () => {
      observer.disconnect();
      narrow.removeEventListener('change', position);
      buttons.forEach(b => b.removeAttribute('data-cm-add'));
      dialog.close();
      host.remove();
      badgeStyle.remove();
    };
    update();
  }

  const solver = createSolver();
  if (typeof module === 'object' && module.exports) {
    module.exports = solver;
  } else if (location.hostname === 'colormixing.aoidevlab.workers.dev') {
    assist(solver);
  } else {
    // The offline page can create a self-contained bookmark with no CDN.
    const js = `(${assist})((${createSolver})())`.replace(/^ +/gm, '');
    window.ColorMatching = { ...solver, bookmarklet: 'javascript:' + encodeURIComponent(js) };
  }
})();
