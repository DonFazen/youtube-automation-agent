'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Database } = require('../../database/db');
const { AutonomousChannelOperator } = require('../../utils/autonomous-channel-operator');

const strategy = { id: 'default', status: 'active' };
const plan = ['Reviewable video', 'Failed video'].map(topic => ({ topic, angle: 'Fixture', format: 'tutorial', length: 'short' }));

/** Generation stand-in that stores real jobs. A topic succeeds unless it is in `failing`. */
function createOperator(db, failing) {
  const calls = { planned: 0, started: [], resumed: [] };
  const finish = async (id, topic) => db.updateGenerationJob(id, failing.has(topic)
    ? { status: 'failed', error: 'Provider unavailable' }
    : { status: 'completed', error: null, productionId: `production-${id}`, details: { reviewStatus: 'needs_review' } });
  const operator = new AutonomousChannelOperator(db, {
    researchAndPlan: async () => { calls.planned++; return { research: {}, plan }; },
    startGenerationJob: async input => { calls.started.push(input.topic); return db.createGenerationJob(input); },
    resumeGenerationJob: async id => { calls.resumed.push(id); return db.updateGenerationJob(id, { status: 'queued' }); },
    waitForGenerationJob: async id => finish(id, (await db.getGenerationJob(id)).topic)
  });
  return { operator, calls };
}

async function testMixedRun(db) {
  const failing = new Set(['Failed video']);
  const { operator, calls } = createOperator(db, failing);
  const { id } = await operator.start(strategy);
  await operator.activeRuns.get(id);
  const mixed = await db.getOperatorRun(id);
  assert.equal(mixed.status, 'waiting_review');
  assert.deepEqual(mixed.summary, { planned: 2, generated: 1, needsReview: 1, failed: 1 });
  const [reviewable, failed] = mixed.generatedJobs;
  // The creator moves on with the finished video before retrying the failed one.
  await db.updateContentIdea(reviewable.ideaId, { status: 'scheduled' });
  const reviewableJob = await db.getGenerationJob(reviewable.jobId);
  const reviewableIdea = await db.getRow('SELECT * FROM content_ideas WHERE id = ?', [reviewable.ideaId]);

  // A retry that fails again leaves the run recoverable.
  await operator.resume(id, strategy);
  await operator.activeRuns.get(id);
  assert.deepEqual((await db.getOperatorRun(id)).summary, mixed.summary);

  failing.clear();
  await operator.resume(id, strategy);
  await operator.activeRuns.get(id);
  const recovered = await db.getOperatorRun(id);
  assert.equal(recovered.status, 'waiting_review');
  assert.deepEqual(recovered.summary, { planned: 2, generated: 2, needsReview: 2, failed: 0 });
  assert.equal(recovered.generatedJobs[1].jobId, failed.jobId);
  assert.equal(recovered.generatedJobs[1].productionId, `production-${failed.jobId}`);
  assert.equal(recovered.generatedJobs[1].error, null);

  // Only the failed video ran again. The finished one kept its job, output, review state and idea.
  assert.equal(calls.planned, 1);
  assert.deepEqual(calls.started, ['Reviewable video', 'Failed video']);
  assert.deepEqual(calls.resumed, [failed.jobId, failed.jobId]);
  assert.deepEqual(recovered.generatedJobs[0], reviewable);
  assert.deepEqual(await db.getGenerationJob(reviewable.jobId), reviewableJob);
  assert.deepEqual(await db.getRow('SELECT * FROM content_ideas WHERE id = ?', [reviewable.ideaId]), reviewableIdea);

  // Nothing is left to retry.
  await assert.rejects(() => operator.resume(id, strategy), { status: 409 });
  assert.equal((await db.getOperatorRun(id)).status, 'waiting_review');
}

/** Render the operator panel of dashboard/app.js with stand-in elements. */
async function testDashboard() {
  const source = await fs.readFile(path.join(__dirname, '../../dashboard/app.js'), 'utf8');
  const start = source.indexOf('function renderOperator(');
  const render = source.slice(start, source.indexOf('\nfunction ', start + 1));
  const show = run => {
    const elements = {};
    const $ = selector => elements[selector] ??= {
      elements: {}, dataset: {}, hidden: undefined,
      classList: { toggle: (_name, hidden) => { elements[selector].hidden = hidden; } }
    };
    const context = { $, document: {}, escapeHTML: String, label: String, statusChip: String, empty: String };
    vm.runInNewContext(`${render}\nrenderOperator(null, [run], {});`, { ...context, run });
    return { resume: elements['#resume-operator-run'], summary: elements['#operator-run-summary'].innerHTML };
  };
  const run = (status, failed) => ({ id: 'run-1', status, summary: { planned: 2, generated: 2 - failed, needsReview: 1, failed } });

  const mixed = show(run('waiting_review', 1));
  assert.equal(mixed.resume.hidden, false);
  assert.equal(mixed.resume.dataset.runId, 'run-1');
  assert.match(mixed.summary, /<span>Failed<\/span><strong>1<\/strong>/);

  const reviewOnly = show(run('waiting_review', 0));
  assert.equal(reviewOnly.resume.hidden, true);
  assert.doesNotMatch(reviewOnly.summary, /Failed/);
  assert.equal(show(run('completed_with_issues', 1)).resume.hidden, false);
  assert.equal(show(run('running', 1)).resume.hidden, true);
}

module.exports = async function testOperatorMixedRecovery() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'operator-mixed-'));
  const db = new Database();
  db.dbPath = path.join(directory, 'isolated.sqlite');
  try {
    await db.initialize();
    await testMixedRun(db);
    await testDashboard();
  } finally {
    if (db.db) await db.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
};

if (require.main === module) {
  module.exports()
    .then(() => console.log('Operator recovery: failed videos resume next to reviewable ones.'))
    .catch(error => { console.error(error); process.exitCode = 1; });
}
