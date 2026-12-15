(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const { seasons, swatch, targetHash, readHash, copy } = window.PageUtils;
  const { palettes, parseTarget, amounts } = window.Recipes;
  const { resolveBowl, formatAmount, mixer, recommend } = window.Adjust;
  const form = $('entry');
  const target = $('target');
  const amountMode = $('amount-mode');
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
  let plan;
  let timer;
  let original;
  let halvings = 0;
  let overfill;

  seasons();
  const jars = palettes.all.names.map((_, i) => {
    const label = document.createElement('label');
    const disc = document.createElement('span');
    const name = document.createElement('span');
    const input = document.createElement('input');
    label.className = 'paint';
    disc.className = 'disc';
    input.type = 'text';
    input.inputMode = 'decimal';
    input.name = 'amount-' + i;
    input.placeholder = '0';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-describedby', 'amount-tip amount-error');
    label.append(disc, name, input);
    $('amounts').append(label);
    return { label, name, input };
  });
  const fields = () => jars.map(jar => jar.remainder ?? jar.input.value);
  function endHalving(edited) {
    // Adding paint after a seventh pour and a manual cut is a deeper history.
    if (edited && halvings && amountMode.value === 'seven') amountMode.value = 'infer';
    for (const jar of jars) {
      if (!edited || jar.input === edited) jar.remainder = null;
    }
    original = null;
    halvings = 0;
  }

  function writeAmounts(amounts, remainders) {
    jars.forEach((jar, i) => {
      if (!jar.input.value.trim()) return;
      jar.input.value = formatAmount(amounts[i], amountMode.value);
      jar.remainder = remainders?.[i];
    });
  }

  function showPalette() {
    const palette = palettes[mode()];
    jars.forEach(({ label, name, input }, i) => {
      label.style.setProperty('--paint', palette.colors[i]);
      name.textContent = palette.names[i];
      input.setAttribute('aria-label', palette.names[i] + '份数');
    });
  }

  function paint(id, hex, fallback) {
    const tile = $(id);
    tile.classList.toggle('empty', !hex);
    swatch(tile, hex);
    tile.querySelector('strong').textContent = hex || fallback;
  }

  function inference(start, palette) {
    if (halvings) {
      if (start.rows) return '减半后仍有 ' + start.rows.length + ' 组可能的份数，按最低匹配度选方案。';
      if (start.low) return '已将份数和取整误差一起减半，颜色预览为估计值。';
      return start.counts.some((n, i) => n !== start.entered[i]) ? '已按还原后的份数减半。' : '';
    }
    if (start.rows) return '倒半 7 次后有 ' + start.rows.length + ' 组可能的份数，按最低匹配度选方案。';
    if (start.incompatible) return '这些份数无法从空盘调出，请核对各罐。暂按取整范围估算。';
    if (start.minimumHalves === 0) return '不倒半也能得到这组份数。计算时已考虑可能的取整误差。';
    if (start.minimumHalves === 8) return '若已填全，至少倒半 8 次。已按取整范围计算。';
    if (start.candidatesAtMinimum) {
      return '至少倒半 7 次。仅按 7 次就有 ' + start.candidatesAtMinimum + ' 组可能的份数，已按取整范围计算。';
    }
    if (start.low && start.minimumHalves == null) {
      const reason = amountMode.value === 'auto' ? '无法按 0–6 次倒半还原。' : '';
      return reason + '按游戏的取整范围计算，颜色预览为估计值。';
    }
    const groups = new Map();
    start.counts.forEach((value, i) => {
      if (value === start.entered[i]) return;
      const change = start.entered[i] + ' → ' + formatAmount(value);
      if (!groups.has(change)) groups.set(change, []);
      groups.get(change).push(palette.names[i]);
    });
    const changes = Array.from(groups, ([change, names]) => names.join('、') + ' ' + change + ' 份').join('。');
    if (start.minimumHalves) {
      return '至少倒半 ' + start.minimumHalves + ' 次，可能更多。' +
        (groups.size > 2 ? '预览按最少次数估算。' : changes ? '预览按最少次数估算，' + changes + '。' : '') +
        '计算时已考虑取整误差。';
    }
    return changes;
  }

  function previewBowl(submit = false) {
    const palette = palettes[mode()];
    $('amount-tip').textContent = amountMode.value === 'infer'
      ? '照填各罐显示的份数，显示 ×0 时填 0，没用过的留空。'
      : amountMode.value === 'exact' ? '按原值计算，支持小数和分数，留空算 0。'
      : '照填游戏显示的数字，也可填 1/8。留空算 0。';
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
      const start = resolveBowl(values, palette, amountMode.value, halvings);
      $('halve').disabled = !start.maxTotal;
      if (halvings) writeAmounts(start.remainders ? start.entered : start.counts, start.remainders);
      jars.forEach(({ label, input }, i) => {
        input.classList.toggle('compact', input.value.length >= 6);
        label.classList.toggle('active', (start.high ?? start.counts)[i] > 0);
      });
      const rgb = mixer(palette)(start.counts);
      paint('before', rgb && ColorMatching.toHex(rgb), '空盘');
      $('total').textContent = start.minTotal === start.maxTotal ? decimal.format(start.minTotal) :
        '约 ' + decimal.format(Math.round(sum(start.counts) * 1000) / 1000);
      const info = inference(start, palette);
      $('amount-info').textContent = info;
      $('amount-info').hidden = !info;
      return values;
    } catch (error) {
      // An overfilled bowl can be fixed by halving valid entries together.
      overfill = error.entered;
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
      $('home-link').hash = targetHash(parsed);
      return true;
    } catch (error) {
      paint('goal', null, '待输入');
      $('home-link').hash = '';
      if (submit) {
        $('error').textContent = error.message;
        $('error').hidden = false;
        target.setAttribute('aria-invalid', 'true');
        target.focus();
        target.select();
      }
      return false;
    }
  }

  function busy(value) {
    $('generate').disabled = value;
    $('generate').firstChild.textContent = value ? '正在计算… ' : '计算调整步骤 ';
    $('entry').setAttribute('aria-busy', value);
  }

  function resetResult() {
    clearTimeout(timer);
    busy(false);
    plan = null;
    for (const id of ['after', 'estimate', 'steps', 'copy-plan', 'note']) $(id).hidden = true;
    $('steps').replaceChildren();
    $('summary').textContent = '';
    $('recheck').hidden = true;
    $('placeholder').hidden = false;
    document.title = '继续调色 · Colormatching';
  }

  function update() {
    resetResult();
    previewTarget();
    showPalette();
    previewBowl();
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
        lines.push({ text: '搅匀后点「倒掉一半」' + (times > 1 ? ' ' + times + ' 次' : ''),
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
      summary = (p.current ? '再加 ' : '加入 ') + p.taps + ' 滴，' +
        (p.halves ? '倒半 ' + p.halves + ' 次' : '无需倒半') + '。调好后共' + volume + '。';
    } else if (p.projected.min === 100) {
      summary = '已经达到目标，无需再加颜料。';
    } else if (!p.allowHalf) {
      summary = '只加整滴无法提高预计最低匹配度。可以勾选「允许倒掉一半」再试。';
    } else {
      summary = '暂时没有找到匹配度更高的调整方法。';
    }
    $('summary').textContent = summary;
    const notes = [];
    if (p.longerHistory) {
      notes.push('按此前倒半 0–6 次还原。');
      if (!p.longerHistory.feasible) notes.push('若已倒半 7 次以上，实际余量可能使这些步骤无法执行。');
      else if (p.longerHistory.min < p.projected.min) notes.push('若已倒半 7 次以上，预计 ' + percent(p.longerHistory) + '。');
      $('recheck').hidden = p.longerHistory.feasible && p.longerHistory.min >= p.projected.min;
    }
    if (p.start.rows) notes.push('已核对 ' + p.start.rows.length + ' 组可能的份数，色块展示其中一组。');
    if (p.start.low) notes.push('已考虑每罐显示值的取整误差，匹配度按可能范围保守估计。');
    if (p.custom) notes.push('当前色盘没有对应的游戏题目，已按输入颜色估算。请核对色盘。');
    if (p.targetCount > 1) notes.push('同一色号有 ' + p.targetCount + ' 个可能的目标，已按最低匹配度选方案。粘贴本题数据可以确定目标色。');
    if (p.projected.min === 100 && p.projected.hex !== p.hex) notes.push('游戏按色差评分，色号略有不同也能达到 100%。');
    if (p.halves && p.direct) notes.push('如果不倒半，预计 ' + percent(p.direct) + '。');
    $('note-text').textContent = notes.join('');
    $('note').hidden = !notes.length;
    $('steps').replaceChildren(...lines.map(stepRow));
    $('placeholder').hidden = true;
    $('copy-plan').hidden = $('steps').hidden = !lines.length;
    $('copy-plan').onclick = () => copy([
      p.hex + ' · ' + p.palette.label + ' · 预计匹配度 ' + percent(p.projected),
      (p.start.rows || p.start.low ? '输入份数 ' + amounts(p, p.start.entered) :
        '当前份数 ' + (p.current ? amounts(p, p.current.counts) : '空盘')),
      ...lines.map((s, i) => (i + 1) + '. ' + s.text + (s.hint || '')),
      ...notes,
    ].join('\n'), '调整步骤已复制');
  }

  function calculate(scroll = true) {
    resetResult();
    if (!previewTarget(true)) return;
    const values = previewBowl(true);
    if (!values) return;
    busy(true);
    timer = setTimeout(() => {
      try {
        render(recommend(target.value, values, mode(), $('allow-half').checked, amountMode.value, halvings));
        if (scroll && matchMedia('(max-width: 760px)').matches) {
          $('result-heading').focus({ preventScroll: true });
          $('comparison').scrollIntoView({ block: 'start' });
        }
      } catch (error) {
        $('error').textContent = error.message;
        $('error').hidden = false;
      } finally { busy(false); }
    }, 0);
  }

  form.onsubmit = event => { event.preventDefault(); calculate(); };
  target.oninput = () => { sample = false; update(); };
  bindHexInput(target, () => sample);
  $('clear').onclick = () => {
    target.value = '';
    target.oninput();
    target.focus();
  };
  $('seasons').onchange = update;
  $('amounts').oninput = event => { endHalving(event.target); resetResult(); previewBowl(); };
  amountMode.onchange = () => {
    endHalving();
    const recalculate = !!plan;
    resetResult();
    if (previewBowl() && recalculate) calculate(false);
  };
  $('recheck').onclick = () => {
    amountMode.value = 'infer';
    calculate();
  };
  $('allow-half').onchange = () => { if (plan) calculate(false); };
  $('halve').onclick = () => {
    if (overfill) {
      writeAmounts(overfill.map(n => n / 2));
      previewBowl();
      return;
    }
    original ??= fields();
    halvings++;
    if (plan || $('generate').disabled) calculate(false);
    else { resetResult(); previewBowl(); }
  };
  $('reset').onclick = () => {
    endHalving();
    for (const { input } of jars) input.value = '';
    resetResult();
    previewBowl();
  };
  $('example').onclick = () => {
    endHalving();
    sample = true;
    target.value = '#DEB1AC';
    form.elements.season.value = 'all';
    amountMode.value = 'infer';
    jars.forEach(({ input }, i) => { input.value = [1, 2, 4].includes(i) ? '0.5' : ''; });
    $('allow-half').checked = true;
    update();
    calculate();
  };
  function restore() {
    const saved = readHash();
    sample = false;
    target.value = saved?.value ?? '';
    form.elements.season.value = saved?.season ?? 'all';
    update();
  }
  window.addEventListener('hashchange', restore);
  restore();
})();
