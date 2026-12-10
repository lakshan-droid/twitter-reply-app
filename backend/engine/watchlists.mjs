// Watchlists, watched accounts and stars.
//
// Priority order the engine spends reads in:
//   starred (tier S)  >  watchlist accounts (tiers A/B)  >  discovered (tier C)
import { getDb, getState, inList, nowIso, parseJson, setState } from './db.mjs';
import { DEFAULT_WATCHLIST_HANDLES } from '../xApi.mjs';
import { COMPETITOR_HANDLES } from '../heyopen.mjs';

/** How often each tier is checked for new posts. */
export const TIER_INTERVAL_MIN = { S: 2, A: 5, B: 15, C: 60 };
/** Checked this many times less often during hours the account almost never posts. */
export const QUIET_HOUR_SLOWDOWN = 3;

const AI_HANDLES = new Set(['karpathy', 'sama', 'darioamodei', 'fchollet', 'officiallogank', 'demishassabis', 'sundarpichai', 'thsottiaux', 'nousresearch', 'swyx', 'simonw', 'drjimfan']);
const CRYPTO_HANDLES = new Set(['vitalikbuterin', 'brian_armstrong', 'milesdeutscher']);
const COMPETITOR_SET = new Set(COMPETITOR_HANDLES.map((h) => h.toLowerCase()));
const COMPETITOR_LIST = { name: 'Hey Open competitors', description: 'Venice, Genspark, ChatOn and Nova: what they announce and what users say.' };

/** Default lists, built from the app's default watchlist. */
function defaultLists() {
  const ai = [];
  const crypto = [];
  const builders = [];
  for (const h of DEFAULT_WATCHLIST_HANDLES) {
    const k = h.toLowerCase();
    if (COMPETITOR_SET.has(k)) continue;
    if (AI_HANDLES.has(k)) ai.push(h);
    else if (CRYPTO_HANDLES.has(k)) crypto.push(h);
    else builders.push(h);
  }
  return [
    { name: 'AI Researchers & Labs', description: 'Model labs, researchers and AI builders.', handles: ai },
    { name: 'Crypto x AI', description: 'Crypto founders and crypto-AI voices.', handles: crypto },
    { name: 'Builders & Founders', description: 'Founders and indie hackers with big reach.', handles: builders },
    { ...COMPETITOR_LIST, handles: COMPETITOR_HANDLES },
  ].filter((l) => l.handles.length);
}

/**
 * Minutes between checks for this account right now. Accounts we know well
 * (20+ posts seen) are checked less often in hours they rarely post in.
 * Starred accounts are never slowed down.
 */
