export type TopicCategory =
  | 'Vibe coding'
  | 'AI & data'
  | 'Multimodal AI'
  | 'Uncensored AI'
  | 'Web3';

export type UserRole = 'Member' | 'Approver' | 'Admin';

export type PostStatus =
  | 'New'
  | 'Claimed'
  | 'Pending approval'
  | 'Approved'
  | 'Verifying'
  | 'Replied';

export type NavPage =
  | 'Overview'
  | 'Feed'
  | 'Regional Trends'
  | 'Approval Queue'
  | 'Posted Links'
  | 'My Drafts'
  | 'Watchlist'
  | 'News Signals'
  | 'Engine Insights'
  | 'Agent'
  | 'Brain'
  | 'Accounts & Team'
  | 'API Cost'
  | 'Admin & Audit';

export type RegionCode = 'US' | 'IN' | 'GB' | 'GLOBAL';

export interface RegionalTrend {
  rank: number;
  name: string;
  tweetCount: number | null;
}

export type StatusFilter = 'All' | 'Likely viral' | 'Unclaimed' | 'In progress' | 'Pending approval' | 'Replied';
export type SortOption = 'Best right now' | 'Viral chance' | 'Relevance' | 'Fastest growing' | 'Latest';
/** Hide unclaimed posts published longer ago than this. */
export type PostedWithin = '6h' | '24h' | '48h' | '7d' | 'all';
export type ViewMode = 'table' | 'cards';

export interface TeamMember {
  id: number;
  name: string;
  roleTitle: string;
  role: UserRole;
  department: string;
  email: string;
  avatarColor: string;
  initials: string;
  twoFactorEnabled: boolean;
  active: boolean;
}

export interface ConnectedAccount {
  id: string;
  name: string;
  department: string;
  authorizedUserIds: number[];
  connected: boolean;
  tokenHealth: 'Healthy' | 'Expiring soon';
  browserProfile: string;
  dailyCap: number;
  repliesToday: number;
}

export interface WatchlistAccount {
  id: string;
  name: string;
  handle: string;
  category: 'Big Tech & Founders' | 'Crypto Leaders' | 'AI Researchers';
  followers: string;
  lastChecked: string;
  postsToday: number;
  enabled: boolean;
}

export interface TweetPost {
  id: number;
  xPostId?: string;
  authorName: string;
  handle: string;
  initials: string;
  avatarTone: 'coral' | 'slate' | 'emerald' | 'indigo';
  categories: TopicCategory[];
  subtopic?: string;
  /** Hey Open themes this post belongs to, e.g. 'Hey Open: Unified memory'. */
  heyOpenThemes?: string[];
  /** How closely the post fits Hey Open's themes (0 = not at all). */
  heyOpenScore?: number;
  viralStatus?: 'Viral' | 'Rising' | 'Normal';
  source: 'Keyword Search' | 'Watchlist';
  text: string;
  tweetUrl: string;
  timeAgo: string;
  timestampLabel: string;
  likes: number;
  reposts: number;
  replies: number;
  views: number;
  score?: number;
  priority?: 'High' | 'Normal';
  momentum: number; // views/min
  ageMin: number;
  why: string;
  aiSuggestions: string[];
  status: PostStatus;
  ownerId: number | null;
  eligibleForApi: boolean;
  replyAccount: string;
  lockUntil: number;
  draftText?: string;
  approverId?: number;
  rejectionReason?: string;
  intentUrl?: string;
  proofUrl?: string;
  doneTime?: string;
  verified?: boolean;
  lane?: 'API' | 'X hand-off' | 'Manual';
  checkin1h?: string;
  checkin24h?: string;

