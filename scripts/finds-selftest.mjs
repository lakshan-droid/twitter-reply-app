// Offline test of finding posts worth building on: freshness, size of the account, kinds, news, and the plan that uses them.
// Uses SQLite; set BRAIN_TEST_PG_URL to an empty test database to run the same checks on Postgres.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const home = process.cwd();
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'finds-'));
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
let fit = null;
const judged = [];
let review = null;
let retry = () => ({ ideas: [] });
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
  if (body.response_format.json_schema.schema.properties.fits) {
    judged.push(body);
    if (!fit) return new Response('{}', { status: 500 });
    const items = JSON.parse(body.messages[1].content.match(/<items>\n([\s\S]*?)\n<\/items>/)[1]);
    return new Response(JSON.stringify({ model: 'test', usage: {}, choices: [{ message: { content: JSON.stringify({ fits: items.flatMap((i) => fit(i)) }) } }] }), { status: 200 });
  }
  asked.push(body);
  // The second try, for accounts that are short of ideas.
  const again = /strict reader threw these away/.test(body.messages[1].content);
  return new Response(JSON.stringify({ model: 'test', usage: { prompt_tokens: 10, completion_tokens: 5 }, choices: [{ message: { content: JSON.stringify(again ? retry(body) : answer) } }] }), { status: 200 });
};

const { handleEngineRequest } = await import('../backend/engine/routes.mjs');
const { upsertFetchedPosts } = await import('../backend/engine/posts.mjs');
const { freshnessOf, kindsOf, proofOf, speedingUp, authorKindOf } = await import('../backend/engine/criteria.mjs');
const { judgeAll, listFinds, variedFinds } = await import('../backend/engine/finds.mjs');
const { dueKinds, formatOf, MIX } = await import('../backend/engine/style.mjs');
const { topicWarnings } = await import('../backend/engine/criteria.mjs');
const { listTrends } = await import('../backend/engine/trends.mjs');
const { runDailyPlan, todaysPlan, writePlan } = await import('../backend/engine/plan.mjs');
const { updateSettings } = await import('../backend/engine/settings.mjs');
const { closeAll, getDb } = await import('../backend/engine/db.mjs');
const users = { admin: { id: 0, name: 'Lakshan', role: 'Admin' }, arun: { id: 2, name: 'Arun', role: 'Member' }, mia: { id: 3, name: 'Mia', role: 'Member' } };
const call = async (who, method, p, body) => {
  let out;
  await handleEngineRequest({ method, headers: {} }, {}, { user: users[who], url: new URL(`http://x${p}`), readJsonBody: async () => body, sendJson: (_r, status, data) => { out = { status, ...data }; }, ip: '', rootDir: root });
  return out;
};
const HOUR = 3_600_000;
const now = Date.now();
const iso = (h) => new Date(now - h * HOUR).toISOString();
const post = (id, hours, numbers, extra = {}) => ({ xPostId: String(id), handle: `@author${id}`, authorName: `Author ${id}`, authorFollowers: 4000, text: `Post ${id} about models`, tweetUrl: `https://x.com/a/status/${id}`,
  likes: 80, reposts: 5, replies: 6, views: 6000, postedAt: iso(hours), categories: ['AI & data'], ...numbers, ...extra });

