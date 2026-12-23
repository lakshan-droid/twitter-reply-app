// Offline test of the Activity Manager, through the real HTTP handler: who may do what, claims that cannot
// clash, one reply per post, records that cannot be faked, and what each person may see.
// Uses SQLite; set BRAIN_TEST_PG_URL to an empty test database to run the same checks on Postgres.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const home = process.cwd();
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'activity-'));
for (const key of Object.keys(process.env)) {
  if (/^(TREG_|ZERNIO_|SUPABASE|DATABASE_URL|ENGINE_DB|X_|VERCEL|AWS_LAMBDA|OPENLEDGER|OPENROUTER|ANTHROPIC|GOOGLE_|SESSION_SECRET)/.test(key) && key !== 'ENGINE_DB_POOL') delete process.env[key];
}
if (process.env.BRAIN_TEST_PG_URL) process.env.SUPABASE_DB_URL = process.env.BRAIN_TEST_PG_URL;
else process.env.ENGINE_DB_PATH = path.join(root, 'engine.db');
process.env.X_OAUTH2_ACCESS_TOKEN = 'test';
process.env.X_API_BEARER_TOKEN = 'test';
process.env.X_CONNECTED_USERNAME = 'company';
process.chdir(root);

const sent = [];
let onX = async () => { throw new Error('Unexpected network call'); };
globalThis.fetch = async (url, options = {}) => {
  sent.push({ url: String(url), body: typeof options.body === 'string' && !(options.headers?.['Content-Type'] || '').includes('urlencoded') ? JSON.parse(options.body) : null });
  return onX(String(url), options);
};
const reply = (status, body) => new Response(JSON.stringify(body), { status });

const { handleXApiRequest } = await import('../backend/server.mjs');
const { closeAll, getDb } = await import('../backend/engine/db.mjs');
const { listWork, workAction } = await import('../backend/engine/work.mjs');
const cookies = {};
let ip = 0;
async function call(who, method, url, body) {
  let status;
  let headers;
  let raw = '';
  const req = { method, url, body, headers: { cookie: cookies[who] || '', 'x-forwarded-for': `10.0.0.${(ip = (ip + 1) % 250)}` }, socket: {} };
  const res = { writeHead: (s, h) => { status = s; headers = h; }, end: (data) => { raw = data || ''; } };
  await handleXApiRequest(req, res);
  if (headers?.['Set-Cookie']) cookies[who] = headers['Set-Cookie'].split(';')[0];
  return { status, ...(raw ? JSON.parse(raw) : {}) };
}
async function fetchCallback(state) {
  let to = '';
  const req = { method: 'GET', url: `/api/x/callback?code=c&state=${encodeURIComponent(state)}`, headers: { cookie: cookies.admin }, socket: {} };
  await handleXApiRequest(req, { writeHead: (s, h) => { to = h.Location; }, end: () => {} });
  return to;
}
const post = (id, extra = {}) => ({ id, xPostId: String(1000000 + id), tweetUrl: `https://x.com/builder/status/${1000000 + id}`, handle: '@builder', authorName: 'Builder', text: `Post ${id}`, ...extra });
const act = (who, action, id, extra = {}) => call(who, 'POST', '/api/engine/work', { action, post: post(id), ...extra });
const log = async (who, query = '') => (await call(who, 'GET', `/api/engine/activity?limit=200${query}`)).events;
const send = (who, id, text) => call(who, 'POST', '/api/x/reply', { text, inReplyToTweetId: String(1000000 + id), post: post(id), accountUsername: '@company' });

