import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'engine-selftest-'));
const file = path.join(root, 'engine.db');
const envKeys = ['ENGINE_DB_PATH', 'SUPABASE_DB_URL', 'DATABASE_URL'];
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
process.env.ENGINE_DB_PATH = file;
delete process.env.SUPABASE_DB_URL;
delete process.env.DATABASE_URL;
const engineImport = (name) => import(pathToFileURL(path.join(repo, 'backend/engine', name)).href);
let closeAll;

try {
  const database = await engineImport('db.mjs');
  closeAll = database.closeAll;
  const { kernelCdf, hawkesForecast } = await engineImport('learning/hawkes.mjs');
  const { fitIsotonic, applyCalibration } = await engineImport('learning/calibration.mjs');
  const { baselineFor, baselineIndex, moments, shrinkMean, velocityProfiles } = await engineImport('learning/baselines.mjs');
  const { buildFeatures, FEATURE_NAMES, velocityBucket } = await engineImport('learning/features.mjs');
  const { heuristicModel, predict } = await engineImport('learning/model.mjs');
  const { scorePosts } = await engineImport('learning/scoring.mjs');
  const { judgeOutcome, runDailyLearning } = await engineImport('learning/daily.mjs');

  assert.equal(kernelCdf(0), 0);
  const cdf = [0, 1, 5, 10, 30, 120, 1440, 1e30].map(kernelCdf);
  assert(cdf.every((v, i) => v >= 0 && v <= 1 && (i === 0 || v >= cdf[i - 1])));
  assert(Math.abs(1 - cdf[cdf.length - 1]) < 1e-6);
  assert(Math.abs(kernelCdf(5 - 1e-8) - kernelCdf(5 + 1e-8)) < 1e-8);
  const series = (counts) => counts.map((reposts, i) => ({ age_min: [5, 15, 30][i], reposts, quotes: 0 }));
  const fastForecast = hawkesForecast(series([1, 3, 15]), 50_000);
  const slowForecast = hawkesForecast(series([12, 14, 15]), 50_000);
  assert(fastForecast.growthRatio > slowForecast.growthRatio, 'Recent reshares should predict more remaining growth');
  assert.equal(hawkesForecast([{ age_min: 2, reposts: 1 }], 1000), null);
  assert.equal(hawkesForecast([], 1000), null);
  const supercritical = hawkesForecast(series([10, 40, 200]), 1000);
  assert(supercritical.supercritical);
  assert.equal(supercritical.predictedFinal, supercritical.currentReshares * 20);
  assert.equal(hawkesForecast([{ age_min: 5 }], null).predictedFinal, 0);

  const cal = fitIsotonic([{ p: 0.1, y: 0 }, { p: 0.3, y: 1 }, { p: 0.3, y: 0 }, { p: 0.6, y: 0 }, { p: 0.9, y: 1 }]);
  assert(cal.y.every((v, i) => i === 0 || v >= cal.y[i - 1]));
  assert(cal.x.every((v, i) => i === 0 || v > cal.x[i - 1]));
  assert(Math.abs(cal.y[1] - 1 / 3) < 1e-12, 'PAVA should pool weighted violations');
  for (let p = -0.1; p <= 1.1; p += 0.01) {
    const value = applyCalibration(cal, p);
    assert(value >= 0 && value <= 1);
  }
  assert.equal(applyCalibration(null, 0.4), 0.4);
  assert.equal(applyCalibration({ x: [0.2], y: [0.5] }, 0.4), 0.4);
  const many = fitIsotonic(Array.from({ length: 200 }, (_, i) => ({ p: i / 200, y: i / 200 })));
  assert(many.x.length <= 50);
  assert(many.y.every((v, i) => i === 0 || v >= many.y[i - 1]));
  const calibrated = { ...heuristicModel(), calibration: { x: [0, 1], y: [0.2, 0.6] } };
  const zero = FEATURE_NAMES.map(() => 0);
  assert.equal(predict(calibrated, zero).p, applyCalibration(calibrated.calibration, predict(heuristicModel(), zero).p));

  const prior = Math.log1p(100);
  const own = Math.log1p(1000);
  assert(Math.abs(shrinkMean(1, own, prior) - prior) < (own - prior) * 0.2);
  assert(Math.abs(shrinkMean(40, own, prior) - own) < (own - prior) * 0.12);
  assert.equal(shrinkMean(0, 0, null), null);
  assert.deepEqual(moments([1, 3]), { n: 2, mean: 2, variance: 1 });
  const baselinePosts = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, account_id: 1, author_followers: 1000, outcome_engagement: 100 }));
  const outlier = { id: 41, account_id: 1, author_followers: 1000, outcome_engagement: 1e9 };
  const leftOut = baselineFor(baselineIndex([...baselinePosts, outlier]), 1, 1000, 41);
  assert.equal(leftOut.baseline_n, 40);
  assert(Math.abs(leftOut.baseline_log_eng - prior) < 1e-12, 'The post must also be left out of its prior');
  assert.equal(baselineFor(baselineIndex([]), 1, null).baseline_log_eng, null);
  const sparse = { ...outlier, account_id: 2, author_followers: 1_000_000, outcome_engagement: 1000 };
  const sparseBaseline = baselineFor(baselineIndex([...baselinePosts, sparse]), 2, sparse.author_followers);
  const globalMean = (40 * prior + own) / 41;
  assert(Math.abs(sparseBaseline.baseline_log_eng - (own + 5 * globalMean) / 6) < 1e-12, 'Sparse follower tiers should use the global prior');
  assert.equal(velocityBucket(20), 15);
  assert.equal(velocityBucket(180), null);
  const profiles = velocityProfiles([{ account_id: 1, age_min: 5, likes: 10 }]);
  assert.equal(profiles.accountProfiles.get(1)[5].sd, 0.25);
  assert(judgeOutcome({}, { likes: 700 }, { baseline_log_eng: prior, baseline_n: 3 }, null).viral);
  assert(!judgeOutcome({}, { likes: 400 }, { baseline_log_eng: prior, baseline_n: 3 }, 50).viral);

  const post = { posted_at: '2026-01-01T10:00:00.000Z', author_followers: 5000, text: 'A regular update', categories: '[]' };
  const account = { baseline_log_eng: Math.log1p(200), baseline_n: 40, labeled_posts: 40, viral_hits: 4,
    velocity_profile: { 30: { mean: Math.log1p(2), sd: 0.5 } } };
  const slow = { age_min: 30, likes: 6, reposts: 0, replies: 0, quotes: 0, views: 100 };
  const early = { age_min: 5, likes: 10, reposts: 1, replies: 0, quotes: 0, views: 100 };
  const fast = { age_min: 30, likes: 500, reposts: 120, replies: 50, quotes: 20, views: 20_000 };
  const slowX = buildFeatures(post, slow, null, { account, history: [slow] });
  const fastX = buildFeatures(post, fast, early, { account, history: [early, fast] });
  const slowScore = predict(heuristicModel(), slowX).p;
  const fastScore = predict(heuristicModel(), fastX).p;
  assert(slowScore < 0.2, `Slow ordinary post scored too high: ${slowScore}`);
  assert(fastScore > 0.8, `Fast accelerating post scored too low: ${fastScore}`);
  const future = { ...fast, age_min: 1440, reposts: 1e7 };
  assert.deepEqual(buildFeatures(post, fast, early, { account, history: [early, fast, future] }), fastX);
  assert.equal(buildFeatures(post, slow, null, { velocityProfile: account.velocity_profile })[FEATURE_NAMES.indexOf('spike_z')], slowX[FEATURE_NAMES.indexOf('spike_z')]);
  console.log(`Unit checks passed. Heuristic: slow=${slowScore.toFixed(4)}, fast=${fastScore.toFixed(4)}. Hawkes growth: accelerating=${fastForecast.growthRatio.toFixed(3)}, decelerating=${slowForecast.growthRatio.toFixed(3)}.`);

  // The empty temporary root avoids .env entirely; no production connection is possible.
  const db = await database.getDb(root);
  assert.equal(db.dialect, 'sqlite');
  assert.deepEqual((await db.all('SELECT version FROM engine_migrations ORDER BY version')).map((r) => Number(r.version)), [1, 2]);
  let seed = 1729;
  const random = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 2 ** 32; };
  const accounts = [];
  const posts = [];
  const start = Date.now() - 42 * 86_400_000;
  await db.tx(async (t) => {
    for (let i = 0; i < 12; i += 1) {
      const followers = Math.round(1500 * Math.pow(1.45, i));
      const row = await t.get('INSERT INTO engine_accounts (handle, handle_key, name, followers) VALUES (?, ?, ?, ?) RETURNING id',
        `test${i}`, `test${i}`, `Test ${i}`, followers);
      accounts.push({ id: Number(row.id), followers, base: 40 * Math.pow(1.38, i) });
    }
    for (let day = 0; day < 40; day += 1) {
      for (let j = 0; j < 60; j += 1) {
        const a = accounts[j % accounts.length];
        const viral = random() < 0.125;
        const scale = Math.exp((random() - 0.5) * 1.5);
        const total = a.base * scale * (viral ? 7 + random() * 5 : 1);
        const posted = new Date(start + day * 86_400_000 + j * 20 * 60_000).toISOString();
        const row = await t.get(
          `INSERT INTO engine_posts (x_post_id, account_id, author_handle, author_name, author_followers, text, tweet_url, source, posted_at, first_seen_at, categories, hook, format)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
          String(1_000_000 + posts.length), a.id, `@test${j % 12}`, `Test ${j % 12}`, a.followers,
          'An update from the simulation', 'https://example.invalid/post', 'selftest', posted, posted,
          JSON.stringify([j % 2 ? 'AI' : 'Crypto']), 'Statement', 'Text only'
        );
        posts.push({ id: Number(row.id), posted, total, viral, noise: 0.65 + random() * 0.7 });
      }
    }
  });
  const ages = [5, 15, 30, 60, 120, 1440];
  for (let k = 0; k < ages.length; k += 1) {
    const age = ages[k];
    await db.tx(async (t) => {
      for (const p of posts) {
        const shares = p.viral ? [0.05, 0.17, 0.34, 0.56, 0.8, 1] : [0.045, 0.13, 0.24, 0.4, 0.6, 1];
        const amount = p.total * shares[k] * (age === 1440 ? 1 : p.noise);
        const likes = Math.round(amount * 0.9);
        const reposts = Math.round(amount * (p.viral ? 0.14 : 0.10));
        const replies = Math.round(amount * 0.045);
        const quotes = Math.round(amount * 0.025);
        const bookmarks = Math.round(amount * 0.03);
        const views = Math.round(amount * 12);
        const taken = new Date(new Date(p.posted).getTime() + age * 60_000).toISOString();
        await t.run('INSERT INTO engine_snapshots (post_id, taken_at, age_min, likes, reposts, replies, quotes, bookmarks, views) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          p.id, taken, age, likes, reposts, replies, quotes, bookmarks, views);
        await t.run('UPDATE engine_posts SET likes = ?, reposts = ?, replies = ?, quotes = ?, bookmarks = ?, views = ? WHERE id = ?',
          likes, reposts, replies, quotes, bookmarks, views, p.id);
      }
    });
    if (age <= 30) {
      const scores = await scorePosts(posts.map((p) => p.id), root);
      assert.equal(scores.length, posts.length);
      assert(scores.every((s) => s.p >= 0 && s.p <= 1));
    }
  }
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM engine_predictions')).n), 7200);
  const report = await runDailyLearning({ force: true }, root);
  assert(report.training.trained, `No model trained: ${JSON.stringify(report.training)}`);
  assert.equal(report.labelled, 2400);
  const row = await db.get('SELECT params, metrics FROM engine_models WHERE active = 1');
  const params = JSON.parse(row.params);
  const metrics = JSON.parse(row.metrics);
  assert(params.calibration?.x.length >= 2, 'Validation slice should fit calibration');
  assert(metrics.validation.auc >= metrics.previous.auc - 0.005);
  assert.equal(metrics.ablation.withNew.n, metrics.ablation.withoutNew.n);
  assert(metrics.ablation.withNew.auc !== null && metrics.ablation.withoutNew.auc !== null);
  const stored = await db.all('SELECT baseline_log_eng, baseline_n, velocity_profile FROM engine_accounts');
  assert(stored.every((a) => Number(a.baseline_n) === 200 && Number.isFinite(Number(a.baseline_log_eng))));
  assert(stored.every((a) => Object.values(JSON.parse(a.velocity_profile)).every((v) => v.sd >= 0.25)));
  const globalProfile = await database.getState(db, 'learning:velocityProfile');
  assert.deepEqual(Object.keys(globalProfile).map(Number), [5, 15, 30, 60, 120]);
  // More than ten looks must not make live scoring regress to an old snapshot.
  const last = await db.get('SELECT * FROM engine_snapshots WHERE post_id = ? ORDER BY age_min DESC LIMIT 1', posts[0].id);
  await db.tx(async (t) => {
    for (let age = 1441; age <= 1447; age += 1) {
      await t.run('INSERT INTO engine_snapshots (post_id, age_min, likes, reposts, replies, quotes, bookmarks, views) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        posts[0].id, age, last.likes, last.reposts, last.replies, last.quotes, last.bookmarks, last.views);
    }
  });
  await scorePosts([posts[0].id], root);
  assert.equal(Number((await db.get('SELECT MAX(age_min) AS age FROM engine_predictions WHERE post_id = ?', posts[0].id)).age), 1447);
  console.log(`Simulation: ${posts.length} posts, ${accounts.length} accounts, 40 days, ${report.viral} labelled viral.`);
  console.log(`Ablation: ${JSON.stringify(metrics.ablation)}`);
  console.log(`Summary: ${report.summary}`);
  console.log('Engine self-test passed.');
} catch (err) {
  console.error(`Engine self-test FAILED: ${err.stack || err.message || err}`);
  process.exitCode = 1;
} finally {
  if (closeAll) await closeAll();
  for (const suffix of ['', '-wal', '-shm']) await fs.rm(`${file}${suffix}`, { force: true });
  await fs.rmdir(root);
  for (const key of envKeys) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
}
