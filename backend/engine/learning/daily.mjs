// The daily learning loop. Runs once per UTC day (worker) or on demand (Admin).
//
//  1. Label outcomes: did yesterday's posts really go viral?
//  2. Grade ourselves: how good were the predictions made in their first minutes?
//  3. Update every account's baseline (usual engagement, hit rate, active hours)
//     and move watchlist accounts between tier A and B.
//  4. Measure how posts grow over time (the curve used for "ahead of pace").
//  5. Compare the latest day with the 7 days before it (topics, hooks, formats,
//     hours, follower tiers). Hot topics feed back into scoring.
//  6. Retrain; keep the new model only if it beats the current one on newest data.
//  7. Write the daily report (one row per day = the learning curve).
import { getDb, getState, inList, nowIso, parseJson, setState, utcDay } from '../db.mjs';
import { writeAudit } from '../audit.mjs';
import { getSettings } from '../settings.mjs';
import { buildFeatures, DEFAULT_GROWTH_CURVE, engagement, FEATURE_NAMES, followerTier, hourBucket } from './features.mjs';
import { evaluate, heuristicModel, keepUntested, MIN_POSITIVES, MIN_SAMPLES, predict, trainLogistic } from './model.mjs';
import { loadContext, rescoreRecent, resetModelCache } from './scoring.mjs';
import { MIN_TREE_POSITIVES, MIN_TREE_SAMPLES, trainTrees } from './trees.mjs';
import { baselineFor, baselineIndex, updateEmpiricalBaselines, velocityProfiles } from './baselines.mjs';
import { fitIsotonic } from './calibration.mjs';
import { learnReplyEffects } from '../opportunity.mjs';
import { editLessons, learnFromEdits } from './edits.mjs';
import { LEARNING_READS_USD } from './lean.mjs';

const DAY_MS = 86_400_000;
/** A post's numbers are treated as final once a snapshot is at least this old. */
const FINAL_AGE_MIN = 20 * 60;

