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
    | 'agentPriority'
    | 'agentWhy'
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
  provider: 'api';
  /** Anthropic credentials are available on the server. */
  configured: boolean;
  model: 'claude-opus-5-5';
  judgeModel: 'claude-haiku-5-5';
  usage: { generations: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; costUsd: number; limit: number };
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

  /** Ask Claude for three new reply suggestions for this post (drafted and judged now). */
  suggest: (post: TweetPost, brandVoice?: string) =>
    call<{ xPostId: string; overlay: EngineOverlay; ai: { usage: AiStatus['usage'] } }>('/posts/suggestions', 'POST', {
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
      p.agentPriority !== merged.agentPriority ||
      p.agentWhy !== merged.agentWhy ||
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

// ---- always-on agent ----
export type AgentSettings = Pick<EngineSettings, 'agentEnabled' | 'agentTriageDailyLimit' | 'agentDeepDailyLimit' | 'agentDailyBudgetUsd' | 'agentAlertMinPriority'>;

export interface AgentStatus {
  enabled: boolean;
  configured: boolean;
  channels: string[];
  usage: { day?: string; triage?: number; deep?: number; triageCalls?: number; deepCalls?: number; costUsd?: number };
  settings: AgentSettings;
  worker: EngineWorkerStatus;
}

export interface AgentRun {
  id: number;
  post_id: number | null;
  story_id: number | null;
  x_post_id: string | null;
  handle: string | null;
  text: string | null;
  url: string | null;
  viral_score: number | null;
  title: string | null;
  stage: string;
  priority: number;
  decision: string;
  why_now: string | null;
  angle: string | null;
  drafts: Array<{ style: string; text: string; reason?: string }>;
  tools_used: string[];
  cost_usd: number;
  alerted: boolean;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface AgentPlaybook {
  version: number;
  day: string;
  created_at: string;
  content: {
    summary?: string;
    rules?: Array<{ rule: string; evidence: string }>;
    watchAccounts?: string[];
    hotTopics?: string[];
    replyStyles?: Array<{ style: string; when: string }>;
    avoid?: string[];
  };
  stats: Record<string, unknown>;
}

export interface AgentBrief {
  day: string;
  content: { headline?: string; rising?: unknown[]; angles?: unknown[] };
  delivered: string[];
}

export interface AgentStats {
  precision?: number | null;
  recall?: number | null;
  viralPosts?: number;
  caughtViralPosts?: number;
  highPriority?: number;
  costPerUsefulAlert?: number | null;
  /** Viral posts the agent did not mark High or Urgent in time. Text is the post's own words (display only). */
  missed?: Array<{ postId: number; viralScore: number; untrusted_text: { handle: string; text: string } }>;
}

export interface AgentEvents {
  status: string;
  count: number;
  byKind: Record<string, number>;
  events: Array<{ id: number; kind: string; status: string; detail: Record<string, unknown>; created_at: string }>;
}

export const agent = {
  status: () => call<AgentStatus>('/agent/status'),
  runs: (filter: 'All' | 'High+' | 'Alerts' = 'All') =>
    call<{ runs: AgentRun[] }>(`/agent/runs?limit=50&minPriority=${filter === 'High+' ? 2 : 0}${filter === 'Alerts' ? '&alerted=1' : ''}`),
  events: (status = 'new') => call<AgentEvents>(`/agent/events?status=${encodeURIComponent(status)}`),
  playbook: () => call<{ active: AgentPlaybook | null; versions: AgentPlaybook[] }>('/agent/playbook'),
  activate: (version: number) => call<{ active: AgentPlaybook | null; versions: AgentPlaybook[]; available: boolean }>(`/agent/playbook/${version}/activate`, 'POST'),
  briefs: () => call<{ briefs: AgentBrief[] }>('/agent/briefs'),
  stats: () => call<{ stats: AgentStats }>('/agent/stats'),
  runNightly: () => call<{ result: unknown; available: boolean }>('/agent/nightly/run', 'POST'),
  updateSettings: (patch: Partial<AgentSettings>) => call<{ settings: AgentSettings }>('/agent/settings', 'PATCH', patch),
};

// ---- Talk to the Brain (Admins only)
export type BrainNoteKind = 'Focus' | 'Avoid' | 'Style' | 'Context';
export interface BrainNoteInput { kind: BrainNoteKind; text: string; expiresOn: string }
export interface BrainNote { id: number; kind: BrainNoteKind; text: string; createdBy: string; createdAt: string; expiresAt: string | null; expired: boolean }
export interface BrainMessage { id: number; role: 'user' | 'brain'; text: string; tools: string[]; proposedNotes: BrainNoteInput[]; at: string }
export interface BrainUsage { costUsd: number; calls: number; limitUsd: number }
export interface BrainOverview {
  configured: boolean;
  workerAlive: boolean;
  notes: BrainNote[];
  messages: BrainMessage[];
  usage: BrainUsage;
  learning: {
    totals: { posts: number; labelled: number; viral: number };
    postTypes: { days: number; understood: number; waiting: number; types: { type: string; posts: number; labelled: number; viral: number; viralRate: number | null }[] };
    model: { id: number | null; samples?: number };
    days: { day: string; auc: number | null; earlyCatchRate: number | null; summary: string }[];
    playbook: { version: number; untrusted_text: { summary?: string } | null } | null;
  };
}

export const brain = {
  overview: () => call<BrainOverview>('/brain/overview'),
  ask: (message: string) => call<{ messages: BrainMessage[]; usage: BrainUsage }>('/brain/chat', 'POST', { message }),
  newChat: () => call<{ ok: boolean }>('/brain/chat/new', 'POST', {}),
  understand: () => call<{ tagged: number; reason?: string }>('/brain/understand', 'POST', {}),
  addNote: (note: BrainNoteInput) => call<{ note: BrainNote }>('/brain/notes', 'POST', note),
  updateNote: (id: number, note: BrainNoteInput) => call<{ note: BrainNote }>(`/brain/notes/${id}`, 'PATCH', note),
  deleteNote: (id: number) => call<{ ok: boolean }>(`/brain/notes/${id}`, 'DELETE'),
};
