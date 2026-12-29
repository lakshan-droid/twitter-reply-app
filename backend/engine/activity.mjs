// Who did what, and when. Written only by the server, from the signed-in session:
// names, roles and times are never taken from the browser. Rows are only ever added;
// no route changes or deletes them.
import { getDb, nowIso, parseJson } from './db.mjs';
import { numbersFor } from './results.mjs';

export const SYSTEM_USER = { id: null, name: 'System', role: 'System' };
/** Opening the same post again within this time is the same visit, not a new event. */
const REPEAT_MS = 10 * 60_000;
const ONLINE_MS = 2 * 60_000;

/** `db` may be an open transaction, so an action and its record are saved together or not at all. */
export async function recordActivity(db, { user = SYSTEM_USER, kind = 'work', action, post = null, subject = null, detail = {}, ip = '', now = Date.now() }) {
  await db.run(
    `INSERT INTO engine_activity (at, at_ms, user_id, user_name, user_role, kind, action, platform, post_key, post_label, post_url, subject_id, subject_name, detail, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    new Date(now).toISOString(), now, user?.id ?? null, user?.name || 'System', user?.role || 'System', kind, action,
    post?.platform || null, post?.key || null, post?.label || null, post?.url || null,
    subject?.id ?? null, subject?.name || null, JSON.stringify(detail || {}), String(ip || '').slice(0, 64)
  );
}

/** For repeated actions (opening, typing a draft): one record per person, post and 10 minutes. */
export async function recordOnce(db, entry) {
  const now = entry.now ?? Date.now();
  const recent = await db.get(
    'SELECT id FROM engine_activity WHERE post_key = ? AND user_id = ? AND action = ? AND at_ms > ? LIMIT 1',
    entry.post.key, entry.user.id, entry.action, now - REPEAT_MS
  );
  if (recent) return false;
  await recordActivity(db, entry);
  return true;
}

/**
 * For sign-ins, team changes and X fetches, which must keep working when the engine database is down:
 * never throws and never holds the request for more than 3 seconds.
 */
export async function recordSafely(entry, rootDir = process.cwd()) {
  let timer;
  try {
    await Promise.race([
      getDb(rootDir).then((db) => recordActivity(db, entry)),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), 3000); }),
    ]);
  } catch (err) {
    console.warn(`[activity] could not record "${entry.action}": ${err?.message || err}`);
  } finally {
    clearTimeout(timer);
  }
}

function toEvent(r, withIp) {
  return {
    id: Number(r.id),
    at: r.at,
    userId: r.user_id === null ? null : Number(r.user_id),
    userName: r.user_name,
    userRole: r.user_role,
    kind: r.kind,
    action: r.action,
    platform: r.platform,
    postKey: r.post_key,
    postLabel: r.post_label,
    postUrl: r.post_url,
    subjectId: r.subject_id === null ? null : Number(r.subject_id),
    subjectName: r.subject_name,
    detail: parseJson(r.detail, {}),
    ...(withIp ? { ip: r.ip } : {}),
  };
}

/** Newest first. Admins see everyone; anyone else sees what they did and what was done to their own work. */
export async function listActivity(viewer, { userId, action, kind, post, before, limit } = {}, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const admin = viewer.role === 'Admin';
  const where = [];
  const params = [];
  const add = (sql, ...values) => { where.push(sql); params.push(...values); };
  if (!admin) add('(user_id = ? OR subject_id = ?)', viewer.id, viewer.id);
  if (userId) add('(user_id = ? OR subject_id = ?)', Number(userId), Number(userId));
  const actions = String(action || '').split(',').filter(Boolean).slice(0, 30);
  if (actions.length) add(`action IN (${actions.map(() => '?').join(', ')})`, ...actions);
  if (kind) add('kind = ?', String(kind));
  if (post) add('post_key = ?', String(post));
  if (Number(before) > 0) add('id < ?', Number(before));
  const size = Math.min(200, Math.max(1, Number(limit) || 50));
  const rows = await db.all(
    `SELECT * FROM engine_activity ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`,
    ...params, size + 1
  );
  return { events: rows.slice(0, size).map((r) => toEvent(r, admin)), more: rows.length > size };
}

/** Every reply that went live from this app, newest first. The whole team may see it: the replies are public. */
export async function postedHistory({ platform, account, userId, search, before, limit } = {}, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const went = "a.action IN ('posted', 'reply_verified')";
  const where = [went];
  const params = [];
  const add = (sql, ...values) => { where.push(sql); params.push(...values); };
  const like = (value) => `%${value.toLowerCase().replace(/[!%_]/g, '!$&')}%`;
  if (platform) add('a.platform = ?', String(platform));
  if (account) add("LOWER(a.detail) LIKE ? ESCAPE '!'", like(`"account":${JSON.stringify(String(account))}`));
  if (userId) add('a.subject_id = ?', Number(userId));
  const words = String(search || '').trim().slice(0, 100);
  if (words) add("(LOWER(a.detail) LIKE ? ESCAPE '!' OR LOWER(a.post_label) LIKE ? ESCAPE '!')", like(JSON.stringify(words).slice(1, -1)), like(words));
  const from = `FROM engine_activity a LEFT JOIN engine_work w ON w.post_key = a.post_key LEFT JOIN engine_own_posts o ON o.id = a.post_key WHERE `;
  const { n } = await db.get(`SELECT COUNT(*) AS n ${from}${where.join(' AND ')}`, ...params);
  if (Number(before) > 0) add('a.id < ?', Number(before));
  const size = Math.min(200, Math.max(1, Number(limit) || 30));
  const rows = await db.all(`SELECT a.*, w.draft_text, w.approver_id, o.extra AS own_extra ${from}${where.join(' AND ')} ORDER BY a.id DESC LIMIT ?`, ...params, size + 1);
  const used = await db.all(`SELECT a.platform, a.detail FROM engine_activity a WHERE ${went} ORDER BY a.id DESC LIMIT 2000`);
  const numbers = await numbersFor(rows.map((r) => parseJson(r.detail, {}).url), rootDir);
  return {
    items: rows.slice(0, size).map((r) => {
      const d = parseJson(r.detail, {});
      // On X the person who pressed Post approved it. Elsewhere the approval came first.
      const approver = r.action === 'reply_verified' ? d.openedBy : r.platform === 'x' ? r.user_id : d.approverId ?? r.approver_id;
      return {
        id: Number(r.id), at: r.at, platform: r.platform, text: d.text || r.draft_text || '', url: d.url || null, account: d.account || null, result: numbers(d.url), from: parseJson(r.own_extra, {})?.from || null,
        writerId: r.subject_id === null ? null : Number(r.subject_id), writerName: r.subject_name, approverId: approver === null || approver === undefined ? null : Number(approver),
        postKey: r.post_key, postUrl: r.post_url, postLabel: r.post_label,
      };
    }),
    more: rows.length > size,
    total: Number(n),
    platforms: [...new Set(used.map((r) => r.platform).filter(Boolean))],
    accounts: [...new Set(used.map((r) => parseJson(r.detail, {}).account).filter(Boolean))],
  };
}

/** Called on every sync; writes at most once a minute per person. */
export async function touchPresence(user, rootDir = process.cwd(), now = Date.now()) {
  const db = await getDb(rootDir);
  await db.run(
    `INSERT INTO engine_presence (user_id, user_name, last_seen_ms) VALUES (?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET user_name = excluded.user_name, last_seen_ms = excluded.last_seen_ms
     WHERE engine_presence.last_seen_ms < ?`,
    user.id, user.name, now, now - 60_000
  );
}

/** One line per person for the last `days` days. Replies count for whoever wrote them, not whoever clicked Post. */
export async function activitySummary(viewer, days = 7, rootDir = process.cwd(), now = Date.now()) {
  const db = await getDb(rootDir);
  const span = Math.min(90, Math.max(1, Number(days) || 7));
  const since = now - span * 86_400_000;
  const people = new Map();
  const person = (id, name) => {
    const key = Number(id);
    if (!people.has(key)) {
      people.set(key, { userId: key, name, opened: 0, claimed: 0, expired: 0, submitted: 0, replied: 0, rejected: 0, reviewed: 0, removed: 0, shared: 0, lastSeenAt: null, online: false });
    }
    return people.get(key);
  };
  const did = await db.all(
    `SELECT user_id, MAX(user_name) AS name, action, COUNT(*) AS n, COUNT(DISTINCT post_key) AS posts, MAX(at_ms) AS last_ms,
       SUM(CASE WHEN action = 'posted' AND platform <> 'x' AND post_key NOT LIKE 'note:own-%' THEN 1 ELSE 0 END) AS elsewhere
     FROM engine_activity WHERE at_ms >= ? AND user_id IS NOT NULL GROUP BY user_id, action`, since
  );
  const last = new Map();
  for (const r of did) {
    const p = person(r.user_id, r.name);
    if (r.action === 'opened') p.opened = Number(r.posts);
    if (r.action === 'claimed') p.claimed = Number(r.n);
    if (r.action === 'submitted') p.submitted = Number(r.n);
    if (r.action === 'removed') p.removed = Number(r.n);
    if (['suggested', 'commented', 'idea_shared', 'link_shared'].includes(r.action)) p.shared += Number(r.n);
    // On X, posting is the approval. So it is for a new post. A reply on another site is approved first, and posting is only adding the link.
    if (['posted', 'approved', 'handoff_opened', 'rejected'].includes(r.action)) p.reviewed += Number(r.n) - Number(r.elsewhere);
    last.set(p.userId, Math.max(last.get(p.userId) || 0, Number(r.last_ms)));
  }
  const received = await db.all(
    `SELECT subject_id, MAX(subject_name) AS name, action, COUNT(*) AS n FROM engine_activity
     WHERE at_ms >= ? AND subject_id IS NOT NULL AND kind = 'work' GROUP BY subject_id, action`, since
  );
  for (const r of received) {
    const p = person(r.subject_id, r.name);
    if (r.action === 'posted' || r.action === 'reply_verified') p.replied += Number(r.n);
    if (r.action === 'rejected') p.rejected = Number(r.n);
    if (r.action === 'claim_expired') p.expired = Number(r.n);
  }
  for (const r of await db.all('SELECT * FROM engine_presence')) {
    const id = Number(r.user_id);
    const seen = Number(r.last_seen_ms);
    if (seen < since && !people.has(id)) continue;
    person(id, r.user_name).online = now - seen < ONLINE_MS;
    last.set(id, Math.max(last.get(id) || 0, seen));
  }
  for (const p of people.values()) if (last.get(p.userId)) p.lastSeenAt = new Date(last.get(p.userId)).toISOString();
  const list = [...people.values()].sort((a, b) => Number(b.online) - Number(a.online) || String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || '')));
  return { days: span, people: viewer.role === 'Admin' ? list : list.filter((p) => p.userId === Number(viewer.id)), at: nowIso() };
}
