/* global renderFlowpilotScene, refreshFlowpilotConnection, renderManualAlignmentCard, renderManualShotBody, ui, renderEngagementDetail, Event */
// Run standalone against STUDIO_ACCEPTANCE_URL or via scripts/tests/dashboard-suite.js.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const sharp = require('sharp');

// Generate a real solid red 64x64 PNG via sharp so pixel assertions are exact.
async function makeRedPng() {
  return sharp({
    create: { width: 256, height: 256, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } }
  }).png().toBuffer();
}

async function check312OwnershipAndCopy(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.route('**/api/studio/projects', route => route.fulfill({
      json: { result: [{ id: 'proj_b', title: 'Project B' }] }
    }));
    await page.goto(origin + '/#studio');
    await page.waitForSelector('#studio-project-select option[value="proj_b"]', { state: 'attached' });
    await page.click('[data-studio-tab="thumbnails"]');
    await page.waitForSelector('#thumb-canvas');

    // Save Project A's thumbnail
    await page.fill('#thm-title', 'Project A Cover');
    const [saveResA] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/studio/thumbnails') && r.request().method() === 'POST'),
      page.click('#thm-save-project')
    ]);
    assert.ok(saveResA.ok());
    const thumbA = (await saveResA.json()).result;
    assert.equal(thumbA.productionId, null);

    // Dirty edit guards switch (cancel keeps A)
    await page.fill('#lyr-text', 'DIRTY A');
    await page.locator('#lyr-text').blur();
    page.once('dialog', d => d.dismiss());
    await page.selectOption('#studio-project-select', 'proj_b');
    assert.equal(await page.inputValue('#studio-project-select'), 'local_workspace');
    assert.equal(await page.inputValue('#thm-title'), 'Project A Cover');

    // Accept switch to B; B sees A under "Other projects" with Copy button (not Load)
    page.once('dialog', d => d.accept());
    await Promise.all([
      page.waitForResponse(r => r.url().includes('/api/studio/thumbnails') && r.request().method() === 'GET'),
      page.selectOption('#studio-project-select', 'proj_b')
    ]);
    await page.waitForFunction(() => document.querySelector('#studio-panel-thumbnails')?.innerText.includes('Other projects'));
    assert.equal(await page.locator('[data-thm-load="' + thumbA.id + '"]').count(), 0, 'B must not directly load A');
    assert.equal(await page.locator('[data-thm-copy="' + thumbA.id + '"]').count(), 1, 'B must offer explicit Copy');

    // Saving in B creates a brand-new thumbnail owned by B, never reassigning A
    await page.fill('#thm-title', 'Project B Own Cover');
    const [saveResB] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/studio/thumbnails') && r.request().method() === 'POST'),
      page.click('#thm-save-project')
    ]);
    assert.ok(saveResB.ok());
    const thumbB = (await saveResB.json()).result;
    assert.notEqual(thumbB.id, thumbA.id);
    assert.equal(thumbB.productionId, 'proj_b');

    // Explicit Copy creates an independent copy owned by B
    await page.click('[data-thm-copy="' + thumbA.id + '"]');
    await page.waitForFunction(() => document.querySelector('#thm-title')?.value.includes('Project A Cover'));
    const [copySave] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/studio/thumbnails') && r.request().method() === 'POST'),
      page.click('#thm-save-project')
    ]);
    assert.ok(copySave.ok());
    const copied = (await copySave.json()).result;
    assert.notEqual(copied.id, thumbA.id);
    assert.equal(copied.productionId, 'proj_b');

    // Verify A is untouched via API
    const checkA = await page.evaluate(async () => (await window.fetch('/api/studio/thumbnails?productionId=local_workspace')).json());
    assert.equal(checkA.result.length, 1);
    assert.equal(checkA.result[0].id, thumbA.id);
    assert.equal(checkA.result[0].title, 'Project A Cover');
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function check313TwoEditorConflict(browser, origin) {
  const page1 = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const page2 = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page1.on('pageerror', e => errors.push(`p1: ${e.message}`));
  page2.on('pageerror', e => errors.push(`p2: ${e.message}`));
  try {
    const projRoute = r => r.fulfill({ json: { result: [{ id: 'proj_313', title: 'Project 313' }] } });
    await page1.route('**/api/studio/projects', projRoute);
    await page2.route('**/api/studio/projects', projRoute);
    // Editor 1 creates and saves
    await page1.goto(origin + '/#studio');
    await page1.waitForSelector('#studio-project-select option[value="proj_313"]', { state: 'attached' });
    await page1.selectOption('#studio-project-select', 'proj_313');
    await page1.click('[data-studio-tab="thumbnails"]');
    await page1.fill('#thm-title', 'Conflict Base');
    const [createRes] = await Promise.all([
      page1.waitForResponse(r => r.url().endsWith('/api/studio/thumbnails') && r.request().method() === 'POST'),
      page1.click('#thm-save-project')
    ]);
    const base = (await createRes.json()).result;
    assert.equal(base.revision, 1);

    // Editor 2 loads the same thumbnail at rev 1
    await page2.goto(origin + '/#studio');
    await page2.waitForSelector('#studio-project-select option[value="proj_313"]', { state: 'attached' });
    await page2.selectOption('#studio-project-select', 'proj_313');
    await page2.click('[data-studio-tab="thumbnails"]');
    await page2.waitForSelector(`[data-thm-load="${base.id}"]`);
    await page2.click(`[data-thm-load="${base.id}"]`);
    await page2.waitForFunction(() => document.querySelector('#thm-title')?.value === 'Conflict Base');

    // Editor 1 advances revision to 2
    await page1.fill('#thm-title', 'Editor 1 Saved');
    const [e1Save] = await Promise.all([
      page1.waitForResponse(r => r.url().endsWith('/api/studio/thumbnails') && r.request().method() === 'POST'),
      page1.click('#thm-save-project')
    ]);
    assert.equal((await e1Save.json()).result.revision, 2);

    // Editor 2 attempts stale save -> 409 conflict banner, keeps local edit
    await page2.fill('#thm-title', 'Editor 2 Local Edit');
    const [e2Save] = await Promise.all([
      page2.waitForResponse(r => r.url().endsWith('/api/studio/thumbnails') && r.request().method() === 'POST'),
      page2.click('#thm-save-project')
    ]);
    assert.equal(e2Save.status(), 409);
    await page2.waitForSelector('#thm-conflict-banner');
    assert.equal(await page2.inputValue('#thm-title'), 'Editor 2 Local Edit');

    // Save as copy preserves Editor 2's edit in a new thumbnail
    const [copyRes] = await Promise.all([
      page2.waitForResponse(r => r.url().endsWith('/api/studio/thumbnails') && r.request().method() === 'POST'),
      page2.click('#thm-conflict-copy')
    ]);
    assert.ok(copyRes.ok());
    const copy = (await copyRes.json()).result;
    assert.notEqual(copy.id, base.id);
    assert.equal(copy.title, 'Editor 2 Local Edit (copy)');

    // Reload original in Editor 2 shows Editor 1's version cleanly
    await page2.waitForFunction(id => document.querySelector(`[data-thm-load="${id}"]`)?.textContent.includes('Editor 1 Saved'), base.id);
    await page2.click(`[data-thm-load="${base.id}"]`);
    await page2.waitForFunction(() => document.querySelector('#thm-title')?.value === 'Editor 1 Saved');
    assert.deepEqual(errors, []);
  } finally {
    await page1.close();
    await page2.close();
  }
}

