'use strict';
const theme = document.querySelector('#theme');
function applyMode(mode) {
  document.documentElement.dataset.theme = mode;
  theme.textContent = mode === 'dark' ? 'Light mode' : 'Dark mode';
}
let mode = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
try { mode = localStorage.getItem('guide-theme') || mode; } catch { /* Storage is optional. */ }
applyMode(mode);
theme.addEventListener('click', () => {
  mode = mode === 'dark' ? 'light' : 'dark';
  applyMode(mode);
  try { localStorage.setItem('guide-theme', mode); } catch { /* Keep the session preference. */ }
});
const search = document.querySelector('#search');
const results = document.querySelector('#results');
const pages = Array.from(document.querySelectorAll('nav a'), link => {
  const section = document.querySelector(link.hash);
  return { link, section, text: section.textContent.toLowerCase() };
});
function filter() {
  const terms = search.value.toLowerCase().trim().split(/\s+/);
  let count = 0;
  for (const { link, section, text } of pages) {
    link.hidden = section.hidden = !terms.every(term => text.includes(term));
    if (!link.hidden) count++;
  }
  results.textContent = terms[0] ? (count ? `Matching sections · ${count}` : 'No matches. Try fewer words.') : '';
  if (window.scrollY > search.offsetTop) window.scrollTo(0, 0);
}
search.addEventListener('input', filter);
search.addEventListener('keydown', event => {
  if (event.key === 'Escape') { search.value = ''; filter(); }
  if (event.key === 'Enter') pages.find(item => !item.link.hidden)?.link.click();
});
function highlight() {
  for (const { link, section } of pages) {
    if (link.hash === location.hash) {
      if (section.hidden) { search.value = ''; filter(); section.scrollIntoView(); }
      link.setAttribute('aria-current', 'location');
    } else link.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', highlight);
highlight();
for (const button of document.querySelectorAll('.copy')) {
  button.addEventListener('click', async () => {
    const code = button.nextElementSibling;
    try {
      await window.navigator.clipboard.writeText(code.textContent);
      button.textContent = 'Copied';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = 'Selected · use Copy';
    }
    setTimeout(() => { button.textContent = 'Copy'; }, 2200);
  });
}
