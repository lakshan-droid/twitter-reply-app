// Posts worth building on: every post, on every site we read, that passes the rules in criteria.mjs.
// Nothing here is guessed and nothing is read from X. When nothing passes, the list is empty and says why.
import { getDb, inList, parseJson } from './db.mjs';
import { judgeFits, readFits } from './ai/fit.mjs';
import { BRAND_HANDLE, heyOpenRejectReason } from '../heyopen.mjs';
import { FRESH_WEIGHT, freshnessOf, kindsOf, MIN_LIKES, NEWS_OUTLETS, NEWS_POSTS, PASS_SCORE, POST_CRITERIA, reasonOf, SITE_POINTS, speedingUp, TOO_OLD_MS } from './criteria.mjs';
import { blockedSources, keyOf, saveFeedback } from './feedback.mjs';
import { listPersonas } from './personas.mjs';
import { newsReference, referenceFor, siteReference, pointsOnSite, xReference } from './reference.mjs';
import { listTrends } from './trends.mjs';

const pointsOf = (r) => (Number(r.likes) || 0) + 2 * (Number(r.comments) || 0);

/** Someone does not want us to build on this post. "Not relevant to us" can be about one account; the other reasons count for all. */
export async function rejectSource(user, { url, criterion, reason, account = '' }, rootDir = process.cwd(), now = Date.now()) {
  const why = reasonOf(POST_CRITERIA, criterion, reason);
  const fail = (status, message) => Object.assign(new Error(message), { status });
  if (!why) throw fail(400, 'Choose what is wrong with the post.');
  const reference = await referenceFor(url, rootDir);
  if (!reference) throw fail(404, 'We do not know this post.');
  await saveFeedback({ user, url: reference.url, kind: 'post', account: criterion === 'fit' ? account : '', action: 'source', ask: why, before: reference.text }, rootDir, now);
  return why;
}

/** Judge how everything new relates to us: the live trends and the posts that passed the other rules. */
export async function judgeAll(rootDir = process.cwd(), now = Date.now()) {
  const { trends } = await listTrends({}, rootDir, now);
  const { finds, unfit } = await listFinds({ limit: 60 }, rootDir, now);
  return judgeFits([
    ...trends.filter((t) => !t.fit).map((t) => ({ key: `trend:${t.id}`, text: t.name, about: t.why })),
    ...[...finds, ...unfit].filter((f) => !f.fit).map((f) => ({ key: f.key, text: f.reference.text, about: f.topic && `${f.topic.name}. ${f.topic.why}` })),
  ], rootDir, now);
}

/**
 * { finds, unfit, looked, out } with the best first. `out` counts why the others did not pass. `unfit` passed every
 * counted rule, but the engine says it does not fit us. What was not judged yet stays in, with fit null.
 */
