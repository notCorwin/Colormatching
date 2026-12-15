'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ColorMatching = require('../solver.js');
const Adjust = require('../adjust.js');
const script = new vm.Script(['../adjust-session.js', '../adjust-page.js']
  .map(name => fs.readFileSync(require.resolve(name), 'utf8')).join('\n'));

// Exercise the page handlers with real bowl calculations. Run the delayed
// recommendation only when requested, so edits can also interrupt it.
function page({ Worker, recommend = Adjust.recommend } = {}) {
  function element(tag) {
    const classes = new Set();
    return Object.assign(new EventTarget(), {
      tag, value: '', children: [], classes,
      classList: {
        add: name => classes.add(name), remove: name => classes.delete(name),
        toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
      },
      style: { setProperty() {} }, attributes: {},
      setAttribute(key, value) { this.attributes[key] = String(value); },
      removeAttribute(key) { delete this.attributes[key]; },
      focus() { document.activeElement = this; }, select() { this.selected = true; },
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
  document.querySelectorAll = () => [{ textContent: '' }];
  const season = { value: 'all' };
  $('entry').elements = { season };
  let link;
  const PageUtils = { seasons() {}, swatch() {}, readHash: () => link };
  const window = Object.assign(new EventTarget(), {
    Adjust: { ...Adjust, recommend }, ColorMatching, PageUtils, Worker,
  });
  let pending;
  script.runInNewContext({
    document, window, ColorMatching, bindHexInput() {}, Worker, URL, Blob, location: { protocol: 'https:' },
    setTimeout(callback, delay) { return pending = { callback, delay }; },
    clearTimeout(id) { if (pending === id) pending = null; },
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
    calculate() { const run = pending; pending = null; run.callback(); },
    timer: () => pending,
    busy: () => $('result').attributes['aria-busy'],
    submit() { $('entry').onsubmit({ preventDefault() {} }); },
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

function workerPage() {
  const workers = [];
  class Worker {
    constructor() { workers.push(this); }
    messages = [];
    postMessage(args) { this.messages.push(structuredClone(args)); }
    terminate() { this.stopped = true; }
  }
  return { ...page({ Worker }), workers };
}

test('submit accelerates a queued request once and leaves running or checked plans alone', () => {
  const { $, workers, calculate, timer, submit, busy, boxes, undo } = workerPage();
  assert.equal(busy(), 'false');
  $('example').onclick();
  assert.equal(busy(), 'true');
  const initial = timer();
  assert.equal(initial.delay, 120);
  $('entry').onkeydown({ key: 'Enter', target: { type: 'text' }, preventDefault() {} });
  assert.equal(timer().delay, 0);
  initial.callback();
  assert.equal(workers.length, 0);
  calculate();
  const [worker] = workers;
  assert.equal(worker.messages.length, 1);
  assert.equal($('summary').textContent, '正在计算…');
  submit();
  assert.equal(timer(), null);
  assert.equal(worker.stopped, undefined);
  worker.onmessage({ data: Adjust.recommend(...worker.messages[0]) });
  assert.equal(busy(), 'false');
  assert.equal(worker.onmessage, null);
  const first = boxes()[0];
  first.checked = true;
  $('steps').onchange();
  submit();
  assert.equal(boxes()[0], first);
  assert.equal(first.checked, true);
  undo();
  assert.equal(boxes()[0], first);
  assert.equal(first.checked, false);
  assert.equal(timer(), null);
});

test('undo to a finished plan stops the interrupted worker even though both paths end in a ready result', () => {
  const { $, workers, calculate, add, undo, busy, boxes, pending, document } = workerPage();
  $('example').onclick();
  calculate();
  const [first] = workers;
  first.onmessage({ data: Adjust.recommend(...first.messages[0]) });
  const summary = $('summary').textContent;
  boxes()[0].checked = true;
  $('steps').onchange();
  add(7).onclick();
  calculate();
  assert.equal(workers.length, 1);
  assert.equal(first.messages.length, 2);
  const lateReply = first.onmessage;
  const lateError = first.onerror;
  undo();
  assert.ok(first.stopped);
  assert.equal(first.onmessage, null);
  assert.equal(first.onerror, null);
  assert.equal(busy(), 'false');
  assert.equal(pending(), false);
  assert.equal($('summary').textContent, summary);
  assert.ok(boxes()[0].checked);
  add(7).onclick();
  calculate();
  const second = workers[1];
  lateReply({ data: {} });
  lateError(new Event('error'));
  assert.equal(busy(), 'true');
  assert.equal(second.stopped, undefined);
  second.onmessage({ data: Adjust.recommend(...second.messages[0]) });
  assert.equal(busy(), 'false');
  assert.equal(document.title, '#DEB1AC · 继续调色');
  assert.match($('summary').textContent, /加入 3 滴/);
});

test('validation and hash navigation cancel outstanding work and clear stale results', () => {
  const { $, workers, calculate, edit, busy, navigate, pending, submit, input, document } = workerPage();
  $('target').value = '#DE';
  $('target').oninput();
  assert.equal($('prompt').textContent, '色号还差 4 位');
  assert.equal($('error').hidden, true);
  assert.equal(pending(), false);
  submit();
  assert.equal($('target').attributes['aria-invalid'], 'true');
  assert.equal(document.activeElement, $('target'));
  assert.ok($('target').selected);
  $('example').onclick();
  calculate();
  const [first] = workers;
  const reply = first.onmessage;
  edit(0, '.');
  assert.ok(first.stopped);
  assert.equal(busy(), 'false');
  assert.equal($('amount-error').hidden, true);
  assert.match($('summary').textContent, /核对/);
  assert.equal($('target').attributes['aria-invalid'], undefined);
  submit();
  assert.equal(input(0).attributes['aria-invalid'], 'true');
  assert.equal(document.activeElement, input(0));
  edit(0, '');
  assert.equal(input(0).attributes['aria-invalid'], undefined);
  calculate();
  navigate({ value: '5AA17D', season: 'winter' });
  assert.ok(workers[1].stopped);
  assert.ok($('undo').disabled);
  assert.ok(pending());
  navigate(null);
  reply({ data: {} });
  assert.equal(pending(), false);
  assert.equal(busy(), 'false');
  assert.equal($('placeholder').hidden, false);
  assert.equal($('copy-plan').hidden, true);
  assert.equal($('estimate').hidden, true);
  assert.equal($('summary').textContent, '');
});

test('worker transport errors retry the same input locally and retire the broken worker', () => {
  for (const error of ['error', 'messageerror', 'postMessage']) {
    let created = 0, stopped = 0, worker;
    class Worker {
      constructor() { created++; worker = this; }
      postMessage(args) {
        this.args = structuredClone(args);
        if (error === 'postMessage') throw new Error('send failed');
      }
      terminate() { stopped++; }
    }
    const requests = [];
    const { $, calculate, busy, add, submit } = page({ Worker, recommend(...args) {
      requests.push(structuredClone(args));
      throw new Error('local calculation failed');
    } });
    $('example').onclick();
    $('halve').onclick();
    calculate();
    if (error !== 'postMessage') worker['on' + error](new Event(error));
    assert.deepEqual(requests, [worker.args]);
    assert.equal(requests[0][4], 1);
    assert.equal(stopped, 1);
    assert.equal(busy(), 'false');
    assert.equal($('summary').textContent, 'local calculation failed');
    submit();
    calculate();
    assert.deepEqual(requests[1], requests[0]);
    add(7).onclick();
    calculate();
    assert.equal(created, 1);
    assert.equal(requests.length, 3);
    assert.equal(requests[2][4], 0);
  }
});
