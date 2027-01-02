const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { Database } = require('../../database/db');
const {
  CreatorStudioService,
  validateCues,
  formatSRT,
  formatVTT
} = require('../../utils/creator-studio-service');

// Solid 4x4 red PNG (RGBA 255,0,0,255)
const RED_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAEklEQVR42mP8z8AARAwMDEwMABnYA/2z4m2wAAAAAElFTkSuQmCC',
  'base64'
);

async function makeIsolatedStudio(label) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), `yaa-reg-${label}-`));
  const db = new Database();
  db.dbPath = path.join(dir, 'studio.db');
  await db.initialize();
  const service = new CreatorStudioService(db, { dataDir: path.join(dir, 'data') });
  return {
    dir,
    db,
    service,
    async cleanup() {
      await db.close().catch(() => {});
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  };
}

test('#312 thumbnail ownership stays isolated across projects', async t => {
  const ctx = await makeIsolatedStudio('312');
  t.after(() => ctx.cleanup());

  const thumbA = await ctx.service.saveThumbnailProject({
    productionId: 'prod_a',
    title: 'Cover A',
    preset: 'youtube_16_9',
    state: { bgColor: '#111111', layers: [{ id: 't1', type: 'text', text: 'A' }] }
  });
  assert.equal(thumbA.productionId, 'prod_a');

  await assert.rejects(
    () => ctx.service.saveThumbnailProject({
      id: thumbA.id,
      productionId: 'prod_b',
      baseRevision: thumbA.revision,
      title: 'Hijacked B',
      state: { bgColor: '#222222', layers: [] }
    }),
    err => err.status === 409 && err.code === 'ownership_mismatch'
  );

  const listA = await ctx.service.listThumbnails({ productionId: 'prod_a' });
  const listB = await ctx.service.listThumbnails({ productionId: 'prod_b' });
  assert.equal(listA.length, 1);
  assert.equal(listA[0].title, 'Cover A');
  assert.equal(listB.length, 0);

  await assert.rejects(
    () => ctx.service.exportThumbnailImage(thumbA.id, RED_PNG, 'png', { productionId: 'prod_b' }),
    err => err.status === 409 && err.code === 'ownership_mismatch'
  );
});

test('#313 atomic thumbnail baseRevision enforces conditional updates and concurrent saves', async t => {
  const ctx = await makeIsolatedStudio('313');
  t.after(() => ctx.cleanup());

  const created = await ctx.service.saveThumbnailProject({
    productionId: 'prod_rev',
    title: 'Shared Cover',
    state: { bgColor: '#000000', layers: [] }
  }, { requireBaseRevision: true });
  assert.equal(created.revision, 1);

  await assert.rejects(
    () => ctx.service.saveThumbnailProject({
      id: created.id,
      productionId: 'prod_rev',
      title: 'Missing baseRevision',
      state: { bgColor: '#111111', layers: [] }
    }, { requireBaseRevision: true }),
    err => err.status === 409 && err.code === 'revision_required'
  );

  const updated = await ctx.service.saveThumbnailProject({
    id: created.id,
    productionId: 'prod_rev',
    baseRevision: 1,
    title: 'Editor 1',
    state: { bgColor: '#222222', layers: [] }
  }, { requireBaseRevision: true });
  assert.equal(updated.revision, 2);

  await assert.rejects(
    () => ctx.service.saveThumbnailProject({
      id: created.id,
      productionId: 'prod_rev',
      baseRevision: 1,
      title: 'Stale Editor 2',
      state: { bgColor: '#333333', layers: [] }
    }, { requireBaseRevision: true }),
    err => err.status === 409 && err.code === 'revision_conflict'
  );

  const other = new CreatorStudioService(ctx.db, { dataDir: path.join(ctx.dir, 'data') });
  const results = await Promise.allSettled([
    ctx.service.saveThumbnailProject({ id: created.id, productionId: 'prod_rev', baseRevision: 2, title: 'Race A', state: { layers: [] } }, { requireBaseRevision: true }),
    other.saveThumbnailProject({ id: created.id, productionId: 'prod_rev', baseRevision: 2, title: 'Race B', state: { layers: [] } }, { requireBaseRevision: true })
  ]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.status, 409);
});

