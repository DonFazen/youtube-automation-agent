const assert = require('node:assert/strict');
const test = require('node:test');
const { YouTubeAutomationAgent } = require('../../index');

const validate = YouTubeAutomationAgent.prototype.validateChannelStrategy;
const strategy = { objective: 'Teach', audience: 'Students', contentPillars: [' Math '] };

test('channel strategy rejects malformed fields before conversion', () => {
  for (const [key, value] of [
    ['objective', {}], ['audience', false], ['contentPillars', ['Math', {}]],
    ['contentPillars', [false]], ['contentPillars', [null]], ['cadencePerWeek', true],
    ['videosPerRun', [2]], ['monthlyBudget', false], ['targetValue', [42]]
  ]) {
    assert.throws(() => validate({ ...strategy, [key]: value }), new RegExp(key));
  }
});

test('channel strategy accepts numbers and numeric form strings', () => {
  const result = validate({ ...strategy, cadencePerWeek: '2', videosPerRun: 1, monthlyBudget: '0' });
  assert.deepEqual(result.contentPillars, ['Math']);
  assert.equal(result.cadencePerWeek, 2);
  assert.equal(result.monthlyBudget, 0);
});