function median(values) {
  const a = values.map(Number).filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
  if (a.length === 0) return null;
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

function percentile(values, q) {
  const a = values.map(Number).filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
  if (a.length === 0) return null;
  return a[Math.min(a.length - 1, Math.floor(q * a.length))];
}

function medianWithout(values, skipIndex) {
  return median(values.filter((_, i) => i !== skipIndex));
}

/** Snapshots for many posts at once, grouped by post id (ordered by age). */
async function snapshotsFor(db, postIds, maxAge = null) {
  const out = new Map();
  for (let i = 0; i < postIds.length; i += 300) {
    const { sql, params } = inList(postIds.slice(i, i + 300));
    const rows = await db.all(
      `SELECT * FROM engine_snapshots WHERE post_id IN (${sql})${maxAge !== null ? ' AND age_min <= ?' : ''} ORDER BY post_id, age_min`,
      ...params,
      ...(maxAge !== null ? [maxAge] : [])
    );
    for (const r of rows) {
      const k = Number(r.post_id);
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(r);
    }
  }
  return out;
}

// ---------------------------------------------------------------- 1. outcomes

/**
 * Did a post go viral, relative to what is normal for it?
 *  - 1M+ views or 10K+ likes; or
 *  - breakout: account under 50K followers reaching 10x its followers (and 50K+) in views; or
 *  - 3x+ the account's usual engagement (when we know the account well); or
 *  - top 10% for its follower tier over the last 30 days.
 */
export function judgeOutcome(post, finalSnap, account, tierP90) {
  const eng = engagement(finalSnap);
  const views = Number(finalSnap.views) || 0;
  const likes = Number(finalSnap.likes) || 0;
  const followers = Number(post.author_followers) || 0;
  if (views >= 1_000_000) return { viral: true, reason: '1M+ views', eng };
  if (likes >= 10_000) return { viral: true, reason: '10K+ likes', eng };
  if (followers > 0 && followers < 50_000 && views >= Math.max(50_000, 10 * followers)) {
    return { viral: true, reason: 'Breakout: 10x its follower count in views', eng };
  }
  if (account?.baseline_log_eng !== null && account?.baseline_log_eng !== undefined && Number(account.baseline_n) >= 3) {
    const usual = Math.expm1(Number(account.baseline_log_eng));
    if (eng >= 3 * usual && eng >= 50) {
      return { viral: true, reason: usual > 0 ? `${(eng / usual).toFixed(1)}x this account's usual engagement` : 'Above this account\'s usual engagement', eng };
    }
    return { viral: false, reason: 'Normal for this account', eng };
  }
  if (account && account.labeled_posts >= 8 && account.median_engagement > 0) {
    if (eng >= 3 * account.median_engagement && eng >= 50) {
      return { viral: true, reason: `${(eng / account.median_engagement).toFixed(1)}x this account’s usual engagement`, eng };
    }
    return { viral: false, reason: 'Normal for this account', eng };
  }
  if (tierP90 !== null && tierP90 !== undefined && eng >= tierP90 && eng >= 50) {
    return { viral: true, reason: 'Top 10% for its follower tier', eng };
  }
  return { viral: false, reason: tierP90 === null ? 'Below absolute thresholds' : 'Below its tier’s top 10%', eng };
}

/**
 * Label every post whose numbers are final. Two passes, so even the first batch can
 * be judged: record every final engagement, then compare each post with the
 * account's other posts and its follower tier (always leaving the post itself out).
 */
export async function labelOutcomes(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const candidates = await db.all(
    `SELECT p.* FROM engine_posts p
     WHERE p.is_viral IS NULL AND EXISTS (SELECT 1 FROM engine_snapshots s WHERE s.post_id = p.id AND s.age_min >= ?)`,
    FINAL_AGE_MIN
  );
  if (candidates.length === 0) return [];

  const snaps = await snapshotsFor(db, candidates.map((c) => Number(c.id)));
  const finals = new Map();
  await db.tx(async (t) => {
    for (const post of candidates) {
      const list = snaps.get(Number(post.id)) || [];
      const finalSnap = list[list.length - 1];
      finals.set(Number(post.id), finalSnap);
      await t.run('UPDATE engine_posts SET outcome_engagement = ? WHERE id = ?', engagement(finalSnap), post.id);
    }
  });

  const since60 = new Date(Date.now() - 60 * DAY_MS).toISOString();
  const since30 = new Date(Date.now() - 30 * DAY_MS).toISOString();
  const pool = await db.all(
    'SELECT id, account_id, author_followers, outcome_engagement, posted_at FROM engine_posts WHERE outcome_engagement IS NOT NULL AND posted_at >= ?',
    since60
  );
  const byAccount = new Map();
  const byTier = new Map();
  for (const r of pool) {
    if (r.account_id) {
      const k = Number(r.account_id);
      if (!byAccount.has(k)) byAccount.set(k, []);
      byAccount.get(k).push(r);
    }
    if (r.posted_at >= since30) {
      const t = followerTier(r.author_followers);
      if (!byTier.has(t)) byTier.set(t, []);
      byTier.get(t).push(Number(r.outcome_engagement));
    }
  }
  const tierP90 = new Map([...byTier].map(([t, v]) => [t, v.length >= 30 ? percentile(v, 0.9) : null]));
  const index = baselineIndex(pool);

  const labelled = [];
  await db.tx(async (t) => {
    for (const post of candidates) {
      let baseline = null;
      const mine = post.account_id ? byAccount.get(Number(post.account_id)) || [] : [];
      if (mine.length > 1) {
        const values = mine.map((r) => Number(r.outcome_engagement));
        const self = mine.findIndex((r) => Number(r.id) === Number(post.id));
        baseline = {
          labeled_posts: mine.length - (self >= 0 ? 1 : 0),
          median_engagement: medianWithout(values, self),
          ...baselineFor(index, post.account_id, post.author_followers, post.id),
        };
      }
      const verdict = judgeOutcome(post, finals.get(Number(post.id)), baseline, tierP90.get(followerTier(post.author_followers)) ?? null);
      await t.run(
        'UPDATE engine_posts SET outcome_engagement = ?, outcome_at = ?, is_viral = ?, viral_reason = ?, next_check_at = NULL WHERE id = ?',
        verdict.eng,
        nowIso(),
        verdict.viral ? 1 : 0,
        verdict.reason,
        post.id
      );
      labelled.push({ id: Number(post.id), viral: verdict.viral, handle: post.author_handle, accountId: post.account_id });
    }
  });
  return labelled;
}

/** Authors we do not watch whose posts went viral become "Discovered" suggestions. */
async function suggestDiscoveredAccounts(db, labelled) {
  let added = 0;
  for (const l of labelled) {
    if (!l.viral || l.accountId) continue;
    const handle = String(l.handle || '').replace(/^@/, '');
    if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) continue;
    const res = await db.run(
      `INSERT INTO engine_accounts (handle, handle_key, name, source, tier, enabled) VALUES (?, ?, ?, 'discovered', 'C', 1)
       ON CONFLICT (handle_key) DO NOTHING`,
      handle,
      handle.toLowerCase(),
      handle
    );
    if (res.changes > 0) added += 1;
    const acc = await db.get('SELECT id FROM engine_accounts WHERE handle_key = ?', handle.toLowerCase());
    if (acc) {
      await db.run('UPDATE engine_posts SET account_id = ? WHERE account_id IS NULL AND lower(author_handle) = ?', acc.id, `@${handle.toLowerCase()}`);
    }
  }
  return added;
}

