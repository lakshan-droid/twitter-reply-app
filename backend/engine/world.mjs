// World Feed: public posts from everywhere except X, so the team can be early there too.
//
// Free sources: Hacker News, Bluesky, YouTube and Product Hunt directly; LinkedIn, Quora, TikTok and
// Instagram posts through Google News search; news sites from the engine's own news list.
// Reddit closed its free feeds, so it is read through treg.to (TREG_TOKEN): treg's free daily reads
// first, then paid ones up to `redditDailyBudgetUsd`.
import { heyOpenThemesFor } from '../heyopen.mjs';
import { loadEnvFile } from '../xApi.mjs';
import { getDb, getState, parseJson } from './db.mjs';
import { topicWarnings } from './criteria.mjs';
import { tokenize } from './news/text.mjs';
import { googleNewsUrl, parseFeed, politeFetch, stripTags } from './news/fetchers.mjs';
import { getSettings } from './settings.mjs';
import { describePost, toWork } from './work.mjs';

const HOUR = 3_600_000;
const KEEP_MS = 14 * 24 * HOUR;
const FREE_REDDIT_READS = 190;
const REDDIT_READ_USD = 0.002; // the most one read may cost
const YOUTUBE = [
  ['OpenAI', 'UCXZCJLdBC09xxGZ6gcdrc6A'], ['Anthropic', 'UCrDwWp7EBBv4NwvScIpBDOA'], ['Two Minute Papers', 'UCbfYPyITQ-7l4upoX8nvctg'],
  ['Fireship', 'UCsBjURrPoezykLs9EqgamOA'], ['Matt Wolfe', 'UChpleBmo18P08aKCIgti38g'], ['AI Explained', 'UCNJ1Ymd5yFuUPtn21xtRbbw'],
];
/** Sites read through Google News: [platform, site filter, how far back, what Google adds to the title]. */
const SEARCHED = [
  ['linkedin', 'site:linkedin.com/posts', '1d', /\s+[-|]\s+LinkedIn$/i], ['quora', 'site:quora.com', '7d', /\s*-\s+Quora$/i],
  ['tiktok', 'site:tiktok.com', '2d', /\s+-\s+TikTok$/i], ['instagram', 'site:instagram.com', '2d', /\s+-\s+Instagram$/i],
];
export const WORLD_PLATFORMS = ['reddit', 'linkedin', 'quora', 'hackernews', 'bluesky', 'youtube', 'tiktok', 'instagram', 'producthunt', 'news'];

const AI = /\b(ai|a\.i\.|llms?|gpt|chatgpt|openai|anthropic|claude|gemini|deepseek|qwen|mistral|copilot|machine learning|agents?)\b/i;
const UNWANTED = /onlyfans|fansly|link in bio|\bnsfw\b|\bporn|airdrop|giveaway/i;
/** Likes plus comments per hour from which a post counts as taking off. */
const RISING = { reddit: 40, hackernews: 15, bluesky: 15 };

