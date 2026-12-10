// Stories: news items about the same thing, grouped across sources.
//
// A story's "heat" goes up with every outlet that reports it (more for official
// bodies like the Fed), with community scores (Hacker News points), and fades
// with age. Hot stories are then cross-checked with X:
//   - for free, against X posts we already have;
//   - for a few X reads, with one small search, so posts about the news reach the
//     feed (and get scored) while the story is still young.
import { gatewaySearch } from '../xgateway.mjs';
import { allowance } from '../budget.mjs';
import { getDb, inList, nowIso, parseJson } from '../db.mjs';
import { upsertFetchedPosts } from '../posts.mjs';
import { cleanEnvToken, loadEnvFile, mapTweets } from '../../xApi.mjs';
import { keywordHits, splitPublisher, storyTopics } from './text.mjs';

export const HOT_HEAT = 3;
const STORY_WINDOW_H = 36;
const HALF_LIFE_H = 4;
const MATCH_MIN = 0.4;
/** Sources this important make a story hot on their own (the Fed has weight 3). */
const MAJOR_OFFICIAL_WEIGHT = 3;

/** Rarer words matter more when deciding if two headlines are the same story. */
async function idfTable(db) {
  const since = new Date(Date.now() - 72 * 3_600_000).toISOString();
  const rows = await db.all('SELECT tokens FROM engine_news_items WHERE fetched_at >= ?', since);
  const df = new Map();
  for (const r of rows) for (const t of parseJson(r.tokens, [])) df.set(t, (df.get(t) || 0) + 1);
  const n = Math.max(1, rows.length);
  return (t) => Math.log(1 + n / (1 + (df.get(t) || 0)));
}

function similarity(tokens, keywords, idf) {
  const kw = new Set(keywords);
  const shared = tokens.filter((t) => kw.has(t));
  if (shared.length < 2) return 0;
  const sum = (list) => list.reduce((a, t) => a + idf(t), 0);
  return sum(shared) / Math.max(1e-6, Math.min(sum(tokens.slice(0, 15)), sum(keywords)));
}

function topKeywords(itemsTokens, idf, k = 10) {
  const tf = new Map();
  for (const toks of itemsTokens) for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
  return [...tf.entries()]
    .sort((a, b) => b[1] * idf(b[0]) - a[1] * idf(a[0]))
    .slice(0, k)
    .map(([t]) => t);
}

/** Put every new, non-silent item into a story (existing or new). */
export async function clusterNewItems(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const idf = await idfTable(db);
  const items = await db.all('SELECT id, title, tokens FROM engine_news_items WHERE story_id IS NULL AND silent = 0 ORDER BY id');
  if (items.length === 0) return 0;
  const since = new Date(Date.now() - STORY_WINDOW_H * 3_600_000).toISOString();
  const stories = (await db.all('SELECT id, keywords FROM engine_news_stories WHERE last_seen_at >= ?', since)).map((s) => ({
    id: Number(s.id),
    keywords: parseJson(s.keywords, []),
    tokens: null,
  }));

  await db.tx(async (t) => {
    for (const it of items) {
      const tokens = parseJson(it.tokens, []);
      let best = null;
      for (const s of stories) {
        const sim = similarity(tokens, s.keywords, idf);
        if (sim >= MATCH_MIN && (!best || sim > best.sim)) best = { s, sim };
      }
      let story;
      if (best) {
        story = best.s;
      } else {
        const at = nowIso();
        const row = await t.get(
          'INSERT INTO engine_news_stories (title, keywords, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?) RETURNING id',
          it.title,
          JSON.stringify(tokens.slice(0, 10)),
          at,
          at
        );
        story = { id: Number(row.id), keywords: tokens.slice(0, 10), tokens: [] };
        stories.push(story);
      }
      await t.run('UPDATE engine_news_items SET story_id = ? WHERE id = ?', story.id, it.id);
      if (!story.tokens) {
        story.tokens = (await t.all('SELECT tokens FROM engine_news_items WHERE story_id = ?', story.id)).map((r) => parseJson(r.tokens, []));
      } else {
        story.tokens.push(tokens);
      }
      story.keywords = topKeywords(story.tokens, idf);
      await t.run('UPDATE engine_news_stories SET keywords = ?, last_seen_at = ? WHERE id = ?', JSON.stringify(story.keywords), nowIso(), story.id);
    }
  });
  return items.length;
}

