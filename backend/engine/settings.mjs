// Engine settings stored in the database, with safe defaults.
import { getDb, nowIso, parseJson } from './db.mjs';
import { loadEnvFile } from '../xApi.mjs';

export const BUDGET_CATEGORIES = ['starred', 'watchlist', 'recheck', 'discovery', 'ops'];

export const DEFAULT_SETTINGS = {
  // ---- X API budget (engine reads; the app's $100/day cap still applies on top) ----
  costPerReadUsd: 0.005,
  // Hard cap on billed post reads per UTC day for the engine worker.
  dailyReadCap: 2000,
  // Share of the cap each category may use (percent). Starred may also borrow
  // capacity the others leave unused; it is never slowed down first.
  budgetShares: { starred: 40, watchlist: 30, recheck: 15, discovery: 10, ops: 5 },

  // ---- Learning engine ----
  // A post is flagged "likely viral" when its predicted chance reaches this (0..1).
  viralThreshold: 0.5,

  // ---- Claude reply suggestions ----
  aiAutoDraft: true,
  aiDailyLimit: 150,
  // "cli" = the local Claude Code CLI (its logged-in account), "api" = Anthropic API key.
  aiProvider: 'cli',
  // CLI only: a model name or alias (e.g. "opus", "sonnet"); empty = the CLI's default.
  aiCliModel: '',
  // Brand voice used when no app setting is available.
  brandVoice:
    'Sharp, technical, and generous. Add a real insight or data point; never generic praise, never salesy.',
};

function envOverrides(rootDir) {
  const out = {};
  const cap = Number(loadEnvFile(rootDir).ENGINE_DAILY_READ_CAP);
  if (Number.isFinite(cap) && cap > 0) out.dailyReadCap = Math.floor(cap);
  return out;
}

export async function getSettings(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const rows = await db.all('SELECT key, value FROM engine_settings');
  const stored = {};
  for (const r of rows) stored[r.key] = parseJson(r.value, undefined);
  const merged = { ...DEFAULT_SETTINGS, ...envOverrides(rootDir), ...stored };
  merged.budgetShares = { ...DEFAULT_SETTINGS.budgetShares, ...(stored.budgetShares || {}) };
  return merged;
}

function clampInt(v, min, max) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** Validate and store a partial update. Returns the full settings and the keys changed. */
export async function updateSettings(patch, rootDir = process.cwd()) {
  const clean = {};
  for (const [key, raw] of Object.entries(patch || {})) {
    if (!(key in DEFAULT_SETTINGS)) continue;
    switch (key) {
      case 'aiAutoDraft':
        clean[key] = Boolean(raw);
        break;
      case 'dailyReadCap': {
        const v = clampInt(raw, 0, 1_000_000);
        if (v !== null) clean[key] = v;
        break;
      }
      case 'aiDailyLimit': {
        const v = clampInt(raw, 0, 10_000);
        if (v !== null) clean[key] = v;
        break;
      }
      case 'costPerReadUsd': {
        const v = Number(raw);
        if (Number.isFinite(v) && v >= 0) clean[key] = v;
        break;
      }
      case 'viralThreshold': {
        const v = Number(raw);
        if (Number.isFinite(v) && v >= 0.05 && v <= 0.95) clean[key] = Number(v.toFixed(2));
        break;
      }
      case 'aiProvider':
        if (raw === 'cli' || raw === 'api') clean[key] = raw;
        break;
      case 'aiCliModel':
        if (typeof raw === 'string' && /^[A-Za-z0-9._\-[\]]{0,60}$/.test(raw.trim())) clean[key] = raw.trim();
        break;
      case 'brandVoice':
        if (typeof raw === 'string') clean[key] = raw.slice(0, 4000);
        break;
      case 'budgetShares': {
        if (!raw || typeof raw !== 'object') break;
        const shares = {};
        for (const cat of BUDGET_CATEGORIES) {
          const v = clampInt(raw[cat], 0, 100);
          if (v !== null) shares[cat] = v;
        }
        const next = { ...(await getSettings(rootDir)).budgetShares, ...shares };
        const total = Object.values(next).reduce((a, b) => a + b, 0);
        if (total > 100) throw httpError(400, `Budget shares add up to ${total}%; they must be 100% or less.`);
        clean[key] = next;
        break;
      }
      default:
        break;
    }
  }
  const db = await getDb(rootDir);
  const at = nowIso();
  for (const [k, v] of Object.entries(clean)) {
    await db.run(
      `INSERT INTO engine_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      k,
      JSON.stringify(v),
      at
    );
  }
  return { settings: await getSettings(rootDir), changed: Object.keys(clean) };
}
