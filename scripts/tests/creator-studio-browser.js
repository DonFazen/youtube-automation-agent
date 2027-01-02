// Run only from dashboard-suite in its throwaway Setup Mode server.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { formatVTT } = require('../../utils/creator-studio-service');

async function exportSrt(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#sub-export-srt')]);
  return readFile(await download.path(), 'utf8');
}

async function exportVtt(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#sub-export-vtt')]);
  return readFile(await download.path(), 'utf8');
}

async function checkLayerHistory(page) {
  const text = 'lyr_text_1', shape = 'lyr_shape_1';
  const layers = () => page.locator('[data-layer-select]').evaluateAll(items => items.map(el => el.dataset.layerSelect));
  const pixels = () => page.locator('#thumb-canvas').evaluate(el => el.toDataURL());
  const check = async (order, selected, image) => {
    assert.deepEqual(await layers(), order);
    assert.deepEqual(await page.locator('[data-layer-select].active').evaluateAll(items => items.map(el => el.dataset.layerSelect)), selected ? [selected] : []);
    if (image) assert.ok(await pixels() === image, 'canvas should match the layer order');
  };
  const undo = () => page.click('#thm-undo');
  const redo = () => page.click('#thm-redo');
  const initial = await pixels();
  await check([text, shape], text);
  await page.click('#lyr-dup');
  const [copy] = await layers();
  const duplicated = await pixels();
  assert.ok(duplicated !== initial, 'the offset copy should change the canvas');
  await check([copy, text, shape], copy);
  await undo();
  await check([text, shape], text, initial);
  await redo();
  await check([copy, text, shape], copy, duplicated);

  const saved = page.waitForResponse(r => r.url().endsWith('/studio/thumbnails') && r.request().method() === 'POST');
  await page.click('#thm-save-project');
  const [, original, restored] = (await saved).request().postDataJSON().state.layers;
  assert.equal(restored.id, copy);
  assert.equal(restored.x, original.x + 30);
  assert.equal(restored.y, original.y + 30);
  await page.locator('#toast').filter({ hasText: 'Saved thumbnail project' }).waitFor();
  await undo();
  await check([text, shape], text, initial);

  await page.click('#lyr-down');
  const behind = await pixels();
  assert.ok(behind !== initial, 'the overlapping layers should paint in reverse order');
  await check([shape, text], text);
  assert.ok(await page.isDisabled('#thm-redo'), 'a new layer move must invalidate the old duplicate redo');
  await check([shape, text], text, behind);
  assert.ok(await page.isDisabled('#lyr-down'));
  await page.dispatchEvent('#lyr-down', 'click');
  await undo();
  await check([text, shape], text, initial);
  await redo();
  await check([shape, text], text, behind);
  await page.click('#lyr-up');
  await check([text, shape], text, initial);
  assert.ok(await page.isDisabled('#lyr-up'));
  await page.dispatchEvent('#lyr-up', 'click');
  await undo();
  await check([shape, text], text, behind);
  await redo();
  await check([text, shape], text, initial);

  await page.click('#lyr-del');
  await check([shape], shape);
  await undo();
  await check([text, shape], text, initial);
  await redo();
  await check([shape], shape);
  await page.click('#lyr-del');
  await check([], null);
  await undo();
  await check([shape], shape);
  await redo();
  await check([], null);
  await undo();
  await undo();
  await page.click(`[data-layer-select="${shape}"]`);
  await page.click('#lyr-del');
  await check([text], text);
  await undo();
  await check([text, shape], shape, initial);
  await page.click('#thm-add-rect');
  const [added] = await layers();
  await check([added, text, shape], added);
  await undo();
  await check([text, shape], shape, initial);
  await redo();
  await check([added, text, shape], added);
}

async function checkThumbnailDrag(page) {
  const canvas = page.locator('#thumb-canvas');
  const snapshot = () => canvas.evaluate(el => el.toDataURL());
  for (const end of ['pointercancel', 'lostpointercapture', 'pointerup']) {
    await canvas.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await canvas.boundingBox();
    const before = await snapshot();
    await page.mouse.move(x + width / 3, y + height / 3);
    await page.mouse.down();
    await page.mouse.move(x + width / 2, y + height / 2);
    const moved = await snapshot();
    assert.ok(moved !== before, 'the selected layer should move');
    if (end !== 'pointerup') await canvas.dispatchEvent(end, { pointerId: 1 });
    else await page.mouse.up();
    await page.mouse.move(x + width * 0.6, y + height * 0.6);
    assert.ok(await snapshot() === moved, `movement after ${end} changed the layer`);
    if (end !== 'pointerup') await page.mouse.up();
    await canvas.dispatchEvent('lostpointercapture', { pointerId: 1 });
    await page.click('#thm-undo');
    assert.ok(await snapshot() === before, `one undo should reverse the drag after ${end}`);
  }
}