/** Recompute heat, outlets, title and topics for recent stories; count matching X posts. */
export async function refreshStoryHeat(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const since = new Date(Date.now() - STORY_WINDOW_H * 3_600_000).toISOString();
  const stories = await db.all('SELECT * FROM engine_news_stories WHERE last_seen_at >= ? OR heat > 0.05', since);
  if (stories.length === 0) return 0;
  const postsSince = new Date(Date.now() - 6 * 3_600_000).toISOString();
  const recentPosts = await db.all('SELECT text FROM engine_posts WHERE posted_at >= ?', postsSince);
  const now = Date.now();

  const itemsByStory = new Map();
  const ids = stories.map((s) => Number(s.id));
  for (let i = 0; i < ids.length; i += 300) {
    const { sql, params } = inList(ids.slice(i, i + 300));
    const rows = await db.all(
      `SELECT i.*, s.weight, s.official, s.topic, s.kind FROM engine_news_items i
       JOIN engine_news_sources s ON s.id = i.source_id WHERE i.story_id IN (${sql})`,
      ...params
    );
    for (const r of rows) {
      const k = Number(r.story_id);
      if (!itemsByStory.has(k)) itemsByStory.set(k, []);
      itemsByStory.get(k).push(r);
    }
  }

  await db.tx(async (t) => {
    for (const st of stories) {
      const items = itemsByStory.get(Number(st.id)) || [];
      if (items.length === 0) continue;
      let heat = 0;
      let officialFresh = false;
      for (const it of items) {
        const ts = new Date(it.published_at || it.fetched_at).getTime();
        const ageH = Math.max(0, (now - Math.min(ts, now)) / 3_600_000);
        heat += Number(it.weight) * Math.pow(0.5, ageH / HALF_LIFE_H) * (1 + Math.log1p(Math.max(0, Number(it.native_score) || 0)) / 4);
        if (Number(it.official) && Number(it.weight) >= MAJOR_OFFICIAL_WEIGHT && ageH <= 6) officialFresh = true;
      }
      // Distinct outlets: each Google News publisher counts as its own outlet.
      const outlets = new Set(items.map((i) => (i.kind === 'gnews' ? `g:${splitPublisher(i.title).publisher || i.id}` : `s:${i.source_id}`))).size;
      heat *= Math.sqrt(outlets);
      // A major official statement (e.g. the Fed) is news on its own for its first 6 hours.
      if (officialFresh) heat = Math.max(heat, HOT_HEAT) + 1;
      const lead = [...items].sort((a, b) => Number(b.official) - Number(a.official) || Number(b.weight) - Number(a.weight) || Number(a.id) - Number(b.id))[0];
      const leadTitle = lead.kind === 'gnews' ? splitPublisher(lead.title).title : lead.title;
      const keywords = parseJson(st.keywords, []);
      const top = keywords.slice(0, 6);
      const xLocal = top.length >= 2 ? recentPosts.filter((p) => keywordHits(p.text, top) >= 2).length : 0;
      const topics = storyTopics(`${leadTitle} ${keywords.join(' ')}`, lead.topic);
      await t.run(
        `UPDATE engine_news_stories SET heat = ?, items = ?, sources = ?, official = ?, title = ?, topics = ?, x_posts_local = ? WHERE id = ?`,
        Number(heat.toFixed(3)),
        items.length,
        outlets,
        items.some((i) => Number(i.official)) ? 1 : 0,
        leadTitle,
        JSON.stringify(topics),
        xLocal,
        st.id
      );
    }
  });
  return stories.length;
}

/**
 * One small X search per hot story (top 3 keywords, 10 posts), at most once an hour
 * per story and a few stories per run, paid from the discovery budget. Found posts
 * are stored and scored like any other post.
 */
