import { getDb, nowIso } from '../db.mjs';
import { getSettings } from '../settings.mjs';

/** Queue recent signals once, including predictions made after a post was first seen. */
export async function detectEvents(rootDir = process.cwd()) {
  const settings = await getSettings(rootDir);
  if (!settings.agentEnabled) return;
  const db = await getDb(rootDir);
  const at = nowIso();
  const since = (minutes) => new Date(Date.parse(at) - minutes * 60_000).toISOString();
  let queued = 0;
  const add = async (kind, key, post, story, detail) => {
    const result = await db.run(`INSERT INTO engine_agent_events
      (kind, dedupe_key, post_id, story_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (kind, dedupe_key) DO NOTHING`, kind, String(key), post, story, JSON.stringify(detail), at);
    queued += Number(result.changes);
  };
  const posts = await db.all(`SELECT p.id, p.author_handle, p.posted_at, p.viral_score, a.starred
    FROM engine_posts p LEFT JOIN engine_accounts a ON a.id = p.account_id
    WHERE p.posted_at >= ? AND p.posted_at <= ?`, since(360), at);
  for (const post of posts) {
    const detail = { score: Number(post.viral_score || 0), handle: post.author_handle };
    if (Number(post.starred) && post.posted_at >= since(180)) {
      await add('starred_post', post.id, post.id, null, detail);
    }
    if (post.viral_score != null && Number(post.viral_score) >= Number(settings.viralThreshold)) {
      await add('crossed_threshold', post.id, post.id, null, detail);
    }
  }
  // Only recent predictions drive work; the predecessor may predate this window.
  const predictions = await db.all(`SELECT r.*, p.author_handle,
    (SELECT old.score FROM engine_predictions old WHERE old.post_id = r.post_id
      AND (old.made_at < r.made_at OR (old.made_at = r.made_at AND old.id < r.id))
      ORDER BY old.made_at DESC, old.id DESC LIMIT 1) AS previous_score
    FROM engine_predictions r JOIN engine_posts p ON p.id = r.post_id
    WHERE r.made_at >= ? AND r.made_at <= ? AND p.posted_at >= ? AND p.posted_at <= ?
    ORDER BY r.made_at, r.id`, since(15), at, since(360), at);
  for (const row of predictions) {
    if (row.previous_score == null || Number(row.score) - Number(row.previous_score) < 0.2 - 1e-10) continue;
    await add('score_jump', `${row.post_id}:${row.made_at.slice(0, 13)}`, row.post_id, null,
      { score: Number(row.score), previous_score: Number(row.previous_score), handle: row.author_handle });
  }
  const stories = await db.all(`SELECT id, heat FROM engine_news_stories
    WHERE last_seen_at >= ? AND last_seen_at <= ? AND heat >= 3 AND dismissed = 0`, since(15), at);
  for (const story of stories) await add('hot_story', story.id, null, story.id, { score: Number(story.heat) });
  return queued ? `queued ${queued} agent event(s)` : undefined;
}
