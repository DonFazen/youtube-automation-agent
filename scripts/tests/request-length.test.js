const assert = require('node:assert/strict');
const test = require('node:test');
const { YouTubeAutomationAgent } = require('../../index');

test('generation length defaults only for absent or null values', () => {
  const validate = YouTubeAutomationAgent.prototype.validateGenerateRequestBody;
  for (const body of [{}, { length: null }]) {
    assert.equal(validate(body).value.length, 'medium');
  }
  for (const length of ['short', 'medium', 'long', 'LONG']) {
    assert.equal(validate({ length }).value.length, length.toLowerCase());
  }
  for (const length of [42, false, {}, ['short'], '', 'unknown']) {
    const result = validate({ length });
    assert.equal(result.valid, false);
    assert.equal(result.status, 400);
    assert.match(result.error, /length/);
  }
});
