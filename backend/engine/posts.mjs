// The engine's own post store.
//
// Every post the engine pays to read is stored once (keyed by its X id) with a
// snapshot of its numbers, so it is never paid for twice and the engine can learn
// from it. The team workflow (claims, drafts, approvals) stays in the app; the
// engine adds an *overlay* to each post: viral chance and reasons, the real outcome,
// Claude's reply suggestions, starred/watchlist info and fresh numbers.
import { cleanMedia } from '../media.mjs';
import { getDb, inList, nowIso, parseJson } from './db.mjs';
import { beatsItsSize } from './criteria.mjs';
import { formatTimeAgo, formatTimestampLabel, classifyCategories } from '../xApi.mjs';
import { contentFeatures } from './learning/features.mjs';
import { heyOpenRelevance, heyOpenThemesFor } from '../heyopen.mjs';
import { replyChance, replyContext } from './opportunity.mjs';
import { scorePosts } from './learning/scoring.mjs';
import { accountsByHandle } from './watchlists.mjs';

const AVATAR_TONES = ['coral', 'slate', 'emerald', 'indigo'];

function initialsOf(name) {
  return (
    String(name || '')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => Array.from(w)[0] || '')
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'X'
  );
}

/** The id the app uses for a post (last 9 digits of the X id, like the app's own mapping). */
export function appIdFor(xPostId) {
  return Number(String(xPostId).slice(-9)) || 0;
}

/** Engine fields the app layers onto its post (same X id). */
function overlayFields(r) {
  return {
    viralChance: r.viral_score ?? null,
    agentPriority: Number(r.agent_priority ?? 0),
    agentWhy: r.agent_why || '',
    score: r.viral_score === null || r.viral_score === undefined ? undefined : Math.round(r.viral_score * 100),
    scoreReasons: parseJson(r.score_reasons, []),
    scoredAt: r.score_at || null,
    firstAlertAt: r.first_alert_at || null,
    isViral: r.is_viral === null || r.is_viral === undefined ? null : Boolean(Number(r.is_viral)),
    viralReason: r.viral_reason || null,
    hook: r.hook || null,
    format: r.format || null,
    starred: Boolean(Number(r.account_starred || 0)),
    watchlistName: r.watchlist_name || null,
    // Left out when unknown, so it never hides pictures the app already has.
    ...(r.media ? { media: parseJson(r.media, []) } : {}),
    ...(r.media_about ? { mediaAbout: r.media_about } : {}),
    aiSuggestions: parseJson(r.ai_suggestions, []),
    aiStyles: parseJson(r.ai_styles, []),
    aiGeneratedAt: r.ai_generated_at || null,
    aiModel: r.ai_model || null,
    aiAccount: r.ai_account || null,
    aiAccountWhy: r.ai_account_why || null,
    aiStatus: r.ai_requested_at && !r.ai_generated_at && r.ai_status !== 'error' ? 'working' : r.ai_status || null,
    aiError: r.ai_error || null,
    likes: Number(r.likes),
    reposts: Number(r.reposts),
    replies: Number(r.replies),
    views: Number(r.views),
  };
}

/** A full post in the app's TweetPost shape (for posts the app does not have yet). */
export function toTweetPost(r) {
  const postedMs = new Date(r.posted_at).getTime();
  const ageMin = Math.max(1, Math.round((Date.now() - postedMs) / 60000));
  const starred = Boolean(Number(r.account_starred || 0));
  const cats = parseJson(r.categories, []);
  const id = appIdFor(r.x_post_id);
  const heyOpenThemes = heyOpenThemesFor(r.text, r.author_handle);
  return {
    id,
    xPostId: r.x_post_id,
    authorName: r.author_name,
    handle: r.author_handle,
    initials: initialsOf(r.author_name),
    avatarTone: starred || r.priority === 'High' ? 'coral' : AVATAR_TONES[id % AVATAR_TONES.length],
    categories: cats,
    source: r.source === 'Keyword Search' ? 'Keyword Search' : 'Watchlist',
    priority: starred || r.priority === 'High' ? 'High' : 'Normal',
    text: r.text,
    tweetUrl: r.tweet_url,
    timeAgo: formatTimeAgo(ageMin),
    timestampLabel: formatTimestampLabel(new Date(postedMs)),
    postedAt: r.posted_at,
    momentum: Math.max(1, Math.round(Number(r.views) / ageMin)),
    ageMin,
    why: r.why || `Found by the engine${r.watchlist_name ? ` (${r.watchlist_name})` : ''}.`,
    status: 'New',
    ownerId: null,
    eligibleForApi: true,
    replyAccount: '@company_official',
    lockUntil: 0,
    heyOpenThemes,
    heyOpenScore: heyOpenRelevance(heyOpenThemes),
    ...overlayFields(r),
  };
}

