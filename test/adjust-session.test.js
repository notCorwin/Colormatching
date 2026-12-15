'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { transition } = require('../adjust-session.js');

const open = saved => transition(undefined, { type: 'open', saved });
const edit = (state, field, value) => transition(state, { type: 'edit', field, value });
const undo = state => transition(state, { type: 'undo' });
const halve = state => transition(state, { type: 'halve' });
const start = state => transition(state, { type: 'start', request: state.result });

test('each calculation belongs to one request, even after undo to identical input', () => {
  const queued = transition(open(), { type: 'example' });
  const running = start(queued);
  const restored = undo(edit(running, 0, '1'));
  assert.equal(restored.result.phase, 'waiting');
  assert.notEqual(restored.result, queued.result);
  assert.equal(transition(restored, { type: 'start', request: queued.result }), restored);
  const fresh = start(restored);
  for (const type of ['start', 'success', 'failure']) {
    assert.equal(transition(fresh, { type, request: running.result }), fresh);
  }
  const failed = transition(fresh, { type: 'failure', request: fresh.result, message: 'failed' });
  assert.equal(failed.result.phase, 'failed');
  assert.equal(transition(failed, { type: 'success', request: fresh.result }), failed);
  assert.equal(transition(failed, { type: 'submit' }).result.delay, 0);
});

test('editing one halved jar preserves the other intervals and can be reversed exactly', () => {
  let state = open();
  for (const i of [1, 2, 4]) state = edit(state, i, '0.13');
  const before = structuredClone(state);
  const twice = halve(halve(state));
  assert.deepEqual(state, before);
  assert.equal(twice.bowl.halvings, 2);
  assert.equal(twice.bowl.values[1], '0.13');
  assert.equal(twice.bowl.fields[1].text, '1/32');
  assert.equal(twice.bowl.start.high[1], .135 / 4);
  const changed = edit(twice, 1, '0.000');
  assert.equal(changed.bowl.halvings, 0);
  assert.equal(changed.bowl.start.high[1], 0);
  assert.equal(changed.bowl.start.high[2], .135 / 4);
  assert.deepEqual(edit(changed, 1, '1/32'), twice);
  const next = transition(twice, { type: 'open', saved: { value: 'DEB1AC', season: 'spring' } });
  assert.deepEqual(next.bowl, twice.bowl);
  assert.equal(next.history.length, 0);
  assert.equal(halve(next).bowl.start.high[1], .135 / 8);
});

test('returning to the original target text restores the palette, example and progress in a single edit', () => {
  const running = start(transition(open(), { type: 'example' }));
  const ready = transition(running, { type: 'success', request: running.result, plan: {} });
  const checked = transition(ready, { type: 'check', checked: [true, false] });
  assert.equal(transition(checked, { type: 'check', checked: [true, false] }), checked);
  const pasted = edit(checked, 'target', '{"season":"winter","rgb":[0.4,0.3,0.2]}');
  assert.equal(pasted.target.season, 'winter');
  assert.equal(pasted.target.fixed, true);
  assert.equal(transition(pasted, { type: 'season', season: 'all' }), pasted);
  const partial = edit(pasted, 'target', '#DE');
  assert.equal(partial.result.phase, 'incomplete');
  assert.equal(partial.target.missing, 4);
  assert.deepEqual(edit(partial, 'target', '#DEB1AC'), checked);
  assert.deepEqual(undo(checked), ready);
});

test('only overfilled bowls can be repaired by halving erroneous entries', () => {
  const empty = open({ value: 'DEB1AC', season: 'all' });
  const add = state => transition(state, { type: 'add', index: 1 });
  assert.equal(halve(empty), empty);
  const invalid = edit(empty, 0, '1/');
  assert.equal(invalid.bowl.kind, 'invalid');
  assert.equal(invalid.result.phase, 'blocked');
  assert.equal(halve(invalid), invalid);
  assert.equal(add(invalid), invalid);
  const full = edit(empty, 0, '9');
  assert.equal(add(full), full);
  const overfilled = edit(full, 1, '3');
  assert.equal(overfilled.bowl.kind, 'overfilled');
  assert.equal(overfilled.result.phase, 'blocked');
  assert.equal(add(overfilled), overfilled);
  const repaired = halve(overfilled);
  assert.equal(repaired.result.phase, 'waiting');
  assert.equal(repaired.bowl.fields[0].text, '4.5');
  assert.equal(repaired.bowl.fields[1].text, '1.5');
  assert.equal(undo(repaired).bowl, overfilled.bowl);
  let impossible = empty;
  for (let i = 0; i < 9; i++) impossible = edit(impossible, i, '.88');
  assert.equal(impossible.bowl.kind, 'incompatible');
  assert.equal(impossible.result.phase, 'blocked');
  assert.equal(add(impossible), impossible);
});

test('history counts edit groups and retains the last 100 changes', () => {
  let state = open();
  for (let i = 0; i < 105; i++) {
    state = edit(state, 0, '0.');
    state = edit(state, 0, '0.' + String(i).padStart(3, '0'));
    state = transition(state, { type: 'endEdit' });
  }
  assert.equal(state.history.length, 100);
  for (let i = 0; i < 100; i++) state = undo(state);
  assert.equal(state.bowl.fields[0].text, '0.004');
  assert.equal(undo(state), state);
});
