// The two learning jobs that spend X reads. Both batch up to 100 posts per call
// (billed per post returned) and always ask the budget first.
//  - recheckDue:      fresh numbers at 5/15/30/60/120 min for starred and promising posts.
//  - collectOutcomes: final numbers ~24h later, so the engine knows what really went viral.
import { gatewayLookup } from '../xgateway.mjs';
import { allowance } from '../budget.mjs';
import { getDb, inList } from '../db.mjs';
import { upsertFetchedPosts } from '../posts.mjs';
import { cleanEnvToken, loadEnvFile, mapTweets } from '../../xApi.mjs';

let warnedNoToken = false;
function hasToken(rootDir) {
  const ok = Boolean(cleanEnvToken(loadEnvFile(rootDir).X_API_BEARER_TOKEN));
  if (ok) warnedNoToken = false;
  return ok;
}
function noTokenMessage() {
  if (warnedNoToken) return undefined;
  warnedNoToken = true;
  return 'skipped: no X_API_BEARER_TOKEN in .env (learning from existing data only)';
}

async function refresh(ids, category, note, rootDir) {
  if (ids.length === 0) return { returned: 0 };
  const res = await gatewayLookup({ ids, category, note }, rootDir);
  const mapped = mapTweets({
    tweets: res.tweets,
    users: res.users,
    source: 'Watchlist',
    priority: 'Normal',
    topic: 'All',
    existingSet: new Set(),
    now: Date.now(),
    applyFilters: false,
  });
  await upsertFetchedPosts(mapped, rootDir);
  // Posts X did not return were deleted or hidden: stop following them.
  const returned = new Set(res.tweets.map((t) => String(t.id)));
  const gone = ids.filter((id) => !returned.has(String(id)));
  if (gone.length) {
    const db = await getDb(rootDir);
    const { sql, params } = inList(gone.map(String));
    await db.run(`UPDATE engine_posts SET next_check_at = NULL WHERE x_post_id IN (${sql})`, ...params);
  }
  return { returned: res.tweets.length };
}

/** Re-check posts whose next checkpoint is due. Starred first, then by viral chance. */
export async function recheckDue(rootDir = process.cwd(), { maxReads = Infinity } = {}) {
  if (!hasToken(rootDir)) return noTokenMessage();
  const db = await getDb(rootDir);
  const due = await db.all(
    `SELECT p.x_post_id, COALESCE(a.starred, 0) AS starred
     FROM engine_posts p LEFT JOIN engine_accounts a ON a.id = p.account_id
     WHERE p.next_check_at IS NOT NULL AND p.next_check_at <= ? AND p.posted_at >= ?
     ORDER BY COALESCE(a.starred, 0) DESC, p.viral_score DESC LIMIT 200`,
    Date.now(),
    // An early look that is hours late (the reading was paused) teaches nothing about the first hours.
    new Date(Date.now() - 3 * 3_600_000).toISOString()
  );
  if (due.length === 0) return undefined;
  const starredIds = due.filter((d) => Number(d.starred)).map((d) => d.x_post_id);
  const otherIds = due.filter((d) => !Number(d.starred)).map((d) => d.x_post_id);
  const sAllowed = await allowance('starred', Math.min(100, starredIds.length, maxReads), rootDir);
  const oAllowed = await allowance('recheck', Math.min(100, otherIds.length, maxReads - sAllowed), rootDir);
  const s = await refresh(starredIds.slice(0, sAllowed), 'starred', 'early re-check (starred)', rootDir);
  const o = await refresh(otherIds.slice(0, oAllowed), 'recheck', 'early re-check', rootDir);
  const skipped = starredIds.length - sAllowed + (otherIds.length - oAllowed);
  if (skipped > 0) {
    // Out of budget: push the rest back 10 minutes instead of hammering the check.
    await db.run('UPDATE engine_posts SET next_check_at = next_check_at + 600000 WHERE next_check_at <= ?', Date.now());
  }
  return `re-checked ${s.returned + o.returned} post(s)${skipped ? `, ${skipped} postponed (budget)` : ''}`;
}

/** Final numbers for posts 24–72h old that are not labelled yet (watched posts first). */
export async function collectOutcomes(rootDir = process.cwd(), { maxReads = Infinity } = {}) {
  if (!hasToken(rootDir)) return noTokenMessage();
  const db = await getDb(rootDir);
  const from = new Date(Date.now() - 72 * 3_600_000).toISOString();
  const to = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const rows = (
    await db.all(
      `SELECT p.x_post_id FROM engine_posts p
       WHERE p.is_viral IS NULL AND p.posted_at >= ? AND p.posted_at <= ?
         AND NOT EXISTS (SELECT 1 FROM engine_snapshots s WHERE s.post_id = p.id AND s.age_min >= 1200)
       ORDER BY CASE WHEN p.account_id IS NULL THEN 1 ELSE 0 END, p.viral_score DESC
       LIMIT 300`,
      from,
      to
    )
  )
    .map((r) => r.x_post_id)
    .filter((x) => /^\d+$/.test(String(x)));
  if (rows.length === 0) return undefined;
  let done = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const batch = rows.slice(i, i + 100);
    const allowed = await allowance('recheck', Math.min(batch.length, maxReads - done), rootDir);
    if (allowed === 0) break;
    done += (await refresh(batch.slice(0, allowed), 'recheck', 'final 24h numbers', rootDir)).returned;
    if (allowed < batch.length) break;
  }
  return `collected final numbers for ${done} post(s)`;
}
