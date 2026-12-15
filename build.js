'use strict';

// Keep each page usable on its own, with relative links between the two
// when both portable files are in the same folder.
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const pages = { 'index.html': 'Colormatching.html', 'adjust.html': 'Colormatching-Adjust.html' };
for (const [source, file] of Object.entries(pages)) {
  const scripts = [];
  const html = read(source)
    .replace(/href="(index|adjust)\.html"/g, (_, page) => 'href="' + pages[page + '.html'] + '"')
    .replace(/<link rel="stylesheet" href="([\w.-]+)">/g, (_, css) => '<style>\n' + read(css) + '</style>')
    .replace(/  <script defer src="([\w.-]+)"><\/script>\n/g, (_, js) => {
      scripts.push('<script>\n' + read(js).replace(/<\/script/gi, '<\\/script') + '</script>');
      return '';
    })
    // Inline scripts cannot use defer. Start them after the controls exist.
    .replace('</body>', () => scripts.join('\n') + '\n</body>');

  const output = path.join(__dirname, 'dist', file);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, html);
  console.log(output);
}
