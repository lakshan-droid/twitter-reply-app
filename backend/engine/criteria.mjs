// The rules for a post worth building on: how fresh it is, how it did for its size, and what kind it is.
// Only plain counting here, and no imports, so the X fetch, the finder and the references all use the same rules.
const HOUR = 3_600_000;
/** Older than this, nothing new is built on a post. */
export const TOO_OLD_MS = 48 * HOUR;

/** "Viral" needs real reach, judged against the account's usual views, or its followers when we do not know those. */
const VIRAL_VIEWS = 100_000;
const SMALL_VIRAL_VIEWS = 10_000;
const RISING_VIEWS = 1_000;
export const SITE_POINTS = 200;
export const NEWS_OUTLETS = 3;
export const NEWS_POSTS = 5;
export const MIN_LIKES = 10;
export const SMALL_FOLLOWERS = 25_000;
export const BIG_FOLLOWERS = 100_000;

/** viral, rising or unproven, for a post on X. `reach` is views / followers, `usual` is views / the account's usual views. */
export function proofOf({ views, reach = null, usual = null, viral }) {
  if (viral) return 'viral';
  // How many times more than normal. Half the followers seeing one post is already a lot.
  const times = usual ?? (reach === null ? null : reach * 2);
  if (views >= VIRAL_VIEWS && (times === null || times >= 1)) return 'viral';
  if (views >= SMALL_VIRAL_VIEWS && (usual ?? reach ?? 0) >= 5) return 'viral';
  return views >= RISING_VIEWS && (usual === null ? (reach ?? 0) >= 0.5 : usual >= 1.5) ? 'rising' : 'unproven';
}

/** Still early, but already more than an account of this size gets: worth keeping from a fetch. */
export const beatsItsSize = ({ views, likes, followers }) => followers > 0 && views >= 500 && likes >= MIN_LIKES && views >= followers * 0.5;

/**
 * Is it speeding up? `points` are [time, number] readings. The last stretch has to be at least as fast as the
 * whole time before it. One reading proves nothing, and neither does one from long ago.
 */
export function speedingUp(points, postedMs, now) {
  const list = points.filter(([ms]) => ms > postedMs).sort((a, b) => a[0] - b[0]);
  const last = list[list.length - 1];
  const before = last && [...list].reverse().find(([ms]) => last[0] - ms >= HOUR);
  if (!before || now - last[0] > 6 * HOUR || last[1] <= before[1]) return false;
  return (last[1] - before[1]) / (last[0] - before[0]) >= before[1] / (before[0] - postedMs);
}

/** 0-6 hours is best, 6-12 preferred, 12-24 accepted, 24-48 only while it speeds up. Older, or slowing down: null. */
export function freshnessOf(postedMs, now, isSpeedingUp = () => false) {
  const hours = (now - postedMs) / HOUR;
  if (!Number.isFinite(hours) || hours > 48) return null;
  if (hours <= 6) return 'top';
  if (hours <= 12) return 'preferred';
  if (hours <= 24) return 'accepted';
  return isSpeedingUp() ? 'growing' : null;
}
export const FRESH_WEIGHT = { top: 3, preferred: 2.4, accepted: 1.6, growing: 1.6 };

const FOUNDER_BIO = /\b(co-?founder|founder|founded|ceo|indie ?hacker|solopreneur|building @|bootstrapp)/i;
/** What an X profile says about itself. Comes with the post, so it is no extra read. */
export function authorKindOf(user) {
  if (user?.verified_type === 'Business') return 'brand';
  return FOUNDER_BIO.test(user?.description || '') ? 'founder' : null;
}

const FOUNDER_TEXT = /(\bi (just )?(built|launched|shipped|quit my job|sold my|bootstrapped|raised)\b|\bmy (startup|saas|co-?founder)\b|\bwe (just )?(launched|raised|shipped)\b|\bbuild(ing)? in public\b|\bfirst (paying )?(customer|100 users)\b|\b(mrr|arr)\b|^show hn:)/i;
const POLITICS = /\b(trump|vance|white house|congress|senat(e|ors?)|republicans?|democrats?|gop|supreme court|executive order|federal reserve|fomc|powell|tariffs?|treasury|midterms?)\b|\bthe (Fed|SEC)\b/i;
const MARKETS = /\b(crypto|bitcoin|btc|ethereum|stablecoins?|ai|artificial intelligence|openai|anthropic|nvidia|chips?|stocks?|nasdaq|s&p|markets?|(interest )?rates?)\b/i;

/** The kinds of trend we look for. One post can be several. */
export function kindsOf({ kind, text, followers, authorKind, proof }) {
  const out = [];
  if (kind !== 'news' && followers && followers < SMALL_FOLLOWERS && proof !== 'unproven') out.push('small');
  if (kind !== 'news' && (authorKind === 'founder' || FOUNDER_TEXT.test(text))) out.push('founder');
  if (authorKind === 'brand') out.push('brand');
  if (kind === 'news') out.push('news');
  if (POLITICS.test(text) && MARKETS.test(text)) out.push('politics');
  return out;
}

// ---------------------------------------------------------------- subjects that need a second look
const RELIGION = /\b(religio(n|us)|churche?s?|mosques?|synagogues?|islam(ic)?|muslims?|christian(s|ity)?|jesus|christ|catholics?|hindu(s|ism)?|jew(s|ish)?|buddhis(m|ts?)|quran|bible|allah|pope|prayers?|worship)\b/i;
const PARTIES = /\b(elections?|voters?|democrats?|republicans?|maga|left-wing|right-wing|liberals?|conservatives?|politicians?|president|prime minister|parliament|bjp|abortion|immigrants?|gun control|israel|gaza|palestin\w+|ukraine)\b/i;

/** Warnings for the person who approves. They never reject anything by themselves. */
export function topicWarnings(text, original = '') {
  const out = [];
  const politics = (t) => POLITICS.test(t) || PARTIES.test(t);
  if (RELIGION.test(text)) out.push('Touches religion. Think twice before posting it.');
  else if (RELIGION.test(original)) out.push('The original touches religion. Make sure ours stays out of it.');
  if (politics(text)) out.push('Touches politics. Make sure it takes no side.');
  else if (politics(original)) out.push('The original is about politics. Make sure ours takes no side.');
  return out;
}

// ---------------------------------------------------------------- why something is rejected
/** About the original post. Freshness and performance are counted; the other two are for people to say. */
export const POST_CRITERIA = { freshness: 'Too old', performance: 'Low impressions', fit: 'Not relevant to us', risk: 'Too risky for us' };
/** About our text. */
export const TEXT_CRITERIA = { originality: 'Not original', personality: 'Not our voice', engagement: 'Would not get reactions', human: 'Sounds like AI', safe: 'Wrong or unsafe' };
export const CRITERIA = { ...POST_CRITERIA, ...TEXT_CRITERIA };
export const SCORED = Object.keys(TEXT_CRITERIA);
export const PASS_SCORE = 6;
/** "Not our voice: too corporate", or null when the criterion is not one of ours. */
export const reasonOf = (criteria, id, detail = '') => (Object.hasOwn(criteria, String(id)) ? `${criteria[id]}${String(detail || '').trim() ? `: ${String(detail).trim().slice(0, 300)}` : ''}` : null);