const iso = (value) => { const ms = Date.parse(value || ''); return Number.isFinite(ms) ? ms : null; };
const httpUrl = (value) => (typeof value === 'string' && /^https?:\/\//i.test(value) && value.length <= 1000 ? value : null);
const json = async (url) => JSON.parse((await politeFetch(url, { accept: 'application/json' })).text || '{}');
const quoted = (words) => words.map((w) => (/\s/.test(w) ? `"${w}"` : w)).join(' OR ');

// ---------------------------------------------------------------- readers

async function readReddit(subreddit, { rootDir, settings, now }) {
  const env = loadEnvFile(rootDir);
  const token = env.TREG_TOKEN;
  if (!token) throw new Error('Not connected');
  const db = await getDb(rootDir);
  const day = new Date(now).toISOString().slice(0, 10);
  await db.run('INSERT INTO engine_world_spend (day) VALUES (?) ON CONFLICT (day) DO NOTHING', day);
  const cents = (usd) => Math.round(usd * 100_000);
  // Counted before the read, in one step, so parallel readers cannot pass the cap together.
  const take = async (sql, ...params) => Number((await db.run(sql, ...params)).changes) === 1;
  const read = async (free) => fetch(`https://treg.to/call/treg.reddit.subreddit.posts${free ? ':free' : ''}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Treg-Token': token, 'X-Treg-Route-Max-Cost': String(REDDIT_READ_USD), ...(env.TREG_ORG ? { 'X-Treg-Org': env.TREG_ORG } : {}) },
    body: JSON.stringify({ subreddit }),
    signal: AbortSignal.timeout(25_000),
  });
  let res = null;
  if (await take('UPDATE engine_world_spend SET free_reads = free_reads + 1 WHERE day = ? AND free_reads < ?', day, FREE_REDDIT_READS)) {
    res = await read(true);
    if (res.status === 402 || res.status === 429) {
      await db.run('UPDATE engine_world_spend SET free_reads = ? WHERE day = ?', FREE_REDDIT_READS, day);
      res = null;
    }
  }
  if (!res) {
    const cost = cents(REDDIT_READ_USD);
    if (!(await take('UPDATE engine_world_spend SET paid = paid + ? WHERE day = ? AND paid + ? <= ?', cost, day, cost, cents(settings.redditDailyBudgetUsd)))) {
      throw new Error("Today's Reddit limit is used up; it starts again at midnight UTC");
    }
    res = await read(false);
  }
  if (res.status === 401 || res.status === 403) throw new Error('treg did not accept TREG_TOKEN');
  if (res.status === 402) throw new Error('The treg balance is empty');
  if (!res.ok) throw new Error(`treg answered HTTP ${res.status}`);
  const posts = (await res.json())?.output?.posts;
  return (Array.isArray(posts) ? posts : []).map((p) => ({
    platform: 'reddit', guid: String(p.id || ''), title: String(p.title || ''), body: String(p.text || ''), url: p.url,
    author: p.author ? `u/${p.author}` : '', community: `r/${p.subreddit || subreddit}`, likes: p.score, comments: p.comments, at: iso(p.created),
  }));
}

async function readHackerNews() {
  const [front, fresh] = await Promise.all([
    json('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=40'),
    json('https://hn.algolia.com/api/v1/search_by_date?tags=story&query=AI&hitsPerPage=40'),
  ]);
  return [...(front.hits || []), ...(fresh.hits || [])].filter((h) => AI.test(h.title || '') || heyOpenThemesFor(h.title).length).map((h) => ({
    platform: 'hackernews', guid: String(h.objectID), title: h.title || '', body: stripTags(h.story_text || ''), url: `https://news.ycombinator.com/item?id=${h.objectID}`,
    author: h.author || '', community: 'Hacker News', likes: h.points, comments: h.num_comments, at: iso(h.created_at),
  }));
}

/** How many followers the authors have (free), so a post can be judged for its size. Without an answer the posts still count. */
async function withFollowers(items) {
  const actors = [...new Set(items.map((i) => i.guid.split('/')[2]).filter((d) => /^did:[\w:.%-]+$/.test(d || '')))].slice(0, 25);
  if (!actors.length) return items;
  try {
    const { profiles = [] } = await json(`https://api.bsky.app/xrpc/app.bsky.actor.getProfiles?${actors.map((a) => `actors=${encodeURIComponent(a)}`).join('&')}`);
    const by = new Map(profiles.map((p) => [p.did, p.followersCount]));
    return items.map((i) => ({ ...i, followers: by.get(i.guid.split('/')[2]) }));
  } catch {
    return items;
  }
}

async function readBluesky(keyword, { now }) {
  const since = encodeURIComponent(new Date(now - 24 * HOUR).toISOString());
  const data = await json(`https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(keyword)}&sort=top&lang=en&limit=25&since=${since}`);
  return withFollowers((data.posts || []).filter((p) => !(p.labels || []).length && !p.record?.reply).map((p) => ({
    platform: 'bluesky', guid: p.uri, title: p.record?.text || '', body: '', url: `https://bsky.app/profile/${p.author?.handle}/post/${String(p.uri).split('/').pop()}`,
    author: p.author?.displayName || p.author?.handle || '', community: `@${p.author?.handle || ''}`, likes: p.likeCount, comments: p.replyCount, at: iso(p.record?.createdAt),
  })));
}

