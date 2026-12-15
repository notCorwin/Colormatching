'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { setImmediate: settle } = require('node:timers/promises');
const build = require('../build.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'colormatching-test-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const read = (dir, name) => fs.readFileSync(path.join(root, String(dir), name), 'utf8');
for (const version of [12, 13]) build(path.join(root, String(version)), version);
build(path.join(root, 'portable'));

test('both publishing modes bundle every dependency and keep their own relative links', () => {
  assert.deepEqual(JSON.parse(read(12, 'version.json')), { version: 12 });
  assert.throws(() => build(root, NaN), /version/);
  assert.throws(() => build(root, 0), /version/);
  const pages = ['index.html', 'adjust.html'];
  const portable = ['Colormatching.html', 'Colormatching-Adjust.html'];
  for (const [dir, names] of [[12, pages], ['portable', portable]]) {
    names.forEach((file, index) => {
      const html = read(dir, file);
      assert.ok(html.includes('href="' + names[1 - index] + '"'));
      assert.doesNotMatch(html, /<script\b[^>]*\bsrc=|<link\b[^>]*stylesheet/);
      assert.match(html, /<style>[\s\S]*:root/);
      for (const [, source] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(source);
      if (dir === 'portable') assert.doesNotMatch(html, /version\.json|data-cm-version/);
      else {
        assert.match(html, /<script data-cm-version="12">/);
        assert.match(html, /version\.json/);
      }
    });
  }
  // Pre-migration documents still reference these files individually.
  for (const name of ['match.user.js', 'adjust-page.js', 'style.css']) {
    assert.equal(read(12, name), fs.readFileSync(path.join(__dirname, '..', name), 'utf8'));
  }
});

test('both adjustment builds contain a self-contained calculator that runs without the DOM', () => {
  for (const html of [read(12, 'adjust.html'), read('portable', 'Colormatching-Adjust.html')]) {
    assert.doesNotMatch(html, /<button[^>]*type="submit"/);
    assert.doesNotMatch(html.match(/<form\b[^>]*id="entry"[\s\S]*?<\/form>/)[0], /type="checkbox"/);
    const scripts = [...html.matchAll(/<script data-solver>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    const worker = vm.createContext({ location: { hostname: '' } });
    vm.runInContext('self = globalThis; self.window = self;\n' + scripts.join('\n'), worker);
    const values = ['', '0.5', '0.5', '', '0.5', '', '', '', ''];
    const { remainder } = worker.Adjust.addDrop(values, worker.Recipes.palettes.all, 7);
    values[7] = structuredClone(remainder);
    const result = worker.Adjust.recommend('DEB1AC', values, 'all', 'infer');
    assert.equal(result.taps, 3);
    assert.equal(result.projected.min, 100);
    const full = worker.Adjust.recommend('5AA17D', ['', '2', '', '', '', '', '4', '4', ''], 'all', 'infer');
    assert.equal(full.steps[0].type, 'halve');
    assert.equal(full.projected.min, 100);
  }
});

// Exercise the updater as shipped, with independent manifest and HTML
// responses so that we can model a CDN serving different releases.
function browser({
  buildNumber = 12, version = 13, page = read(13, 'adjust.html'),
  url = 'https://example.org/tools/adjust.html', hidden = false,
} = {}) {
  const [, current, script] = read(buildNumber, 'adjust.html').match(/<script data-cm-version="(\d+)">([\s\S]*?)<\/script>/);
  const requests = [], visits = [], controls = { a: {}, button: {}, span: {} };
  let notice;
  const window = new EventTarget();
  const location = { href: url, protocol: new URL(url).protocol, replace: dest => visits.push(String(dest)) };
  const history = { replaceState(_, title, dest) { location.href = String(dest); } };
  const document = Object.assign(new EventTarget(), {
    hidden,
    currentScript: { dataset: { cmVersion: current } },
    createElement: () => ({ querySelector: name => controls[name], remove: () => { notice = null; } }),
    querySelector: selector => selector === 'main' ? { after: el => { notice = el; } } : null,
  });
  async function fetch(input, options) {
    requests.push({ url: String(input), cache: options.cache });
    if (input === 'version.json') return { ok: true, json: () => ({ version }) };
    if (page instanceof Error) throw page;
    return { ok: page !== null, text: () => page };
  }
  vm.runInNewContext(script, {
    fetch, location, history, window, document, URL, AbortController, setTimeout, clearTimeout,
  });
  return { document, window, controls, location, requests, visits, get notice() { return notice; } };
}

test('check only on load, including tabs opened in the background', async () => {
  const site = browser({ version: 12, hidden: true });
  await settle();
  assert.deepEqual(site.requests, [{ url: 'version.json', cache: 'no-store' }]);
  site.document.hidden = false;
  site.document.dispatchEvent(new Event('visibilitychange'));
  site.window.dispatchEvent(new Event('online'));
  site.window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  await settle();
  assert.equal(site.requests.length, 1);
  assert.deepEqual(site.visits, []);
});

test('idle updates verify the release and keep the query, page and target fragment', async () => {
  const site = browser({ url: 'https://example.org/tools/adjust.html?x=1#all/DEB1AC' });
  await settle();
  assert.deepEqual(site.requests, [
    { url: 'version.json', cache: 'no-store' },
    { url: 'https://example.org/tools/adjust.html?x=1&cm-update=13', cache: 'reload' },
  ]);
  assert.deepEqual(site.visits, ['https://example.org/tools/adjust.html?x=1&cm-update=13#all/DEB1AC']);
  assert.equal(site.notice, undefined);
  const updated = browser({ url: site.visits[0], buildNumber: 13 });
  assert.equal(updated.location.href, 'https://example.org/tools/adjust.html?x=1#all/DEB1AC');
  assert.deepEqual(updated.requests, []);
});

test('edits during an update check prevent navigation and a dismissed offer stays dismissed', async () => {
  const site = browser();
  site.document.dispatchEvent(new Event('input'));
  await settle();
  assert.deepEqual(site.visits, []);
  assert.ok(site.notice);
  assert.equal(String(site.controls.a.href), 'https://example.org/tools/adjust.html?cm-update=13');
  site.controls.button.onclick();
  site.window.dispatchEvent(new Event('online'));
  await settle();
  assert.equal(site.requests.length, 2);
  assert.equal(site.notice, null);
  assert.deepEqual(site.visits, []);
});

test('old, invalid, unavailable or not-yet-deployed updates cannot replace a working page', async () => {
  for (const version of [11, 12, 12.5, '13', null]) {
    const site = browser({ version });
    await settle();
    assert.equal(site.requests.length, 1);
    assert.deepEqual(site.visits, []);
  }
  for (const page of [null, new Error('offline'), read(12, 'adjust.html'), read(13, 'adjust.html').slice(0, -20)]) {
    const site = browser({ page });
    await settle();
    assert.deepEqual(site.visits, []);
    assert.equal(site.notice, undefined);
  }
  const local = browser({ url: 'file:///Downloads/adjust.html' });
  assert.deepEqual(local.requests, []);
});

test('a stale page after navigation strips the temporary parameter and never loops', async () => {
  const site = browser({ url: 'https://example.org/tools/?x=1&cm-update=13#all/DEB1AC' });
  await settle();
  assert.equal(site.location.href, 'https://example.org/tools/?x=1#all/DEB1AC');
  assert.deepEqual(site.visits, []);
  assert.ok(site.notice);
});