const POST_SELECT = `
  SELECT p.*, a.starred AS account_starred, a.median_views AS account_median_views, w.name AS watchlist_name
  FROM engine_posts p
  LEFT JOIN engine_accounts a ON a.id = p.account_id
  LEFT JOIN engine_watchlists w ON w.id = a.watchlist_id`;

export async function getPostRow(id, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  return db.get(`${POST_SELECT} WHERE p.id = ?`, Number(id));
}

export async function getPostRowByX(xPostId, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  return db.get(`${POST_SELECT} WHERE p.x_post_id = ?`, String(xPostId));
}

/**
 * Overlay for the app: engine data for recent posts, keyed by X id.
 * `newPosts` are engine posts worth showing that the app may not have yet:
 * from watched accounts, likely to go viral, or already popular.
 */
export async function listOverlay({ hours = 48, threshold = 0.3 } = {}, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const since = new Date(Date.now() - hours * 3_600_000).toISOString();
  const rows = await db.all(`${POST_SELECT} WHERE p.posted_at >= ? ORDER BY p.posted_at DESC LIMIT 600`, since);
  const overlay = {};
  // Kept apart from the posts: it changes by the minute, and the app saves posts whenever they change.
  const replyChances = {};
  const context = await replyContext(rootDir);
  const newPosts = [];
  for (const r of rows) {
    overlay[r.x_post_id] = overlayFields(r);
    const chance = replyChance(r, context);
    if (chance) replyChances[r.x_post_id] = chance;
    const worthShowing =
      r.account_id || (r.viral_score ?? 0) >= threshold || Number(r.views) >= 3000 || beatsItsSize({ views: Number(r.views), likes: Number(r.likes), followers: Number(r.author_followers) }) || parseJson(r.ai_suggestions, []).length > 0 ||
      // On-theme Hey Open posts with early traction: worth seeing before they reach 3K views.
      ((Number(r.likes) >= 10 || Number(r.views) >= 1000) && heyOpenThemesFor(r.text, r.author_handle).length > 0);
    if (worthShowing && newPosts.length < 200) newPosts.push(toTweetPost(r));
  }
  return { overlay, newPosts, replyChances };
}

/**
 * Store posts from an X read (in the shape mapTweets produces). New posts are
 * inserted, known posts get fresh numbers, every call adds a snapshot, and all
 * touched posts are re-scored. Returns { ids, inserted, scored }.
 */