/** What Bluesky is busy with, without politics: films, games, sport, running jokes. Each one is shown by its strongest post. */
async function readBlueskyTrends(_arg, { rootDir }) {
  const db = await getDb(rootDir);
  const { trends = [] } = await json('https://api.bsky.app/xrpc/app.bsky.unspecced.getTrends?limit=25');
  const wanted = trends.filter((t) => t.category && !['politics', 'other'].includes(t.category) && /^\/profile\/did:[\w:.]+\/feed\/[\w-]+$/.test(t.link || '') && !topicWarnings(`${t.displayName} ${t.description}`).length).slice(0, 12);
  const found = await Promise.allSettled(wanted.map(async (t) => {
    const [, , did, , id] = t.link.split('/');
    const { feed = [] } = await json(`https://api.bsky.app/xrpc/app.bsky.feed.getFeed?limit=30&feed=${encodeURIComponent(`at://${did}/app.bsky.feed.generator/${id}`)}`);
    const posts = feed.map((f) => f.post).filter((p) => p?.uri && !(p.labels || []).length && !p.record?.reply && (p.record?.text || '').trim().length >= 15 && !topicWarnings(p.record.text).length);
    const community = `Trending: ${t.displayName}`.slice(0, 120);
    // Stay with the post we already follow, so its numbers can be compared.
    const old = await db.get("SELECT guid FROM engine_world_items WHERE platform = 'bluesky' AND community = ? ORDER BY id DESC LIMIT 1", community);
    const words = tokenize(t.displayName);
    // Likes count most for posts that are really about the trend. A post hardly anyone liked proves nothing.
    const strength = (p) => { const has = new Set(tokenize(p.record.text)); return p.likeCount * (0.05 + words.filter((w) => has.has(w)).length / Math.max(1, words.length)); };
    const liked = posts.filter((p) => p.likeCount >= 50);
    const post = liked.find((p) => p.uri === old?.guid) || liked.sort((a, b) => strength(b) - strength(a))[0];
    if (!post) return null;
    return { platform: 'bluesky', guid: post.uri, title: post.record.text, body: `(Trending on Bluesky: ${t.displayName}. ${t.description || ''} ${Number(t.postCount) || 0} posts.)`,
      url: `https://bsky.app/profile/${post.author?.handle}/post/${String(post.uri).split('/').pop()}`, author: post.author?.displayName || post.author?.handle || '', community, likes: post.likeCount, comments: post.replyCount, at: iso(post.record.createdAt) };
  }));
  if (wanted.length && found.every((r) => r.status === 'rejected')) throw found[0].reason;
  return withFollowers(found.map((r) => r.value).filter(Boolean));
}

async function readYoutube([name, id]) {
  const feed = await politeFetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`);
  return parseFeed(feed.text || '').map((v) => ({ platform: 'youtube', guid: v.guid, title: v.title, body: '', url: v.url, author: name, community: 'YouTube', at: iso(v.published) }));
}

async function readProductHunt() {
  const feed = await politeFetch('https://www.producthunt.com/feed');
  return parseFeed(feed.text || '').map((p) => ({ ...p, summary: p.summary.replace(/\s*Discussion\s*\|\s*Link\s*$/, '') })).filter((p) => AI.test(`${p.title} ${p.summary}`))
    .map((p) => ({ platform: 'producthunt', guid: p.guid, title: p.title, body: p.summary, url: p.url, author: '', community: 'Product Hunt', at: iso(p.published) }));
}

async function readSearched([platform, site, window, suffix], { settings }) {
  const feed = await politeFetch(googleNewsUrl(`${site} (${quoted(settings.worldKeywords)}) when:${window}`));
  const name = { linkedin: 'LinkedIn', quora: 'Quora', tiktok: 'TikTok', instagram: 'Instagram' }[platform];
  return parseFeed(feed.text || '').map((p) => ({ platform, guid: p.guid, title: p.title.replace(suffix, '').trim(), body: '', url: p.url, author: '', community: name, at: iso(p.published) }))
    .filter((p) => p.title.length >= 20);
}

/** News sites are already read by the engine's news list; show those articles here too. */
async function readNews(_arg, { rootDir, now }) {
  const db = await getDb(rootDir);
  const rows = await db.all(
    `SELECT i.id, i.title, i.summary, i.url, i.published_at, i.fetched_at, s.name, s.kind FROM engine_news_items i JOIN engine_news_sources s ON s.id = i.source_id
     WHERE i.silent = 0 AND s.kind <> 'hn' AND i.fetched_at >= ? ORDER BY i.id DESC LIMIT 400`, new Date(now - 48 * HOUR).toISOString()
  );
  return rows.map((r) => {
    const cut = r.kind === 'gnews' ? r.title.lastIndexOf(' - ') : -1;
    return { platform: 'news', guid: r.url || `news-${r.id}`, title: cut > 0 ? r.title.slice(0, cut) : r.title, body: r.kind === 'gnews' ? '' : r.summary, url: r.url,
      author: '', community: cut > 0 ? r.title.slice(cut + 3) : r.name.split(' – ')[0], at: iso(r.published_at) ?? iso(r.fetched_at) };
  });
}

function sourcesFor(settings) {
  const subs = settings.worldSubreddits;
  const readsPerDay = FREE_REDDIT_READS + Math.floor(settings.redditDailyBudgetUsd / REDDIT_READ_USD);
  return [
    ...(settings.redditEnabled ? subs.map((s) => ({ id: `reddit:${s.toLowerCase()}`, platform: 'reddit', everyMin: Math.max(5, Math.ceil((1440 * subs.length) / readsPerDay)), read: readReddit, arg: s })) : []),
    { id: 'hackernews', platform: 'hackernews', everyMin: 5, read: (_a, c) => readHackerNews(c) },
    ...settings.worldKeywords.map((k) => ({ id: `bluesky:${k.toLowerCase()}`, platform: 'bluesky', everyMin: 10, read: readBluesky, arg: k })),
    { id: 'bluesky-trends', platform: 'bluesky', everyMin: 20, read: readBlueskyTrends },
    ...YOUTUBE.map((c) => ({ id: `youtube:${c[1]}`, platform: 'youtube', everyMin: 20, read: readYoutube, arg: c })),
    { id: 'producthunt', platform: 'producthunt', everyMin: 30, read: readProductHunt },
    ...SEARCHED.map((s) => ({ id: s[0], platform: s[0], everyMin: 15, read: readSearched, arg: s })),
    { id: 'news', platform: 'news', everyMin: 2, read: readNews },
  ];
}

// ---------------------------------------------------------------- collecting

const count = (value) => Math.max(0, Math.round(Number(value) || 0));

async function save(db, items, now) {
  let added = 0;
  await db.tx(async (t) => {
    for (const it of items) {
      const url = httpUrl(it.url);
      const title = String(it.title || '').replace(/\s+\n/g, '\n').trim().slice(0, 1000);
      const at = it.at && it.at <= now + HOUR ? it.at : now;
      if (!url || !title || !it.guid || now - at > KEEP_MS || UNWANTED.test(`${title} ${it.body}`)) continue;
      const old = await t.get('SELECT id, checks FROM engine_world_items WHERE platform = ? AND guid = ?', it.platform, String(it.guid).slice(0, 700));
      if (old) {
        if (it.likes !== undefined) {
          // One reading an hour is enough to see whether it still speeds up. The newest one always counts.
          const past = parseJson(old.checks, []);
          if (past.length > 1 && now - past[past.length - 2][0] < HOUR) past.pop();
          await t.run('UPDATE engine_world_items SET likes = ?, comments = ?, author_followers = COALESCE(?, author_followers), checks = ? WHERE id = ?', count(it.likes), count(it.comments), Number.isFinite(it.followers) ? it.followers : null, JSON.stringify([...past, [now, count(it.likes) + 2 * count(it.comments)]].slice(-50)), old.id);
        }
        continue;
      }
      const res = await t.run(
        `INSERT INTO engine_world_items (platform, guid, work_key, url, title, body, author, community, likes, comments, topics, about_ai, at_ms, seen_ms, checks, author_followers)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (platform, guid) DO NOTHING`,
        it.platform, String(it.guid).slice(0, 700), describePost({ tweetUrl: url }).key, url, title, String(it.body || '').trim().slice(0, 1500), String(it.author || '').slice(0, 120), String(it.community || '').slice(0, 120),
        it.likes === undefined ? null : count(it.likes), it.comments === undefined ? null : count(it.comments),
        JSON.stringify(heyOpenThemesFor(`${title} ${it.body}`).map((x) => x.replace('Hey Open: ', ''))), AI.test(`${title} ${it.body}`) ? 1 : 0, at, now,
        JSON.stringify(it.likes === undefined ? [] : [[now, count(it.likes) + 2 * count(it.comments)]]), Number.isFinite(it.followers) ? it.followers : null
      );
      added += Number(res.changes) || 0;
    }
  });
  return added;
}

/** Read every source that is due. Safe to call from the worker and from any number of browsers: each source is taken by one caller. */
export async function refreshWorld(rootDir = process.cwd(), now = Date.now()) {
  const db = await getDb(rootDir);
  const settings = await getSettings(rootDir);
  const due = [];
  for (const s of sourcesFor(settings)) {
    await db.run('INSERT INTO engine_world_sources (id, next_ms) VALUES (?, 0) ON CONFLICT (id) DO NOTHING', s.id);
    const taken = await db.run('UPDATE engine_world_sources SET next_ms = ? WHERE id = ? AND next_ms <= ?', now + s.everyMin * 60_000, s.id, now);
    if (Number(taken.changes)) due.push(s);
  }
  let added = 0;
  const errors = [];
  for (let i = 0; i < due.length; i += 6) {
    const reads = await Promise.allSettled(due.slice(i, i + 6).map((s) => s.read(s.arg, { rootDir, settings, now })));
    for (const [j, r] of reads.entries()) {
      const s = due[i + j];
      if (r.status === 'fulfilled') {
        added += await save(db, r.value, now);
        await db.run('UPDATE engine_world_sources SET ok_ms = ?, error = NULL WHERE id = ?', now, s.id);
      } else {
        const message = String(r.reason?.message || r.reason).slice(0, 200);
        errors.push(`${s.id}: ${message}`);
        await db.run('UPDATE engine_world_sources SET error = ? WHERE id = ?', message, s.id);
      }
    }
  }
  if (due.length) await db.run('DELETE FROM engine_world_items WHERE at_ms < ?', now - KEEP_MS);
  return { read: due.length, added, errors };
}

/** For the browser's refresh: also reads the news sites when no worker is running to do it. */
export async function refreshWorldFromApp(rootDir = process.cwd()) {
  const beat = await getState(await getDb(rootDir), 'worker:heartbeat', null);
  if (!beat?.at || Date.now() - Date.parse(beat.at) > 90_000) {
    const { runNewsCycle } = await import('./news/cycle.mjs');
    const [, world] = await Promise.all([runNewsCycle(rootDir).catch((err) => console.warn('[world] news:', err?.message || err)), refreshWorld(rootDir)]);
    return world;
  }
  return refreshWorld(rootDir);
}

// ---------------------------------------------------------------- the feed

function rate(r, now) {
  const hours = Math.max(0.25, (now - Number(r.at_ms)) / HOUR);
  const reactions = Number(r.likes || 0) + 2 * Number(r.comments || 0);
  const fit = 1 + 0.5 * Math.min(2, r.themes.length) + (Number(r.about_ai) ? 0.4 : 0);
  return { score: ((1 + Math.log10(1 + reactions)) * fit) / (hours + 2) ** 0.8, rising: Boolean(RISING[r.platform]) && reactions / hours >= RISING[r.platform] };
}

/** `sort` is "top" (fresh, reacted to and on our topics) or "latest". */
export async function worldFeed({ platform, sort, search, offset, limit } = {}, rootDir = process.cwd(), now = Date.now()) {
  const db = await getDb(rootDir);
  const settings = await getSettings(rootDir);
  const one = WORLD_PLATFORMS.includes(platform) ? platform : null;
  const words = String(search || '').trim().toLowerCase().slice(0, 80);
  const where = ['at_ms >= ?'];
  const params = [now - (one || words ? 7 : 2) * 24 * HOUR];
  if (one) { where.push('platform = ?'); params.push(one); }
  if (!settings.redditEnabled) where.push("platform <> 'reddit'");
  if (words) { where.push("(LOWER(title) LIKE ? ESCAPE '!' OR LOWER(body) LIKE ? ESCAPE '!')"); const like = `%${words.replace(/[!%_]/g, '!$&')}%`; params.push(like, like); }
  let rows = (await db.all(`SELECT * FROM engine_world_items WHERE ${where.join(' AND ')} ORDER BY at_ms DESC, id DESC LIMIT 2000`, ...params))
    .map((r) => ({ ...r, themes: parseJson(r.topics, []) })).map((r) => ({ ...r, ...rate(r, now) }));
  if (sort !== 'latest') {
    rows.sort((a, b) => b.score - a.score || Number(b.id) - Number(a.id));
    if (!one) {
      // Mix the sites, so one busy site does not fill the page.
      const nth = {};
      for (const r of rows) { nth[r.platform] = (nth[r.platform] || 0) + 1; r.score *= 0.88 ** (nth[r.platform] - 1); }
      rows.sort((a, b) => b.score - a.score);
    }
  }
  const from = Math.max(0, Math.floor(Number(offset) || 0));
  const size = Math.min(200, Math.max(1, Number(limit) || 30));
  const page = rows.slice(from, from + size);
  const keys = page.map((r) => r.work_key);
  const work = keys.length ? await db.all(`SELECT * FROM engine_work WHERE post_key IN (${keys.map(() => '?').join(', ')})`, ...keys) : [];
  const state = new Map((await db.all('SELECT * FROM engine_world_sources')).map((s) => [s.id, s]));
  const sources = WORLD_PLATFORMS.map((p) => {
    const all = sourcesFor(settings).filter((s) => s.platform === p);
    const known = all.map((s) => state.get(s.id)).filter(Boolean);
    const last = Math.max(0, ...known.map((s) => Number(s.ok_ms) || 0));
    // One failing keyword or channel is not worth a warning while the others work.
    const failing = known.filter((s) => s.error);
    const off = p === 'reddit' && !settings.redditEnabled;
    const connect = p === 'reddit' && !off && !loadEnvFile(rootDir).TREG_TOKEN;
    return { platform: p, lastReadAt: last ? new Date(last).toISOString() : null, off, connect, error: !connect && known.length && failing.length === known.length ? failing[0].error : null };
  });
  const spend = await db.get('SELECT * FROM engine_world_spend WHERE day = ?', new Date(now).toISOString().slice(0, 10));
  return {
    items: page.map((r) => {
      const w = work.find((x) => x.post_key === r.work_key);
      return {
        id: Number(r.id), key: r.work_key, platform: r.platform, url: r.url, title: r.title, text: r.body, author: r.author, community: r.community,
        likes: r.likes === null ? null : Number(r.likes), comments: r.comments === null ? null : Number(r.comments), topics: r.themes, at: new Date(Number(r.at_ms)).toISOString(), rising: r.rising, work: w ? toWork(w) : null,
      };
    }),
    more: rows.length > from + size,
    sources,
    follows: { subreddits: settings.worldSubreddits, keywords: settings.worldKeywords, redditEnabled: settings.redditEnabled, redditDailyBudgetUsd: settings.redditDailyBudgetUsd, redditSpentUsd: Number(spend?.paid || 0) / 100_000 },
  };
}
