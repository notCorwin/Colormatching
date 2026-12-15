(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const { seasons, swatch, readHash, copy } = window.PageUtils;
  const { palettes, toHex } = window.ColorMatching;
  const { mixer, recommend } = window.Adjust;
  const { transition, canAdd, canHalve } = window.AdjustSession;
  const form = $('entry');
  const target = $('target');
  const undoButton = $('undo');
  let state;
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
    add.onclick = () => dispatch({ type: 'add', index: i });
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

  function showPalette(palette) {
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

  function previewNote(start, palette, halvings) {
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

  function showBowl(bowl, palette, submit) {
    const { fields, start, blocked } = bowl;
    const invalid = bowl.kind === 'invalid' || bowl.kind === 'overfilled';
    const amounts = invalid ? bowl.entered : start.high ?? start.counts;
    const allowDrop = canAdd(bowl);
    $('halve').disabled = !canHalve(bowl);
    jars.forEach(({ jar, add, input }, i) => {
      const { text } = fields[i];
      // Reassigning the focused field would reset the native edit history.
      if (input.value !== text) input.value = text;
      input.removeAttribute('aria-invalid');
      input.classList.toggle('compact', text.length >= 6);
      const active = amounts ? amounts[i] > 0 : i !== bowl.slot && !!text.trim();
      jar.classList.toggle('active', active);
      add.disabled = !allowDrop;
    });
    $('amount-error').hidden = true;
    $('amount-error').textContent = '';
    $('amount-info').hidden = true;
    $('amount-info').textContent = '';
    $('capacity').classList.toggle('invalid', invalid);
    if (invalid) {
      paint('before', null, '待核对');
      const field = jars[bowl.slot]?.input;
      $('total').textContent = bowl.total ? decimal.format(bowl.total) : '—';
      if (!submit && field && /^[.,。，．]$/.test(field.value)) return;
      $('amount-error').textContent = bowl.message;
      $('amount-error').hidden = false;
      field?.setAttribute('aria-invalid', 'true');
      if (submit) (field || jars.find(j => j.input.value)?.input || jars[0].input).focus();
      return;
    }
    const rgb = mixer(palette)(start.counts);
    paint('before', rgb && toHex(rgb), '空盘');
    $('total').textContent = start.minTotal === start.maxTotal ? decimal.format(start.minTotal) :
      '约 ' + decimal.format(Math.round(sum(start.counts) * 1000) / 1000);
    const info = blocked || previewNote(start, palette, bowl.halvings);
    $('amount-info').textContent = info;
    $('amount-info').hidden = !info;
  }

  function showTarget(goal, submit) {
    if (target.value !== goal.text) target.value = goal.text;
    form.elements.season.value = goal.season;
    $('clear').hidden = !goal.text;
    $('palette').disabled = !!goal.fixed;
    $('from-data').hidden = !goal.fixed;
    paint('goal', goal.hex, '待输入');
    const invalid = goal.kind === 'invalid' || (submit && goal.kind === 'partial');
    $('error').hidden = !invalid;
    $('error').textContent = invalid ? goal.message : '';
    if (invalid) target.setAttribute('aria-invalid', 'true');
    else target.removeAttribute('aria-invalid');
    // Expanding an error on blur would move a swatch between pointerdown
    // and click. Keep partial input feedback in the result card instead.
    $('prompt').textContent = goal.missing ? '色号还差 ' + goal.missing + ' 位' : '这盘颜料还差几滴？';
    if (invalid && submit) {
      target.focus();
      target.select();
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

  // The running request owns the worker callbacks. Keep a successful
  // worker warm, replace a cancelled one and fall back locally on failure.
  let backend = { kind: 'untried' };
  function releaseWorker(next) {
    if (backend.kind !== 'worker') return;
    const { worker } = backend;
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    if (next === 'worker') return;
    worker.terminate();
    backend = { kind: next };
  }

  function calculate(request) {
    const { target, bowl } = state;
    const args = [target.text, bowl.values, target.season, 'infer', bowl.halvings];
    const success = plan => dispatch({ type: 'success', request, plan });
    function local() {
      let plan;
      try {
        plan = recommend(...args);
      } catch (error) {
        dispatch({ type: 'failure', request, message: error.message });
        return;
      }
      success(plan);
    }
    if (backend.kind === 'untried') {
      const worker = createWorker();
      backend = worker ? { kind: 'worker', worker } : { kind: 'local' };
    }
    if (backend.kind === 'local') return local();
    const { worker } = backend;
    function fallback(event) {
      event?.preventDefault();
      if (state.result !== request) return;
      releaseWorker('local');
      local();
    }
    worker.onmessage = ({ data }) => success(data);
    worker.onerror = worker.onmessageerror = fallback;
    try { worker.postMessage(args); }
    catch { fallback(); }
  }

  let timer;
  function syncCalculation(event, result, previous) {
    if (previous?.phase === 'waiting') clearTimeout(timer);
    // Undo can also restore a ready plan while a different job is in flight.
    if (previous?.phase === 'running') releaseWorker(event.type === 'success' ? 'worker' : 'untried');
    if (result.phase === 'waiting') {
      timer = setTimeout(() => dispatch({ type: 'start', request: result }), result.delay);
    } else if (result.phase === 'running') calculate(result);
  }

  function showResult(result, previous) {
    const { phase } = result;
    $('result').setAttribute('aria-busy', String(phase === 'waiting' || phase === 'running'));
    $('placeholder').hidden = phase !== 'incomplete';
    if (phase === 'ready') {
      // Checking or undoing a step must keep the focused row in place.
      if (result.plan !== previous?.plan) render(result.plan);
      $('steps').querySelectorAll('input').forEach((box, i) => { box.checked = !!result.checked[i]; });
      $('shortcut').hidden = !result.plan.shortcut || result.checked.some(Boolean);
      return;
    }
    for (const id of ['after', 'estimate', 'steps', 'copy-plan', 'note', 'shortcut']) $(id).hidden = true;
    $('steps').replaceChildren();
    $('copy-plan').onclick = null;
    $('summary').textContent = result.message ?? '';
    if (phase === 'blocked') $('summary').textContent = '请先核对当前颜料份数。';
    if (phase === 'running') $('summary').textContent = '正在计算…';
    document.title = '继续调色 · Colormatching';
  }

  function dispatch(event) {
    const previous = state;
    state = transition(state, event);
    if (state === previous) return;
    const { target, bowl, result } = state;
    undoButton.disabled = !state.history.length;
    if (target !== previous?.target || bowl !== previous?.bowl || result.submit) {
      const palette = palettes[target.season];
      showTarget(target, result.submit);
      if (target.season !== previous?.target.season) showPalette(palette);
      showBowl(bowl, palette, result.submit && target.kind === 'valid');
    }
    if (result !== previous?.result) {
      showResult(result, previous?.result);
      syncCalculation(event, result, previous?.result);
    }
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

  function stepRow(step, i, palette) {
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
        chip.style.setProperty('--paint', palette.colors[j]);
        chip.textContent = palette.names[j] + ' ×' + count;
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
    $('steps').replaceChildren(...lines.map((step, i) => stepRow(step, i, p.palette)));
    $('shortcut').textContent = p.shortcut ? '若此前倒半不超过 ' + p.shortcut.maxHalves +
      ' 次，只需加' + amounts(p, p.shortcut.drops) + '，搅匀后点「完成」。' : '';
    $('copy-plan').hidden = $('steps').hidden = !lines.length;
    $('copy-plan').onclick = () => copy([
      p.hex + ' · ' + p.palette.label + ' · 预计匹配度 ' + percent(p.projected),
      (p.start.low ? '输入份数 ' + amounts(p, p.start.entered) :
        '当前份数 ' + (p.current ? amounts(p, p.current.counts) : '空盘')),
      ...lines.map((s, i) => (i + 1) + '. ' + s.text + (s.hint || '')),
      ...notes,
    ].join('\n'), '调整步骤已复制');
  }

  const undo = () => dispatch({ type: 'undo' });
  undoButton.onclick = undo;
  document.addEventListener('keydown', event => {
    if (!state.history.length || event.defaultPrevented || event.isComposing ||
        !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey ||
        event.key.toLowerCase() !== 'z' || event.target.isContentEditable ||
        event.target.matches?.('input[type="text"], textarea') || $('manual').open) return;
    event.preventDefault();
    undo();
  });
  form.addEventListener('focusout', () => dispatch({ type: 'endEdit' }));
  form.onsubmit = event => {
    event.preventDefault();
    dispatch({ type: 'submit' });
  };
  form.onkeydown = event => {
    if (event.key === 'Enter' && event.target.type === 'text' && !event.isComposing) {
      event.preventDefault();
      dispatch({ type: 'submit' });
    }
  };
  target.oninput = () => dispatch({ type: 'edit', field: 'target', value: target.value });
  bindHexInput(target, () => state.target.sample);
  $('clear').onclick = () => {
    dispatch({ type: 'clear' });
    target.focus();
  };
  $('seasons').onchange = () => dispatch({ type: 'season', season: form.elements.season.value });
  $('amounts').oninput = event => {
    const field = jars.findIndex(jar => jar.input === event.target);
    if (field >= 0) dispatch({ type: 'edit', field, value: event.target.value });
  };
  $('steps').onchange = () => dispatch({
    type: 'check', checked: Array.from($('steps').querySelectorAll('input'), box => box.checked),
  });
  for (const type of ['halve', 'reset', 'example']) $(type).onclick = () => dispatch({ type });
  const restore = () => dispatch({ type: 'open', saved: readHash() });
  window.addEventListener('hashchange', restore);
  restore();
})();