// ---------------------------------------------------------------- 3. baselines & tiers

export async function updateBaselines(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const since = new Date(Date.now() - 60 * DAY_MS).toISOString();
  const rows = await db.all(
    'SELECT account_id, likes, views, outcome_engagement, is_viral, posted_at FROM engine_posts WHERE account_id IS NOT NULL AND posted_at >= ?',
    since
  );
  const byAcc = new Map();
  for (const r of rows) {
    const k = Number(r.account_id);
    if (!byAcc.has(k)) byAcc.set(k, []);
    byAcc.get(k).push(r);
  }
  const accounts = await db.all('SELECT id FROM engine_accounts');
  await db.tx(async (t) => {
    for (const a of accounts) {
      const posts = byAcc.get(Number(a.id)) || [];
      const labelled = posts.filter((p) => p.is_viral !== null && p.is_viral !== undefined);
      const hours = new Array(24).fill(0);
      for (const p of posts) hours[new Date(p.posted_at).getUTCHours()] += 1;
      await t.run(
        `UPDATE engine_accounts SET median_engagement = ?, labeled_posts = ?, viral_hits = ?, median_likes = ?, median_views = ?,
           active_hours = ?, updated_at = ? WHERE id = ?`,
        median(labelled.map((p) => p.outcome_engagement)),
        labelled.length,
        labelled.filter((p) => Number(p.is_viral) === 1).length,
        median(labelled.map((p) => p.likes)),
        median(labelled.map((p) => p.views)),
        JSON.stringify(hours),
        nowIso(),
        a.id
      );
    }
  });
}

/**
 * Watchlist accounts: the top quarter by viral hit rate goes to tier A (every 5 min),
 * the rest to B (every 15 min). Needs 5+ labelled posts. Starred stay S, discovered C.
 */
export async function retierAccounts(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const rows = await db.all(`SELECT id, handle, tier, labeled_posts, viral_hits FROM engine_accounts WHERE starred = 0 AND source <> 'discovered'`);
  const rated = rows
    .filter((r) => Number(r.labeled_posts) >= 5)
    .map((r) => ({ ...r, rate: (Number(r.viral_hits) + 0.5) / (Number(r.labeled_posts) + 5) }));
  const topQuarter = new Set(
    [...rated]
      .sort((a, b) => b.rate - a.rate)
      .slice(0, Math.ceil(rated.length / 4))
      .map((r) => Number(r.id))
  );
  const changes = [];
  for (const r of rows) {
    const rr = rated.find((x) => Number(x.id) === Number(r.id));
    const next = rr ? (topQuarter.has(Number(r.id)) ? 'A' : 'B') : r.tier === 'A' ? 'A' : 'B';
    if (next !== r.tier) {
      await db.run('UPDATE engine_accounts SET tier = ?, updated_at = ? WHERE id = ?', next, nowIso(), r.id);
      changes.push({ handle: `@${r.handle}`, from: r.tier, to: next });
    }
  }
  return changes;
}

// ---------------------------------------------------------------- 4. growth curve

function growthCurveFrom(rows) {
  const curve = DEFAULT_GROWTH_CURVE.map(([age, share]) => {
    const shares = rows
      .filter((r) => Number(r.age_min) >= age * 0.6 && Number(r.age_min) <= age * 1.4)
      .map((r) => Math.min(1, engagement(r) / Number(r.outcome_engagement)));
    const m = shares.length >= 30 ? median(shares) : null;
    return [age, m ?? share];
  });
  for (let i = 1; i < curve.length; i += 1) curve[i][1] = Math.max(curve[i][1], curve[i - 1][1]);
  curve[curve.length - 1][1] = 1;
  return curve;
}

export async function learnGrowthCurve(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const rows = await db.all(
    `SELECT s.age_min, s.likes, s.reposts, s.replies, s.quotes, s.bookmarks, p.outcome_engagement
     FROM engine_snapshots s JOIN engine_posts p ON p.id = s.post_id
     WHERE p.outcome_engagement > 20 AND s.age_min < ?`,
    FINAL_AGE_MIN
  );
  const curve = growthCurveFrom(rows);
  await setState(db, 'learning:growthCurve', curve);
  return curve;
}

// ---------------------------------------------------------------- 5. patterns