test('#314 thumbnail rejects inline data URLs and protects linked local asset references', async t => {
  const ctx = await makeIsolatedStudio('314');
  t.after(() => ctx.cleanup());

  await assert.rejects(
    () => ctx.service.saveThumbnailProject({
      productionId: 'prod_img',
      title: 'Inline Blob',
      state: { layers: [{ id: 'i1', type: 'image', src: 'data:image/png;base64,abc123' }] }
    }),
    err => err.status === 400 && err.code === 'inline_image_rejected'
  );

  const asset = await ctx.service.uploadAsset(RED_PNG, { kind: 'image', fileName: 'red.png' });
  assert.deepEqual(asset.linkedProductions, []);

  const thumb = await ctx.service.saveThumbnailProject({
    productionId: 'prod_img',
    title: 'Linked Asset Cover',
    state: {
      bgColor: '#000000',
      layers: [{ id: 'i1', type: 'image', assetId: asset.id, src: asset.url, x: 0, y: 0, w: 200, h: 200 }]
    }
  });
  assert.equal(thumb.state.layers[0].assetId, asset.id);

  await assert.rejects(
    () => ctx.service.deleteAsset(asset.id),
    err => err.status === 409
  );

  const exp = await ctx.service.exportThumbnailImage(thumb.id, RED_PNG, 'png', { productionId: 'prod_img' });
  assert.ok(exp.linkedProductions.includes('prod_img'));
});

test('#317 subtitle validation blocks invalid timestamps while keeping warnings separate', async t => {
  const ctx = await makeIsolatedStudio('317');
  t.after(() => ctx.cleanup());

  const badCases = [
    { label: 'reversed', cues: [{ id: 'c1', start: 3, end: 1, text: 'Backwards' }] },
    { label: 'equal', cues: [{ id: 'c1', start: 2, end: 2, text: 'Zero length' }] },
    { label: 'negative', cues: [{ id: 'c1', start: -1, end: 2, text: 'Negative' }] },
    { label: 'NaN', cues: [{ id: 'c1', start: Number.NaN, end: 2, text: 'Not a number' }] },
    { label: 'Infinity', cues: [{ id: 'c1', start: 0, end: Number.POSITIVE_INFINITY, text: 'Infinite' }] },
    { label: 'collapsed-ms', cues: [{ id: 'c1', start: 1.0001, end: 1.0004, text: 'Same ms' }] }
  ];

  for (const tc of badCases) {
    const issues = validateCues(tc.cues);
    assert.ok(issues.some(i => i.severity === 'error' && i.type === 'invalid_timestamp'), `${tc.label}: missing error`);
    assert.throws(() => formatSRT(tc.cues), err => err.status === 400 && /Cue 1/.test(err.message), `${tc.label}: SRT`);
    assert.throws(() => formatVTT(tc.cues), err => err.status === 400 && /Cue 1/.test(err.message), `${tc.label}: VTT`);
    await assert.rejects(() => ctx.service.saveSubtitles('prod_317', { cues: tc.cues }), err => err.status === 400, `${tc.label}: save`);
  }

  // Nonblocking warnings stay separate and still export
  const warnCues = [
    { id: 'w1', start: 0, end: 1, text: 'This cue is far too fast to read comfortably in one second' },
    { id: 'w2', start: 0.5, end: 2, text: 'Overlaps' }
  ];
  const warnIssues = validateCues(warnCues);
  assert.equal(warnIssues.filter(i => i.severity === 'error').length, 0);
  assert.ok(warnIssues.some(i => i.severity === 'warning' && i.type === 'high_cps'));
  assert.ok(warnIssues.some(i => i.severity === 'warning' && i.type === 'overlap'));
  assert.match(formatSRT(warnCues), /00:00:00,000 --> 00:00:01,000/);
  await ctx.service.saveSubtitles('prod_317', { cues: warnCues });
  const exp = await ctx.service.createExport({ exportKind: 'subtitles_srt', productionId: 'prod_317' });
  assert.equal(exp.status, 'completed');
  assert.equal(exp.verification.errors, 0);
  assert.ok(exp.verification.warnings >= 1);
});

