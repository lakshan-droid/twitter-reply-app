// Client for /api/engine/* — the engine's API. These calls never read from X,
// except "Search X" on a news story and "Read sources now".
import {
  ActivityEvent,
  ActivityPerson,
  FeedItem,
  NoteKind,
  TeamNote,
  OwnPost,
  OurResults,
  OurVersions,
  Finds,
  PostFormat,
  LiveTrends,
  TodaysPlan,
  EditLessons,
  Persona,
  PostReference,
  PostSource,
  ConnectedSites,
  PostMedia,
  PostedPage,
  ReplyChance,
  WorldFeed,
  EngineAccount,
  EngineBudget,
  EngineSettings,
  EngineWatchlist,
  EngineWorkerStatus,
  TweetPost,
  WorkActionName,
  WorkItem,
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
    | 'aiAccount'
    | 'media'
    | 'mediaAbout'
    | 'aiAccountWhy'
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
  /** By X id, for posts less than a day old. Not on the posts: it changes by the minute. */
  replyChances: Record<string, ReplyChance>;
  /** Changes to the team's work since the last sync. */
  work: WorkItem[];
  budget: EngineBudget;
  settings: EngineSettings;
  own: OwnPost[];
  worker: EngineWorkerStatus;
  ai: AiStatus;
  serverTime: number;
}

export interface WatchlistsResponse {
  lists: EngineWatchlist[];
  accounts: EngineAccount[];
}

export const engine = {
  sync: (since = 0) => call<EngineSync>(`/sync?since=${since}`),

  /** Ask Claude for three new reply suggestions for this post (drafted and judged now). */
  suggest: (post: TweetPost, brandVoice?: string, account?: string) =>
    call<{ xPostId: string; overlay: EngineOverlay; ai: { usage: AiStatus['usage'] } }>('/posts/suggestions', 'POST', {
      post,
      brandVoice,
      account,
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
      p.mediaAbout !== merged.mediaAbout ||
      (p.media?.length ?? 0) !== (merged.media?.length ?? 0) ||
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

// ---- the team's work and who did what ----

/** Ask the server to change a post's work. It decides; a refusal (someone else holds it) is thrown. */
export const workAction = (
  action: WorkActionName,
  post: Pick<TweetPost, 'tweetUrl'> & Partial<TweetPost>,
  extra: { draftText?: string; replyAccount?: string; reason?: string; url?: string } = {}
) => call<{ work: WorkItem | null }>('/work', 'POST', { action, post, ...extra }).then((r) => r.work);

export const activity = {
  list: (q: { userId?: number; kind?: string; action?: string; post?: string; before?: number; limit?: number } = {}) => {
    const params = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]));
    return call<{ events: ActivityEvent[]; more: boolean }>(`/activity?${params}`);
  },
  posted: (q: { platform: string; account: string; userId: string; search: string; limit: number }) => call<PostedPage>(`/posted?${new URLSearchParams({ ...q, limit: String(q.limit) })}`),
  summary: (days: number) => call<{ days: number; people: ActivityPerson[] }>(`/activity/summary?days=${days}`),
};

export const ownPost = (action: 'save' | 'submit' | 'withdraw' | 'back' | 'delete', body: { id?: string; text?: string; reason?: string; media?: PostMedia[]; title?: string; from?: PostSource | null; targets?: { account?: string; accountId?: string }[] }) => call<{ post: OwnPost | null }>('/own', 'POST', { action, ...body });
/** Approve a post for LinkedIn, Instagram or another connected site. */
export const sendOwnPost = (body: { id: string; text: string; accountId: string; agreed: boolean }) => call<{ post: OwnPost }>('/own/send', 'POST', body);
export const checkOwnPosts = () => call<{ finished: number }>('/own/check', 'POST', {});

