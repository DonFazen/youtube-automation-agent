'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AudienceEngagementService } = require('../../utils/audience-engagement-service');

test('duplicate classifications cannot undo quarantine in either order', () => {
  const known = ['a', 'b', 'c'].map(commentId => ({ commentId }));
  const flagged = { commentId: 'a', flags: ['spam', 'spam', 'unknown'] };
  const clean = { commentId: 'a', flags: [] };
  for (const pair of [[flagged, clean], [clean, flagged]]) {
    const { perComment, themes } = AudienceEngagementService.prototype.normalizeAnalysis({
      comments: [...pair, { commentId: 'd', flags: ['spam'] }, { commentId: 'a', flags: ['question'] }],
      themes: [
        { title: 'Too few', commentIds: ['a', 'b', 'b', 'd'] },
        { title: 'Enough', commentIds: ['a', 'b', 'c', 'c'] }
      ]
    }, known);
    assert.deepEqual(perComment.get('a').flags, ['spam', 'question']);
    assert.equal(perComment.has('d'), false);
    assert.deepEqual(themes.map(theme => theme.commentIds), [['b', 'c']]);
  }
});

test('topics keep the letters, marks and numbers of every script', () => {
  const topic = title => AudienceEngagementService.prototype.normalizedTopic(title);
  assert.equal(topic('سفر'), 'سفر');
  assert.notEqual(topic('سفر'), topic('موسم'));
  assert.equal(topic('  سفر،   کے لیے؟ '), 'سفر کے لیے');
  assert.equal(topic('「京都」の旅、2日間！'), '京都 の旅 2日間');
  assert.equal(topic('हिन्दी में सिखाओ'), 'हिन्दी में सिखाओ');
  assert.equal(topic('Cafe\u0301 tour'), topic('CAFÉ tour'));

  assert.equal(topic('How do I  START? (Part 2)'), 'how do i start part 2');
  assert.equal(topic("Don't-stop_now"), 'don t stop now');
  assert.equal(topic('1️⃣Budget tips ❤️'), '1 budget tips');
  for (const empty of ['?!… —', '。、！', '❤️ 👨‍👩‍👧', '   ', '', null, undefined]) assert.equal(topic(empty), '');
});

test('a request in Urdu is saved as a recommendation of its own', async () => {
  const saved = [];
  const service = Object.assign(Object.create(AudienceEngagementService.prototype), {
    db: {
      getAudienceComment: async id => ({ authorChannelId: id }),
      saveLearningRecommendation: async recommendation => {
        saved.push(recommendation);
        return recommendation;
      }
    }
  });
  const theme = title => ({ title, kind: 'request', count: 3, summary: 'Synthetic example', commentIds: ['one','two','three'] });
  await service.refreshAudienceRecommendations('video-1', { analysisMethod: 'ai', themes: ['سفر', 'موسم', '؟؟'].map(theme) });
  assert.deepEqual(saved.map(item => item.proposedChange.topic), ['سفر', 'موسم']);
  assert.notEqual(saved[0].fingerprint, saved[1].fingerprint);
});

test('only top-level comments move the sync marker', async () => {
  const at = time => `2026-12-01T${time}:00.000Z`;
  const comment = (id, publishedAt, textOriginal = `Comment ${id}`) => ({ id, snippet: { textOriginal, publishedAt } });
  const thread = (top, ...replies) => ({ id: top.id, snippet: { topLevelComment: top }, replies: { comments: replies } });
  const sync = async (stored, items, insight = null) => {
    const saved = [];
    const service = new AudienceEngagementService({
      getEngagementInsight: async () => insight,
      upsertAudienceComment: async row => {
        saved.push(row.commentId);
        stored.set(row.commentId, row);
      },
      countAudienceComments: async () => ({ total: stored.size }),
      saveEngagementInsight: async row => row
    }, null, null, { getChannelId: async () => 'channel', listCommentThreads: async () => ({ items }) });
    return { saved, insight: (await service.syncVideoComments('video-1')).insight };
  };

  const stored = new Map();
  const old = thread(comment('old', at('10:00')), comment('reply', at('12:00')));
  const first = await sync(stored, [old]);
  assert.equal(first.insight.newestCommentAt, at('10:00'));
  assert.equal(stored.get('reply').publishedAt, at('12:00'));

  const items = [thread(comment('new', at('11:00'))), old];
  const second = await sync(stored, items, first.insight);
  assert.deepEqual(second.saved, ['new']);
  assert.equal(second.insight.newestCommentAt, at('11:00'));

  const repeat = await sync(stored, items, second.insight);
  assert.deepEqual(repeat.saved, []);
  assert.deepEqual([...stored.keys()], ['old', 'reply', 'new']);

  // The first stored row of a thread is a reply when the top-level comment has no text.
  const empty = thread(comment('empty', at('10:30'), ''), comment('reply-to-empty', at('13:00')));
  assert.equal((await sync(new Map(), [empty])).insight.newestCommentAt, at('10:30'));

  for (const time of [undefined, 'not a date']) {
    const untimed = thread(comment('untimed', time), comment('early', at('09:00')), comment('late', at('14:00')));
    const alone = await sync(new Map(), [untimed]);
    assert.deepEqual(alone.saved, ['untimed', 'early', 'late']);
    assert.equal(alone.insight.newestCommentAt, null);
    const mixed = await sync(new Map(), [untimed, ...items], first.insight);
    assert.deepEqual(mixed.saved, ['untimed', 'early', 'late', 'new']);
    assert.equal(mixed.insight.newestCommentAt, at('11:00'));
  }
});