async function checkLiveSubtitleStyle(page) {
  await page.click('#sub-add');
  const audio = await page.locator('#studio-audio-el').elementHandle();
  // A silent stream keeps the player running without an audio asset or device.
  await audio.evaluate(async el => {
    const context = new window.AudioContext();
    el.srcObject = context.createMediaStreamDestination().stream;
    el.muted = true;
    await context.resume();
    await el.play();
  });
  const preview = page.locator('#studio-sub-live');
  await page.fill('#sub-style-color', '#ff0000');
  assert.equal(await preview.evaluate(el => el.style.color), 'rgb(255, 0, 0)');
  await page.fill('#sub-style-bg', '#123456');
  assert.equal(await preview.evaluate(el => el.style.backgroundColor), 'rgba(18, 52, 86, 0.8)');
  const size = page.locator('#sub-style-size');
  for (const [typed, applied] of [['100', '72'], ['9', '12'], ['12', '12'], ['72', '72'], ['', '28']]) {
    await size.fill(typed);
    assert.equal(await preview.evaluate(el => el.style.fontSize), applied + 'px');
    await size.press('Tab');
    assert.equal(await size.inputValue(), applied);
  }
  await size.fill('');
  await size.press('3');
  assert.equal(await size.inputValue(), '3', 'allow a second digit before clamping');
  await size.press('6');
  assert.equal(await preview.evaluate(el => el.style.fontSize), '36px');
  assert.ok(await audio.evaluate(el => el === document.querySelector('#studio-audio-el') && !el.paused));

  const [vtt] = await Promise.all([page.waitForEvent('download'), page.click('#sub-export-vtt')]);
  const styled = await readFile(await vtt.path(), 'utf8');
  assert.match(styled, /font-size: 36px;/);
  assert.match(styled, /color: #ff0000;/i);
  assert.match(styled, /background-color: #123456;/i);
  assert.equal(await exportSrt(page), '1\n00:00:00,000 --> 00:00:03,000\nNew subtitle line\n');
}

async function checkCueSplit(page) {
  await page.click('#sub-add');
  const cue = page.locator('[data-cue-text]');
  const split = page.locator('[data-cue-split]');
  for (const text of ['Hello', '電車が出発しました。', '  Hello  ', '   ']) {
    await cue.fill(text);
    await split.click();
    assert.equal(await cue.count(), 1);
    assert.equal(await cue.inputValue(), text);
    assert.match(await page.locator('#toast').innerText(), /two words/i);
    assert.equal(await exportSrt(page), `1\n00:00:00,000 --> 00:00:03,000\n${text.trim()}\n`);
  }
  await cue.fill('The last train left');
  await split.click();
  assert.equal(await exportSrt(page),
    '1\n00:00:00,000 --> 00:00:01,500\nThe last\n\n2\n00:00:01,500 --> 00:00:03,000\ntrain left\n');

  const picker = page.locator('#sub-import-file');
  const load = async (name, text, count) => {
    await picker.setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
    await page.locator('#toast').filter({ hasText: `Imported ${count} subtitle` }).waitFor();
  };
  const times = () => page.locator('[data-cue-start], [data-cue-end]').evaluateAll(fields => fields.map(field => field.value));

  const oneMsSrt = '1\n00:00:00,000 --> 00:00:00,001\nTwo words\n';
  await load('one-ms.srt', oneMsSrt, 1);
  await split.click();
  assert.equal(await cue.count(), 1);
  assert.equal(await cue.inputValue(), 'Two words');
  assert.match(await page.locator('#toast').innerText(), /2 ms/i);
  assert.deepEqual(await times(), ['00:00:00.000', '00:00:00.001']);
  assert.equal(await exportSrt(page), oneMsSrt);

  const twoMsSrt = '1\n00:00:00,000 --> 00:00:00,002\nTwo words\n';
  await load('two-ms.srt', twoMsSrt, 1);
  await split.click();
  assert.equal(await cue.count(), 2);
  assert.deepEqual(await times(), ['00:00:00.000', '00:00:00.001', '00:00:00.001', '00:00:00.002']);

  const expectedSplitSrt = '1\n00:00:00,000 --> 00:00:00,001\nTwo\n\n2\n00:00:00,001 --> 00:00:00,002\nwords\n';
  const exportedSrt = await exportSrt(page);
  assert.equal(exportedSrt, expectedSplitSrt);
  await load('roundtrip.srt', exportedSrt, 2);
  assert.deepEqual(await times(), ['00:00:00.000', '00:00:00.001', '00:00:00.001', '00:00:00.002']);
  assert.equal(await exportSrt(page), expectedSplitSrt);

  const exportedVtt = await exportVtt(page);
  assert.match(exportedVtt, /00:00:00\.000 --> 00:00:00\.001/);
  assert.match(exportedVtt, /00:00:00\.001 --> 00:00:00\.002/);
  await load('roundtrip.vtt', exportedVtt, 2);
  assert.deepEqual(await times(), ['00:00:00.000', '00:00:00.001', '00:00:00.001', '00:00:00.002']);
  assert.equal(await exportSrt(page), expectedSplitSrt);
}

async function checkCueSplitFormatting(page) {
  const draft = '1\n00:00:00,000 --> 00:00:03,001\nOne  two\nthree four\nfive\n\n' +
    '2\n00:00:04,000 --> 00:00:06,000\nA B\n  C D\n';
  await page.locator('#sub-import-file').setInputFiles({
    name: 'multiline.srt', mimeType: 'text/plain', buffer: Buffer.from(draft)
  });
  await page.locator('#toast').filter({ hasText: 'Imported 2 subtitle' }).waitFor();

  const split = page.locator('[data-cue-split]');
  await split.first().click();
  await split.last().click();
  const texts = await page.locator('[data-cue-text]').evaluateAll(fields => fields.map(field => field.value));
  assert.deepEqual(texts, ['One  two\nthree', 'four\nfive', 'A B', 'C D']);
  assert.equal(await exportSrt(page),
    '1\n00:00:00,000 --> 00:00:01,500\nOne  two\nthree\n\n2\n00:00:01,500 --> 00:00:03,001\nfour\nfive\n\n' +
    '3\n00:00:04,000 --> 00:00:05,000\nA B\n\n4\n00:00:05,000 --> 00:00:06,000\nC D\n');
}

async function checkCueImport(page) {
  const picker = page.locator('#sub-import-file');
  const cue = page.locator('[data-cue-text]').first();
  const upload = (name, text) => picker.setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  const selection = () => cue.evaluate(el => [el.selectionStart, el.selectionEnd]);

  const draft = '1\n00:00:00,000 --> 00:00:02,000\nFirst\n\n2\n00:00:02,000 --> 00:00:04,000\nSecond\n';
  await upload('draft.srt', draft);
  await page.locator('#toast').filter({ hasText: 'Imported 2 subtitle' }).waitFor();
  await cue.fill('Unsaved line');
  const before = draft.replace('First', 'Unsaved line');
  await cue.focus();
  await cue.evaluate(el => el.setSelectionRange(2, 6));
  await upload('notes.txt', 'No timestamps here');
  await page.locator('#toast').filter({ hasText: /no subtitle cues/i }).waitFor();
  assert.equal(await page.locator('[data-cue-text]').count(), 2);
  assert.equal(await cue.inputValue(), 'Unsaved line');
  assert.deepEqual(await selection(), [2, 6]);
  assert.equal(await page.locator('[data-cue-end]').last().inputValue(), '00:00:04.000');

  const prefix = '1\n00:00:00,000 --> 00:00:01,000\nHi';
  await upload('captions.srt', Buffer.concat([Buffer.from(prefix), Buffer.from([0xff])]));
  await page.locator('#toast').filter({ hasText: /UTF-8|Imported 1 subtitle/ }).waitFor();
  assert.equal(await cue.inputValue(), 'Unsaved line');
  assert.match(await page.locator('#toast').innerText(), /UTF-8/);
  assert.equal(await picker.inputValue(), '');
  assert.equal(await page.locator('[data-cue-text]').count(), 2);
  assert.deepEqual(await selection(), [2, 6]);
  assert.equal(await exportSrt(page), before);

  await upload('mixed.srt', draft.replace('00:00:02,000 -->', 'invalid -->'));
  await page.locator('#toast').filter({ hasText: /block 2|Imported 1 subtitle/i }).waitFor();
  assert.match(await page.locator('#toast').innerText(), /block 2/i);
  assert.equal(await exportSrt(page), before);

  const srt = `${prefix}\uFFFD\n`;
  await upload('captions.srt', srt);
  await page.locator('#toast').filter({ hasText: 'Imported 1 subtitle' }).waitFor();
  assert.equal(await exportSrt(page), srt);

  await upload('empty.vtt', 'WEBVTT\n\nNOTE no cues\n');
  await page.locator('#toast').filter({ hasText: /no subtitle cues/i }).waitFor();
  assert.equal(await exportSrt(page), srt);
  await upload('valid.vtt', 'WEBVTT\n\nNOTE editor note\n\n00:00:07.125 --> 00:00:08.500\n日本語\n');
  await page.locator('#toast').filter({ hasText: 'Imported 1 subtitle' }).waitFor();
  assert.equal(await exportSrt(page), '1\n00:00:07,125 --> 00:00:08,500\n日本語\n');
}

async function checkVttPlayback(page) {
  const texts = ['Step A --> Step B', 'Use <name> & 2 < 3', 'آج <آپ> & 日本語\nsecond line', 'End'];
  const time = (i, mark) => `00:00:0${i}${mark}000`;
  const srt = texts.map((text, i) => `${i + 1}\n${time(i, ',')} --> ${time(i + 1, ',')}\n${text}\n`).join('\n');
  const picker = page.locator('#sub-import-file');
  const upload = async (name, text) => {
    await page.locator('#toast').evaluate(el => { el.textContent = ''; });
    await picker.setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
    await page.locator('#toast').filter({ hasText: `Imported ${texts.length} subtitle` }).waitFor();
  };
  // What the browser's own WebVTT parser shows for each cue.
  const played = vtt => page.evaluate(async source => {
    const video = document.createElement('video');
    const track = document.createElement('track');
    const url = URL.createObjectURL(new window.Blob([source], { type: 'text/vtt' }));
    try {
      const loaded = new Promise((resolve, reject) => { track.onload = resolve; track.onerror = () => reject(new Error('track failed to load')); });
      video.append(track);
      document.body.append(video);
      track.track.mode = 'hidden';
      track.src = url;
      await loaded;
      return [...track.track.cues].map(cue => cue.getCueAsHTML().textContent);
    } finally {
      video.remove();
      URL.revokeObjectURL(url);
    }
  }, vtt);

  await upload('literal.srt', srt);
  const exported = await exportVtt(page);
  assert.deepEqual(await played(exported), texts);
  assert.deepEqual(await played(formatVTT(texts.map((text, i) => ({ start: i, end: i + 1, text })))), texts);
  await upload('again.vtt', exported);
  assert.deepEqual(await page.locator('[data-cue-text]').evaluateAll(items => items.map(el => el.value)), texts);
  assert.equal(await exportSrt(page), srt);
}

async function checkCueOffsets(page) {
  const load = async (text, count) => {
    await page.locator('#sub-import-file').setInputFiles({ name: 'times.srt', mimeType: 'text/plain', buffer: Buffer.from(text) });
    await page.locator('#toast').filter({ hasText: `Imported ${count} subtitle` }).waitFor();
  };
  const times = () => page.locator('[data-cue-start], [data-cue-end]').evaluateAll(fields => fields.map(field => field.value));

  // The second cue blocks the entire shift, including the safe first cue.
  await load('1\n00:00:02,000 --> 00:00:03,000\nLater\n\n2\n00:00:00,100 --> 00:00:00,200\nEarly\n', 2);
  await page.click('#sub-offset-neg');
  assert.deepEqual(await times(), ['00:00:02.000', '00:00:03.000', '00:00:00.100', '00:00:00.200']);
  assert.match(await page.locator('#toast').innerText(), /Cue 2.*before zero/);

  await page.click('#sub-offset-btn');
  assert.deepEqual(await times(), ['00:00:02.500', '00:00:03.500', '00:00:00.600', '00:00:00.700']);

  // An exact move to zero must preserve the 100 ms duration.
  await load('1\n00:00:00,500 --> 00:00:00,600\nShort\n', 1);
  await page.click('#sub-offset-neg');
  assert.equal(await exportSrt(page), '1\n00:00:00,000 --> 00:00:00,100\nShort\n');
}

async function checkCuePlayback(page) {
  const draft = '1\n00:00:00,000 --> 00:00:01,000\nA\n\n2\n00:00:01,000 --> 00:00:02,000\nB\n\n3\n00:00:03,000 --> 00:00:04,000\nC\n';
  const preview = page.locator('#studio-sub-live');
  const seek = time => page.locator('#studio-audio-el').evaluate((audio, seconds) => {
    audio.currentTime = seconds;
    audio.dispatchEvent(new window.Event('timeupdate'));
  }, time);

  await seek(1);
  await page.locator('#sub-import-file').setInputFiles({ name: 'adjacent.srt', mimeType: 'text/plain', buffer: Buffer.from(draft) });
  await page.locator('#toast').filter({ hasText: 'Imported 3 subtitle' }).waitFor();
  assert.equal(await preview.textContent(), 'B');

  const empty = 'Live subtitle preview synced to playback';
  for (const [time, expected] of [[0.999, 'A'], [1, 'B'], [2, empty], [2.5, empty], [3, 'C'], [0.5, 'A']]) {
    await seek(time);
    assert.equal(await preview.textContent(), expected);
  }
  assert.equal(await exportSrt(page), draft);
}

async function checkSceneBreakHistory(page) {
  const body = page.locator('#scr-body');
  const draft = 'Draft';
  const marker = '\n\n[SCENE 2]\n';
  await body.fill(draft);
  for (const pos of [draft.length, 0, 2]) {
    const expected = draft.slice(0, pos) + marker + draft.slice(pos);
    await body.evaluate((el, at) => el.setSelectionRange(at, at), pos);
    await page.click('#scr-insert-scene');
    assert.equal(await body.inputValue(), expected);
    const caret = pos + marker.length;
    assert.deepEqual(await body.evaluate(el => [document.activeElement === el, el.selectionStart, el.selectionEnd]), [true, caret, caret]);
    await page.click('#scr-redo');
    assert.equal(await body.inputValue(), expected);
    await page.click('#scr-undo');
    assert.equal(await body.inputValue(), draft);
    await page.click('#scr-redo');
    assert.equal(await body.inputValue(), expected);
    await page.click('#scr-undo');
  }
}

async function checkScriptImport(page) {
  const body = page.locator('#scr-body');
  const count = page.locator('#scr-chars');
  const before = await body.inputValue();
  const text = 'First\n\nSecond\n日本語';
  await page.locator('#scr-import-file').setInputFiles({
    name: 'paragraphs.txt', mimeType: 'text/plain', buffer: Buffer.from('First\r\n\r\nSecond\r日本語')
  });
  await page.locator('#toast').filter({ hasText: 'Imported paragraphs.txt' }).waitFor();
  assert.equal(await body.inputValue(), text);
  assert.equal(await count.textContent(), String([...text].length));

  await page.click('#scr-undo');
  assert.equal(await body.inputValue(), before);
  await page.locator('#scr-import-file').setInputFiles({
    name: 'invalid.txt', mimeType: 'text/plain', buffer: Buffer.from([0xff])
  });
  await page.locator('#toast').filter({ hasText: 'valid UTF-8' }).waitFor();
  await page.click('#scr-redo');
  assert.equal(await body.inputValue(), text);

  const saved = page.waitForResponse(r => r.url().endsWith('/scripts') && r.request().method() === 'POST');
  await page.click('#scr-save-rev');
  const response = await saved;
  assert.ok(response.ok());
  assert.equal(response.request().postDataJSON().body, text);

  await page.locator('#toast').filter({ hasText: 'Saved script revision' }).waitFor();
  await body.fill(text + '!');
  assert.equal(await count.textContent(), String([...text].length + 1));
}

async function checkScriptRecovery(page) {
  const title = page.locator('#scr-title');
  const body = page.locator('#scr-body');
  const restore = page.locator('#scr-recover-yes');
  const savedTitle = await title.inputValue();
  const savedBody = await body.inputValue();
  for (const [name, text] of [['Title only', savedBody], [savedTitle, ''], [savedTitle, savedBody]]) {
    await title.fill(name);
    await body.fill(text);
    await page.locator('#studio-save-status').filter({ hasText: /^Draft autosaved / }).waitFor();
    await page.reload();
    await page.waitForFunction(value => document.querySelector('#scr-body')?.value === value, savedBody);
    if (name === savedTitle && text === savedBody) {
      assert.equal(await restore.count(), 0);
    } else {
      assert.equal(await restore.count(), 1);
      await restore.click();
      assert.equal(await title.inputValue(), name);
      assert.equal(await body.inputValue(), text);
    }
  }
}

async function checkRecoverySettings(page) {
  const body = page.locator('#scr-body');
  const language = page.locator('#scr-lang');
  const direction = page.locator('#scr-dir');
  const pace = page.locator('#scr-pace');
  await language.selectOption('ur');
  await direction.selectOption('rtl');
  await pace.selectOption('110');
  await body.fill('یہ ایک مثال ہے '.repeat(10));
  const estimate = await page.locator('#scr-est').textContent();
  await page.locator('#studio-save-status').filter({ hasText: /^Draft autosaved / }).waitFor();
  await page.reload();
  await page.click('#scr-recover-yes');
  assert.equal(await language.inputValue(), 'ur');
  assert.equal(await direction.inputValue(), 'rtl');
  assert.equal(await body.getAttribute('dir'), 'rtl');
  assert.equal(await pace.inputValue(), '110');
  assert.equal(await page.locator('#scr-est').textContent(), estimate);

  const saved = page.waitForResponse(r => r.url().endsWith('/scripts') && r.request().method() === 'POST');
  await page.click('#scr-save-rev');
  const response = await saved;
  assert.ok(response.ok());
  const payload = response.request().postDataJSON();
  assert.deepEqual([payload.language, payload.direction, payload.paceWpm], ['ur', 'rtl', 110]);
  await page.locator('#toast').filter({ hasText: 'Saved script revision' }).waitFor();

  await page.evaluate(() => localStorage.setItem('yaa_script_draft_local_workspace', JSON.stringify({ body: 'Older draft' })));
  await page.reload();
  await page.click('#scr-recover-yes');
  assert.equal(await language.inputValue(), 'en');
  assert.equal(await direction.inputValue(), 'auto');
  assert.equal(await pace.inputValue(), '150');
}

async function checkRecoveryHistory(page) {
  const body = page.locator('#scr-body');
  const recovered = 'Recovered draft';
  await body.fill(recovered);
  await page.locator('#studio-save-status').filter({ hasText: /^Draft autosaved / }).waitFor();
  await page.reload();
  await page.locator('#scr-recover-yes').waitFor();
  await body.fill('Stale edit');
  await page.click('#scr-undo');
  await page.click('#scr-recover-yes');
  await page.click('#scr-redo');
  assert.equal(await body.inputValue(), recovered);
  await body.fill('New edit');
  await page.click('#scr-undo');
  assert.equal(await body.inputValue(), recovered);
  await page.click('#scr-redo');
  assert.equal(await body.inputValue(), 'New edit');
}

async function checkAutosave(page) {
  const key = 'yaa_script_draft_local_workspace';
  const drafts = '**/api/studio/drafts/**';
  const status = page.locator('#studio-save-status');
  const blockStorage = blocked => page.evaluate(block => {
    const storage = window.Storage.prototype;
    window.realSetItem ||= storage.setItem;
    storage.setItem = block ? () => { throw new window.DOMException('Blocked', 'SecurityError'); } : window.realSetItem;
  }, blocked);
  const original = await page.locator('#scr-body').inputValue();

  for (const [local, server, message, wizardMessage] of [
    [true, true, /^Draft autosaved /, 'Incomplete video draft saved.'],
    [true, false, /^Saved locally in browser$/, 'Saved draft locally in browser.'],
    [false, true, /^Saved on the server, not in this browser$/, 'Incomplete video draft saved.'],
    [false, false, /^Not saved\. Copy or download the script\.$/, 'Draft not saved.']
  ]) {
    await page.evaluate(name => window.localStorage.removeItem(name), key);
    await blockStorage(!local);
    if (!server) await page.route(drafts, route => route.abort());
    const text = `Draft with local ${local} and server ${server}`;
    await page.locator('#scr-body').fill(text);
    await status.filter({ hasText: message }).waitFor();
    assert.equal(await page.locator('#scr-body').inputValue(), text);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await status.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth), 'the status should fit on a phone');
    await page.setViewportSize({ width: 1280, height: 720 });
    // The browser still asks before the tab is closed.
    assert.equal(await page.evaluate(() => window.dispatchEvent(new window.Event('beforeunload', { cancelable: true }))), false);

    await page.evaluate(() => document.querySelector('#wizard-save-draft').click());
    await page.locator('#toast').filter({ hasText: wizardMessage }).waitFor();

    await page.unroute(drafts);
    await blockStorage(false);
    const stored = await page.evaluate(name => JSON.parse(window.localStorage.getItem(name)), key);
    assert.equal(stored?.body, local ? text : undefined);
  }
  // The draft is still editable after the double failure, and a successful retry clears the message.
  await page.locator('#scr-body').fill(original);
  await status.filter({ hasText: /^Draft autosaved / }).waitFor();
  assert.doesNotMatch(await status.innerText(), /Not saved/);
}

