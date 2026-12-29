// The account watcher: the worker's main X reader.
//
// Every 30 seconds it finds accounts that are due a check and asks X only for
// posts created since that group was last checked:
//   tier S (starred)   every 2 min   -> "starred" budget, never slowed down
//   tier A (watchlist) every 5 min   -> "watchlist" budget
//   tier B (watchlist) every 15 min  -> "watchlist" budget
//   tier C (discovered) hourly       -> "discovery" budget (top 30 only)
// Up to ~19 accounts share one search ("from:a OR from:b ..."). X bills per post
// returned, so a check that finds nothing new costs nothing.
import { gatewaySearch } from './xgateway.mjs';
import { allowance } from './budget.mjs';
import { getDb, getState, nowIso, setState } from './db.mjs';
import { upsertFetchedPosts } from './posts.mjs';
import { checkIntervalMin } from './watchlists.mjs';
import { cleanEnvToken, loadEnvFile, mapTweets } from '../xApi.mjs';

/** X's recent-search query limit on the smaller plans. */
const MAX_QUERY_LEN = 512;
const QUERY_SUFFIX = ' -is:retweet -is:reply';
/** Re-read a minute of overlap so posts that reach search late are not missed. */
const OVERLAP_MS = 60_000;
/** First check of a new account looks back this far. */
const FIRST_LOOKBACK_MS = 3 * 3_600_000;
/** Never look back further than this (older posts are too late to be early on). */
const MAX_LOOKBACK_MS = 6 * 3_600_000;
const MAX_PAGES = 3;
const DISCOVERED_LIMIT = 30;

const TIER_BUDGET = { S: 'starred', A: 'watchlist', B: 'watchlist', C: 'discovery' };
const TIER_ORDER = ['S', 'A', 'B', 'C'];

let warnedNoToken = false;

/** Accounts that should be checked now, highest priority first. */
export async function dueAccounts(rootDir = process.cwd(), now = Date.now()) {
  const db = await getDb(rootDir);
  const watched = await db.all(
    `SELECT a.* FROM engine_accounts a LEFT JOIN engine_watchlists w ON w.id = a.watchlist_id
     WHERE a.enabled = 1 AND a.source <> 'discovered'
       AND (a.starred = 1 OR w.enabled IS NULL OR w.enabled = 1)`
  );
  const discovered = await db.all(
    `SELECT * FROM engine_accounts WHERE enabled = 1 AND source = 'discovered'
     ORDER BY (viral_hits + 0.5) * 1.0 / (labeled_posts + 5) DESC LIMIT ?`,
    DISCOVERED_LIMIT
  );
  const date = new Date(now);
  return [...watched, ...discovered]
    .map((a) => ({ ...a, starred: Number(a.starred), tierNow: Number(a.starred) ? 'S' : a.source === 'discovered' ? 'C' : a.tier === 'A' ? 'A' : 'B' }))
    .filter((a) => {
      if (!a.last_checked_at) return true;
      return new Date(a.last_checked_at).getTime() + checkIntervalMin(a, date) * 60_000 <= now;
    })
    .sort((a, b) => TIER_ORDER.indexOf(a.tierNow) - TIER_ORDER.indexOf(b.tierNow));
}

/** Split accounts into searches that fit X's query length limit. */
export function buildGroups(accounts) {
  const groups = [];
  let current = [];
  let len = 2 + QUERY_SUFFIX.length;
  for (const a of accounts) {
    const part = `from:${a.handle}`;
    const add = part.length + (current.length ? 4 : 0); // " OR "
    if (current.length && len + add > MAX_QUERY_LEN) {
      groups.push(current);
      current = [];
      len = 2 + QUERY_SUFFIX.length;
    }
    current.push(a);
    len += part.length + (current.length > 1 ? 4 : 0);
  }
  if (current.length) groups.push(current);
  return groups;
}

function queryFor(group) {
  return `(${group.map((a) => `from:${a.handle}`).join(' OR ')})${QUERY_SUFFIX}`;
}

/** Start of the window to search: just before the group's oldest last check. */
function startTimeFor(group, now) {
  const times = group.map((a) => (a.last_checked_at ? new Date(a.last_checked_at).getTime() - OVERLAP_MS : now - FIRST_LOOKBACK_MS));
  return Math.max(Math.min(...times), now - MAX_LOOKBACK_MS);
}

