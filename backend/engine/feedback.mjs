// What people asked for or rejected, one suggestion at a time. The engine learns from it once a day,
// and rejections count from the next draft on.
import { getDb } from './db.mjs';

const DAY = 86_400_000;
const read = (r) => ({ id: Number(r.id), at: Number(r.at_ms), url: r.url, kind: r.kind, account: r.account || '', action: r.action, ask: r.ask, before: r.before_text, after: r.after_text });

/** The same post can be written with x.com or twitter.com, and with extra parts behind the address. */
export const keyOf = (url) => String(url).match(/\/status(?:es)?\/(\d+)/)?.[1] || String(url).slice(0, 500);

export async function saveFeedback({ user, url, kind, account, action, ask = '', before = '', after = '' }, rootDir = process.cwd(), now = Date.now()) {
  const db = await getDb(rootDir);
  await db.run('INSERT INTO engine_feedback (at_ms, user_id, source_key, url, kind, account, action, ask, before_text, after_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    now, Number(user.id), keyOf(url), url, kind, account, action, ask, before, after);
}

/** Posts our team does not want to build on, for one account or (without one) for all. They pass by after three days anyway. */
export async function blockedSources(rootDir = process.cwd(), now = Date.now()) {
  return (await recentFeedback({ days: 3 }, rootDir, now)).filter((f) => f.action === 'source');
}

/** Everything said about suggestions for one post, newest first. */
export async function feedbackOn(url, rootDir = process.cwd()) {
  return (await (await getDb(rootDir)).all('SELECT * FROM engine_feedback WHERE source_key = ? ORDER BY id DESC LIMIT 60', keyOf(url))).map(read);
}

export async function recentFeedback({ days = 60, limit = 400 } = {}, rootDir = process.cwd(), now = Date.now()) {
  return (await (await getDb(rootDir)).all('SELECT * FROM engine_feedback WHERE at_ms >= ? ORDER BY id DESC LIMIT ?', now - days * DAY, limit)).map((r) => ({ ...read(r), key: r.source_key }));
}