test('fallback analysis recognizes ASCII, Urdu and full-width question marks', () => {
  const comments = [
    { commentId: 'ascii', text: 'Ready?' },
    { commentId: 'urdu', text: 'کیا ہوا؟' },
    { commentId: 'fullwidth', text: '元気ですか？' },
    { commentId: 'repeated', text: 'کیا؟!؟؟' },
    { commentId: 'plain', text: 'Great video, thanks for sharing.' }
  ];
  const originalTexts = comments.map(c => c.text);
  const { perComment, themes } = AudienceEngagementService.prototype.buildFallbackAnalysis(comments);
  assert.deepEqual(themes, []);
  assert.deepEqual(comments.map(c => c.text), originalTexts);
  for (const id of ['ascii', 'urdu', 'fullwidth', 'repeated']) {
    assert.deepEqual(perComment.get(id), { flags: ['question'], sentiment: 'neutral' });
  }
  assert.deepEqual(perComment.get('plain'), { flags: [], sentiment: 'neutral' });
});

test('sync starts at publication and respects the four-hour refresh interval', () => {
  const now = new Date('2026-03-10T12:00:00Z');
  const tomorrow = '2026-03-11T12:00:00Z';
  const stale = { lastSyncedAt: '2026-03-10T08:00:00Z' };
  const due = (history, date) => AudienceEngagementService.prototype.isSyncDue(history, date, now);

  assert.equal(due(null, tomorrow), false);
  assert.equal(due(stale, tomorrow), false);
  assert.equal(due(null, now), true);
  assert.equal(due(null, null), true);
  assert.equal(due(null, 'invalid'), true);
  assert.equal(due(stale, 'invalid'), false);
  assert.equal(due(stale, '2026-03-10T07:00:00Z'), true);
  assert.equal(due({ lastSyncedAt: '2026-03-10T08:00:01Z' }, '2026-03-10T07:00:00Z'), false);
});

async function setup(t, options = {}, ai = null) {
  const { Database } = require('../../database/db');
  const db = new Database();
  db.dbPath = ':memory:';
  await db.initialize();
  t.after(() => db.close());
  const service = new AudienceEngagementService(db,{hasYouTubeScope:()=>true},ai,options);
  async function create(id) {
    await db.upsertAudienceComment({commentId:id,videoId:'video',text:'Question?',authorChannelId:'one'});
    return db.saveReplyDraft({commentId:id,videoId:'video',draftText:'Answer'});
  }
  return { service, db, create };
}

