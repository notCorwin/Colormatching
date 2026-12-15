'use strict';

// Keep the editable site and the portable copy on the same code path.
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const scripts = [];
const html = read('index.html')
  .replace(/<link rel="stylesheet" href="([\w.-]+)">/g, (_, file) => '<style>\n' + read(file) + '</style>')
  .replace(/  <script defer src="([\w.-]+)"><\/script>\n/g, (_, file) => {
    scripts.push('<script>\n' + read(file).replace(/<\/script/gi, '<\\/script') + '</script>');
    return '';
  })
  // Inline scripts cannot use defer. Start them after the controls exist.
  .replace('</body>', () => scripts.join('\n') + '\n</body>');

const output = path.join(__dirname, 'dist', 'Colormatching.html');
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, html);
console.log(output);
