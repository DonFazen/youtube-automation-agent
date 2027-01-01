'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { YouTubeAutomationAgent } = require('../../index');
const { Database } = require('../../database/db');
const { GenerationRecoveryService } = require('../../utils/generation-recovery-service');

async function fixture(t) {
  const previous = process.env.MAX_CONCURRENT_JOBS;
  process.env.MAX_CONCURRENT_JOBS = '1';
  const agent = new YouTubeAutomationAgent();
  const db = new Database();
  db.dbPath = ':memory:';
  await db.initialize();
  agent.db = db;
  agent.setupRequired = false;
  agent.agents.strategy = {};
  agent.recovery = new GenerationRecoveryService(db);
  const worker = Promise.withResolvers();
  const calls = [];
  agent.runGenerationJob = async id => { calls.push(id); await worker.promise; };
  t.after(async () => {
    worker.resolve();
    await Promise.all(agent.activeJobs.values());
    if (previous === undefined) delete process.env.MAX_CONCURRENT_JOBS;
    else process.env.MAX_CONCURRENT_JOBS = previous;
    await db.close();
  });
  return { agent, db, calls };
}

test('#458 #475 invalid input and simultaneous starts cannot overbook a worker', async t => {
  const { agent, db, calls } = await fixture(t);
  for (const length of [true, 0, {}, []]) {
    assert.equal(agent.validateGenerateRequestBody({ length }).valid, false);
  }
  assert.equal(agent.validateGenerateRequestBody({}).value.length, 'medium');
  assert.equal(agent.validateGenerateRequestBody({ length: null }).value.length, 'medium');
  const results = await Promise.allSettled([agent.startGenerationJob(), agent.startGenerationJob()]);
  assert.equal(calls.length, 1);
  assert.equal((await db.listGenerationJobs()).length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.status, 429);
});

test('#459 competing resumes cannot rewind or start the same job twice', async t => {
  const { agent, db, calls } = await fixture(t);
  process.env.MAX_CONCURRENT_JOBS = '2';
  const job = await db.createGenerationJob();
  await db.updateGenerationJob(job.id, { status: 'failed' });
  let resets = 0;
  agent.recovery.resetFrom = async () => { resets++; };
  await assert.rejects(agent.resumeGenerationJob(job.id, { stage: 'unknown' }), { status: 400 });
  const resume = () => agent.resumeGenerationJob(job.id, { stage: 'script' });
  const results = await Promise.allSettled([resume(), resume()]);
  assert.equal(resets, 1);
  assert.deepEqual(calls, [job.id]);
  assert.equal(results.find(r => r.status === 'rejected').reason.status, 409);
});

test('#460 an overlapping progress update preserves cancellation and its reason', async t => {
  const { db } = await fixture(t);
  const cancel = { cancelRequested: true, details: { cancelReason: 'stop' } };
  const progress = { stage: 'script', progress: 20, details: { attempt: 2 } };
  for (const changes of [[cancel, progress], [progress, cancel]]) {
    const job = await db.createGenerationJob();
    await Promise.all(changes.map(patch => db.updateGenerationJob(job.id, patch)));
    const saved = await db.getGenerationJob(job.id);
    assert.equal(saved.cancelRequested, true);
    assert.equal(saved.details.cancelReason, 'stop');
    assert.equal(saved.details.attempt, 2);
    assert.equal(saved.progress, 20);
  }
});

test('#462 #463 malformed retry settings still run one attempt and reject blank results', async t => {
  const { db } = await fixture(t);
  const job = await db.createGenerationJob();
  const service = new GenerationRecoveryService(db, { maxAttempts: 'bad', baseDelayMs: Infinity });
  let attempts = 0;
  await assert.rejects(service.run(job.id, 'strategy', 1, async () => {
    attempts++;
    return { topic: '   ' };
  }), /incomplete/);
  assert.equal(attempts, 1);
  assert.equal(await service.validateArtifact('seo', { title: 'a', description: 'b', tags: [{}] }), false);
  assert.equal(await service.validateArtifact('script', { title: 'a', mainContent: {} }), false);
});

test('#462 recovery reuses supported script formats without rerunning the producer', async t => {
  const { db } = await fixture(t);
  const service = new GenerationRecoveryService(db);
  for (const body of [
    { fullScript: 'Narration' },
    { mainContent: 'Narration' },
    { mainContent: { sections: [{ content: 'Narration' }] } },
    { mainContent: { sections: [{ content: [' ', 'Narration'] }] } }
  ]) {
    const job = await db.createGenerationJob();
    const artifact = { title: 'Example', ...body };
    await db.saveGenerationCheckpoint(job.id, 'script', { status: 'completed', artifact });
    const result = await service.run(job.id, 'script', 20, () => assert.fail('Script regenerated'));
    assert.deepEqual(result, artifact);
  }
});