const DIMENSIONS = {
  topic: (p) => parseJson(p.categories, []),
  hook: (p) => (p.hook ? [p.hook] : []),
  format: (p) => (p.format ? [p.format] : []),
  type: (p) => (p.post_type ? [p.post_type] : []),
  hour: (p) => [hourBucket(new Date(p.posted_at).getUTCHours())],
  tier: (p) => [followerTier(p.author_followers)],
};

function groupStats(posts, keyFn) {
  const groups = new Map();
  for (const p of posts) {
    for (const k of keyFn(p)) {
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(p);
    }
  }
  const out = {};
  for (const [k, list] of groups) {
    const viral = list.filter((p) => Number(p.is_viral) === 1).length;
    out[k] = { n: list.length, viral, rate: viral / list.length, medianEngagement: median(list.map((p) => p.outcome_engagement)) };
  }
  return out;
}

/** Latest labelled day vs the 7 days before it. lift: vs average (1 = average); change: >0 rising. */
function patternsFrom(posts, now) {
  const latestStart = new Date(now - 2 * DAY_MS).toISOString();
  const latestEnd = new Date(now - DAY_MS).toISOString();
  const prevStart = new Date(now - 9 * DAY_MS).toISOString();
  const all = posts.filter((p) => p.posted_at >= prevStart && p.posted_at < latestEnd);
  const latest = all.filter((p) => p.posted_at >= latestStart);
  const previous = all.filter((p) => p.posted_at < latestStart);
  const latestViral = latest.filter((p) => Number(p.is_viral) === 1).length;
  const overallSmoothed = (latestViral + 0.5) / (latest.length + 5);
  const result = {
    window: { latestStart, latestEnd, previousStart: prevStart },
    overallRate: latest.length ? latestViral / latest.length : 0,
    latestCount: latest.length,
    previousCount: previous.length,
    dimensions: {},
  };
  const heat = {};
  for (const [dim, fn] of Object.entries(DIMENSIONS)) {
    const a7 = groupStats(latest, fn);
    const b7 = groupStats(previous, fn);
    const rows = [];
    for (const k of new Set([...Object.keys(a7), ...Object.keys(b7)])) {
      const a = a7[k] || { n: 0, viral: 0, rate: 0, medianEngagement: null };
      const b = b7[k] || { n: 0, viral: 0, rate: 0, medianEngagement: null };
      const ra = (a.viral + 0.5) / (a.n + 5);
      const rb = (b.viral + 0.5) / (b.n + 5);
      const row = { value: k, latest: a, previous: b, lift: a.n > 0 ? Number((ra / overallSmoothed).toFixed(2)) : null, change: Number(Math.log(ra / rb).toFixed(2)) };
      rows.push(row);
      if (dim === 'topic') heat[k] = row.change;
    }
    rows.sort((x, y) => y.latest.n - x.latest.n);
    result.dimensions[dim] = rows;
  }
  return { result, heat };
}

export async function comparePatterns(rootDir = process.cwd(), now = Date.now()) {
  const db = await getDb(rootDir);
  const posts = await db.all(
    'SELECT categories, hook, format, post_type, posted_at, author_followers, is_viral, outcome_engagement FROM engine_posts WHERE is_viral IS NOT NULL AND posted_at >= ? AND posted_at < ?',
    new Date(now - 9 * DAY_MS).toISOString(), new Date(now - DAY_MS).toISOString()
  );
  const { result, heat } = patternsFrom(posts, now);
  await setState(db, 'learning:topicHeat', heat);
  return result;
}

async function accountMovers(db) {
  return (
    await db.all(
      `SELECT handle, name, starred, labeled_posts, viral_hits, median_engagement FROM engine_accounts
       WHERE labeled_posts > 0 ORDER BY (viral_hits + 0.5) * 1.0 / (labeled_posts + 5) DESC LIMIT 15`
    )
  ).map((a) => ({
    handle: `@${a.handle}`,
    name: a.name,
    starred: Boolean(Number(a.starred)),
    labeledPosts: Number(a.labeled_posts),
    viralHits: Number(a.viral_hits),
    hitRate: Number(((Number(a.viral_hits) + 0.5) / (Number(a.labeled_posts) + 5)).toFixed(3)),
    medianEngagement: a.median_engagement,
  }));
}

// ---------------------------------------------------------------- 6. training

