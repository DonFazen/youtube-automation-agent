'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildShotPlan, reconcileShotTiming } = require('../../utils/narration-shot-planner');

function assertInvalidScene(scenes, pattern) {
  assert.throws(
    () => buildShotPlan(scenes),
    (error) => {
      assert.equal(error.code, 'INVALID_NARRATION_TIMING');
      assert.equal(error.status, 400);
      assert.match(error.message, pattern);
      return true;
    }
  );
}

test('buildShotPlan rejects null, non-object, missing, and blank parent scene IDs with scene position', () => {
  assertInvalidScene([null], /scene 1/i);
  assertInvalidScene([undefined], /scene 1/i);
  assertInvalidScene(['not-an-object'], /scene 1/i);
  assertInvalidScene([[]], /scene 1/i);
  assertInvalidScene([{ id: 's1', scriptText: 'First.' }, null], /scene 2/i);
  assertInvalidScene([{ scriptText: 'Missing id.' }], /scene 1/i);
  assertInvalidScene([{ id: 42, scriptText: 'Numeric id.' }], /scene 1/i);
  assertInvalidScene([{ id: '', scriptText: 'Empty id.' }], /scene 1/i);
  assertInvalidScene([{ id: '   \t\n ', scriptText: 'Blank id.' }], /scene 1/i);
  assertInvalidScene(
    [{ id: 's1', scriptText: 'First.' }, { id: '  ', scriptText: 'Second.' }],
    /scene 2/i
  );
});

test('buildShotPlan rejects duplicate parent scene IDs without reassigning IDs', () => {
  const scenes = [
    { id: 's', scriptText: 'First line.' },
    { id: 's', scriptText: 'Second line.' }
  ];
  assertInvalidScene(scenes, /scene 2.*duplicate|duplicate.*scene 2/i);
  assert.deepEqual(scenes.map((scene) => scene.id), ['s', 's']);

  assertInvalidScene(
    [
      { id: 'scene_a', scriptText: 'First line.' },
      { id: 'scene_b', scriptText: 'Second line.' },
      { id: ' scene_a ', scriptText: 'Third line.' }
    ],
    /scene 3/i
  );
});

test('buildShotPlan keeps distinct parent scene IDs with identical narration in order', () => {
  const scenes = [
    { id: 'scene_1', scriptText: 'The doors close. The train pulls away.' },
    { id: 'scene_2', scriptText: 'The doors close. The train pulls away.' }
  ];
  const before = JSON.stringify(scenes);
  const plan = buildShotPlan(scenes, { duration: 8 });
  assert.equal(JSON.stringify(scenes), before);
  assert.equal(plan.shots.length, 4);
  assert.deepEqual(
    plan.shots.map((shot) => ({
      parentSceneId: shot.parentSceneId,
      parentPosition: shot.parentPosition,
      spokenText: shot.spokenText
    })),
    [
      { parentSceneId: 'scene_1', parentPosition: 0, spokenText: 'The doors close.' },
      { parentSceneId: 'scene_1', parentPosition: 0, spokenText: 'The train pulls away.' },
      { parentSceneId: 'scene_2', parentPosition: 1, spokenText: 'The doors close.' },
      { parentSceneId: 'scene_2', parentPosition: 1, spokenText: 'The train pulls away.' }
    ]
  );
});

test('reconcileShotTiming rejects blank or non-text alignment method identifiers and keeps creator review for valid methods', () => {
  const existingShots = [{ id: 'shot_1', spokenText: 'Hello.', duration: 5 }];
  const segments = [{ text: 'Hello.', start: 0, end: 5 }];

  for (const method of ['', '   ', '\t\n', {}, [], 42, true, null, undefined]) {
    assert.throws(
      () =>
        reconcileShotTiming(existingShots, {
          duration: 5,
          alignment: { verified: true, method, segments }
        }),
      (error) => {
        assert.equal(error.code, 'INVALID_NARRATION_TIMING');
        assert.equal(error.status, 400);
        assert.match(error.message, /verified alignment/i);
        return true;
      }
    );
  }

  const reconciled = reconcileShotTiming(existingShots, {
    duration: 5,
    alignment: { verified: true, method: 'manual_review_v1', segments }
  });
  assert.equal(reconciled.timingBasis, 'verified_alignment');
  assert.equal(reconciled.requiresCreatorReview, true);
  assert.equal(reconciled.preservedShotIds, true);
  assert.equal(reconciled.preservedArtwork, true);
  assert.equal(reconciled.shots[0].id, 'shot_1');
  assert.equal(reconciled.shots[0].timingReviewRequired, true);
});

test('manual splits reject offsets inside graphemes before writing a shot', async () => {
  const { ManualProductionService } = require('../../utils/manual-production-service');
  const service = new ManualProductionService({}, { getEditableBundle: async () => ({}) });
  const writes = [];
  service.saveShot = async (_, shot) => writes.push(shot);
  service.insert = async (_, shot) => writes.push(shot);
  service.reindex = service.writeState = service.status = async () => {};
  const split = (spokenText, offset) => {
    service.shots = async () => [{
      id: 'shot', revision: 1, spokenText, sourceStart: 0,
      narrationStart: 0, narrationEnd: 4, duration: 4
    }];
    return service.restructure('demo', { shotId: 'shot', expectedRevision: 1, offset }, 'split');
  };

  for (const [text, offset] of [['  X',1],['X  ',2],['A🎬B', 2], ['Ae\u0301B', 2], ['A👩‍🚀B', 3]]) {
    await assert.rejects(split(text, offset), { status: 400 });
    assert.deepEqual(writes, []);
  }
  await split('A🎬B', 3);
  assert.deepEqual(writes.map(shot => shot.spokenText), ['A🎬', 'B']);
  assert.equal(writes[0].sourceEnd, 3);
  assert.equal(writes[1].sourceStart, 3);
});

test('Japanese narration uses real word boundaries and round trips without added spaces',()=>{
  const scriptText='朝です。夜です。'.repeat(20);
  const plan=buildShotPlan([{id:'ja',scriptText}]);
  assert.equal(plan.shots.length,40);
  assert.ok(plan.duration>=16);
  assert.ok(plan.shots.every(shot=>shot.duration>0));
  const shots=plan.shots.map((shot,id)=>({...shot,id:String(id)}));
  const alignment={verified:true,method:'manual_review_v1',segments:[{text:scriptText,start:0,end:80}]};
  const result=reconcileShotTiming(shots,{duration:80,alignment});
  assert.equal(result.shots.length,40);
  assert.equal(result.shots.at(-1).narrationEnd,80);
  assert.equal(result.shots.map(shot=>shot.spokenText).join(''),scriptText);
  for(const value of [42,{},[],true])assertInvalidScene([{id:'ja',scriptText:value}],/must be text/);
});

test('Keep established WebVTT timing for scripts with standalone symbols',()=>{
  const plan=buildShotPlan([{id:'mixed',scriptText:'A & <B> --> آج. Next!'}],{wordsPerMinute:120});
  assert.deepEqual(plan.shots.map(s=>[s.narrationStart,s.narrationEnd]),[[0,2.5],[2.5,3]]);
});
