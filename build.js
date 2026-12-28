// Puts the page, its stylesheet and every script it names into dist/index.html.
const fs = require('node:fs');
const path = require('node:path');

const pub = path.join(__dirname, 'public');
const read = (file) => fs.readFileSync(path.join(pub, file), 'utf8');

const TAG = /<script src="([^"]+)"><\/script>\n?/g;
let html = read('index.html');
const scripts = [...html.matchAll(TAG)].map(m => m[1]);
// "</script" inside the code would end the inline tag early
const js = scripts.map(src => `// ---- ${src.replace('../', '')}\n${read(src)}`).join(';\n').replace(/<\/script/gi, '<\\/script');

let placed = false;
html = html
  .replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${read('style.css')}</style>`)
  .replace(TAG, () => (placed ? '' : (placed = true, `<script>\n${js}</script>\n`)));

fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist/index.html'), html);
console.log(`dist/index.html: ${scripts.length} scripts, ${(Buffer.byteLength(html) / 1024).toFixed(0)} KB`);