async function pollGroup(group, tier, token, rootDir, maxReads) {
  const category = TIER_BUDGET[tier];
  const now = Date.now();
  const startTime = startTimeFor(group, now);
  const query = queryFor(group);
  let nextToken = null;
  let pages = 0;
  let reads = 0;
  const tweets = [];
  const users = [];

  do {
    const allowed = await allowance(category, Math.min(100, maxReads - reads), rootDir);
    if (allowed < 10) {
      if (pages === 0) return { skipped: 'budget', reads: 0, posts: 0 };
      break;
    }
    const res = await gatewaySearch({
      key: `watcher:${tier}:${group.map((a) => a.handle.toLowerCase()).sort().join(',')}`,
      category,
      note: `watcher tier ${tier} - ${group.length} account(s)`,
      bearerToken: token,
      query,
      maxResults: allowed,
      sortOrder: 'recency',
      startTime,
      nextToken,
    }, rootDir);
    if (res.cached) {
      if (pages === 0) return { skipped: 'cached', reads: 0, posts: 0 };
      break;
    }
    pages += 1;
    reads += res.tweets.length;
    tweets.push(...res.tweets);
    users.push(...res.users);
    nextToken = res.nextToken;
  } while (nextToken && pages < MAX_PAGES);

  const mapped = mapTweets({
    tweets,
    users,
    source: 'Watchlist',
    priority: tier === 'S' ? 'High' : 'Normal',
    topic: 'All',
    existingSet: new Set(),
    now,
    applyFilters: false,
  });
  const stored = mapped.length ? await upsertFetchedPosts(mapped, rootDir) : { inserted: 0, scored: [] };

  // Stamp every account in the group as checked, and remember what we learned about them.
  const db = await getDb(rootDir);
  const userByName = new Map(users.map((u) => [String(u.username).toLowerCase(), u]));
  const postsBy = new Map();
  const newestBy = new Map();
  for (const t of tweets) {
    const u = users.find((x) => x.id === t.author_id);
    const h = String(u?.username || '').toLowerCase();
    postsBy.set(h, (postsBy.get(h) || 0) + 1);
    if (!newestBy.has(h) || BigInt(t.id) > BigInt(newestBy.get(h))) newestBy.set(h, t.id);
  }
  const at = nowIso();
  await db.tx(async (t) => {
    for (const a of group) {
      const h = a.handle.toLowerCase();
      const u = userByName.get(h);
      // Use the X display name once we know it (seeded accounts start with the handle as name).
      const name = u?.name && a.name === a.handle ? u.name : a.name;
      await t.run(
        `UPDATE engine_accounts SET last_checked_at = ?, reads_spent = reads_spent + ?,
           since_id = COALESCE(?, since_id), x_user_id = COALESCE(?, x_user_id),
           followers = COALESCE(?, followers), name = ?, updated_at = ? WHERE id = ?`,
        at,
        postsBy.get(h) || 0,
        newestBy.get(h) || null,
        u?.id ?? null,
        u?.public_metrics?.followers_count ?? null,
        name,
        at,
        a.id
      );
    }
  });
  const alerts = (stored.scored || []).filter((s) => s.crossed).length;
  return { reads, posts: stored.inserted, alerts };
}

/**
 * One watcher pass, over every account that is due or only the starred ones. Returns a short log line, or undefined when there was nothing to do.
 */
export async function pollDueAccounts(rootDir = process.cwd(), { starredOnly = false, maxReads = Infinity } = {}) {
  if (maxReads < 10) return undefined; // the smallest search X allows
  const token = cleanEnvToken(loadEnvFile(rootDir).X_API_BEARER_TOKEN);
  if (!token) {
    if (warnedNoToken) return undefined;
    warnedNoToken = true;
    return 'skipped: no X_API_BEARER_TOKEN in .env';
  }
  warnedNoToken = false;

  const db = await getDb(rootDir);
  const backoff = await getState(db, 'watcher:backoffUntil', 0);
  if (backoff > Date.now()) return undefined;

  const due = (await dueAccounts(rootDir)).filter((a) => !starredOnly || a.tierNow === 'S');
  if (due.length === 0) return undefined;

  const summary = { groups: 0, reads: 0, posts: 0, alerts: 0, skipped: 0, errors: [] };
  for (const tier of TIER_ORDER) {
    const inTier = due.filter((a) => a.tierNow === tier);
    for (const group of buildGroups(inTier)) {
      try {
        const r = await pollGroup(group, tier, token, rootDir, maxReads - summary.reads);
        if (r.skipped) {
          summary.skipped += group.length;
          continue;
        }
        summary.groups += 1;
        summary.reads += r.reads;
        summary.posts += r.posts;
        summary.alerts += r.alerts;
      } catch (err) {
        if (err?.status === 429) {
          // Rate limited: wait until X says we can try again (or 5 minutes).
          const until = err.retryAt && err.retryAt > Date.now() ? err.retryAt : Date.now() + 5 * 60_000;
          await setState(db, 'watcher:backoffUntil', until);
          await setState(db, 'watcher:last', { at: nowIso(), ...summary, error: `rate limited until ${new Date(until).toISOString()}` });
          return `rate limited by X; pausing until ${new Date(until).toISOString()}`;
        }
        // Any other error: note it, and wait a full interval before retrying this group
        // so a bad handle or an X outage cannot turn into a tight retry loop.
        summary.errors.push(`${tier}: ${err?.message || err}`);
        const at = nowIso();
        for (const a of group) {
          await db.run('UPDATE engine_accounts SET last_checked_at = ? WHERE id = ?', at, a.id);
        }
      }
    }
  }
  await setState(db, 'watcher:last', { at: nowIso(), ...summary });
  if (summary.groups === 0 && summary.skipped === 0 && summary.errors.length === 0) return undefined;
  if (summary.errors.length && summary.groups === 0) throw new Error(summary.errors.join(' | '));
  return (
    `checked ${summary.groups} group(s): ${summary.posts} new post(s), ${summary.reads} read(s)` +
    (summary.alerts ? `, ${summary.alerts} likely viral` : '') +
    (summary.skipped ? `, ${summary.skipped} account(s) waiting for budget` : '') +
    (summary.errors.length ? `, errors: ${summary.errors.join(' | ')}` : '')
  );
}