export async function listFinds({ limit = 40 } = {}, rootDir = process.cwd(), now = Date.now()) {
  const db = await getDb(rootDir);
  const since = now - TOO_OLD_MS;
  const out = { weak: 0, fading: 0, noNumbers: 0, rejected: 0, unfit: 0 };
  const blocked = new Set((await blockedSources(rootDir, now)).filter((f) => !f.account).map((f) => f.key));
  const passed = [];
  let looked = 0;
  const add = (key, reference, strength, authorKind, isSpeedingUp) => {
    const fresh = freshnessOf(Date.parse(reference.postedAt), now, isSpeedingUp);
    if (!fresh) { out.fading += 1; return; }
    if (blocked.has(keyOf(reference.url))) { out.rejected += 1; return; }
    passed.push({ key, reference, fresh, kinds: kindsOf({ ...reference, authorKind }), score: Number((FRESH_WEIGHT[fresh] * (1 + strength)).toFixed(3)) });
  };

  // ---- X: judged against the size of the account
  const ours = new Set([BRAND_HANDLE, ...(await listPersonas(rootDir)).map((p) => p.handle.toLowerCase())]);
  const posts = (await db.all(`SELECT p.id, p.x_post_id, p.tweet_url, p.author_handle, p.author_name, p.author_followers, p.author_kind, p.text, p.media, p.posted_at, p.metrics_at,
      p.views, p.likes, p.reposts, p.replies, p.is_viral, p.hashtags, p.cashtags, a.median_views, a.labeled_posts
    FROM engine_posts p LEFT JOIN engine_accounts a ON a.id = p.account_id WHERE p.posted_at >= ? AND p.posted_at <= ? ORDER BY p.views DESC LIMIT 3000`,
  new Date(since).toISOString(), new Date(now + 3_600_000).toISOString())).filter((r) => !ours.has(r.author_handle.replace(/^@/, '').toLowerCase()));
  looked += posts.length;
  const good = posts.map((r) => [r, xReference(r)]).filter(([r, ref]) => {
    const real = ref.proof !== 'unproven' && ref.likes >= MIN_LIKES
      && !heyOpenRejectReason({ text: r.text, handle: r.author_handle, authorFollowers: r.author_followers ?? 200, hashtagCount: Number(r.hashtags), cashtagCount: Number(r.cashtags) }, {}, now);
    if (!real) out.weak += 1;
    return real;
  });
  const readings = new Map();
  const older = good.filter(([r]) => now - Date.parse(r.posted_at) > 24 * 3_600_000).map(([r]) => Number(r.id));
  for (let i = 0; i < older.length; i += 300) {
    const { sql, params } = inList(older.slice(i, i + 300));
    for (const s of await db.all(`SELECT post_id, age_min, views FROM engine_snapshots WHERE post_id IN (${sql})`, ...params)) {
      readings.set(Number(s.post_id), [...(readings.get(Number(s.post_id)) || []), [Number(s.age_min) * 60_000, Number(s.views)]]);
    }
  }
  for (const [r, ref] of good) {
    const posted = Date.parse(r.posted_at);
    add(`x:${r.id}`, ref, Math.min(3, Math.log10(1 + (ref.usual ?? ref.reach ?? 1)) * 1.5) + (ref.proof === 'viral' ? 1 : 0), r.author_kind,
      () => speedingUp((readings.get(Number(r.id)) || []).map(([age, n]) => [posted + age, n]), posted, now));
  }

  // ---- the other sites: they tell no views, so likes and comments have to do
  const world = await db.all(`SELECT id, platform, url, title, body, author, community, likes, comments, at_ms, seen_ms, checks, author_followers FROM engine_world_items
    WHERE at_ms >= ? AND at_ms <= ? AND platform <> 'news' ORDER BY COALESCE(likes, 0) + 2 * COALESCE(comments, 0) DESC LIMIT 3000`, since, now + 3_600_000);
  looked += world.length;
  const onSite = new Map();
  for (const platform of new Set(world.map((r) => r.platform))) onSite.set(platform, await pointsOnSite(db, platform, now));
  for (const r of world) {
    if (r.likes === null && r.comments === null) { out.noNumbers += 1; continue; }
    if (pointsOf(r) < SITE_POINTS) { out.weak += 1; continue; }
    add(`world:${r.id}`, siteReference(r, onSite.get(r.platform)), Math.min(3, Math.log10(pointsOf(r) / 100)), null, () => speedingUp(parseJson(r.checks, []), Number(r.at_ms), now));
  }

  // ---- news: how many outlets carry the story and how many posts on X are about it
  const stories = await db.all(`SELECT * FROM engine_news_stories WHERE last_seen_at >= ? AND dismissed = 0`, new Date(since).toISOString());
  looked += stories.length;
  for (const s of stories) {
    const about = Math.max(Number(s.x_posts_local) || 0, Number(s.x_found) || 0);
    if (Number(s.sources) < NEWS_OUTLETS && about < NEWS_POSTS) { out.weak += 1; continue; }
    // The first article decides the age: a new article about an old story is not new.
    const lead = await db.get(`SELECT i.title, i.url, i.published_at, i.fetched_at, n.name AS outlet, n.kind AS outlet_kind FROM engine_news_items i LEFT JOIN engine_news_sources n ON n.id = i.source_id
      WHERE i.story_id = ? AND i.url IS NOT NULL ORDER BY COALESCE(i.published_at, i.fetched_at), i.id LIMIT 1`, Number(s.id));
    if (!lead) { out.weak += 1; continue; }
    add(`news:${s.id}`, newsReference({ ...lead, ...s, title: lead.title }), Math.min(3, Math.log10(1 + Number(s.sources) + about)), null);
  }

  // Which live topic each one belongs to.
  const topicOf = new Map();
  for (const t of (await listTrends({}, rootDir, now, { keys: true })).trends) for (const k of t.keys) if (!topicOf.has(k)) topicOf.set(k, { name: t.name, why: t.why, direction: t.direction });
  // A post right up our street goes before an equally strong one that is only just ours.
  const fits = await readFits(passed.map((f) => f.key), rootDir);
  const judged = passed.map((f) => { const fit = fits.get(f.key) || null; return { ...f, fit, kinds: fit?.how === 'fun' ? [...f.kinds, 'fun'] : f.kinds, topic: topicOf.get(f.key) || null, score: Number((f.score * (fit ? 0.5 + fit.score / 12 : 1)).toFixed(3)) }; })
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  const fitting = judged.filter((f) => !f.fit || f.fit.score >= PASS_SCORE);
  const unfit = judged.filter((f) => !fitting.includes(f));
  out.unfit = unfit.length;
  // The two best about one topic are enough.
  const told = new Map();
  const finds = fitting.filter((f) => {
    if (!f.topic) return true;
    told.set(f.topic.name, (told.get(f.topic.name) || 0) + 1);
    return told.get(f.topic.name) <= 2;
  }).slice(0, limit);
  return { finds, unfit: unfit.slice(0, 40), total: fitting.length, looked, out };
}

/** A varied handful for the AI: no site and no news flood takes over. */
export function variedFinds(finds, limit = 16) {
  const used = new Map();
  const count = (key, max) => { const n = used.get(key) || 0; if (n >= max) return false; used.set(key, n + 1); return true; };
  return finds.filter((f) => f.reference.kind === 'x' || count(f.reference.platform, 6)).slice(0, limit);
}
