'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ColorMatching = require('../solver.js');
const Adjust = require('../adjust.js');
const script = new vm.Script(fs.readFileSync(require.resolve('../adjust-page.js'), 'utf8'));

// Exercise the page handlers with real bowl calculations. Run the delayed
// recommendation only when requested, so edits can also interrupt it.
function page() {
  function element(tag) {
    const classes = new Set();
    return Object.assign(new EventTarget(), {
      tag, value: '', children: [], classes,
      classList: {
        add: name => classes.add(name), remove: name => classes.delete(name),
        toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
      },
      style: { setProperty() {} }, setAttribute() {}, removeAttribute() {}, focus() {},
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      querySelector() { return this.strong ??= {}; },
      querySelectorAll(tag) {
        return this.children.flatMap(child => child.tag === tag ? [child] : child.querySelectorAll?.(tag) ?? []);
      },
    });
  }
  const controls = {};
  const $ = id => controls[id] ??= element(id);
  const document = Object.assign(element('document'), { getElementById: $, createElement: element });
  const season = { value: 'all' };
  $('entry').elements = { season };
  let link;
  const PageUtils = { seasons() {}, swatch() {}, readHash: () => link };
  const window = Object.assign(new EventTarget(), { Adjust, ColorMatching, PageUtils });
  let pending;
  script.runInNewContext({
    document, window, ColorMatching, bindHexInput() {},
    setTimeout(callback) { pending = callback; },
    clearTimeout() { pending = null; },
  });
  const jars = $('amounts').children;
  const add = i => jars[i].children[0];
  const input = i => jars[i].children[1];
  function edit(i, value) {
    input(i).value = value;
    $('amounts').oninput({ target: input(i) });
  }
  return {
    $, add, input, edit, season, document, undo: $('undo').onclick,
    navigate(data) { link = data; window.dispatchEvent(new Event('hashchange')); },
    calculate() { const run = pending; pending = null; run(); },
    pending: () => !!pending,
    amounts: () => jars.map((_, i) => input(i).value),
    boxes: () => $('steps').querySelectorAll('input'),
  };
}

test('undo restores exact taps, capacity and the original text across edits, halves and resets', () => {
  const { $, add, input, edit, undo } = page();
  $('reset').onclick();
  assert.ok($('undo').disabled);
  for (let i = 0; i < 10; i++) add(0).onclick();
  assert.ok(add(1).disabled);
  undo();
  assert.equal(input(0).value, '9');
  edit(0, '9');
  edit(0, '9.');
  edit(0, '9');
  assert.equal(add(1).disabled, false);
  $('halve').onclick();
  $('halve').onclick();
  edit(1, '0');
  edit(1, '0.');
  edit(1, '0.13');
  $('reset').onclick();
  $('reset').onclick();
  undo();
  assert.equal(input(1).value, '0.13');
  undo();
  assert.equal(input(1).value, '');
  assert.equal($('total').textContent, '2.25');
  undo();
  assert.equal($('total').textContent, '4.5');
  undo();
  add(2).onclick();
  assert.equal($('total').textContent, '10');
  for (let i = 0; i < 10; i++) undo();
  assert.ok($('undo').disabled);
  assert.equal($('total').textContent, '0');
});

test('undo preserves rounded amounts, precision overrides and validation across separate edits', () => {
  const { $, add, input, edit, undo, amounts } = page();
  for (const i of [1, 2, 4]) edit(i, '0.13');
  const before = amounts();
  $('halve').onclick();
  add(0).onclick();
  undo();
  assert.equal(input(1).value, '0.0625');
  assert.match($('total').textContent, /约/);
  $('halve').onclick();
  assert.equal(input(1).value, '1/32');
  undo();
  undo();
  assert.deepEqual(amounts(), before);
  $('reset').onclick();
  edit(0, '9');
  $('entry').dispatchEvent(new Event('focusout'));
  edit(0, '9.000');
  assert.equal(add(1).disabled, false);
  edit(1, '2');
  $('halve').onclick();
  assert.equal($('amount-error').hidden, true);
  undo();
  assert.match($('amount-error').textContent, /超过/);
  undo();
  assert.equal(input(0).value, '9.000');
  assert.equal($('amount-error').hidden, true);
  undo();
  assert.equal(input(0).value, '9');
  assert.ok(add(1).disabled);
});

test('undo repaints valid jars and long entries even when the restored bowl contains an error', () => {
  const { $, edit, input, undo } = page();
  edit(0, '0.1234');
  edit(1, '1/');
  $('reset').onclick();
  undo();
  assert.ok($('amounts').children[0].classes.has('active'));
  assert.ok(input(0).classes.has('compact'));
  assert.match($('amount-error').textContent, /份数/);
});

test('Ctrl/Cmd+Z leaves text editing, composition, dialogs and redo to the browser', () => {
  const { $, document, add } = page();
  function press(keys, text = false) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'z', ...keys });
    Object.defineProperty(event, 'target', { value: { matches: () => text } });
    document.dispatchEvent(event);
    return event.defaultPrevented;
  }
  add(0).onclick();
  add(1).onclick();
  assert.equal(press({ ctrlKey: true }, true), false);
  assert.equal(press({ metaKey: true, shiftKey: true }), false);
  assert.equal(press({ ctrlKey: true, isComposing: true }), false);
  $('manual').open = true;
  assert.equal(press({ metaKey: true }), false);
  $('manual').open = false;
  assert.equal($('total').textContent, '2');
  assert.ok(press({ ctrlKey: true }));
  assert.equal($('total').textContent, '1');
  assert.ok(press({ metaKey: true }));
  assert.equal($('total').textContent, '0');
  assert.equal(press({ metaKey: true }), false);
});

test('undo restores an entire example or pasted target at once and starts fresh on navigation', () => {
  const { $, season, edit, input, undo, navigate } = page();
  const data = '{"season":"summer","rgb":[0.33,0.22,0.11]}';
  season.value = 'winter';
  $('seasons').onchange();
  $('target').value = data;
  $('target').oninput();
  edit(2, '1/8');
  $('example').onclick();
  $('example').onclick();
  undo();
  assert.equal(input(2).value, '1/8');
  assert.equal($('target').value, data);
  assert.equal(season.value, 'summer');
  assert.ok($('palette').disabled);
  $('clear').onclick();
  undo();
  assert.equal($('target').value, data);
  undo();
  undo();
  assert.equal(season.value, 'winter');
  assert.equal($('palette').disabled, false);
  navigate({ value: 'DEB1AC', season: 'all' });
  assert.ok($('undo').disabled);
  undo();
  assert.equal($('target').value, 'DEB1AC');
});

test('undo cancels a pending result and restores plan progress and shortcut visibility', () => {
  const { $, add, edit, boxes, undo, calculate, pending } = page();
  $('example').onclick();
  for (const i of [1, 2, 4]) edit(i, '0.13');
  calculate();
  assert.equal($('shortcut').hidden, false);
  boxes()[0].checked = true;
  $('steps').onchange();
  assert.ok($('shortcut').hidden);
  add(7).onclick();
  assert.ok(pending());
  undo();
  assert.equal(pending(), false);
  assert.ok(boxes()[0].checked);
  assert.ok($('shortcut').hidden);
  undo();
  assert.equal(boxes()[0].checked, false);
  assert.equal($('shortcut').hidden, false);
  undo();
  assert.ok(pending());
});