async function checkAutosaveProjectSwitch(page) {
  const body = page.locator('#scr-body');
  const status = page.locator('#studio-save-status');
  const select = page.locator('#studio-project-select');
  const autosaved = () => status.filter({ hasText: /^Draft autosaved / }).waitFor();
  const stored = id => page.evaluate(name => JSON.parse(window.localStorage.getItem(name)), `yaa_script_draft_${id}`);
  const showsScript = text => page.waitForFunction(value => document.querySelector('#scr-body')?.value === value, text);
  // Longer than the autosave delay, to see that nothing more is written.
  const settle = () => page.waitForTimeout(1300);

  await body.waitFor();
  const saved = await page.evaluate(async () => (await window.fetch('/api/studio/projects/local_workspace/scripts')).json());
  const savedBody = saved.result.revisions[0].body;
  const revision = { ...saved.result.revisions[0], title: 'Project B', body: 'Project B' };
  await page.route('**/api/studio/projects', route => route.fulfill({ json: { result: [{ id: 'project_b', title: 'Project B' }] } }));
  await page.route('**/api/studio/projects/project_b/scripts', route => route.fulfill({ json: { result: { ...saved.result, revisions: [revision] } } }));
  const recoveryB = { title: 'Project B', body: 'B unsaved', updatedAt: new Date().toISOString() };
  await page.evaluate(draft => window.localStorage.setItem('yaa_script_draft_project_b', JSON.stringify(draft)), recoveryB);
  await page.reload();
  await page.locator('#studio-project-select option[value="project_b"]').waitFor({ state: 'attached' });
  await showsScript(savedBody);

  const puts = [];
  page.on('request', request => {
    if (request.method() === 'PUT' && request.url().includes('/drafts/')) {
      const { productionId, payload } = request.postDataJSON();
      puts.push([decodeURIComponent(request.url().split('/').pop()), productionId, payload.body]);
    }
  });
  const switchTo = async (id, accept) => {
    page.once('dialog', dialog => (accept ? dialog.accept() : dialog.dismiss()));
    await select.selectOption(id);
  };

  // Staying keeps the edit and its autosave.
  await body.fill('A stays');
  await switchTo('project_b', false);
  assert.equal(await select.inputValue(), 'local_workspace');
  await autosaved();
  assert.equal(await body.inputValue(), 'A stays');
  assert.equal((await stored('local_workspace')).body, 'A stays');

  // Leaving within the autosave delay keeps the edit in A and leaves B alone.
  await body.fill('A leaves');
  await switchTo('project_b', true);
  await showsScript('Project B');
  await settle();
  assert.deepEqual(await stored('project_b'), recoveryB);
  assert.equal((await stored('local_workspace')).body, 'A leaves');
  assert.deepEqual(puts, [
    ['script_local_workspace', 'local_workspace', 'A stays'],
    ['script_local_workspace', 'local_workspace', 'A leaves']
  ]);
  assert.equal(await status.innerText(), 'Ready');
  assert.equal(await page.locator('#scr-recover-yes').count(), 1);

  await body.fill('B edited');
  await autosaved();
  assert.equal((await stored('project_b')).body, 'B edited');
  assert.deepEqual(puts.at(-1), ['script_project_b', 'project_b', 'B edited']);

  await switchTo('local_workspace', true);
  await showsScript(savedBody);
  await page.click('#scr-recover-yes');
  assert.equal(await body.inputValue(), 'A leaves');

  // Opening Creator Tools again loads the script too.
  await body.fill('A reopened');
  await page.evaluate(() => window.renderStudioTools());
  await settle();
  assert.equal((await stored('local_workspace')).body, 'A reopened');

  // A revision that already has the edit leaves no draft behind.
  await body.fill('A saved');
  await page.click('#scr-save-rev');
  await status.filter({ hasText: /^Saved rev / }).waitFor();
  await settle();
  assert.equal(await stored('local_workspace'), null);
  assert.equal(await page.locator('#scr-recover-yes').count(), 0);
}

