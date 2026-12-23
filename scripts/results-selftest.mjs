// Offline test of "how our own posts did" and of replies written for the right account, with a pretend X and AI.
// Uses SQLite; set BRAIN_TEST_PG_URL to an empty test database to run the same checks on Postgres.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const home = process.cwd();
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'results-'));
for (const key of Object.keys(process.env)) {
  if (/^(TREG_|ZERNIO_|SUPABASE|DATABASE_URL|ENGINE_|X_|OPENLEDGER|OPENROUTER|ANTHROPIC)/.test(key) && key !== 'ENGINE_DB_POOL') delete process.env[key];
}
if (process.env.BRAIN_TEST_PG_URL) process.env.SUPABASE_DB_URL = process.env.BRAIN_TEST_PG_URL;
else process.env.ENGINE_DB_PATH = path.join(root, 'engine.db');
process.env.ANTHROPIC_CONFIG_DIR = path.join(root, 'no-login'); // this computer may be signed in
process.chdir(root);

const now = Date.now();
const HOUR = 3_600_000;
const tweets = new Map(); // what the pretend X knows
const reads = [];
const asked = [];
let account = 'elangovankamesh';
let xDown = false;
const ok = (body) => new Response(JSON.stringify(body), { status: 200 });
globalThis.fetch = async (url, options) => {
  const u = new URL(String(url));
  if (u.pathname === '/2/tweets') {
    const ids = u.searchParams.get('ids').split(',');
    reads.push(ids);
    if (xDown) return new Response('{}', { status: 503 });
    const data = ids.map((id) => tweets.get(id)).filter(Boolean);
    return ok({ data, includes: { users: [...new Set(data.map((t) => t.author_id))].map((id) => ({ id, username: id.slice(2), name: id })) } });
  }
  const body = JSON.parse(options.body);
  asked.push(body);
  const schema = body.response_format?.json_schema.schema.properties || {};
  const content = schema.suggestions
    ? { account, accountReason: 'It is a question about careers.', suggestions: [0, 1, 2, 3, 4].map((i) => ({ style: 'Insight', text: `Reply ${i} from Hey Open` })) }
    : { scores: [0, 1, 2, 3, 4].map((index) => ({ index, accuracy: 9, brandVoice: 9, specificity: 9, freshness: 9, risk: 1 })), selections: [0, 1, 2].map((index) => ({ index, reason: 'ok' })) };
  return ok({ model: 'test', usage: {}, choices: [{ message: { content: JSON.stringify(content) } }] });
};

const { handleEngineRequest } = await import('../backend/engine/routes.mjs');
const { recordActivity } = await import('../backend/engine/activity.mjs');
const { checkResults, resultsFor, resultsSummary } = await import('../backend/engine/results.mjs');
const { callBrainTool } = await import('../backend/engine/brain/tools.mjs');
const { updateSettings } = await import('../backend/engine/settings.mjs');
const { closeAll, getDb } = await import('../backend/engine/db.mjs');
const users = { admin: { id: 0, name: 'Lakshan', role: 'Admin' }, arun: { id: 2, name: 'Arun', role: 'Member' } };
const call = async (who, method, p, body) => {
  let out;
  await handleEngineRequest({ method, headers: {} }, {}, { user: users[who], url: new URL(`http://x${p}`), readJsonBody: async () => body, sendJson: (_r, status, data) => { out = { status, ...data }; }, ip: '', rootDir: root });
  return out;
};

