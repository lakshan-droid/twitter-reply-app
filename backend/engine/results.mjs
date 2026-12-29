// How our own replies and posts on X did: their numbers about 1 hour, 24 hours and 3 days after they went
// out, and what the good ones have in common. The reply writer, the agent, the nightly playbook and the
// brain read this. Each check costs one X read per post and stays inside the engine's daily cap.
import { gatewayLookup } from './xgateway.mjs';
import { allowance } from './budget.mjs';
import { getDb, inList, parseJson } from './db.mjs';
import { cleanHandle, listPersonas } from './personas.mjs';
import { draftBehind } from './similar.mjs';
import { cleanEnvToken, ensureXAccountsLoaded, loadEnvFile } from '../xApi.mjs';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const CHECKS = [['1h', HOUR], ['24h', DAY], ['3d', 3 * DAY]];
/** A post that went out before this is not worth a read any more. */
const LOOK_BACK = 30 * DAY;
const RETRY = 10 * 60_000;
/** Fewer than this on either side is luck, not a pattern. */
const ENOUGH = 5;
/** Styles and kinds of post are many small groups, where luck shows up more often. */
const ENOUGH_KINDS = 8;

const statusId = (url) => String(url || '').match(/\/status(?:es)?\/(\d+)/)?.[1] || null;
const flat = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null;
};

/** Every reply and post that went live on X is in the activity log, whichever way it was sent. */
async function addNew(db, now) {
  const rows = await db.all(
    `SELECT a.at_ms, a.post_key, a.detail, w.draft_text, w.x_post_id AS parent_id FROM engine_activity a
     LEFT JOIN engine_work w ON w.post_key = a.post_key
     WHERE a.action IN ('posted', 'reply_verified') AND a.platform = 'x' AND a.at_ms >= ? ORDER BY a.id`, now - LOOK_BACK);
  const known = new Set((await db.all('SELECT x_post_id FROM engine_results')).map((r) => r.x_post_id));
  let added = 0;
  for (const r of rows) {
    const d = parseJson(r.detail, {});
    const id = statusId(d.url);
    // Someone may paste the link of the post they answered instead of their answer.
    if (!id || known.has(id) || id === r.parent_id) continue;
    known.add(id);
    const own = String(r.post_key || '').startsWith('note:own-');
    added += Number((await db.run(
      `INSERT INTO engine_results (x_post_id, kind, account, body, url, parent_x_id, posted_ms, next_check_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (x_post_id) DO NOTHING`,
      id, own ? 'post' : 'reply', d.account ? `@${cleanHandle(d.account)}` : null, String(d.text || r.draft_text || ''), d.url, own ? null : r.parent_id || null,
      Number(r.at_ms), Number(r.at_ms) + HOUR
    )).changes);
  }
  return added;
}

