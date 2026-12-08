import { TweetPost } from '../types';
import { formatCompactNumber } from './replyHelpers';

export function buildShareableText(posts: TweetPost[]): string {
  return posts
    .map((p, idx) => {
      const badge = p.viralStatus && p.viralStatus !== 'Normal' ? `[${p.viralStatus.toUpperCase()}] ` : '';
      const topic = p.subtopic || p.categories[0] || 'AI';
      const snippet = p.text.replace(/\s+/g, ' ').trim().slice(0, 140);
      const suggestion = p.draftText || p.aiSuggestions?.[0] || '';
      return [
        `${idx + 1}. ${badge}${p.authorName} (${p.handle}) · ${topic} · ${formatCompactNumber(p.likes)} likes · ${formatCompactNumber(p.views)} views`,
        `   Link: ${p.tweetUrl}`,
        `   Post: "${snippet}${p.text.length > 140 ? '…' : ''}"`,
        ...(suggestion ? [`   Reply idea: ${suggestion}`] : []),
      ].join('\n');
    })
    .join('\n\n');
}

function csvEscape(val: unknown): string {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  return `"${s.replace(/"/g, '""')}"`;
}

export function downloadPostsCsv(posts: TweetPost[], filenamePrefix = 'xreply-viral-links'): void {
  const headers = [
    'Status',
    'Signal',
    'Source',
    'Subtopic',
    'Author',
    'Handle',
    'Likes',
    'Reposts',
    'Replies',
    'Views',
    'Tweet URL',
    'Post Text',
    'Suggested Reply',
  ];

  const rows = posts.map((p) => [
    p.status,
    p.viralStatus || (p.priority === 'High' ? 'Watchlist' : 'Normal'),
    p.source,
    p.subtopic || p.categories.join('; '),
    p.authorName,
    p.handle,
    p.likes,
    p.reposts,
    p.replies,
    p.views,
    p.tweetUrl,
    p.text,
    p.draftText || p.aiSuggestions?.[0] || '',
  ]);

  const csv = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `${filenamePrefix}-${dateStr}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
