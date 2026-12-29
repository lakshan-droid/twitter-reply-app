// Live scoring: every time we learn something new about a post (a new snapshot,
// a new model, a new day's topic heat, a hot news story) its viral chance is
// recalculated. Works in batches so it stays fast on a remote database.
import { getDb, getState, inList, nowIso, parseJson } from '../db.mjs';
import { getSettings } from '../settings.mjs';
import { buildFeatures, DEFAULT_GROWTH_CURVE, newsHeatFor } from './features.mjs';
import { heuristicModel, predict } from './model.mjs';

/** Minutes after posting when promising posts get fresh numbers. */
export const CHECKPOINTS_MIN = [5, 15, 30, 60, 120];

let cached = { id: null, model: null, loadedAt: 0 };

/** The model currently in use (falls back to the hand-tuned starting model). */
export async function getActiveModel(rootDir = process.cwd()) {
  if (cached.model && Date.now() - cached.loadedAt < 60_000) return cached;
  const db = await getDb(rootDir);
  const row = await db.get('SELECT id, params FROM engine_models WHERE active = 1 ORDER BY id DESC LIMIT 1');
  cached = row
    ? { id: Number(row.id), model: parseJson(row.params, null) || heuristicModel(), loadedAt: Date.now() }
    : { id: null, model: heuristicModel(), loadedAt: Date.now() };
  return cached;
}

export function resetModelCache() {
  cached = { id: null, model: null, loadedAt: 0 };
}

/** Everything scoring needs besides the post itself. */
export async function loadContext(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const accounts = new Map((await db.all('SELECT * FROM engine_accounts')).map((a) => [Number(a.id), { ...a, starred: Number(a.starred), labeled_posts: Number(a.labeled_posts), viral_hits: Number(a.viral_hits) }]));
  const heat = await getState(db, 'learning:topicHeat', {});
  const curve = (await getState(db, 'learning:growthCurve', null)) || DEFAULT_GROWTH_CURVE;
  const velocityProfile = await getState(db, 'learning:velocityProfile', {});
  const since = new Date(Date.now() - 12 * 3_600_000).toISOString();
  const hotStories = (
    await db.all('SELECT heat, keywords FROM engine_news_stories WHERE heat >= 1 AND last_seen_at >= ? AND dismissed = 0', since)
  ).map((s) => ({ heat: Number(s.heat), keywords: parseJson(s.keywords, []).slice(0, 6) }));
  return { accounts, topicHeat: new Map(Object.entries(heat || {})), curve, hotStories, velocityProfile };
}

/**
 * When (if ever) to look at this post again. Starred posts are followed through
 * every checkpoint; others only while they look promising. Older than 2 hours is
 * left to the daily outcome check.
 */
function nextCheckAt(post, score, starred, ageMin) {
  if (!/^\d+$/.test(String(post.x_post_id))) return null;
  if (ageMin > CHECKPOINTS_MIN[CHECKPOINTS_MIN.length - 1] + 10) return null;
  if (!starred) {
    if (ageMin > 30 && score < 0.08) return null;
    if (score < 0.2 && !post.account_id) return null;
  }
  const next = CHECKPOINTS_MIN.find((c) => c > ageMin + 1);
  return next ? new Date(post.posted_at).getTime() + next * 60_000 : null;
}

/**
 * Re-score from early history and the newest snapshot. Writes viral_score,
 * reasons, first alert time and next check; adds a prediction row for each
 * snapshot not scored before (used to grade the engine later).
 */
export async function scorePosts(postIds, rootDir = process.cwd(), ctx = null) {
  const ids = [...new Set((postIds || []).map(Number))].filter(Boolean);
  if (ids.length === 0) return [];
  const db = await getDb(rootDir);
  const context = ctx || (await loadContext(rootDir));
  const { id: modelId, model } = await getActiveModel(rootDir);
  const threshold = (await getSettings(rootDir)).viralThreshold;
  const results = [];
  const now = nowIso();

  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { sql, params } = inList(chunk);
    const posts = await db.all(`SELECT * FROM engine_posts WHERE id IN (${sql})`, ...params);
    // Keep the first ten for the cascade, plus the latest two for live acceleration.
    const snaps = await db.all(
      `SELECT * FROM (
         SELECT s.*, ROW_NUMBER() OVER (PARTITION BY post_id ORDER BY age_min, id) AS early_rank,
           ROW_NUMBER() OVER (PARTITION BY post_id ORDER BY age_min DESC, id DESC) AS recent_rank
         FROM engine_snapshots s WHERE post_id IN (${sql})
       ) ranked WHERE early_rank <= 10 OR recent_rank <= 2 ORDER BY post_id, age_min, id`, ...params
    );
    const byPost = new Map();
    for (const s of snaps) {
      const k = Number(s.post_id);
      if (!byPost.has(k)) byPost.set(k, []);
      const arr = byPost.get(k);
      arr.push(s);
    }
    const predicted = new Set(
      (await db.all(`SELECT post_id, age_min FROM engine_predictions WHERE post_id IN (${sql})`, ...params)).map(
        (r) => `${Number(r.post_id)}:${Number(r.age_min).toFixed(2)}`
      )
    );

    await db.tx(async (t) => {
      for (const post of posts) {
        const pid = Number(post.id);
        const history = byPost.get(pid) || [];
        const snap = history[history.length - 1];
        const prev = history[history.length - 2];
        if (!snap) continue;
        const account = post.account_id ? context.accounts.get(Number(post.account_id)) : null;
        const newsHeat = newsHeatFor(post.text, context.hotStories);
        const x = buildFeatures({ ...post, categories: parseJson(post.categories, []) }, snap, prev, {
          account,
          topicHeat: context.topicHeat,
          curve: context.curve,
          newsHeat,
          history,
          velocityProfile: context.velocityProfile,
        });
        const { p, reasons } = predict(model, x);
        const ageMin = (Date.now() - new Date(post.posted_at).getTime()) / 60_000;
        const starred = Boolean(account?.starred);
        // When we first had enough evidence (the moment this snapshot was taken).
        const evidenceAt = new Date(new Date(post.posted_at).getTime() + Number(snap.age_min) * 60_000).toISOString();
        const crossed = !post.first_alert_at && p >= threshold;
        await t.run(
          `UPDATE engine_posts SET viral_score = ?, score_at = ?, score_reasons = ?, first_alert_at = ?, next_check_at = ? WHERE id = ?`,
          p,
          now,
          JSON.stringify(reasons),
          crossed ? evidenceAt : post.first_alert_at,
          nextCheckAt(post, p, starred, ageMin),
          pid
        );
        const key = `${pid}:${Number(snap.age_min).toFixed(2)}`;
        if (!predicted.has(key)) {
          await t.run(
            'INSERT INTO engine_predictions (post_id, age_min, model, score, news_heat) VALUES (?, ?, ?, ?, ?)',
            pid,
            Number(snap.age_min),
            modelId ? `model-${modelId}` : 'heuristic',
            p,
            newsHeat
          );
          predicted.add(key);
        }
        results.push({ id: pid, p, reasons, crossed });
      }
    });
  }
  return results;
}

/** Re-score every post from the last `hours` hours (no X reads). */
export async function rescoreRecent(hours = 6, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const since = new Date(Date.now() - hours * 3_600_000).toISOString();
  const ids = (await db.all('SELECT id FROM engine_posts WHERE posted_at >= ?', since)).map((r) => Number(r.id));
  return scorePosts(ids, rootDir);
}
