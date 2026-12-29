// Low-cost learning: the X reads the engine cannot learn without, with their own small daily limit.
//
// The full schedule (X_FETCH_SCHEDULE_ACTIVE=1 on the worker) also searches for new posts all day, which costs
// far more. While that is paused, an Admin can still switch this on in Engine Insights:
//  - follow:  what became of posts we already have, and of our own replies and posts
//  - starred: the same, and new posts from starred accounts
import { getSettings } from '../settings.mjs';
import { getBudgetStatus } from '../budget.mjs';
import { pollDueAccounts } from '../watcher.mjs';
import { checkResults } from '../results.mjs';
import { collectOutcomes, recheckDue } from './collect.mjs';

/** The most each choice may spend per UTC day, in USD. */
export const LEARNING_READS_USD = { off: 0, follow: 2, starred: 6 };

/** Reads left today. Everything the engine already read today counts, so the limit is never passed by adding up. */
export async function learningRoom(rootDir = process.cwd()) {
  const mode = (await getSettings(rootDir)).learningReads;
  const budget = await getBudgetStatus(rootDir);
  const reads = (usd) => (budget.costPerReadUsd > 0 ? Math.floor(usd / budget.costPerReadUsd + 1e-6) : budget.cap);
  const left = Math.max(0, Math.min(reads(LEARNING_READS_USD[mode] ?? 0) - budget.used, budget.remaining));
  // New posts are worth nothing to the engine unless it can also see how they ended.
  return { mode, left, leftForNewPosts: mode === 'starred' ? Math.max(0, left - reads(LEARNING_READS_USD.follow)) : 0 };
}

const OUTCOMES_EVERY = 30 * 60_000;
const RESULTS_EVERY = 10 * 60_000;
const lastRun = new Map();
const due = (rootDir, name, every, now) => {
  const key = `${rootDir}:${name}`;
  if (now - (lastRun.get(key) ?? 0) < every) return false;
  lastRun.set(key, now);
  return true;
};

/** Worker job. One step after the other, so two steps never spend the same reads. */
export async function runLearningReads(rootDir = process.cwd(), now = Date.now()) {
  if ((await getSettings(rootDir)).learningReads === 'off') return undefined;
  const steps = [
    async () => pollDueAccounts(rootDir, { starredOnly: true, maxReads: (await learningRoom(rootDir)).leftForNewPosts }),
    async (maxReads) => recheckDue(rootDir, { maxReads }),
    async (maxReads) => (due(rootDir, 'outcomes', OUTCOMES_EVERY, now) ? collectOutcomes(rootDir, { maxReads }) : undefined),
    async (maxReads) => {
      if (!due(rootDir, 'results', RESULTS_EVERY, now)) return undefined;
      const r = await checkResults(rootDir, { maxReads });
      return r.checked ? `checked ${r.checked} of our own post(s)` : undefined;
    },
  ];
  const done = [];
  const failed = [];
  for (const step of steps) {
    const { left } = await learningRoom(rootDir);
    if (left <= 0) break;
    try {
      const said = await step(left);
      if (said) done.push(said);
    } catch (err) {
      // One step that fails must not keep the others from learning.
      failed.push(err?.message || String(err));
    }
  }
  if (failed.length && !done.length) throw new Error(failed.join(' | '));
  return [...done, ...failed.map((f) => `failed: ${f}`)].join(' · ') || undefined;
}
