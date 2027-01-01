/* global timeAgo, renderNotifications, ui, formatDate */
/* global refreshDashboard, innerWidth, renderActivation, renderJobs */
// Run against a local Setup Mode server. Only read requests to that server are allowed.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const repository = require('../../package.json').repository.url.replace(/^git\+|\.git$/g, '');

async function checkNavigation() {
  const base = new URL(process.env.STUDIO_ACCEPTANCE_URL || 'http://127.0.0.1:3456');
  assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname));
  const health = await fetch(base.origin + '/health', { redirect: 'error' });
  assert.equal((await health.json()).setupRequired, true, 'Use a local Setup Mode instance');
  const browser = await chromium.launch();
  try {
    for (const width of [390, 1440]) {
      const errors = [];
      const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      page.setDefaultTimeout(10000);
      page.on('pageerror', e => errors.push(e.message));
      page.on('response', r => {
        if (r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname);
      });
      await page.route('**/*', route => {
        const request = route.request();
        return new URL(request.url()).origin === base.origin && request.method() === 'GET'
          ? route.continue() : route.abort();
      });
      await page.goto(base.origin + '/#pipeline');
      await page.locator('#loading.active').waitFor({ state: 'hidden' });
      assert.match(await page.title(), /^Pipeline · /);
      const ariaState = () => page.evaluate(() => {
        const current = Array.from(document.querySelectorAll('.nav-item[aria-current="page"]'));
        return {
          count: current.length,
          views: current.map(item => item.dataset.view),
          active: Array.from(document.querySelectorAll('.nav-item.active')).map(item => item.dataset.view)
        };
      });
      assert.deepEqual(await ariaState(), { count: 1, views: ['pipeline'], active: ['pipeline'] });
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'skip-navigation');
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'workspace');
      assert.equal(new URL(page.url()).hash, '#pipeline');
      assert.ok(await page.locator('#generate-button').isDisabled());
      for (const id of ['run-readiness-button','paid-image-probe','paid-video-probe']) {
        assert.ok(await page.locator('#' + id).isDisabled(), id);
      }
      assert.match(await page.locator('#readiness-access').textContent(), /Setup Mode/);
      const views = await page.locator('.nav-item').evaluateAll(items => items.map(item => item.dataset.view));
      assert.ok(views.includes('engagement'));
      for (const view of views) {
        await page.locator('.nav-item[data-view="' + view + '"]').click();
        await page.locator('#' + view + '-view.active').waitFor();
        assert.equal(new URL(page.url()).hash, '#' + view);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, view);
        assert.deepEqual(await ariaState(), { count: 1, views: [view], active: [view] });
      }
      await page.locator('[data-view="analytics"].nav-item').click();
      await page.locator('[data-view="engagement"].nav-item').click();
      assert.match(await page.title(), /^Engagement · /);
      assert.deepEqual(await ariaState(), { count: 1, views: ['engagement'], active: ['engagement'] });
      await page.goBack();
      await page.locator('#analytics-view.active').waitFor();
      assert.deepEqual(await ariaState(), { count: 1, views: ['analytics'], active: ['analytics'] });
      await page.goForward();
      await page.locator('#engagement-view.active').waitFor();
      assert.deepEqual(await ariaState(), { count: 1, views: ['engagement'], active: ['engagement'] });
      const shareLinks = await page.evaluate(() => {
        const link = () => document.querySelector('#activation-list .activation-share a')?.href ?? null;
        renderActivation();
        const before = link();
        renderActivation({ milestones: { firstRealVideo: { achieved: true } } });
        return [before, link()];
      });
      assert.deepEqual(shareLinks, [null, repository + '/discussions/new?category=show-and-tell']);
      await page.locator('.nav-item[data-view="engagement"]').focus();
      await page.evaluate(() => refreshDashboard(true));
      assert.match(await page.title(), /^Engagement · /);
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.view), 'engagement');
      assert.deepEqual(await ariaState(), { count: 1, views: ['engagement'], active: ['engagement'] });
      await page.evaluate(() => document.activeElement?.blur());
      // Simulate polls synchronously so the real refresh timer can't interleave.
      const recovery = await page.evaluate(() => {
        const first = { id: 'first', status: 'failed', checkpoints: [] };
        const second = { id: 'second', status: 'interrupted', checkpoints: [
          { stage: 'strategy', status: 'completed' }, { stage: 'script', status: 'completed' }
        ] };
        const select = id => document.querySelector(`[data-resume-stage-for="${id}"]`);
        const values = () => [select('first').value, select('second').value];
        renderJobs([first, second]);
        for (const [id, stage] of [['first', 'production'], ['second', 'seo']]) {
          select(id).value = stage;
          select(id).dispatchEvent(new window.Event('change', { bubbles: true }));
        }
        renderJobs([{ ...second, checkpoints: [...second.checkpoints].reverse() }, first]);
        renderJobs([first, second]);
        const preserved = values();
        second.checkpoints.pop();
        renderJobs([first, second]);
        const changed = values();
        const warning = document.querySelector('#toast').textContent;
        renderJobs([]);
        renderJobs([first, second]);
        return { preserved, changed, warning, fresh: values() };
      });
      assert.deepEqual(recovery.preserved, ['production', 'seo']);
      assert.deepEqual(recovery.changed, ['production', 'script']);
      assert.match(recovery.warning, /checkpoints changed/i);
      assert.deepEqual(recovery.fresh, ['strategy', 'script']);
      assert.deepEqual(errors, []);
      await page.close();
      console.log(width + 'px: ' + views.length + ' views, history and refresh passed');
    }
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.goto(base.origin + '/');
      await page.locator('#loading.active').waitFor({ state: 'hidden' });
      const ages = await page.evaluate(() => {
        const realNow = Date.now;
        Date.now = () => Date.parse('2026-06-15T12:00:00Z');
        try {
          return {
            invalid: timeAgo('oops'),
            absent: timeAgo(null),
            recent: timeAgo('2026-06-15T11:59:30Z'),
            minute: timeAgo('2026-06-15T11:59:00Z'),
            hour: timeAgo('2026-06-15T11:00:00Z'),
            day: timeAgo('2026-06-14T12:00:00Z')
          };
        } finally {
          Date.now = realNow;
        }
      });
      assert.equal(ages.invalid, 'unknown');
      assert.equal(ages.absent, '');
      assert.equal(ages.recent, 'just now');
      assert.equal(ages.minute, '1m ago');
      assert.equal(ages.hour, '1h ago');
      assert.equal(ages.day, '1d ago');
      const rowText = await page.evaluate(() => {
        renderNotifications([{ level: 'info', title: 'Bad time', message: 'Malformed activity entry', created_at: 'oops' }], []);
        return document.querySelector('#notification-list').textContent;
      });
      assert.doesNotMatch(rowText, /NaN|Invalid Date/);
      assert.match(rowText, /unknown/);
      console.log('invalid timestamps: timeAgo and activity row passed');
      const dates = await page.evaluate(() => {
        const original = { profile: { ...(ui.state?.profile || {}) } };
        const setZone = zone => { ui.state = { ...(ui.state || {}), profile: { ...original.profile, timezone: zone } }; };
        setZone('Bad/Zone');
        const invalidZone = formatDate('2025-06-20T00:00:00Z');
        const invalidZoneDateOnly = formatDate('2025-06-20T00:00:00Z', false);
        const savedZone = ui.state.profile.timezone;
        const invalidDate = formatDate('not-a-date');
        const unscheduled = formatDate(null);
        setZone('Asia/Karachi');
        const validZone = formatDate('2025-06-20T00:00:00Z');
        const nearMidnight = formatDate('2025-06-19T20:00:00Z');
        setZone(undefined);
        const noZone = formatDate('2025-06-20T00:00:00Z', false);
        setZone('Bad/Zone');
        const afterInvalid = formatDate('2025-06-20T12:30:00Z');
        ui.state = { ...(ui.state || {}), profile: original.profile };
        return { invalidZone, invalidZoneDateOnly, savedZone, invalidDate, unscheduled, validZone, nearMidnight, noZone, afterInvalid };
      });
      assert.match(dates.invalidZone, /UTC/);
      assert.match(dates.invalidZoneDateOnly, /UTC/);
      assert.equal(dates.savedZone, 'Bad/Zone');
      assert.equal(dates.invalidDate, 'Not scheduled');
      assert.equal(dates.unscheduled, 'Not scheduled');
      assert.doesNotMatch(dates.validZone, /UTC/);
      assert.ok(dates.validZone.length > 0 && dates.nearMidnight.length > 0);
      assert.ok(dates.noZone.length > 0);
      assert.match(dates.afterInvalid, /UTC/);
      console.log('invalid time zone: formatDate fallback passed');
      await page.goto(base.origin + '/#overview');
      await page.locator('#loading.active').waitFor({ state: 'hidden' });
      const insidePalette = () => page.evaluate(() => Boolean(document.activeElement?.closest('.cmdk')));
      await page.locator('.kbd-trigger').focus();
      await page.keyboard.press('Enter');
      await page.locator('.cmdk-backdrop:not(.hidden)').waitFor();
      await page.waitForFunction(() => document.activeElement?.classList.contains('cmdk-input'));
      for (let i = 0; i < 3; i += 1) {
        await page.keyboard.press('Shift+Tab');
        assert.equal(await insidePalette(), true, 'Shift+Tab stays in palette');
      }
      for (let i = 0; i < 3; i += 1) {
        await page.keyboard.press('Tab');
        assert.equal(await insidePalette(), true, 'Tab stays in palette');
      }
      await page.keyboard.press('Escape');
      await page.locator('.cmdk-backdrop.hidden').waitFor({ state: 'attached' });
      assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('kbd-trigger')), true, 'Escape restores trigger focus');
      await page.keyboard.press('Control+k');
      await page.locator('.cmdk-backdrop:not(.hidden)').waitFor();
      await page.waitForFunction(() => document.activeElement?.classList.contains('cmdk-input'));
      await page.keyboard.type('Pipeline');
      await page.keyboard.press('Enter');
      await page.locator('#pipeline-view.active').waitFor();
      assert.equal(await page.locator('.cmdk-backdrop.hidden').count(), 1);
      assert.equal(await insidePalette(), false, 'palette closed after command');
      assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('kbd-trigger')), false, 'command does not steal focus back');
      assert.equal(new URL(page.url()).hash, '#pipeline');
      await page.keyboard.press('Control+k');
      await page.locator('.cmdk-backdrop:not(.hidden)').waitFor();
      await page.waitForFunction(() => document.activeElement?.classList.contains('cmdk-input'));
      await page.keyboard.press('Escape');
      await page.locator('.cmdk-backdrop.hidden').waitFor({ state: 'attached' });
      assert.equal(await insidePalette(), false);
      console.log('command palette: focus trap, restore and escape passed');
    } finally {
      await page.close();
    }
    const forcedPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await forcedPage.emulateMedia({ forcedColors: 'active' });
      await forcedPage.goto(base.origin + '/#pipeline');
      await forcedPage.locator('#loading.active').waitFor({ state: 'hidden' });
      const focusRing = () => forcedPage.evaluate(() => {
        const el = document.activeElement;
        const style = window.getComputedStyle(el);
        return {
          id: el?.id || '',
          view: el?.dataset?.view || '',
          outlineStyle: style.outlineStyle,
          outlineWidth: parseFloat(style.outlineWidth),
          tag: el?.tagName
        };
      });
      const visibleRing = state => state.outlineStyle !== 'none' && state.outlineWidth >= 2;
      await forcedPage.keyboard.press('Tab');
      let state = await focusRing();
      assert.equal(state.id, 'skip-navigation');
      assert.ok(visibleRing(state), 'skip link focus ring visible in forced colors');
      await forcedPage.keyboard.press('Enter');
      state = await focusRing();
      assert.equal(state.id, 'workspace');
      assert.ok(visibleRing(state), 'workspace focus ring visible in forced colors');
      await forcedPage.locator('.nav-item[data-view="pipeline"]').focus();
      state = await focusRing();
      assert.equal(state.view, 'pipeline');
      assert.ok(visibleRing(state), 'nav item focus ring visible in forced colors');
      console.log('forced-colors: skip link, workspace and nav focus indicators passed');
    } finally {
      await forcedPage.close();
    }
  } finally {
    await browser.close();
  }
}
checkNavigation().catch(error => { console.error(error); process.exitCode = 1; });