test('#318 metadata_json export distinguishes missing, invalid, lookup error, and valid records', async t => {
  const ctx = await makeIsolatedStudio('318');
  t.after(() => ctx.cleanup());

  await assert.rejects(
    () => ctx.service.createExport({ exportKind: 'metadata_json', productionId: 'does_not_exist' }),
    err => err.status === 404 && err.code === 'production_not_found'
  );
  await assert.rejects(
    () => ctx.service.createExport({ exportKind: 'metadata_json', metadata: null }),
    err => err.status === 400 && err.code === 'metadata_missing'
  );
  await assert.rejects(
    () => ctx.service.createExport({ exportKind: 'metadata_json', metadata: {} }),
    err => err.status === 400 && err.code === 'metadata_missing'
  );
  await assert.rejects(
    () => ctx.service.createExport({ exportKind: 'metadata_json', metadata: [] }),
    err => err.status === 400 && err.code === 'metadata_missing'
  );

  // Explicit valid metadata succeeds
  const explicit = await ctx.service.createExport({ exportKind: 'metadata_json', metadata: { title: 'Valid explicit' } });
  assert.equal(explicit.status, 'completed');
  assert.equal(explicit.verification.verified, true);

  // DB lookup error propagates (never swallowed into null)
  const origGetRow = ctx.db.getRow.bind(ctx.db);
  ctx.db.getRow = async () => { throw new Error('disk failure'); };
  await assert.rejects(
    () => ctx.service.createExport({ exportKind: 'metadata_json', productionId: 'any_prod' }),
    err => err.status === 500 && err.code === 'metadata_lookup_failed'
  );
  ctx.db.getRow = origGetRow;
});

test('#319 storyboard_json and shotlist_tsv reject empty scenes and propagate lookup errors', async t => {
  const ctx = await makeIsolatedStudio('319');
  t.after(() => ctx.cleanup());

  for (const kind of ['storyboard_json', 'shotlist_tsv']) {
    await assert.rejects(
      () => ctx.service.createExport({ exportKind: kind, scenes: [] }),
      err => err.status === 400
    );
    await assert.rejects(
      () => ctx.service.createExport({ exportKind: kind, productionId: 'no_scenes_here' }),
      err => err.status === 400
    );
  }

  const origGetAll = ctx.db.getAllRows.bind(ctx.db);
  ctx.db.getAllRows = async () => { throw new Error('sqlite busy'); };
  for (const kind of ['storyboard_json', 'shotlist_tsv']) {
    await assert.rejects(
      () => ctx.service.createExport({ exportKind: kind, productionId: 'broken_prod' }),
      err => err.status === 500 && err.code === 'scenes_lookup_failed'
    );
  }
  ctx.db.getAllRows = origGetAll;
});

test('#320 intentionally blank thumbnail persists blank state without starter art', async t => {
  const ctx = await makeIsolatedStudio('320');
  t.after(() => ctx.cleanup());

  const saved = await ctx.service.saveThumbnailProject({
    productionId: 'prod_blank',
    title: 'Blank Cover',
    state: { bgColor: '#13141A', layers: [], blank: true }
  });
  assert.equal(saved.state.blank, true);
  assert.deepEqual(saved.state.layers, []);

  const list = await ctx.service.listThumbnails({ productionId: 'prod_blank' });
  assert.equal(list.length, 1);
  assert.equal(list[0].state.blank, true);
  assert.deepEqual(list[0].state.layers, []);
});

function studioTest(title, check) {
  test(title, async t => {
    const ctx = await makeIsolatedStudio('integrity');
    t.after(() => ctx.cleanup());
    await check(ctx);
  });
}

async function oneWriter(write) {
  const results = await Promise.allSettled([write('first'), write('second')]);
  const winners = results.filter(r => r.status === 'fulfilled');
  assert.equal(winners.length, 1);
  const error = results.find(r => r.status === 'rejected').reason;
  assert.equal(error.status, 409);
  assert.equal(error.currentRevision, winners[0].value.revision);
  return results[0].status === 'fulfilled' ? 'first' : 'second';
}

studioTest('#325 draft creation and updates each admit one writer per revision', async ({ service }) => {
  for (const expectedRevision of [0, 1]) {
    const body = await oneWriter(value => service.saveDraft('shared', { payload: { body: value }, expectedRevision }));
    const saved = await service.getDraft('shared');
    assert.equal(saved.revision, expectedRevision + 1);
    assert.equal(saved.payload.body, body);
  }
});

studioTest('#326 draft identities never alias through truncation', async ({ service }) => {
  const scope = 'a'.repeat(120);
  await service.saveDraft(scope, { payload: { body: 'original' } });
  for (const method of ['saveDraft', 'getDraft', 'deleteDraft']) {
    await assert.rejects(service[method](scope + 'b'), { status: 400 });
  }
  assert.equal((await service.getDraft(scope)).payload.body, 'original');
});

