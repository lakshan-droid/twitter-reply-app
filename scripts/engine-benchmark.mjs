// Engine benchmark graded against TRUE outcomes (simulation knows which posts really go viral).
// Usage: node scripts/engine-benchmark.mjs [seed]   — run with a few seeds before changing algorithms or weights.
// Prints: STARTER (starting model, graded by the engine's own labels), TRUTH (starting model and labelling rule
// graded against the true outcomes) and the trained model with vs without the batch-1 signals.
// Harder benchmark: viral posts start only a bit faster but keep accelerating (self-exciting reshares);
// ordinary posts have noisy early bursts that fade. Compare the model with vs without the new signals.
import os from 'node:os'; import path from 'node:path'; import fs from 'node:fs'; import { pathToFileURL } from 'node:url';
const dbFile = path.join(os.tmpdir(), `hardbench-${process.pid}.db`); process.env.ENGINE_DB_PATH = dbFile;
const U = (rel) => pathToFileURL(path.join(process.cwd(), rel)).href; // run from the repo root
const { getDb, closeAll } = await import(U('backend/engine/db.mjs'));
const Sc = await import(U('backend/engine/learning/scoring.mjs'));
const D = await import(U('backend/engine/learning/daily.mjs'));
let seed = Number(process.argv[2] || 11); const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const db = await getDb();
const accounts = []; const truth = new Map();
for (let i = 0; i < 14; i++) {
  const r = await db.get(`INSERT INTO engine_accounts (handle, handle_key, name, source, tier) VALUES (?,?,?,'manual','B') RETURNING id`, `acc${i}`, `acc${i}`, `acc${i}`);
  accounts.push({ id: Number(r.id), base: Math.exp(3.5 + 2 * rnd()), followers: Math.round(Math.exp(9 + 4 * rnd())) });
}
const ages = [5, 15, 30, 60, 120, 1440];
let n = 0, nv = 0; const now = Date.now();
for (let day = 40; day >= 1.3; day -= 1 / 55) {
  const a = accounts[Math.floor(rnd() * accounts.length)];
  const viral = rnd() < 0.12;
  const posted = new Date(now - day * 86400000).toISOString();
  const row = await db.get(`INSERT INTO engine_posts (x_post_id, account_id, author_handle, author_name, author_followers, text, tweet_url, source, categories, posted_at, hook, format)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`, String(1700000000000000000n + BigInt(n)), a.id, '@x', 'x', a.followers, 'post', 'u' + n, 'Watchlist', '["AI & data"]', posted, 'Statement', 'Text only');
  // Early burst: both kinds similar, with noise. Viral posts then compound (branching > 1 for a while).
  const burst = a.base * 0.03 * Math.exp(0.7 * gauss()) * (viral ? 1.25 : 1);
  let resh = 0, eng = 0, prevAge = 0, rate = burst;
  const branching = viral ? 1.25 + 0.3 * rnd() : 0.55 + 0.3 * rnd();
  for (const age of ages) {
    const dt = age - prevAge;
    // rate evolves: self-exciting growth for viral, decay for ordinary; saturates after 2h
    const steps = Math.min(dt, 600);
    for (let s = 0; s < steps; s += 5) { eng += rate * 5; resh += rate * 5 * 0.12; rate *= Math.pow(branching, 5 / 30) * (prevAge + s > 120 ? 0.97 : 1); }
    prevAge = age;
    await db.run('INSERT INTO engine_snapshots (post_id, age_min, likes, reposts, replies, quotes, views) VALUES (?,?,?,?,?,?,?)',
      row.id, age, Math.round(eng * 0.8), Math.round(resh), Math.round(eng * 0.04), Math.round(resh * 0.1), Math.round(eng * 40));
    if (age === 30) await Sc.scorePosts([row.id]);
  }
  truth.set(Number(row.id), viral ? 1 : 0); n++; if (viral) nv++;
}
const rep = await D.runDailyLearning({ force: true });
// Grade against the simulation's TRUE labels: first prediction (<=30 min) per post, and the labelling rule itself.
const M = await import(U('backend/engine/learning/model.mjs'));
const preds = await db.all('SELECT post_id, score, age_min FROM engine_predictions ORDER BY post_id, age_min');
const first = new Map(); for (const p of preds) if (Number(p.age_min) <= 30 && !first.has(Number(p.post_id))) first.set(Number(p.post_id), Number(p.score));
const scored = [...first].map(([id, p]) => ({ p, y: truth.get(id) }));
const labels = await db.all('SELECT id, is_viral FROM engine_posts');
let tp = 0, fp = 0, fn = 0; for (const l of labels) { const t = truth.get(Number(l.id)), y = Number(l.is_viral); if (y && t) tp++; else if (y && !t) fp++; else if (!y && t) fn++; }
console.log('TRUTH', JSON.stringify({ seed: process.argv[2], starterAucVsTruth: M.auc(scored).toFixed(3), labelPrecision: (tp / (tp + fp)).toFixed(3), labelRecall: (tp / (tp + fn)).toFixed(3) }));
const ab = rep.training?.ablation;
const pick = (m) => m && { auc: m.auc, early: `${m.caughtWithin30Min}/${m.viralTotal}`, precision: m.precisionAtThreshold, recall: m.recallAtThreshold, brier: m.brier };
const acc = rep.accuracy; console.log("STARTER", JSON.stringify({ seed: process.argv[2], auc: acc.auc, precision: acc.precisionAtThreshold, recall: acc.recallAtThreshold, earlyCatch: acc.earlyCatchRate, brier: acc.brier })); console.log(JSON.stringify({ seed: process.argv[2], posts: n, trueViral: nv, labelledViral: rep.viral, trained: rep.training.trained, withNew: pick(ab?.withNew), withoutNew: pick(ab?.withoutNew) }));
await closeAll(); for (const s of ['', '-wal', '-shm']) fs.rmSync(dbFile + s, { force: true });