test('#462 recovery replaces empty script checkpoints and discards stale SEO', async t => {
  const { db } = await fixture(t);
  const service = new GenerationRecoveryService(db);
  const replacement = { title: 'Example', fullScript: 'New narration' };
  for (const mainContent of [[], { sections: [] }, { sections: [{ content: [' ', null] }] }]) {
    const job = await db.createGenerationJob();
    await db.saveGenerationCheckpoint(job.id, 'script', {
      status: 'completed', artifact: { title: 'Example', mainContent }
    });
    await db.saveGenerationCheckpoint(job.id, 'seo', {
      status: 'completed', artifact: { title: 'Old', description: 'Old description', tags: ['old'] }
    });
    assert.deepEqual(await service.run(job.id, 'script', 20, async () => replacement), replacement);
    const saved = await db.getGenerationCheckpoint(job.id, 'script');
    assert.equal(saved.status, 'completed');
    assert.deepEqual(saved.artifact, replacement);
    assert.equal(await db.getGenerationCheckpoint(job.id, 'seo'), null);
  }
});

test('#464 approval is independent of successful scheduling', async () => {
  for (const scheduledFor of [null, '2027-01-03T03:00:00Z']) {
    let saved;
    const agent = {
      db: { updateGenerationJob: async (_, job) => { saved = job; }, setSetting: async () => {} },
      generateContent: async () => ({ reviewStatus: 'approved', scheduledFor })
    };
    await YouTubeAutomationAgent.prototype.runGenerationJob.call(agent, 'job', {});
    assert.equal(saved.stage, scheduledFor ? 'scheduled' : 'approved');
    assert.equal(saved.details.scheduledFor, scheduledFor);
  }
});

test('#461 #462 reject corrupt, mismatched or incomplete checkpoints and reuse valid media', async t => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'media-check-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const service = new GenerationRecoveryService({});
  const { runFFmpeg } = require('../../utils/ffmpeg');
  const video = path.join(dir, 'video.mp4');
  const still = path.join(dir, 'thumb.png');
  const production = file => service.validateArtifact('production', { id: 'test', assets: { finalVideo: { path: file } } });
  await fs.writeFile(video, 'empty');
  assert.equal(await production(video), false);
  assert.equal(await service.validateArtifact('thumbnail', { path: video }), false);
  await runFFmpeg(['-y','-f','lavfi','-i','sine=duration=0.5','-c:a','aac',video]);
  assert.equal(await production(video), false);
  await runFFmpeg(['-y','-f','lavfi','-i','color=red:s=64x64:d=0.5','-c:v','libx264',video]);
  assert.equal(await production(video), true);
  await require('sharp')({create:{width:4,height:4,channels:3,background:'red'}}).png().toFile(still);
  assert.equal(await service.validateArtifact('thumbnail', { path: still }), true);
  assert.equal(await production(still), false);
  for (const reviewStatus of ['bad', 'approved', 'needs_attention', 'needs_review']) {
    assert.equal(await service.validateArtifact('quality_review', {contentId:'x',reviewStatus}), reviewStatus !== 'bad');
  }
});

test('#466 only internal operator input retains selected research', async t => {
  const { agent } = await fixture(t);
  const researchSources = [{url:'https://example.org/selected', title:'Selected source'}];
  const body = {topic:'Example topic',strategyContext:{researchSources}};
  assert.equal(agent.validateGenerateRequestBody(body).value.strategyContext.researchSources, undefined);
  assert.deepEqual(agent.validateGenerateRequestBody({...body,source:'autonomous_operator'}).value.strategyContext.researchSources,researchSources);
});

test('#467 operator start reserves admission before its first await', async () => {
  const { AutonomousChannelOperator } = require('../../utils/autonomous-channel-operator');
  let count = 0;
  const op = new AutonomousChannelOperator({getActiveOperatorRun:async()=>null,createOperatorRun:async()=>({id:++count})});
  op.execute = async () => {};
  const results = await Promise.allSettled([1,2].map(() => op.start({status:'active'})));
  assert.equal(count,1);
  assert.equal(results.find(x=>x.status==='rejected').reason.status,409);
});

test('#471 older failed jobs are available beyond the twenty recent jobs', async t => {
  const { db } = await fixture(t);
  const job = await db.createGenerationJob();
  await db.executeQuery("UPDATE generation_jobs SET created_at='2020-01-01',status='failed' WHERE id=?", [job.id]);
  for(let i=0;i<21;i++) await db.createGenerationJob();
  assert.equal((await db.listGenerationJobs(20)).length,20);
  assert.ok((await db.listGenerationJobs(20,{includeActionable:true})).some(j=>j.id===job.id));
});
