import type { TweetPost } from '../types';

// X post ids are "snowflakes": the top bits are milliseconds since the X epoch.
const X_EPOCH_MS = 1288834974657n;

/** When the post was published on X (ms), from postedAt or else the post id. */
export function postedAtMs(post: Pick<TweetPost, 'postedAt' | 'xPostId' | 'tweetUrl' | 'ageMin'>): number | null {
  if (post.postedAt) {
    const ms = Date.parse(post.postedAt);
    if (Number.isFinite(ms)) return ms;
  }
  const id = post.xPostId || post.tweetUrl?.match(/status\/(\d{10,})/)?.[1];
  if (id && /^\d{10,}$/.test(id)) {
    try {
      return Number((BigInt(id) >> 22n) + X_EPOCH_MS);
    } catch {
      // fall through
    }
  }
  return null;
}

/** Minutes since the post was published, as of `now` (stored ageMin was frozen at fetch time). */
export function liveAgeMin(post: Parameters<typeof postedAtMs>[0], now = Date.now()): number {
  const at = postedAtMs(post);
  if (at === null) return Math.max(1, post.ageMin || 1);
  return Math.max(1, Math.round((now - at) / 60_000));
}

/** "Just now", "12m ago", "3h ago", "2d ago" — computed live. */
export function timeAgoLabel(post: Parameters<typeof postedAtMs>[0], now = Date.now()): string {
  const m = liveAgeMin(post, now);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Full local date and time the post was published, e.g. "11 Dec 2026, 2:21 PM". */
export function postedLabel(post: Parameters<typeof postedAtMs>[0]): string {
  const at = postedAtMs(post);
  if (at === null) return '';
  return new Date(at).toLocaleString([], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Views per minute since publishing, using the live age. */
export function liveMomentum(post: TweetPost, now = Date.now()): number {
  return Math.max(0, Math.round((post.views || 0) / liveAgeMin(post, now)));
}

/**
 * "Best right now": viral chance (or a fallback from the viral label) fading with age,
 * half-life 6 hours, so fresh likely-viral posts lead and yesterday's hits sink.
 */
export function bestNowScore(post: TweetPost, now = Date.now()): number {
  const base =
    post.viralChance ??
    (post.viralStatus === 'Viral' ? 0.6 : post.viralStatus === 'Rising' ? 0.4 : 0.15);
  const boost = post.priority === 'High' ? 0.1 : 0;
  const hours = liveAgeMin(post, now) / 60;
  return (base + boost) * Math.pow(0.5, hours / 6);
}
