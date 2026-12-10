import { getDb, parseJson } from './db.mjs';
import { tokenize } from './news/text.mjs';

const DAY = 86_400_000;
const nullableNumber = (value) => value == null ? null : Number(value);

/** Cache at most 500 missing token lists, in short transactions. */
export async function indexPostTerms(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  let indexed = 0;
  for (let batch = 0; batch < 5; batch += 1) {
    const rows = await db.all('SELECT id, text FROM engine_posts WHERE terms IS NULL ORDER BY posted_at DESC, id DESC LIMIT 100');
    if (!rows.length) break;
    await db.tx(async (t) => {
      for (const row of rows) {
        const result = await t.run('UPDATE engine_posts SET terms = ? WHERE id = ? AND terms IS NULL', JSON.stringify(tokenize(row.text)), row.id);
        indexed += Number(result.changes);
      }
    });
  }
  return indexed;
}

// Keep the first prediction separate from the current score and the eventual outcome.
export const FIRST_SCORE_SQL = `(SELECT pr.score FROM engine_predictions pr WHERE pr.post_id = p.id
  ORDER BY pr.made_at, pr.id LIMIT 1)`;

export function memoryPost(row) {
  return {
    x_post_id: row.x_post_id,
    account_id: nullableNumber(row.account_id),
    author: row.author_handle,
    untrusted_text: { text: row.text, author_name: row.author_name },
    posted_at: row.posted_at,
    url: row.tweet_url,
    is_viral: nullableNumber(row.is_viral),
    outcome_engagement: nullableNumber(row.outcome_engagement),
    viral_reason: row.viral_reason,
    viral_score: nullableNumber(row.first_viral_score),
    current_viral_score: nullableNumber(row.viral_score),
  };
}

function bounded(value, fallback, max) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(1, Math.min(max, Math.floor(n))) : fallback;
}

/** Binary TF-IDF: tokenize de-duplicates words, so term frequency is presence. */
export async function findSimilarPosts({ text, accountId, limit = 8, days = 60 }, rootDir = process.cwd()) {
  const query = tokenize(text);
  if (!query.length) return [];
  await indexPostTerms(rootDir);
  const db = await getDb(rootDir);
  const now = Date.now();
  const candidatesSince = new Date(now - bounded(days, 60, 3650) * DAY).toISOString();
  const corpusSince = new Date(now - 60 * DAY).toISOString();
  const rows = await db.all(
    `SELECT p.*, ${FIRST_SCORE_SQL} AS first_viral_score FROM engine_posts p
     WHERE p.posted_at >= ? AND p.posted_at <= ? ORDER BY p.posted_at DESC, p.id DESC`,
    candidatesSince < corpusSince ? candidatesSince : corpusSince, new Date(now).toISOString()
  );
  const frequencies = new Map();
  let documents = 0;
  const tokenLists = rows.map((row) => {
    const cached = parseJson(row.terms, null);
    // Uncached rows still participate in IDF; only persistence is capped per call.
    const terms = Array.isArray(cached) ? [...new Set(cached)] : tokenize(row.text);
    if (row.posted_at >= corpusSince) {
      documents += 1;
      for (const term of terms) frequencies.set(term, (frequencies.get(term) || 0) + 1);
    }
    return terms;
  });
  const idf = (term) => 1 + Math.log((1 + documents) / (1 + (frequencies.get(term) || 0)));
  const queryWeights = new Map(query.map((term) => [term, idf(term)]));
  const queryNorm = Math.sqrt([...queryWeights.values()].reduce((sum, w) => sum + w * w, 0));
  const matches = [];
  rows.forEach((row, i) => {
    if (row.posted_at < candidatesSince || (accountId != null && Number(row.account_id) !== Number(accountId))) return;
    let dot = 0;
    let norm = 0;
    for (const term of tokenLists[i]) {
      const weight = idf(term);
      dot += weight * (queryWeights.get(term) || 0);
      norm += weight * weight;
    }
    if (dot > 0 && norm > 0) matches.push({ ...memoryPost(row), similarity: Math.min(1, dot / (queryNorm * Math.sqrt(norm))) });
  });
  return matches.sort((a, b) => b.similarity - a.similarity || b.posted_at.localeCompare(a.posted_at)).slice(0, bounded(limit, 8, 100));
}

export async function accountProfile(accountId, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const account = await db.get('SELECT * FROM engine_accounts WHERE id = ?', Number(accountId));
  if (!account) return null;
  const recent = await db.all(
    `SELECT p.*, ${FIRST_SCORE_SQL} AS first_viral_score FROM engine_posts p WHERE p.account_id = ?
     ORDER BY p.posted_at DESC, p.id DESC LIMIT 20`, Number(accountId)
  );
  const labeled = Number(account.labeled_posts || 0);
  const hits = Number(account.viral_hits || 0);
  return {
    id: Number(account.id), handle: account.handle,
    untrusted_text: { name: account.name },
    baseline: {
      log_engagement: nullableNumber(account.baseline_log_eng), samples: Number(account.baseline_n || 0),
      median_engagement: nullableNumber(account.median_engagement),
      median_likes: nullableNumber(account.median_likes), median_views: nullableNumber(account.median_views),
    },
    hit_rate: labeled ? hits / labeled : null,
    viral_hits: hits, labeled_posts: labeled,
    active_hours: parseJson(account.active_hours, null),
    tier: account.tier, starred: Boolean(Number(account.starred)),
    recent_posts: recent.map(memoryPost),
  };
}
