// Offline test of single suggestions: change, new, reject, and the reference behind each. Real HTTP handler, pretend AI.
// Uses SQLite; set BRAIN_TEST_PG_URL to an empty test database to run the same checks on Postgres.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const home = process.cwd();
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'revise-'));
for (const key of Object.keys(process.env)) {
  if (/^(TREG_|ZERNIO_|SUPABASE|DATABASE_URL|ENGINE_DB|X_|OPENLEDGER|OPENROUTER|ANTHROPIC)/.test(key) && key !== 'ENGINE_DB_POOL') delete process.env[key];
}
if (process.env.BRAIN_TEST_PG_URL) process.env.SUPABASE_DB_URL = process.env.BRAIN_TEST_PG_URL;
else process.env.ENGINE_DB_PATH = path.join(root, 'engine.db');
process.env.ANTHROPIC_CONFIG_DIR = path.join(root, 'no-login'); // this computer may be signed in
process.chdir(root);

const asked = [];
let answer;
/** Scores for the check of drafts: one entry per draft, or null when the check fails. */
let review = null;
const reviewed = [];
const fine = { originality: 8, personality: 8, engagement: 8, human: 8, safe: 9, why: 'Nothing big.' };
globalThis.fetch = async (url, options) => {
  const body = JSON.parse(options.body);
  if (body.response_format.json_schema.schema.properties.reviews) {
    reviewed.push(body);
    if (!review) return new Response('{}', { status: 500 });
    const drafts = JSON.parse(body.messages[1].content);
    return new Response(JSON.stringify({ model: 'test', usage: {}, choices: [{ message: { content: JSON.stringify({ reviews: drafts.map((d) => ({ index: d.index, ...fine, ...review(d) })) }) } }] }), { status: 200 });
  }
  asked.push(body);
  return new Response(JSON.stringify({ model: 'test', usage: { prompt_tokens: 10, completion_tokens: 5 }, choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 });
};

const { handleEngineRequest } = await import('../backend/engine/routes.mjs');
const { upsertFetchedPosts } = await import('../backend/engine/posts.mjs');
const { collectEdits, learnFromEdits, lessonsPrompt } = await import('../backend/engine/learning/edits.mjs');
const { recordActivity } = await import('../backend/engine/activity.mjs');
const { proofOf } = await import('../backend/engine/reference.mjs');
const { updateSettings } = await import('../backend/engine/settings.mjs');
const { closeAll, getDb } = await import('../backend/engine/db.mjs');
const users = { admin: { id: 0, name: 'Lakshan', role: 'Admin' }, arun: { id: 2, name: 'Arun', role: 'Member' }, mia: { id: 3, name: 'Mia', role: 'Member' } };
const call = async (who, method, p, body) => {
  let out;
  await handleEngineRequest({ method, headers: {} }, {}, { user: users[who], url: new URL(`http://x${p}`), readJsonBody: async () => body, sendJson: (_r, status, data) => { out = { status, ...data }; }, ip: '', rootDir: root });
  return out;
};
const url = 'https://x.com/small/status/777';
const said = (text, extra = {}) => ({ text, label: 'Short and dry', borrowed: 'The one-line complaint', said: 'I made it shorter.', ...extra });
const revise = (who, extra) => call(who, 'POST', '/api/engine/revise', { kind: 'post', action: 'change', text: 'One subscription is enough. We counted.', account: '@HeyOpenAI', url, source: 'made up by the browser', others: [], ...extra });
const prompt = () => asked.at(-1).messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');

try {
  await upsertFetchedPosts([{ xPostId: '777', handle: '@small', authorName: 'Small', authorFollowers: 4000, text: 'I pay for four AI apps and use one. Tell me I am not alone.', tweetUrl: url, likes: 900, reposts: 80, replies: 60, views: 60_000, postedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(), categories: ['AI & data'] }]);

  // the proof: read from what we stored, judged against the size of the account
  const { reference } = await call('arun', 'GET', `/api/engine/reference?url=${encodeURIComponent(url)}`);
  assert.deepEqual([reference.views, reference.likes, reference.reach, reference.proof, reference.author], [60_000, 900, 15, 'viral', '@small']);
  assert.equal((await call('arun', 'GET', '/api/engine/reference?url=https://x.com/nobody/status/1')).reference, null);
  assert.equal(proofOf({ views: 60_000, reach: 0.1, usual: 0.5 }), 'unproven', 'Normal for a big account');
  assert.equal(proofOf({ views: 900, reach: 9 }), 'unproven', 'Too few people saw it');
  assert.equal(proofOf({ views: 5000, reach: 1.2 }), 'rising');

  // a news article is in the feed of other sites too: it still counts as news, with its outlets
  const db = await getDb(root);
  const iso = new Date().toISOString();
  const story = 'https://news.test/a';
  await db.run('INSERT INTO engine_news_stories (id, title, items, sources, heat, first_seen_at, last_seen_at) VALUES (1, ?, 4, 3, 5, ?, ?)', 'AI bills are up', iso, iso);
  await db.run("INSERT INTO engine_news_items (source_id, guid, title, url, published_at, fetched_at, story_id) VALUES (1, 'a', 'AI bills are up', ?, ?, ?, 1)", story, iso, iso);
  await db.run("INSERT INTO engine_world_items (platform, guid, work_key, title, body, url, at_ms, seen_ms) VALUES ('news', 'a', 'world:1', 'AI bills are up', '', ?, ?, ?)", story, Date.now(), Date.now());
  const news = (await call('arun', 'GET', `/api/engine/reference?url=${encodeURIComponent(story)}`)).reference;
  assert.deepEqual([news.kind, news.outlets, news.proof], ['news', 3, 'news']);

  // refused before any AI call
  assert.equal((await revise('arun', { ask: 'shorter' })).status, 400, 'No AI key');
  process.env.OPENLEDGER_API_KEY = 'test';
  assert.equal((await revise('arun', { ask: ' ' })).status, 400);
  assert.equal((await revise('arun', { action: 'reject' })).status, 400, 'A rejection needs a criterion');
  assert.equal((await revise('arun', { action: 'reject', reason: 'I do not like it' })).status, 400, 'Words alone are not enough');
  assert.equal((await revise('arun', { action: 'reject', criterion: 'freshness' })).status, 400, 'That one is about the post');
  assert.equal((await revise('arun', { action: 'reject', criterion: 'constructor' })).status, 400);
  assert.equal((await revise('arun', { action: 'publish' })).status, 400);
  assert.equal((await revise('arun', { ask: 'shorter', url: '' })).status, 400, 'No reference, no suggestion');
  assert.equal((await revise('arun', { ask: 'shorter', account: 'nobody' })).status, 400);
  assert.equal(asked.length, 0);

  // a change: the ask, the stored post, the persona and the other suggestions reach the AI, and only one text comes back
  answer = said('One subscription is plenty.');
  const changed = await revise('arun', { ask: 'make it funnier', asked: ['shorter'], others: ['Four apps, one brain.'] });
  assert.deepEqual([changed.status, changed.text, changed.said, changed.borrowed, changed.check], [200, 'One subscription is plenty.', 'I made it shorter.', 'The one-line complaint', []]);
  for (const part of ['now asks: make it funnier', '- shorter', 'Four apps, one brain.', 'Tell me I am not alone', 'Lowercase, short and dry', 'chronically online', 'lives on the internet', 'ONE text only']) assert.ok(prompt().includes(part), part);
  assert.ok(!prompt().includes('made up by the browser'), 'The stored post wins');

  // A picture keeps its concept when a change says nothing about it, and can become a normal post when someone asks.
  const wedding = 'A wedding photo. The groom has three phones, each with another AI open.';
  answer = said('he said "just one more model".', { format: 'creative', concept: '' });
  const drawn = await revise('arun', { ask: 'shorter caption', format: 'creative', concept: wedding });
  assert.deepEqual([drawn.format, drawn.concept, prompt().includes(wedding)], ['creative', wedding, true]);
  answer = said('commitment issues, but for language models.', { format: 'line', concept: 'left over' });
  const plainOne = await revise('arun', { ask: 'make it a one-liner', format: 'creative', concept: wedding });
  assert.deepEqual([plainOne.format, plainOne.concept], ['line', '']);
  // A quote needs a post on X and leaves room for its link; religion and politics are always pointed out.
  answer = said(`${'a'.repeat(262)}`, { format: 'quote', concept: '' });
  const quoted = await revise('arun', { ask: 'quote it' });
  assert.deepEqual([quoted.format, quoted.check], ['quote', ['Too long for X. Shorten it.']]);
  answer = said('the pope asked for a second opinion from another model.');
  assert.match((await revise('arun', { ask: 'funnier' })).check.join(' '), /Touches religion/);

  // a number the person gave is fine, one the AI adds is pointed out
  answer = said('We cancelled 4 of them. 87% agree.');
  assert.deepEqual((await revise('arun', { ask: 'say we cancelled 4' })).check, ['Check this number: 87.']);

  // rejected with a reason: a new one, which knows what was rejected and why, for everyone on this post
  answer = said('your wallet called. it wants one login.');
  const next = await revise('mia', { action: 'reject', criterion: 'engagement', reason: 'Too safe', text: 'AI subscriptions are adding up.' });
  assert.equal(next.text, 'your wallet called. it wants one login.');
  assert.match(prompt(), /AI subscriptions are adding up\." Reason: Would not get reactions: Too safe/);
  answer = said('AI subscriptions are adding up.');
  assert.match((await revise('arun', { action: 'new' })).check.join(' '), /Very close to another suggestion/);

  // a new text is checked on the same criteria as the daily ideas; a change someone asked for is not
  review = () => ({ human: 3, why: 'It is a slogan.' });
  answer = said('Three apps down. One to go.');
  assert.match((await revise('arun', { action: 'new' })).check.join(' '), /Weak on "Sounds like AI": It is a slogan\./);
  const checks = reviewed.length;
  answer = said('Two apps down.');
  assert.deepEqual([(await revise('arun', { ask: 'two' })).status, reviewed.length], [200, checks]);
  review = null;

  // a copy of the original is thrown away; a failed AI still keeps the reason
  answer = said('I pay for four AI apps and use one. Tell me I am not alone.');
  assert.equal((await revise('arun', { ask: 'closer to the original' })).status, 502);
  answer = { text: '' };
  assert.equal((await revise('arun', { action: 'reject', criterion: 'personality', reason: 'Not funny' })).status, 502);
  assert.match(await lessonsPrompt(root, ['HeyOpenAI']), /Reason: Not our voice: Not funny/);
  assert.doesNotMatch(await lessonsPrompt(root, ['Ramkumartweet']), /Not funny/, 'Only for the account it was about');

  // replies work the same way, also without a persona
  answer = said('Four apps, one of them used. Which one won?', { borrowed: 'x' });
  const reply = await revise('arun', { kind: 'reply', action: 'new', account: '', text: 'Same here.' });
  assert.deepEqual([reply.status, reply.borrowed], [200, '']);

  // the daily limit counts
  await updateSettings({ aiDailyLimit: 1 }, root);
  assert.equal((await revise('arun', { ask: 'shorter' })).status, 429);
  await updateSettings({ aiDailyLimit: 150 }, root);

  // the reference goes with the post to approval, from our own numbers and not the browser's
  const own = await call('arun', 'POST', '/api/engine/own', { action: 'submit', text: 'One subscription is plenty.', targets: [{ account: '@HeyOpenAI' }], from: { url, author: '@small', draft: 'x', borrowed: 'The complaint', idea: 'y', ref: { views: 9e9, proof: 'viral' } } });
  assert.deepEqual([own.post.from.ref.views, own.post.from.borrowed, own.post.from.idea], [60_000, 'The complaint', 'y']);

  // and stays with it in the history
  await recordActivity(db, { user: { id: 0, name: 'Lakshan', role: 'Admin' }, action: 'posted', post: { key: own.post.id, platform: 'x' }, detail: { text: 'One subscription is plenty.', url: 'https://x.com/HeyOpenAI/status/9', account: '@HeyOpenAI' } });
  const [went] = (await call('arun', 'GET', '/api/engine/posted')).items;
  assert.deepEqual([went.from.url, went.from.ref.proof], [url, 'viral']);

  // the engine learns from both: what was rejected, and what people ask for
  const seen = await collectEdits(root);
  assert.deepEqual([seen.sentBack.map((s) => s.reason), seen.asked.map((a) => a.asked)], [['Not our voice: Not funny', 'Would not get reactions: Too safe'], ['two', 'say we cancelled 4', 'funnier', 'quote it', 'make it a one-liner', 'shorter caption', 'make it funnier']]);
  await call('arun', 'POST', '/api/engine/recreate', { text: ' ' });
  answer = said('Fewer logins. Same brain.');
  await revise('arun', { ask: 'less advert' });
  answer = { lessons: [{ account: '@HeyOpenAI', rule: 'Be bolder than feels safe.', examples: [0, 1] }] };
  assert.equal((await learnFromEdits(root)).learned, true);
  assert.match(prompt(), /asked for a change/);
  assert.match(await lessonsPrompt(root, ['HeyOpenAI']), /Be bolder than feels safe/);

  console.log(`revise-selftest: all checks passed (${(await getDb(root)).dialect})`);
} finally {
  await closeAll();
  process.chdir(home);
  await fs.rm(root, { recursive: true, force: true });
}
