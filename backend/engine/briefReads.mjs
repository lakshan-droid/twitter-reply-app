// The one X search a day that feeds Daily Recommendations while the full X schedule is paused.
// Off until an Admin chooses an amount. It runs once a day at most, and never buys more than that amount.
import { fetchViralPosts, HEYOPEN_ALL_TOPIC, loadEnvFile } from '../xApi.mjs';
import { getDb, getState, setState, utcDay } from './db.mjs';
import { upsertFetchedPosts } from './posts.mjs';
import { getSettings } from './settings.mjs';

/** What the page shows: the daily limit, and how the last search went. */
export async function briefReadsStatus(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  return { usd: (await getSettings(rootDir)).briefReadsUsd, last: await getState(db, 'brief:x', null) };
}

/** Worker: before the brief is written. A search that fails is not tried again that day, so an error cannot spend twice. */
export async function readXForBrief(rootDir = process.cwd(), now = Date.now()) {
  const { briefReadsUsd: usd, costPerReadUsd } = await getSettings(rootDir);
  const reads = costPerReadUsd > 0 ? Math.floor(usd / costPerReadUsd + 1e-6) : 0;
  if (reads < 10 || process.env.X_FETCH_SCHEDULE_ACTIVE === '1' || !loadEnvFile(rootDir).X_API_BEARER_TOKEN) return undefined;
  const db = await getDb(rootDir);
  const day = utcDay(new Date(now));
  const at = new Date(now).toISOString();
  const mine = await db.run(`INSERT INTO engine_state (key, value, updated_at) VALUES ('brief:xday', ?, ?)
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE engine_state.value <> excluded.value`, JSON.stringify(day), at);
  if (!Number(mine.changes)) return undefined;
  try {
    const { posts, meta } = await fetchViralPosts({ topic: HEYOPEN_ALL_TOPIC, includeWatchlist: false, force: true, maxResults: 100, maxReads: reads, hoursBack: 24, ledgerCategory: 'digest', rootDir });
    if (posts.length) await upsertFetchedPosts(posts, rootDir);
    const last = { at, reads: meta.fetchedCount || 0, usd: Number(((meta.fetchedCount || 0) * costPerReadUsd).toFixed(2)), kept: posts.length, error: null };
    await setState(db, 'brief:x', last);
    return `read ${last.reads} posts from X ($${last.usd}), kept ${last.kept}`;
  } catch (err) {
    await setState(db, 'brief:x', { at, reads: 0, usd: 0, kept: 0, error: String(err?.message || 'X did not answer.').slice(0, 200) });
    return `X search failed: ${err?.message || err}`;
  }
}