async function checkFailedProjectLoad(page) {
  const body = page.locator('#scr-body');
  const retry = page.locator('#scr-load-retry');
  const status = page.locator('#studio-save-status');
  const select = page.locator('#studio-project-select');
  const showsScript = text => page.waitForFunction(value => document.querySelector('#scr-body')?.value === value, text);
  // Longer than the autosave delay, to see that nothing more is written.
  const settle = () => page.waitForTimeout(1300);

  await body.waitFor();
  const saved = await page.evaluate(async () => (await window.fetch('/api/studio/projects/local_workspace/scripts')).json());
  const savedBody = saved.result.revisions[0].body;
  const projectB = { result: { ...saved.result, revisions: [{ ...saved.result.revisions[0], title: 'Project B', body: 'Project B' }] } };
  let fails = true;
  let gate = null;
  await page.route('**/api/studio/projects', route => route.fulfill({ json: { result: [{ id: 'project_b', title: 'Project B' }] } }));
  await page.route('**/api/studio/projects/project_b/scripts', async route => {
    const failed = fails;
    await gate;
    await route.fulfill(failed ? { status: 503, json: { error: 'Unavailable' } } : { json: projectB });
  });
  await page.route('**/api/studio/exports', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    return route.fulfill({ json: { result: { fileName: 'project_b.txt' } } });
  });
  await page.reload();
  await page.locator('#studio-project-select option[value="project_b"]').waitFor({ state: 'attached' });
  await showsScript(savedBody);

  const drafts = [];
  // Everything that could change project B, on the server and in this browser.
  const writesToB = [];
  const draftOfB = () => page.evaluate(() => window.localStorage.getItem('yaa_script_draft_project_b'));
  const checkNothingWritten = async () => {
    assert.deepEqual(writesToB, []);
    assert.equal(await draftOfB(), null);
  };
  const exported = [];
  page.on('request', request => {
    if (request.method() !== 'GET' && !request.url().endsWith('/exports') && /project_b/.test(request.url() + request.postData())) writesToB.push(`${request.method()} ${request.url()}`);
    if (request.method() === 'PUT' && request.url().includes('/drafts/')) {
      const { productionId, payload } = request.postDataJSON();
      drafts.push([productionId, payload.body]);
    }
    if (request.method() === 'POST' && request.url().endsWith('/exports')) exported.push(request.postDataJSON());
  });
  const switchTo = async (id, { unsaved = false } = {}) => {
    if (unsaved) page.once('dialog', dialog => dialog.accept());
    await select.selectOption(id);
  };

  // With an edit that still waits for its autosave.
  await body.fill('Project A only');
  await switchTo('project_b', { unsaved: true });
  await retry.waitFor();
  assert.equal(await select.inputValue(), 'project_b');
  assert.equal(await body.count(), 0, 'no editor may be open for a project that did not load');
  assert.doesNotMatch(await page.locator('#studio-panel-script').innerText(), /Project A only/);
  assert.equal(await status.textContent(), 'Script not loaded');
  await settle();
  assert.deepEqual(drafts, [['local_workspace', 'Project A only']]);
  await checkNothingWritten();

  // An export leaves the text to the server instead of sending an empty or foreign one.
  await page.click('[data-studio-tab="exports"]');
  await page.click('[data-exp-run="script_txt"]');
  await page.locator('#toast').filter({ hasText: 'project_b.txt' }).waitFor();
  assert.equal(exported.at(-1).productionId, 'project_b');
  assert.equal('body' in exported.at(-1), false);
  await page.click('[data-studio-tab="script"]');

  // The first retry fails too, the second one works.
  await retry.click();
  await page.waitForFunction(() => document.activeElement?.id === 'scr-load-retry');
  fails = false;
  await retry.click();
  await showsScript('Project B');
  assert.equal(await status.innerText(), 'Ready');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'scr-body');
  await settle();
  await checkNothingWritten();
  await body.fill('B edited');
  await status.filter({ hasText: /^Draft autosaved / }).waitFor();
  assert.deepEqual(drafts.at(-1), ['project_b', 'B edited']);
  assert.equal(writesToB.length, 1);
  assert.equal(JSON.parse(await draftOfB()).body, 'B edited');
  await page.click('[data-studio-tab="exports"]');
  await page.click('[data-exp-run="script_txt"]');
  await page.waitForFunction(() => document.querySelector('#studio-panel-exports [data-exp-run]'));
  await page.click('[data-studio-tab="script"]');
  assert.equal(exported.at(-1).body, 'B edited');

  // Without an edit. The other project opens again as it was.
  await switchTo('local_workspace', { unsaved: true });
  await showsScript(savedBody);
  fails = true;
  await switchTo('project_b');
  await retry.waitFor();
  assert.equal(await body.count(), 0);
  await switchTo('local_workspace');
  await showsScript(savedBody);

  // While a project loads there is nothing to edit, and a late answer does not replace a newer choice.
  fails = false;
  for (const next of ['project_b', 'local_workspace']) {
    let release;
    gate = new Promise(resolve => { release = resolve; });
    await switchTo('project_b');
    await page.locator('#studio-panel-script').filter({ hasText: 'Loading script' }).waitFor();
    assert.equal(await body.count(), 0, 'the last script may not stay editable during a load');
    if (next === 'local_workspace') {
      await switchTo(next);
      await showsScript(savedBody);
    }
    release();
    await settle();
    assert.equal(await body.inputValue(), next === 'project_b' ? 'Project B' : savedBody);
    if (next === 'project_b') {
      await switchTo('local_workspace');
      await showsScript(savedBody);
    }
  }
  assert.equal(drafts.length, 2);
  assert.equal(writesToB.length, 1);
}

