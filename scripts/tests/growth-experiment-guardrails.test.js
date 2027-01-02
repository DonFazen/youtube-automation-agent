const assert = require('node:assert/strict');
const test = require('node:test');
const { GrowthExperimentService } = require('../../utils/growth-experiment-service');

function traffic(armId, browse) {
  return { armId, trafficSources: [
    { source: 'browse', percentage: browse },
    { source: 'search', percentage: 100 - browse }
  ] };
}

function samplesFor(shiftedArm) {
  return ['control', 'variant'].flatMap(id => id === shiftedArm
    ? [traffic(id, 100), traffic(id, 0)]
    : [traffic(id, 50), traffic(id, 50)]);
}

function serviceFor(samples = samplesFor()) {
  return new GrowthExperimentService({
    listExperimentSamples: async () => samples,
    updateExperimentArm: async () => {}
  }, null, null, { logger: {} });
}

function experiment(guardrails, overrides = {}) {
  return {
    id: 'fixture',
    minImpressions: 1000,
    guardrails,
    arms: [
      {
        id: 'control', isControl: true, label: 'Control',
        result: { impressions: 1000, clicks: 50, ctr: 5, averageViewPercentage: 55, ...(overrides.control || {}) }
      },
      {
        id: 'variant', label: 'Variant',
        result: { impressions: 1000, clicks: 200, ctr: 20, averageViewPercentage: 54, ...(overrides.variant || {}) }
      }
    ]
  };
}

test('an explicit zero retention limit applies to a one-point drop', async () => {
  const result = await serviceFor().evaluate(experiment({ maximumRetentionDropPoints: 0, maximumTrafficSourceShiftPoints: 20 }));
  assert.equal(result.guardrails.passed, false);
  assert.equal(result.winnerArmId, null);
  assert.equal(result.guardrails.retentionDropPoints, -1);
});

test('an explicit zero traffic shift limit applies to a one-point shift', async () => {
  const samples = [
    { armId: 'control', trafficSources: [{ source: 'browse', percentage: 50 }] },
    { armId: 'control', trafficSources: [{ source: 'browse', percentage: 50 }] },
    { armId: 'variant', trafficSources: [{ source: 'browse', percentage: 50 }] },
    { armId: 'variant', trafficSources: [{ source: 'browse', percentage: 49 }, { source: 'search', percentage: 1 }] }
  ];
  const result = await serviceFor(samples).evaluate(experiment({
    maximumRetentionDropPoints: 5,
    maximumTrafficSourceShiftPoints: 0
  }, { variant: { averageViewPercentage: 55 } }));
  assert.equal(result.guardrails.trafficSourceShiftPoints, 1);
  assert.equal(result.guardrails.passed, false);
  assert.equal(result.winnerArmId, null);
});

test('absent guardrail limits keep the existing defaults', async () => {
  const allowed = await serviceFor().evaluate(experiment({}, { variant: { averageViewPercentage: 51 } }));
  assert.equal(allowed.guardrails.passed, true);
  assert.equal(allowed.winnerArmId, 'variant');
  assert.equal(allowed.guardrails.retentionDropPoints, -4);
  const rejected = await serviceFor().evaluate(experiment(undefined, { variant: { averageViewPercentage: 49 } }));
  assert.equal(rejected.guardrails.passed, false);
  assert.equal(rejected.winnerArmId, null);
  assert.equal(rejected.guardrails.retentionDropPoints, -6);
});

test('an explicit zero limit still allows a win when there is no regression or shift', async () => {
  const result = await serviceFor().evaluate(experiment({
    maximumRetentionDropPoints: 0,
    maximumTrafficSourceShiftPoints: 0
  }, { variant: { averageViewPercentage: 55 } }));
  assert.equal(result.guardrails.passed, true);
  assert.equal(result.winnerArmId, 'variant');
});

for (const id of ['control', 'variant']) {
  test(`a traffic shift on the ${id} prevents a winner`, async () => {
    const result = await serviceFor(samplesFor(id)).evaluate(experiment({ maximumTrafficSourceShiftPoints: 20 }));
    assert.equal(result.guardrails.trafficSourceShiftPoints, 100);
    assert.equal(result.guardrails.passed, false);
    assert.equal(result.winnerArmId, null);
    assert.ok(result.reason.includes(id));
  });
}

test('a stable comparison allows the higher CTR to win', async () => {
  const result = await serviceFor().evaluate(experiment({ maximumTrafficSourceShiftPoints: 20 }));
  assert.equal(result.guardrails.trafficSourceShiftPoints, 0);
  assert.equal(result.guardrails.passed, true);
  assert.equal(result.winnerArmId, 'variant');
});

test('one missing control sample leaves the comparison inconclusive', async () => {
  const result = await serviceFor(samplesFor().slice(1)).evaluate(experiment({}));
  assert.equal(result.guardrails.passed, false);
  assert.equal(result.winnerArmId, null);
});