try {
  const db = await getDb(root);
  const live = async (id, { by = 'ElangovanKamesh', said = by, text = `Text ${id}`, ago = 0, views = 100, own = false, onX = true } = {}) => {
    await recordActivity(db, { user: users.admin, action: 'posted', post: { platform: 'x', key: own ? `note:own-${id}` : `x:9${id}`, label: 'Original', url: 'https://x.com/a/status/9' },
      detail: { text, url: `https://x.com/i/status/${id}`, account: `@${said}` }, now: now - ago });
    if (onX) tweets.set(id, { id, author_id: `u-${by}`, text: own ? text : `@someone @else ${text}`, created_at: new Date(now - ago).toISOString(), public_metrics: { impression_count: views, like_count: 3, reply_count: 1, retweet_count: 0, quote_count: 0 } });
  };
  const row = (id) => db.get('SELECT * FROM engine_results WHERE x_post_id = ?', id);

  // checks at 1 hour, 24 hours and 3 days, each paid for once
  await live('100', { text: 'Tom &amp; Jerry?' });
  assert.deepEqual(await checkResults(root, { now }), { added: 1, checked: 0 });
  assert.equal(reads.length, 0, 'Not due yet, so no X read');
  assert.match((await checkResults(root, { now: now + HOUR })).reason, /X_API_BEARER_TOKEN/);
  process.env.X_API_BEARER_TOKEN = 'test';
  xDown = true;
  await assert.rejects(checkResults(root, { now: now + HOUR }));
  xDown = false;
  assert.equal((await checkResults(root, { now: now + HOUR + 60_000 })).checked, 0, 'Waits before it tries again');
  // two at once: only one of them reads
  const both = await Promise.all([1, 2].map(() => checkResults(root, { now: now + HOUR + 11 * 60_000 })));
  assert.equal(both.reduce((n, r) => n + r.checked, 0), 1);
  assert.equal(reads.length, 2);
  assert.deepEqual([(await row('100')).body, Number((await row('100')).views), (await row('100')).account], ['Tom & Jerry?', 100, '@ElangovanKamesh']);
  tweets.get('100').public_metrics.impression_count = 900;
  assert.equal((await checkResults(root, { now: now + 5 * HOUR })).checked, 0);
  assert.equal((await checkResults(root, { now: now + 24 * HOUR })).checked, 1);
  assert.equal((await checkResults(root, { now: now + 72 * HOUR })).checked, 1);
  assert.equal((await checkResults(root, { now: now + 200 * HOUR })).checked, 0);
  const checks = JSON.parse((await row('100')).checks);
  assert.deepEqual(Object.entries(checks).map(([k, v]) => [k, v.views]), [['1h', 100], ['24h', 900], ['3d', 900]]);
  assert.equal(Number((await db.get("SELECT SUM(reads) AS n FROM engine_reads WHERE category = 'ops'")).n), 3);

  // a deleted post and a link to someone else's post teach nothing; the same post is counted once
  await live('101', { ago: 30 * HOUR, onX: false });
  await live('102', { ago: 30 * HOUR, by: 'famous', said: 'HeyOpenAI', views: 9_000_000 });
  await live('102', { ago: 29 * HOUR, by: 'famous', said: 'HeyOpenAI', views: 9_000_000 });
  // the account that really posted it counts, not the one picked in the app
  await live('103', { ago: 30 * HOUR, by: 'Ramkumartweet', said: 'HeyOpenAI' });
  await checkResults(root, { now });
  assert.deepEqual([(await row('101')).dropped, (await row('102')).dropped, (await row('103')).account], ['gone', 'not ours', '@Ramkumartweet']);

  // patterns need 5 on both sides
  for (let i = 0; i < 6; i += 1) {
    await live(`20${i}`, { ago: 30 * HOUR, text: `What would you pick today${'?'.repeat(i + 1)}`, views: 600 + i });
    if (i < 3) await live(`30${i}`, { ago: 30 * HOUR, text: `Plain line ${'abc'[i % 3]}`, views: 200 + i });
  }
  await live('400', { ago: 30 * HOUR, own: true, text: 'A post of our own', views: 5000 });
  await live('401', { ago: 2 * HOUR, text: 'Too fresh to compare', views: 50_000 });
  await checkResults(root, { now });
  assert.deepEqual((await resultsSummary(root, { now })).patterns, [], 'Four without a question are not enough');
  for (const i of [3, 4]) await live(`30${i}`, { ago: 30 * HOUR, text: `Plain line ${i === 3 ? 'd' : 'e'}`, views: 200 + i });
  await checkResults(root, { now });
  const summary = await resultsSummary(root, { now });
  const kamesh = summary.accounts[0];
  assert.deepEqual([kamesh.account, kamesh.replies.n, kamesh.posts.n, kamesh.posts.views], ['@ElangovanKamesh', 12, 1, 5000]);
  assert.deepEqual(kamesh.patterns.map((p) => [p.trait, p.times]), [['asks a question', 3]]);
  assert.ok(!JSON.stringify(kamesh.best).includes('Too fresh'));
  assert.equal((await call('arun', 'GET', '/api/engine/results')).accounts.length, 2);
  assert.equal((await call('arun', 'POST', '/api/engine/results/check')).status, 403);
  assert.equal((await call('admin', 'POST', '/api/engine/results/check')).check.checked, 0);

  // the daily X limit holds
  await updateSettings({ dailyReadCap: 1 }, root);
  await live('500', { ago: 30 * HOUR });
  const readsBefore = reads.length;
  assert.match((await checkResults(root, { now })).reason, /limit/);
  assert.equal(reads.length, readsBefore);

  // the posted page shows the numbers
  const items = (await call('arun', 'GET', '/api/engine/posted?limit=100')).items;
  const numbers = (id) => items.find((i) => i.url.endsWith(`/${id}`)).result;
  assert.deepEqual([numbers('400').views, numbers('101').gone, numbers('102'), numbers('500')], [5000, true, null, null]);

  // the brain can look it up
  const tool = await callBrainTool('get_our_results', { account: '@elangovankamesh', kind: 'post' }, root);
  assert.deepEqual([tool.untrusted_text.accounts.length, tool.items.length, tool.items[0].checks['24h'].views], [1, 1, 5000]);
  await assert.rejects(callBrainTool('get_our_results', { kind: 'other' }, root));

  // pictures and videos: X's own addresses only, the best quick video, hidden when X marks the post sensitive
  const { mapTweets } = await import('../backend/xApi.mjs');
  const { upsertFetchedPosts } = await import('../backend/engine/posts.mjs');
  const withMedia = (id, media, extra = {}) => { const t = { id, author_id: 'u-m', text: 'Look at this', created_at: new Date(now - HOUR).toISOString(), public_metrics: {}, ...extra }; Object.defineProperty(t, '_raw', { value: { tweet: t, media } }); return t; };
  const mapped = mapTweets({ tweets: [
    withMedia('801', [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg', width: 800, height: 600, alt_text: 'A cat' }, { type: 'photo', url: 'https://evil.example/a.jpg' }]),
    withMedia('802', [{ type: 'video', preview_image_url: 'https://pbs.twimg.com/v.jpg', variants: [[256_000, 'low'], [2_176_000, 'mid'], [10_368_000, 'high']].map(([bit_rate, n]) => ({ bit_rate, content_type: 'video/mp4', url: `https://video.twimg.com/${n}.mp4` })) }]),
    withMedia('803', [{ type: 'photo', url: 'https://pbs.twimg.com/media/b.jpg' }], { possibly_sensitive: true }),
  ], users: [{ id: 'u-m', username: 'm', name: 'M' }], source: 'Watchlist', priority: 'High', topic: 'All', existingSet: new Set(), now, applyFilters: false });
  assert.deepEqual(mapped.map((p) => p.media), [[{ type: 'photo', image: 'https://pbs.twimg.com/media/a.jpg', w: 800, h: 600, alt: 'A cat' }],
    [{ type: 'video', image: 'https://pbs.twimg.com/v.jpg', video: 'https://video.twimg.com/mid.mp4', w: 0, h: 0, alt: '' }], []]);
  await upsertFetchedPosts(mapped, root);
  await upsertFetchedPosts([{ ...mapped[0], media: undefined, likes: 5 }], root); // new numbers alone keep the picture
  const synced = await call('arun', 'GET', '/api/engine/sync');
  assert.deepEqual([synced.overlay['801'].media.length, synced.overlay['802'].media[0].video, synced.overlay['803'].media], [1, 'https://video.twimg.com/mid.mp4', undefined]);

  // replies: the AI picks the account, sees the personas and our results, and the choice is stored
  process.env.OPENLEDGER_API_KEY = 'test';
  const post = { id: 1, xPostId: '777', tweetUrl: 'https://x.com/a/status/777', text: 'What should a student learn now?', authorName: 'A', handle: '@a', likes: 1, reposts: 0, replies: 0, views: 10, categories: [], createdAt: new Date(now).toISOString() };
  const auto = await call('arun', 'POST', '/api/engine/posts/suggestions', { post });
  assert.deepEqual([auto.status, auto.overlay.aiAccount, auto.overlay.aiAccountWhy, auto.overlay.aiSuggestions[0]], [200, '@ElangovanKamesh', 'It is a question about careers.', 'Reply 0 from @heyopenai']);
  const [system, turn] = asked[0].messages.map((m) => m.content);
  for (const part of ['@Ramkumartweet', '@HeyOpenAI', 'Choose one']) assert.ok(system.includes(part), part);
  assert.ok(turn.includes('usually 5000 views') && turn.includes('asks a question'));
  assert.ok(asked[1].messages[0].content.includes('@ElangovanKamesh') && !asked[1].messages[0].content.includes('@Ramkumartweet'), 'The judge knows the chosen account only');
  // a chosen account wins, and the company account does not tag itself
  const brand = await call('arun', 'POST', '/api/engine/posts/suggestions', { post, account: '@heyopenai' });
  assert.deepEqual([brand.overlay.aiAccount, brand.overlay.aiAccountWhy, brand.overlay.aiSuggestions[0]], ['@HeyOpenAI', null, 'Reply 0 from HeyOpen']);
  account = 'someone_else';
  assert.equal((await call('arun', 'POST', '/api/engine/posts/suggestions', { post })).overlay.aiAccount, null);
  assert.equal((await call('arun', 'POST', '/api/engine/posts/suggestions', { post, account: 'nobody' })).status, 400);
  assert.equal(await resultsFor(root, ['nobody']), '');
  console.log(`results-selftest: all checks passed (${db.dialect})`);
} finally {
  await closeAll();
  process.chdir(home);
  await fs.rm(root, { recursive: true, force: true });
}
