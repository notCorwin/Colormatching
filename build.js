'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createSolver } = require('./match.user.js');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');

function script(source, attrs = '') {
  return '<script' + attrs + '>\n' + source.replace(/<\/script/gi, '<\\/script') + '</script>';
}

function build(directory, version) {
  const online = version !== undefined;
  if (online && (!Number.isSafeInteger(version) || version < 1)) throw new Error('Invalid Pages version');
  fs.mkdirSync(directory, { recursive: true });
  const write = (file, body) => fs.writeFileSync(path.join(directory, file), body);
  function asset(name) {
    const source = read(name);
    if (online && name !== 'adjust-page.js') write(name, source);
    // The game overlay and userscript metadata belong only in the download.
    if (name === 'match.user.js') return `'use strict'; window.ColorMatching = (${createSolver})();`;
    return source;
  }

  const scripts = [];
  const html = read('index.html')
    .replace(/<link rel="stylesheet" href="([\w.-]+)">/g, (_, name) => '<style>\n' + asset(name) + '</style>')
    .replace(/  <script defer src="([\w.-]+)"( data-solver)?><\/script>\n/g, (_, name, attrs) => {
      scripts.push(script(asset(name), attrs));
      return '';
    })
    // Inline scripts cannot use defer. Start them after the controls exist.
    .replace('</body>', () => {
      if (online) scripts.push(script(read('site-update.js'), ' data-cm-version="' + version + '"'));
      return scripts.join('\n') + '\n</body>';
    });
  if (!scripts.length || /<script\b[^>]*\bsrc=|<link\b[^>]*rel="stylesheet"/i.test(html)) {
    throw new Error('Incomplete bundle: ' + directory);
  }
  write(online ? 'index.html' : 'Colormatching.html', html);
  if (!online) return;

  // Cached versions validate the destination's version before navigating.
  write('adjust.html', read('adjust.html').replace('<script>', `<script data-cm-version="${version}">`));
  write('version.json', JSON.stringify({ version }) + '\n');

  // Pre-bundle pages still request these entry scripts. Refresh their HTML
  // once instead of running today's controls against an incompatible form.
  const upgrade = `(() => {
  const url = new URL(location.href);
  if (url.searchParams.get('cm-update') === '${version}') return;
  url.searchParams.set('cm-update', '${version}');
  location.replace(url);
})();\n`;
  write('app.js', upgrade);
  write('adjust-page.js', upgrade);
}

if (require.main === module) {
  const online = process.argv[2] === '--pages';
  const directory = path.join(__dirname, 'dist', online ? 'pages' : '');
  build(directory, online ? Number(process.argv[3]) : undefined);
  console.log(directory);
}

module.exports = build;