try {
  // ---- signing in is recorded, and passwords never are
  for (const [who, email] of [['admin', 'lakshan@company.io'], ['arun', 'arun@company.io'], ['saroj', 'saroj@company.io']]) {
    assert.equal((await call(who, 'POST', '/api/auth/login', { email, password: 'echo1234' })).status, 200);
  }
  assert.equal((await call('nobody', 'POST', '/api/auth/login', { email: 'arun@company.io', password: 'wrong-secret' })).status, 401);
  assert.equal((await act('nobody', 'claim', 1)).status, 401);
  assert.deepEqual((await log('admin', '&kind=team')).map((e) => [e.action, e.userName]), [['sign_in_failed', 'Arun'], ['signed_in', 'Saroj'], ['signed_in', 'Arun'], ['signed_in', 'Lakshan']]);

  // ---- opening: once per visit, for each person
  await act('arun', 'open', 1);
  await act('arun', 'open', 1);
  await act('saroj', 'open', 1);
  const opened = (await log('admin')).filter((e) => e.action === 'opened');
  assert.deepEqual(opened.map((e) => [e.userName, e.postKey, e.postLabel]), [['Saroj', 'x:1000001', '@builder: Post 1'], ['Arun', 'x:1000001', '@builder: Post 1']]);

  // ---- two people claim at the same moment: exactly one gets it
  const race = await Promise.all([act('arun', 'claim', 1), act('saroj', 'claim', 1), act('admin', 'claim', 1)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409, 409]);
  const winner = race.find((r) => r.status === 200).work.ownerName;
  assert.match(race.find((r) => r.status === 409).error, new RegExp(`${winner} is already working`));
  assert.equal((await log('admin')).filter((e) => e.action === 'claimed').length, 1);
  // The same post through another form of its link is still the same post.
  assert.equal((await call('admin', 'POST', '/api/engine/work', { action: 'claim', post: { tweetUrl: 'https://twitter.com/i/status/1000001?s=20' } })).status, 409);

  // ---- only the holder or an Admin may release or edit
  assert.equal((await act('arun', 'claim', 2)).status, 200);
  assert.equal((await act('saroj', 'release', 2)).status, 403);
  assert.equal((await act('saroj', 'draft', 2, { draftText: 'mine now' })).status, 409);
  assert.equal((await act('saroj', 'submit', 2, { draftText: 'mine now' })).status, 409);
  assert.equal((await act('arun', 'draft', 2, { draftText: 'first' })).status, 200);
  assert.equal((await act('arun', 'draft', 2, { draftText: 'first and more' })).work.draftText, 'first and more');
  assert.equal((await log('admin')).filter((e) => e.action === 'draft_edited').length, 1, 'Typing is one record, not one per save');

  // An Admin can free someone else's claim, and the record names both people.
  assert.equal((await act('admin', 'release', 1)).work?.status ?? 'gone', 'New');
  const freed = (await log('admin')).find((e) => e.action === 'released');
  assert.deepEqual([freed.userName, freed.subjectName], ['Lakshan', winner]);

  // ---- approval
  assert.equal((await act('arun', 'submit', 2, { draftText: '  ' })).status, 400);
  assert.equal((await act('arun', 'submit', 2, { draftText: 'A good reply' })).work.status, 'Pending approval');
  assert.equal((await act('arun', 'reject', 2)).status, 403);
  assert.equal((await act('admin', 'reject', 2, { reason: 'Too long' })).work.rejectionReason, 'Too long');
  assert.equal((await act('admin', 'reject', 2)).status, 409, 'A draft is sent back once');
  assert.equal((await act('arun', 'submit', 2, { draftText: 'A shorter reply' })).status, 200);

  // ---- posting: Admin only, and two Admin clicks send one reply
  assert.equal((await send('arun', 2, 'A shorter reply')).status, 403);
  assert.equal(sent.length, 0);
  let release;
  const gate = new Promise((r) => { release = r; });
  onX = async () => { await gate; return reply(201, { data: { id: '555', text: 'A shorter reply!' } }); };
  const first = send('admin', 2, 'A shorter reply!');
  while (!sent.length) await new Promise((r) => setTimeout(r, 5));
  assert.equal((await send('admin', 2, 'A shorter reply!')).status, 409);
  assert.equal((await act('arun', 'submit', 2, { draftText: 'changed' })).status, 409, 'Nothing changes while a reply is being sent');
  release();
  assert.equal((await first).status, 200);
  assert.equal((await send('admin', 2, 'A shorter reply!')).status, 409);
  assert.equal(sent.length, 1);
  const posted = (await log('admin')).find((e) => e.action === 'posted');
  assert.deepEqual([posted.userName, posted.subjectName, posted.detail.edited, posted.detail.url], ['Lakshan', 'Arun', true, 'https://x.com/company/status/555']);

  // ---- a failed post is recorded and can be tried again; nobody approves their own draft
  await act('saroj', 'submit', 3, { draftText: 'Third' });
  onX = async () => reply(500, { detail: 'X is down' });
  assert.equal((await send('admin', 3, 'Third')).status, 500);
  assert.equal((await log('admin')).find((e) => e.action === 'post_failed').detail.error, 'X is down');
  await act('admin', 'submit', 4, { draftText: 'My own' });
  const before = sent.length;
  assert.match((await send('admin', 4, 'My own')).error, /cannot approve and publish their own/);
  assert.equal(sent.length, before);

  // ---- X refuses the reply: it is opened in X, then found live and credited to its writer
  onX = async () => reply(403, { detail: 'You can only reply to or quote posts where you are mentioned' });
  assert.equal((await send('admin', 3, 'Third')).code, 'X_MENTION_REQUIRED');
  let work = (await call('saroj', 'GET', '/api/engine/sync')).work.find((w) => w.key === 'x:1000003');
  assert.equal(work.status, 'Claimed');
  assert(work.intentUrl && work.handoffAt);
  onX = async () => reply(200, { data: [{ id: '777', text: 'Third', created_at: new Date().toISOString(), author_id: '1', referenced_tweets: [{ type: 'replied_to', id: '1000003' }] }], meta: { result_count: 1, newest_id: '777' } });
  const verified = await call('saroj', 'POST', '/api/x/verify-batch', { username: 'company', items: [{ id: 3, inReplyToTweetId: '1000003', expectedText: 'Third', handoffOpenedAt: work.handoffAt }] });
  assert.equal(verified.results?.[0]?.verified, true, JSON.stringify(verified));
  work = (await call('saroj', 'GET', '/api/engine/sync')).work.find((w) => w.key === 'x:1000003');
  assert.deepEqual([work.status, work.proofUrl], ['Replied', 'https://x.com/company/status/777']);

  // ---- expired claims are freed and recorded once
  const db = await getDb(root);
  await act('saroj', 'claim', 5);
  const later = Date.now() + 16 * 60_000;
  await Promise.all([listWork(0, root, later), listWork(0, root, later)]);
  assert.equal((await listWork(0, root, later)).find((w) => w.key === 'x:1000005').status, 'New');
  assert.equal((await log('admin')).filter((e) => e.action === 'claim_expired' && e.postKey === 'x:1000005').length, 1);
  assert.equal((await workAction({ id: 1, name: 'Arun', role: 'Member' }, { action: 'claim', post: post(5) }, { rootDir: root, now: later })).ownerName, 'Arun');

  // ---- removing: Admin only, gone from the feed, restorable
  assert.equal((await act('arun', 'remove', 6)).status, 403);
  assert.equal((await act('admin', 'remove', 6)).work.removed, true);
  assert.equal((await act('arun', 'claim', 6)).status, 409);
  assert.equal((await act('admin', 'restore', 6)).work.removed, false);
  assert.equal((await act('arun', 'claim', 6)).status, 200);

  // ---- only changes are sent again
  const now = (await call('arun', 'GET', '/api/engine/sync')).serverTime;
  await new Promise((r) => setTimeout(r, 5));
  await act('arun', 'release', 6);
  const changed = (await call('arun', 'GET', `/api/engine/sync?since=${now}`)).work.map((w) => w.key);
  assert(changed.includes('x:1000006') && !changed.includes('x:1000002'), changed.join());

  // ---- people see their own records only, without IP addresses; Admins see all
  const mine = await log('arun');
  assert(mine.length && mine.every((e) => e.userId === 1 || e.subjectId === 1));
  assert(mine.some((e) => e.action === 'posted' && e.userName === 'Lakshan'), 'You see what was done to your work');
  assert(mine.every((e) => e.ip === undefined));
  assert((await log('arun', '&userId=2')).every((e) => e.userId === 1 || e.subjectId === 1));
  assert((await log('admin', '&userId=2')).every((e) => e.userId === 2 || e.subjectId === 2));
  assert((await log('admin')).some((e) => e.ip?.startsWith('10.0.0.')));

  // ---- nothing a browser sends can write or change a record
  const count = async () => Number((await db.get('SELECT COUNT(*) AS n FROM engine_activity')).n);
  const n = await count();
  assert.equal((await call('arun', 'POST', '/api/workspace/sync', { auditEvents: [{ id: 'x', who: 'Lakshan', action: 'forged' }] })).status, 200);
  for (const m of ['POST', 'PATCH', 'DELETE']) assert.notEqual((await call('admin', m, '/api/engine/activity', { id: 1 })).status, 200);
  assert.equal((await act('arun', 'made_up', 7)).status, 400);
  assert.equal((await call('arun', 'POST', '/api/engine/work', { action: 'claim', post: { tweetUrl: 'javascript:alert(1)' } })).status, 400);
  assert.equal(await count(), n);

  // ---- team and settings changes
  await call('admin', 'PATCH', '/api/members/2', { role: 'Approver' });
  await call('admin', 'PATCH', '/api/engine/settings', { viralThreshold: 0.6 });
  const all = await log('admin');
  assert.deepEqual(all.find((e) => e.action === 'member_changed').detail, { from: 'Member', to: 'Approver' });
  assert.match(all.find((e) => e.action === 'settings_changed').detail.what, /viralThreshold/);
  assert(!JSON.stringify(await db.all('SELECT * FROM engine_activity')).includes('wrong-secret'));

  // ---- team feed: suggested replies, ideas and shared links
  const note = (who, body) => call(who, 'POST', '/api/engine/notes', body);
  const feed = async (who, query = '') => (await call(who, 'GET', `/api/engine/feed?${query}`)).items;
  const notes = async (key) => (await call('arun', 'GET', `/api/engine/notes?thread=${encodeURIComponent(key)}`)).notes;
  await act('arun', 'claim', 8);
  const both = await Promise.all([note('saroj', { kind: 'reply', post: post(8), text: 'Try this' }), note('admin', { kind: 'reply', post: post(8), text: 'Or this' })]);
  assert.deepEqual(both.map((r) => r.status), [201, 201], 'Suggestions made at the same moment are both kept');
  let entry = (await feed('saroj')).find((i) => i.key === 'x:1000008');
  assert.deepEqual([entry.work.ownerName, entry.work.suggestions, entry.replies.map((r) => r.text).sort()], ['Arun', 2, ['Or this', 'Try this']]);
  assert.equal(entry.work.ownerName, 'Arun', 'Suggesting does not take the post');
  assert.equal((await log('arun')).find((e) => e.action === 'suggested').subjectName, 'Arun');
  const [tip] = (await notes('x:1000008')).filter((r) => r.userName === 'Saroj');
  assert.equal((await call('saroj', 'POST', `/api/engine/notes/${tip.id}/use`)).status, 409, 'Only the person writing can use one');
  assert.equal((await call('arun', 'POST', `/api/engine/notes/${tip.id}/use`)).status, 200);
  assert.equal((await notes('x:1000008')).find((r) => r.id === tip.id).usedByName, 'Arun');
  assert.equal((await call('arun', 'DELETE', `/api/engine/notes/${tip.id}`)).status, 403);
  assert.equal((await call('saroj', 'DELETE', `/api/engine/notes/${tip.id}`)).status, 200);
  assert.equal((await call('saroj', 'DELETE', `/api/engine/notes/${tip.id}`)).status, 404);
  assert.equal((await feed('saroj')).find((i) => i.key === 'x:1000008').work.suggestions, 1);
  // A post stays in the feed after its claim is released only while it has a suggestion.
  await act('arun', 'release', 8);
  assert((await feed('arun')).some((i) => i.key === 'x:1000008'));
  await call('admin', 'DELETE', `/api/engine/notes/${(await notes('x:1000008'))[0].id}`);
  assert(!(await feed('arun')).some((i) => i.key === 'x:1000008'));

  const idea = (await note('saroj', { kind: 'idea', text: 'A thread about memory' })).threadKey;
  assert.equal((await note('arun', { kind: 'reply', thread: idea, text: 'Yes' })).status, 201);
  const shared = (await note('arun', { kind: 'shared', text: 'Live now', link: 'https://www.linkedin.com/posts/1' })).threadKey;
  assert.equal((await feed('arun')).find((i) => i.key === shared).note.platform, 'linkedin');
  entry = (await feed('arun', 'filter=ideas'))[0];
  assert.deepEqual([entry.key, entry.note.userName, entry.replies[0].text], [idea, 'Saroj', 'Yes']);
  const postedKeys = (await feed('arun', 'filter=posted')).map((i) => i.key);
  assert(postedKeys.includes('x:1000002') && postedKeys.includes(shared) && !postedKeys.includes(idea));
  assert((await feed('arun', 'filter=claimed')).every((i) => ['Claimed', 'Pending approval'].includes(i.work.status)));
  const everything = (await feed('arun')).map((i) => i.key);
  const paged = [];
  for (let page = await call('arun', 'GET', '/api/engine/feed?limit=2'); ; page = await call('arun', 'GET', `/api/engine/feed?limit=2&before=${page.items.at(-1).lastMs}`)) {
    paged.push(...page.items.map((i) => i.key));
    if (!page.more) break;
  }
  assert.deepEqual(paged, everything);
  await act('admin', 'remove', 2);
  assert(!(await feed('arun')).some((i) => i.key === 'x:1000002'));
  await act('admin', 'restore', 2);
  for (const [body, status] of [[{ kind: 'idea', text: ' ' }, 400], [{ kind: 'shared', text: 'x', link: 'javascript:alert(1)' }, 400], [{ kind: 'shared', text: 'x' }, 400],
    [{ kind: 'reply', post: post(8), text: 'x'.repeat(281) }, 400], [{ kind: 'reply', thread: 'note:none', text: 'x' }, 404], [{ kind: 'other', text: 'x' }, 400]]) {
    assert.equal((await note('arun', body)).status, status, JSON.stringify(body).slice(0, 80));
  }
  assert.equal((await note('nobody', { kind: 'idea', text: 'x' })).status, 401);
  await call('saroj', 'DELETE', `/api/engine/notes/${entry.note.id}`);
  assert.equal((await feed('arun', 'filter=ideas')).length, 0, 'Comments go with their idea');

  // ---- World Feed: each source is read by one caller, Reddit stays under its cap, and its posts can be worked on
  const { refreshWorld, worldFeed } = await import('../backend/engine/world.mjs');
  const { updateSettings } = await import('../backend/engine/settings.mjs');
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  const redditPost = (id, extra) => ({ id, title: `ChatGPT memory ${id}`, text: '', url: `https://www.reddit.com/r/ChatGPT/comments/${id}/t/`, author: 'someone', subreddit: 'ChatGPT', score: 300, comments: 50, created: hourAgo, ...extra });
  let redditReads = [];
  let redditAnswer = () => reply(200, { output: { posts: [redditPost('a1'), redditPost('a2', { url: 'javascript:alert(1)' }), redditPost('a3', { title: 'Free onlyfans link' })] } });
  onX = async (url) => {
    if (url.startsWith('https://treg.to/')) { redditReads.push(url); return redditAnswer(url); }
    if (url.includes('algolia')) return reply(200, { hits: [{ objectID: '9', title: 'Show HN: AI router', points: 4, num_comments: 1, created_at: hourAgo, author: 'pg' }, { objectID: '10', title: 'A history of bridges', points: 900, created_at: hourAgo }] });
    if (url.includes('bsky')) return reply(500, {});
    if (url.includes('linkedin')) return new Response(`<rss><channel><item><title>How we gave our AI a shared memory - LinkedIn</title><link>https://news.google.com/rss/articles/abc</link><guid>g1</guid><pubDate>${new Date(Date.now() - 60_000).toUTCString()}</pubDate></item></channel></rss>`);
    return new Response('<rss></rss>');
  };
  await updateSettings({ worldSubreddits: ['r/ChatGPT', 'ClaudeAI', 'chatgpt', 'bad name!'], worldKeywords: ['AI memory'], redditDailyBudgetUsd: 0.01 }, root);
  await refreshWorld(root);
  assert.equal(redditReads.length, 0, 'Nothing is read from Reddit without a key');
  let reddit = (await worldFeed({}, root)).sources.find((s) => s.platform === 'reddit');
  assert.equal(reddit.connect, true);
  process.env.TREG_TOKEN = 'test-token';
  const inDays = (days) => Date.now() + days * 86_400_000;
  await db.run('UPDATE engine_world_sources SET next_ms = 0');
  await Promise.all([refreshWorld(root), refreshWorld(root)]);
  assert.equal(redditReads.length, 2, 'Two callers at once read each subreddit once');
  assert(redditReads.every((u) => u.endsWith(':free')));
  let wf = await worldFeed({}, root);
  assert.deepEqual([...new Set(wf.items.map((i) => i.platform))].sort(), ['hackernews', 'linkedin', 'reddit']);
  assert.equal(wf.items.filter((i) => i.platform === 'reddit').length, 1, 'Unsafe links and unwanted posts are left out');
  assert(!wf.items.some((i) => /bridges/.test(i.title)));
  assert.deepEqual([wf.items[0].platform, wf.items[0].rising, wf.items.find((i) => i.platform === 'linkedin').title], ['reddit', true, 'How we gave our AI a shared memory']);
  assert.equal(wf.sources.find((s) => s.platform === 'bluesky').error, 'HTTP 500');
  // When the free reads run out it pays, but never past the cap.
  redditReads = [];
  redditAnswer = (url) => (url.endsWith(':free') ? reply(402, {}) : reply(200, { output: { posts: [redditPost('a1', { score: 999 })] } }));
  for (let i = 0; i < 4; i += 1) { await db.run('UPDATE engine_world_sources SET next_ms = 0'); await refreshWorld(root); }
  assert.equal(redditReads.filter((u) => !u.endsWith(':free')).length, 5, '$0.01 pays for five reads of $0.002');
  wf = await worldFeed({ platform: 'reddit' }, root);
  assert.deepEqual([wf.items[0].likes, wf.follows.redditSpentUsd], [999, 0.01]);
  assert.match(wf.sources.find((s) => s.platform === 'reddit').error, /limit is used up/);
  redditReads = [];
  await updateSettings({ redditEnabled: false }, root);
  await db.run('UPDATE engine_world_sources SET next_ms = 0');
  await refreshWorld(root, inDays(1));
  assert.equal(redditReads.length, 0);
  assert.equal((await worldFeed({}, root)).items.some((i) => i.platform === 'reddit'), false, 'Switched off means gone');
  await updateSettings({ redditEnabled: true }, root);
  assert.equal((await worldFeed({ search: '100%' }, root)).items.length, 0);
  assert.equal((await call('nobody', 'GET', '/api/engine/world')).status, 401);

  const outside = { tweetUrl: wf.items[0].url, text: 'ChatGPT memory a1', handle: 'r/ChatGPT' };
  const onIt = (who, action, extra = {}) => call(who, 'POST', '/api/engine/work', { action, post: outside, ...extra });
  assert.equal((await onIt('arun', 'claim')).work.platform, 'reddit');
  assert.equal((await worldFeed({ platform: 'reddit' }, root)).items[0].work.ownerName, 'Arun');
  assert.equal((await onIt('arun', 'posted', { url: 'https://www.reddit.com/x' })).status, 409, 'Not before it is approved');
  await onIt('arun', 'submit', { draftText: 'x'.repeat(500) });
  assert.equal((await onIt('arun', 'approve', { draftText: 'ok' })).status, 403);
  const tries = sent.length;
  assert.equal((await call('admin', 'POST', '/api/x/reply', { text: 'x', post: outside })).status, 400, 'Never sent to X');
  assert.equal(sent.length, tries);
  assert.equal((await onIt('admin', 'approve', { draftText: 'Good answer' })).work.draftText, 'Good answer');
  assert.equal((await onIt('saroj', 'posted', { url: 'https://www.reddit.com/x' })).status, 403);
  assert.equal((await onIt('arun', 'posted', { url: 'nope' })).status, 400);
  const finished = (await onIt('arun', 'posted', { url: 'https://www.reddit.com/r/ChatGPT/comments/a1/t/reply1/' })).work;
  assert.deepEqual([finished.status, finished.ownerName, finished.approverId], ['Replied', 'Arun', 0]);
  await act('arun', 'claim', 9);
  assert.equal((await act('admin', 'approve', 9, { draftText: 'x' })).status, 400, 'X replies keep their own path');
  await act('arun', 'release', 9);
  // Google News links hide the site, so the feed says which one it is; a real address cannot be mislabelled.
  assert.equal((await call('saroj', 'POST', '/api/engine/work', { action: 'claim', post: { tweetUrl: 'https://news.google.com/rss/articles/abc', platform: 'linkedin' } })).work.platform, 'linkedin');
  assert.equal((await call('saroj', 'POST', '/api/engine/work', { action: 'claim', post: { tweetUrl: 'https://example.com/a', platform: 'x' } })).work.platform, 'web');

  // ---- several accounts: a reply only ever goes out from the one that was chosen
  const { loadXAccountsStore } = await import('../backend/xApi.mjs');
  const asX = { t2: 'second', t3: 'second' };
  let refreshes = [];
  onX = async (url, options) => {
    const token = String(options.headers?.Authorization || '').replace('Bearer ', '');
    if (url.includes('oauth2/token') && String(options.body).includes('refresh_token')) { refreshes.push(new URLSearchParams(options.body).get('refresh_token')); return reply(200, { access_token: 't3', refresh_token: 'r3' }); }
    if (url.includes('oauth2/token')) return reply(200, { access_token: 't2', refresh_token: 'r2' });
    if (url.includes('users/me')) return reply(200, { data: { username: asX[token], name: 'Second' } });
    if (token === 't2') return reply(401, {});
    return reply(200, { data: { id: '777', text: 'ok' } });
  };
  process.env.X_OAUTH_CLIENT_ID = 'client';
  const { state } = await call('admin', 'GET', '/api/x/oauth/start');
  const back = await fetchCallback(state);
  assert.match(back, /x_connected=second$/);
  let xs = (await call('admin', 'GET', '/api/x/health')).connectedAccounts;
  assert.deepEqual(xs.map((a) => a.username), ['company', 'second']);
  assert.equal((await call('arun', 'PATCH', '/api/x/accounts/second', { label: 'Product' })).status, 403);
  xs = (await call('admin', 'PATCH', '/api/x/accounts/second', { label: 'Product' })).connectedAccounts;
  assert.equal(xs[1].label, 'Product');
  const from = (id, account) => call('admin', 'POST', '/api/x/reply', { text: `From ${account} ${id}`, inReplyToTweetId: String(1000000 + id), post: post(id), accountUsername: account });
  await act('arun', 'claim', 30);
  await act('arun', 'submit', 30, { draftText: 'Hi', replyAccount: '@second' });
  const second = await from(30, '@second');
  assert.equal(second.username, 'second', JSON.stringify(second));
  assert.deepEqual(refreshes, ['r2'], 'It renews with its own token');
  assert.deepEqual(loadXAccountsStore().map((a) => [a.username, a.label, a.accessToken]), [['company', 'Main Company', 'test'], ['second', 'Product', 't3']], 'Renewing keeps the name and the order');
  const tweets = () => sent.filter((s) => s.url.endsWith('/2/tweets')).length;
  const tweetsBefore = tweets();
  const missing = await from(31, '@gone');
  assert.deepEqual([missing.status, tweets()], [409, tweetsBefore], 'An account that is not connected never falls back to another');
  assert.match(missing.error, /nothing was posted/);
  // An account without its own renewal token must not borrow another one's.
  refreshes = [];
  process.env.X_OAUTH2_REFRESH_TOKEN = 'belongs-to-company';
  await fs.writeFile(path.join(root, 'backend', 'x-accounts.json'), JSON.stringify({ accounts: loadXAccountsStore().map((a) => (a.username === 'second' ? { ...a, accessToken: 't2', refreshToken: '' } : a)) }));
  assert.equal((await from(32, '@second')).status, 401);
  assert.deepEqual(refreshes, []);
  xs = (await call('admin', 'DELETE', '/api/x/accounts/second')).connectedAccounts;
  assert.deepEqual(xs.map((a) => a.username), ['company']);
  assert.equal((await call('admin', 'DELETE', '/api/x/accounts/company')).connectedAccounts.length, 0);
  assert.equal((await call('admin', 'GET', '/api/x/health')).connectedAccounts.length, 0, 'A removed account stays removed');

  // ---- new posts: approval by someone else, sent once, from the chosen account
  {
    await fs.writeFile(path.join(root, 'backend', 'x-accounts.json'), JSON.stringify({ accounts: ['company', 'second'].map((username) => ({ username, authType: 'oauth2', accessToken: `own-${username}` })) }));
    const { postLength } = await import('../backend/engine/own.mjs');
    assert.deepEqual(['abc', 'see https://example.com/a/very/long/link/that/goes/on ok', '👍🏽', '👨‍👩‍👧', '日本'].map(postLength), [3, 30, 2, 2, 4]);
    const own = (who, action, extra = {}) => call(who, 'POST', '/api/engine/own', { action, ...extra });
    const mine = async (who) => (await call(who, 'GET', '/api/engine/sync')).own;
    const publish = (who, id, text, account = '@second') => call(who, 'POST', '/api/x/post', { id, text, account });
    const bodies = [];
    onX = async (url, options) => { bodies.push([options.headers.Authorization, JSON.parse(options.body)]); await new Promise((r) => setTimeout(r, 30)); return reply(200, { data: { id: '888', text: 'ok' } }); };
    const draft = (await own('arun', 'save', { text: 'Our news', account: '@second' })).post;
    assert.deepEqual([(await mine('arun')).length, (await mine('saroj')).length, (await mine('admin')).length], [1, 0, 0], 'A draft is private');
    assert.equal((await own('saroj', 'submit', { id: draft.id, text: 'x' })).status, 403);
    assert.equal((await own('arun', 'submit', { id: draft.id, text: 'x'.repeat(281) })).status, 400);
    assert.equal((await publish('admin', draft.id, 'Our news')).status, 409, 'Not before it was sent for approval');
    await own('arun', 'submit', { id: draft.id, text: 'Our news', account: '@second' });
    assert.equal((await mine('saroj'))[0].status, 'pending');
    assert.equal((await own('arun', 'save', { id: draft.id, text: 'Sneaky change' })).status, 409);
    assert.equal((await own('arun', 'delete', { id: draft.id })).status, 409);
    assert.equal((await own('saroj', 'back', { id: draft.id })).status, 403);
    assert.equal((await own('admin', 'back', { id: draft.id, reason: 'Shorter' })).post.reason, 'Shorter');
    await own('arun', 'submit', { id: draft.id, text: 'News', account: '@second' });
    assert.equal((await publish('arun', draft.id, 'News')).status, 403);
    const lost = await publish('admin', draft.id, 'News', '@gone');
    assert.deepEqual([lost.status, bodies.length, (await mine('admin'))[0].status], [409, 0, 'pending'], 'Nothing is sent, and it can be tried again');
    const both = await Promise.all([publish('admin', draft.id, 'News!'), publish('admin', draft.id, 'News!')]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    assert.deepEqual(bodies, [['Bearer own-second', { text: 'News!' }]], 'Sent once, as a post and not a reply');
    assert.equal((await publish('admin', draft.id, 'News!')).status, 409);
    assert.equal((await mine('arun')).length, 0);
    const [entry] = (await call('saroj', 'GET', '/api/engine/feed?filter=posted')).items;
    assert.deepEqual([entry.note.userName, entry.note.text, entry.note.link], ['Arun', 'News!', 'https://x.com/second/status/888']);
    const [went] = (await call('saroj', 'GET', '/api/engine/posted')).items;
    assert.deepEqual([went.text, went.account, went.writerName, went.approverId, went.postKey], ['News!', '@second', 'Arun', 0, draft.id]);
    const self = (await own('admin', 'submit', { text: 'My own' })).post;
    assert.equal((await publish('admin', self.id, 'My own')).status, 403);
    await own('admin', 'withdraw', { id: self.id });
    assert.equal((await own('admin', 'delete', { id: self.id })).status, 200);
    assert.equal((await mine('admin')).length, 0);
    assert.deepEqual((await log('admin', '&action=draft_deleted,post_withdrawn')).map((e) => [e.action, e.detail.text]), [['draft_deleted', 'My own'], ['post_withdrawn', 'My own']]);
    assert.equal((await own('nobody', 'save', { text: 'x' })).status, 401);
    assert.equal((await call('nobody', 'POST', '/api/x/post', {})).status, 401);
  }

  // ---- accounts on other sites
  const saveSites = (who, siteAccounts) => call(who, 'PATCH', '/api/engine/settings', { siteAccounts });
  assert.equal((await saveSites('arun', [])).status, 403);
  assert.equal((await saveSites('admin', [{ platform: 'myspace', handle: 'x' }])).status, 400);
  assert.equal((await saveSites('admin', [{ platform: 'instagram', handle: '@heyopen' }, { platform: 'instagram', handle: '@HeyOpen' }])).settings.siteAccounts.length, 1);
  const insta = { tweetUrl: 'https://www.instagram.com/p/abc/', text: 'A reel' };
  const onInsta = (who, action, extra = {}) => call(who, 'POST', '/api/engine/work', { action, post: insta, ...extra });
  await onInsta('saroj', 'claim');
  await onInsta('saroj', 'submit', { draftText: 'Nice 100% "work"', replyAccount: '@heyopen' });
  await onInsta('admin', 'approve', { draftText: 'Nice 100% "work"', replyAccount: '@heyopen' });
  assert.equal((await onInsta('saroj', 'posted', { url: 'https://www.instagram.com/p/abc/c/1/' })).work.replyAccount, '@heyopen');

  {
  // ---- the history of what went out
  const past = async (query = '') => call('arun', 'GET', `/api/engine/posted?${query}`);
  assert.equal((await call('nobody', 'GET', '/api/engine/posted')).status, 401);
  const out = await past();
  assert(out.items.every((i) => i.text && i.url && i.writerName), JSON.stringify(out.items));
  assert.deepEqual([out.items[0].platform, out.items[0].account, out.items[0].writerName, out.items[0].approverId], ['instagram', '@heyopen', 'Saroj', 0]);
  assert.equal(out.total, out.items.length);
  assert(out.accounts.includes('@second') && out.platforms.includes('reddit'));
  assert.deepEqual((await past('account=%40second')).items.map((i) => i.text), ['News!', 'From @second 30']);
  assert.equal((await past('search=100%25')).items.length, 1);
  assert.equal((await past(`search=${encodeURIComponent('"work"')}`)).items.length, 1);
  assert.equal((await past('platform=instagram&account=%40second')).items.length, 0);
  const newest = await past('limit=1');
  assert(newest.more && (await past(`limit=1&before=${newest.items[0].id}`)).items[0].id < newest.items[0].id);
  assert.deepEqual([...new Set((await call('admin', 'GET', '/api/engine/activity?limit=200&action=claimed,removed')).events.map((e) => e.action))].sort(), ['claimed', 'removed']);
  }

  // ---- the numbers per person
  const { people } = await call('admin', 'GET', '/api/engine/activity/summary?days=7');
  const arun = people.find((p) => p.name === 'Arun');
  assert.deepEqual([arun.opened, arun.submitted, arun.rejected, arun.replied, arun.online], [1, 6, 2, 4, true]);
  assert.equal(arun.reviewed, 0, 'Adding the link to your own reply is not a review');
  assert.equal(people.find((p) => p.name === 'Lakshan').replied, 0, 'A reply counts for its writer, not for whoever posted it');
  assert.equal(people.find((p) => p.name === 'Saroj').replied, 2);
  assert.deepEqual((await call('arun', 'GET', '/api/engine/activity/summary')).people.map((p) => p.name), ['Arun']);
  assert.equal((await log('admin', '&limit=3')).length > 0, true);
  const page = await call('admin', 'GET', '/api/engine/activity?limit=3');
  const older = await call('admin', 'GET', `/api/engine/activity?limit=3&before=${page.events[2].id}`);
  assert(page.more && older.events[0].id < page.events[2].id);

  // ---- LinkedIn, Instagram and other sites through Zernio: connect, upload, approve, send exactly once
  {
    const { WAIT, checkSending } = await import('../backend/engine/own.mjs');
    WAIT.ms = 1; WAIT.times = 3;
    const own = (who, action, extra = {}) => call(who, 'POST', '/api/engine/own', { action, ...extra });
    const deliver = (who, id, accountId, text, extra = {}) => call(who, 'POST', '/api/engine/own/send', { id, accountId, text, ...extra });
    const waiting = async () => (await call('admin', 'GET', '/api/engine/sync')).own;
    const db = await getDb(root);
    const account = (id, platform, username, extra = {}) => ({ id, platform, username, displayName: 'Hey Open', profileUrl: 'https://example.com/p', status: 'connected', isActive: true, isEnabled: true, needsReconnection: false, ...extra });
    let accounts = [account('li1', 'linkedin', 'hey-open'), account('ig1', 'instagram', 'heyopen'), account('tt1', 'tiktok', 'heyopen'), account('bad', 'threads', 'old', { needsReconnection: true }), account('ads', 'facebook', 'side', { isEnabled: false })];
    // A stand-in that keeps Zernio's promise: one key, one post.
    const made = new Map();
    let calls = [];
    let onCreate = () => null;
    let leg = { status: 'published', platformPostUrl: 'https://www.linkedin.com/feed/update/1' };
    onX = async (url, options) => {
      assert.ok(url.startsWith('https://api.zernio.com/v2/'), url);
      assert.equal(options.headers.Authorization, 'Bearer zkey');
      const route = `${options.method} ${url.slice(25).split('?')[0]}`;
      const body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
      calls.push([route, body, options.headers['Idempotency-Key']]);
      if (route === 'GET /accounts') return reply(200, { data: accounts, pagination: { hasMore: false } });
      if (route === 'GET /profiles') return reply(200, { data: [{ id: 'p0' }, { id: 'p1', isDefault: true }] });
      if (route === 'POST /connections') return body.platform === 'bluesky' ? reply(201, { status: 'connected', accountIds: ['b'] }) : reply(201, { status: 'awaiting_authorization', authUrl: 'https://www.linkedin.com/oauth' });
      if (route.startsWith('DELETE /accounts/')) { accounts = accounts.map((a) => (a.id === route.slice(17) ? { ...a, status: 'disconnected', isActive: false } : a)); return reply(202, { id: 'job' }); }
      if (route === 'POST /media/uploads') return reply(201, { id: 'u1', uploadUrl: 'https://storage.example/put', url: 'https://media.zernio.com/a.jpg', expiresIn: 3600 });
      if (route === 'POST /media/uploads/u1/complete') return reply(200, { id: 'u1', url: 'https://media.zernio.com/v.mp4', status: 'completed' });
      if (route === 'POST /posts') {
        const key = options.headers['Idempotency-Key'];
        const first = made.get(key);
        if (first && first.sent !== options.body) return reply(422, { error: { code: 'idempotency_key_reused', message: 'reused' } });
        const early = !first && onCreate(key, options.body);
        if (early) return early;
        if (!first) made.set(key, { id: `z${made.size + 1}`, sent: options.body, accountId: body.platforms[0].accountId });
        return onCreate(key, options.body, true) || reply(202, { id: made.get(key).id, platforms: [{ accountId: body.platforms[0].accountId, status: 'pending' }] });
      }
      const got = [...made.values()].find((x) => route === `GET /posts/${x.id}`);
      if (got) return reply(200, { id: got.id, platforms: [{ accountId: got.accountId, ...leg }] });
      throw new Error(`Unexpected ${route}`);
    };
    const posted = () => calls.filter((c) => c[0] === 'POST /posts');

    // without a key: nothing is asked, and it says so
    assert.deepEqual(await call('arun', 'GET', '/api/engine/sites'), { status: 200, ready: false, accounts: [] });
    assert.equal((await call('admin', 'POST', '/api/engine/sites/connect', { platform: 'linkedin' })).status, 503);
    assert.equal(calls.length, 0);
    process.env.ZERNIO_API_KEY = 'zkey';

    // connecting
    assert.equal((await call('arun', 'POST', '/api/engine/sites/connect', { platform: 'linkedin' })).status, 403);
    assert.equal((await call('admin', 'POST', '/api/engine/sites/connect', { platform: 'reddit' })).status, 400);
    assert.equal((await call('admin', 'POST', '/api/engine/sites/connect', { platform: 'linkedin' })).authUrl, 'https://www.linkedin.com/oauth');
    assert.deepEqual(calls.at(-1)[1], { platform: 'linkedin', profileId: 'p1', redirectUrl: 'http://localhost:5173/', hostedSelection: true, singleSelection: true });
    assert.equal((await call('admin', 'POST', '/api/engine/sites/connect', { platform: 'bluesky', handle: '@hey.bsky.social', appPassword: 'secret-app-pw' })).connected, true);
    assert.ok(!JSON.stringify(await db.all('SELECT * FROM engine_activity')).includes('secret-app-pw') && !JSON.stringify(await db.all('SELECT * FROM engine_audit')).includes('secret-app-pw'), 'The app password is not kept');
    const seen = await call('arun', 'GET', '/api/engine/sites?fresh=1');
    assert.deepEqual(seen.accounts.map((a) => [a.id, a.name, a.ready]), [['li1', 'Hey Open', true], ['ig1', '@heyopen', true], ['tt1', '@heyopen', true], ['bad', '@old', false]]);

    // files
    const file = await call('arun', 'POST', '/api/engine/sites/file?type=image/jpeg', Buffer.from('picture'));
    assert.deepEqual([file.media.type, file.media.url, file.media.size], ['image', 'https://media.zernio.com/a.jpg', 7]);
    assert.equal((await call('arun', 'POST', '/api/engine/sites/file?type=text/html', Buffer.from('x'))).status, 400);
    assert.equal((await call('arun', 'POST', '/api/engine/sites/upload', { contentType: 'video/mp4', size: 9e6 })).uploadUrl, 'https://storage.example/put');
    const video = (await call('arun', 'POST', '/api/engine/sites/upload/done', { id: 'u1', contentType: 'video/mp4', size: 9e6 })).media;
    assert.equal(video.type, 'video');

    // one text, several accounts: each gets its own entry and its own approval
    const li = { accountId: 'li1' };
    assert.match((await own('arun', 'submit', { text: 'Hi', targets: [li, { accountId: 'ig1' }] })).error, /Instagram needs a picture/);
    assert.match((await own('arun', 'submit', { text: 'Hi', media: [file.media], targets: [{ account: '@company' }] })).error, /cannot go to X/);
    assert.equal((await own('arun', 'submit', { text: 'Hi', targets: [{ accountId: 'nope' }] })).status, 409);
    assert.equal((await waiting()).length, 0, 'All or nothing');
    await own('arun', 'submit', { text: 'Launch day', targets: [{ account: '@second' }, li] });
    const both = await waiting();
    assert.deepEqual(both.map((p) => [p.platform, p.account]).sort(), [['linkedin', 'Hey Open'], ['x', '@second']]);
    const forX = both.find((p) => p.platform === 'x').id;
    const first = both.find((p) => p.platform === 'linkedin').id;
    assert.equal((await deliver('arun', first, 'li1', 'Launch day')).status, 403);
    assert.equal((await deliver('admin', first, 'ig1', 'Launch day')).status, 400, 'Not on another site');
    assert.equal((await deliver('admin', forX, 'li1', 'Launch day')).status, 400);
    assert.equal((await call('admin', 'POST', '/api/x/post', { id: first, text: 'Launch day', account: '@second' })).status, 400);
    assert.equal(posted().length, 0);
    await own('arun', 'withdraw', { id: forX });

    // two Admins at once: sent once, and live everywhere it should show
    const twice = await Promise.all([deliver('admin', first, 'li1', 'Launch day!'), deliver('admin', first, 'li1', 'Launch day!')]);
    assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409]);
    assert.equal(made.size, 1);
    assert.deepEqual(posted()[0][1], { content: 'Launch day!', publishNow: true, platforms: [{ platform: 'linkedin', accountId: 'li1' }] });
    const [went] = (await call('arun', 'GET', '/api/engine/posted?platform=linkedin')).items;
    assert.deepEqual([went.text, went.account, went.writerName, went.approverId, went.url], ['Launch day!', 'Hey Open', 'Arun', 0, 'https://www.linkedin.com/feed/update/1']);
    assert.equal((await call('arun', 'GET', '/api/engine/feed?filter=posted')).items[0].note.platform, 'linkedin');
    assert.equal((await deliver('admin', first, 'li1', 'Launch day!')).status, 409);

    // the site refuses: back in the queue with the reason, and it can be sent again
    const add = async (text, extra = {}) => (await own('arun', 'submit', { text, targets: [li], ...extra })).post.id;
    const again = await add('Second');
    leg = { status: 'failed', error: { message: 'LinkedIn said no' } };
    assert.match((await deliver('admin', again, 'li1', 'Second')).error, /LinkedIn said no/);
    assert.deepEqual((await waiting()).filter((p) => p.id === again).map((p) => [p.status, p.reason]), [['pending', 'LinkedIn said no']]);
    leg = { status: 'published', platformPostUrl: null };
    assert.equal((await deliver('admin', again, 'li1', 'Second')).post.status, 'posted');
    assert.equal(made.size, 3, 'A new try after a refusal is a new post');

    // the answer is lost on the way: it is asked again with the same key, so still one post
    const lost = await add('Third');
    onCreate = (key, body, arrived) => (arrived ? new Response('gateway', { status: 504 }) : null);
    const slow = await deliver('admin', lost, 'li1', 'Third');
    assert.deepEqual([slow.status, slow.post.status], [200, 'sending']);
    assert.equal((await own('arun', 'withdraw', { id: lost })).status, 409, 'Not while it is being sent');
    assert.equal((await deliver('admin', lost, 'li1', 'Third')).status, 409);
    onCreate = () => null;
    assert.deepEqual(await checkSending(root, Date.now()), { finished: 0 }, 'Someone is still on it');
    const later = Date.now() + 100_000;
    await Promise.all([checkSending(root, later), checkSending(root, later)]);
    await checkSending(root, later + 20_000);
    assert.equal(made.size, 4);
    assert.equal((await log('admin', '&action=posted')).filter((e) => e.detail.text === 'Third').length, 1);

    // never any answer: after half an hour a person has to look, and the key is kept
    const never = await add('Fourth');
    onCreate = () => new Response('', { status: 503 });
    await deliver('admin', never, 'li1', 'Fourth');
    await checkSending(root, Date.now() + 45 * 60_000);
    assert.match((await waiting()).find((p) => p.id === never).reason, /not clear whether this went out/);
    onCreate = () => null;
    await deliver('admin', never, 'li1', 'Fourth');
    assert.equal(new Set(posted().filter((c) => c[1].content === 'Fourth').map((c) => c[2])).size, 1);

    // TikTok needs a clear yes; an account that needs a new sign-in is refused; pictures expire
    const tik = (await own('arun', 'submit', { text: 'Watch', media: [video], targets: [{ accountId: 'tt1' }] })).post.id;
    assert.equal((await deliver('admin', tik, 'tt1', 'Watch')).status, 400);
    assert.equal((await deliver('admin', tik, 'tt1', 'Watch', { agreed: true })).status, 200);
    assert.equal(posted().at(-1)[1].platforms[0].platformOptions.expressConsentGiven, true);
    const thread = (await own('arun', 'submit', { text: 'Thread', targets: [{ accountId: 'bad' }] })).post.id;
    assert.match((await deliver('admin', thread, 'bad', 'Thread')).error, /Connect @old again/);
    const stale = (await own('arun', 'submit', { text: 'Old', media: [{ ...file.media, at: Date.now() - 8 * 86_400_000 }], targets: [{ accountId: 'ig1' }] })).post.id;
    assert.match((await deliver('admin', stale, 'ig1', 'Old')).error, /over a week old/);
    assert.equal((await own('arun', 'save', { text: 'x', media: [{ type: 'image', url: 'javascript:alert(1)' }] })).status, 400);

    // removing an account
    assert.equal((await call('arun', 'DELETE', '/api/engine/sites/accounts/ig1')).status, 403);
    assert.equal((await call('admin', 'DELETE', '/api/engine/sites/accounts/ig1')).status, 200);
    assert.ok(!(await call('admin', 'GET', '/api/engine/sites?fresh=1')).accounts.some((a) => a.id === 'ig1'));
    onX = async () => reply(401, { error: { message: 'bad key' } });
    assert.equal((await call('admin', 'GET', '/api/engine/sites?fresh=1')).status, 502, 'A wrong key must not look like being signed out');
    delete process.env.ZERNIO_API_KEY;
  }

  console.log(`activity-selftest: all checks passed (${db.dialect})`);
} finally {
  await closeAll();
  process.chdir(home);
  await fs.rm(root, { recursive: true, force: true });
}