async function checkCueTimingRefresh(page) {
  const badge = page.locator('#studio-panel-audio .panel').nth(1).locator('.panel-heading .status');
  const fixture = '1\n00:00:00,000 --> 00:00:03,000\nHello\n';
  await page.locator('#sub-import-file').setInputFiles({ name: 'timing.srt', mimeType: 'text/plain', buffer: Buffer.from(fixture) });
  await page.locator('#toast').filter({ hasText: 'Imported 1 subtitle' }).waitFor();
  assert.match(await badge.textContent(), /^Valid timing$/);

  const end = page.locator('[data-cue-end]');
  const text = page.locator('[data-cue-text]');
  await end.evaluate(el => { el.dataset.kept = 'yes'; });
  await end.fill('00:00:00.000');
  await end.blur();
  assert.equal(await end.getAttribute('data-kept'), 'yes');
  assert.match(await badge.textContent(), /timing issue/);
  assert.match(await page.locator('#studio-panel-audio .callout').innerText(), /invalid timestamps/);

  await end.fill('00:00:03.000');
  await end.blur();
  assert.match(await badge.textContent(), /^Valid timing$/);
  assert.equal(await page.locator('#studio-panel-audio .callout').count(), 0);

  await end.fill('00:00:00.100');
  await end.blur();
  await text.evaluate(el => { el.dataset.kept = 'yes'; el.focus(); });
  await text.fill('This caption is far too long for a tenth of a second');
  assert.equal(await text.getAttribute('data-kept'), 'yes');
  assert.equal(await text.evaluate(el => el === document.activeElement), true);
  assert.match(await badge.textContent(), /timing issue/);
  assert.match(await page.locator('#studio-panel-audio .callout').innerText(), /cps/);
  await text.fill('Hi');
  assert.equal(await text.getAttribute('data-kept'), 'yes');
  assert.equal(await text.evaluate(el => el === document.activeElement), true);
  assert.match(await badge.textContent(), /^Valid timing$/);
  assert.equal(await page.locator('#studio-panel-audio .callout').count(), 0);
}

