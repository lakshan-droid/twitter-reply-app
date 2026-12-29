// The always-on engine worker.  Run with:  npm run worker
//
// Runs on any always-on machine (a laptop or a small server) — not on Vercel.
// It shares the engine database with the website: Supabase when SUPABASE_DB_URL
// is set, otherwise the local SQLite file. Reply suggestions use the Anthropic API
// with ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an ant auth login profile.
//
// Rules for every job: ask budget.allowance() before reading from X and
// recordReads() after; be safe to run twice; one failing job never stops the others.
import os from 'node:os';
import { closeAll, getDb, getDbTarget, getState, nowIso, setState } from './engine/db.mjs';
import { ensureSeedData } from './engine/watchlists.mjs';
import { getBudgetStatus } from './engine/budget.mjs';
import { collectOutcomes, recheckDue } from './engine/learning/collect.mjs';
import { runLearningReads } from './engine/learning/lean.mjs';
import { rescoreRecent } from './engine/learning/scoring.mjs';
import { runDailyLearning } from './engine/learning/daily.mjs';
import { tagPosts } from './engine/learning/postTypes.mjs';
import { pollDueAccounts } from './engine/watcher.mjs';
import { runNewsCycle } from './engine/news/cycle.mjs';
import { checkSending } from './engine/own.mjs';
import { checkResults } from './engine/results.mjs';
import { refreshWorld } from './engine/world.mjs';
import { crossCheckX } from './engine/news/stories.mjs';
import { autoDraftSuggestions } from './engine/ai/replies.mjs';
import { runScheduledFetch } from './engine/digest.mjs';
import { detectEvents } from './engine/agent/events.mjs';
import { runAgentCycle } from './engine/agent/run.mjs';
import { runNightly } from './engine/agent/nightly.mjs';
import { refreshTrends } from './engine/trends.mjs';
import { judgeAll } from './engine/finds.mjs';
import { runDailyPlan } from './engine/plan.mjs';

