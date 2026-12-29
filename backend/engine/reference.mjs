// The post a suggestion comes from, with the numbers that show how it did.
// Everything here is read from what the engine stored, never from the AI or the browser, so nobody can make it up.
import { getDb, parseJson } from './db.mjs';
import { proofOf, SITE_POINTS } from './criteria.mjs';
import { splitPublisher } from './news/text.mjs';

export { proofOf };
/** Fewer finished posts than this say nothing about what an account usually gets. */
const ENOUGH_POSTS = 5;

const flat = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
const num = (v) => (v === null || v === undefined ? null : Number(v));
const times = (a, b) => (a && b ? Math.round((a / b) * 10) / 10 : null);
export const statusIdOf = (url) => String(url || '').match(/\/status(?:es)?\/(\d+)/)?.[1] || '';

/** `x` is an engine_posts row with median_views and labeled_posts of its account. */
export function xReference(x) {
  const views = Number(x.views) || 0;
  const followers = num(x.author_followers);
  const reach = times(views, followers);
  const usual = Number(x.labeled_posts) >= ENOUGH_POSTS ? times(views, num(x.median_views)) : null;
  return {
    kind: 'x', platform: 'x', url: x.tweet_url, author: x.author_handle, name: x.author_name, text: flat(x.text, 400), image: parseJson(x.media, [])[0]?.image || null,
    postedAt: x.posted_at, checkedAt: x.metrics_at || null, views, likes: Number(x.likes) || 0, reposts: Number(x.reposts) || 0, replies: Number(x.replies) || 0,
    followers, reach, usual, proof: proofOf({ views, reach, usual, viral: Number(x.is_viral) === 1 }),
  };
}

const pointsOf = (w) => (Number(w.likes) || 0) + 2 * (Number(w.comments) || 0);
/** Fewer posts than this do not show what is normal on a site. */
const ENOUGH_ON_SITE = 20;
/** The points (likes + 2 x comments) of the posts we read on a site in the last two weeks, or null when they are too few. */
export async function pointsOnSite(db, platform, now = Date.now()) {
  const rows = await db.all('SELECT likes, comments FROM engine_world_items WHERE platform = ? AND at_ms >= ? AND likes IS NOT NULL', platform, now - 14 * 86_400_000);
  return rows.length >= ENOUGH_ON_SITE ? rows.map(pointsOf) : null;
}
/** Which best share of them it belongs to, in percent. Most posts are read when they are new, so "times the average" would say too much. */
const topShare = (points, all) => (all ? Math.max(1, Math.ceil((all.filter((p) => p >= points).length / all.length) * 100)) : null);

/** `world` is an engine_world_items row, `all` the points of the posts we read on that site. */
export function siteReference(world, all = null) {
  const checks = parseJson(world.checks, []);
  return {
    kind: 'site', platform: world.platform, url: world.url, author: world.author || world.community || '', name: world.author || world.community || '', text: flat(`${world.title} ${world.body}`, 400), image: null,
    postedAt: new Date(Number(world.at_ms)).toISOString(), checkedAt: new Date(checks[checks.length - 1]?.[0] || Number(world.seen_ms)).toISOString(),
    views: null, likes: num(world.likes), reposts: null, replies: num(world.comments), followers: num(world.author_followers), reach: null, usual: null, top: topShare(pointsOf(world), all),
    // No site but X tells how many people saw a post, so the most this can be is rising.
    proof: pointsOf(world) >= SITE_POINTS ? 'rising' : 'unproven',
  };
}

/** `news` is an article joined with its story and source. */
export function newsReference(news) {
  // A Google News source is a search: the publisher is at the end of the title.
  const split = news.outlet_kind === 'gnews' ? splitPublisher(news.title) : { title: news.title, publisher: '' };
  const name = split.publisher || news.outlet || 'News';
  return {
    kind: 'news', platform: 'news', url: news.url, author: name, name, text: flat(split.title, 400), image: null,
    postedAt: news.published_at || news.first_seen_at || news.fetched_at, checkedAt: news.last_seen_at || news.fetched_at,
    views: null, likes: null, reposts: null, replies: null, followers: null, reach: null, usual: null,
    outlets: Number(news.sources) || 1, xPosts: Math.max(Number(news.x_posts_local) || 0, Number(news.x_found) || 0), proof: 'news',
  };
}

/** What we know about the post at this address, or null when the engine never saw it. */
export async function referenceFor(url, rootDir = process.cwd()) {
  const address = String(url || '').trim();
  if (!/^https?:\/\//i.test(address)) return null;
  const db = await getDb(rootDir);
  const id = statusIdOf(address);
  const x = id ? await db.get('SELECT p.*, a.median_views, a.labeled_posts FROM engine_posts p LEFT JOIN engine_accounts a ON a.id = p.account_id WHERE p.x_post_id = ?', id) : null;
  if (x) return xReference(x);
  // News articles are in both tables. The news table knows how many outlets cover the story.
  const world = await db.get("SELECT * FROM engine_world_items WHERE url = ? AND platform <> 'news' ORDER BY id DESC LIMIT 1", address);
  if (world) return siteReference(world, await pointsOnSite(db, world.platform));
  const news = await db.get(`SELECT i.title, i.url, i.published_at, i.fetched_at, s.sources, s.x_posts_local, s.x_found, s.first_seen_at, s.last_seen_at, n.name AS outlet, n.kind AS outlet_kind
    FROM engine_news_items i LEFT JOIN engine_news_stories s ON s.id = i.story_id LEFT JOIN engine_news_sources n ON n.id = i.source_id WHERE i.url = ? ORDER BY i.id DESC LIMIT 1`, address);
  return news ? newsReference(news) : null;
}