/** Training examples: labelled posts at each early look (first 3 hours, up to 4 looks). */
async function buildTrainingSet(db, ctx, days = 45) {
  const since = new Date(Date.now() - days * DAY_MS).toISOString();
  const priorSince = new Date(Date.now() - (days + 60) * DAY_MS).toISOString();
  const historyPosts = await db.all(
    `SELECT p.*, (SELECT MAX(s.taken_at) FROM engine_snapshots s WHERE s.post_id = p.id AND s.age_min >= ?) AS known_at
     FROM engine_posts p WHERE p.is_viral IS NOT NULL AND p.posted_at >= ?`, FINAL_AGE_MIN, priorSince
  );
  const posts = historyPosts.filter((p) => p.posted_at >= since);
  const snaps = await snapshotsFor(db, historyPosts.map((p) => Number(p.id)), FINAL_AGE_MIN - 1);
  const allSnaps = historyPosts.flatMap((p) => (snaps.get(Number(p.id)) || []).map((s) => ({ ...s, account_id: p.account_id })));
  // The news heat written down when each look was scored. Looks from before that was kept count as "no news".
  const heatAt = new Map();
  for (let i = 0; i < posts.length; i += 300) {
    const { sql, params } = inList(posts.slice(i, i + 300).map((p) => Number(p.id)));
    for (const r of await db.all(`SELECT post_id, age_min, news_heat FROM engine_predictions WHERE news_heat > 0 AND post_id IN (${sql})`, ...params)) {
      heatAt.set(`${Number(r.post_id)}:${Number(r.age_min).toFixed(2)}`, Number(r.news_heat));
    }
  }
  const daysContext = new Map();
  const samples = [];
  for (const post of posts) {
    // Rebuild priors from before this day; today's final outcomes cannot explain an early look.
    const start = `${post.posted_at.slice(0, 10)}T00:00:00.000Z`;
    if (!daysContext.has(start)) {
      const oldest = new Date(new Date(start).getTime() - 60 * DAY_MS).toISOString();
      const prior = historyPosts.filter((p) => p.known_at && p.known_at < start && p.posted_at >= oldest);
      const available = allSnaps.filter((s) => s.taken_at < start && s.taken_at >= oldest);
      const outcomes = new Map(prior.map((p) => [Number(p.id), Number(p.outcome_engagement)]));
      const growth = available.filter((s) => outcomes.get(Number(s.post_id)) > 20)
        .map((s) => ({ ...s, outcome_engagement: outcomes.get(Number(s.post_id)) }));
      daysContext.set(start, {
        index: baselineIndex(prior),
        ...velocityProfiles(available),
        curve: growthCurveFrom(growth),
        topicHeat: new Map(Object.entries(patternsFrom(prior, new Date(start).getTime()).heat)),
      });
    }
    const historical = daysContext.get(start);
    const stored = post.account_id ? ctx.accounts.get(Number(post.account_id)) : null;
    const own = historical.index.accounts.get(Number(post.account_id)) || [];
    const account = stored ? { ...stored,
      ...baselineFor(historical.index, post.account_id, post.author_followers),
      median_engagement: median(own.map((p) => p.outcome_engagement)),
      labeled_posts: own.length,
      viral_hits: own.filter((p) => Number(p.is_viral) === 1).length,
      velocity_profile: historical.accountProfiles.get(Number(post.account_id)) || null,
    } : null;
    const ageDays = (Date.now() - new Date(post.posted_at).getTime()) / DAY_MS;
    const w = Math.pow(0.5, ageDays / 14);
    const picked = (snaps.get(Number(post.id)) || []).filter((s) => Number(s.age_min) <= 180).slice(0, 4);
    picked.forEach((snap, i) => {
      samples.push({
        x: buildFeatures({ ...post, categories: parseJson(post.categories, []) }, snap, i > 0 ? picked[i - 1] : null, {
          account,
          curve: historical.curve,
          topicHeat: historical.topicHeat,
          newsHeat: heatAt.get(`${Number(post.id)}:${Number(snap.age_min).toFixed(2)}`),
          history: picked.filter((s) => Number(s.age_min) <= Number(snap.age_min)),
          velocityProfile: historical.globalProfile,
        }),
        y: Number(post.is_viral),
        w,
        t: post.posted_at,
        postId: Number(post.id),
        age: Number(snap.age_min),
      });
    });
  }
  return samples;
}

function scoreWith(model, samples) {
  return samples.map((s) => ({ p: predict(model, s.x).p, y: s.y, postId: s.postId, age: s.age }));
}

function validationMetrics(model, samples, threshold) {
  const scored = scoreWith(model, samples);
  const viral = new Set(scored.filter((s) => s.y === 1).map((s) => s.postId));
  const early = new Set(scored.filter((s) => s.y === 1 && s.age <= 30 && s.p >= threshold).map((s) => s.postId));
  return { ...evaluate(scored, threshold), viralTotal: viral.size, caughtWithin30Min: early.size,
    earlyCatchRate: viral.size ? Number((early.size / viral.size).toFixed(3)) : null };
}