studioTest('#327 parallel first script revisions return a recoverable conflict', async ({ service }) => {
  const body = await oneWriter(value => service.saveScriptRevision('shared', { body: value, baseRevision: 0 }));
  assert.equal((await service.getScripts('shared')).revisions[0].body, body);
});

studioTest('#328 #329 approved revisions survive pagination and titles keep whole characters', async ({ service }) => {
  const title = 'ب'.repeat(299) + '🎬 extra';
  const first = await service.saveScriptRevision('long', { title, body: 'سلام', isDraft: false, isApproved: true });
  assert.ok(first.title.isWellFormed() && first.title.length <= 300);
  for (let i = 0; i < 100; i++) await service.saveScriptRevision('long', { body: String(i) });
  const history = await service.getScripts('long');
  assert.equal(history.revisions.length, 100);
  assert.equal(history.approvedRevision, 1);
});

studioTest('#330 #331 invalid imports cannot replace a saved transcript', async ({ service }) => {
  const cue = { id: 'a', start: 0, end: 1, text: 'سلام' };
  await service.saveSubtitles('p', { cues: [cue] });
  for (const invalid of [{}, { rawText: {} }, { rawText: 'broken' }, { rawText: '00:00 --> 00:01\nHi\n\nbad' },
    { cues: [cue, { ...cue, start: 2, end: 3 }] }]) {
    await assert.rejects(service.saveSubtitles('p', invalid), { status: 400 });
  }
  assert.deepEqual((await service.getSubtitles('p')).cues, [cue]);
  assert.equal((await service.saveSubtitles('p', { cues: [] })).revision, 2);
});

test('#332 #333 keep whitespace-separated captions distinct and reject lossy exports', () => {
  const { parseSubtitles } = require('../../utils/creator-studio-service');
  const raw = 'WEBVTT\r\n\r\n00:00 --> 00:01\r\nسلام\r\n \t\r\n00:01 --> 00:02\r\nأهلاً';
  const cues = parseSubtitles(raw);
  assert.deepEqual(cues.map(c => c.text), ['سلام', 'أهلاً']);
  for (const format of [formatVTT, formatSRT]) {
    for (const text of ['one\n\ntwo', ' ', 'one\r\n \r\ntwo']) {
      assert.throws(() => format([{ ...cues[0], text }]), { status: 400, message: /Cue 1/ });
    }
    assert.equal(parseSubtitles(format(cues)).length, 2);
  }
});

test('#497 WebVTT keeps literal caption text and reads it back', () => {
  const { parseSubtitles } = require('../../utils/creator-studio-service');
  const at = (text, i) => ({ id: `c${i}`, start: i, end: i + 1, text });
  const texts = ['Step A --> Step B', 'Use <name> & 2 < 3', '00:01 --> 00:02', 'Type &lt; or &amp;amp;', '<b>bold</b>', 'آج <آپ>\nدوسری & سطر'];
  const cues = texts.map(at);
  const vtt = formatVTT(cues);
  const body = vtt.split('\n').filter(line => !/^\d\d:/.test(line)).join('\n');
  assert.doesNotMatch(body, /[<>]/);
  assert.match(vtt, /\nStep A --&gt; Step B\n/);
  assert.match(vtt, /\nUse &lt;name&gt; &amp; 2 &lt; 3\n/);
  assert.deepEqual(parseSubtitles(vtt, { strict: true }).map(c => c.text), texts);
  const srt = formatSRT(cues.filter((_, i) => i !== 2));
  assert.match(srt, /\nUse <name> & 2 < 3\n/);
  assert.match(srt, /\nType &lt; or &amp;amp;\n/);
  assert.deepEqual(parseSubtitles(srt, { strict: true }).map(c => c.text), texts.filter((_, i) => i !== 2));
});

