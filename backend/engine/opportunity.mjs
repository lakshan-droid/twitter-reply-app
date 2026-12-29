// Reply chance (0-100): how likely our reply to a post is to be seen. "Will it go viral?" is only half of that:
// a viral post with 900 replies is usually too late for us, a growing one with 12 is not.
//
//   people still to come  x  share of them who will see our reply  x  what our own replies taught us
//
// The starting numbers are estimates. learnReplyEffects() corrects them with how our replies really did, and
// measures whether replies to high-scoring posts did better, so the score has to prove itself.
import { getDb, getState, inList, nowIso, parseJson, setState } from './db.mjs';
import { heyOpenRelevance, heyOpenThemesFor } from '../heyopen.mjs';
import { DEFAULT_GROWTH_CURVE, expectedShare } from './learning/features.mjs';

const MIN = 60_000;
const DAY_MIN = 24 * 60;
/** From here on a post is called a good one to reply to. */
export const TOP_SCORE = 65;
/** Fewer replies than this on either side is luck, not a lesson. */
const ENOUGH = 5;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v) => Number(v) || 0;
const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null;
};

const waitBucket = (min) => (min <= 30 ? 'wait:early' : min <= 120 ? 'wait:mid' : 'wait:late');
const crowdBucket = (n) => (n < 15 ? 'crowd:few' : n <= 100 ? 'crowd:some' : 'crowd:many');
const authorKey = (handle) => `author:${String(handle || '').replace(/^@/, '').toLowerCase()}`;

/** Views our reply could still get, before anything learned. `seen` are the post's numbers at `seenAge` minutes. */
function estimate({ seen, seenAge, age, followers, usualViews, chance, curve }) {
  const shareSeen = Math.max(0.03, expectedShare(Math.max(1, seenAge), curve));
  const shareNow = expectedShare(Math.max(1, age), curve);
  const usual = Math.max(100, num(usualViews) || num(followers) * 0.05 || 300);
  // Young posts say little yet, so lean on what this author usually gets.
  const trust = num(seen.views) > 0 ? Math.min(1, seenAge / 15) : 0;
  const total = Math.exp(trust * Math.log1p(num(seen.views) / shareSeen) + (1 - trust) * Math.log1p(usual));
  const toCome = total * (1 - shareNow) * (1 + 2 * num(chance) * (1 - shareNow));
  const crowd = num(seen.replies) * Math.max(1, shareNow / shareSeen);
  return { views: toCome * (0.3 / (1 + crowd / 15) ** 1.6), crowd };
}

/** 20 views is nothing, 10,000 is as good as it gets. */
const toScore = (views) => clamp(((Math.log10(views + 1) - 1.3) / 2.7) * 100, 0, 100);

/**
 * `row` is an engine_posts row joined with its account (POST_SELECT in posts.mjs).
 * Returns null when a reply makes no sense any more.
 */
export function replyChance(row, { curve = DEFAULT_GROWTH_CURVE, effects = {} } = {}, now = Date.now()) {
  const posted = Date.parse(row.posted_at);
  const age = (now - posted) / MIN;
  if (!Number.isFinite(age) || age >= DAY_MIN) return null;
  const readAt = Date.parse(row.metrics_at) || now;
  const seenAge = clamp((readAt - posted) / MIN, 0, Math.max(0, age));
  const { views, crowd } = estimate({ seen: row, seenAge, age, followers: row.author_followers, usualViews: row.account_median_views, chance: row.viral_score, curve });
  const author = num(effects[authorKey(row.author_handle)]);
  const learned = author + num(effects[waitBucket(age)]) + num(effects[crowdBucket(crowd)]);

  const themes = heyOpenThemesFor(row.text, row.author_handle);
  const starred = Boolean(num(row.account_starred));
  const agentSkips = Boolean(row.agent_run_at) && num(row.agent_priority) === 0;
  const fits = heyOpenRelevance(themes) > 0;
  const hoursOld = (now - readAt) / (60 * MIN);
  let score = toScore(views * Math.exp(learned));
  score *= fits || starred ? 1 : row.account_id ? 0.9 : 0.7;
  if (agentSkips) score *= 0.5;
  if (hoursOld >= 3) score *= 0.8;

  const reasons = [];
  const say = (good, text) => reasons.push({ good, text });
  const replies = num(row.replies);
  if (replies < 15) say(true, replies ? `Only ${replies} ${replies === 1 ? 'reply' : 'replies'} so far` : 'No replies yet');
  else if (crowd > 100) say(false, `Already ${replies.toLocaleString('en-US')} replies`);
  if (age <= 30) say(true, 'Just posted');
  else if (age > 6 * 60) say(false, 'Most people have already seen it');
  if (num(row.viral_score) >= 0.5) say(true, 'Likely to go viral');
  if (author >= 0.2) say(true, 'Our replies to this account do well');
  if (author <= -0.2) say(false, 'Our replies to this account do poorly');
  if (fits) say(true, `About ${themes[0].replace(/^Hey Open: /, '')}`);
  else if (!starred) say(false, 'No clear match with our topics');
  if (agentSkips) say(false, 'The agent would skip it');
  if (hoursOld >= 3) say(false, `Numbers are ${Math.round(hoursOld)} hours old`);
  const rounded = Math.round(score);
  // Lead with what explains the score.
  reasons.sort((a, b) => (rounded >= 40 ? Number(b.good) - Number(a.good) : Number(a.good) - Number(b.good)));
  return { score: rounded, reasons: reasons.slice(0, 4) };
}

