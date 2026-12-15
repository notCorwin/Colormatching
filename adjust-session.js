// The page owns the DOM, timers and workers. A session contains only data.
(() => {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const { palettes, parseTarget } = node ? require('./solver.js') : window.ColorMatching;
  const { resolveBowl, formatAmount, addDrop, addBlockReason } = node ? require('./adjust.js') : window.Adjust;
  const HISTORY_LIMIT = 100;

  function readTarget(text, season, sample = false) {
    try {
      const parsed = parseTarget(text, season);
      return { kind: 'valid', text, sample, season: parsed.season, fixed: parsed.fixedSeason, hex: parsed.hex };
    } catch (error) {
      const partial = text.trim().match(/^#?([0-9a-f]{0,5})$/i);
      return { kind: partial ? 'partial' : 'invalid', text, season, message: error.message,
        missing: partial && text.trim() ? 6 - partial[1].length : 0 };
    }
  }

  const emptyFields = () => palettes.all.names.map(() => ({ text: '' }));
  const valuesOf = fields => fields.map(field => field.remainder ?? field.text);

  // Consecutive halves share one source. An edit or a tap starts a new
  // source from the current fields, preserving all other jars' intervals.
  function readBowl(fields, season, values = valuesOf(fields), halvings = 0) {
    try {
      const start = resolveBowl(values, palettes[season], 'infer', halvings);
      if (halvings) {
        fields = fields.map((field, i) => field.text.trim()
          ? { text: formatAmount(start.entered[i]), remainder: start.remainders[i] } : field);
      }
      return { kind: start.incompatible ? 'incompatible' : 'valid', fields, values, halvings,
        start, blocked: addBlockReason(start) };
    } catch ({ message, entered, total, slot }) {
      if (entered) return { kind: 'overfilled', fields, message, entered, total };
      return { kind: 'invalid', fields, message, slot };
    }
  }

  // Validation messages name the jar in the selected palette.
  function forPalette(bowl, season) {
    return readBowl(bowl?.fields ?? emptyFields(), season, bowl?.values, bowl?.halvings);
  }

  // The buttons and the transitions use the same rules. Manual halving
  // can also repair an overfilled bowl when every jar parsed correctly.
  const canAdd = bowl => bowl.kind === 'valid' && !bowl.blocked;
  function canHalve(bowl) {
    if (bowl.kind === 'overfilled') return true;
    if (bowl.kind === 'invalid') return false;
    return bowl.start.maxTotal > 0;
  }

  function resultFor(target, bowl, submit = false) {
    if (target.kind !== 'valid') return { phase: 'incomplete', submit };
    if (bowl.kind !== 'valid') return { phase: 'blocked', submit };
    return { phase: 'waiting', delay: submit ? 0 : 120 };
  }

  function open(saved, previous) {
    const target = readTarget(saved?.value ?? '', saved?.season ?? 'all');
    const bowl = forPalette(previous, target.season);
    return { target, bowl, result: resultFor(target, bowl), history: [], editing: null };
  }

  // Only completed plans can be restored. A pending calculation gets a
  // fresh request on undo, so even a late reply for identical input is stale.
  function remember({ target, bowl, result, history }) {
    const snapshot = { target, bowl, result: result.phase === 'ready' ? result : null };
    return [...history, snapshot].slice(-HISTORY_LIMIT);
  }

  function undo(state) {
    const previous = state.history.at(-1);
    if (!previous) return state;
    const { target, bowl, result } = previous;
    return { target, bowl, result: result ?? resultFor(target, bowl),
      history: state.history.slice(0, -1), editing: null };
  }

  function replace(state, target, bowl, editing = null) {
    const continuing = editing !== null && editing === state.editing;
    return { target, bowl, result: resultFor(target, bowl), editing,
      history: continuing ? state.history : remember(state) };
  }

  function changeTarget(state, target, editing = null) {
    const bowl = target.season === state.target.season ? state.bowl : forPalette(state.bowl, target.season);
    return replace(state, target, bowl, editing);
  }

  function changeJar(state, index, field, editing = null) {
    const fields = state.bowl.fields.slice();
    fields[index] = field;
    return replace(state, state.target, readBowl(fields, state.target.season), editing);
  }

  const fieldText = (state, field) => field === 'target' ? state.target.text : state.bowl.fields[field].text;

  function edit(state, field, value) {
    if (fieldText(state, field) === value) return state;
    // Editing back to the original text restores hidden precision, a
    // data-selected palette and any checked steps as one operation.
    if (state.editing === field && fieldText(state.history.at(-1), field) === value) return undo(state);
    if (field === 'target') {
      return changeTarget(state, readTarget(value, state.target.season), field);
    }
    return changeJar(state, field, { text: value }, field);
  }

  function transition(state, event) {
    if (event.type === 'open') return open(event.saved, state?.bowl);
    const { target, bowl, result } = state;
    switch (event.type) {
      case 'edit':
        return edit(state, event.field, event.value);
      case 'endEdit':
        return state.editing === null ? state : { ...state, editing: null };
      case 'clear':
        return target.text ? replace(state, readTarget('', target.season), bowl) : state;
      case 'season':
        if (target.fixed || target.season === event.season) return state;
        return changeTarget(state, readTarget(target.text, event.season, target.sample));
      case 'add': {
        if (!canAdd(bowl)) return state;
        const next = addDrop(valuesOf(bowl.fields), palettes[target.season], event.index);
        return changeJar(state, event.index, next);
      }
      case 'halve': {
        if (!canHalve(bowl)) return state;
        if (bowl.kind === 'overfilled') {
          const fields = bowl.fields.map((field, i) => field.text.trim()
            ? { text: formatAmount(bowl.entered[i] / 2) } : field);
          return replace(state, target, readBowl(fields, target.season));
        }
        return replace(state, target, readBowl(bowl.fields, target.season, bowl.values, bowl.halvings + 1));
      }
      case 'reset':
        if (bowl.fields.every(field => !field.text)) return state;
        return replace(state, target, readBowl(emptyFields(), target.season));
      case 'example': {
        const example = readTarget('#DEB1AC', 'all', true);
        const fields = emptyFields();
        for (const i of [1, 2, 4]) fields[i].text = '0.5';
        if (target.text === example.text && target.season === example.season &&
            bowl.fields.every((field, i) => !field.remainder && field.text === fields[i].text)) {
          return target.sample ? state : { ...state, target: example };
        }
        return replace(state, example, readBowl(fields, example.season));
      }
      case 'undo':
        return undo(state);
      case 'check':
        if (result.phase !== 'ready' || event.checked.every((value, i) => value === !!result.checked[i])) return state;
        return { ...state, history: remember(state), editing: null, result: { ...result, checked: event.checked } };
      case 'submit':
        return { ...state, editing: null, result: result.phase === 'ready' || result.phase === 'running'
          ? result : resultFor(target, bowl, true) };
      case 'start':
        if (event.request !== result || result.phase !== 'waiting') return state;
        return { ...state, result: { phase: 'running' } };
      case 'success':
        if (event.request !== result || result.phase !== 'running') return state;
        return { ...state, result: { phase: 'ready', plan: event.plan, checked: [] } };
      case 'failure':
        if (event.request !== result || result.phase !== 'running') return state;
        return { ...state, result: { phase: 'failed', message: event.message } };
      default:
        throw new Error('Unknown adjustment event: ' + event.type);
    }
  }

  const api = { transition, canAdd, canHalve };
  if (node) module.exports = api;
  else window.AdjustSession = api;
})();