test('#497 WebVTT import drops markup but keeps text that only looks like it', () => {
  const { parseSubtitles } = require('../../utils/creator-studio-service');
  const read = (text, header = 'WEBVTT\n\n') => parseSubtitles(`${header}00:00 --> 00:01\n${text}`).map(c => c.text);
  assert.deepEqual(read('<v.loud Mary>Hi</v> <i>there</i> <00:00:00.500><c.red.big>now</c>'), ['Hi there now']);
  assert.deepEqual(read('a&nbsp;b&lrm;c&rlm;d'), ['a\u00a0b\u200ec\u200fd']);
  assert.deepEqual(read('Use <name>, <video> and 2 < 3 &copy; AT&T'), ['Use <name>, <video> and 2 < 3 &copy; AT&T']);
  const blank = 'WEBVTT\n\n00:00 --> 00:01\n&nbsp;\n\n00:01 --> 00:02\n<i></i>\n\n00:02 --> 00:03\nlast';
  assert.deepEqual(parseSubtitles(blank, { strict: true }).map(c => c.text), ['last'], 'a cue that shows nothing is skipped');
  assert.deepEqual(read('<i>Hi</i> &amp; bye', ''), ['<i>Hi</i> &amp; bye'], 'SRT text is not decoded');
});

studioTest('#334 #335 #336 #337 assets enforce media kind, UTF-8, normalized search and atomic links', async ({ service }) => {
  const meta = { kind: 'subtitle', fileName: 'tiny.txt', name: 'ÉCOLE%_' };
  for (const bad of [Buffer.from([65,66,255,67]), Buffer.from('ab\0c')]) {
    await assert.rejects(service.uploadAsset(bad, meta), { status: 415 });
  }
  await assert.rejects(service.uploadAsset(Buffer.from('text'), { ...meta, kind: 'video' }), { status: 415 });
  const asset = await service.uploadAsset(Buffer.from('Hi'), meta);
  for (const search of ['ÉCOLE', 'école', 'e\u0301cole%_']) {
    assert.equal((await service.listAssets({ search })).total, 1);
  }
  await Promise.all(['a', 'b', 'a'].map(id => service.reuseAssetInProject(asset.id, id)));
  const row = await service.getAssetRow(asset.id);
  assert.deepEqual(JSON.parse(row.linked_productions_json).sort(), ['a', 'b']);
  await assert.rejects(service.deleteAsset(asset.id), { status: 409 });
});

studioTest('#338 missing thumbnail designs never orphan an upload', async ({ service }) => {
  await assert.rejects(service.exportThumbnailImage('deleted', RED_PNG), { status: 404 });
  assert.deepEqual(await fsp.readdir(service.assetsDir), []);
});

studioTest('#340 #341 damaged exports lose verification and download actions', async ({ service }) => {
  const result = await service.createExport({ exportKind: 'script_txt', body: 'Original' });
  const row = await service.getExportRow(result.id);
  const file = service.safePath(row.relative_path, service.exportsDir);
  assert.equal((await service.listExports(2.5))[0].verification.verified, true);
  await fsp.truncate(file);
  const [damaged] = await service.listExports();
  assert.equal(damaged.status, 'damaged');
  assert.equal(damaged.verification.verified, false);
  assert.equal(damaged.downloadUrl, null);
  await fsp.unlink(file);
  assert.equal((await service.listExports())[0].status, 'missing');
});

studioTest('#342 waveform includes the final sample of uneven PCM buffers', async ({ service }) => {
  const samples = 839;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
  wav.writeInt16LE(32767, wav.length - 2);
  const asset = await service.uploadAsset(wav, { kind: 'audio', fileName: 'peak.wav' });
  const wave = await service.computeWaveform(asset.id, 40);
  assert.equal(wave.peaks.length, 40);
  assert.equal(wave.peaks.at(-1), 1);
});

studioTest('old asset tables migrate once and searchable names survive reopen', async ({ service, db }) => {
  const asset = await service.uploadAsset(Buffer.from('OK'), { fileName: 'old.txt', kind: 'subtitle', name: 'École' });
  await db.executeQuery('ALTER TABLE creator_assets DROP COLUMN search_text');
  const reopened = new CreatorStudioService(db, { dataDir: service.baseDir });
  const ensure = db.ensureCreatorStudioTables.bind(db);
  let attempts = 0;
  db.ensureCreatorStudioTables = async () => {
    if (++attempts === 1) throw new Error('test migration failure');
    return ensure();
  };
  await assert.rejects(reopened.getDraft('p'), /test migration failure/);
  await Promise.all([reopened.getDraft('p'), reopened.getScripts('p')]);
  const search = await reopened.listAssets({ search: 'école' });
  assert.equal(search.items[0].id, asset.id);
  assert.equal(attempts, 2);
});
