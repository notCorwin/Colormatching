function bindHexInput(input, isSample) {
  'use strict';
  const doc = input.ownerDocument;
  const view = doc.defaultView;
  const desktop = view.matchMedia('(pointer: fine)');
  let direct = false;
  let pointer = null;
  let nativeUntilBlur = false;

  // Keep the field out of the IME between hardware keystrokes, but let the
  // browser perform each edit so that selection, paste and undo stay native.
  function sync() {
    input.readOnly = direct && !nativeUntilBlur && !pointer && doc.activeElement === input;
  }
  input.addEventListener('focus', event => {
    // Chromium reports null device capabilities for scripted focus, even
    // when another control was focused. Keep that focus editable for fill.
    // Browsers without this property still use the Tab/relatedTarget check.
    direct = pointer ? pointer.mouse :
      desktop.matches && !!event.relatedTarget && event.sourceCapabilities !== null;
    if (isSample()) {
      input.select();
      if (pointer) pointer.selectedSample = true;
    }
    sync();
  });
  input.addEventListener('input', sync);
  input.addEventListener('blur', () => {
    input.readOnly = false;
    nativeUntilBlur = false;
    direct = false;
  });

  // The label and clear button can focus the input too. Keep it editable
  // through the click so the browser can place the caret or extend a selection.
  input.form.addEventListener('pointerdown', event => {
    pointer = { id: event.pointerId, mouse: event.pointerType === 'mouse' };
    if (event.target !== input) return;
    direct = pointer.mouse;
    input.readOnly = false;
  });
  function endSelection(event) {
    const start = pointer;
    if (event.pointerId !== start?.id) return;
    setTimeout(() => {
      if (pointer !== start) return;
      pointer = null;
      // WebKit can collapse the first click's selection after the focus event.
      if (start.selectedSample && isSample() && doc.activeElement === input &&
          input.selectionStart === input.selectionEnd) input.select();
      sync();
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
    if (!input.readOnly || !event.clipboardData) return;
    const text = event.clipboardData.getData('text/plain');
    if (text) {
      event.preventDefault();
      insert(text);
    }
  });

  input.addEventListener('keydown', event => {
    if (!direct || nativeUntilBlur || event.isComposing || event.defaultPrevented) return;
    const { key, code, ctrlKey, metaKey, altKey } = event;
    if (key === 'Escape') {
      nativeUntilBlur = true;
      sync();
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
      input.readOnly = false;
      // An edit emits input synchronously. Restore the guard even for a no-op.
      setTimeout(sync, 0);
    }
  });
}

if (typeof module === 'object' && module.exports) module.exports = bindHexInput;