const TICK_MS = 5_000;
const LEASE_MS = 60_000;
const WORKER_ID = `${os.hostname()}-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
const FETCH_SCHEDULE_PAUSED = process.env.X_FETCH_SCHEDULE_ACTIVE !== '1';

const pauseGate = (fn) => () => (FETCH_SCHEDULE_PAUSED ? undefined : fn());

/** @type {{ name: string, everyMs: number, run: () => Promise<string|void> }[]} */
const JOBS = [
  {
    name: 'budget-check',
    everyMs: 5 * 60_000,
    run: async () => {
      const b = await getBudgetStatus();
      const pct = b.cap > 0 ? Math.round((b.used / b.cap) * 100) : 100;
      return pct >= 90 ? `engine read budget ${pct}% used today (${b.used}/${b.cap})` : undefined;
    },
  },
  // ---- watcher: the main X reader (paused unless X_FETCH_SCHEDULE_ACTIVE=1) ----
  { name: 'watch-accounts', everyMs: 30_000, run: pauseGate(() => pollDueAccounts()) },
  // Hey Open themes at 9, 13, 17 and 21 IST on the 4-Day read plan (engine/digest.mjs).
  { name: 'scheduled-fetch', everyMs: 60_000, run: pauseGate(() => runScheduledFetch()) },
  // ---- outside news (free) ----
  {
    name: 'news-sources',
    everyMs: 60_000,
    run: async () => {
      const r = await runNewsCycle();
      const parts = [];
      if (r.newItems) parts.push(`${r.newItems} new item(s) from ${r.sourcesRead} source(s)`);
      for (const s of r.newlyHot) parts.push(`HOT${s.official ? ' (official)' : ''}: ${s.title}`);
      if (r.errors.length) parts.push(`source errors: ${r.errors.join(' | ')}`);
      return parts.length ? parts.join(' · ') : undefined;
    },
  },
  // ---- approved posts that are still on their way to LinkedIn, Instagram and other sites ----
  {
    name: 'own-posts',
    everyMs: 15_000,
    run: async () => {
      const r = await checkSending();
      return r.finished ? `${r.finished} new post(s) finished` : undefined;
    },
  },
  // ---- World Feed: Reddit (daily cap), LinkedIn, Hacker News and other sites ----
  {
    name: 'world-feed',
    everyMs: 60_000,
    run: async () => {
      const r = await refreshWorld();
      return r.added || r.errors.length ? `${r.added} new post(s) from ${r.read} source(s)${r.errors.length ? ` · ${r.errors.join(' | ')}` : ''}` : undefined;
    },
  },
  {
    name: 'news-xcheck',
    everyMs: 10 * 60_000,
    run: pauseGate(async () => {
      const r = await crossCheckX({ limit: 3 });
      return r.checked ? `cross-checked ${r.checked} hot story(ies) on X: ${r.found} post(s)` : undefined;
    }),
  },
  // ---- learning engine ----
  // While the schedule is paused: only what learning needs, if an Admin switched it on (own daily limit).
  { name: 'learning-reads', everyMs: 60_000, run: () => (FETCH_SCHEDULE_PAUSED ? runLearningReads() : undefined) },
  { name: 'recheck-early', everyMs: 60_000, run: pauseGate(() => recheckDue()) },
  {
    name: 'rescore-recent',
    everyMs: 10 * 60_000,
    run: async () => {
      const n = (await rescoreRecent(6)).length;
      return n > 0 ? `re-scored ${n} recent post(s)` : undefined;
    },
  },
  // Reads each new post's type and topic, so scoring, patterns and the agent understand what it is.
  {
    name: 'post-types',
    everyMs: 60_000,
    run: async () => {
      const { tagged } = await tagPosts();
      return tagged ? `understood ${tagged} post(s)` : undefined;
    },
  },
  { name: 'collect-outcomes', everyMs: 30 * 60_000, run: pauseGate(() => collectOutcomes()) },
  // ---- how our own replies and posts did after 1 hour, 24 hours and 3 days (one X read each) ----
  {
    name: 'own-results',
    everyMs: 10 * 60_000,
    run: pauseGate(async () => {
      const r = await checkResults();
      return r.checked || r.reason ? `checked ${r.checked} of our own post(s)${r.reason ? ` · ${r.reason}` : ''}` : undefined;
    }),
  },
  {
    name: 'daily-learning',
    everyMs: 10 * 60_000,
    run: async () => {
      if (new Date().getUTCHours() < 1) return undefined;
      const r = await runDailyLearning();
      return r.skipped ? undefined : `daily learning done: ${r.summary}`;
    },
  },
  // ---- what people are starting to talk about (hourly, from posts we already have) ----
  {
    name: 'live-trends',
    everyMs: 5 * 60_000,
    run: async () => {
      const r = await refreshTrends();
      if (r.skipped) return undefined;
      const fits = await judgeAll();
      return `${r.found} live trend(s) in ${r.looked} post(s) and stories, ${fits} checked for how they fit us${r.problem ? ` · grouped by words, the AI said: ${r.problem}` : ''}`;
    },
  },
  { name: 'daily-plan', everyMs: 10 * 60_000, run: () => runDailyPlan() },
  // ---- Claude reply suggestions ----
  { name: 'draft-replies', everyMs: 60_000, run: () => autoDraftSuggestions({ limit: 4 }) },
  // ---- always-on agent (docs/AGENT.md) ----
  { name: 'agent-events', everyMs: 30_000, run: () => detectEvents() },
  { name: 'agent-run', everyMs: 20_000, run: () => runAgentCycle() },
  { name: 'agent-nightly', everyMs: 10 * 60_000, run: () => runNightly() },
];

function log(...args) {
  console.log(new Date().toISOString(), '[worker]', ...args);
}

/** Only one worker may run at a time (two would double-spend the X budget). */
async function holdLease(db) {
  const lease = await getState(db, 'worker:lease', null);
  const now = Date.now();
  if (lease && lease.id !== WORKER_ID && now - lease.at < LEASE_MS) return false;
  await setState(db, 'worker:lease', { id: WORKER_ID, at: now });
  return true;
}

async function main() {
  if (getDbTarget().kind !== 'pg' && process.env.ALLOW_LOCAL_WORKER !== '1') {
    log('refusing to start: no SUPABASE_DB_URL, so this would buy X reads into a local SQLite file the live app never sees. ' +
      'Add SUPABASE_DB_URL (Supabase → Connect → Session pooler) to .env. For local development against SQLite set ALLOW_LOCAL_WORKER=1.');
    process.exit(1);
  }
  const db = await getDb();
  await ensureSeedData();
  const target = getDbTarget();
  const lastRun = new Map();
  const lastResult = new Map();
  const running = new Set();
  let stopping = false;
  let warnedLease = false;

  const shutdown = async (sig) => {
    if (stopping) return;
    stopping = true;
    log(`${sig} received, stopping`);
    try {
      const lease = await getState(db, 'worker:lease', null);
      if (lease?.id === WORKER_ID) await setState(db, 'worker:lease', { id: null, at: 0 });
    } finally {
      await closeAll();
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  log(`started (id ${WORKER_ID}) on ${target.kind === 'pg' ? 'Supabase Postgres' : `SQLite ${target.file}`}, ${JOBS.length} job(s): ${JOBS.map((j) => j.name).join(', ')}`);

  while (!stopping) {
    try {
      if (!(await holdLease(db))) {
        if (!warnedLease) {
          log('another worker is already running; waiting for it to stop');
          warnedLease = true;
        }
        await new Promise((r) => setTimeout(r, TICK_MS));
        continue;
      }
      warnedLease = false;

      for (const job of JOBS) {
        if (running.has(job.name)) continue; // a slow job never overlaps itself
        if ((lastRun.get(job.name) || 0) + job.everyMs > Date.now()) continue;
        lastRun.set(job.name, Date.now());
        running.add(job.name);
        const started = Date.now();
        // Jobs run concurrently, so a slow one (e.g. writing suggestions) does not delay the watcher.
        Promise.resolve()
          .then(() => job.run())
          .then((msg) => {
            lastResult.set(job.name, { ok: true, at: nowIso(), ms: Date.now() - started, msg: msg || null });
            if (msg) log(`${job.name}: ${msg}`);
          })
          .catch((err) => {
            lastResult.set(job.name, { ok: false, at: nowIso(), ms: Date.now() - started, msg: err?.message || String(err) });
            log(`${job.name} FAILED:`, err?.message || err);
          })
          .finally(() => running.delete(job.name));
      }

      await setState(db, 'worker:heartbeat', {
        at: nowIso(),
        pid: process.pid,
        host: os.hostname(),
        id: WORKER_ID,
        fullSchedule: !FETCH_SCHEDULE_PAUSED,
        jobs: JOBS.map((j) => ({ name: j.name, everyMs: j.everyMs, last: lastResult.get(j.name) || null })),
      });
    } catch (err) {
      log('tick failed (database unreachable?):', err?.message || err);
    }
    await new Promise((r) => setTimeout(r, TICK_MS));
  }
}

main().catch((err) => {
  console.error('[worker] fatal:', err);
  process.exit(1);
});