try {
  const db = await getDb(root);

  // ---------------------------------------------------------------- the rules
  assert.deepEqual([1, 6, 7, 12, 13, 24, 25, 49].map((h) => freshnessOf(now - h * HOUR, now)), ['top', 'top', 'preferred', 'preferred', 'accepted', 'accepted', null, null]);
  assert.equal(freshnessOf(now - 30 * HOUR, now, () => true), 'growing');
  assert.equal(freshnessOf(now - 49 * HOUR, now, () => true), null, 'Never past two days');
  const at = (h, n) => [now - h * HOUR, n];
  const born = now - 30 * HOUR;
  assert.equal(speedingUp([at(20, 1000), at(1, 9000)], born, now), true);
  assert.equal(speedingUp([at(20, 9000), at(1, 10000)], born, now), false, 'Slowing down');
  assert.equal(speedingUp([at(1, 9000)], born, now), false, 'One reading proves nothing');
  assert.equal(speedingUp([at(20, 1000), at(8, 9000)], born, now), false, 'The last reading is too old');
  // The same views: a miracle for one account, an average day for another.
  assert.equal(proofOf({ views: 60_000, reach: 15 }), 'viral');
  assert.equal(proofOf({ views: 120_000, reach: 0.02 }), 'unproven', '120K views is a bad day with 6M followers');
  assert.equal(proofOf({ views: 120_000, reach: 0.6 }), 'viral');
  assert.equal(proofOf({ views: 6000, reach: 1.5, usual: 0.9 }), 'unproven', 'What it usually gets beats its followers');
  assert.equal(proofOf({ views: 4000, reach: 0.1, usual: 2 }), 'rising');
  assert.deepEqual([authorKindOf({ description: 'CEO @thing' }), authorKindOf({ verified_type: 'Business', description: 'founded 1999' }), authorKindOf({ description: 'I like tea' }), authorKindOf(undefined)], ['founder', 'brand', null, null]);
  const kinds = (text, extra) => kindsOf({ kind: 'x', text, followers: 500_000, proof: 'viral', ...extra });
  assert.deepEqual(kinds('Congress votes on the stablecoin bill'), ['politics']);
  assert.deepEqual(kinds('Congress votes on a road bill'), [], 'Politics only with crypto, AI or stocks');
  assert.deepEqual(kinds('I built a tool for my cat', { followers: 900 }), ['small', 'founder']);

  // ---------------------------------------------------------------- formats, the mix, and warnings
  const company = { handle: 'HeyOpenAI' };
  const concept = 'A man brings four laptops to a first date.';
  assert.deepEqual(formatOf({ format: 'creative', concept }, { persona: company }), { format: 'creative', concept });
  assert.equal(formatOf({ format: 'video', concept: 'short' }, {}).format, 'line', 'No picture without saying what is on it');
  assert.equal(formatOf({ format: 'quote' }, { onX: false }).format, 'line', 'Only X posts can be quoted');
  assert.equal(formatOf({ format: 'founder' }, { persona: company }).format, 'line');
  assert.equal(formatOf({ format: 'constructor' }, {}).format, 'line');
  assert.deepEqual(dueKinds([], 4), ['weird', 'rage', 'roast', 'video']);
  const posted = [];
  for (let i = 0; i < 40; i += 1) posted.push(...dueKinds(posted.slice(-40), 3));
  for (const [id, k] of Object.entries(MIX)) assert.ok(Math.abs((posted.filter((x) => x === id).length / posted.length) * 100 - k.share) <= 3, id);
  assert.deepEqual(topicWarnings('my christmas tree has more models than me'), []);
  assert.match(topicWarnings('church but for ai').join(), /religion/);
  assert.match(topicWarnings('a joke', 'Trump calls the Fed an enemy').join(), /original is about politics/);

  // ---------------------------------------------------------------- the finder
  assert.deepEqual(await listFinds({}, root, now), { finds: [], total: 0, looked: 0, out: { weak: 0, fading: 0, noNumbers: 0, rejected: 0, unfit: 0 }, unfit: [] });
  await upsertFetchedPosts([
    post(1, 2, {}),
    post(2, 2, { views: 30_000 }, { authorFollowers: 900_000 }),
    post(3, 30, {}),
    post(4, 30, { views: 60_000 }),
    post(5, 3, {}, { text: 'Huge giveaway! retweet to win a model' }),
    post(6, 3, { likes: 2 }),
    post(7, 60, { views: 900_000 }),
    post(8, 3, { views: 900_000 }, { handle: '@HeyOpenAI' }),
  ], root);
  // Post 4 had 5,000 views after 20 hours and has 60,000 now.
  const four = Number((await db.get("SELECT id FROM engine_posts WHERE x_post_id = '4'")).id);
  await db.run('INSERT INTO engine_snapshots (post_id, age_min, likes, reposts, replies, quotes, bookmarks, views) VALUES (?, 1200, 9, 0, 0, 0, 0, 5000)', four);
  const world = (id, hours, likes, comments, checks = []) => db.run(`INSERT INTO engine_world_items (platform, guid, work_key, url, title, body, author, community, likes, comments, topics, about_ai, at_ms, seen_ms, checks)
    VALUES ('hackernews', ?, ?, ?, 'Show HN: I built a tiny model', '', 'someone', '', ?, ?, '[]', 1, ?, ?, ?)`, id, id, `https://site.test/${id}`, likes, comments, now - hours * HOUR, now - hours * HOUR, JSON.stringify(checks));
  await world('strong', 8, 300, 40);
  await world('weak', 2, 5, 1);
  await world('silent', 2, null, null);
  await world('slowing', 30, 900, 0, [[now - 20 * HOUR, 880], [now - HOUR, 900]]);
  const story = async (id, sources, posts, hours) => {
    await db.run('INSERT INTO engine_news_stories (id, title, items, sources, heat, x_posts_local, first_seen_at, last_seen_at) VALUES (?, ?, 1, ?, 5, ?, ?, ?)', id, `Story ${id}`, sources, posts, iso(hours), iso(0));
    await db.run('INSERT INTO engine_news_items (source_id, guid, title, url, published_at, fetched_at, story_id) VALUES (1, ?, ?, ?, ?, ?, ?)', `n${id}`, `White House weighs stablecoin rules ${id}`, `https://news.test/${id}`, iso(hours), iso(hours), id);
  };
  await story(1, 4, 0, 5); await story(2, 1, 9, 5); await story(3, 1, 0, 1); await story(4, 9, 9, 40);

  const r = await call('arun', 'GET', '/api/engine/finds');
  const names = r.finds.map((f) => f.reference.url.split('/').pop());
  assert.deepEqual([...names].sort(), ['1', '1', '2', '4', 'strong'].sort(), JSON.stringify(names));
  const by = (u) => r.finds.find((f) => f.reference.url.endsWith(u));
  assert.deepEqual([by('status/1').fresh, by('status/1').reference.proof, by('status/1').kinds], ['top', 'rising', ['small']]);
  assert.deepEqual([by('status/4').fresh, by('status/4').reference.proof], ['growing', 'viral']);
  assert.deepEqual([by('strong').fresh, by('strong').kinds], ['preferred', ['founder']]);
  assert.deepEqual([by('test/2').kinds, by('test/2').reference.xPosts], [['news', 'politics'], 9]);
  assert.deepEqual([r.looked, r.out], [14, { weak: 5, fading: 3, noNumbers: 1, rejected: 0, unfit: 0 }]);
  assert.ok(!names.includes('8'), 'Never our own post');
  // Variety: six of one site at most. One topic is shown twice at most.
  const many = Array.from({ length: 20 }, (_, i) => ({ reference: { kind: 'site', platform: i < 12 ? 'hackernews' : 'bluesky' } }));
  assert.equal(variedFinds(many).filter((f) => f.reference.platform === 'hackernews').length, 6);
  await db.run('INSERT INTO engine_trends (name, why, items, history, stats, first_ms, last_ms) VALUES (?, ?, ?, ?, ?, ?, ?)', 'Models', 'People talk.', JSON.stringify(r.finds.slice(0, 4).map((f) => ({ key: f.key, at: now }))), '[]', '{}', now, now);
  await db.run("INSERT INTO engine_state (key, value) VALUES ('trends:last', ?)", JSON.stringify({ ms: now }));
  const once = await listFinds({}, root, now);
  assert.deepEqual([once.total, once.finds.length, once.finds.filter((f) => f.topic?.name === 'Models').length], [5, 3, 2]);
  await db.run('DELETE FROM engine_trends');

  // ---------------------------------------------------------------- the plan uses nothing else
  process.env.OPENLEDGER_API_KEY = 'test';
  answer = { ideas: [{ account: 'HeyOpenAI', source: 0, idea: 'A joke', why: 'It moves.', text: 'one tiny model walks into a bar. nobody noticed.', borrowed: 'The size' }] };
  assert.equal((await writePlan({ now }, root)).ideas, 1);
  const prompt = asked.at(-1).messages.map((m) => m.content).join('\n');
  assert.match(prompt, /4 outlets, 0 posts on X/);
  for (const left of ['Post 2 about', 'Post 3 about', 'giveaway!', 'Story 4']) assert.ok(!prompt.includes(left), `${left} has no place in the plan`);

  // ---------------------------------------------------------------- what the engine rejects, and what people reject
  // The ideas are answered by source, so each one builds on a post the finder really passed.
  const T = now + 10 * 60_000;
  const sourcesIn = (b) => JSON.parse(b.messages[1].content.match(/<sources>\n([\s\S]*?)\n<\/sources>/)[1]);
  const idea = (account, source, text) => ({ account, source, idea: 'An idea', why: 'It moves.', text, borrowed: 'The topic' });
  const { finds: five } = await listFinds({}, root, T);
  answer = { ideas: [
    idea('HeyOpenAI', 0, 'which ai would you trust with your shopping list'), idea('HeyOpenAI', 1, 'AI is not a tool, it is a journey.'),
    idea('HeyOpenAI', 2, 'my laptop fan has opinions about local models'), idea('Ramkumartweet', 3, five[3].reference.text),
    idea('ElangovanKamesh', 4, 'Small teams ship while big ones book a meeting.'),
  ] };
  review = (d) => (/journey/.test(d.untrusted_draft) ? { human: 2, engagement: 5, why: 'It is a slogan.' } : /laptop/.test(d.untrusted_draft) ? { originality: 6, personality: 6, engagement: 6, human: 6, safe: 6 } : {});
  retry = (b) => {
    const told = b.messages[1].content;
    assert.match(told, /AI is not a tool, it is a journey\." Sounds like AI: It is a slogan/, 'It hears what was wrong');
    assert.ok(!sourcesIn(b).some((s) => s.untrusted.post === five[0].reference.text), 'A source in use is not offered again');
    return { ideas: [] };
  };
  assert.deepEqual(await writePlan({ now: T }, root), { ideas: 3, rejected: 2 });
  retry = () => ({ ideas: [] });
  const p1 = await todaysPlan(root, T);
  assert.deepEqual(p1.accounts.map((a) => a.ideas.length), [0, 1, 2]);
  const hey = () => p1.accounts[2];
  assert.deepEqual(hey().ideas.map((i) => i.scores.engagement), [8, 6], 'The best first, and exactly the pass mark is enough');
  assert.deepEqual(p1.rejected.map((x) => [x.account, x.criterion, x.label, x.by]).sort(), [['@HeyOpenAI', 'human', 'Sounds like AI', null], ['@Ramkumartweet', 'originality', 'Not original', null]]);
  assert.deepEqual([p1.wrote, p1.passed, p1.looked], [5, 5, 14]);
  assert.ok(!reviewed.at(-1).messages[1].content.includes(five[3].reference.text.slice(0, 200) + '","untrusted_source'), 'A copy is counted, not judged');

  assert.match(reviewed.at(-1).messages[0].content, /crypto payments supported/, 'The check knows the approved facts');

  // A person rejects the post behind an idea: it needs one of our criteria, and another post takes the place.
  const gone = hey().ideas[0].source.url;
  const reject = (body) => call('arun', 'POST', '/api/engine/plan/reject', { account: '@HeyOpenAI', url: gone, ...body });
  assert.equal((await reject({ criterion: 'human' })).status, 400, 'That one is about the text');
  assert.equal((await reject({ criterion: 'fit', url: 'https://x.com/a/status/404' })).status, 404);
  answer = { ideas: [] };
  const all = await reject({ criterion: 'performance', reason: 'A paid boost' });
  assert.deepEqual([all.status, all.accounts[2].ideas.length], [200, 1]);
  assert.match(all.note, /Rejected/, 'No other post is free, and it says so');
  assert.deepEqual(all.rejected.at(-1), { account: '@HeyOpenAI', idea: 'An idea', text: 'which ai would you trust with your shopping list', source: hey().ideas[0].source, criterion: 'performance', label: 'Low impressions', why: 'A paid boost', by: 'Arun' });
  const after = await listFinds({}, root, T);
  assert.deepEqual([after.total, after.out.rejected, after.finds.some((f) => f.reference.url === gone)], [4, 1, false], 'Nobody builds on it');

  // "Not relevant to us" is about one account: the others may still use the post, and that account does not get it back.
  const second = hey().ideas[1].source.url;
  await reject({ criterion: 'fit', url: second });
  assert.ok((await listFinds({}, root, T)).finds.some((f) => f.reference.url === second));
  let taken;
  await db.run("DELETE FROM engine_state WHERE key = 'plan:today'");
  const plain = globalThis.fetch;
  globalThis.fetch = async (u, o) => { const b = JSON.parse(o.body); if (b.response_format.json_schema.schema.properties.ideas) { taken = sourcesIn(b).findIndex((s) => s.untrusted.notFor); answer = { ideas: [idea('HeyOpenAI', taken, 'back again'), idea('ElangovanKamesh', taken, 'Fine for me.')] }; } return plain(u, o); };
  await writePlan({ now: T + 5 * 60_000 }, root);
  globalThis.fetch = plain;
  assert.ok(taken >= 0, 'The AI is told');
  assert.deepEqual((await todaysPlan(root, T + 5 * 60_000)).accounts.map((a) => a.ideas.length), [0, 1, 0], 'And the code makes sure');

  // With a free post there is a new idea in the same place.
  const kamesh = (await todaysPlan(root, T + 5 * 60_000)).accounts[1].ideas[0].source.url;
  answer = { ideas: [idea('ElangovanKamesh', 0, 'A new one from another post.')] };
  const swapped = await call('arun', 'POST', '/api/engine/plan/reject', { account: '@ElangovanKamesh', url: kamesh, criterion: 'risk' });
  assert.deepEqual([swapped.note, swapped.accounts[1].ideas.map((i) => i.text)], [null, ['A new one from another post.']]);
  assert.notEqual(swapped.accounts[1].ideas[0].source.url, kamesh);
  // Everything rejected at first: the second try fills the page, and the first tries stay in the list of rejected ones.
  review = (d) => (/slogan/.test(d.untrusted_draft) ? { human: 4, why: 'A slogan.' } : {});
  answer = { ideas: [idea('ElangovanKamesh', 0, 'A slogan of sorts.')] };
  retry = () => ({ ideas: [idea('ElangovanKamesh', 0, 'I broke the build twice today. Coffee was involved.')] });
  assert.deepEqual(await writePlan({ now: T + 8 * 60_000 }, root), { ideas: 1, rejected: 1 });
  retry = () => ({ ideas: [] });
  // When the check itself fails, the ideas still reach a person, without scores.
  review = null;
  answer = { ideas: [idea('ElangovanKamesh', 0, 'Nobody checked this one.')] };
  assert.equal((await writePlan({ now: T + 11 * 60_000 }, root)).ideas, 1);
  assert.equal((await todaysPlan(root, T + 11 * 60_000)).accounts[1].ideas[0].scores, null);

  // From the list of posts, a person can reject one too.
  assert.equal((await call('arun', 'POST', '/api/engine/finds/reject', { url: 'https://site.test/strong', criterion: 'nonsense' })).status, 400);
  await db.run('DELETE FROM engine_feedback');
  assert.equal((await call('arun', 'POST', '/api/engine/finds/reject', { url: 'https://site.test/strong', criterion: 'fit' })).out.rejected, 1);
  await db.run('DELETE FROM engine_feedback');


  // ---------------------------------------------------------------- how it relates to us
  const F = T + 14 * 60_000;
  const start = await listFinds({}, root, F);
  assert.ok(start.finds.every((f) => f.fit === null), 'Without an answer nothing is left out');
  await db.run('INSERT INTO engine_trends (name, why, items, history, stats, first_ms, last_ms) VALUES (?, ?, ?, ?, ?, ?, ?)', 'A dance everyone does', 'It is silly.', '[]', '[]', '{}', now, now);
  const good = (i, more) => ({ index: i.index, how: 'topic', score: 7, line: 'Kamesh asks this every week.', account: '@elangovankamesh', ...more });
  // Post 4 is a tragedy, the dance is pure fun, the rest suits us. One answer has no such account, so it is not kept.
  fit = (i) => (/dance/.test(i.untrusted_text) ? [good(i, { how: 'fun', score: 8, line: 'Silly, and HeyOpen loves silly.', account: 'HeyOpenAI' })]
    : /Post 4/.test(i.untrusted_text) ? [good(i, { how: 'none', score: 9, line: 'A tragedy. We stay out.' }), good(i, { score: 10 })]
      : /Post 1 /.test(i.untrusted_text) ? [good(i, { account: 'nobody' }), { index: 99 }] : [good(i)]);
  assert.equal(await judgeAll(root, F), 5);
  let fitting = await listFinds({}, root, F);
  assert.deepEqual([fitting.total, fitting.out.unfit, fitting.unfit.map((f) => f.reference.url.split('/').pop())], [4, 1, ['4']]);
  assert.equal(fitting.unfit[0].fit.score, 5, '"Stay out" can never pass');
  assert.deepEqual(fitting.finds.find((f) => f.reference.url.endsWith('strong')).fit, { score: 7, how: 'topic', line: 'Kamesh asks this every week.', account: '@ElangovanKamesh', name: 'Kamesh' });
  assert.equal(fitting.finds.find((f) => f.reference.url.endsWith('status/1')).fit, null);
  const { trends: [dance] } = await listTrends({}, root, F);
  assert.deepEqual([dance.fit.how, dance.fit.name], ['fun', 'HeyOpen'], 'Fun needs no product');
  // Judged once: only what has no answer yet is asked again.
  fit = (i) => [good(i, { score: 10 })];
  assert.equal(await judgeAll(root, F), 1);
  assert.equal(await judgeAll(root, F), 0);
  const calls = judged.length;
  await judgeAll(root, F);
  assert.equal(judged.length, calls);
  const scoreOf = (r) => r.finds.find((f) => f.reference.url.endsWith('status/1')).score;
  assert.ok(scoreOf(await listFinds({}, root, F)) > scoreOf(start), 'A better fit moves up');
  // The ideas get only what fits, with the reason and the account.
  answer = { ideas: [idea('ElangovanKamesh', 0, 'Which habit did you drop first?')] };
  await writePlan({ now: F }, root);
  const told = sourcesIn(asked.at(-1).messages[1].content.includes('threw these away') ? asked.at(-2) : asked.at(-1));
  assert.ok(!told.some((s) => /Post 4/.test(s.untrusted.post)));
  assert.deepEqual(told.find((s) => /Post 1 /.test(s.untrusted.post)).untrusted.fit, { score: 10, how: 'topic', line: 'Kamesh asks this every week.', account: '@ElangovanKamesh' });
  // What the team turns down teaches the next judgement, and a changed persona starts it over.
  await call('arun', 'POST', '/api/engine/finds/reject', { url: 'https://site.test/strong', criterion: 'fit', reason: 'We never talk about cats' });
  assert.equal((await call('admin', 'PUT', '/api/engine/personas', { handle: 'ElangovanKamesh', name: 'Kamesh', role: 'COO', voice: 'Louder.' })).status, 200);
  assert.ok((await listFinds({}, root, F)).finds.every((f) => f.fit === null));
  assert.equal((await call('arun', 'POST', '/api/engine/finds/fit')).status, 200);
  assert.match(judged.at(-1).messages[1].content, /Not relevant to us: We never talk about cats/);
  fit = null;
  await db.run('DELETE FROM engine_feedback'); await db.run('DELETE FROM engine_trends'); await db.run("DELETE FROM engine_state WHERE key LIKE 'fitof:%'");

  // What was shown decides what the company account needs next, and a picture idea keeps its concept.
  const G = T + 16 * 60_000 + 30_000;
  await db.run("DELETE FROM engine_state WHERE key = 'mix:shown'");
  answer = { ideas: [{ ...idea('HeyOpenAI', 0, 'he said he was free this evening.'), format: 'creative', concept, mix: 'weird' }, { ...idea('ElangovanKamesh', 1, 'I would pick the slower one.'), format: 'line', concept: '', mix: 'rage' }] };
  await writePlan({ now: G }, root);
  assert.match(asked.at(-1).messages[1].content, /needs now, most needed first[^\n]*\n- weird:/);
  const drawn = (await todaysPlan(root, G)).accounts;
  assert.deepEqual([drawn[2].ideas[0].format, drawn[2].ideas[0].concept, drawn[2].ideas[0].mix, drawn[1].ideas[0].mix], ['creative', concept, 'weird', null]);
  assert.equal((await db.get("SELECT value FROM engine_state WHERE key = 'mix:shown'")).value, '["weird"]');
  const saved = await call('arun', 'POST', '/api/engine/own', { action: 'save', text: 'he said he was free this evening.', targets: [{ account: '@HeyOpenAI' }], from: { url: drawn[2].ideas[0].source.url, format: 'creative', concept } });
  assert.deepEqual([saved.post.from.format, saved.post.from.concept], ['creative', concept]);

  // Bluesky trends: no politics, no religion, the strongest post that is really about it, and the same post next time.
  const { refreshWorld } = await import('../backend/engine/world.mjs');
  const trend = (displayName, category, id) => ({ displayName, description: 'People share.', category, postCount: 872, link: `/profile/did:plc:abc/feed/${id}` });
  const blue = (id, text, likes, more = {}) => ({ post: { uri: `at://did:plc:a/app.bsky.feed.post/${id}`, author: { handle: 'a.bsky.social', displayName: 'A' }, likeCount: likes, replyCount: 30, record: { text, createdAt: iso(2) }, ...more } });
  let feed = [blue('off', 'Something else entirely, very popular', 9000), blue('best', 'Age yourself with a movie you saw in a theater', 800), blue('bad', 'Age yourself with a movie, but naked', 5000, { labels: [{ val: 'porn' }] })];
  const read = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => {
    const at = decodeURIComponent(String(u)); read.push(at);
    if (at.includes('getTrends')) return new Response(JSON.stringify({ trends: [trend('Age yourself with a movie', 'entertainment', 'm1'), trend('Senate vote', 'politics', 'p1'), trend('Pope visits Rome', 'culture', 'c1'), { ...trend('Bad link', 'culture', 'x'), link: 'https://evil.test/a' }] }));
    if (at.includes('getProfiles')) return new Response(JSON.stringify({ profiles: [{ did: 'did:plc:a', followersCount: 1200 }] }));
    return at.includes('getFeed') ? new Response(JSON.stringify({ feed })) : new Response('', { status: 500 });
  };
  await refreshWorld(root, now);
  feed = [blue('new', 'My movie to age yourself with is older', 4000), blue('best', 'Age yourself with a movie you saw in a theater', 900)];
  await db.run('UPDATE engine_world_sources SET next_ms = 0');
  await refreshWorld(root, now);
  globalThis.fetch = real;
  assert.equal(read.filter((u) => u.includes('getFeed')).length, 2, 'Only the film trend, once each time');
  assert.deepEqual((await db.all("SELECT url, likes, body FROM engine_world_items WHERE community = 'Trending: Age yourself with a movie'")).map((r) => [r.url, Number(r.likes), /872 posts/.test(r.body)]), [['https://bsky.app/profile/a.bsky.social/post/best', 900, true]]);

  // Judged for its size: the author's followers, and the posts we read on that site once we have read enough of them.
  const { referenceFor: lookUp } = await import('../backend/engine/reference.mjs');
  const film = 'https://bsky.app/profile/a.bsky.social/post/best';
  assert.equal((await lookUp(film, root)).followers, 1200);
  await db.run("DELETE FROM engine_world_items WHERE platform = 'bluesky' AND url <> ?", film);
  assert.equal((await lookUp(film, root)).top, null, 'One post does not show what is normal');
  for (let i = 0; i < 49; i += 1) {
    await db.run(`INSERT INTO engine_world_items (platform, guid, work_key, url, title, body, author, community, likes, comments, topics, about_ai, at_ms, seen_ms) VALUES ('bluesky', ?, ?, ?, 'x', '', 'b', 'c', 96, 2, '[]', 0, ?, ?)`, `n${i}`, `n${i}`, `https://bsky.app/n${i}`, Date.now(), Date.now());
  }
  assert.equal((await lookUp(film, root)).top, 2, 'The best of 50');

  // Nothing good enough: no AI call, a clear answer, and the worker looks again in an hour instead of giving up.
  await db.run('DELETE FROM engine_posts'); await db.run('DELETE FROM engine_world_items WHERE guid <> ?', 'weak'); await db.run('DELETE FROM engine_news_stories');
  const before = asked.length;
  await assert.rejects(writePlan({ now: T + 19 * 60_000 }, root), /Nothing is good enough right now. We looked at 1/);
  await db.run("DELETE FROM engine_state WHERE key = 'plan:today'");
  const noon = new Date(now); noon.setUTCHours(12, 0, 0, 0);
  for (let h = 0; h < 5; h += 1) assert.equal(await runDailyPlan(root, noon.getTime() + h * 61 * 60_000), undefined);
  assert.equal(asked.length, before);
  assert.equal(JSON.parse((await db.get("SELECT value FROM engine_state WHERE key = 'plan:tries'")).value).n, 1);

  console.log(`finds-selftest: all checks passed (${db.dialect})`);
} finally {
  await closeAll();
  process.chdir(home);
  await fs.rm(root, { recursive: true, force: true });
}
