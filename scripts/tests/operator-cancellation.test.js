const { test } = require('node:test');
const assert = require('node:assert/strict');
const { AutonomousChannelOperator } = require('../../utils/autonomous-channel-operator');

function fixture(count, cancel) {
  const run = {};
  const notifications = [];
  const plan = Array.from({ length: count }, (_, i) => ({ topic: String(i + 1) }));
  const db = {
    getOperatorRun: async () => global.structuredClone(run),
    updateOperatorRun: async (_, changes) => Object.assign(run, global.structuredClone(changes)),
    createContentIdea: async idea => ({ id: idea.topic }),
    updateContentIdea: async () => {},
    getGenerationJob: async id => ({ id, status: id === String(count) ? 'running' : 'completed' }),
    updateGenerationJob: async () => {}
  };
  const operator = new AutonomousChannelOperator(db, {
    researchAndPlan: async () => ({ research: {}, plan }),
    startGenerationJob: async ({ topic }) => ({ id: topic, status: 'queued' }),
    waitForGenerationJob: async id => {
      if (id !== String(count)) return { status: 'completed', production_id: 'saved' };
      if (!cancel) return { status: 'failed', error: 'Producer failed' };
      await operator.cancel('run');
      return { status: 'cancelled' };
    },
    notify: async event => notifications.push(event)
  });
  return { run, notifications, execute: () => operator.execute('run', {}) };
}

for (const count of [1, 2]) {
  test(`cancellation during the last of ${count} jobs stops the operator`, async () => {
    const { run, notifications, execute } = fixture(count, true);
    await assert.rejects(execute, { code: 'OPERATOR_CANCELLED' });
    assert.equal(run.status, 'cancelled');
    assert.equal(run.stage, 'cancelled');
    assert.equal(run.generatedJobs.at(-1).status, 'cancelled');
    if (count === 2) assert.equal(run.generatedJobs[0].productionId, 'saved');
    assert.deepEqual(notifications, []);
  });
}

test('a producer failure without cancellation still fails the run', async () => {
  const { run, execute } = fixture(1, false);
  await execute();
  assert.equal(run.status, 'failed');
  assert.equal(run.summary.failed, 1);
});
