const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Database } = require('../../database/db');
const { YouTubeAutomationAgent } = require('../../index');

test('optional strategy numbers can be cleared without resetting omitted fields', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'strategy-'));
  const db = new Database();
  db.dbPath = path.join(directory, 'strategy.db');
  const update = async fields => {
    const current = await db.getChannelStrategy() || {};
    const strategy = YouTubeAutomationAgent.prototype.validateChannelStrategy(fields, current);
    await db.saveChannelStrategy(strategy);
    const saved = await db.getChannelStrategy();
    return [saved.target_value, saved.monthly_budget];
  };

  try {
    await db.initialize();
    await update({
      objective: 'Teach', audience: 'Students', contentPillars: ['Math'],
      targetValue: 500, monthlyBudget: 40
    });
    assert.deepEqual(await update({}), [500, 40]);
    assert.deepEqual(await update({ targetValue: null }), [null, 40]);
    assert.deepEqual(await update({ monthlyBudget: 0 }), [null, 0]);
    await db.saveChannelStrategy({ status: 'paused' });
    assert.deepEqual(await update({}), [null, 0]);
    assert.deepEqual(await update({ monthlyBudget: null }), [null, null]);
    await db.close();
    await db.initialize();
    const reloaded = await db.getChannelStrategy();
    assert.equal(reloaded.target_value, null);
    assert.equal(reloaded.monthly_budget, null);
  } finally {
    await db.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
