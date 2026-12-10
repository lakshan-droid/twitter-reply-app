// Engine read budget. Every billed X read the engine makes is recorded here by
// category, and also added to the app's shared daily ledger, so the read plan's
// daily cap ($37.50 = 7,500 reads) and the engine's own cap both hold.
//
// 'digest' (the scheduled Hey Open fetch) is recorded for the cost report but
// has its own per-run allowance, so it does not use up the watcher's cap.
import { getDb, utcDay } from './db.mjs';
import { BUDGET_CATEGORIES, getSettings } from './settings.mjs';
import { getBudgetStatusAsync, recordDailySpendAsync } from '../xApi.mjs';

/** Recorded for reporting only; not part of the engine's own daily cap. */
export const LEDGER_ONLY_CATEGORIES = ['digest'];

async function usedToday(db, day) {
  const rows = await db.all('SELECT category, SUM(reads) AS reads, SUM(duplicates) AS duplicates FROM engine_reads WHERE day = ? GROUP BY category', day);
  const used = Object.fromEntries(BUDGET_CATEGORIES.map((c) => [c, 0]));
  const duplicates = Object.fromEntries(BUDGET_CATEGORIES.map((c) => [c, 0]));
  for (const r of rows) {
    if (LEDGER_ONLY_CATEGORIES.includes(r.category)) continue;
    used[r.category] = (used[r.category] || 0) + Number(r.reads || 0);
    duplicates[r.category] = Number(r.duplicates || 0);
  }
  return { used, duplicates };
}

/** Today's engine budget, overall and per category, limited by the app's daily cap too. */
export async function getBudgetStatus(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const settings = await getSettings(rootDir);
  const day = utcDay();
  const { used, duplicates } = await usedToday(db, day);
  const duplicatesToday = Object.values(duplicates).reduce((a, b) => a + b, 0);
  const cap = settings.dailyReadCap;
  const totalUsed = Object.values(used).reduce((a, b) => a + b, 0);
  let appRemainingReads = Infinity;
  let app = null;
  try {
    app = await getBudgetStatusAsync(rootDir);
    appRemainingReads = Math.floor((app.remainingTodayUsd || 0) / settings.costPerReadUsd);
  } catch {
    // the app ledger is optional
  }
  const totalRemaining = Math.max(0, Math.min(cap - totalUsed, appRemainingReads));

  const categories = {};
  for (const cat of BUDGET_CATEGORIES) {
    const share = settings.budgetShares[cat] ?? 0;
    const catCap = Math.floor((cap * share) / 100);
    const remaining = cat === 'starred' ? totalRemaining : Math.max(0, Math.min(catCap - used[cat], totalRemaining));
    categories[cat] = { share, cap: catCap, used: used[cat], remaining, duplicates: duplicates[cat] };
  }
  return {
    day,
    cap,
    used: totalUsed,
    duplicatesToday,
    wastedUsd: Number((duplicatesToday * settings.costPerReadUsd).toFixed(4)),
    remaining: totalRemaining,
    costPerReadUsd: settings.costPerReadUsd,
    spentUsd: Number((totalUsed * settings.costPerReadUsd).toFixed(4)),
    capUsd: Number((cap * settings.costPerReadUsd).toFixed(2)),
    app: app ? { todaySpendUsd: app.todaySpendUsd, dailyLimitUsd: app.dailyLimitUsd, remainingTodayUsd: app.remainingTodayUsd } : null,
    categories,
  };
}

/** How many reads `category` may spend right now, up to `wanted`. */
export async function allowance(category, wanted, rootDir = process.cwd()) {
  if (!BUDGET_CATEGORIES.includes(category)) throw new Error(`Unknown budget category: ${category}`);
  const status = await getBudgetStatus(rootDir);
  return Math.max(0, Math.min(Number(wanted) || 0, status.categories[category].remaining));
}

export class BudgetExceededError extends Error {
  constructor(category, status) {
    super(
      `Daily X read budget reached for "${category}" (${status.used}/${status.cap} engine reads today, UTC). ` +
        'Raise the cap on the API Cost page or wait for tomorrow.'
    );
    this.status = 429;
    this.code = 'READ_BUDGET_EXCEEDED';
  }
}

/** Record reads X actually returned (and billed): engine ledger + the app's shared ledger. */
export async function recordReads({ category, reads, endpoint, note = '', userId = null, duplicates = 0, shared = true }, rootDir = process.cwd()) {
  const n = Math.max(0, Math.round(Number(reads) || 0));
  if (n === 0) return;
  if (!BUDGET_CATEGORIES.includes(category) && !LEDGER_ONLY_CATEGORIES.includes(category)) throw new Error(`Unknown budget category: ${category}`);
  const db = await getDb(rootDir);
  const { costPerReadUsd } = await getSettings(rootDir);
  await db.run(
    `INSERT INTO engine_reads (day, category, endpoint, reads, cost_usd, note, user_id, duplicates) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    utcDay(),
    category,
    endpoint,
    n,
    Number((n * costPerReadUsd).toFixed(4)),
    note,
    userId,
    Math.min(n, Math.max(0, Math.round(Number(duplicates) || 0)))
  );
  try {
    if (shared) await recordDailySpendAsync(n, rootDir);
  } catch {
    // the shared ledger is best-effort
  }
}

/** Daily totals for the last `days` days. */
export async function getBudgetHistory(days = 30, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const since = utcDay(new Date(Date.now() - (days - 1) * 86_400_000));
  const rows = await db.all(
    `SELECT day, category, SUM(reads) AS reads, SUM(cost_usd) AS cost FROM engine_reads WHERE day >= ? GROUP BY day, category ORDER BY day`,
    since
  );
  const byDay = new Map();
  for (const r of rows) {
    const e = byDay.get(r.day) || { day: r.day, reads: 0, costUsd: 0, byCategory: {} };
    e.reads += Number(r.reads);
    e.costUsd = Number((e.costUsd + Number(r.cost)).toFixed(4));
    e.byCategory[r.category] = Number(r.reads);
    byDay.set(r.day, e);
  }
  return [...byDay.values()];
}