export function checkIntervalMin(row, now = new Date()) {
  const tier = row.starred ? 'S' : row.tier || 'B';
  const base = TIER_INTERVAL_MIN[tier] ?? TIER_INTERVAL_MIN.B;
  if (row.starred) return base;
  const hours = parseJson(row.active_hours, null);
  if (Array.isArray(hours)) {
    const total = hours.reduce((a, b) => a + b, 0);
    const h = now.getUTCHours();
    const near = (hours[h] || 0) + (hours[(h + 1) % 24] || 0) + (hours[(h + 23) % 24] || 0);
    if (total >= 20 && near / total < 0.02) return base * QUIET_HOUR_SLOWDOWN;
  }
  return base;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export function normalizeHandle(raw) {
  const h = String(raw || '')
    .trim()
    .replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, '')
    .replace(/^@/, '')
    .split(/[/?#\s]/)[0];
  if (!/^[A-Za-z0-9_]{1,15}$/.test(h)) throw httpError(400, `"${raw}" is not a valid X handle.`);
  return h;
}

function tierFor({ starred, source }) {
  if (starred) return 'S';
  if (source === 'discovered') return 'C';
  return 'B';
}

/** Seed the default lists the first time the engine runs. */
export async function ensureSeedData(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const n = (await db.get('SELECT COUNT(*) AS n FROM engine_watchlists')).n;
  if (Number(n) > 0) {
    await ensureCompetitorList(db);
    return;
  }
  await setState(db, 'seed:heyopenCompetitors', true);
  await db.tx(async (t) => {
    let idx = 0;
    for (const list of defaultLists()) {
      const row = await t.get(
        `INSERT INTO engine_watchlists (name, name_key, description, sort_order) VALUES (?, ?, ?, ?)
         ON CONFLICT (name_key) DO UPDATE SET name = excluded.name RETURNING id`,
        list.name,
        list.name.toLowerCase(),
        list.description,
        idx++
      );
      for (const handle of list.handles) {
        await t.run(
          `INSERT INTO engine_accounts (handle, handle_key, name, watchlist_id, source, tier)
           VALUES (?, ?, ?, ?, 'seed', 'B') ON CONFLICT (handle_key) DO NOTHING`,
          handle,
          handle.toLowerCase(),
          handle,
          row.id
        );
      }
    }
  });
}

/**
 * Add the Hey Open competitor list to databases seeded before it existed.
 * Runs once: if the team later deletes the list or its accounts, they stay deleted.
 */
async function ensureCompetitorList(db) {
  if (await getState(db, 'seed:heyopenCompetitors', false)) return;
  await db.tx(async (t) => {
    const order = (await t.get('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM engine_watchlists')).n;
    const row = await t.get(
      `INSERT INTO engine_watchlists (name, name_key, description, sort_order) VALUES (?, ?, ?, ?)
       ON CONFLICT (name_key) DO UPDATE SET name = excluded.name RETURNING id`,
      COMPETITOR_LIST.name,
      COMPETITOR_LIST.name.toLowerCase(),
      COMPETITOR_LIST.description,
      Number(order)
    );
    for (const handle of COMPETITOR_HANDLES) {
      // Accounts already watched elsewhere keep their list.
      await t.run(
        `INSERT INTO engine_accounts (handle, handle_key, name, watchlist_id, source, tier)
         VALUES (?, ?, ?, ?, 'seed', 'B') ON CONFLICT (handle_key) DO NOTHING`,
        handle,
        handle.toLowerCase(),
        handle,
        row.id
      );
    }
    await setState(t, 'seed:heyopenCompetitors', true);
  });
}

function mapAccount(r) {
  return {
    id: Number(r.id),
    handle: `@${r.handle}`,
    name: r.name || r.handle,
    watchlistId: r.watchlist_id === null || r.watchlist_id === undefined ? null : Number(r.watchlist_id),
    watchlistName: r.watchlist_name || null,
    source: r.source,
    starred: Boolean(Number(r.starred)),
    enabled: Boolean(Number(r.enabled)),
    listEnabled: r.list_enabled === null || r.list_enabled === undefined ? true : Boolean(Number(r.list_enabled)),
    tier: r.tier,
    followers: r.followers === null ? null : Number(r.followers),
    lastCheckedAt: r.last_checked_at,
    lastPostAt: r.last_post_at,
    postsSeen: Number(r.posts_seen || 0),
    viralHits: Number(r.viral_hits || 0),
    medianLikes: r.median_likes,
    medianViews: r.median_views,
    activeHours: parseJson(r.active_hours, null),
    readsSpent: Number(r.reads_spent || 0),
    postsToday: Number(r.posts_today || 0),
    notes: r.notes,
    createdAt: r.created_at,
    checkEveryMin: checkIntervalMin(r),
    nextCheckAt: r.last_checked_at
      ? new Date(new Date(r.last_checked_at).getTime() + checkIntervalMin(r) * 60_000).toISOString()
      : null,
  };
}

const ACCOUNT_SELECT = `
  SELECT a.*, w.name AS watchlist_name, w.enabled AS list_enabled,
    (SELECT COUNT(*) FROM engine_posts p WHERE p.account_id = a.id AND p.posted_at >= ?) AS posts_today
  FROM engine_accounts a
  LEFT JOIN engine_watchlists w ON w.id = a.watchlist_id`;

function todayStart() {
  return `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
}

export async function getAccount(id, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const r = await db.get(`${ACCOUNT_SELECT} WHERE a.id = ?`, todayStart(), Number(id));
  return r ? mapAccount(r) : null;
}

export async function listWatchlists(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const lists = (await db.all('SELECT * FROM engine_watchlists ORDER BY sort_order, name')).map((w) => ({
    id: Number(w.id),
    name: w.name,
    description: w.description,
    enabled: Boolean(Number(w.enabled)),
  }));
  const accounts = (await db.all(`${ACCOUNT_SELECT} ORDER BY a.starred DESC, lower(a.name)`, todayStart())).map(mapAccount);
  return { lists, accounts };
}

/** Accounts being watched right now (starred first). Starred stay on even if their list is paused. */
export async function getActiveWatchAccounts(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  return (
    await db.all(
      `${ACCOUNT_SELECT}
       WHERE a.enabled = 1 AND (a.starred = 1 OR w.enabled IS NULL OR w.enabled = 1) AND a.source <> 'discovered'
       ORDER BY a.starred DESC, a.viral_hits DESC, lower(a.name)`,
      todayStart()
    )
  ).map(mapAccount);
}

export async function createWatchlist({ name, description = '' }, actor, rootDir = process.cwd()) {
  const clean = String(name || '').trim().slice(0, 80);
  if (!clean) throw httpError(400, 'List name is required.');
  const db = await getDb(rootDir);
  if (await db.get('SELECT 1 AS x FROM engine_watchlists WHERE name_key = ?', clean.toLowerCase())) {
    throw httpError(409, `A list called "${clean}" already exists.`);
  }
  const order = (await db.get('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM engine_watchlists')).n;
  const row = await db.get(
    'INSERT INTO engine_watchlists (name, name_key, description, sort_order, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id',
    clean,
    clean.toLowerCase(),
    String(description).slice(0, 300),
    Number(order),
    actor?.id ?? null
  );
  return Number(row.id);
}

export async function updateWatchlist(id, patch, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const row = await db.get('SELECT * FROM engine_watchlists WHERE id = ?', Number(id));
  if (!row) throw httpError(404, 'List not found.');
  const name = typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim().slice(0, 80) : row.name;
  const description = typeof patch.description === 'string' ? patch.description.slice(0, 300) : row.description;
  const enabled = typeof patch.enabled === 'boolean' ? (patch.enabled ? 1 : 0) : Number(row.enabled);
  await db.run(
    'UPDATE engine_watchlists SET name = ?, name_key = ?, description = ?, enabled = ? WHERE id = ?',
    name,
    name.toLowerCase(),
    description,
    enabled,
    row.id
  );
  return row;
}

/** Deleting a list keeps its accounts; they become "Unsorted". */
export async function deleteWatchlist(id, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const row = await db.get('SELECT * FROM engine_watchlists WHERE id = ?', Number(id));
  if (!row) throw httpError(404, 'List not found.');
  await db.tx(async (t) => {
    await t.run('UPDATE engine_accounts SET watchlist_id = NULL WHERE watchlist_id = ?', row.id);
    await t.run('DELETE FROM engine_watchlists WHERE id = ?', row.id);
  });
  return row;
}

async function assertList(db, watchlistId) {
  if (watchlistId === null || watchlistId === undefined || watchlistId === '') return null;
  const id = Number(watchlistId);
  if (!(await db.get('SELECT 1 AS x FROM engine_watchlists WHERE id = ?', id))) throw httpError(400, 'That list does not exist.');
  return id;
}

export async function addAccount({ handle, name, watchlistId, starred = false }, actor, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const h = normalizeHandle(handle);
  const listId = await assertList(db, watchlistId);
  const existing = await db.get('SELECT * FROM engine_accounts WHERE handle_key = ?', h.toLowerCase());
  if (existing) {
    if (existing.source !== 'discovered') throw httpError(409, `@${h} is already being watched.`);
    // Promote a discovered suggestion into a real watchlist account.
    await db.run(
      `UPDATE engine_accounts SET source = 'manual', watchlist_id = ?, starred = ?, enabled = 1, tier = ?,
         name = ?, added_by = ?, updated_at = ? WHERE id = ?`,
      listId,
      starred ? 1 : 0,
      tierFor({ starred, source: 'manual' }),
      String(name || '').trim() || existing.name,
      actor?.id ?? null,
      nowIso(),
      existing.id
    );
    return Number(existing.id);
  }
  const row = await db.get(
    `INSERT INTO engine_accounts (handle, handle_key, name, watchlist_id, source, starred, tier, added_by)
     VALUES (?, ?, ?, ?, 'manual', ?, ?, ?) RETURNING id`,
    h,
    h.toLowerCase(),
    String(name || h).trim().slice(0, 80),
    listId,
    starred ? 1 : 0,
    tierFor({ starred, source: 'manual' }),
    actor?.id ?? null
  );
  return Number(row.id);
}

export async function updateAccount(id, patch, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const row = await db.get('SELECT * FROM engine_accounts WHERE id = ?', Number(id));
  if (!row) throw httpError(404, 'Account not found.');
  const starred = typeof patch.starred === 'boolean' ? patch.starred : Boolean(Number(row.starred));
  const enabled = typeof patch.enabled === 'boolean' ? patch.enabled : Boolean(Number(row.enabled));
  const watchlistId = patch.watchlistId !== undefined ? await assertList(db, patch.watchlistId) : row.watchlist_id;
  const name = typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim().slice(0, 80) : row.name;
  const notes = typeof patch.notes === 'string' ? patch.notes.slice(0, 1000) : row.notes;
  const source = row.source === 'discovered' && watchlistId ? 'manual' : row.source;
  const tier = starred ? 'S' : row.tier === 'S' ? tierFor({ starred: false, source }) : row.tier;
  await db.run(
    `UPDATE engine_accounts SET starred = ?, enabled = ?, watchlist_id = ?, name = ?, notes = ?, source = ?, tier = ?, updated_at = ?
     WHERE id = ?`,
    starred ? 1 : 0,
    enabled ? 1 : 0,
    watchlistId,
    name,
    notes,
    source,
    tier,
    nowIso(),
    row.id
  );
  return { before: row, after: await getAccount(row.id, rootDir) };
}

export async function removeAccount(id, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const row = await db.get('SELECT * FROM engine_accounts WHERE id = ?', Number(id));
  if (!row) throw httpError(404, 'Account not found.');
  await db.tx(async (t) => {
    await t.run('UPDATE engine_posts SET account_id = NULL WHERE account_id = ?', row.id);
    await t.run('DELETE FROM engine_accounts WHERE id = ?', row.id);
  });
  return row;
}

/** Map lowercase handle -> account row, for tagging fetched posts. */
export async function accountsByHandle(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const rows = await db.all('SELECT id, handle_key, starred, source FROM engine_accounts');
  return new Map(rows.map((r) => [r.handle_key, { ...r, id: Number(r.id), starred: Number(r.starred) }]));
}

/** Handles (without @) the app's own topic fetch should include as its watchlist. */
export async function watchHandlesForApp(rootDir = process.cwd()) {
  return (await getActiveWatchAccounts(rootDir)).map((a) => a.handle.replace(/^@/, ''));
}

export async function accountsById(ids, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const { sql, params } = inList(ids.map(Number));
  const rows = await db.all(`SELECT * FROM engine_accounts WHERE id IN (${sql})`, ...params);
  return new Map(rows.map((r) => [Number(r.id), r]));
}