export async function crossCheckX({ limit = 3, storyId = null, userId = null } = {}, rootDir = process.cwd()) {
  const token = cleanEnvToken(loadEnvFile(rootDir).X_API_BEARER_TOKEN);
  if (!token) return { checked: 0, reason: 'no X_API_BEARER_TOKEN in .env' };
  const db = await getDb(rootDir);
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  const stories = storyId
    ? await db.all('SELECT * FROM engine_news_stories WHERE id = ?', Number(storyId))
    : await db.all(
        `SELECT * FROM engine_news_stories WHERE heat >= ? AND dismissed = 0 AND (x_checked_at IS NULL OR x_checked_at < ?)
         ORDER BY official DESC, heat DESC LIMIT ?`,
        HOT_HEAT,
        hourAgo,
        limit
      );
  let checked = 0;
  let found = 0;
  for (const st of stories) {
    const kws = parseJson(st.keywords, []).filter((k) => /^[a-z0-9$#]/.test(k)).slice(0, 3);
    if (kws.length < 2) continue;
    if ((await allowance('discovery', 10, rootDir)) < 10) break;
    const query = `${kws.map((k) => (/[^a-z0-9]/.test(k) ? `"${k}"` : k)).join(' ')} -is:retweet -is:reply lang:en`;
    const res = await gatewaySearch({ key: `news:${st.id}`, bearerToken: token, query, maxResults: 10,
      sortOrder: 'relevancy', category: 'discovery', note: `news cross-check - ${st.title.slice(0, 60)}`, userId }, rootDir);
    if (res.cached) continue;
    const mapped = mapTweets({
      tweets: res.tweets,
      users: res.users,
      source: 'Keyword Search',
      priority: Number(st.official) ? 'High' : 'Normal',
      topic: 'All',
      existingSet: new Set(),
      now: Date.now(),
      applyFilters: false,
    }).map((p) => Object.assign(p, { why: `Matches news: ${st.title.slice(0, 120)}` }));
    if (mapped.length) await upsertFetchedPosts(mapped, rootDir);
    await db.run('UPDATE engine_news_stories SET x_checked_at = ?, x_found = ? WHERE id = ?', nowIso(), res.tweets.length, st.id);
    checked += 1;
    found += res.tweets.length;
  }
  return { checked, found };
}

/** Stories for the app, hottest first, with their items. */
export async function listStories({ hours = 48, limit = 60 } = {}, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const since = new Date(Date.now() - hours * 3_600_000).toISOString();
  const stories = await db.all('SELECT * FROM engine_news_stories WHERE last_seen_at >= ? AND dismissed = 0 ORDER BY heat DESC LIMIT ?', since, limit);
  if (stories.length === 0) return [];
  const { sql, params } = inList(stories.map((s) => Number(s.id)));
  const items = await db.all(
    `SELECT i.story_id, i.title, i.url, i.published_at, i.fetched_at, i.native_score, s.name AS source, s.official
     FROM engine_news_items i JOIN engine_news_sources s ON s.id = i.source_id WHERE i.story_id IN (${sql})
     ORDER BY s.official DESC, i.id`,
    ...params
  );
  const byStory = new Map();
  for (const i of items) {
    const k = Number(i.story_id);
    if (!byStory.has(k)) byStory.set(k, []);
    if (byStory.get(k).length < 8) {
      byStory.get(k).push({ title: i.title, url: i.url, publishedAt: i.published_at || i.fetched_at, score: i.native_score === null ? null : Number(i.native_score), source: i.source, official: Boolean(Number(i.official)) });
    }
  }
  const mapped = stories.map((s) => ({
    id: Number(s.id),
    title: s.title,
    keywords: parseJson(s.keywords, []),
    topics: parseJson(s.topics, []),
    firstSeenAt: s.first_seen_at,
    lastSeenAt: s.last_seen_at,
    items: byStory.get(Number(s.id)) || [],
    itemCount: Number(s.items),
    sourceCount: Number(s.sources),
    official: Boolean(Number(s.official)),
    heat: Number(s.heat),
    hot: Number(s.heat) >= HOT_HEAT,
    xPostsLocal: Number(s.x_posts_local),
    xCheckedAt: s.x_checked_at,
    xFound: s.x_found === null ? null : Number(s.x_found),
  }));

  const deduped = new Map();
  for (const s of mapped) {
    const key = String(s.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() || String(s.id);
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, s);
      continue;
    }
    if (s.items.length > existing.items.length || (s.items.length === existing.items.length && s.heat > existing.heat)) {
      deduped.set(key, s);
    }
  }
  return Array.from(deduped.values());
}

export async function dismissStory(id, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  await db.run('UPDATE engine_news_stories SET dismissed = 1 WHERE id = ?', Number(id));
}
