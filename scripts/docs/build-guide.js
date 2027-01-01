'use strict';

// A deliberately small, escaped Markdown subset for the public, offline guide.
// Never glob the repository or use process.env as a template context.
const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../../package.json');
const root = path.join(__dirname, '../..');
const target = path.join(root, 'dist/docs');
const source = fs.readFileSync(path.join(root, 'docs/guide.md'), 'utf8').replace(/\r\n/g, '\n').trim();
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const inline = text => escape(text).replace(/`([^`]+)`/g, '<code>$1</code>');
const ids = new Set();
const navigation = [];
const sections = [];
let section;
for (const block of source.split(/\n\n+/)) {
  if (block.startsWith('# ')) continue;
  if (block.startsWith('## ')) {
    const title = block.slice(3);
    const id = title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (ids.has(id)) throw new Error('Duplicate section ' + id);
    ids.add(id);
    navigation.push(`<a href="#${id}">${escape(title)}</a>`);
    section = [`<h2>${escape(title)}</h2>`];
    sections.push({ id, section });
  } else if (block.startsWith('### ')) {
    section.push(`<h3>${inline(block.slice(4))}</h3>`);
  } else if (block.startsWith('```')) {
    const code = block.match(/^```(sh|ini)\n([\s\S]+)\n```$/);
    if (!code) throw new Error('Invalid fenced example');
    section.push(`<div class="example"><button type="button" class="copy" aria-live="polite">Copy</button><pre tabindex="0"><code>${escape(code[2])}</code></pre></div>`);
  } else {
    section.push(`<p>${inline(block)}</p>`);
  }
}
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Creator guide | YouTube Automation Agent</title>
<meta name="description" content="Install the open-source YouTube Automation Agent, edit scripts and captions, review artwork and render local videos with FFmpeg.">
<meta name="author" content="Bilal Khurshid">
<meta name="color-scheme" content="light dark">
<meta property="og:type" content="article">
<meta property="og:site_name" content="YouTube Automation Agent">
<meta property="og:title" content="Creator guide | YouTube Automation Agent">
<meta property="og:description" content="Follow the local workflow from a script to timed captions, a reviewed storyboard and an FFmpeg video.">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="Creator guide | YouTube Automation Agent">
<meta name="twitter:description" content="Learn the free local workflow for scripts, captions, storyboards and video rendering.">
<link rel="icon" href="mark.svg">
<link rel="stylesheet" href="guide.css">
<script defer src="guide.js"></script>
</head>
<body>
<a class="skip" href="#guide">Skip to guide</a>
<header><a href="#guide"><img src="mark.svg" alt="" width="34" height="34">YouTube Automation Agent</a>
<span>v${escape(version)}</span><button id="theme" type="button">Theme</button></header>
<div class="layout">
<aside>
<label for="search">Search the guide</label>
<input id="search" type="search" placeholder="Try “captions”" autocomplete="off" aria-controls="sections guide" aria-keyshortcuts="/">
<div id="results" role="status"></div>
<button type="button" id="clear-search" hidden>Clear search</button>
<nav id="sections" aria-label="Sections">${navigation.join('')}</nav>
</aside>
<main id="guide" tabindex="-1">
<div class="kicker">Local production / Handbook</div>
<h1>Creator guide</h1>
<p class="intro">Turn a script into a shot list, time your captions and render a local video. Press <kbd>/</kbd> to search or <kbd>Esc</kbd> to clear your search.</p>
${sections.map(item => `<section id="${item.id}" tabindex="-1">${item.section.join('\n')}</section>`).join('\n')}
<footer>Bilal Khurshid · Project Lead &amp; Lead Developer<br>
<a href="https://github.com/bilalsatti12/youtube-automation-agent">Source and support</a> · MIT</footer>
</main>
</div>
</body></html>`;
fs.mkdirSync(target, { recursive: true });
const publicFiles = new Set(['guide.css', 'guide.js', 'index.html', 'mark.svg']);
for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
  if (!entry.isFile() || !publicFiles.has(entry.name)) {
    throw new Error('Unexpected file in dist/docs. Review the destination before rebuilding.');
  }
}
for (const name of ['guide.css', 'guide.js']) fs.copyFileSync(path.join(__dirname, 'site', name), path.join(target, name));
fs.copyFileSync(path.join(root, 'dashboard/mark.svg'), path.join(target, 'mark.svg'));
fs.writeFileSync(path.join(target, 'index.html'), html);
console.log(`Built ${sections.length} sections in dist/docs/index.html`);