  // ---- From the engine (layered on by GET /api/engine/sync) ----
  /** The engine tracks this post (it may be newer than the feed's 3K-views rule). */
  engineTracked?: boolean;
  postedAt?: string;
  /** Predicted chance (0..1) this post goes viral, and why. */
  viralChance?: number | null;
  agentPriority?: number;
  agentWhy?: string;
  scoreReasons?: Array<{ label: string; impact: number }>;
  scoredAt?: string | null;
  firstAlertAt?: string | null;
  /** Known ~24h after posting: did it really go viral? */
  isViral?: boolean | null;
  viralReason?: string | null;
  hook?: string | null;
  format?: string | null;
  starred?: boolean;
  watchlistName?: string | null;
  /** Claude-written suggestions: style of each, when and by which model, and status. */
  aiStyles?: string[];
  aiGeneratedAt?: string | null;
  aiModel?: string | null;
  aiStatus?: 'working' | 'ready' | 'error' | null;
  aiError?: string | null;
}

export interface AuditEvent {
  id: string;
  who: string;
  role: UserRole | 'System';
  action: string;
  target: string;
  account: string;
  ip: string;
  time: string;
}

export interface CategoryThreshold {
  category: TopicCategory;
  minLikes: number;
  minViews: number;
  minVelocity: number;
}

export interface AdminSettings {
  brandVoice: string;
  llmProvider: 'Claude 3.7 Sonnet' | 'Grok 3';
  dailyPostLimit: number;
  hourlyPostLimit: number;
  minDelayMinutes: number;
  monthlyBudgetUsd: number;
  pauseAllPosting: boolean;
  requireApproval: boolean;
}

export interface FetchLogEntry {
  id: string;
  time: string;
  trigger: 'Auto' | 'Manual' | 'Initial' | 'Regional' | 'Scheduled';
  topic: string;
  mode: 'since_id' | '24h_window' | 'trends';
  fetchedCount: number;
  addedCount: number;
  creditsUsedUsd: number;
  durationMs: number;
}

// ---------------------------------------------------------------- engine

/** A named group of watched accounts. Pausing a list stops polling its (unstarred) accounts. */
export interface EngineWatchlist {
  id: number;
  name: string;
  description: string;
  enabled: boolean;
}

/**
 * An account the engine watches.
 * Tier S = starred (every 2 min, never slowed), A = goes viral often (5 min), B = watchlist (15 min), C = discovered (hourly).
 */
export interface EngineAccount {
  id: number;
  handle: string;
  name: string;
  watchlistId: number | null;
  watchlistName: string | null;
  source: 'manual' | 'seed' | 'discovered';
  starred: boolean;
  enabled: boolean;
  listEnabled: boolean;
  tier: 'S' | 'A' | 'B' | 'C';
  followers: number | null;
  lastCheckedAt: string | null;
  lastPostAt: string | null;
  postsSeen: number;
  viralHits: number;
  medianLikes: number | null;
  medianViews: number | null;
  readsSpent: number;
  postsToday: number;
  notes: string;
  checkEveryMin: number;
  nextCheckAt: string | null;
}

export type BudgetCategory = 'starred' | 'watchlist' | 'recheck' | 'discovery' | 'ops';

export interface EngineBudget {
  day: string;
  cap: number;
  used: number;
  remaining: number;
  costPerReadUsd: number;
  spentUsd: number;
  duplicatesToday: number;
  wastedUsd: number;
  capUsd: number;
  app: { todaySpendUsd: number; dailyLimitUsd: number; remainingTodayUsd: number } | null;
  categories: Record<BudgetCategory, { share: number; cap: number; used: number; remaining: number; duplicates: number }>;
}

export interface EngineWorkerStatus {
  alive: boolean;
  lastHeartbeat: string | null;
  pid: number | null;
  host: string | null;
  jobs: Array<{ name: string; everyMs: number; last: { ok: boolean; at: string; msg: string | null } | null }>;
}

/** Engine settings (budget, learning, Claude suggestions). */
export interface EngineSettings {
  agentEnabled: boolean;
  agentTriageDailyLimit: number;
  agentDeepDailyLimit: number;
  agentDailyBudgetUsd: number;
  agentAlertMinPriority: number;
  costPerReadUsd: number;
  dailyReadCap: number;
  budgetShares: Record<BudgetCategory, number>;
  viralThreshold: number;
  aiAutoDraft: boolean;
  aiDailyLimit: number;
  aiProvider: 'cli' | 'api';
  aiCliModel: string;
  brandVoice: string;
}
