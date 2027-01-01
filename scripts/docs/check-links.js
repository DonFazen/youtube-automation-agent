'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const anchors = new Map();
let checked = 0;
const errors = [];
const urls = new Set();

function headingIds(file) {
  if (!anchors.has(file)) {
    const ids = new Set();
    const source = fs.readFileSync(file, 'utf8').replace(/^```.*?^```[^\n]*/gms, '');
    for (const [, heading] of source.matchAll(/^#{1,6}\s+(.+)$/gm)) {
      const slug = heading.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '').replace(/ /g, '-');
      let id = slug;
      for (let i = 1; ids.has(id); i++) id = slug + '-' + i;
      ids.add(id);
    }
    for (const [, id] of source.matchAll(/<(?:a|h[1-6])\s+(?:name|id)="([^"]+)"/g)) ids.add(id);
    anchors.set(file, ids);
  }
  return anchors.get(file);
}

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.md'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
for (const file of files) {
  const source = fs.readFileSync(path.join(root, file), 'utf8').replace(/^```.*?^```[^\n]*/gms, '');
  for (const [, target] of source.matchAll(/(?:\]\(|(?:href|src)=")([^\s)"<>]+)/g)) {
    if (/^https?:/.test(target)) {
      urls.add(new URL(target).href);
      continue;
    }
    if (/^mailto:/.test(target)) continue;
    const [relative, anchor] = target.split('#').map(decodeURIComponent);
    const absolute = path.resolve(root, path.dirname(file), relative || path.basename(file));
    if (!absolute.startsWith(root + path.sep) || !fs.existsSync(absolute)) {
      errors.push(`${file} → ${target} (missing path)`);
    } else if (anchor && absolute.endsWith('.md') && !headingIds(absolute).has(anchor)) {
      errors.push(`${file} → ${target} (missing heading)`);
    } else checked++;
  }
}
console.log(`${files.length} Markdown files, ${checked} local references, ${urls.size} unique external URLs parsed`);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
}