/** How much better (ranking accuracy) the stronger model has to be. */
const TREE_MARGIN = 0.01;

export async function retrain(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const ctx = await loadContext(rootDir);
  const samples = await buildTrainingSet(db, ctx);
  const positives = samples.filter((s) => s.y === 1).length;
  const threshold = (await getSettings(rootDir)).viralThreshold;
  const activeRow = await db.get('SELECT * FROM engine_models WHERE active = 1 ORDER BY id DESC LIMIT 1');
  const current = activeRow ? parseJson(activeRow.params, heuristicModel()) : heuristicModel();

  if (samples.length < MIN_SAMPLES || positives < MIN_POSITIVES) {
    return {
      trained: false,
      reason: `Learning from history starts at ${MIN_SAMPLES} examples with ${MIN_POSITIVES} viral ones (have ${samples.length} / ${positives}). Using the starting model until then.`,
      samples: samples.length,
      positives,
    };
  }
  const sorted = [...samples].sort((a, b) => a.t.localeCompare(b.t) || a.postId - b.postId || a.age - b.age);
  let cut = Math.floor(sorted.length * 0.8);
  // Never train on one look at a post and validate on a later look at that post.
  while (cut > 0 && sorted[cut - 1].t === sorted[cut].t) cut -= 1;
  if (!cut) return { trained: false, reason: 'Need posts from different times for validation.', samples: samples.length, positives };
  const early = sorted.slice(0, cut);
  const valid = sorted.slice(cut);
  const simple = keepUntested(trainLogistic(early), early);
  const simpleMetrics = validationMetrics(simple, valid, threshold);
  let candidate = simple;
  let candMetrics = simpleMetrics;
  // The stronger model takes over only when it is clearly better on posts neither has seen.
  let trees = null;
  if (early.length >= MIN_TREE_SAMPLES && early.filter((s) => s.y === 1).length >= MIN_TREE_POSITIVES) {
    const strong = keepUntested(trainTrees(early), early);
    trees = validationMetrics(strong, valid, threshold);
    if (trees.auc !== null && simpleMetrics.auc !== null && trees.auc >= simpleMetrics.auc + TREE_MARGIN) { candidate = strong; candMetrics = trees; }
  }
  const compared = { simple: simpleMetrics.auc, trees: trees?.auc ?? null, needed: { samples: MIN_TREE_SAMPLES, viral: MIN_TREE_POSITIVES } };
  const currMetrics = validationMetrics(current, valid, threshold);
  const newSignals = new Set(['spike_z', 'hawkes_final', 'hawkes_growth', 'hawkes_super']);
  const without = sorted.map((s) => ({ ...s, x: s.x.map((v, i) => newSignals.has(FEATURE_NAMES[i]) ? 0 : v) }));
  const ablated = trainLogistic(without.slice(0, cut));
  // Compare before fitting calibration on this slice, so labels cannot improve its ranking.
  const ablation = { withNew: simpleMetrics, withoutNew: validationMetrics(ablated, without.slice(cut), threshold) };
  // Same comparison for post types, once some posts have one.
  const isType = FEATURE_NAMES.map((n) => n.startsWith('type:'));
  if (sorted.some((s) => s.x.some((v, i) => isType[i] && v))) {
    const plain = sorted.map((s) => ({ ...s, x: s.x.map((v, i) => (isType[i] ? 0 : v)) }));
    ablation.withoutTypes = validationMetrics(trainLogistic(plain.slice(0, cut)), plain.slice(cut), threshold);
  }
  if (valid.filter((s) => s.y === 1).length >= 10) candidate.calibration = fitIsotonic(scoreWith(candidate, valid));
  const better = candMetrics.auc !== null && (currMetrics.auc === null || candMetrics.auc >= currMetrics.auc - 0.005);
  if (!better) {
    return { trained: false, reason: 'New model did not beat the current one on the newest data; kept the current model.', candidate: candMetrics, current: currMetrics, compared, ablation, samples: samples.length, positives };
  }
  const finalModel = keepUntested(candidate.kind === 'trees' ? trainTrees(sorted, { rounds: candidate.rounds }) : trainLogistic(sorted), sorted);
  if (candidate.calibration) finalModel.calibration = candidate.calibration;
  const modelId = await db.tx(async (t) => {
    await t.run('UPDATE engine_models SET active = 0');
    const row = await t.get(
      'INSERT INTO engine_models (kind, n_samples, n_positive, params, metrics, active) VALUES (?, ?, ?, ?, ?, 1) RETURNING id',
      finalModel.kind,
      samples.length,
      positives,
      JSON.stringify(finalModel),
      JSON.stringify({ validation: candMetrics, previous: currMetrics, compared, ablation })
    );
    return Number(row.id);
  });
  resetModelCache();
  return { trained: true, modelId, validation: candMetrics, previous: currMetrics, compared, ablation, samples: samples.length, positives };
}

