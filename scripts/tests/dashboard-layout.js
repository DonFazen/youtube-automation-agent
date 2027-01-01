'use strict';

// Run against a disposable Setup Mode server. Set STUDIO_LAYOUT_DIR for review images.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const origin = new URL(process.env.STUDIO_ACCEPTANCE_URL || 'http://127.0.0.1:3456');
  assert.equal(origin.hostname, '127.0.0.1');
  const health = await (await fetch(new URL('/health', origin), { redirect: 'error' })).json();
  assert.equal(health.setupRequired, true);
  const output = process.env.STUDIO_LAYOUT_DIR;
  if (output) await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch();
  const failed = [];
  let checks = 0;
  try {
    for (const theme of ['dark', 'light']) {
      const page = await browser.newPage({ reducedMotion: 'reduce', colorScheme: theme });
      page.on('pageerror', error => failed.push(error.message));
      await page.route('**/*', route => {
        const request = route.request();
        return new URL(request.url()).origin === origin.origin && request.method() === 'GET'
          ? route.continue() : route.abort();
      });
      await page.addInitScript(mode => localStorage.setItem('yaa_theme', mode), theme);
      await page.goto(origin.href);
      await page.locator('#loading.active').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
      const views = await page.locator('.nav-item').evaluateAll(nodes => nodes.map(n => n.dataset.view));
      const tabs = await page.locator('[data-studio-tab]').evaluateAll(nodes => nodes.map(n => n.dataset.studioTab));
      assert.ok(views.length >= 11 && tabs.length >= 6);
      for (const width of [320, 360, 375, 390, 430, 768, 1024, 1280, 1440, 1920, 2560]) {
        await page.setViewportSize({ width, height: 900 });
        async function inspect(screen) {
          const name = `${theme}-${width}-${screen}`;
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          if (overflow > 1) {
            const offenders = await page.evaluate(() => [...document.querySelectorAll('body *')]
              .filter(node => node.getBoundingClientRect().right > window.innerWidth + 1)
              .filter(node => !node.closest('.sidebar, .studio-table-wrap, .channel-inventory'))
              .slice(0, 6).map(node => node.id || node.getAttribute('class') || node.tagName));
            failed.push(`${name} overflow by ${overflow}px (${offenders.join(', ')})`);
          }
          checks++;
          if (output && (['overview', 'studio-script'].includes(screen) || overflow > 1)) {
            await page.evaluate(() => window.scrollTo(0, 0));
            await page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' });
          }
        }
        for (const view of views) {
          await page.locator(`.nav-item[data-view="${view}"]`).evaluate(item => item.click());
          await page.locator(`#${view}-view.active`).waitFor();
          const navVisible=await page.locator('.nav-item.active').evaluate(item=>{
            const rect=item.getBoundingClientRect();
            return rect.left>=-1 && rect.right<=window.innerWidth+1;
          });
          assert.ok(navVisible,'Active navigation item outside viewport at '+width+'px '+view);
          if (view === 'studio') {
            for (const tab of tabs) {
              await page.locator(`[data-studio-tab="${tab}"]`).evaluate(item => item.click());
              await page.locator(`#studio-panel-${tab}.active`).waitFor();
              if (tab === 'script') {
                await page.locator('#scr-body').waitFor();
                const find = page.locator('#scr-find');
                if (width <= 600) {
                  assert.ok(await find.isHidden());
                  await page.locator('#scr-find-toggle').click();
                  assert.ok(await find.isVisible());
                  await find.press('Escape');
                  assert.ok(await find.isHidden());
                  assert.equal(await page.evaluate(()=>document.activeElement.id),'scr-find-toggle');
                } else assert.ok(await find.isVisible());
              }
              const visible=await page.locator('.studio-tab.active').evaluate(tab=>{
                const bounds=tab.getBoundingClientRect();
                return bounds.left>=-1 && bounds.right<=window.innerWidth+1;
              });
              assert.ok(visible, 'Current tab outside viewport at '+width+'px '+tab);
              await inspect('studio-' + tab);
            }
          } else await inspect(view);
        }
      }
      await page.close();
    }
  } finally { await browser.close(); }
  console.log(`${checks} layout checks across 11 viewport widths and two themes`);
  assert.deepEqual(failed, []);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
