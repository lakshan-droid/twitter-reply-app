import { TweetPost } from '../types';

export function findSimilarReply(
  targetPost: TweetPost,
  draftText: string,
  allPosts: TweetPost[]
): TweetPost | null {
  const toWordSet = (text: string) =>
    new Set(text.toLowerCase().match(/[a-z0-9']+/g) || []);
  const draftWords = toWordSet(draftText);
  if (draftWords.size < 4) return null;

  return (
    allPosts.find((other) => {
      if (other.id === targetPost.id || !other.draftText || other.status !== 'Replied') {
        return false;
      }
      const otherWords = toWordSet(other.draftText);
      const intersection = [...draftWords].filter((w) => otherWords.has(w)).length;
      const union = draftWords.size + otherWords.size - intersection;
      return union > 0 && intersection / union > 0.6;
    }) || null
  );
}

export function containsUrl(text: string): boolean {
  return /(https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(com|io|ai|xyz|org|co|dev)\b/i.test(
    text
  );
}

export function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.round(msRemaining / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatCompactNumber(n: number): string {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

export function formatNowTime(): string {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}
