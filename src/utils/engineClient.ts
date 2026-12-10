// Client for /api/engine/* — the engine's API. These calls never read from X,
// except "Search X" on a news story and "Read sources now".
import {
  AuditEvent,
  EngineAccount,
  EngineBudget,
  EngineSettings,
  EngineWatchlist,
  EngineWorkerStatus,
  TweetPost,
} from '../types';

export class EngineError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = typeof data.code === 'string' ? data.code : undefined;
  }
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api/engine${path}`, {
    method,
    credentials: 'include',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new EngineError(data?.error || `Request failed (${res.status})`, res.status, data);
  return data as T;
}

/** Engine fields layered onto the app's post with the same X id. */
export type EngineOverlay = Partial<
  Pick<
    TweetPost,
    | 'viralChance'
    | 'score'
    | 'scoreReasons'
    | 'scoredAt'
    | 'firstAlertAt'
    | 'isViral'
    | 'viralReason'
    | 'hook'
    | 'format'
    | 'starred'
    | 'watchlistName'
    | 'aiSuggestions'
    | 'aiStyles'
    | 'aiGeneratedAt'
    | 'aiModel'
    | 'aiStatus'
    | 'aiError'
    | 'likes'
    | 'reposts'
    | 'replies'
    | 'views'
  >
>;

export interface AiStatus {
  /** "cli" = local Claude Code CLI, "api" = Anthropic API key */
  provider: 'cli' | 'api';
  /** This server can write suggestions itself. */
  configured: boolean;
  /** Requests are queued for the engine worker (CLI provider on a server without the CLI, e.g. Vercel). */
  queued: boolean;
  model: string;
  usage: { generations: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; costUsd: number; limit: number };
}

export interface EngineSync {
  overlay: Record<string, EngineOverlay>;
  newPosts: TweetPost[];
  budget: EngineBudget;
  settings: EngineSettings;
  worker: EngineWorkerStatus;
  ai: AiStatus;
  serverTime: number;
}

export interface WatchlistsResponse {
  lists: EngineWatchlist[];
  accounts: EngineAccount[];
}

export const engine = {
  sync: () => call<EngineSync>('/sync'),
  audit: () => call<{ audit: AuditEvent[] }>('/audit'),

  /** Ask Claude for three new reply suggestions for this post (written now, or queued for the worker). */
  suggest: (post: TweetPost, brandVoice?: string) =>
    call<{ xPostId: string; queued: boolean; overlay: EngineOverlay; ai: { usage: AiStatus['usage'] } }>('/posts/suggestions', 'POST', {
      post,
      brandVoice,
    }),

  // ---- watchlists & stars ----
  watchlists: () => call<WatchlistsResponse>('/watchlists'),
  createList: (name: string, description = '') => call<WatchlistsResponse & { id: number }>('/watchlists', 'POST', { name, description }),
  updateList: (id: number, patch: Partial<Pick<EngineWatchlist, 'name' | 'description' | 'enabled'>>) =>
    call<WatchlistsResponse>(`/watchlists/${id}`, 'PATCH', patch),
  deleteList: (id: number) => call<WatchlistsResponse>(`/watchlists/${id}`, 'DELETE'),
  addAccount: (a: { handle: string; name?: string; watchlistId: number | null; starred?: boolean }) =>
    call<WatchlistsResponse & { account: EngineAccount }>('/accounts', 'POST', a),
  updateAccount: (id: number, patch: Partial<Pick<EngineAccount, 'starred' | 'enabled' | 'watchlistId' | 'name' | 'notes'>>) =>
    call<WatchlistsResponse & { account: EngineAccount }>(`/accounts/${id}`, 'PATCH', patch),
  removeAccount: (id: number) => call<WatchlistsResponse>(`/accounts/${id}`, 'DELETE'),

  // ---- settings ----
  updateSettings: (patch: Partial<EngineSettings>) => call<{ settings: EngineSettings; budget: EngineBudget }>('/settings', 'PATCH', patch),
};

/**
 * Merge the engine overlay into the app's posts. Returns the same array when nothing
 * changed, so React (and the app's Supabase sync) only see real changes.
 */
export function applyEngineSync(prev: TweetPost[], sync: Pick<EngineSync, 'overlay' | 'newPosts'>): TweetPost[] {
  let changed = false;
  const seen = new Set<string>();
  const next = prev.map((p) => {
    const key = p.xPostId || String(p.tweetUrl || '').match(/status\/(\d+)/)?.[1] || '';
    if (key) seen.add(key);
    const o = key ? sync.overlay[key] : undefined;
    if (!o) return p;
    const merged: TweetPost = { ...p, ...o, aiSuggestions: o.aiSuggestions ?? p.aiSuggestions, engineTracked: true };
    const differs =
      p.viralChance !== merged.viralChance ||
      p.aiGeneratedAt !== merged.aiGeneratedAt ||
      p.aiStatus !== merged.aiStatus ||
      p.likes !== merged.likes ||
      p.views !== merged.views ||
      p.isViral !== merged.isViral ||
      p.starred !== merged.starred ||
      !p.engineTracked;
    if (!differs) return p;
    changed = true;
    return merged;
  });
  const additions = sync.newPosts.filter((np) => np.xPostId && !seen.has(np.xPostId));
  if (additions.length) changed = true;
  if (!changed) return prev;
  return [...additions.map((np) => ({ ...np, engineTracked: true })), ...next];
}

// ---- learning engine ----

export interface LearningDay {
  day: string;
  postsCollected: number;
  postsLabeled: number;
  viralCount: number;
  modelId: number | null;
  accuracy: {
    n?: number;
    auc?: number | null;
    precisionAtThreshold?: number | null;
    recallAtThreshold?: number | null;
    precisionTop10?: number | null;
    earlyCatchRate?: number | null;
    medianMinutesToAlert?: number | null;
    viralTotal?: number;
  };
  summary: string;
}

export interface PatternRow {
  value: string;
  latest: { n: number; viral: number; rate: number; medianEngagement: number | null };
  previous: { n: number; viral: number; rate: number; medianEngagement: number | null };
  lift: number | null;
  change: number;
}

export interface EngineInsights {
  learningCurve: LearningDay[];
  latest: {
    day: string;
    summary: string;
    patterns: { overallRate?: number; latestCount?: number; previousCount?: number; dimensions?: Record<string, PatternRow[]> };
    accounts: Array<{ handle: string; name: string; starred: boolean; labeledPosts: number; viralHits: number; hitRate: number; medianEngagement: number | null }>;
  } | null;
  model: { id: number | null; kind: string; trainedAt: string | null; samples: number; positives: number; metrics: Record<string, unknown> };
  totals: { posts: number; labelled: number; viral: number; snapshots: number };
  growthCurve: Array<[number, number]>;
  lastRun: { day: string; at: string; ms: number } | null;
  minSamples: number;
  minPositives: number;
}

export const learning = {
  insights: () => call<EngineInsights>('/insights'),
  runNow: () => call<{ summary: string; insights: EngineInsights }>('/learning/run', 'POST'),
};

// ---- outside news ----

export interface NewsStory {
  id: number;
  title: string;
  keywords: string[];
  topics: string[];
  firstSeenAt: string;
  lastSeenAt: string;
  items: Array<{ title: string; url: string | null; publishedAt: string; score: number | null; source: string; official: boolean }>;
  itemCount: number;
  sourceCount: number;
  official: boolean;
  heat: number;
  hot: boolean;
  xPostsLocal: number;
  xCheckedAt: string | null;
  xFound: number | null;
}

export interface NewsSource {
  id: number;
  name: string;
  kind: 'rss' | 'hn' | 'gnews' | 'page';
  url: string;
  linkPrefix: string | null;
  topic: string | null;
  official: boolean;
  weight: number;
  everyMin: number;
  enabled: boolean;
  lastCheckedAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  itemsSeen: number;
}

export const news = {
  list: () => call<{ stories: NewsStory[]; sources: NewsSource[] }>('/news'),
  refresh: () => call<{ stories: NewsStory[]; sources: NewsSource[] }>('/news/refresh', 'POST'),
  addSource: (s: { name?: string; kind: NewsSource['kind']; url: string; linkPrefix?: string; official?: boolean; everyMin?: number; topic?: string }) =>
    call<{ sources: NewsSource[] }>('/news/sources', 'POST', s),
  updateSource: (id: number, patch: Partial<Pick<NewsSource, 'enabled' | 'official' | 'weight' | 'everyMin'>>) =>
    call<{ sources: NewsSource[] }>(`/news/sources/${id}`, 'PATCH', patch),
  removeSource: (id: number) => call<{ sources: NewsSource[] }>(`/news/sources/${id}`, 'DELETE'),
  searchX: (storyId: number) => call<{ stories: NewsStory[] }>(`/news/stories/${storyId}/xcheck`, 'POST'),
  dismiss: (storyId: number) => call<{ stories: NewsStory[] }>(`/news/stories/${storyId}/dismiss`, 'POST'),
};
