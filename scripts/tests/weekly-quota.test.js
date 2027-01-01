const assert = require('node:assert/strict');
const test = require('node:test');
const { YouTubeAutomationAgent } = require('../../index');
const { DailyAutomation } = require('../../schedules/daily-automation');

function fixture(counts) {
  const starts = [];
  const db = {
    getChannelStrategy: async () => ({ status: 'active', cadence_per_week: 3, videos_per_run: 2 }),
    getRow: async () => ({ count: counts.shift() }),
    getSetting: async () => null,
    setSetting: async () => assert.fail('a skipped run must not update the last generation time')
  };
  const autonomous = { start: async strategy => starts.push(strategy.videos_per_run) };
  const generateContent = YouTubeAutomationAgent.prototype.queueScheduledContent.bind({ db, autonomous });
  return { db, generateContent, starts };
}

test('dispatch respects remaining weekly capacity', async () => {
  for (const [count, expected] of [[0, [2]], [2, [1]], [3, []], [4, []]]) {
    const { generateContent, starts } = fixture([count]);
    await generateContent();
    assert.deepEqual(starts, expected);
  }
});

test('the quota can fill after the scheduler checks eligibility', async () => {
  const { db, generateContent, starts } = fixture([2, 3]);
  const scheduler = Object.assign(Object.create(DailyAutomation.prototype), {
    agents: { publishing: { getUpcomingSchedule: async () => [] } },
    db, generateContent,
    logger: { info() {}, startTimer: () => ({ end() {} }), error: assert.fail },
    logAutomationEvent: async () => assert.fail('no job should be logged as queued')
  });
  await scheduler.runDailyContentGeneration();
  assert.deepEqual(starts, []);
});