async function checkUnreadableCueTime(page) {
  const toast = page.locator('#toast');
  const downloads = [];
  const requests = [];
  const onDownload = download => downloads.push(download.suggestedFilename());
  const onRequest = request => { if (['PUT', 'POST'].includes(request.method()) && /\/(subtitles|exports)$/.test(request.url())) requests.push(request.url()); };
  const fixture = '1\n00:00:01,000 --> 00:00:03,000\nFirst line\n\n2\n00:00:04,000 --> 00:00:06,000\nSecond line\n';
  const openTab = tab => page.click(`[data-studio-tab="${tab}"]`);

  for (const [side, fixed, expected] of [
    ['start', '00:00:04.500', fixture.replace('00:00:04,000', '00:00:04,500')],
    ['end', '00:00:05.500', fixture.replace('00:00:06,000', '00:00:05,500')]
  ]) {
    await page.locator('#sub-import-file').setInputFiles({ name: 'times.srt', mimeType: 'text/plain', buffer: Buffer.from(fixture) });
    await toast.filter({ hasText: 'Imported 2 subtitle' }).waitFor();
    page.on('download', onDownload);
    page.on('request', onRequest);
    const field = page.locator(`[data-cue-${side}]`).nth(1);
    const error = page.locator('.cue-error').nth(1);
    const message = `Cannot read the ${side} time. Use HH:MM:SS.mmm, such as 00:01:05.500.`;
    const checkBlocked = async selector => {
      await toast.evaluate(el => { el.textContent = ''; });
      await page.click(selector);
      assert.equal(await toast.textContent(), `Subtitle cue 2: ${message}`, selector);
    };

    // Straight from typing to the button, so the field loses focus in the same click.
    await field.fill('bad');
    for (const button of ['#sub-export-srt', '#sub-export-vtt', '#sub-save-btn']) {
      await checkBlocked(button);
      assert.equal(await field.evaluate(el => el === document.activeElement), true, `${button} should lead back to the field`);
    }
    assert.equal(await field.inputValue(), 'bad');
    assert.equal(await field.getAttribute('aria-invalid'), 'true');
    assert.equal(await field.getAttribute('aria-describedby'), await error.getAttribute('id'));
    assert.equal(await error.innerText(), message);
    assert.equal(await page.locator('#studio-panel-audio [aria-invalid]').count(), 1);
    assert.match(await page.locator('#studio-panel-audio .callout').innerText(), /Cue 2: invalid timestamps/);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await error.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth), 'the error should fit on a phone');
    await page.setViewportSize({ width: 1280, height: 720 });

    // Split and merge would drop the field, and the old time would come back unnoticed.
    await checkBlocked('.studio-cue-row:nth-child(2) [data-cue-split]');
    await checkBlocked('.studio-cue-row:nth-child(1) [data-cue-merge]');
    assert.equal(await page.locator('.studio-cue-row').count(), 2);

    await openTab('exports');
    await checkBlocked('[data-exp-run="subtitles_srt"]');
    await checkBlocked('[data-exp-run="subtitles_vtt"]');
    await openTab('audio');
    assert.equal(await field.inputValue(), 'bad', 'a new render should keep the typed text');
    assert.equal(await error.innerText(), message);

    assert.deepEqual([downloads, requests], [[], []]);
    page.off('download', onDownload);
    page.off('request', onRequest);

    await field.fill(fixed);
    await field.blur();
    assert.equal(await field.getAttribute('aria-invalid'), null);
    assert.equal(await field.getAttribute('aria-describedby'), null);
    assert.equal(await error.textContent(), '');
    assert.equal(await page.locator('#studio-panel-audio .callout').count(), 0);
    assert.equal(await exportSrt(page), expected);
  }

  // Correcting one of two unreadable fields leaves the other one flagged, and both exports stay blocked until it is fixed too.
  const start = page.locator('[data-cue-start]').first();
  const end = page.locator('[data-cue-end]').first();
  const error = page.locator('.cue-error').first();
  await start.fill('one');
  await end.fill('two');
  await end.blur();
  assert.match(await error.innerText(), /^Cannot read the start and end time\./);
  await start.fill('00:00:01.250');
  await start.blur();
  assert.equal(await start.getAttribute('aria-invalid'), null);
  assert.equal(await end.getAttribute('aria-invalid'), 'true');
  assert.equal(await end.inputValue(), 'two');
  assert.match(await error.innerText(), /^Cannot read the end time\./);
  page.on('download', onDownload);
  for (const button of ['#sub-export-srt', '#sub-export-vtt']) {
    await toast.evaluate(el => { el.textContent = ''; });
    await page.click(button);
    assert.match(await toast.textContent(), /^Subtitle cue 1: Cannot read the end time\./, button);
  }
  assert.deepEqual(downloads, []);
  page.off('download', onDownload);
  await end.fill('00:00:02.750');
  await end.blur();
  assert.equal(await page.locator('#studio-panel-audio [aria-invalid]').count(), 0);
  assert.match(await exportSrt(page), /^1\n00:00:01,250 --> 00:00:02,750\nFirst line\n/);
  const [vtt] = await Promise.all([page.waitForEvent('download'), page.click('#sub-export-vtt')]);
  assert.match(await readFile(await vtt.path(), 'utf8'), /\n00:00:01\.250 --> 00:00:02\.750.*\nFirst line\n/);
}

