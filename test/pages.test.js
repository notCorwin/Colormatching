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

test('online and portable builds both open the adjustment tool directly', () => {
  assert.deepEqual(JSON.parse(read(12, 'version.json')), { version: 12 });
  assert.throws(() => build(root, NaN), /version/);
  assert.throws(() => build(root, 0), /version/);
  assert.deepEqual(fs.readdirSync(path.join(root, 'portable')), ['Colormatching.html']);
  const online = read(12, 'index.html');
  const portable = read('portable', 'Colormatching.html');
  for (const html of [online, portable]) {
    assert.match(html, /<h1>继续调色<\/h1>/);
    assert.match(html, /id="amounts"/);
    assert.match(html, /<button[^>]*id="undo"[^>]*disabled>[\s\S]*?撤销上一步\s*<\/button>/);
    assert.match(html, /id="halve"/);
    assert.doesNotMatch(html, /满分配方|home-link|adjust-link|bookmark-link|id="generate"|href="adjust\.html"/);
    assert.doesNotMatch(html, /<script\b[^>]*\bsrc=|<link\b[^>]*stylesheet/);
    assert.match(html, /<style>[\s\S]*:root/);
    for (const [, source] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(source);
  }
  assert.doesNotMatch(portable, /version\.json|data-cm-version/);
  assert.match(online, /<script data-cm-version="12">/);
  assert.match(online, /version\.json/);
  for (const name of ['solver.js', 'adjust.js', 'style.css']) {
    assert.equal(read(12, name), fs.readFileSync(path.join(__dirname, '..', name), 'utf8'));
  }
});

test('both builds match the browser theme color to the light and dark page backgrounds', () => {
  for (const html of [read(12, 'index.html'), read('portable', 'Colormatching.html')]) {
    assert.match(html, /<meta name="color-scheme" content="light dark">/);
    const [light, dark] = html.split(/@media\s*\(prefers-color-scheme:\s*dark\)/);
    const colors = new Set();
    for (const [scheme, css] of [['light', light], ['dark', dark]]) {
      assert.ok(css?.includes('color-scheme: ' + scheme + ';'));
      const [, background] = css.match(/--paper:\s*(#[\da-f]+);/i);
      colors.add(background);
      assert.ok(html.includes(`<meta name="theme-color" media="(prefers-color-scheme: ${scheme})" content="${background}">`));
    }
    assert.equal(colors.size, 2);
  }
});

test('an in-place Pages rebuild retires both standalone tools and leaves unrelated files alone', () => {
  const dir = path.join(root, 'rebuild');
  fs.mkdirSync(dir);
  const retired = ['match.user.js', 'recipe.js'];
  for (const name of [...retired, 'keep.txt']) fs.writeFileSync(path.join(dir, name), 'old');
  build(dir, 14);
  for (const name of retired) assert.equal(fs.existsSync(path.join(dir, name)), false);
  assert.equal(read('rebuild', 'keep.txt'), 'old');
  for (const html of [read('rebuild', 'index.html'), read('portable', 'Colormatching.html')]) {
    assert.doesNotMatch(html, /==UserScript==|cm-recipe|process\.argv|require\.main|match\.user\.js|recipe\.js/);
  }
});

test('both builds load the session after the solver and before binding the page controls', () => {
  const sources = ['adjust.js', 'adjust-session.js', 'adjust-page.js']
    .map(name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8').trim());
  for (const html of [read(12, 'index.html'), read('portable', 'Colormatching.html')]) {
    const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1].trim());
    const [solver, session, page] = sources.map(source => scripts.indexOf(source));
    assert.ok(solver >= 0 && session > solver && page > session);
  }
});

test('both adjustment builds contain a self-contained calculator that runs without the DOM', () => {
  for (const html of [read(12, 'index.html'), read('portable', 'Colormatching.html')]) {
    assert.doesNotMatch(html, /<button[^>]*type="submit"/);
    assert.doesNotMatch(html.match(/<form\b[^>]*id="entry"[\s\S]*?<\/form>/)[0], /type="checkbox"/);
    const scripts = [...html.matchAll(/<script data-solver>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    const worker = vm.createContext({ location: { hostname: '' } });
    vm.runInContext('self = globalThis; self.window = self;\n' + scripts.join('\n'), worker);
    assert.equal(worker.AdjustSession, undefined);
    const values = ['', '0.5', '0.5', '', '0.5', '', '', '', ''];
    const { remainder } = worker.Adjust.addDrop(values, worker.ColorMatching.palettes.all, 7);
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
  buildNumber = 12, version = 13, page = read(13, 'index.html'),
  url = 'https://example.org/tools/', hidden = false,
} = {}) {
  const [, current, script] = read(buildNumber, 'index.html').match(/<script data-cm-version="(\d+)">([\s\S]*?)<\/script>/);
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
  const site = browser({ url: 'https://example.org/tools/?x=1#all/DEB1AC' });
  await settle();
  assert.deepEqual(site.requests, [
    { url: 'version.json', cache: 'no-store' },
    { url: 'https://example.org/tools/?x=1&cm-update=13', cache: 'reload' },
  ]);
  assert.deepEqual(site.visits, ['https://example.org/tools/?x=1&cm-update=13#all/DEB1AC']);
  assert.equal(site.notice, undefined);
  const updated = browser({ url: site.visits[0], buildNumber: 13 });
  assert.equal(updated.location.href, 'https://example.org/tools/?x=1#all/DEB1AC');
  assert.deepEqual(updated.requests, []);
});

test('edits during an update check prevent navigation and a dismissed offer stays dismissed', async () => {
  const site = browser();
  site.document.dispatchEvent(new Event('input'));
  await settle();
  assert.deepEqual(site.visits, []);
  assert.ok(site.notice);
  assert.equal(String(site.controls.a.href), 'https://example.org/tools/?cm-update=13');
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
  for (const page of [null, new Error('offline'), read(12, 'index.html'), read(13, 'index.html').slice(0, -20)]) {
    const site = browser({ page });
    await settle();
    assert.deepEqual(site.visits, []);
    assert.equal(site.notice, undefined);
  }
  const local = browser({ url: 'file:///Downloads/Colormatching.html' });
  assert.deepEqual(local.requests, []);
});

test('a stale page after navigation strips the temporary parameter and never loops', async () => {
  const site = browser({ url: 'https://example.org/tools/?x=1&cm-update=13#all/DEB1AC' });
  await settle();
  assert.equal(site.location.href, 'https://example.org/tools/?x=1#all/DEB1AC');
  assert.deepEqual(site.visits, []);
  assert.ok(site.notice);
});

function redirects(script, href) {
  const location = new URL(href);
  const visits = [];
  location.replace = next => visits.push(new URL(next, location).href);
  vm.runInNewContext(script, { location, URL, window: {} });
  return visits;
}

test('old adjustment links replace the current history entry and keep the query and target', () => {
  const html = read(13, 'adjust.html');
  assert.doesNotMatch(html, /<form|data-solver|version\.json/);
  const [, redirect] = html.match(/<script data-cm-version="13">([\s\S]*?)<\/script>/);
  const base = 'https://example.org/tools/';
  for (const suffix of ['', '#all/DEB1AC', '?x=a%20b#winter/%5B0.2%2C0.3%2C0.4%5D']) {
    assert.deepEqual(redirects(redirect, base + 'adjust.html' + suffix), [base + suffix]);
  }
  assert.deepEqual(redirects(redirect, 'file:///tools/adjust.html#spring/EB675F'),
    ['file:///tools/index.html#spring/EB675F']);
});

test('cached adjustment pages can verify the redirect and finish upgrading without another check', async () => {
  const page = read(13, 'adjust.html');
  const site = browser({ url: 'https://example.org/tools/adjust.html?x=1#all/DEB1AC', page });
  await settle();
  assert.deepEqual(site.visits, ['https://example.org/tools/adjust.html?x=1&cm-update=13#all/DEB1AC']);
  const [, redirect] = page.match(/<script[^>]*>([\s\S]*?)<\/script>/);
  const [url] = redirects(redirect, site.visits[0]);
  const home = browser({ url, buildNumber: 13 });
  assert.equal(home.location.href, 'https://example.org/tools/?x=1#all/DEB1AC');
  assert.deepEqual(home.requests, []);
});

test('pre-bundle entry scripts request fresh HTML only once', () => {
  for (const [file, entry] of [['index.html', 'app.js'], ['adjust.html', 'adjust-page.js']]) {
    // The old adjustment document requests adjust.js before the redirect
    // and doesn't know about the new solver module.
    const script = (file === 'adjust.html' ? read(13, 'adjust.js') : '') + read(13, entry);
    const base = 'https://example.org/tools/' + file + '?x=1';
    const target = '#summer/AAAB9E';
    const next = base + '&cm-update=13' + target;
    assert.deepEqual(redirects(script, base + target), [next]);
    assert.deepEqual(redirects(script, next), []);
  }
});