export async function upsertFetchedPosts(mapped, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const accounts = await accountsByHandle(rootDir);
  const now = nowIso();
  const ids = [];
  let inserted = 0;
  const list = (mapped || []).filter((m) => m?.xPostId && /^\d+$/.test(String(m.xPostId)));
  if (list.length === 0) return { ids, inserted, scored: [] };

  const { sql, params } = inList(list.map((m) => String(m.xPostId)));
  const known = new Map(
    (await db.all(`SELECT id, x_post_id FROM engine_posts WHERE x_post_id IN (${sql})`, ...params)).map((r) => [r.x_post_id, Number(r.id)])
  );

  await db.tx(async (t) => {
    for (const m of list) {
      const handle = String(m.handle || '').replace(/^@/, '');
      const account = accounts.get(handle.toLowerCase()) || null;
      const postedAt = m.postedAt || now;
      const ageMin = Math.max(0, (Date.now() - new Date(postedAt).getTime()) / 60000);
      let postId = known.get(String(m.xPostId));
      const pictures = cleanMedia(m.media);

      if (postId) {
        await t.run(
          `UPDATE engine_posts SET likes = ?, reposts = ?, replies = ?, views = ?, quotes = ?, bookmarks = ?, metrics_at = ?,
             account_id = COALESCE(account_id, ?), author_followers = COALESCE(?, author_followers), author_kind = COALESCE(?, author_kind), media = COALESCE(?, media), updated_at = ?
           WHERE id = ?`,
          m.likes || 0,
          m.reposts || 0,
          m.replies || 0,
          m.views || 0,
          m.quotes || 0,
          m.bookmarks || 0,
          now,
          account?.id ?? null,
          m.authorFollowers ?? null,
          m.authorKind || null,
          pictures.length ? JSON.stringify(pictures) : null,
          now,
          postId
        );
      } else {
        const source = account && account.source !== 'discovered' ? 'Watchlist' : m.source || 'Keyword Search';
        const priority = account?.starred || source === 'Watchlist' ? 'High' : m.priority || 'Normal';
        const cf = contentFeatures(m);
        const categories = Array.isArray(m.categories) && m.categories.length ? m.categories : classifyCategories(m.text || '', 'All');
        const row = await t.get(
          `INSERT INTO engine_posts (x_post_id, account_id, author_handle, author_name, author_followers, text, tweet_url, source,
             priority, categories, posted_at, likes, reposts, replies, views, quotes, bookmarks, metrics_at, why,
             format, hook, text_len, has_link, hashtags, cashtags, media, author_kind)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (x_post_id) DO UPDATE SET metrics_at = excluded.metrics_at
           RETURNING id`,
          String(m.xPostId),
          account?.id ?? null,
          `@${handle}`,
          m.authorName || handle,
          m.authorFollowers ?? null,
          m.text || '',
          m.tweetUrl || `https://x.com/${handle}/status/${m.xPostId}`,
          source,
          priority,
          JSON.stringify(categories),
          postedAt,
          m.likes || 0,
          m.reposts || 0,
          m.replies || 0,
          m.views || 0,
          m.quotes || 0,
          m.bookmarks || 0,
          now,
          m.why || '',
          cf.format,
          cf.hook,
          cf.textLen,
          cf.hasLink,
          cf.hashtags,
          cf.cashtags,
          pictures.length ? JSON.stringify(pictures) : null,
          m.authorKind || null
        );
        postId = Number(row.id);
        known.set(String(m.xPostId), postId);
        inserted += 1;
        if (account) {
          await t.run(
            `UPDATE engine_accounts SET posts_seen = posts_seen + 1,
               last_post_at = CASE WHEN last_post_at IS NULL OR last_post_at < ? THEN ? ELSE last_post_at END, updated_at = ?
             WHERE id = ?`,
            postedAt,
            postedAt,
            now,
            account.id
          );
        }
      }

      await t.run(
        `INSERT INTO engine_snapshots (post_id, age_min, likes, reposts, replies, quotes, bookmarks, views)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        postId,
        Number(ageMin.toFixed(2)),
        m.likes || 0,
        m.reposts || 0,
        m.replies || 0,
        m.quotes || 0,
        m.bookmarks || 0,
        m.views || 0
      );
      // Access raw directly: mapped posts keep it out of browser JSON responses.
      if (m.raw) {
        await t.run('UPDATE engine_posts SET raw = ? WHERE id = ?',
          JSON.stringify({ ...m.raw, fetchedAt: now }), postId);
      }
      ids.push(postId);
    }
  });

  // Every new look at a post updates its viral chance.
  const scored = await scorePosts(ids, rootDir);
  return { ids, inserted, scored };
}

/**
 * Make sure the engine knows a post the app found on its own (e.g. a pasted link or
 * the app's topic fetch), so it can be scored and get Claude suggestions.
 */
export async function ensurePostFromApp(p, rootDir = process.cwd()) {
  const x = String(p?.xPostId || '').trim() || String(p?.tweetUrl || '').match(/status\/(\d+)/)?.[1] || '';
  if (!/^\d+$/.test(x)) {
    const err = new Error('This post has no X id, so the engine cannot track it.');
    err.status = 400;
    throw err;
  }
  const existing = await getPostRowByX(x, rootDir);
  if (existing) return existing;
  const postedAt =
    p.postedAt || new Date(Date.now() - Math.max(1, Number(p.ageMin) || 60) * 60000).toISOString();
  await upsertFetchedPosts(
    [
      {
        xPostId: x,
        handle: p.handle || '@unknown',
        authorName: p.authorName || p.handle || 'unknown',
        text: String(p.text || ''),
        tweetUrl: p.tweetUrl,
        likes: Number(p.likes) || 0,
        reposts: Number(p.reposts) || 0,
        replies: Number(p.replies) || 0,
        views: Number(p.views) || 0,
        postedAt,
        categories: Array.isArray(p.categories) ? p.categories : [],
        source: p.source === 'Watchlist' ? 'Watchlist' : 'Keyword Search',
        why: p.why || '',
        media: p.media,
      },
    ],
    rootDir
  );
  return getPostRowByX(x, rootDir);
}

export async function countPosts(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  return Number((await db.get('SELECT COUNT(*) AS n FROM engine_posts')).n);
}

export { overlayFields };
