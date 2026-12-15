(() => {
  'use strict';
  const $ = id => document.getElementById(id);

  function seasons() {
    for (const [value, palette] of Object.entries(Recipes.palettes)) {
      const label = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'season';
      radio.value = value;
      radio.checked = value === 'all';
      label.append(radio, palette.label);
      $('seasons').append(label);
    }
  }

  function swatch(element, hex) {
    element.style.backgroundColor = hex || '';
    if (!hex) {
      element.style.color = '';
      return;
    }
    const [r, g, b] = ColorMatching.targetRGB(hex)
      .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    element.style.color = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff';
  }

  // Carry only the selected palette and colour across pages, never a
  // pasted game record or the user's current bowl.
  function targetHash({ season, target, hex }) {
    const value = Array.isArray(target) ? JSON.stringify(target) : hex.slice(1);
    return '#' + season + '/' + encodeURIComponent(value);
  }

  function readHash() {
    const parts = location.hash.slice(1).split('/');
    if (parts.length !== 2 || !Object.hasOwn(Recipes.palettes, parts[0])) return null;
    let value;
    try { value = decodeURIComponent(parts[1]); }
    catch { value = parts[1]; }
    return { season: parts[0], value };
  }

  let timer;
  async function copy(value, success) {
    try {
      await navigator.clipboard.writeText(value);
      const toast = $('toast');
      (document.querySelector('dialog[open]') || document.body).append(toast);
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

  for (const close of document.querySelectorAll('dialog .close')) {
    close.onclick = () => close.closest('dialog').close();
  }
  window.PageUtils = { seasons, swatch, targetHash, readHash, copy };
})();