/** Write our own versions of a post. No account means the AI chooses the one that fits. */
/** Posts worth building on right now. Reads nothing from X. */
export const listFinds = () => call<Finds>('/finds');
/** Judges the posts and trends nobody judged yet. */
export const checkFit = () => call<Finds>('/finds/fit', 'POST');
/** Nobody builds on this post any more. */
export const rejectFind = (body: { url: string; criterion: string; reason: string }) => call<Finds>('/finds/reject', 'POST', body);
/** The numbers behind a post, or null when the engine never saw it. */
export const referenceOf = (url: string) => call<{ reference: PostReference | null }>(`/reference?url=${encodeURIComponent(url)}`).then((r) => r.reference);
/** Change, replace or reject one suggestion. Uses one AI call. */
export const revise = (body: { kind: 'reply' | 'post'; action: 'change' | 'new' | 'reject'; text: string; account: string; url: string; source: string; others: string[]; asked: string[]; format?: string; concept?: string; ask?: string; criterion?: string; reason?: string }) =>
  call<{ text: string; label: string; borrowed: string; said: string; check: string[]; format?: PostFormat; concept?: string }>('/revise', 'POST', body);
export const recreate = (body: { text: string; url: string; account: string; wish: string }) => call<OurVersions>('/recreate', 'POST', body);
export const ourResults = {
  get: () => call<OurResults>('/results'),
  /** Admins: read the numbers that are due now. One X read per post. */
  check: () => call<{ check: { checked: number; added: number; waiting?: number; reason?: string }; results: OurResults }>('/results/check', 'POST'),
};

export const trends = {
  list: () => call<LiveTrends>('/trends'),
  /** Looks again, at most every ten minutes. Reads nothing from X. */
  refresh: () => call<LiveTrends>('/trends/refresh', 'POST'),
};
export const plan = {
  get: () => call<TodaysPlan>('/plan'),
  /** One AI call for all accounts. */
  write: () => call<TodaysPlan>('/plan', 'POST'),
  /** Rejects the post behind an idea. A new idea from another post takes its place. */
  reject: (body: { account: string; url: string; criterion: string; reason: string }) => call<TodaysPlan>('/plan/reject', 'POST', body),
};

export const personas = {
  list: () => call<{ personas: Persona[] }>('/personas'),
  save: (persona: Persona) => call<{ persona: Persona }>('/personas', 'PUT', persona),
};

