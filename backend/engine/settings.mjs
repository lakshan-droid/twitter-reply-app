// Engine settings stored in the database, with safe defaults.
import { getDb, nowIso, parseJson } from './db.mjs';
import { loadEnvFile } from '../xApi.mjs';

export const BUDGET_CATEGORIES = ['starred', 'watchlist', 'recheck', 'discovery', 'ops'];

export const SITE_ACCOUNT_PLATFORMS = ['instagram', 'linkedin', 'reddit', 'tiktok', 'youtube', 'quora', 'bluesky', 'hackernews', 'producthunt'];

export const DEFAULT_SETTINGS = {
  // ---- X API budget (engine reads; the read plan's $37.50/day shared cap still applies on top) ----
  costPerReadUsd: 0.005,
  // Hard cap on billed post reads per UTC day for the engine worker.
  dailyReadCap: 2000,
  // Share of the cap each category may use (percent). Starred may also borrow
  // capacity the others leave unused; it is never slowed down first.
  budgetShares: { starred: 40, watchlist: 30, recheck: 15, discovery: 10, ops: 5 },

  // ---- Learning engine ----
  // A post is flagged "likely viral" when its predicted chance reaches this (0..1).
  viralThreshold: 0.5,
  // X reads for learning while the full schedule is paused: 'off', 'follow' or 'starred' (learning/lean.mjs).
  learningReads: 'off',

  // ---- Claude reply suggestions ----
  aiAutoDraft: true,
  aiDailyLimit: 150,
  // ---- Always-on agent (docs/AGENT.md) ----
  agentEnabled: true,
  // Cheap triage calls (judge model) per UTC day.
  agentTriageDailyLimit: 400,
  // Deep passes (reply model with engine tools) per UTC day.
  agentDeepDailyLimit: 60,
  // Agent spend cap per UTC day in USD (estimated from tokens); the agent stops for the day when reached.
  agentDailyBudgetUsd: 5,
  // Alert the team (Slack/Telegram) for decisions at or above this priority (0 skip .. 3 urgent).
  agentAlertMinPriority: 2,
  // ---- Talk to the Brain (Admin chat) and post types ----
  // Chat spend cap per UTC day in USD (estimated from tokens).
  brainDailyBudgetUsd: 3,
  // Post-label calls per UTC day (up to 20 posts each, judge model).
  postTypeDailyLimit: 300,
  // Posts whose pictures the AI may look at per UTC day (judge model).
  pictureDailyLimit: 200,
  // Write a plan with post ideas for every account each morning.
  dailyPlan: true,
  // Most to spend on X each day to feed that plan, in USD, while the full schedule is paused. 0 = never (briefReads.mjs).
  briefReadsUsd: 0,
  // ---- World Feed (backend/engine/world.mjs) ----
  redditEnabled: true,
  // Most to spend per UTC day on Reddit reads, after the free ones. 0 = free reads only.
  redditDailyBudgetUsd: 1,
  worldSubreddits: ['ChatGPT', 'ClaudeAI', 'OpenAI', 'LocalLLaMA', 'artificial', 'singularity', 'SideProject', 'Entrepreneur'],
  worldKeywords: ['ChatGPT', 'Claude AI', 'AI memory', 'private AI', 'AI agents', 'AI subscriptions'],
  // ---- Accounts to answer from ----
  // The X account chosen first, like '@name'. Empty = the one connected first.
  defaultXAccount: '',
  // Accounts on sites the app cannot post to itself: [{ platform, handle, label }].
  siteAccounts: [],
  // Brand voice used when no app setting is available.
  brandVoice:
    'Hey Open (@heyopenai): direct, practical builder voice. Plain words, one clear point, no hype, no superlatives, no em dashes.',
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
  for (const r of rows) {
    // Old provider settings can stay stored, but no longer affect the engine.
    if (r.key in DEFAULT_SETTINGS) stored[r.key] = parseJson(r.value, undefined);
  }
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
      case 'dailyPlan':
      case 'redditEnabled':
      case 'agentEnabled':
        clean[key] = Boolean(raw);
        break;
      case 'agentTriageDailyLimit':
      case 'agentDeepDailyLimit':
      case 'postTypeDailyLimit':
      case 'pictureDailyLimit': {
        const v = clampInt(raw, 0, 10_000);
        if (v !== null) clean[key] = v;
        break;
      }
      case 'agentAlertMinPriority': {
        const v = clampInt(raw, 1, 3);
        if (v !== null) clean[key] = v;
        break;
      }
      case 'briefReadsUsd': {
        const v = Number(raw);
        if (raw === null || raw === '' || !Number.isFinite(v) || v < 0 || v > 10) throw httpError(400, 'Choose an amount from $0 to $10 a day.');
        clean[key] = Number(v.toFixed(2));
        break;
      }
      case 'redditDailyBudgetUsd': {
        const v = Number(raw);
        if (Number.isFinite(v) && v >= 0 && v <= 20) clean[key] = Number(v.toFixed(2));
        break;
      }
      case 'worldSubreddits':
      case 'worldKeywords': {
        if (!Array.isArray(raw)) break;
        const reddit = key === 'worldSubreddits';
        const list = raw.map((x) => String(x).trim().replace(reddit ? /^\/?r\//i : /["()]/g, '').trim()).filter((x) => (reddit ? /^\w{2,21}$/ : /^.{2,40}$/).test(x));
        const unique = [...new Map(list.map((x) => [x.toLowerCase(), x])).values()].slice(0, reddit ? 25 : 12);
        if (!reddit && !unique.length) throw httpError(400, 'Keep at least one keyword.');
        clean[key] = unique;
        break;
      }
      case 'defaultXAccount':
        if (/^@?\w{0,15}$/.test(String(raw))) clean[key] = raw ? `@${String(raw).replace(/^@/, '')}` : '';
        break;
      case 'siteAccounts': {
        if (!Array.isArray(raw)) break;
        const list = raw.map((a) => ({ platform: String(a?.platform || ''), handle: String(a?.handle || '').trim().slice(0, 60), label: String(a?.label || '').trim().slice(0, 40) }));
        if (list.some((a) => !SITE_ACCOUNT_PLATFORMS.includes(a.platform) || !a.handle)) throw httpError(400, 'Choose a site and write the account name.');
        clean[key] = [...new Map(list.map((a) => [`${a.platform}:${a.handle.toLowerCase()}`, a])).values()].slice(0, 50);
        break;
      }
      case 'agentDailyBudgetUsd':
      case 'brainDailyBudgetUsd': {
        const v = Number(raw);
        if (Number.isFinite(v) && v >= 0 && v <= 1000) clean[key] = Number(v.toFixed(2));
        break;
      }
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
      case 'learningReads':
        if (!['off', 'follow', 'starred'].includes(raw)) throw httpError(400, 'Choose off, follow or starred.');
        clean[key] = raw;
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
