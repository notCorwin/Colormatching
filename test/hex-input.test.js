'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: nextTask } = require('node:timers/promises');
const bindHexInput = require('../hex-input.js');

function field() {
  const view = new EventTarget();
  view.matchMedia = () => ({ matches: true });
  const doc = { defaultView: view };
  const input = Object.assign(new EventTarget(), {
    ownerDocument: doc, form: new EventTarget(), value: '#5AA17D', readOnly: false,
    select() { this.selectionStart = 0; this.selectionEnd = this.value.length; },
    setRangeText(text, start, end) {
      this.value = this.value.slice(0, start) + text + this.value.slice(end);
      this.selectionStart = this.selectionEnd = start + text.length;
    },
  });
  let sample = true;
  input.addEventListener('input', () => { sample = false; });
  bindHexInput(input, () => sample);
  function send(type, data = {}, target = input) {
    const event = Object.assign(new Event(type, { cancelable: true }), data);
    if (type === 'focus') doc.activeElement = input;
    if (type === 'blur') doc.activeElement = null;
    if (type === 'pointerdown') {
      // The form sees the original target of a bubbling pointer event.
      Object.defineProperty(event, 'target', { value: target });
      input.form.dispatchEvent(event);
    } else if (type === 'pointerup' || type === 'pointercancel') view.dispatchEvent(event);
    else input.dispatchEvent(event);
    return event;
  }
  async function click(pointerType = 'mouse', start = 3, end = start) {
    send('pointerdown', { pointerType, pointerId: 1 });
    if (!doc.activeElement) send('focus');
    input.selectionStart = start;
    input.selectionEnd = end;
    send('pointerup', { pointerId: 1 });
    await nextTask();
  }
  return { input, send, click };
}

test('first click replaces the example, subsequent clicks and drags preserve the selection', async () => {
  const { input, click } = field();
  await click();
  assert.equal(input.readOnly, true);
  assert.deepEqual([input.selectionStart, input.selectionEnd], [0, 7]);
  await click('mouse', 2);
  assert.deepEqual([input.selectionStart, input.selectionEnd], [2, 2]);
  await click('mouse', 2, 5);
  assert.deepEqual([input.selectionStart, input.selectionEnd], [2, 5]);
});

test('native edits and shortcuts temporarily unlock the field, including no-op edits', async () => {
  const { input, send } = field();
  send('focus', { relatedTarget: input.form });
  for (const key of ['b', 'Backspace', 'Delete', 'Enter', 'ArrowLeft', 'Home', 'End']) {
    assert.equal(send('keydown', { key }).defaultPrevented, false);
    assert.equal(input.readOnly, false);
    send('input');
    assert.equal(input.readOnly, true);
  }
  assert.equal(send('keydown', { key: 'v', metaKey: true }).defaultPrevented, false);
  await nextTask();
  assert.equal(input.readOnly, true);
});

test('scripted focus from another control allows fill while Tab still guards the field', () => {
  const { input, send } = field();
  send('focus', { relatedTarget: input.form, sourceCapabilities: null });
  assert.equal(input.readOnly, false);
  send('blur');
  send('focus', { relatedTarget: input.form, sourceCapabilities: { firesTouchEvents: false } });
  assert.equal(input.readOnly, true);
});

test('physical fallback respects selection, IME composition, shortcuts and numpad navigation', async () => {
  const { input, send, click } = field();
  await click();
  for (const [key, code] of [['ф', 'KeyA'], ['Process', 'KeyB'], ['Unidentified', 'Numpad3']]) {
    assert.equal(send('keydown', { key, code }).defaultPrevented, true);
  }
  assert.equal(input.value, 'AB3');
  await click('mouse', 1, 2);
  send('keydown', { key: 'Process', code: 'Digit4' });
  assert.equal(input.value, 'A43');
  send('keydown', { key: 'ArrowLeft', code: 'Numpad4' });
  send('keydown', { key: 'Process', code: 'KeyA', isComposing: true });
  send('keydown', { key: 'ф', code: 'KeyA', ctrlKey: true });
  assert.equal(input.value, 'A43');
});

test('menu paste keeps full task data and fires input', async () => {
  const { input, send, click } = field();
  await click();
  let edits = 0;
  input.addEventListener('input', () => edits++);
  const json = '{"season":"summer","rgb":[0.5,0.7,0.9]}';
  send('paste', { clipboardData: { getData: type => type === 'text/plain' ? json : '' } });
  assert.equal(input.value, json);
  assert.equal(edits, 1);
});

test('touch, pen, standalone fill and Escape retain native input until refocus', async () => {
  const { input, send, click } = field();
  send('focus');
  assert.equal(input.readOnly, false);
  for (const type of ['touch', 'pen']) {
    await click(type);
    assert.equal(input.readOnly, false);
  }
  await click();
  assert.equal(input.readOnly, true);
  send('keydown', { key: 'Escape' });
  await click();
  assert.equal(input.readOnly, false);
  send('blur');
  await click();
  assert.equal(input.readOnly, true);
});

test('an unfinished keyboard edit cannot relock native input after Escape, blur or a device switch', async () => {
  const { input, send } = field();
  for (const end of ['escape', 'blur', 'touch']) {
    send('focus', { relatedTarget: input.form });
    assert.equal(input.readOnly, true);
    send('keydown', { key: 'Delete' });
    assert.equal(input.readOnly, false);
    if (end === 'escape') send('keydown', { key: 'Escape' });
    if (end === 'blur') {
      send('blur');
      send('focus', { relatedTarget: input.form, sourceCapabilities: null });
    }
    if (end === 'touch') {
      send('pointerdown', { pointerId: 1, pointerType: 'touch' });
      send('pointerup', { pointerId: 1 });
    }
    await nextTask();
    assert.equal(input.readOnly, false);
    assert.equal(send('keydown', { key: 'Process', code: 'KeyA' }).defaultPrevented, false);
    send('blur');
  }
});

test('a cancelled or replaced selection only restores the guard for the current mouse gesture', async () => {
  const { input, send } = field();
  send('pointerdown', { pointerType: 'mouse', pointerId: 1 });
  send('focus');
  send('pointerup', { pointerId: 1 });
  send('pointerdown', { pointerType: 'mouse', pointerId: 2 });
  input.selectionStart = input.selectionEnd = 3;
  send('pointercancel', { pointerId: 1 });
  await nextTask();
  assert.equal(input.readOnly, false);
  assert.equal(input.selectionStart, 3);
  send('pointercancel', { pointerId: 2 });
  await nextTask();
  assert.equal(input.readOnly, true);
  send('pointerdown', { pointerType: 'mouse', pointerId: 3 });
  send('pointerup', { pointerId: 3 });
  send('blur');
  send('focus', { relatedTarget: input.form, sourceCapabilities: null });
  await nextTask();
  assert.equal(input.readOnly, false);
});

test('label and clear-button clicks carry the pointer mode through a focus change', async () => {
  const { input, send } = field();
  send('focus');
  for (const pointerType of ['mouse', 'touch']) {
    send('pointerdown', { pointerType, pointerId: 1 }, input.form);
    send('blur');
    send('pointerup', { pointerId: 1 });
    send('focus', { relatedTarget: input.form, sourceCapabilities: null });
    assert.equal(input.readOnly, false);
    await nextTask();
    assert.equal(input.readOnly, pointerType === 'mouse');
  }
});