// ---------------------------------------------------------------- 2. grading

/** How did the predictions do on the posts just labelled? (earliest look within 30 min) */
async function gradePredictions(db, labelledIds, threshold) {
  if (labelledIds.length === 0) return { n: 0 };
  const scored = [];
  const leadTimes = [];
  let early = 0;
  let viralTotal = 0;
  for (let i = 0; i < labelledIds.length; i += 300) {
    const { sql, params } = inList(labelledIds.slice(i, i + 300));
    const posts = await db.all(`SELECT id, posted_at, is_viral, first_alert_at FROM engine_posts WHERE id IN (${sql})`, ...params);
    const preds = await db.all(
      `SELECT post_id, score, age_min FROM engine_predictions WHERE post_id IN (${sql}) AND age_min <= 30 ORDER BY post_id, age_min`,
      ...params
    );
    const firstPred = new Map();
    for (const p of preds) if (!firstPred.has(Number(p.post_id))) firstPred.set(Number(p.post_id), Number(p.score));
    for (const post of posts) {
      const y = Number(post.is_viral);
      if (firstPred.has(Number(post.id))) scored.push({ p: firstPred.get(Number(post.id)), y });
      if (y === 1) {
        viralTotal += 1;
        if (post.first_alert_at) {
          const lead = (new Date(post.first_alert_at).getTime() - new Date(post.posted_at).getTime()) / 60_000;
          leadTimes.push(lead);
          if (lead <= 30) early += 1;
        }
      }
    }
  }
  const m = median(leadTimes);
  return {
    ...evaluate(scored, threshold),
    viralTotal,
    caughtWithin30Min: early,
    earlyCatchRate: viralTotal ? Number((early / viralTotal).toFixed(3)) : null,
    medianMinutesToAlert: m === null ? null : Math.round(m),
  };
}

// ---------------------------------------------------------------- 7. the loop

function summarize(report) {
  const parts = [];
  const a = report.accuracy;
  if (a.n > 0) {
    parts.push(
      `Graded ${a.n} predictions: ${a.auc !== null && a.auc !== undefined ? `ranking accuracy (AUC) ${a.auc}` : 'not enough viral posts to rank'}` +
        (a.earlyCatchRate !== null && a.earlyCatchRate !== undefined ? `, caught ${Math.round(a.earlyCatchRate * 100)}% of viral posts within 30 min` : '') +
        '.'
    );
  } else {
    parts.push('No predictions to grade yet.');
  }
  const topics = report.patterns?.dimensions?.topic || [];
  const rising = topics.filter((t) => t.change > 0.3 && t.latest.n >= 3).map((t) => t.value);
  const falling = topics.filter((t) => t.change < -0.3 && t.latest.n >= 3).map((t) => t.value);
  if (rising.length) parts.push(`Rising: ${rising.join(', ')}.`);
  if (falling.length) parts.push(`Cooling: ${falling.join(', ')}.`);
  const up = (report.retiered || []).filter((c) => c.to === 'A').map((c) => c.handle);
  const down = (report.retiered || []).filter((c) => c.from === 'A' && c.to === 'B').map((c) => c.handle);
  if (up.length) parts.push(`Now checked every 5 min: ${up.join(', ')}.`);
  if (down.length) parts.push(`Moved to every 15 min: ${down.join(', ')}.`);
  if (report.discovered) parts.push(`${report.discovered} new account(s) suggested in Discovered.`);
  parts.push(report.training.trained ? `Retrained model #${report.training.modelId} on ${report.training.samples} examples.` : report.training.reason);
  return parts.join(' ');
}

