'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { AnalyticsOptimizationAgent } = require('../../agents/analytics-optimization-agent');

test('extra whitespace in a title does not award unrelated tags relevance points', () => {
  const agent = AnalyticsOptimizationAgent.prototype;
  for (const title of ['space rocket', 'space  rocket', ' space rocket ', '\t  ', '']) {
    assert.equal(agent.scoreTagRelevance(['kitchen'], title), 0, JSON.stringify(title));
  }
});

test('each title keyword can match across tabs, newlines and spaces', () => {
  const agent = AnalyticsOptimizationAgent.prototype;
  for (const title of ['space rocket', 'space\tRocket', 'space\nrocket']) {
    assert.equal(agent.scoreTagRelevance(['ROCKET', 'kitchen'], title), 15);
  }
});
