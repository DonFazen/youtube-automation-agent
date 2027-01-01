'use strict';
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');

async function checkGuide() {
  const root = path.resolve(__dirname, '../../dist/docs');
  assert.deepEqual(fs.readdirSync(root).sort(), ['guide.css', 'guide.js', 'index.html', 'mark.svg']);
  const browser = await chromium.launch();
  const errors = [];
  try {
    const page = await browser.newPage({ offline: true });
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (!request.url().startsWith('file:')) errors.push('Unexpected network request'); });
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
    const nav = page.locator('nav a');
    assert.equal(await page.locator('h1').count(),1);
    assert.equal(await page.locator('meta[property="og:title"]').getAttribute('content'),await page.title());
    for(const key of ['meta[name="description"]','meta[property="og:description"]','meta[name="twitter:description"]']){
      const content=await page.locator(key).getAttribute('content');
      assert.ok(content.length>30&&content.length<165);
    }
    assert.ok(await nav.evaluateAll(links=>links.every(a=>document.getElementById(a.hash.slice(1)))));
    assert.ok(await nav.count() >= 13);
    for (const width of [320, 360, 375, 390, 430, 768, 1024, 1280, 1440, 1920, 2560]) {
      await page.setViewportSize({ width, height: 850 });
      for (const mode of ['light', 'dark']) {
        if (await page.locator('html').getAttribute('data-theme') !== mode) await page.click('#theme');
        assert.equal(await page.locator('html').getAttribute('data-theme'), mode);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), String(width));
      }
    }
    await page.keyboard.press('/');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'search');
    await page.fill('#search', 'nine references');
    assert.equal(await page.locator('nav a:visible').count(), 1);
    await page.press('#search', 'Enter');
    await page.waitForURL(url => url.hash === '#manual-flow');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'manual-flow');
    await page.keyboard.press('Escape');
    assert.equal(await page.inputValue('#search'),'');
    await page.fill('#search', 'absent-example-1234');
    // The old navigation event may arrive after a new filter is applied.
    await page.evaluate(() => window.dispatchEvent(new window.HashChangeEvent('hashchange')));
    assert.equal(await page.inputValue('#search'), 'absent-example-1234');
    assert.equal(await page.locator('section:visible').count(), 0);
    await page.click('#clear-search');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'search');
    const destination = await page.locator('nav a:not([href="#manual-flow"])').first().getAttribute('href');
    await page.fill('#search', 'absent-example-1234');
    await page.evaluate(hash => { window.location.hash = hash; }, destination);
    await page.locator(destination).waitFor({ state: 'visible' });
    assert.equal(await page.inputValue('#search'), '');
    await page.fill('#search','captions');
    await page.press('#search','Escape');
    assert.equal(await page.locator('section:visible').count(), await nav.count());
    await page.locator('.copy').first().click();
    await page.waitForFunction(() => document.querySelector('.copy').textContent !== 'Copy');
    assert.match(await page.locator('.copy').first().textContent(), /Copied|Selected/);
    assert.deepEqual(errors, []);
    console.log('Offline guide passed search, navigation, copy and 22 theme/width checks');
  } finally { await browser.close(); }
}
checkGuide().catch(error => { console.error(error); process.exitCode = 1; });
