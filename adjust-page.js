(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const { seasons, swatch, readHash, copy } = window.PageUtils;
  const { palettes, parseTarget } = window.ColorMatching;
  const { resolveBowl, formatAmount, mixer, recommend, addDrop, addBlockReason } = window.Adjust;
  const form = $('entry');
  const target = $('target');
  const undoButton = $('undo');
  const undoStack = [];
  let state;
  let editing;
  const mode = () => form.elements.season.value;
  const decimal = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 8 });
  function quantity(n) {
    const rounded = Math.round(n * 1000) / 1000;
    return (Math.abs(rounded - n) > 1e-10 ? '约 ' : ' ') + decimal.format(rounded) + ' 份';
  }
  function volumeText(low, high) {
    if (low === high) return quantity(low);
    const from = Math.floor(low * 1000) / 1000;
    const to = Math.ceil(high * 1000) / 1000;
    return ' ' + decimal.format(from) + '–' + decimal.format(to) + ' 份';
  }
  const sum = values => values.reduce((a, b) => a + b, 0);
  const percent = color => (color.min === color.max ? color.min : color.min + '–' + color.max) + '%';
  let sample = false;
  let activePalette;
  let plan;
  let timer;
  let worker;
  let original;
  let halvings = 0;
  let overfill;

  seasons();
  const jars = palettes.all.names.map((_, i) => {
    const jar = document.createElement('div');
    const add = document.createElement('button');
    const disc = document.createElement('span');
    const name = document.createElement('span');
    const input = document.createElement('input');
    jar.className = 'paint';
    add.type = 'button';
    add.className = 'add-paint';
    add.onclick = () => increment(i);
    disc.className = 'disc';
    disc.setAttribute('aria-hidden', 'true');
    add.append(disc, name);
    input.type = 'text';
    input.inputMode = 'decimal';
    input.id = input.name = 'amount-' + i;
    add.setAttribute('aria-controls', input.id);
    input.placeholder = '0';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-describedby', 'amount-tip amount-error');
    jar.append(add, input);
    $('amounts').append(jar);
    return { jar, add, disc, name, input };
  });
  const fields = () => jars.map(jar => jar.remainder ?? jar.input.value);
  function endHalving(edited) {
    for (const jar of jars) {
      if (!edited || jar.input === edited) jar.remainder = null;
    }
    original = null;
    halvings = 0;
  }

  function writeAmounts(amounts, remainders) {
    jars.forEach((jar, i) => {
      if (!jar.input.value.trim()) return;
      jar.input.value = formatAmount(amounts[i]);
      jar.remainder = remainders?.[i];
    });
  }

  // The browser has already changed the field when input/change fires.
  // Keep the last preview, including precision that isn't in the text.
  // Remainders, the original bowl and completed plans are replaced, never mutated.
  function snapshot() {
    return {
      target: target.value, season: mode(), sample, original, halvings,
      amounts: jars.map(jar => jar.input.value),
      remainders: jars.map(jar => jar.remainder ?? null),
      checked: [],
    };
  }

  function remember() {
    undoStack.push({ ...state, plan });
    if (undoStack.length > 100) undoStack.shift();
    undoButton.disabled = false;
    editing = null;
  }

  function sameText(previous) {
    return target.value === previous.target &&
      jars.every(({ input }, i) => input.value === previous.amounts[i]);
  }

  function change(input) {
    if (sameText(state) && mode() === state.season && halvings === state.halvings &&
        jars.every((jar, i) => (jar.remainder ?? null) === state.remainders[i])) {
      state.sample = sample;
      return;
    }
    if (input && input === editing) {
      // Native undo or editing back to the starting text also restores
      // the exact drops and rounding intervals from before this edit.
      if (sameText(undoStack.at(-1))) return undo();
    } else remember();
    if (input === target) sample = false;
    else if (input) endHalving(input);
    editing = input;
    update();
  }

  function syncShortcut() {
    $('shortcut').hidden = !plan?.shortcut || state.checked.some(Boolean);
  }

  function undo() {
    const previous = undoStack.pop();
    if (!previous) return;
    editing = null;
    undoButton.disabled = !undoStack.length;
    // A checkbox change needs no new calculation or replacement of the focused row.
    if (!previous.plan || previous.plan !== plan) {
      target.value = previous.target;
      form.elements.season.value = previous.season;
      sample = previous.sample;
      original = previous.original;
      halvings = previous.halvings;
      jars.forEach((jar, i) => {
        jar.input.value = previous.amounts[i];
        jar.remainder = previous.remainders[i];
      });
      update(false, previous.plan);
    }
    state.checked = previous.checked;
    $('steps').querySelectorAll('input').forEach((box, i) => { box.checked = !!state.checked[i]; });
    syncShortcut();
  }

  function increment(i) {
    const { input } = jars[i];
    try {
      const next = addDrop(fields(), palettes[mode()], i);
      endHalving(input);
      input.value = next.text;
      jars[i].remainder = next.remainder;
      change();
    } catch (error) {
      $('amount-error').textContent = error.message;
      $('amount-error').hidden = false;
    }
  }

  function showPalette() {
    const palette = palettes[mode()];
    if (activePalette === palette) return;
    activePalette = palette;
    jars.forEach(({ jar, add, disc, name, input }, i) => {
      jar.style.setProperty('--paint', palette.colors[i]);
      swatch(disc, palette.colors[i]);
      name.textContent = palette.names[i];
      add.setAttribute('aria-label', palette.names[i] + '加 1 份');
      input.setAttribute('aria-label', palette.names[i] + '份数');
    });
  }

  function paint(id, hex, fallback) {
    const tile = $(id);
    tile.classList.toggle('empty', !hex);
    swatch(tile, hex);
    tile.querySelector('strong').textContent = hex || fallback;
  }

  function previewNote(start, palette) {
    if (!start.low || halvings) return '';
    const groups = new Map();
    start.counts.forEach((value, i) => {
      if (value === start.entered[i]) return;
      if (!groups.has(value)) groups.set(value, []);
      groups.get(value).push(palette.names[i]);
    });
    if (!groups.size) return '';
    if (groups.size > 2) return '部分份数经过取整，当前色为估算值。';
    const estimates = Array.from(groups, ([value, names]) =>
      names.join('、') + (names.length > 1 ? '各 ' : ' ') + decimal.format(value) + ' 份');
    return '当前色按' + estimates.join('、') + '估算。';
  }

  function showJars(blocked, amounts, invalidSlot) {
    jars.forEach(({ jar, add, input }, i) => {
      add.disabled = !!blocked;
      input.classList.toggle('compact', input.value.length >= 6);
      const active = amounts ? amounts[i] > 0 : i !== invalidSlot && !!input.value.trim();
      jar.classList.toggle('active', active);
    });
  }

  function previewBowl(submit = false) {
    const palette = palettes[mode()];
    $('amount-error').hidden = true;
    $('amount-error').textContent = '';
    $('amount-info').hidden = true;
    $('amount-info').textContent = '';
    $('capacity').classList.remove('invalid');
    overfill = null;
    for (const { input } of jars) input.removeAttribute('aria-invalid');
    try {
      // Keep the original strings: 0.13 can be rounded, 0.130 is explicit.
      const values = original ?? fields();
      const start = resolveBowl(values, palette, 'infer', halvings);
      $('halve').disabled = !start.maxTotal;
      const blocked = addBlockReason(start);
      if (halvings) writeAmounts(start.entered, start.remainders);
      showJars(blocked, start.high ?? start.counts);
      const rgb = mixer(palette)(start.counts);
      paint('before', rgb && ColorMatching.toHex(rgb), '空盘');
      $('total').textContent = start.minTotal === start.maxTotal ? decimal.format(start.minTotal) :
        '约 ' + decimal.format(Math.round(sum(start.counts) * 1000) / 1000);
      const info = blocked || previewNote(start, palette);
      $('amount-info').textContent = info;
      $('amount-info').hidden = !info;
      if (!start.incompatible) return values;
    } catch (error) {
      // An overfilled bowl can be fixed by halving valid entries together.
      overfill = error.entered;
      showJars(true, overfill, error.slot);
      $('halve').disabled = !overfill;
      paint('before', null, '待核对');
      const field = jars[error.slot]?.input;
      $('total').textContent = error.total ? decimal.format(error.total) : '—';
      $('capacity').classList.add('invalid');
      if (!submit && field && /^[.,。，．]$/.test(field.value)) return;
      $('amount-error').textContent = error.message;
      $('amount-error').hidden = false;
      field?.setAttribute('aria-invalid', 'true');
      if (submit) (field || jars.find(j => j.input.value)?.input || jars[0].input).focus();
    }
  }

  function previewTarget(submit = false) {
    target.removeAttribute('aria-invalid');
    $('error').hidden = true;
    $('error').textContent = '';
    $('clear').hidden = !target.value;
    $('palette').disabled = false;
    $('from-data').hidden = true;
    try {
      const parsed = parseTarget(target.value, mode());
      if (parsed.fixedSeason) {
        form.elements.season.value = parsed.season;
        $('palette').disabled = true;
        $('from-data').hidden = false;
      }
      paint('goal', parsed.hex);
      return true;
    } catch (error) {
      paint('goal', null, '待输入');
      const text = target.value.trim();
      const partial = text.match(/^#?([0-9a-f]{0,5})$/i);
      // Expanding an error on blur would move a swatch between pointerdown
      // and click. Keep partial input feedback in the result card instead.
      $('prompt').textContent = text && partial
        ? '色号还差 ' + (6 - partial[1].length) + ' 位' : '这盘颜料还差几滴？';
      if (submit || !partial) {
        $('error').textContent = error.message;
        $('error').hidden = false;
        target.setAttribute('aria-invalid', 'true');
      }
      if (submit) {
        target.focus();
        target.select();
      }
      return false;
    }
  }

  // Use the same libraries in a worker, including in a single-file build.
  // Local file URLs cannot import scripts, so the unbundled file can fall
  // back to the main thread after the same input delay.
  function createWorker() {
    const scripts = Array.from(document.querySelectorAll('script[data-solver]'));
    if (!window.Worker || !scripts.length ||
        (location.protocol === 'file:' && scripts.some(s => s.src))) return null;
    let url;
    try {
      const source = scripts.map(s => s.src ? 'importScripts(' + JSON.stringify(s.src) + ');' : s.textContent);
      url = URL.createObjectURL(new Blob([
        'self.window = self;\n', source.join('\n'),
        '\nself.onmessage = event => postMessage(Adjust.recommend(...event.data));',
      ], { type: 'text/javascript' }));
      return new Worker(url);
    } catch {
      return null;
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  }

  function stopWorker() {
    if (!worker) return;
    worker.onmessage = worker.onerror = null;
    worker.terminate();
    worker = undefined;
  }

  function resetResult() {
    clearTimeout(timer);
    if (worker?.onmessage) stopWorker();
    $('result').setAttribute('aria-busy', 'false');
    plan = null;
    for (const id of ['after', 'estimate', 'steps', 'copy-plan', 'note', 'shortcut']) $(id).hidden = true;
    $('steps').replaceChildren();
    $('copy-plan').onclick = null;
    $('summary').textContent = '';
    $('placeholder').hidden = false;
    document.title = '继续调色 · Colormatching';
  }

  function update(submit = false, savedPlan) {
    resetResult();
    const validTarget = previewTarget(submit);
    showPalette();
    const values = previewBowl(submit && validTarget);
    state = snapshot();
    if (!validTarget) return;
    $('placeholder').hidden = true;
    if (!values) {
      $('summary').textContent = '请先核对当前颜料份数。';
      return;
    }
    if (savedPlan) return render(savedPlan);
    $('result').setAttribute('aria-busy', 'true');
    const args = [target.value, values, mode(), 'infer', halvings];
    timer = setTimeout(() => calculate(args), submit ? 0 : 120);
  }

  function amounts(plan, counts) {
    return counts.flatMap((n, i) => n ? [plan.palette.names[i] + ' ×' + n] : []).join('、');
  }

  function formatSteps(p) {
    const lines = [];
    let { minTotal, maxTotal } = p.start;
    for (let i = 0; i < p.steps.length; i++) {
      const step = p.steps[i];
      if (step.type === 'add') {
        minTotal += sum(step.counts);
        maxTotal += sum(step.counts);
        lines.push({ text: '加入 ' + amounts(p, step.counts), counts: step.counts });
      } else {
        let times = 1;
        while (p.steps[i + 1]?.type === 'halve') { times++; i++; }
        minTotal /= 2 ** times;
        maxTotal /= 2 ** times;
        lines.push({ text: '搅匀后点「倒掉一半」' + (times > 1 ? ' ' + times + ' 次' : '') + '。',
          hint: (times > 1 ? '每次等动画结束再继续。' : '等动画结束。') + '盘中剩余' + volumeText(minTotal, maxTotal) + '。' });
      }
    }
    if (p.projected.min === 100) lines.push({ text: '搅匀后点「完成」。' });
    else if (lines.length) lines.push({ text: '搅匀后核对颜色，再决定是否完成。' });
    return { lines, volume: volumeText(minTotal, maxTotal) };
  }

  function stepRow(step, i) {
    const item = document.createElement('li');
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const number = document.createElement('span');
    number.className = 'number';
    number.textContent = i + 1;
    const line = document.createElement('span');
    if (step.counts) {
      line.className = 'add-line';
      line.append('加入');
      step.counts.forEach((count, j) => {
        if (!count) return;
        const chip = document.createElement('span');
        chip.className = 'ingredient';
        chip.style.setProperty('--paint', plan.palette.colors[j]);
        chip.textContent = plan.palette.names[j] + ' ×' + count;
        line.append(chip);
      });
    } else line.textContent = step.text;
    if (step.hint) {
      const hint = document.createElement('small');
      hint.textContent = step.hint;
      line.append(hint);
    }
    label.append(number, line, checkbox);
    item.append(label);
    return item;
  }

  function render(p) {
    plan = p;
    document.title = p.hex + ' · 继续调色';
    $('after').hidden = !p.steps.length;
    paint('after', p.projected.hex);
    $('estimate').hidden = false;
    const improvement = $('improvement');
    improvement.replaceChildren();
    if (p.current && p.steps.length) improvement.append(percent(p.current) + ' → ');
    const result = document.createElement('strong');
    result.textContent = percent(p.projected);
    improvement.append(result);
    const { lines, volume } = formatSteps(p);
    let summary;
    if (p.steps.length) {
      const actions = ['加入 ' + p.taps + ' 滴'];
      if (p.halves) actions.push('倒半 ' + p.halves + ' 次');
      if (p.steps[0].type === 'halve') actions.reverse();
      summary = actions.join(' · ') + ' · 最终' + volume;
    } else if (p.projected.min === 100) {
      summary = '已经达到目标，无需再加颜料。';
    } else {
      summary = '暂时没有找到匹配度更高的调整方法。';
    }
    $('summary').textContent = summary;
    const notes = [];
    if (p.start.low) notes.push('预计匹配度已考虑份数的取整误差。');
    if (p.custom) notes.push('当前色盘没有对应的游戏题目，已按输入颜色估算。请核对色盘。');
    if (p.targetCount > 1) notes.push('同一色号有 ' + p.targetCount + ' 个可能的目标，已按最低匹配度选方案。粘贴本题数据可以确定目标色。');
    if (p.projected.min === 100 && p.projected.hex !== p.hex) notes.push('游戏按色差评分，色号略有不同也能达到 100%。');
    $('note').textContent = notes.join('');
    $('note').hidden = !notes.length;
    $('steps').replaceChildren(...lines.map(stepRow));
    $('shortcut').hidden = !p.shortcut;
    $('shortcut').textContent = p.shortcut ? '若此前倒半不超过 ' + p.shortcut.maxHalves +
      ' 次，只需加' + amounts(p, p.shortcut.drops) + '，搅匀后点「完成」。' : '';
    $('placeholder').hidden = true;
    $('copy-plan').hidden = $('steps').hidden = !lines.length;
    $('copy-plan').onclick = () => copy([
      p.hex + ' · ' + p.palette.label + ' · 预计匹配度 ' + percent(p.projected),
      (p.start.low ? '输入份数 ' + amounts(p, p.start.entered) :
        '当前份数 ' + (p.current ? amounts(p, p.current.counts) : '空盘')),
      ...lines.map((s, i) => (i + 1) + '. ' + s.text + (s.hint || '')),
      ...notes,
    ].join('\n'), '调整步骤已复制');
  }

  function calculate(args) {
    $('summary').textContent = '正在计算…';
    if (worker === undefined) worker = createWorker();
    if (worker) {
      worker.onmessage = ({ data }) => {
        worker.onmessage = worker.onerror = null;
        render(data);
        $('result').setAttribute('aria-busy', 'false');
      };
      worker.onerror = event => {
        event.preventDefault();
        stopWorker();
        worker = null;
        calculate(args);
      };
      worker.postMessage(args);
      return;
    }
    try {
      render(recommend(...args));
    } catch (error) {
      $('summary').textContent = error.message;
    } finally {
      $('result').setAttribute('aria-busy', 'false');
    }
  }

  undoButton.onclick = undo;
  document.addEventListener('keydown', event => {
    if (undoButton.disabled || event.defaultPrevented || event.isComposing ||
        !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey ||
        event.key.toLowerCase() !== 'z' || event.target.isContentEditable ||
        event.target.matches?.('input[type="text"], textarea') || $('manual').open) return;
    event.preventDefault();
    undo();
  });
  form.addEventListener('focusout', () => { editing = null; });
  form.onsubmit = event => { event.preventDefault(); editing = null; update(true); };
  form.onkeydown = event => {
    if (event.key === 'Enter' && event.target.type === 'text' && !event.isComposing) {
      event.preventDefault();
      editing = null;
      if (!plan) update(true);
    }
  };
  target.oninput = () => change(target);
  bindHexInput(target, () => sample);
  $('clear').onclick = () => {
    sample = false;
    target.value = '';
    change();
    target.focus();
  };
  $('seasons').onchange = () => change();
  $('amounts').oninput = event => change(event.target);
  $('steps').onchange = () => {
    remember();
    state.checked = Array.from($('steps').querySelectorAll('input'), box => box.checked);
    syncShortcut();
  };
  $('halve').onclick = () => {
    if (overfill) {
      writeAmounts(overfill.map(n => n / 2));
    } else {
      original ??= fields();
      halvings++;
    }
    change();
  };
  $('reset').onclick = () => {
    endHalving();
    for (const { input } of jars) input.value = '';
    change();
  };
  $('example').onclick = () => {
    endHalving();
    sample = true;
    target.value = '#DEB1AC';
    form.elements.season.value = 'all';
    jars.forEach(({ input }, i) => { input.value = [1, 2, 4].includes(i) ? '0.5' : ''; });
    change();
  };
  function restore() {
    const saved = readHash();
    undoStack.length = 0;
    undoButton.disabled = true;
    editing = null;
    sample = false;
    target.value = saved?.value ?? '';
    form.elements.season.value = saved?.season ?? 'all';
    update();
  }
  window.addEventListener('hashchange', restore);
  restore();
})();