/** Run the whole daily loop. Skips if today's report exists, unless force. */
export async function runDailyLearning({ force = false, actor = null } = {}, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const day = utcDay();
  if (!force && (await db.get('SELECT 1 AS x FROM engine_reports WHERE day = ?', day))) return { skipped: true, day };
  const started = Date.now();
  const settings = await getSettings(rootDir);

  const labelled = await labelOutcomes(rootDir);
  const discovered = await suggestDiscoveredAccounts(db, labelled);
  const accuracy = await gradePredictions(db, labelled.map((l) => l.id), settings.viralThreshold);
  await updateBaselines(rootDir);
  await updateEmpiricalBaselines(rootDir);
  const retiered = await retierAccounts(rootDir);
  const curve = await learnGrowthCurve(rootDir);
  const patterns = await comparePatterns(rootDir);
  const training = await retrain(rootDir);
  await learnReplyEffects(rootDir);
  // Uses the AI, so a gateway problem must not stop the rest of the day's learning.
  await learnFromEdits(rootDir).catch((err) => console.warn('[learning] edits:', err?.message || err));
  const rescored = (await rescoreRecent(6, rootDir)).length;

  const since = new Date(Date.now() - DAY_MS).toISOString();
  const collected = Number((await db.get('SELECT COUNT(*) AS n FROM engine_posts WHERE first_seen_at >= ?', since)).n);
  const activeModel = await db.get('SELECT id FROM engine_models WHERE active = 1 ORDER BY id DESC LIMIT 1');
  const report = { day, accuracy, patterns, training, curve, discovered, retiered, accounts: await accountMovers(db), labelled: labelled.length, viral: labelled.filter((l) => l.viral).length, rescored };
  const summary = summarize(report);

  await db.run(
    `INSERT INTO engine_reports (day, posts_collected, posts_labeled, viral_count, model_id, accuracy, patterns, accounts, summary)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (day) DO UPDATE SET created_at = excluded.created_at, posts_collected = excluded.posts_collected,
       posts_labeled = engine_reports.posts_labeled + excluded.posts_labeled, viral_count = engine_reports.viral_count + excluded.viral_count,
       model_id = excluded.model_id, accuracy = excluded.accuracy, patterns = excluded.patterns,
       accounts = excluded.accounts, summary = excluded.summary`,
    day,
    collected,
    labelled.length,
    report.viral,
    activeModel?.id ?? null,
    JSON.stringify({ ...accuracy, training, discovered, retiered, curve }),
    JSON.stringify(patterns),
    JSON.stringify(report.accounts),
    summary
  );
  await setState(db, 'learning:lastRun', { day, at: nowIso(), ms: Date.now() - started });
  await writeAudit({ actor: actor || undefined, action: 'Daily learning run', target: summary.slice(0, 240) }, rootDir);
  return { skipped: false, ...report, summary };
}

// ---------------------------------------------------------------- read side

export async function getInsights(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const reports = (await db.all('SELECT * FROM engine_reports ORDER BY day DESC LIMIT 60'))
    .map((r) => ({
      day: r.day,
      postsCollected: Number(r.posts_collected),
      postsLabeled: Number(r.posts_labeled),
      viralCount: Number(r.viral_count),
      modelId: r.model_id === null ? null : Number(r.model_id),
      accuracy: parseJson(r.accuracy, {}),
      summary: r.summary,
    }))
    .reverse();
  const latest = await db.get('SELECT * FROM engine_reports ORDER BY day DESC LIMIT 1');
  const model = await db.get('SELECT id, kind, trained_at, n_samples, n_positive, metrics FROM engine_models WHERE active = 1 ORDER BY id DESC LIMIT 1');
  const totals = await db.get(
    `SELECT COUNT(*) AS posts, SUM(CASE WHEN is_viral IS NOT NULL THEN 1 ELSE 0 END) AS labelled,
       SUM(CASE WHEN is_viral = 1 THEN 1 ELSE 0 END) AS viral, (SELECT COUNT(*) FROM engine_snapshots) AS snapshots
     FROM engine_posts`
  );
  return {
    learningCurve: reports,
    latest: latest
      ? { day: latest.day, summary: latest.summary, patterns: parseJson(latest.patterns, {}), accounts: parseJson(latest.accounts, []), accuracy: parseJson(latest.accuracy, {}) }
      : null,
    model: model
      ? { id: Number(model.id), kind: model.kind, trainedAt: model.trained_at, samples: Number(model.n_samples), positives: Number(model.n_positive), metrics: parseJson(model.metrics, {}) }
      : { id: null, kind: 'heuristic', trainedAt: null, samples: 0, positives: 0, metrics: {} },
    totals: { posts: Number(totals.posts || 0), labelled: Number(totals.labelled || 0), viral: Number(totals.viral || 0), snapshots: Number(totals.snapshots || 0) },
    growthCurve: (await getState(db, 'learning:growthCurve', null)) || DEFAULT_GROWTH_CURVE,
    topicHeat: await getState(db, 'learning:topicHeat', {}),
    lastRun: await getState(db, 'learning:lastRun', null),
    replyProof: (await getState(db, 'learning:replyEffects', null))?.proof ?? null,
    edits: await editLessons(rootDir),
    learningLimits: LEARNING_READS_USD,
    minSamples: MIN_SAMPLES,
    minPositives: MIN_POSITIVES,
  };
}
