(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const { generate, format, amounts, palettes } = window.Recipes;
  const { bookmarklet } = window.ColorMatching;
  const form = $('entry');
  const input = $('target');
  const book = $('bookmark-link');
  const examples = { all: '#5AA17D', spring: '#EB675F', summer: '#AAAB9E', autumn: '#AA542B', winter: '#4359A3' };
  let current;
  let sample = true;

  for (const [value, palette] of Object.entries(palettes)) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'season';
    radio.value = value;
    radio.checked = value === 'all';
    label.append(radio, palette.label);
    $('seasons').append(label);
  }

  function paintGrid(counts) {
    const { names, colors } = current.palette;
    const slots = counts.map((n, i) => {
      const item = document.createElement('div');
      item.setAttribute('role', 'listitem');
      item.className = n ? 'paint active' : 'paint';
      item.style.setProperty('--paint', colors[i]);
      item.setAttribute('aria-label', '第 ' + (i + 1) + ' 罐，' + names[i] + '，' + n + ' 滴');
      const disc = document.createElement('div');
      disc.className = 'disc';
      if (n) {
        const amount = document.createElement('b');
        amount.textContent = '×' + n;
        disc.append(amount);
      }
      item.append(disc, names[i]);
      return item;
    });
    $('paints').replaceChildren(...slots);
  }

  function showSteps() {
    const plan = current;
    const steps = $('steps');
    steps.replaceChildren();
    function makeStep(number, text, hint, counts) {
      const line = document.createElement(counts ? 'button' : 'div');
      line.className = 'step';
      const index = document.createElement('b');
      index.textContent = number;
      const details = document.createElement('span');
      details.textContent = text;
      if (hint) {
        const note = document.createElement('small');
        note.textContent = hint;
        details.append(note);
      }
      line.append(index, details);
      if (counts) {
        line.type = 'button';
        line.setAttribute('aria-pressed', number === 1);
        line.setAttribute('aria-controls', 'paints');
        line.onclick = () => {
          for (const step of steps.children) step.setAttribute('aria-pressed', step === line);
          paintGrid(counts);
        };
      }
      steps.append(line);
    }
    if (plan.halve) {
      makeStep(1, '先加 ' + amounts(plan, plan.before), '搅匀后点「倒掉一半」，等动画结束。', plan.before);
      makeStep(2, '再加 ' + amounts(plan, plan.after), '再次搅匀，点「完成」。', plan.after);
    } else {
      makeStep(1, amounts(plan, plan.after));
      makeStep(2, '等颜料落下，搅匀后点「完成」。');
    }
    paintGrid(plan.halve ? plan.before : plan.after);
  }

  function resetResult() {
    current = null;
    input.removeAttribute('aria-invalid');
    $('error').textContent = '';
    $('error').hidden = $('score').hidden = $('copy-plan').hidden = $('notice').hidden = $('recipe').hidden = true;
    $('placeholder').hidden = false;
    $('summary').textContent = '';
    $('hex').textContent = '—';
    $('target-label').textContent = '目标色';
    $('source').hidden = true;
    $('swatch').style.backgroundColor = '#e5e9e2';
    $('swatch').style.color = '#27372c';
    document.title = '满分配方 · Colormatching';
  }

  function render(plan) {
    current = plan;
    form.elements.season.value = plan.season;
    $('placeholder').hidden = true;
    $('source').hidden = false;
    $('source').textContent = sample ? '示例' : plan.precise ? '精确数据' : '色号';
    $('hex').textContent = plan.hex;
    $('target-label').textContent = plan.palette.label + ' · 目标色';
    $('swatch').style.backgroundColor = plan.hex;
    const [r, g, b] = plan.hex.slice(1).match(/../g).map(c => parseInt(c, 16) / 255)
      .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    $('swatch').style.color = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff';
    document.title = plan.hex + ' · 满分配方';
    $('score').hidden = false;
    $('score').classList.toggle('uncertain', !plan.guaranteed);
    if (!plan.guaranteed) {
      $('score').textContent = '需要精确数据';
      $('notice').hidden = false;
      $('summary').textContent = '这个色号对应多个目标，仅凭色号无法保证满分。';
      return;
    }
    $('score').innerHTML = '<svg class="icon" aria-hidden="true"><use href="#check"/></svg>100%';
    $('summary').textContent = '共 ' + plan.taps + ' 滴 · ' +
      (plan.halve ? '中途倒掉一半，点选步骤查看用量' : '无需减半，按下图加料即可');
    if (plan.mixedHex !== plan.hex) {
      $('summary').textContent += '。成品为 ' + plan.mixedHex + '，对所有同色号目标都能拿满分。';
    }
    $('copy-plan').hidden = $('recipe').hidden = false;
    showSteps();
  }

  function submit(remember = true) {
    resetResult();
    try {
      const plan = generate(input.value, form.elements.season.value);
      render(plan);
      if (!sample && remember) {
        const value = plan.precise ? JSON.stringify(plan.rgb) : plan.hex.slice(1);
        const hash = '#' + plan.season + '/' + encodeURIComponent(value);
        if (hash !== location.hash) history.pushState(null, '', hash);
      }
    } catch (e) {
      $('error').textContent = e.message;
      $('error').hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      input.select();
    }
  }

  function restore() {
    const parts = location.hash.slice(1).split('/');
    sample = parts.length !== 2 || !Object.hasOwn(palettes, parts[0]);
    form.elements.season.value = sample ? 'all' : parts[0];
    try { input.value = sample ? examples.all : decodeURIComponent(parts[1]); }
    catch { input.value = parts[1]; }
    $('clear').hidden = !input.value;
    submit(false);
  }

  window.addEventListener('popstate', restore);
  form.onsubmit = event => {
    event.preventDefault();
    submit();
    if (current && matchMedia('(max-width: 760px)').matches) {
      input.blur();
      $('result-heading').scrollIntoView({ block: 'start' });
    }
  };
  input.oninput = () => { sample = false; resetResult(); $('clear').hidden = !input.value; };
  input.onfocus = () => { if (sample) input.select(); };
  $('seasons').onchange = () => {
    if (sample) input.value = examples[form.elements.season.value];
    if (input.value.trim()) submit();
  };
  $('clear').onclick = () => {
    input.value = '';
    input.oninput();
    input.focus();
  };
  $('example').onclick = () => {
    form.elements.season.value = 'all';
    input.value = '#DEB1AC';
    $('clear').hidden = false;
    sample = true;
    submit();
  };

  const guide = $('guide');
  function showGuide(data) {
    guide.showModal();
    guide.scrollTop = data ? guide.scrollHeight : 0;
  }
  for (const button of document.querySelectorAll('.guide-link')) {
    button.onclick = () => showGuide(button.dataset.section === 'data');
  }
  for (const close of document.querySelectorAll('dialog .close')) {
    close.onclick = () => close.closest('dialog').close();
  }
  book.href = bookmarklet;
  book.onclick = event => { event.preventDefault(); showGuide(false); };

  let timer;
  async function copy(value, success) {
    try {
      await navigator.clipboard.writeText(value);
      const toast = $('toast');
      (guide.open ? guide : document.body).append(toast);
      toast.textContent = success;
      clearTimeout(timer);
      timer = setTimeout(() => { toast.textContent = ''; }, 2600);
    } catch {
      const dialog = $('manual');
      const text = dialog.querySelector('textarea');
      text.value = value;
      dialog.showModal();
      text.focus();
      text.select();
    }
  }
  $('copy-plan').onclick = () => copy(format(current), '配方已复制');
  $('copy-link').onclick = $('guide-copy').onclick = () => copy(bookmarklet, '已复制，请粘贴到新书签的网址栏');
  $('inline-command').textContent = $('command').textContent;
  $('inline-copy').onclick = $('copy-command').onclick = () => copy($('command').textContent, '读取命令已复制');
  restore();
})();
