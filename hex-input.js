function bindHexInput(input, isSample) {
  'use strict';
  const doc = input.ownerDocument;
  const view = doc.defaultView;
  const desktop = view.matchMedia('(pointer: fine)');
  let mode = 'blurred';
  let pointer = null;
  let relock;

  // Only the guard between hardware keystrokes is read-only. Selection
  // ends on pointerup, an edit ends on input (or a no-op timeout), and
  // Escape keeps native input until blur, even across mouse clicks.
  function setMode(next) {
    if (mode === 'editing') clearTimeout(relock);
    mode = next;
    input.readOnly = mode === 'guarded';
    if (mode === 'editing') relock = setTimeout(() => setMode('guarded'), 0);
  }

  input.addEventListener('focus', event => {
    // Chromium reports null device capabilities for scripted focus, even
    // when another control was focused. Keep that focus editable for fill.
    // Browsers without this property still use the Tab/relatedTarget check.
    const tab = desktop.matches && event.relatedTarget && event.sourceCapabilities !== null;
    setMode(pointer?.mode ?? (tab ? 'guarded' : 'native'));
    if (isSample()) {
      input.select();
      if (pointer) pointer.selectedSample = true;
    }
  });
  input.addEventListener('input', () => {
    if (mode === 'editing') setMode('guarded');
  });
  input.addEventListener('blur', () => {
    if (pointer?.target === input) pointer = null;
    setMode('blurred');
  });

  // The label and clear button can focus the input too. Keep it editable
  // through the click so the browser can place the caret or extend a selection.
  input.form.addEventListener('pointerdown', event => {
    pointer = { id: event.pointerId, target: event.target, mode: event.pointerType === 'mouse' ? 'selecting' : 'native' };
    if (event.target === input && mode !== 'blurred' && mode !== 'escaped') setMode(pointer.mode);
  });
  function endSelection(event) {
    const start = pointer;
    if (!start || event.pointerId !== start.id) return;
    setTimeout(() => {
      if (pointer !== start) return;
      pointer = null;
      // WebKit can collapse the first click's selection after the focus event.
      if (start.selectedSample && isSample() && doc.activeElement === input &&
          input.selectionStart === input.selectionEnd) input.select();
      if (mode === 'selecting') setMode('guarded');
    }, 0);
  }
  view.addEventListener('pointerup', endSelection, true);
  view.addEventListener('pointercancel', endSelection, true);

  function insert(text) {
    input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  input.addEventListener('paste', event => {
    // Some paste commands (e.g. the Edit menu) have no preceding keydown.
    if (mode !== 'guarded' || !event.clipboardData) return;
    const text = event.clipboardData.getData('text/plain');
    if (text) {
      event.preventDefault();
      insert(text);
    }
  });

  input.addEventListener('keydown', event => {
    if (mode === 'blurred' || mode === 'native' || mode === 'escaped' ||
        event.isComposing || event.defaultPrevented) return;
    const { key = '', code, ctrlKey, metaKey, altKey } = event;
    if (key === 'Escape') {
      setMode('escaped');
      return;
    }
    // Prefer the character for non-QWERTY layouts. A non-Latin input source
    // may only identify the physical key, even without a composition session.
    const unmapped = !key || key === 'Process' || key === 'Unidentified' || /^[^\x00-\x7f]$/u.test(key);
    if (unmapped && !ctrlKey && !metaKey && !altKey && /^(Key[A-F]|Digit[0-9]|Numpad[0-9])$/.test(code)) {
      event.preventDefault();
      insert(event.shiftKey && code === 'Digit3' ? '#' : code.slice(-1));
      return;
    }
    // WebKit needs an editable field for caret movement as well as typing.
    if (key.length === 1 || key.startsWith('Arrow') ||
        ['Home', 'End', 'Backspace', 'Delete', 'Insert', 'Enter'].includes(key)) {
      if (mode !== 'selecting') setMode('editing');
    }
  });
}

if (typeof module === 'object' && module.exports) module.exports = bindHexInput;