async function checkFailedSubtitleLoad(page) {
  const select = page.locator('#studio-project-select');
  const caption = page.locator('[data-cue-text]');
  const retry = page.locator('#sub-load-retry');
  const saves = [];
  let fail = true;
  let gate;
  await page.route('**/api/studio/projects', route => route.fulfill({
    json: { result: [{ id: 'saved_captions', title: 'Saved captions' }, { id: 'empty_captions', title: 'Empty captions' }] }
  }));
  await page.route('**/api/studio/projects/saved_captions/subtitles', async route => {
    if (route.request().method() === 'PUT') {
      saves.push(route.request().postDataJSON());
      return route.fulfill({ json: { result: { revision: 8 } } });
    }
    await gate;
    if (fail) return route.fulfill({ status: 503, json: { error: 'Subtitles unavailable' } });
    await route.fulfill({ json: { result: {
      revision: 7, language: 'fr', cues: [{ id: 'saved', start: 0, end: 2, text: 'Bonjour' }]
    } } });
  });
  await page.reload();
  await page.click('[data-studio-tab="audio"]');
  await page.locator('#sub-add').waitFor();

  const previousSave = await page.locator('#sub-save-btn').elementHandle();
  const failed = page.waitForResponse(r => r.url().endsWith('/saved_captions/subtitles') && r.status() === 503);
  await select.selectOption('saved_captions');
  await failed;
  await page.locator('#sub-load-retry, #sub-save-btn').first().waitFor();
  assert.equal(await page.locator('#sub-save-btn').count(), 0, 'a failed read must not offer to save an empty document');
  assert.equal(await page.locator('#sub-add, #sub-import-file').count(), 0);
  await retry.waitFor();
  assert.ok(await page.isEnabled('#aud-rate'));
  await previousSave.evaluate(button => button.click());
  await page.click('[data-studio-tab="exports"]');
  await page.click('[data-exp-run="subtitles_srt"]');
  await page.locator('#toast').filter({ hasText: 'Load the subtitles' }).waitFor();
  await page.click('[data-studio-tab="audio"]');
  const failedAgain = page.waitForResponse(r => r.url().endsWith('/saved_captions/subtitles') && r.status() === 503);
  await retry.click();
  await failedAgain;
  await retry.waitFor();
  assert.equal(saves.length, 0);

  fail = false;
  await retry.click();
  await caption.waitFor();
  assert.equal(await caption.inputValue(), 'Bonjour');
  await caption.fill('Bonjour !');
  await page.click('#sub-save-btn');
  await page.locator('#toast').filter({ hasText: 'Subtitles saved.' }).waitFor();
  assert.equal(saves.length, 1);
  assert.equal(saves[0].baseRevision, 7);
  assert.equal(saves[0].language, 'fr');
  assert.equal(saves[0].cues[0].text, 'Bonjour !');

  // A real empty document is editable. A late reply for another project cannot replace it.
  await select.selectOption('empty_captions');
  await page.locator('#studio-panel-audio .empty').filter({ hasText: 'No subtitle cues' }).waitFor();
  assert.ok(await page.isEnabled('#sub-save-btn'));
  let release;
  gate = new Promise(resolve => { release = resolve; });
  const pending = page.waitForRequest(r => r.url().endsWith('/saved_captions/subtitles'));
  await select.selectOption('saved_captions');
  await pending;
  assert.equal(await page.locator('#sub-save-btn').count(), 0);
  await select.selectOption('empty_captions');
  await page.click('#sub-add');
  await caption.fill('Keep this edit');
  const late = page.waitForResponse(r => r.url().endsWith('/saved_captions/subtitles'));
  release();
  await (await late).finished();
  await page.click('[data-studio-tab="exports"]');
  await page.click('[data-studio-tab="audio"]');
  assert.equal(await caption.inputValue(), 'Keep this edit');
  assert.equal(saves.length, 1);
}

