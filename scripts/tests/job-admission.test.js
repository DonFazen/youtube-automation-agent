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