/** What replyChance() needs besides the post. */
export async function replyContext(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const learned = await getState(db, 'learning:replyEffects', null);
  return { curve: (await getState(db, 'learning:growthCurve', null)) || DEFAULT_GROWTH_CURVE, effects: learned?.effects || {} };
}

/** Compare what each of our replies was expected to get with what it got a day later. No X reads. */
export async function learnReplyEffects(rootDir = process.cwd(), now = Date.now()) {
  const db = await getDb(rootDir);
  const curve = (await getState(db, 'learning:growthCurve', null)) || DEFAULT_GROWTH_CURVE;
  const rows = await db.all(
    `SELECT r.account AS our_account, r.posted_ms, r.checks, p.*, a.median_views AS account_median_views
     FROM engine_results r JOIN engine_posts p ON p.x_post_id = r.parent_x_id LEFT JOIN engine_accounts a ON a.id = p.account_id
     WHERE r.kind = 'reply' AND r.dropped IS NULL AND r.posted_ms >= ? ORDER BY r.posted_ms DESC LIMIT 600`, now - 90 * DAY_MIN * MIN);
  const looks = new Map();
  const chances = new Map();
  const ids = [...new Set(rows.map((r) => Number(r.id)))];
  for (let i = 0; i < ids.length; i += 300) {
    const { sql, params } = inList(ids.slice(i, i + 300));
    const collect = (map, list) => { for (const s of list) map.set(Number(s.post_id), [...(map.get(Number(s.post_id)) || []), s]); };
    collect(looks, await db.all(`SELECT post_id, age_min, views, replies FROM engine_snapshots WHERE post_id IN (${sql}) ORDER BY age_min`, ...params));
    collect(chances, await db.all(`SELECT post_id, age_min, score FROM engine_predictions WHERE post_id IN (${sql}) ORDER BY age_min`, ...params));
  }

  const known = [];
  for (const r of rows) {
    const checks = parseJson(r.checks, {});
    const got = checks['24h'] || checks['3d'];
    const wait = (num(r.posted_ms) - Date.parse(r.posted_at)) / MIN;
    if (!got || !(wait >= 0)) continue;
    // Only what was known when the reply went out; a later look would be cheating.
    const before = (map) => (map.get(Number(r.id)) || []).filter((s) => num(s.age_min) <= wait + 1).pop();
    const look = before(looks);
    if (!look) continue;
    const { views, crowd } = estimate({ seen: look, seenAge: num(look.age_min), age: wait, followers: r.author_followers,
      usualViews: r.account_median_views, chance: before(chances)?.score, curve });
    known.push({ account: String(r.our_account || '').toLowerCase(), got: num(got.views), score: toScore(views),
      miss: Math.log1p(num(got.views)) - Math.log1p(views), keys: [waitBucket(wait), crowdBucket(crowd), authorKey(r.author_handle)] });
  }

  // How far off we usually are says nothing about one post against another, so take it out first. Then learn one
  // thing at a time, each from what the ones before it left unexplained, so no reply is counted twice.
  const mean = (list) => list.reduce((x, y) => x + y, 0) / (list.length || 1);
  const usualMiss = mean(known.map((k) => k.miss));
  for (const k of known) k.left = clamp(k.miss - usualMiss, -3, 3);
  const effects = {};
  for (let kind = 0; kind < 3; kind += 1) {
    const groups = new Map();
    for (const k of known) groups.set(k.keys[kind], [...(groups.get(k.keys[kind]) || []), k]);
    for (const [key, list] of groups) {
      if (list.length < ENOUGH || known.length < 2 * ENOUGH) continue;
      // Small groups are pulled towards "no difference".
      const effect = clamp((mean(list.map((k) => k.left)) * list.length) / (list.length + 10), -1, 1);
      effects[key] = Number(effect.toFixed(3));
      for (const k of list) k.left -= effect;
    }
  }

  // Does the score itself hold up? Each reply counts against the usual one of its own account.
  const usualOf = new Map([...new Set(known.map((k) => k.account))].map((a) => [a, known.filter((k) => k.account === a).map((k) => k.got)])
    .filter(([, list]) => list.length >= 3).map(([a, list]) => [a, median(list)]));
  const share = (top) => known.filter((k) => usualOf.get(k.account) > 0 && (k.score >= TOP_SCORE) === top).map((k) => k.got / usualOf.get(k.account));
  const [top, rest] = [share(true), share(false)];
  const proof = { top: top.length, rest: rest.length, needed: ENOUGH,
    times: top.length >= ENOUGH && rest.length >= ENOUGH && median(rest) > 0 ? Number((median(top) / median(rest)).toFixed(1)) : null };
  const learned = { at: nowIso(), replies: known.length, effects, proof };
  await setState(db, 'learning:replyEffects', learned);
  return learned;
}
