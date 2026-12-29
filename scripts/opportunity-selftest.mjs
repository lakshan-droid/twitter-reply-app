// Offline test of the reply chance, low-cost learning and the news signal in training, with a pretend X.
// Uses SQLite; set BRAIN_TEST_PG_URL to an empty test database to run the same checks on Postgres.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const home = process.cwd();
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'opportunity-'));
for (const key of Object.keys(process.env)) {
  if (/^(TREG_|ZERNIO_|SUPABASE|DATABASE_URL|ENGINE_|X_|OPENLEDGER|OPENROUTER|ANTHROPIC)/.test(key) && key !== 'ENGINE_DB_POOL') delete process.env[key];
}
if (process.env.BRAIN_TEST_PG_URL) process.env.SUPABASE_DB_URL = process.env.BRAIN_TEST_PG_URL;
else process.env.ENGINE_DB_PATH = path.join(root, 'engine.db');
process.env.ANTHROPIC_CONFIG_DIR = path.join(root, 'no-login');
process.chdir(root);

const now = Date.now();
const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();
const asked = { lookup: [], search: [] };
let searchDown = false;
globalThis.fetch = async (url) => {
  const u = new URL(String(url));
  const tweet = (id, author, ago) => ({ id, author_id: `u-${author}`, text: 'hello', created_at: iso(now - ago), public_metrics: { impression_count: 500, like_count: 5, reply_count: 1, retweet_count: 0, quote_count: 0 } });
  let data;
  if (u.pathname === '/2/tweets') {
    const ids = u.searchParams.get('ids').split(',');
    asked.lookup.push(ids);
    data = ids.map((id) => tweet(id, 'a', 30 * HOUR));
  } else {
    asked.search.push(u.searchParams.get('query'));
    if (searchDown) return new Response('{}', { status: 500 });
    data = [tweet('990001', 'star', 5 * MIN)];
  }
  return new Response(JSON.stringify({ data, includes: { users: [...new Set(data.map((t) => t.author_id))].map((id) => ({ id, username: id.slice(2), name: id, public_metrics: { followers_count: 900 } })) }, meta: {} }), { status: 200 });
};

const { closeAll, getDb, getState } = await import('../backend/engine/db.mjs');
const { handleEngineRequest } = await import('../backend/engine/routes.mjs');
const { learnReplyEffects, replyChance } = await import('../backend/engine/opportunity.mjs');
const { learningRoom, runLearningReads } = await import('../backend/engine/learning/lean.mjs');
const { getSettings, updateSettings } = await import('../backend/engine/settings.mjs');
const { recordReads } = await import('../backend/engine/budget.mjs');
const { scorePosts } = await import('../backend/engine/learning/scoring.mjs');
const { retrain } = await import('../backend/engine/learning/daily.mjs');
const { FEATURE_NAMES } = await import('../backend/engine/learning/features.mjs');
const { heuristicModel, keepUntested, trainLogistic } = await import('../backend/engine/learning/model.mjs');
const users = { admin: { id: 0, name: 'Lakshan', role: 'Admin' }, arun: { id: 2, name: 'Arun', role: 'Member' } };
const call = async (who, method, p, body) => {
  let out;
  await handleEngineRequest({ method, headers: {} }, {}, { user: users[who], url: new URL(`http://x${p}`), readJsonBody: async () => body, sendJson: (_r, status, data) => { out = { status, ...data }; }, ip: '', rootDir: root });
  return out;
};

