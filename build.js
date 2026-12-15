'use strict';

// Portable files and Pages use the same self-contained HTML. Only the
// hosted build checks for updates, and its public URLs never change.
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const script = (name, attrs = '') => '<script' + attrs + '>\n' + read(name).replace(/<\/script/gi, '<\\/script') + '</script>';
const pages = { 'index.html': 'Colormatching.html', 'adjust.html': 'Colormatching-Adjust.html' };

function build(directory, version) {
  const online = version !== undefined;
  if (online && (!Number.isSafeInteger(version) || version < 1)) throw new Error('Invalid Pages version');
  fs.mkdirSync(directory, { recursive: true });
  const write = (file, body) => fs.writeFileSync(path.join(directory, file), body);
  const assets = new Set();

  for (const [source, portable] of Object.entries(pages)) {
    const scripts = [];
    const html = read(source)
      .replace(/href="(index|adjust)\.html"/g, (link, page) => online ? link : 'href="' + pages[page + '.html'] + '"')
      .replace(/<link rel="stylesheet" href="([\w.-]+)">/g, (_, css) => {
        assets.add(css);
        return '<style>\n' + read(css) + '</style>';
      })
      .replace(/  <script defer src="([\w.-]+)"( data-solver)?><\/script>\n/g, (_, js, attrs) => {
        assets.add(js);
        scripts.push(script(js, attrs));
        return '';
      })
      // Inline scripts cannot use defer. Start them after the controls exist.
      .replace('</body>', () => {
        if (online) scripts.push(script('site-update.js', ' data-cm-version="' + version + '"'));
        return scripts.join('\n') + '\n</body>';
      });
    if (!scripts.length || /<script\b[^>]*\bsrc=|<link\b[^>]*rel="stylesheet"/i.test(html)) {
      throw new Error('Incomplete bundle: ' + source);
    }
    write(online ? source : portable, html);
  }

  if (online) {
    // Keep the userscript installation URL and the resources requested by
    // visitors who still have pre-bundle HTML in their browser cache.
    for (const name of assets) write(name, read(name));
    write('version.json', JSON.stringify({ version }) + '\n');
  }
}

if (require.main === module) {
  const online = process.argv[2] === '--pages';
  const directory = path.join(__dirname, 'dist', online ? 'pages' : '');
  build(directory, online ? Number(process.argv[3]) : undefined);
  console.log(directory);
}

module.exports = build;
