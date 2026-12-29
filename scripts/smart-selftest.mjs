// Offline test of live trends, learning from edits, picture reading, today's plan and the stronger model,
// with a pretend AI. Uses SQLite; set BRAIN_TEST_PG_URL to an empty test database to run it on Postgres.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const home = process.cwd();
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'smart-'));
for (const key of Object.keys(process.env)) {
  if (/^(TREG_|ZERNIO_|SUPABASE|DATABASE_URL|ENGINE_DB|X_|OPENLEDGER|OPENROUTER|ANTHROPIC)/.test(key) && key !== 'ENGINE_DB_POOL') delete process.env[key];
}
if (process.env.BRAIN_TEST_PG_URL) process.env.SUPABASE_DB_URL = process.env.BRAIN_TEST_PG_URL;
else process.env.ENGINE_DB_PATH = path.join(root, 'engine.db');
process.env.ANTHROPIC_CONFIG_DIR = path.join(root, 'no-login');
process.chdir(root);

const asked = [];
const answers = {};
const kindOf = (props) => (props.trends ? 'trends' : props.lessons ? 'lessons' : props.shows ? 'shows' : props.ideas ? 'ideas' : props.scores ? 'judge' : props.suggestions ? 'replies' : 'other');
globalThis.fetch = async (url, options) => {
  const body = JSON.parse(options.body);
  const kind = kindOf(body.response_format.json_schema.schema.properties);
  asked.push({ kind, body, system: body.messages[0].content, user: body.messages[1].content });
  const answer = typeof answers[kind] === 'function' ? answers[kind](body) : answers[kind];
  if (!answer) return new Response(JSON.stringify({ error: { message: `no ${kind}` } }), { status: 500 });
  return new Response(JSON.stringify({ model: 'test', usage: { prompt_tokens: 10, completion_tokens: 5 }, choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 });
};
const last = (kind) => asked.filter((a) => a.kind === kind).pop();
const count = (kind) => asked.filter((a) => a.kind === kind).length;

const { closeAll, getDb, getState } = await import('../backend/engine/db.mjs');
const { handleEngineRequest } = await import('../backend/engine/routes.mjs');
const { upsertFetchedPosts } = await import('../backend/engine/posts.mjs');
const { generateSuggestions } = await import('../backend/engine/ai/replies.mjs');
const { groupByWords, listTrends, measure, refreshTrends, trendFor } = await import('../backend/engine/trends.mjs');
const { collectEdits, editLessons, learnFromEdits, lessonsPrompt } = await import('../backend/engine/learning/edits.mjs');
const { runDailyPlan, todaysPlan, writePlan } = await import('../backend/engine/plan.mjs');
const { bestHours, windowFor, windowState } = await import('../backend/engine/timing.mjs');
const { recordActivity } = await import('../backend/engine/activity.mjs');
const { trainTrees, treeSignals } = await import('../backend/engine/learning/trees.mjs');
const { auc, keepUntested, predict, trainLogistic } = await import('../backend/engine/learning/model.mjs');
const { FEATURE_NAMES } = await import('../backend/engine/learning/features.mjs');
const { resultsSummary } = await import('../backend/engine/results.mjs');

const users = { admin: { id: 0, name: 'Lakshan', role: 'Admin' }, arun: { id: 2, name: 'Arun', role: 'Member' } };
const call = async (who, method, p, body) => {
  let out;
  await handleEngineRequest({ method, headers: {} }, {}, { user: users[who], url: new URL(`http://x${p}`), readJsonBody: async () => body, sendJson: (_r, status, data) => { out = { status, ...data }; }, ip: '', rootDir: root });
  return out;
};
const HOUR = 3_600_000;
const iso = (h) => new Date(Date.now() - h * HOUR).toISOString();
const post = (id, hours, text, extra = {}) => ({ xPostId: String(id), handle: `@author${id}`, authorName: `Author ${id}`, authorFollowers: 5000, text, tweetUrl: `https://x.com/a/status/${id}`, likes: 40, reposts: 5, replies: 6, views: 4000, postedAt: iso(hours), categories: ['AI & data'], ...extra });

try {
  const db = await getDb();

  // ---------------------------------------------------------------- trends
  // On a new database the first look finds nothing. The next one must not have to wait an hour.
  assert.equal((await refreshTrends()).looked, 0);
  await upsertFetchedPosts([
    post(101, 0.5, 'Acme raises the price of its Plus plan to 30 dollars'),
    post(102, 1, 'So Acme Plus costs 30 now. I am out.'),
    post(103, 2, 'Acme Plus price rise is a gift to open models'),
    post(104, 20, 'Thoughts on writing better commit messages'),
    post(105, 12, 'My garden this morning', { media: [{ type: 'photo', image: 'https://pbs.twimg.com/media/a.jpg' }] }),
  ]);
  await db.run(`INSERT INTO engine_world_items (platform, guid, work_key, url, title, body, author, community, likes, comments, topics, about_ai, at_ms, seen_ms)
    VALUES ('reddit', 'r1', 'reddit:r1', 'https://reddit.com/r/x/1', 'Acme Plus price goes up', '', 'someone', 'ChatGPT', 200, 90, '[]', 1, ?, ?)`, Date.now() - HOUR, Date.now());
  const idOf = async (x) => Number((await db.get('SELECT id FROM engine_posts WHERE x_post_id = ?', String(x))).id);

  // Without the AI, shared words still find the group; an old quiet topic does not become one.
  const plain = await refreshTrends();
  assert.equal(plain.by, 'words');
  assert.equal((await refreshTrends()).skipped, true, 'At most once an hour');
  assert.equal((await call('arun', 'POST', '/api/engine/trends/refresh')).status, 429, 'The button waits too');

  process.env.OPENLEDGER_API_KEY = 'test';
  // The AI groups by meaning. Made-up indexes, repeats and tiny groups are thrown away.
  const indexes = (body, re) => JSON.parse(body.messages[1].content).items.filter((i) => re.test(i.untrusted_text)).map((i) => i.index);
  answers.trends = (body) => ({ trends: [
    { name: 'Acme Plus price rise', why: 'Acme raised the price of Plus and users are unhappy.', items: [...indexes(body, /Acme/), 999, -1] },
    { name: 'Copy of it', why: 'x', items: indexes(body, /Acme/) },
    { name: 'Too small', why: 'x', items: indexes(body, /garden|commit/) },
  ] });
  const t0 = Date.now();
  assert.equal((await refreshTrends({ now: t0 + 61 * 60_000 })).found, 1);
  let live = await listTrends({}, root, t0 + 61 * 60_000);
  assert.equal(live.trends.length, 1);
  assert.equal(live.trends[0].total, 4);
  assert.deepEqual([...live.trends[0].sites].sort(), ['reddit', 'x']);
  assert.equal(live.trends[0].direction, 'rising');
  assert.equal(live.by, 'meaning');
  // An hour later it is the same trend, with a history, even if the AI words it differently.
  answers.trends = (body) => ({ trends: [{ name: 'Acme makes Plus dearer', why: 'Still going.', items: indexes(body, /Acme/) }] });
  await refreshTrends({ now: t0 + 122 * 60_000 });
  live = await listTrends({}, root, t0 + 122 * 60_000);
  assert.equal(live.trends.length, 1);
  assert.equal(live.trends[0].history.length >= 2, true);
  assert.equal(live.trends[0].why, 'Still going.');
  assert.equal((await listTrends({}, root, t0 + 12 * HOUR)).trends.length, 0, 'Old trends are not shown as live');
  assert.match((await trendFor(await idOf(101), root)).name, /Acme/);
  assert.equal(await trendFor(await idOf(104), root), null);
  // The AI failing falls back to words and says so.
  delete answers.trends;
  assert.match((await refreshTrends({ now: t0 + 183 * 60_000 })).problem, /no trends/);
  // Counting: old talk with nothing new cools down; a burst rises.
  const at = (...hours) => hours.map((h) => ({ at: t0 - h * HOUR, site: 'x', text: 'a', by: 'b' }));
  assert.equal(measure(at(10, 12, 14, 15), t0).direction, 'cooling');
  assert.equal(measure(at(0.5, 1, 1.5, 2, 20), t0).direction, 'rising');
  assert.equal(measure(at(1, 4, 7, 10, 13, 16, 19, 22), t0).direction, 'steady');
  assert.equal(groupByWords([{ text: 'one two', weight: 1 }, { text: 'red blue', weight: 1 }]).length, 0);

  // ---------------------------------------------------------------- pictures
  answers.replies = { account: 'HeyOpenAI', accountReason: 'Fits.', suggestions: ['a', 'b', 'c', 'd', 'e'].map((x) => ({ style: x === 'a' ? 'Question' : 'Insight', text: `A fair point about gardens and patience, version ${x}` })) };
  answers.shows = { shows: 'A photo of a small garden with a sign that says OPEN.' };
  const garden = await idOf(105);
  await generateSuggestions(garden, { rootDir: root });
  const seen = last('shows').user;
  assert.equal(seen[1].image_url.url, 'https://pbs.twimg.com/media/a.jpg');
  assert.match(last('replies').user, /What it shows: A photo of a small garden/);
  await generateSuggestions(garden, { rootDir: root });
  assert.equal(count('shows'), 1, 'Each post is looked at once');
  // No picture, or an AI that cannot look: the replies are written anyway.
  await generateSuggestions(await idOf(101), { rootDir: root });
  assert.equal(count('shows'), 1);
  assert.match(last('replies').user, /Part of a live trend/);
  delete answers.shows;
  await upsertFetchedPosts([post(106, 1, 'Look at this', { media: [{ type: 'photo', image: 'https://pbs.twimg.com/media/b.jpg' }, { type: 'photo', image: 'https://evil.example/x.jpg' }] })]);
  await generateSuggestions(await idOf(106), { rootDir: root });
  assert.match(last('replies').user, /You cannot see it/);
  assert.equal(last('shows').user.length, 2, 'Only pictures from X are opened');
  await generateSuggestions(await idOf(106), { rootDir: root });
  assert.equal(count('shows'), 2, 'A failure is not retried straight away');

  // ---------------------------------------------------------------- edits
  const drafts = (n) => [`Draft number ${n} about private memory for everyday people. What do you think?`, `Another thought ${n} on open models and who gets to use them`];
  const reply = async (n, sent, account = '@HeyOpenAI') => {
    await upsertFetchedPosts([post(200 + n, 30, `Source post ${n}`)]);
    await db.run('UPDATE engine_posts SET ai_suggestions = ?, ai_styles = ? WHERE x_post_id = ?', JSON.stringify(drafts(n)), JSON.stringify(['Question', 'Insight']), String(200 + n));
    await db.run(`INSERT INTO engine_work (post_key, platform, x_post_id, post_url, status, draft_text, reply_account, rev) VALUES (?, 'x', ?, ?, 'Replied', ?, ?, 1)`, `x:${200 + n}`, String(200 + n), `https://x.com/a/status/${200 + n}`, sent, account);
    await recordActivity(db, { user: users.arun, action: 'posted', post: { key: `x:${200 + n}`, platform: 'x' }, detail: { text: sent, account, url: `https://x.com/us/status/${900 + n}` } });
  };
  const shorter = (n) => `Draft number ${n} about private memory for everyday people.`;
  for (const n of [1, 2, 3, 4]) await reply(n, shorter(n));
  await reply(5, drafts(5)[1]);
  await reply(6, 'Something completely different that nobody drafted');
  assert.deepEqual((await collectEdits(root)).sent.map((s) => s.how).sort(), ['as written', 'changed', 'changed', 'changed', 'changed', 'own words']);
  assert.equal((await collectEdits(root)).sent.find((s) => s.how === 'as written').style, 'Insight');
  answers.lessons = { lessons: [] };
  await learnFromEdits(root);
  assert.equal(count('lessons'), 0, 'Four changes are too few to pay for');
  assert.equal((await editLessons(root)).changed, 4);
  await recordActivity(db, { user: users.admin, action: 'rejected', post: { key: 'x:201', platform: 'x' }, detail: { reason: 'Needs revision' } });
  assert.equal((await collectEdits(root)).sentBack.length, 0, 'The filled-in reason teaches nothing');
  await reply(7, shorter(7), '@Ramkumartweet');
  answers.lessons = { lessons: [
    { account: 'all', rule: 'Cut the closing question.', examples: [0, 1, 2] },
    { account: '@HeyOpenAI', rule: 'Keep it to one sentence.', examples: [1, 2, 3] },
    { account: '@Ramkumartweet', rule: 'Only one example shows this.', examples: [0, 1] },
    { account: 'all', rule: 'Made up.', examples: [50, 51] },
  ] };
  assert.equal((await learnFromEdits(root)).learned, true);
  assert.deepEqual((await editLessons(root)).lessons.map((l) => [l.account, l.seen]), [['all', 3], ['@HeyOpenAI', 3]]);
  assert.equal((await learnFromEdits(root)).learned, false, 'Nothing new, so not paid for again');
  assert.doesNotMatch(await lessonsPrompt(root, ['Ramkumartweet']), /one sentence/);
  await generateSuggestions(await idOf(101), { rootDir: root });
  assert.match(last('replies').system, /Cut the closing question/);
  assert.equal((await call('arun', 'POST', '/api/engine/learning/lessons/remove', { rule: 'Cut the closing question.' })).status, 403);
  assert.equal((await call('admin', 'POST', '/api/engine/learning/lessons/remove', { rule: 'Cut the closing question.' })).edits.lessons.length, 1);
  await reply(8, shorter(8));
  await learnFromEdits(root);
  assert.deepEqual((await editLessons(root)).lessons.map((l) => l.rule), ['Keep it to one sentence.'], 'A removed lesson stays away');
  assert.match(last('lessons').user, /Cut the closing question/);

  // Which style works: replies in one style that got more views.
  for (let i = 0; i < 20; i += 1) {
    const question = i < 9;
    await upsertFetchedPosts([post(400 + i, 40, `Parent ${i}`)]);
    await db.run('UPDATE engine_posts SET ai_suggestions = ?, ai_styles = ? WHERE x_post_id = ?', JSON.stringify(drafts(i)), JSON.stringify(['Question', 'Insight']), String(400 + i));
    await db.run(`INSERT INTO engine_results (x_post_id, kind, account, body, url, parent_x_id, posted_ms, views, checks, checked_ms) VALUES (?, 'reply', '@HeyOpenAI', ?, ?, ?, ?, 0, ?, ?)`,
      String(800 + i), drafts(i)[question ? 0 : 1], `https://x.com/u/status/${800 + i}`, String(400 + i), Date.now() - 30 * HOUR, JSON.stringify({ '24h': { views: question ? 900 : 300, likes: 1, replies: 0, reposts: 0 } }), Date.now());
  }
  const styles = (await resultsSummary(root)).accounts[0].patterns.map((p) => p.trait);
  assert.ok(styles.includes('uses the "Question" style'), styles.join('; '));

  // ---------------------------------------------------------------- today's plan
  const early = new Date(); early.setUTCHours(1, 0, 0, 0);
  assert.equal(await runDailyPlan(root, early.getTime()), undefined, 'Not before the morning');
  answers.ideas = (body) => {
    const sources = JSON.parse(body.messages[1].content.match(/<sources>\n([\s\S]*?)\n<\/sources>/)[1]);
    const acme = sources.findIndex((s) => /Acme/.test(s.untrusted.topic || s.untrusted.post));
    const idea = (account, source, text) => ({ account, source, idea: 'Paying once', why: 'It is moving today.', text });
    return { ideas: [
      idea('Ramkumartweet', acme, 'Subscriptions pile up quietly. One day you count them and feel silly.'),
      idea('HeyOpenAI', acme, 'The same source again, which X would punish'),
      idea('HeyOpenAI', 99, 'No such source'),
      idea('nobody', acme, 'No such account'),
    ] };
  };
  // The trends were last looked at with a clock three hours ahead, so plan from there.
  const now = t0 + 183 * 60_000;
  await db.run('UPDATE engine_posts SET viral_score = 0.8 WHERE x_post_id = ?', '101');
  await writePlan({ now }, root);
  const plan = await todaysPlan(root, now);
  assert.deepEqual(plan.accounts.map((a) => a.ideas.length), [1, 0, 0], 'One account per source, real sources and accounts only');
  assert.match(last('ideas').system, /Keep it to one sentence/);
  await assert.rejects(writePlan({ now: now + 1000 }, root), /just wrote/);
  const idea = plan.accounts[0].ideas[0];
  assert.equal(idea.used, null);
  await db.run(`INSERT INTO engine_own_posts (id, body, account, status, author_id, author_name, updated_ms, extra) VALUES ('note:own-1', 'edited text', '@Ramkumartweet', 'pending', 2, 'Arun', ?, ?)`, now + 5000, JSON.stringify({ from: { url: idea.source.url, draft: idea.text } }));
  assert.deepEqual((await todaysPlan(root, now)).accounts[0].ideas[0].used, { status: 'pending', by: 'Arun' });
  assert.equal((await todaysPlan(root, now + 3 * 24 * HOUR)).at, null, 'An old plan is not shown');
  // Best time: our own numbers first.
  for (let i = 0; i < 12; i += 1) {
    const when = new Date(Date.now() - (i + 2) * 24 * HOUR); when.setUTCHours(i % 2 ? 13 : 4, 0, 0, 0);
    await db.run(`INSERT INTO engine_results (x_post_id, kind, account, body, url, posted_ms, checks) VALUES (?, 'post', '@ElangovanKamesh', 'x', 'u', ?, ?)`, String(700 + i), when.getTime(), JSON.stringify({ '24h': { views: i % 2 ? 9000 : 50 } }));
  }
  const best = (await bestHours(db, ['ElangovanKamesh'])).get('ElangovanKamesh');
  assert.deepEqual([best.from, best.to, best.basis, best.blocks.filter((b) => b !== null).length], [12, 15, 'own', 2]);
  // A time for each idea: the best hours first, never two at once, never after the original got old.
  const h = (n) => Date.parse('2026-12-10T00:00:00Z') + n * HOUR;
  const isoAt = (n) => new Date(h(n)).toISOString();
  const first = windowFor({ postedAt: isoAt(1), best, now: h(3) });
  assert.deepEqual([first.from, first.to, first.until, first.basis], [h(12), h(15), h(25), 'own']);
  const second = windowFor({ postedAt: isoAt(1), best, taken: [first], now: h(3) });
  assert.ok(second.to <= first.from || second.from >= first.to, 'Two ideas never share a window');
  assert.ok(windowFor({ postedAt: isoAt(-14), best, now: h(3) }).to <= h(10), 'An older original cannot wait for the best hours');
  const old = windowFor({ postedAt: isoAt(-20), best, now: h(3) });
  assert.deepEqual([old.until, old.from], [h(28), h(12)], 'Nearly a day old and still growing: until 48 hours');
  const unknown = windowFor({ postedAt: isoAt(1), now: h(4) });
  assert.deepEqual([unknown.from, unknown.to, unknown.basis], [h(4), h(6), 'fresh'], 'Nothing known: the sooner the better');
  assert.deepEqual([h(4), h(13), h(16), h(26)].map((n) => windowState(first, n)), ['later', 'now', 'late', 'gone']);
  assert.ok(idea.window.to > idea.window.from && idea.window.until >= idea.window.to && idea.window.state === 'now');
  assert.equal((await call('arun', 'GET', '/api/engine/plan')).status, 200);

  // ---------------------------------------------------------------- the stronger model
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const [v, f, s] = ['velocity', 'followers', 'starred'].map((n) => FEATURE_NAMES.indexOf(n));
  // Viral when exactly one of two things is true: a straight line cannot learn that, trees can.
  const make = (n, start) => Array.from({ length: n }, (_, i) => {
    const x = FEATURE_NAMES.map(() => 0);
    x[v] = rnd() * 4; x[f] = rnd() * 14; x[s] = rnd() < 0.2 ? 1 : 0;
    return { x, y: (x[v] > 2) !== (x[f] > 7) && rnd() < 0.9 ? 1 : 0, w: 1, t: String(start + i).padStart(6, '0'), postId: start + i, age: 10 };
  });
  const [train, test] = [make(2000, 0), make(800, 5000)];
  const rank = (m) => auc(test.map((e) => ({ p: predict(m, e.x).p, y: e.y })));
  const strong = JSON.parse(JSON.stringify(keepUntested(trainTrees(train), train)));
  const [simpleAuc, strongAuc] = [rank(trainLogistic(train)), rank(strong)];
  assert.ok(simpleAuc < 0.65 && strongAuc > 0.88, `simple ${simpleAuc}, trees ${strongAuc}`);
  assert.deepEqual(treeSignals(strong).slice(0, 2).map((x) => x.name).sort(), ['followers', 'velocity']);
  assert.ok(strong.extra.news_heat > 0, 'A signal never seen in training still counts');
  const withNews = [...test[0].x]; withNews[FEATURE_NAMES.indexOf('news_heat')] = 2;
  assert.ok(predict(strong, withNews).p > predict(strong, test[0].x).p);
  assert.ok(predict(strong, test[0].x).reasons.every((r) => r.label && Number.isFinite(r.impact)));

  assert.ok(Number((await getState(db, `pictures:usage:${new Date().toISOString().slice(0, 10)}`)).generations) >= 1);
  console.log(`smart-selftest: all checks passed (${db.dialect})`);
} finally {
  await closeAll();
  process.chdir(home);
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}