async function checkSubtitleUnsavedProjectSwitch(page) {
  await page.route('**/api/studio/projects', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      success: true,
      result: [{ id: 'sub_proj_b', title: 'Subtitle Project B' }]
    })
  }));
  await page.reload();
  await page.click('[data-studio-tab="audio"]');
  await page.waitForSelector('#studio-project-select option[value="sub_proj_b"]', { state: 'attached' });

  const select = page.locator('#studio-project-select');
  const cueText = page.locator('[data-cue-text]');
  const cueStart = page.locator('[data-cue-start]');
  const cueEnd = page.locator('[data-cue-end]');
  const toast = page.locator('#toast');
  const beforeUnloadAllowed = () => page.evaluate(() => window.dispatchEvent(new window.Event('beforeunload', { cancelable: true })));
  const switchTo = async (projectId, expectedCueCount) => {
    await Promise.all([
      page.waitForResponse(r => r.url().includes(`/api/studio/projects/${projectId}/subtitles`) && r.request().method() === 'GET'),
      select.selectOption(projectId)
    ]);
    await page.waitForFunction(count => document.querySelectorAll('[data-cue-text]').length === count, expectedCueCount);
  };

  let nextDialogAction = 'dismiss';
  const dialogs = [];
  const onDialog = async dialog => {
    dialogs.push({ type: dialog.type(), message: dialog.message() });
    if (nextDialogAction === 'accept') await dialog.accept();
    else await dialog.dismiss();
  };
  page.on('dialog', onDialog);
  try {
    // Clean subtitles start unguarded.
    assert.equal(await cueText.count(), 0);
    assert.equal(await beforeUnloadAllowed(), true);

    // Adding a cue and editing text/timing guards project switch and beforeunload.
    await page.click('#sub-add');
    await cueText.fill('Unsaved');
    await cueStart.fill('00:00:01.250');
    await cueStart.blur();
    await cueEnd.fill('00:00:04.500');
    await cueEnd.blur();
    assert.equal(await beforeUnloadAllowed(), false);

    // Cancelling project switch keeps text, timing, selection, and protection.
    nextDialogAction = 'dismiss';
    await select.selectOption('sub_proj_b');
    assert.equal(dialogs.length, 1);
    assert.equal(dialogs[0].type, 'confirm');
    assert.match(dialogs[0].message, /unsaved subtitle changes/i);
    assert.equal(await select.inputValue(), 'local_workspace');
    assert.equal(await cueText.count(), 1);
    assert.equal(await cueText.inputValue(), 'Unsaved');
    assert.equal(await cueStart.inputValue(), '00:00:01.250');
    assert.equal(await cueEnd.inputValue(), '00:00:04.500');
    assert.equal(await beforeUnloadAllowed(), false);

    // A failed save retains protection.
    const failPut = '**/api/studio/projects/local_workspace/subtitles';
    await page.route(failPut, route => {
      if (route.request().method() !== 'PUT') return route.continue();
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Subtitle save failed' })
      });
    });
    await page.click('#sub-save-btn');
    await toast.filter({ hasText: 'Subtitle save failed' }).waitFor();
    await page.unroute(failPut);
    assert.equal(await beforeUnloadAllowed(), false);

    await select.selectOption('sub_proj_b');
    assert.equal(dialogs.length, 2);
    assert.equal(await select.inputValue(), 'local_workspace');
    assert.equal(await cueText.inputValue(), 'Unsaved');

    await page.fill('#sub-style-size', '100');
    // A successful save clears protection and allows switching without confirmation.
    const saveReq = page.waitForResponse(r => r.url().endsWith('/projects/local_workspace/subtitles') && r.request().method() === 'PUT');
    await page.click('#sub-save-btn');
    assert.ok((await saveReq).ok());
    await toast.filter({ hasText: 'Subtitles saved.' }).waitFor();
    assert.equal(await beforeUnloadAllowed(), true);

    await switchTo('sub_proj_b', 0);
    assert.equal(dialogs.length, 2);
    assert.equal(await select.inputValue(), 'sub_proj_b');

    // Returning to local_workspace keeps saved text, timing and applied size.
    await switchTo('local_workspace', 1);
    assert.equal(await page.inputValue('#sub-style-size'), '72');
    assert.equal(dialogs.length, 2);
    assert.equal(await cueText.inputValue(), 'Unsaved');
    assert.equal(await cueStart.inputValue(), '00:00:01.250');
    assert.equal(await cueEnd.inputValue(), '00:00:04.500');

    // Explicit discard switches projects and drops unsaved edits.
    await cueText.fill('Discard me');
    await cueEnd.fill('00:00:05.000');
    await cueEnd.blur();
    assert.equal(await beforeUnloadAllowed(), false);

    nextDialogAction = 'accept';
    await switchTo('sub_proj_b', 0);
    assert.equal(dialogs.length, 3);
    assert.match(dialogs[2].message, /unsaved subtitle changes/i);
    assert.equal(await select.inputValue(), 'sub_proj_b');
    assert.equal(await beforeUnloadAllowed(), true);

    await switchTo('local_workspace', 1);
    assert.equal(dialogs.length, 3);
    assert.equal(await cueText.inputValue(), 'Unsaved');
    assert.equal(await cueStart.inputValue(), '00:00:01.250');
    assert.equal(await cueEnd.inputValue(), '00:00:04.500');
  } finally {
    page.off('dialog', onDialog);
    await page.unroute('**/api/studio/projects');
  }
}

async function check() {
  const origin = process.env.STUDIO_ACCEPTANCE_URL;
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(origin + '/#studio');
    await checkSceneBreakHistory(page);
    const text = 'Example مثال 日本語';
    const body = page.locator('#scr-body');
    await body.fill('First version');
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/api/studio/projects/*/scripts', async route => {
      await gate;
      await route.continue();
    }, { times: 1 });
    const pending = page.waitForRequest(r => r.url().endsWith('/scripts') && r.method() === 'POST');
    await page.click('#scr-save-rev');
    await pending;
    await body.fill(text);
    release();
    await page.locator('#toast').filter({ hasText: 'Saved script revision' }).waitFor();
    assert.equal(await body.inputValue(), text);
    const saved = page.waitForResponse(r => r.url().endsWith('/scripts') && r.request().method() === 'POST');
    await page.click('#scr-save-rev');
    assert.ok((await saved).ok());
    await page.reload();
    await page.waitForFunction(value => document.querySelector('#scr-body')?.value === value, text);
    await checkScriptRecovery(page);
    await checkRecoverySettings(page);
    await checkScriptImport(page);
    await checkRecoveryHistory(page);
    await checkAutosave(page);
    for (const tab of ['script','thumbnails','assets','audio','exports','free']) {
      await page.click('[data-studio-tab="' + tab + '"]');
      await page.waitForSelector('#studio-panel-' + tab + '.active > *:visible');
      if (tab === 'thumbnails') {
        await checkThumbnailDrag(page);
        await checkLayerHistory(page);
      }
      if (tab === 'audio') await checkCueSplit(page);
    }
    const switchPage = await browser.newPage();
    switchPage.on('pageerror', e => errors.push(e.message));
    await switchPage.goto(origin + '/#studio');
    await checkAutosaveProjectSwitch(switchPage);
    await switchPage.close();
    const failedPage = await browser.newPage();
    failedPage.on('pageerror', e => errors.push(e.message));
    await failedPage.goto(origin + '/#studio');
    await checkFailedProjectLoad(failedPage);
    await failedPage.close();
    // Chromium can suppress the 11th rapid download in one tab. Isolate
    // subtitle scenarios while still downloading and reading every export.
    for (const scenario of [checkCueSplitFormatting, checkCueImport, checkVttPlayback, checkCueOffsets, checkCuePlayback, checkCueTimingRefresh, checkUnreadableCueTime, checkLiveSubtitleStyle, checkFailedSubtitleLoad, checkSubtitleUnsavedProjectSwitch]) {
      const audioPage = await browser.newPage();
      audioPage.on('pageerror', e => errors.push(e.message));
      try {
        await audioPage.goto(origin + '/#studio');
        await audioPage.click('[data-studio-tab="audio"]');
        await scenario(audioPage);
      } finally {
        await audioPage.close();
      }
    }
    assert.deepEqual(errors, []);
    console.log('Creator Tools direct entry, Unicode revision reload and six tabs passed');
  } finally {
    await browser.close();
  }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