/** Accounts on LinkedIn, Instagram and other sites. */
export const sites = {
  list: (fresh = false) => call<ConnectedSites>(`/sites${fresh ? '?fresh=1' : ''}`),
  connect: (body: { platform: string; handle?: string; appPassword?: string; accountId?: string }) => call<{ authUrl?: string; connected?: boolean }>('/sites/connect', 'POST', body),
  remove: (id: string) => call<{ ok: boolean }>(`/sites/accounts/${encodeURIComponent(id)}`, 'DELETE'),
  upload: (body: { contentType: string; size: number }) => call<{ id: string; uploadUrl: string }>('/sites/upload', 'POST', body),
  uploadDone: (body: { id: string; contentType: string; size: number }) => call<{ media: PostMedia }>('/sites/upload/done', 'POST', body),
  file: async (file: File) => {
    const res = await fetch(`/api/engine/sites/file?type=${encodeURIComponent(file.type)}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new EngineError(data?.error || `Upload failed (${res.status})`, res.status, data);
    return data as { media: PostMedia };
  },
};

export const world = {
  list: (q: { platform: string; sort: string; search: string; limit: number }) => call<WorldFeed>(`/world?${new URLSearchParams({ ...q, limit: String(q.limit) })}`),
  refresh: () => call<{ read: number; added: number; errors: string[] }>('/world/refresh', 'POST', {}),
};
/** Is this post on X? Only those can be posted to, and drafted for by the AI, from inside the app. */
export const isOnX = (p: Pick<TweetPost, 'tweetUrl' | 'xPostId' | 'platform'>) => (p.platform ? p.platform === 'x' : Boolean(p.xPostId) || /^https?:\/\/(www\.|mobile\.)?(x|twitter)\.com\//i.test(p.tweetUrl));

export const teamFeed = {
  list: (filter: string, limit: number) => call<{ items: FeedItem[]; more: boolean }>(`/feed?filter=${filter}&limit=${limit}`),
  notes: (thread: string) => call<{ notes: TeamNote[] }>(`/notes?thread=${encodeURIComponent(thread)}`),
  add: (note: { kind: NoteKind; text: string; link?: string; thread?: string; post?: Partial<TweetPost> }) => call<{ threadKey: string }>('/notes', 'POST', note),
  use: (id: number) => call<{ ok: boolean }>(`/notes/${id}/use`, 'POST', {}),
  remove: (id: number) => call<{ ok: boolean }>(`/notes/${id}`, 'DELETE'),
};

const xIdOf = (p: Pick<TweetPost, 'xPostId' | 'tweetUrl'>) => p.xPostId || String(p.tweetUrl || '').match(/status\/(\d+)/)?.[1] || '';
export const chanceOf = (chances: Record<string, ReplyChance> | undefined, p: Pick<TweetPost, 'xPostId' | 'tweetUrl'>): ReplyChance | undefined => chances?.[xIdOf(p)];
/** Same rule as describePost in backend/engine/work.mjs. */
export const workKey = (p: Pick<TweetPost, 'xPostId' | 'tweetUrl'>) => (xIdOf(p) ? `x:${xIdOf(p)}` : `url:${String(p.tweetUrl || '').toLowerCase()}`);

function withWork(p: TweetPost, w: WorkItem): TweetPost {
  const done = w.status === 'Replied';
  return {
    ...p,
    platform: w.platform,
    status: w.status,
    ownerId: w.ownerId,
    ownerName: w.ownerName,
    lockUntil: w.lockUntil,
    draftText: w.draftText ?? undefined,
    replyAccount: w.replyAccount || p.replyAccount,
    approverId: w.approverId ?? undefined,
    rejectionReason: w.rejectionReason ?? undefined,
    intentUrl: w.intentUrl ?? undefined,
    handoffAt: w.handoffAt ?? undefined,
    proofUrl: w.proofUrl ?? undefined,
    lane: w.lane ?? undefined,
    verified: done,
    doneTime: w.doneAt ? new Date(w.doneAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : undefined,
    workRev: w.rev,
  };
}

/** Lay the server's work over the app's posts; posts a teammate is working on are added when missing here. */
export function applyWork(prev: TweetPost[], items: WorkItem[], includeNew = false): TweetPost[] {
  if (!items.length) return prev;
  const byKey = new Map(items.map((w) => [w.key, w]));
  const seen = new Set<string>();
  let changed = false;
  let maxId = 0;
  const next: TweetPost[] = [];
  for (const p of prev) {
    maxId = Math.max(maxId, p.id);
    const key = workKey(p);
    seen.add(key);
    const w = byKey.get(key);
    if (w?.removed) {
      changed = true;
    } else if (!w || (p.workRev ?? 0) >= w.rev) {
      next.push(p);
    } else {
      changed = true;
      next.push(withWork(p, w));
    }
  }
  const usedIds = new Set(next.map((p) => p.id));
  const missing = items.filter((w) => !w.removed && (includeNew || w.status !== 'New') && !seen.has(w.key)).map((w) => {
    const own = Number(w.post.id);
    const id = own > 0 && !usedIds.has(own) ? own : ++maxId;
    usedIds.add(id);
    maxId = Math.max(maxId, id);
    const base: TweetPost = {
      id, authorName: w.post.handle || 'Unknown', handle: '', initials: 'X', avatarTone: 'slate', categories: [], source: 'Keyword Search', text: '',
      timeAgo: '', timestampLabel: '', likes: 0, reposts: 0, replies: 0, views: 0, momentum: 0, ageMin: 0, why: '', eligibleForApi: false,
      ...w.post, aiSuggestions: [], xPostId: w.xPostId ?? undefined, tweetUrl: w.tweetUrl, engineTracked: true,
      status: w.status, ownerId: w.ownerId, replyAccount: w.replyAccount || '@company_official', lockUntil: w.lockUntil,
    };
    return withWork({ ...base, id }, w);
  });
  return changed || missing.length ? [...missing, ...next] : prev;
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
  /** Did replies to high-scoring posts really do better? `times` is null until there are enough. */
  replyProof: { top: number; rest: number; needed: number; times: number | null } | null;
  edits: EditLessons;
  learningLimits: Record<EngineSettings['learningReads'], number>;
  minSamples: number;
  minPositives: number;
}

export const learning = {
  insights: () => call<EngineInsights>('/insights'),
  removeLesson: (rule: string) => call<{ edits: EditLessons }>('/learning/lessons/remove', 'POST', { rule }),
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
