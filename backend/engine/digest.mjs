// Scheduled Hey Open fetch, run by the worker on the 4-Day read plan.
//
// Every 4 hours from 9 AM to 9 PM IST (4 runs a day) it searches all Hey Open
// themes for posts since the previous run (4 hours back on the first run) and
// stores them in the engine, which scores them and shows them in the feed. Each
// run is also written to the app's X API Fetch Log (echo_fetch_logs).
//
// Budget, per day (UTC, $0.005 a read):
//   7,500 reads ($37.50)  read plan's shared daily cap (READ_PLAN in xApi.mjs)
//   5,000 reads           scheduled fetch: 4 runs x 1,250 reads
//   2,000 reads           engine watcher (dailyReadCap default)
//     500 reads           headroom for manual fetches in the app
// The plan runs 4 days from X_PLAN_START (YYYY-MM-DD, IST), or from the day of
// the first scheduled run; after that the scheduled fetch stops.
import { getDb, getState, nowIso, setState } from './db.mjs';
import { upsertFetchedPosts } from './posts.mjs';
import { fetchViralPosts, HEYOPEN_ALL_TOPIC, loadEnvFile, READ_PLAN } from '../xApi.mjs';
import { isSupabaseReady, sbRequest } from '../supabase.mjs';

/** Run times, hours in IST. */
export const RUN_HOURS_IST = [9, 13, 17, 21];
export const READS_PER_RUN = 1250;
/** A run missed while the worker was down is still made if it is this late at most. */
const CATCH_UP_MS = 90 * 60_000;
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** IST calendar date (YYYY-MM-DD) for a moment. */
export function istDate(ms) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** UTC time of `hour`:00 IST on the IST date `date`. */
function istSlotMs(date, hour) {
  return Date.parse(`${date}T00:00:00Z`) + hour * 3_600_000 - IST_OFFSET_MS;
}

/** The latest run time at or before `now`, as { key, at }, or null before today's first run. */
export function currentSlot(now = Date.now()) {
  const date = istDate(now);
  const hour = [...RUN_HOURS_IST].reverse().find((h) => istSlotMs(date, h) <= now);
  if (hour === undefined) return null;
  return { key: `${date}T${String(hour).padStart(2, '0')}IST`, at: istSlotMs(date, hour), date };
}

/** Which day of the plan `date` is (1-based), or 0 before / beyond the plan. */
export function planDay(startDate, date, days = READ_PLAN.days) {
  const n = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / DAY_MS) + 1;
  return n >= 1 && n <= days ? n : 0;
}

/** Worker job. Returns a log line, or undefined when no run was due. */
export async function runScheduledFetch(rootDir = process.cwd(), now = Date.now()) {
  const slot = currentSlot(now);
  if (!slot || now - slot.at > CATCH_UP_MS) return undefined;
  const env = loadEnvFile(rootDir);
  if (!env.X_API_BEARER_TOKEN) return undefined;
  const db = await getDb(rootDir);

  const envStart = /^\d{4}-\d{2}-\d{2}$/.test(String(env.X_PLAN_START || '')) ? env.X_PLAN_START : '';
  let start = envStart || (await getState(db, 'digest:planStart', ''));
  if (!start) {
    start = slot.date;
    await setState(db, 'digest:planStart', start);
  }
  const day = planDay(start, slot.date);
  if (!day) {
    if ((await getState(db, 'digest:planEndedLogged', '')) === start) return undefined;
    await setState(db, 'digest:planEndedLogged', start);
    return `${READ_PLAN.name} (from ${start}) is over or not started; scheduled fetch is paused. Set X_PLAN_START to run another plan.`;
  }

  // Claim the slot first so a restart or a second worker never runs it twice.
  const claimed = await db.tx(async (t) => {
    if ((await getState(t, 'digest:lastSlot', '')) === slot.key) return false;
    await setState(t, 'digest:lastSlot', slot.key);
    return true;
  });
  if (!claimed) return undefined;

  const perRun = Math.max(10, Number(env.X_DIGEST_READS_PER_RUN) || READS_PER_RUN);
  const startedAt = Date.now();
  const result = await fetchViralPosts({
    topic: HEYOPEN_ALL_TOPIC,
    includeWatchlist: false, // the watcher already reads watched accounts
    force: true,
    maxResults: 100,
    maxReads: perRun,
    ledgerCategory: 'digest',
    rootDir,
  });
  const stored = result.posts.length ? await upsertFetchedPosts(result.posts, rootDir) : { inserted: 0 };
  const m = result.meta || {};
  const summary = {
    slot: slot.key,
    planDay: day,
    at: nowIso(),
    reads: m.fetchedCount || 0,
    costUsd: m.readCostUsd || 0,
    kept: result.posts.length,
    newPosts: stored.inserted || 0,
    themes: m.heyOpenThemeCounts || {},
    filteredOut: m.filteredOut || {},
    queryErrors: m.queryErrors || [],
    todaySpendUsd: m.dailyBudget?.todaySpendUsd ?? null,
  };
  await setState(db, 'digest:last', summary);
  await logToFetchLog(summary, m, stored.inserted || 0, Date.now() - startedAt, rootDir);
  return `${READ_PLAN.name} day ${day}/${READ_PLAN.days}, ${slot.key}: ${summary.reads} read(s) ($${summary.costUsd}), ` +
    `${summary.kept} post(s) kept, ${summary.newPosts} new; today $${summary.todaySpendUsd ?? '?'} of $${READ_PLAN.dailyUsd}` +
    (summary.queryErrors.length ? `; ${summary.queryErrors.length} query error(s)` : '');
}

/**
 * Adds the run to the app's X API Fetch Log, so scheduled and in-app fetches are listed together.
 * The id carries the run time (`fl-<epoch ms>-…`), which the log table shows as the date.
 * Best effort: a logging failure never fails the run.
 */
async function logToFetchLog(summary, meta, added, durationMs, rootDir) {
  try {
    if (!(await isSupabaseReady(rootDir))) return;
    const at = Date.now();
    await sbRequest('echo_fetch_logs?on_conflict=id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: [{
        id: `fl-${at}-sch`,
        time: new Date(at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }),
        trigger: 'Scheduled',
        topic: `${HEYOPEN_ALL_TOPIC} (${summary.slot})`,
        mode: meta.mode || 'since_id',
        fetched_count: summary.reads,
        added_count: added,
        credits_used_usd: summary.costUsd,
        duration_ms: durationMs,
      }],
      rootDir,
    });
  } catch (err) {
    console.warn(`[digest] could not write fetch log: ${err?.message || err}`);
  }
}