test('#399 #401 #402 #403 #407 concurrent approvals, quota, cleared edits and moderation', async t => {
  const posts = [];
  const { service, db, create } = await setup(t,{dailyReplyCap:1,insertComment: async data=>{posts.push(data);return {id:'posted'};}});
  const a = await create('a'), b = await create('b');
  const send = (id,editedText) => service.approveReplyDraft(id,{confirmed:true,editedText});
  await assert.rejects(send(a.id,''),{status:400});
  await db.setAudienceCommentAnalysis('a',['spam']);
  await assert.rejects(send(a.id,'test'),{status:409});
  await db.setAudienceCommentAnalysis('a',[]);
  const edited = await service.updateReplyDraft(a.id,{editedText:'a'.repeat(999)+'🎬more'});
  assert.ok(edited.editedText.endsWith('🎬'));
  const results = await Promise.allSettled([send(a.id),send(a.id),send(b.id)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(posts.length,1);
});

test('#400 a provider success followed by a failed local receipt cannot post twice',async t=>{
  let calls = 0;
  const {service,db,create} = await setup(t,{insertComment:async()=>({id:String(++calls)})});
  const a = await create('target');
  const update = db.updateReplyDraft.bind(db);
  db.updateReplyDraft = (id,change) => change.status === 'posted' ? Promise.reject(Error('disk')) : update(id,change);
  const send = () => service.approveReplyDraft(a.id,{confirmed:true});
  await assert.rejects(send);
  assert.equal((await db.getReplyDraft(a.id)).status,'reconciliation_required');
  await assert.rejects(send);
  assert.equal(calls,1);
});

test('#404–406 generated replies deduplicate IDs, reject objects and preserve edits',async t=>{
  const ai = {isAvailable:()=>true,generateText:async()=>JSON.stringify([
    {commentId:'c',reply:{}},{commentId:'b',reply:'first'},{commentId:'b',reply:'second'},{commentId:'a',reply:'another'}
  ])};
  const {service,db,create} = await setup(t,{},ai);
  const a = await create('a');
  await service.updateReplyDraft(a.id,{editedText:'personal'});
  for (const commentId of ['b','c']) await db.upsertAudienceComment({commentId,videoId:'video',text:'Question?'});
  await db.saveEngagementInsight({videoId:'video',analysisMethod:'ai',analyzedAt:new Date().toISOString()});
  const generated = await service.draftReplies('video');
  assert.equal(generated.length,2);
  assert.equal((await db.getReplyDraft(a.id)).editedText,'personal');
  await service.updateReplyDraft(a.id,{discard:true});
  await service.draftReplies('video');
  assert.equal((await db.getReplyDraft(a.id)).status,'discarded');
});

test('#408–411 and #418 bounded backfill, ties, edits, new replies and corrected ownership', async t=>{
  let channel = null;
  const entry = id => ({id,snippet:{publishedAt:'2026-12-31T00:00:00Z',authorChannelId:{value:'owner'},textOriginal:id}});
  const thread = id => ({snippet:{topLevelComment:entry(id)},replies:{comments:[]}});
  const first = thread('a');
  first.replies.comments.push(entry('r1'),entry('r2'));
  const pages = {first:{items:[first,thread('b')],nextPageToken:'next'},next:{items:[thread('c')]}};
  const {service,db} = await setup(t,{maxCommentsPerSync:2,getChannelId:async()=>channel,listCommentThreads:async({pageToken})=>pages[pageToken||'first']});
  const sync = async()=>{const x=await service.syncVideoComments('video'); assert.ok(x.fetched<=2);return x.fetched;};
  await sync();await sync();await sync();
  assert.equal((await db.countAudienceComments('video')).total,5);
  assert.equal(await sync(),0);
  first.snippet.topLevelComment.snippet.textOriginal = 'edited';
  first.replies.comments.push(entry('new'));
  await sync();
  assert.equal((await db.getAudienceComment('a')).text,'edited');
  assert.ok(await db.getAudienceComment('new'));
  channel = 'owner';
  await sync();
  assert.ok((await db.getAudienceComment('a')).isChannelOwner);
});

test('#412–416 viewer eligibility, distinct authors and fallback quarantine',async t=>{
  const {service,db,create} = await setup(t,{maxCommentsPerAnalysis:1},{isAvailable:()=>true,generateText:async()=>'{}'});
  await db.upsertAudienceComment({commentId:'owner',videoId:'video',text:'hello',isChannelOwner:true,likeCount:100});
  assert.equal(await service.analyzeVideo('video'),null);
  for (const id of ['a','b','c']) await create(id);
  await db.setAudienceCommentAnalysis('a',['spam']);
  const result = await service.analyzeVideo('video');
  assert.equal(result.analysisMethod,'fallback');
  assert.ok((await db.getAudienceComment('a')).flags.includes('spam'));
  assert.deepEqual(await service.refreshAudienceRecommendations('video',{analysisMethod:'ai',themes:[{title:'Video',kind:'request',count:3,commentIds:['a','b','c']}]}),[]);
});

test('#493 a malformed classification cannot clear an existing quarantine', async t => {
  let reply;
  const { service, db, create } = await setup(t, {}, { isAvailable: () => true, generateText: async () => JSON.stringify(reply) });
  for (const id of ['a', 'b', 'c']) await create(id);
  const flags = async id => (await db.getAudienceComment(id)).flags;
  const attention = insight => insight.attentionFlags.map(item => [item.commentId, item.categories]);
  const malformed = [{ flags: 'spam' }, {}, { flags: null }, { flags: { spam: true } }, { flags: ['SPAM'] }, { flags: [null] }];
  const themes = [{ title: 'Lenses', kind: 'request', commentIds: ['a', 'b', 'c'] }];

  for (const fields of malformed) {
    const label = JSON.stringify(fields);
    await db.setAudienceCommentAnalysis('a', ['spam']);
    await db.setAudienceCommentAnalysis('b', []);
    await db.setAudienceCommentAnalysis('c', ['scam']);
    const bad = { commentId: 'a', sentiment: 'negative', ...fields };

    reply = { comments: [bad], themes };
    let insight = await service.analyzeVideo('video');
    assert.equal(insight.analysisMethod, 'fallback', label);
    assert.ok((await flags('a')).includes('spam'), label);
    assert.deepEqual(attention(insight).sort(), [['a', ['spam']], ['c', ['scam']]], label);
    assert.equal(service.replyEligible(await db.getAudienceComment('a')), false, label);

    // The valid entries of a mixed batch still count, and an empty list still clears.
    reply = { comments: [bad, { commentId: 'b', sentiment: 'positive', flags: ['question'] }, { commentId: 'c', sentiment: 'neutral', flags: [] }], themes };
    insight = await service.analyzeVideo('video');
    assert.equal(insight.analysisMethod, 'ai', label);
    assert.equal(insight.analyzedCount, 2, label);
    assert.deepEqual(insight.sentiment, { method: 'ai', positive: 1, neutral: 1, negative: 0 }, label);
    assert.ok((await flags('a')).includes('spam'), label);
    assert.deepEqual([await flags('b'), await flags('c')], [['question'], []], label);
    assert.deepEqual(attention(insight), [['a', ['spam']]], label);
    assert.deepEqual(insight.themes.map(theme => theme.commentIds), [['b', 'c']], label);
  }
});

test('#493 a partly malformed flag list cannot clear an existing quarantine', async t => {
  let reply;
  const { service, db, create } = await setup(t, {}, { isAvailable: () => true, generateText: async () => JSON.stringify(reply) });
  for (const id of ['a', 'b', 'c', 'd']) await create(id);
  const themes = [{ title: 'Lenses', kind: 'request', commentIds: ['a', 'b', 'c', 'd'] }];
  const clean = { commentId: 'a', sentiment: 'neutral', flags: [] };
  const partly = flags => ({ commentId: 'a', sentiment: 'neutral', flags });
  // [flags stored before, entries for comment a, flags stored after]
  const cases = [
    [['spam'], [partly(['question', 'SPAM'])], ['question', 'spam']],
    [['spam'], [partly(['question', null])], ['question', 'spam']],
    [['spam'], [partly(['question', 'spam'])], ['question', 'spam']],
    [['spam'], [partly(['scam', null])], ['scam', 'spam']],
    [[], [partly(['spam', null])], ['spam']],
    [['spam'], [partly(['SPAM']), clean], ['spam']],
    [['spam'], [clean, partly(['question', null])], ['question', 'spam']],
    // Only quarantine is kept, and a fully valid answer can still clear it.
    [['praise'], [partly(['question', null])], ['question']],
    [['spam'], [partly(['question'])], ['question']],
    [['spam'], [clean], []]
  ];

  for (const [before, entries, after] of cases) {
    for (const alone of [true, false]) {
      const label = JSON.stringify({ before, entries, alone });
      await db.setAudienceCommentAnalysis('a', before);
      await db.setAudienceCommentAnalysis('b', []);
      await db.setAudienceCommentAnalysis('c', ['scam']);
      await db.setAudienceCommentAnalysis('d', []);
      reply = {
        comments: alone ? entries : [
          ...entries,
          { commentId: 'b', sentiment: 'positive', flags: ['question'] },
          { commentId: 'c', sentiment: 'neutral', flags: [] },
          { commentId: 'd', sentiment: 'neutral', flags: ['question', 'spam'] }
        ],
        themes
      };
      const insight = await service.analyzeVideo('video');
      const stored = await db.getAudienceComment('a');
      const quarantine = after.filter(flag => flag !== 'question');
      const flagged = Object.fromEntries(insight.attentionFlags.map(item => [item.commentId, item.categories]));

      assert.equal(insight.analysisMethod, 'ai', label);
      assert.deepEqual(stored.flags, after, label);
      assert.deepEqual(flagged.a || [], quarantine, label);
      assert.equal(service.replyEligible(stored), !quarantine.length, label);
      if (alone) continue;
      assert.equal(insight.analyzedCount, 4, label);
      assert.deepEqual((await db.getAudienceComment('b')).flags, ['question'], label);
      assert.deepEqual((await db.getAudienceComment('c')).flags, [], label);
      assert.deepEqual(flagged.d, ['spam'], label);
      assert.deepEqual(insight.themes[0].commentIds, quarantine.length ? ['b', 'c'] : ['a', 'b', 'c'], label);
    }
  }
});