async function check314RedPngPersistenceAndMissingWarning(browser, origin) {
  const redPng = await makeRedPng();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.route('**/api/studio/projects', r => r.fulfill({ json: { result: [{ id: 'proj_314', title: 'Project 314' }] } }));
    await page.goto(origin + '/#studio');
    await page.waitForSelector('#studio-project-select option[value="proj_314"]', { state: 'attached' });
    await Promise.all([
      page.waitForResponse(r => r.url().includes('/api/studio/thumbnails') && r.request().method() === 'GET'),
      page.selectOption('#studio-project-select', 'proj_314')
    ]);
    await page.click('[data-studio-tab="thumbnails"]');
    await page.waitForSelector('#thm-reset');
    page.once('dialog', d => d.accept());
    await page.click('#thm-reset');
    await page.fill('#thm-title', 'Red Pixel Cover');

    // Upload solid red PNG via file input
    const [uploadRes] = await Promise.all([
      page.waitForResponse(r => r.url().includes('/api/studio/assets/upload') && r.request().method() === 'POST'),
      page.setInputFiles('#thm-img-upload', { name: 'red-solid.png', mimeType: 'image/png', buffer: redPng })
    ]);
    assert.ok(uploadRes.ok());
    const asset = (await uploadRes.json()).result;
    assert.ok(asset.id);
    await page.waitForSelector('[data-layer-select^="lyr_i_"]');

    // Save thumbnail and verify no base64 data URL stored in DB state
    const [saveRes] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/studio/thumbnails') && r.request().method() === 'POST'),
      page.click('#thm-save-project')
    ]);
    assert.ok(saveRes.ok());
    const saved = (await saveRes.json()).result;
    const rawState = JSON.stringify(saved.state);
    assert.ok(!rawState.includes('data:image/'), 'DB state must not contain base64 image data');
    assert.equal(saved.state.layers[0].assetId, asset.id);

    // Linked asset delete must return 409
    const delStatus = await page.evaluate(async id => {
      const r = await window.fetch('/api/studio/assets/' + encodeURIComponent(id), { method: 'DELETE' });
      return r.status;
    }, asset.id);
    assert.equal(delStatus, 409);

    // Fresh reload: reopen Thumbnails and inspect actual canvas pixels
    await page.reload();
    await page.waitForSelector('#studio-project-select option[value="proj_314"]', { state: 'attached' });
    await page.selectOption('#studio-project-select', 'proj_314');
    await page.click('[data-studio-tab="thumbnails"]');
    await page.waitForSelector(`[data-thm-load="${saved.id}"]`);
    await page.click(`[data-thm-load="${saved.id}"]`);
    await page.waitForFunction(() => {
      const c = document.querySelector('#thumb-canvas');
      if (!c) return false;
      const ctx = c.getContext('2d');
      const d = ctx.getImageData(120, 120, 1, 1).data;
      return d[0] > 230 && d[1] < 25 && d[2] < 25;
    });

    // Export PNG and verify actual decoded red pixel
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#thm-export-png')
    ]);
    const buf = await readFile(await dl.path());
    const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
    const px = (120 * info.width + 120) * info.channels;
    assert.ok(data[px] > 230 && data[px + 1] < 25 && data[px + 2] < 25, `expected red pixel in exported PNG, got ${data[px]},${data[px + 1]},${data[px + 2]}`);

    // Simulate missing asset (404) -> warning banner shown
    await page.route(`**/api/studio/assets/${asset.id}/file*`, route => route.fulfill({ status: 404, body: 'missing' }));
    await page.reload();
    await page.waitForSelector('#studio-project-select option[value="proj_314"]', { state: 'attached' });
    await page.selectOption('#studio-project-select', 'proj_314');
    await page.click('[data-studio-tab="thumbnails"]');
    await page.waitForSelector(`[data-thm-load="${saved.id}"]`);
    await page.click(`[data-thm-load="${saved.id}"]`);
    await page.waitForSelector('#thm-missing-warning:not(.hidden)');
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function check315WizardDraftRecovery(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  const genPosts = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => {
    if (r.method() === 'POST' && r.url().includes('/api/generate')) genPosts.push(r.url());
  });
  try {
    // 1. Local-only draft (ensure server draft from earlier suite tests is cleared first)
    await page.goto(origin + '/#overview');
    await page.evaluate(async () => {
      await window.fetch('/api/studio/drafts/wizard_latest', { method: 'DELETE' });
      window.localStorage.setItem('yaa_wizard_incomplete_draft', JSON.stringify({
        creationPath: 'script',
        topic: 'Local Only Topic',
        format: 'explainer',
        savedAt: '2026-12-30T10:00:00.000Z'
      }));
    });
    await page.reload();
    await page.evaluate(() => document.querySelector('#generate-dialog')?.showModal());
    await page.waitForSelector('#wizard-draft-banner:not(.hidden)');
    assert.equal(await page.inputValue('#generate-form [name="topic"]'), '', 'Must NOT auto-fill before Resume');
    await page.click('#wizard-draft-resume');
    assert.equal(await page.inputValue('#generate-form [name="topic"]'), 'Local Only Topic');
    assert.equal(await page.getAttribute('.seg-btn[data-wizard-path="script"]', 'aria-pressed'), 'true');
    assert.match(await page.locator('#wizard-summary').innerText(), /script/i);

    // 2. Server-only draft
    await page.evaluate(() => window.localStorage.removeItem('yaa_wizard_incomplete_draft'));
    await page.evaluate(async () => {
      await window.fetch('/api/studio/drafts/wizard_latest', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payload: {
            creationPath: 'storyboard',
            topic: 'Server Only Topic',
            savedAt: '2026-12-30T12:00:00.000Z'
          }
        })
      });
    });
    await page.reload();
    await page.evaluate(() => document.querySelector('#generate-dialog')?.showModal());
    await page.waitForSelector('#wizard-draft-banner:not(.hidden)');
    assert.equal(await page.inputValue('#generate-form [name="topic"]'), '');
    await page.click('#wizard-draft-resume');
    assert.equal(await page.inputValue('#generate-form [name="topic"]'), 'Server Only Topic');

    // 3. Both exist: newest wins & Discard clears local + DELETEs server
    await page.evaluate(() => {
      window.localStorage.setItem('yaa_wizard_incomplete_draft', JSON.stringify({
        creationPath: 'manual',
        topic: 'Newer Local Topic',
        savedAt: new Date(Date.now() + 60000).toISOString()
      }));
    });
    await page.reload();
    await page.evaluate(() => document.querySelector('#generate-dialog')?.showModal());
    await page.waitForSelector('#wizard-draft-banner:not(.hidden)');
    await page.click('#wizard-draft-resume');
    assert.equal(await page.inputValue('#generate-form [name="topic"]'), 'Newer Local Topic');

    await page.reload();
    await page.evaluate(() => document.querySelector('#generate-dialog')?.showModal());
    await page.waitForSelector('#wizard-draft-banner:not(.hidden)');
    const [delReq] = await Promise.all([
      page.waitForResponse(r => r.url().includes('/api/studio/drafts/wizard_latest') && r.request().method() === 'DELETE'),
      page.click('#wizard-draft-discard')
    ]);
    assert.ok(delReq.ok());
    assert.equal(await page.evaluate(() => window.localStorage.getItem('yaa_wizard_incomplete_draft')), null);
    assert.deepEqual(genPosts, [], 'Must never auto-generate');
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function check316And317Subtitles(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.route('**/api/studio/projects', r => r.fulfill({ json: { result: [{ id: 'proj_317', title: 'Project 317' }] } }));
    // Fail GET subtitles with 503
    let failGet = true;
    await page.route('**/api/studio/projects/proj_317/subtitles', route => {
      if (route.request().method() === 'GET' && failGet) {
        return route.fulfill({ status: 503, json: { error: 'Subtitle DB unavailable' } });
      }
      return route.continue();
    });
    await page.goto(origin + '/#studio');
    await page.waitForSelector('#studio-project-select option[value="proj_317"]', { state: 'attached' });
    await page.selectOption('#studio-project-select', 'proj_317');
    await page.click('[data-studio-tab="audio"]');
    await page.waitForSelector('#sub-load-retry');
    assert.equal(await page.locator('#sub-save-btn').count(), 0, 'Save button hidden/blocked while unloaded');

    // Export Center must block subtitles_srt/vtt while unloaded
    await page.click('[data-studio-tab="exports"]');
    await page.click('[data-exp-run="subtitles_srt"]');
    await page.locator('#toast').filter({ hasText: /not loaded/i }).waitFor();

    // Retry succeeds
    await page.click('[data-studio-tab="audio"]');
    failGet = false;
    await page.click('#sub-load-retry');
    await page.waitForSelector('#sub-add');

    // #317 reversed, equal, collapsed blocked while nonblocking warning stays separate
    await page.click('#sub-add');
    await page.fill('[data-cue-start]', '00:00:05.000');
    await page.fill('[data-cue-end]', '00:00:02.000');
    await page.locator('[data-cue-end]').blur();
    assert.match(await page.locator('#cue-error-0').innerText(), /after start/i);

    await page.fill('[data-cue-start]', '00:00:02.000');
    await page.fill('[data-cue-end]', '00:00:02.000');
    await page.locator('[data-cue-end]').blur();
    assert.match(await page.locator('#cue-error-0').innerText(), /after start/i);

    // Fix timing to valid short cue with fast text -> warning (nonblocking), NOT error
    await page.fill('[data-cue-start]', '00:00:00.000');
    await page.fill('[data-cue-end]', '00:00:00.500');
    await page.locator('[data-cue-end]').blur();
    await page.fill('[data-cue-text]', 'This line is intentionally very fast for reading speed warning check');
    assert.equal(await page.locator('#cue-error-0').innerText(), '');
    assert.match(await page.locator('#studio-panel-audio .callout[role="status"]').innerText(), /Warning \(nonblocking\)/i);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function check320BlankCanvasAnd321DuplicateHistory(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.route('**/api/studio/projects', r => r.fulfill({ json: { result: [{ id: 'proj_320', title: 'Project 320' }] } }));
    await page.goto(origin + '/#studio');
    await page.waitForSelector('#studio-project-select option[value="proj_320"]', { state: 'attached' });
    await Promise.all([page.waitForResponse(r => r.url().includes('/api/studio/thumbnails')), page.selectOption('#studio-project-select', 'proj_320')]);
    await page.click('[data-studio-tab="thumbnails"]');
    await page.waitForSelector('#thumb-canvas');

    // #321 Duplicate -> Undo -> Redo restores copy, selection, order, position, pixels
    const layers = () => page.locator('[data-layer-select]').evaluateAll(els => els.map(e => e.dataset.layerSelect));
    const canvasData = () => page.locator('#thumb-canvas').evaluate(c => c.toDataURL());
    const beforeLayers = await layers();
    assert.equal(beforeLayers.length, 2);

    await page.click('#lyr-dup');
    const dupLayers = await layers();
    assert.equal(dupLayers.length, 3);
    const dupId = dupLayers[0];
    const dupPixels = await canvasData();
    const dupSelected = await page.locator('.studio-layer-item.active').getAttribute('data-layer-select');
    assert.equal(dupSelected, dupId);

    await page.click('#thm-undo');
    assert.deepEqual(await layers(), beforeLayers);
    await page.click('#thm-redo');
    assert.deepEqual(await layers(), dupLayers);
    assert.equal(await canvasData(), dupPixels);
    assert.equal(await page.locator('.studio-layer-item.active').getAttribute('data-layer-select'), dupId);

    // Undo -> new edit clears stale redo
    await page.click('#thm-undo');
    await page.click('#thm-add-circle');
    assert.equal(await page.isDisabled('#thm-redo'), true, 'Stale redo must be cleared after new edit');

    // #320 Reset -> Save -> Reload stays blank (no starter art)
    page.once('dialog', d => d.accept());
    await page.click('#thm-reset');
    assert.equal((await layers()).length, 0);
    await page.fill('#thm-title', 'Blank Via Reset');
    const [resetSave] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/studio/thumbnails') && r.request().method() === 'POST'),
      page.click('#thm-save-project')
    ]);
    assert.ok(resetSave.ok());
    const resetObj = (await resetSave.json()).result;
    assert.equal(resetObj.state.blank, true);

    await page.reload();
    await page.waitForSelector('#studio-project-select option[value="proj_320"]', { state: 'attached' });
    await page.selectOption('#studio-project-select', 'proj_320');
    await page.click('[data-studio-tab="thumbnails"]');
    await page.waitForSelector(`[data-thm-load="${resetObj.id}"]`);
    await page.click(`[data-thm-load="${resetObj.id}"]`);
    assert.equal((await layers()).length, 0, 'Saved blank via reset must stay blank after reload');

    // #320 Add layer -> Delete last layer -> Save -> Reload stays blank
    await page.click('#thm-add-rect');
    assert.equal((await layers()).length, 1);
    await page.click('#lyr-del');
    assert.equal((await layers()).length, 0);
    await page.fill('#thm-title', 'Blank Via Delete');
    const [delSave] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/studio/thumbnails') && r.request().method() === 'POST'),
      page.click('#thm-save-project')
    ]);
    assert.ok(delSave.ok());
    await page.reload();
    await page.waitForSelector('#studio-project-select option[value="proj_320"]', { state: 'attached' });
    await page.selectOption('#studio-project-select', 'proj_320');
    await page.click('[data-studio-tab="thumbnails"]');
    await page.waitForSelector(`[data-thm-load="${resetObj.id}"]`);
    await page.click(`[data-thm-load="${resetObj.id}"]`);
    assert.equal((await layers()).length, 0, 'Saved blank via last-layer delete must stay blank');
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function checkQualityPassAssertions(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 320, height: 700 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(origin + '/#settings', { waitUntil: 'networkidle' });
    // Settings char counters match pre-filled inputs
    const nameLen = await page.locator('input[name="channelName"]').evaluate(el => el.value.length);
    const nameCounter = await page.locator('input[name="channelName"] + .char-counter').textContent();
    assert.ok(nameLen > 0, 'channelName should be prefilled');
    assert.ok(nameCounter.startsWith(`${nameLen} /`), `Expected counter starting with "${nameLen} /", got "${nameCounter}"`);

    // Human-readable identity binding status
    const binding = await page.locator('#profile-identity-status').textContent();
    assert.doesNotMatch(binding, /unlinked_pending_creator_confirmation/);

    // Disabled Setup Mode generate button has tooltip explanation
    const genTitle = await page.getAttribute('#generate-button', 'title');
    assert.ok(genTitle && /Setup Mode/i.test(genTitle), 'Disabled generate button needs Setup Mode explanation');

    // Empty Character Master selector has placeholder option
    await page.evaluate(() => { window.location.hash = '#visuals'; });
    await page.waitForSelector('#proof-master');
    const optText = await page.locator('#proof-master option').first().textContent();
    assert.match(optText, /No Character Masters yet/i);

    // Script editor textarea has aria-label
    await page.evaluate(() => { window.location.hash = '#studio'; });
    await page.waitForSelector('#scr-body');
    assert.equal(await page.getAttribute('#scr-body', 'aria-label'), 'Script body');

    // 320px width sweep across Studio exports tab has no horizontal overflow
    await page.click('[data-studio-tab="exports"]');
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `Expected <=1px overflow at 320px on studio_exports, got ${overflow}`);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function checkEditingSafety(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 375, height: 850 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  try {
    await page.goto(origin + '/#studio');
    const body = page.locator('#scr-body');
    await body.waitFor();
    const long = Array.from({ length: 150 }, (_, i) => `${i} اردو · العربية · 字幕 🎬`).join('\n\n');
    await body.fill(long);
    await page.locator('.studio-para-list').getByText('Next', { exact: true }).click();
    await page.click('[data-para-idx="60"]');
    assert.equal(await body.evaluate(el => el.selectionStart), long.indexOf('60 اردو'));
    await page.fill('#scr-note', 'Preserve revision context');
    await page.selectOption('#scr-pace', '190');
    assert.equal(await page.textContent('#scr-pace-label'), '190');
    await page.locator('#scr-import-file').setInputFiles({ name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.from('   ') });
    await page.locator('#toast').filter({ hasText: 'Draft kept' }).waitFor();
    assert.equal(await body.inputValue(), long);
    await body.fill('[SCENE 7]\nSpeech');
    await page.click('#scr-insert-scene');
    assert.match(await body.inputValue(), /\[SCENE 8\]/);
    const tab = page.locator('[data-studio-tab="script"]');
    await tab.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.studioTab), 'thumbnails');
    await page.keyboard.press('Home');
    assert.equal(await page.inputValue('#scr-note'), 'Preserve revision context');
    await page.click('[data-studio-tab="audio"]');
    const raw = '1\n00:00:00,000 --> 00:00:09,000\nOne\nTwo Three\nFour\n \n2\n00:00:01,000 --> 00:00:02,000\nLast';
    await page.locator('#sub-import-file').setInputFiles({ name: 'text.srt', mimeType: 'text/plain', buffer: Buffer.from(raw) });
    await page.locator('[data-cue-text]').nth(1).waitFor();
    await page.locator('[data-cue-text]').first().fill('Here\nNow Three\nFour');
    assert.equal(await page.textContent('#studio-sub-live'), 'Here\nNow Three\nFour');
    await page.locator('[data-cue-split]').first().click();
    assert.equal(await page.locator('[data-cue-text]').first().inputValue(), 'Here\nNow');
    await page.click('#sub-add');
    assert.equal(await page.locator('[data-cue-start]').last().inputValue(), '00:00:09.100');
    await page.evaluate(() => {
      const jobs = Array.from({ length: 9 }, (_, i) => ({ id: 'job' + i, status: 'failed', stage: 'script' }));
      window.renderJobs(jobs);
      const picker = document.querySelector('[data-resume-stage-for="job8"]');
      picker.value = 'seo';
      picker.dispatchEvent(new window.Event('change'));
      window.renderJobs(jobs);
    });
    assert.equal(await page.inputValue('[data-resume-stage-for="job8"]'), 'seo');
    const proof = await page.evaluate(() => {
      const form = document.querySelector('#strategy-form');
      const original = { objective: 'old', audience: 'previous' };
      window.renderOperator(original, [], {});
      form.elements.objective.value = 'new';
      form.elements.objective.dispatchEvent(new window.Event('input', { bubbles: true }));
      form.elements.audience.value = 'edited';
      window.renderOperator(original, [], {});
      const edits = [form.elements.objective.value, form.elements.audience.value];
      document.querySelector('#discard-strategy').click();
      window.renderOperator(original, [], {});
      const candidates = [{productionId:'p1'}, {productionId:'p2'}];
      window.renderGrowthExperiments({ candidates });
      const picker = document.querySelector('#experiment-candidate');
      picker.value = 'p2';
      window.renderGrowthExperiments({ candidates, experiments: [{id:'plan', status:'draft', arms:[{id:'control'}]}] });
      const text = document.querySelector('#growth-experiments').textContent;
      const card = document.createElement('div');
      card.innerHTML = '<input type="datetime-local" data-short-field="publishTime">';
      const date = card.firstChild;
      date.dataset.original = '2032-07-01T04:07:53.623Z';
      date.value = window.toLocalInput(date.dataset.original);
      const exactTime = window.shortFormData(card).publishTime;
      date.value = '';
      let rejected = false;
      try { window.shortFormData(card); } catch { rejected = true; }
      return { edits, restored:form.elements.objective.value, selected:picker.value, text, exactTime, rejected };
    });
    assert.deepEqual(proof.edits, ['new','edited']);
    assert.equal(proof.restored, 'old');
    assert.equal(proof.selected,'p2');
    assert.match(proof.text, /No CTR data/);
    assert.match(proof.text, /Cancel plan/);
    assert.equal(proof.exactTime,'2032-07-01T04:07:53.623Z');
    assert.ok(proof.rejected);
    await page.route('**/api/flowpilot/local/status',route=>route.fulfill({json:{result:{
      connected:true,jobs:[{id:'new-job',sceneId:'scene',productionId:'p',state:'prepared',
        contract:{prompt:'new prompt',fields:{},references:[]}}]
    }}}));
    const review = await page.evaluate(async()=>{
      const node=document.createElement('div');
      node.innerHTML=renderFlowpilotScene({id:'p',scenes:[]},{id:'scene'},0);
      document.body.appendChild(node);
      const check=node.querySelector('[data-flowpilot-requirements]');
      check.checked=true;
      await refreshFlowpilotConnection();
      const reset=!check.checked;
      check.checked=true;
      await refreshFlowpilotConnection();
      const heartbeat=check.checked;
      const current=node.querySelector('[data-flowpilot-scene]').dataset.flowpilotJob;
      const changed=node.textContent.includes('new prompt');
      node.remove();
      const alignment=renderManualAlignmentCard({timing:{duration:3}},{
        segments:[{start:0,end:2,reviewed:true},{start:1,end:3,reviewed:true}]
      },true);
      const summary=renderManualShotBody({total:5,counts:{totalImages:4,completed:3,approved:1,rejected:1,missing:1}});
      ui.engagementVideoId='v1';
      ui.engagementDetail={videoId:'v1',insight:{analysisMethod:'fallback'},comments:[{commentId:'parent',flags:['spam']}],
        drafts:[{id:'d',commentId:'parent',draftText:'original',status:'pending'}]};
      renderEngagementDetail();
      const text=document.querySelector('[data-reply-text]');
      text.value='hand edit';text.dispatchEvent(new Event('input',{bubbles:true}));
      const disabled=document.querySelector('[data-reply-approve]').disabled&&document.querySelector('#engagement-draft-button').disabled;
      ui.engagementDetail.insight=null;
      renderEngagementDetail();
      const empty=!document.querySelector('[data-reply-text]');
      ui.engagementDetail.insight={analysisMethod:'fallback'};
      renderEngagementDetail();
      return [current,changed,reset&&heartbeat,alignment.includes('1 require attention'),
        summary.includes('1 pending review'),disabled,empty,document.querySelector('[data-reply-text]').value];
    });
    assert.deepEqual(review,['new-job',true,true,true,true,true,true,'hand edit']);
  } finally { await page.close(); }
}

async function run() {
  const origin = process.env.STUDIO_ACCEPTANCE_URL;
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await chromium.launch();
  try {
    await check312OwnershipAndCopy(browser, origin);
    await check313TwoEditorConflict(browser, origin);
    await check314RedPngPersistenceAndMissingWarning(browser, origin);
    await check315WizardDraftRecovery(browser, origin);
    await check316And317Subtitles(browser, origin);
    await check320BlankCanvasAnd321DuplicateHistory(browser, origin);
    await checkQualityPassAssertions(browser, origin);
    await checkEditingSafety(browser, origin);
    console.log('Creator Tools ownership, recovery, multilingual editing, keyboard and job selection checks passed');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
