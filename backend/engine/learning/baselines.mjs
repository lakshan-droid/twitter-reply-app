import { getDb, setState } from '../db.mjs';
import { engagement, followerTier, velocityBucket, VELOCITY_BUCKETS } from './features.mjs';

const PRIOR_WEIGHT = 5;

export function moments(values) {
  if (!values.length) return { n: 0, mean: 0, variance: 0 };
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return { n: values.length, mean, variance };
}

export function shrinkMean(n, mean, prior) {
  return prior === null ? null : (n * mean + PRIOR_WEIGHT * prior) / (n + PRIOR_WEIGHT);
}

/** Index once so leaving one post out also removes it from the prior. */
export function baselineIndex(posts) {
  const accounts = new Map();
  const tiers = new Map();
  for (const post of posts) {
    const id = Number(post.account_id);
    const tier = followerTier(post.author_followers);
    if (!accounts.has(id)) accounts.set(id, []);
    if (!tiers.has(tier)) tiers.set(tier, []);
    accounts.get(id).push(post);
    tiers.get(tier).push(post);
  }
  return { posts, accounts, tiers };
}

export function baselineFor(index, accountId, followers, excludeId = null) {
  const others = (rows) => rows.filter((r) => excludeId === null || Number(r.id) !== Number(excludeId));
  const stats = (rows) => moments(rows.map((r) => Math.log1p(Math.max(0, Number(r.outcome_engagement)))));
  const own = stats(others(index.accounts.get(Number(accountId)) || []));
  const tier = others(index.tiers.get(followerTier(followers)) || []);
  const prior = stats(tier.length >= 20 ? tier : others(index.posts));
  return { baseline_log_eng: shrinkMean(own.n, own.mean, prior.n ? prior.mean : null), baseline_n: own.n };
}

/** Each observation belongs to just one bucket, even where ranges overlap. */
export function velocityProfiles(snapshots) {
  const global = new Map();
  const accounts = new Map();
  for (const snap of snapshots) {
    const bucket = velocityBucket(Number(snap.age_min));
    if (bucket === null) continue;
    const value = Math.log1p(Math.max(0, engagement(snap)) / Number(snap.age_min));
    if (!global.has(bucket)) global.set(bucket, []);
    global.get(bucket).push(value);
    if (snap.account_id === null || snap.account_id === undefined) continue;
    const id = Number(snap.account_id);
    if (!accounts.has(id)) accounts.set(id, new Map());
    const mine = accounts.get(id);
    if (!mine.has(bucket)) mine.set(bucket, []);
    mine.get(bucket).push(value);
  }
  const globalProfile = {};
  for (const [bucket, values] of global) {
    const stats = moments(values);
    globalProfile[bucket] = { ...stats, sd: Math.max(0.25, Math.sqrt(stats.variance)) };
  }
  const accountProfiles = new Map();
  for (const [id, buckets] of accounts) {
    const profile = {};
    for (const bucket of VELOCITY_BUCKETS) {
      const prior = globalProfile[bucket];
      if (!prior) continue;
      const own = moments(buckets.get(bucket) || []);
      const variance = shrinkMean(own.n, own.variance, prior.variance);
      profile[bucket] = { n: own.n, mean: shrinkMean(own.n, own.mean, prior.mean), variance, sd: Math.max(0.25, Math.sqrt(variance)) };
    }
    accountProfiles.set(id, profile);
  }
  return { globalProfile, accountProfiles };
}

export async function updateEmpiricalBaselines(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const posts = await db.all(
    `SELECT id, account_id, author_followers, outcome_engagement FROM engine_posts
     WHERE is_viral IS NOT NULL AND outcome_engagement IS NOT NULL AND posted_at >= ?`, since
  );
  const snapshots = await db.all(
    `SELECT s.*, p.account_id FROM engine_snapshots s JOIN engine_posts p ON p.id = s.post_id
     WHERE p.posted_at >= ? AND s.age_min >= ? AND s.age_min <= ? AND s.taken_at <= ?`,
    since, 3, 168, new Date().toISOString()
  );
  const index = baselineIndex(posts);
  const { globalProfile, accountProfiles } = velocityProfiles(snapshots);
  const accounts = await db.all('SELECT id, followers FROM engine_accounts');
  await db.tx(async (t) => {
    for (const account of accounts) {
      const baseline = baselineFor(index, account.id, account.followers);
      const profile = accountProfiles.get(Number(account.id));
      await t.run('UPDATE engine_accounts SET baseline_log_eng = ?, baseline_n = ?, velocity_profile = ? WHERE id = ?',
        baseline.baseline_log_eng, baseline.baseline_n, profile ? JSON.stringify(profile) : null, account.id);
    }
    await setState(t, 'learning:velocityProfile', globalProfile);
  });
}