const plainText = (tweet) => String(tweet.note_tweet?.text || tweet.text || '').replace(/^(@\w+\s+)+/, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();

/** Read the numbers of posts that are due. Safe to run twice at once: a post is claimed before it is read. */
export async function checkResults(rootDir = process.cwd(), { now = Date.now(), userId = null, maxReads = Infinity } = {}) {
  const db = await getDb(rootDir);
  const added = await addNew(db, now);
  const due = await db.all('SELECT x_post_id FROM engine_results WHERE next_check_ms <= ? ORDER BY next_check_ms LIMIT 100', now);
  if (!due.length) return { added, checked: 0 };
  if (!cleanEnvToken(loadEnvFile(rootDir).X_API_BEARER_TOKEN)) return { added, checked: 0, waiting: due.length, reason: 'X is not connected on this server (X_API_BEARER_TOKEN).' };
  const allowed = await allowance('ops', Math.min(due.length, maxReads), rootDir);
  if (!allowed) return { added, checked: 0, waiting: due.length, reason: "Today's X read limit is used up. The rest is checked tomorrow." };

  const wanted = inList(due.slice(0, allowed).map((r) => r.x_post_id));
  const claimed = (await db.run(`UPDATE engine_results SET next_check_ms = ? WHERE next_check_ms <= ? AND x_post_id IN (${wanted.sql}) RETURNING *`, now + RETRY, now, ...wanted.params)).rows;
  if (!claimed.length) return { added, checked: 0 };
  const res = await gatewayLookup({ ids: claimed.map((r) => r.x_post_id), category: 'ops', note: 'how our own posts did', userId }, rootDir);
  const byId = new Map(res.tweets.map((t) => [String(t.id), t]));
  const names = new Map(res.users.map((u) => [u.id, u.username]));
  const [personas, connected] = await Promise.all([listPersonas(rootDir), ensureXAccountsLoaded(rootDir)]);
  const ours = new Set([...personas.map((p) => p.handle), ...connected.map((a) => a.username)].map((h) => cleanHandle(h).toLowerCase()));

  let checked = 0;
  for (const row of claimed) {
    const t = byId.get(row.x_post_id);
    const drop = (why) => db.run('UPDATE engine_results SET dropped = ?, next_check_ms = NULL, checked_ms = ? WHERE x_post_id = ?', why, now, row.x_post_id);
    if (!t) { await drop('gone'); continue; }
    const author = names.get(t.author_id) || cleanHandle(row.account);
    // A wrong link would teach the AI from someone else's post.
    if (!ours.has(author.toLowerCase()) && author.toLowerCase() !== cleanHandle(row.account).toLowerCase()) { await drop('not ours'); continue; }
    const m = t.public_metrics || {};
    const posted = Date.parse(t.created_at) || Number(row.posted_ms);
    const age = Math.max(0, now - posted);
    const n = { views: m.impression_count ?? 0, likes: m.like_count ?? 0, replies: m.reply_count ?? 0, reposts: (m.retweet_count ?? 0) + (m.quote_count ?? 0) };
    const passed = CHECKS.filter(([, after]) => age >= after - RETRY);
    const checks = { ...parseJson(row.checks, {}), ...(passed.length ? { [passed[passed.length - 1][0]]: { ...n, ageMin: Math.round(age / 60_000) } } : {}) };
    const next = CHECKS[passed.length];
    // The words that really went out: people often change a reply while pasting it.
    await db.run(`UPDATE engine_results SET account = ?, body = ?, posted_ms = ?, views = ?, likes = ?, replies = ?, reposts = ?, checks = ?, checked_ms = ?, next_check_ms = ? WHERE x_post_id = ?`,
      `@${author}`, plainText(t) || row.body, posted, n.views, n.likes, n.replies, n.reposts, JSON.stringify(checks), now, next ? posted + next[1] : null, row.x_post_id);
    checked += 1;
  }
  return { added, checked, dropped: claimed.length - checked, waiting: due.length - claimed.length };
}

const TRAITS = [
  ['asks a question', (r) => /\?/.test(r.text)],
  ['has a number in it', (r) => /\d/.test(r.text.replace(/https?:\/\/\S+/g, ''))],
  ['is under 120 characters', (r) => r.text.length < 120],
  ['mentions @heyopenai', (r) => /@heyopenai\b/i.test(r.text)],
  ['went out within 30 minutes of the post it answers', (r) => (r.waitMin === null ? null : r.waitMin <= 30)],
];

/** One yes-or-no question per reply style and per kind of post answered, for the replies where it is known. */
const kindTraits = (rows) => [['style', (v) => `uses the "${v}" style`], ['answers', (v) => `answers a ${v.toLowerCase()} post`]].flatMap(([field, name]) =>
  [...new Set(rows.map((r) => r[field]).filter(Boolean))].map((v) => [name(v), (r) => (r[field] ? r[field] === v : null), ENOUGH_KINDS]));

/** Traits whose posts got clearly more or fewer views, each post measured against the usual one of its account and kind. */
function patterns(rows) {
  return [...TRAITS, ...kindTraits(rows)].flatMap(([trait, has, enough = ENOUGH]) => {
    const sides = { true: [], false: [] };
    for (const r of rows) if (has(r) !== null && r.share !== null) sides[has(r)].push(r.share);
    if (sides.true.length < enough || sides.false.length < enough || !median(sides.false)) return [];
    const times = median(sides.true) / median(sides.false);
    return times >= 1.3 || times <= 0.7 ? [{ trait, times: Number(times.toFixed(1)), n: sides.true.length, others: sides.false.length }] : [];
  }).sort((a, b) => b.times - a.times);
}

const card = (r) => ({ url: r.url, kind: r.kind, text: r.text, views: r.views, likes: r.likes, replies: r.replies, postedAt: r.postedAt, ...(r.about ? { answered: r.about } : {}) });

/** What our own posts taught us, per account. Only posts at least a day old are compared, so it stays fair. */
export async function resultsSummary(rootDir = process.cwd(), { days = 60, now = Date.now() } = {}) {
  const db = await getDb(rootDir);
  const all = (await db.all(
    `SELECT r.*, p.posted_at AS parent_at, p.text AS parent_text, p.post_type AS parent_type, p.ai_suggestions, p.ai_styles FROM engine_results r LEFT JOIN engine_posts p ON p.x_post_id = r.parent_x_id
     WHERE r.posted_ms >= ? ORDER BY r.posted_ms DESC LIMIT 1000`, now - days * DAY)).filter((r) => !r.dropped);
  const rows = all.map((r) => {
    const checks = parseJson(r.checks, {});
    const day = checks['24h'] || checks['3d'] || null;
    const drafts = r.kind === 'reply' ? parseJson(r.ai_suggestions, []) : [];
    const draft = draftBehind(r.body, drafts);
    const wait = r.parent_at ? (Number(r.posted_ms) - Date.parse(r.parent_at)) / 60_000 : NaN;
    return { url: r.url, kind: r.kind, account: r.account || 'Unknown account', text: r.body, day, share: null, answers: r.parent_type && r.parent_type !== 'Other' ? r.parent_type : null, style: draft === null ? null : parseJson(r.ai_styles, [])[drafts.indexOf(draft)] || null, waitMin: Number.isFinite(wait) && wait >= 0 ? wait : null, about: flat(r.parent_text).slice(0, 160),
      views: Number(day?.views ?? r.views ?? 0), likes: Number(day?.likes ?? r.likes ?? 0), replies: Number(day?.replies ?? r.replies ?? 0), postedAt: new Date(Number(r.posted_ms)).toISOString() };
  });
  const known = rows.filter((r) => r.day);
  const accounts = [...new Map(rows.map((r) => [r.account.toLowerCase(), r.account])).values()].map((account) => {
    const mine = known.filter((r) => r.account.toLowerCase() === account.toLowerCase());
    const usual = (kind) => {
      const list = mine.filter((r) => r.kind === kind);
      const views = median(list.map((r) => r.views));
      // With one or two posts there is no "usual" to measure against.
      for (const r of list) r.share = views && list.length >= 3 ? r.views / views : null;
      return { n: list.length, views, likes: median(list.map((r) => r.likes)) };
    };
    const [replies, posts] = [usual('reply'), usual('post')];
    const ranked = [...mine].sort((a, b) => (b.share ?? 1) - (a.share ?? 1) || b.views - a.views);
    return { account, replies, posts, best: ranked.slice(0, 3).map(card), weak: ranked.length >= 6 ? ranked.slice(-2).map(card) : [], patterns: patterns(mine),
      waiting: rows.filter((r) => !r.day && r.account.toLowerCase() === account.toLowerCase()).length };
  }).sort((a, b) => b.replies.n + b.posts.n - a.replies.n - a.posts.n);
  const due = await db.get('SELECT COUNT(*) AS n FROM engine_results WHERE next_check_ms <= ?', now);
  const last = await db.get('SELECT MAX(checked_ms) AS at FROM engine_results');
  return { days, known: known.length, waiting: rows.length - known.length, due: Number(due.n), checkedAt: last?.at ? new Date(Number(last.at)).toISOString() : null, accounts, patterns: patterns(known) };
}

const say = (p) => `A post that ${p.trait} usually gets ${p.times} times the views (${p.n} posts against ${p.others}).`;

/** The same as short lines for an AI prompt, for these accounts only. Empty until there is something to learn from. */
export function resultsPrompt(summary, handles = null) {
  const wanted = handles && new Set(handles.map((h) => cleanHandle(h).toLowerCase()));
  const lines = summary.accounts.filter((a) => a.best.length && (!wanted || wanted.has(cleanHandle(a.account).toLowerCase()))).slice(0, 6).map((a) => {
    const one = (r) => `- ${r.views} views, ${r.likes} likes (${r.kind}): ${flat(r.text).slice(0, 220)}`;
    return [
      `${a.account}: ${a.replies.n} replies, usually ${Math.round(a.replies.views ?? 0)} views; ${a.posts.n} posts, usually ${Math.round(a.posts.views ?? 0)} views.`,
      'Did best:', ...a.best.map(one), ...(a.weak.length ? ['Did worst:', ...a.weak.map(one)] : []), ...a.patterns.map(say),
    ].join('\n');
  });
  if (!lines.length) return '';
  return `How our own posts did, a day after they went out. Use what worked and avoid what did not, but never copy these texts. A few posts are a hint, not proof.\n${[...lines, ...summary.patterns.map((p) => `All accounts: ${say(p)}`)].join('\n\n')}`;
}

/** Ready for a prompt. Never stops the writer: without results it writes as before. */
export async function resultsFor(rootDir, handles = null) {
  try {
    return resultsPrompt(await resultsSummary(rootDir), handles);
  } catch (err) {
    console.warn('[results] could not read our results:', err?.message || err);
    return '';
  }
}

/** For the brain: single posts, newest first. */
export async function listResults({ account, kind, days = 30, limit = 20 } = {}, rootDir = process.cwd(), now = Date.now()) {
  const where = ['posted_ms >= ?'];
  const params = [now - days * DAY];
  if (account) { where.push('LOWER(account) = ?'); params.push(`@${cleanHandle(account).toLowerCase()}`); }
  if (kind) { where.push('kind = ?'); params.push(kind); }
  const rows = await (await getDb(rootDir)).all(`SELECT * FROM engine_results WHERE ${where.join(' AND ')} ORDER BY posted_ms DESC LIMIT ?`, ...params, limit);
  return rows.map((r) => ({ url: r.url, kind: r.kind, account: r.account, postedAt: new Date(Number(r.posted_ms)).toISOString(), checks: parseJson(r.checks, {}),
    status: r.dropped === 'gone' ? 'deleted or hidden on X' : r.dropped || (r.checked_ms ? 'checked' : 'not checked yet'), untrusted_text: { text: r.body.slice(0, 280) } }));
}

/** The latest numbers for links in the posted history: id -> numbers. */
export async function numbersFor(urls, rootDir = process.cwd()) {
  const ids = [...new Set(urls.map(statusId).filter(Boolean))];
  if (!ids.length) return () => null;
  const { sql, params } = inList(ids);
  const rows = new Map((await (await getDb(rootDir)).all(`SELECT * FROM engine_results WHERE checked_ms IS NOT NULL AND x_post_id IN (${sql})`, ...params)).map((r) => [r.x_post_id, r]));
  return (url) => {
    const r = rows.get(statusId(url));
    if (!r || r.dropped === 'not ours') return null;
    return r.dropped ? { gone: true } : { views: Number(r.views), likes: Number(r.likes), replies: Number(r.replies), checkedAt: new Date(Number(r.checked_ms)).toISOString() };
  };
}