try {
  // ---- the score
  const post = (ageMin, extra = {}) => ({ posted_at: iso(now - ageMin * MIN), metrics_at: iso(now), views: 4000, replies: 12, author_followers: 20_000, viral_score: 0.6,
    author_handle: '@someone', text: 'Claude and ChatGPT both forget what I told them. AI memory should be portable.', agent_priority: 0, ...extra });
  const score = (p, ctx) => replyChance(p, ctx, now)?.score;
  const early = replyChance(post(14), {}, now);
  assert.ok(early.score >= 65, `early and quiet: ${early.score}`);
  assert.ok(early.reasons[0].good && early.reasons.some((r) => /Only 12 replies/.test(r.text)));
  const late = replyChance(post(300, { views: 2_000_000, replies: 900 }), {}, now);
  assert.ok(late.score < 65 && late.score < early.score - 25, `viral but crowded: ${late.score}`);
  assert.ok(late.reasons.some((r) => !r.good && r.text === 'Already 900 replies'));
  assert.ok(score(post(20, { views: 30, replies: 1, author_followers: 200, viral_score: 0.02 })) < 40, 'A tiny post is not worth it');
  assert.ok(score(post(14, { replies: 200 })) < early.score, 'More replies, less chance');
  assert.ok(score(post(14, { text: 'My lunch today' })) < early.score, 'Off topic counts for less');
  assert.ok(score(post(14, { agent_run_at: iso(now) })) < early.score, 'The agent said skip');
  assert.ok(score(post(300, { metrics_at: iso(now - 290 * MIN) })) < score(post(300)), 'Old numbers are trusted less');
  assert.equal(score(post(25 * 60)), undefined, 'Too old to answer');
  assert.ok(Number.isFinite(score({ posted_at: iso(now), author_handle: '@x', text: '' })), 'Works without any numbers');
  assert.ok(score(post(14), { effects: { 'author:someone': -1 } }) < early.score);

  // ---- learning from our replies: replies to @warm do well, to @cold badly, with the same posts
  const db = await getDb(root);
  let next = 7000;
  const answered = async (author, got, { views = 4000, replies = 12, wait = 15, laterViews = 9_000_000 } = {}) => {
    const id = (next += 1);
    const posted = now - 48 * HOUR;
    await db.run(`INSERT INTO engine_posts (id, x_post_id, author_handle, author_name, author_followers, text, tweet_url, source, posted_at) VALUES (?, ?, ?, 'A', 20000, 'hi', 'https://x.com/a/status/1', 'test', ?)`,
      id, String(id), `@${author}`, iso(posted));
    for (const [age, v] of [[wait - 1, views], [600, laterViews]]) await db.run('INSERT INTO engine_snapshots (post_id, age_min, likes, reposts, replies, quotes, bookmarks, views) VALUES (?, ?, 0, 0, ?, 0, 0, ?)', id, age, replies, v);
    await db.run(`INSERT INTO engine_results (x_post_id, kind, account, body, url, parent_x_id, posted_ms, checks) VALUES (?, 'reply', '@HeyOpenAI', 'x', 'https://x.com/i/status/1', ?, ?, ?)`,
      `9${id}`, String(id), posted + wait * MIN, JSON.stringify({ '24h': { views: got, likes: 0, replies: 0 } }));
  };
  for (let i = 0; i < 6; i += 1) { await answered('warm', 4000 + i); await answered('cold', 200 + i); }
  await answered('rare', 90_000);
  const first = await learnReplyEffects(root, now);
  assert.equal(first.replies, 13);
  assert.ok(first.effects['author:warm'] >= 0.2 && first.effects['author:cold'] <= -0.2, JSON.stringify(first.effects));
  assert.equal(first.effects['author:rare'], undefined, 'One lucky reply is not a lesson');
  assert.equal(first.proof.times, null, 'Nothing to compare with yet');
  // crowded posts, where the score is low and the replies did badly: the score is right
  for (let i = 0; i < 6; i += 1) await answered(`crowd${i}`, 60, { views: 300, replies: 400, wait: 100 });
  const second = await learnReplyEffects(root, now);
  assert.deepEqual([second.proof.top, second.proof.rest], [13, 6]);
  assert.ok(second.proof.times > 3);
  assert.equal((await call('arun', 'GET', '/api/engine/insights')).replyProof.times, second.proof.times);

  // ---- the app gets the score apart from the posts
  await db.run(`INSERT INTO engine_posts (id, x_post_id, author_handle, author_name, author_followers, text, tweet_url, source, posted_at, metrics_at, views, replies, viral_score) VALUES (1, '555', '@warm', 'W', 20000, 'AI memory should be portable', 'https://x.com/warm/status/555', 'test', ?, ?, 4000, 3, 0.6)`, iso(now - 10 * MIN), iso(now));
  const synced = await call('arun', 'GET', '/api/engine/sync');
  assert.ok(synced.replyChances['555'].score >= 65 && synced.replyChances['555'].reasons.some((r) => r.text === 'Our replies to this account do well'));
  assert.equal(synced.overlay['555'].replyChance, undefined);
  assert.equal(synced.replyChances['7001'], undefined, 'Two days old');

  // ---- low-cost learning: off by default, Admins only, inside its own limit
  process.env.X_API_BEARER_TOKEN = 'test';
  await db.run("DELETE FROM engine_posts WHERE x_post_id = '555'");
  await db.run('UPDATE engine_posts SET is_viral = 0');
  assert.equal((await getSettings(root)).learningReads, 'off');
  assert.equal(await runLearningReads(root, now), undefined);
  assert.equal(asked.lookup.length + asked.search.length, 0, 'Off means no X reads');
  assert.equal((await call('arun', 'PATCH', '/api/engine/settings', { learningReads: 'follow' })).status, 403);
  assert.equal((await call('admin', 'PATCH', '/api/engine/settings', { learningReads: 'everything' })).status, 400);
  assert.equal((await call('admin', 'PATCH', '/api/engine/settings', { learningReads: 'follow' })).settings.learningReads, 'follow');
  assert.deepEqual(await learningRoom(root), { mode: 'follow', left: 400, leftForNewPosts: 0 });

  const waiting = async (from, n) => { for (let i = 0; i < n; i += 1) await db.run(`INSERT INTO engine_posts (id, x_post_id, author_handle, author_name, text, tweet_url, source, posted_at, next_check_at) VALUES (?, ?, '@a', 'A', 'hi', 'https://x.com/a/status/1', 'test', ?, ?)`, from + i, String(from + i), iso(now - 30 * HOUR), now - 29 * HOUR); };
  await waiting(20_000, 8);
  await recordReads({ category: 'discovery', reads: 395, endpoint: 'test', shared: false }, root);
  await db.run("INSERT INTO engine_accounts (handle, handle_key, name, starred, enabled, source) VALUES ('star', 'star', 'star', 1, 1, 'manual')");
  assert.match(await runLearningReads(root, now), /final numbers for 5 post/);
  assert.deepEqual([asked.lookup.length, asked.lookup[0].length, asked.search.length], [1, 5, 0], 'Stops at the limit, no search for new posts, no late early looks');
  assert.equal(await runLearningReads(root, now + HOUR), undefined);
  assert.equal(asked.lookup.length, 1);

  // starred accounts too: new posts leave room for the follow-ups, and a search that fails does not stop them
  await updateSettings({ learningReads: 'starred' }, root);
  assert.deepEqual(await learningRoom(root), { mode: 'starred', left: 800, leftForNewPosts: 400 });
  searchDown = true;
  assert.match(await runLearningReads(root, now + 2 * HOUR), /final numbers for 3 post/);
  searchDown = false;
  await db.run('UPDATE engine_accounts SET last_checked_at = NULL');
  await db.run("DELETE FROM engine_state WHERE key LIKE 'xrequest:%'");
  assert.match(await runLearningReads(root, now + 3 * HOUR), /1 new post/);
  assert.ok(asked.search.every((q) => q.includes('from:star') && !/from:(?!star\b)/.test(q)), 'Starred accounts only');
  await recordReads({ category: 'discovery', reads: 450, endpoint: 'test', shared: false }, root);
  const searches = asked.search.length;
  await db.run('UPDATE engine_accounts SET last_checked_at = NULL');
  await runLearningReads(root, now + 4 * HOUR);
  assert.equal(asked.search.length, searches, 'The last reads are kept for the follow-ups');

  // ---- the news signal survives training
  await db.run(`INSERT INTO engine_news_stories (title, keywords, first_seen_at, last_seen_at, heat) VALUES ('Fed cuts rates', '["fed","rates","cuts"]', ?, ?, 7)`, iso(now), iso(now));
  await db.run(`INSERT INTO engine_posts (id, x_post_id, author_handle, author_name, text, tweet_url, source, posted_at) VALUES (2, '556', '@a', 'A', 'The Fed cuts rates today', 'https://x.com/a/status/556', 'test', ?)`, iso(now - 20 * MIN));
  await db.run('INSERT INTO engine_snapshots (post_id, age_min, likes, reposts, replies, quotes, bookmarks, views) VALUES (2, 18, 5, 0, 0, 0, 0, 50)');
  await scorePosts([2], root);
  assert.equal(Number((await db.get('SELECT news_heat FROM engine_predictions WHERE post_id = 2')).news_heat), 7, 'Written down when scored');
  const at = FEATURE_NAMES.indexOf('news_heat');
  const flat = (y, heat) => ({ x: FEATURE_NAMES.map((n) => (n === 'news_heat' ? heat : n === 'velocity' ? y + Math.random() : 1)), y });
  const never = Array.from({ length: 100 }, (_, i) => flat(i % 2, 0));
  assert.equal(trainLogistic(never).weights[at], 0, 'What went wrong before');
  assert.equal(keepUntested(trainLogistic(never), never).weights[at], heuristicModel().weights[at]);
  const often = Array.from({ length: 100 }, (_, i) => flat(i % 2, i % 2 ? 2 : i % 10 === 0 ? 2 : 0));
  assert.ok(!keepUntested(trainLogistic(often), often).untested.includes('news_heat'), 'Learned once there is enough to learn from');

  // identical posts, only the news behind them differs: training has to find that
  await db.tx(async (t) => {
    for (let i = 0; i < 400; i += 1) {
      const news = i % 4 === 0;
      const viral = news ? i % 20 !== 0 : i % 25 === 1;
      const posted = now - (2 + (i * 7 % 400) / 20) * 24 * HOUR - i * 1000;
      await t.run(`INSERT INTO engine_posts (id, x_post_id, author_handle, author_name, author_followers, text, tweet_url, source, posted_at, is_viral, outcome_engagement)
        VALUES (?, ?, '@b', 'B', 5000, 'same words', 'https://x.com/a/status/1', 'test', ?, ?, ?)`, 50_000 + i, String(50_000 + i), iso(posted), viral ? 1 : 0, viral ? 900 : 20);
      await t.run('INSERT INTO engine_snapshots (post_id, taken_at, age_min, likes, reposts, replies, quotes, bookmarks, views) VALUES (?, ?, 15, 20, 2, 3, 0, 1, 900)', 50_000 + i, iso(posted + 15 * MIN));
      await t.run("INSERT INTO engine_predictions (post_id, age_min, model, score, news_heat) VALUES (?, 15, 'heuristic', 0.1, ?)", 50_000 + i, news ? 6 : 0);
    }
  });
  const training = await retrain(root);
  assert.ok(training.trained, JSON.stringify(training));
  const model = JSON.parse((await db.get('SELECT params FROM engine_models WHERE active = 1')).params);
  assert.ok(model.weights[at] > 0.3 && !model.untested.includes('news_heat'), `news weight ${model.weights[at]}`);
  assert.ok(await getState(db, 'learning:replyEffects', null));
  console.log(`opportunity-selftest: all checks passed (${db.dialect})`);
} finally {
  await closeAll();
  process.chdir(home);
  await fs.rm(root, { recursive: true, force: true });
}
