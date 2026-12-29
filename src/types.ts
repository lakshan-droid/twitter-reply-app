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
  | 'Daily Recommendations'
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
  | 'Activity'
  | 'New Post'
  | 'Team Feed'
  | 'World Feed'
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
  /** The site the post is on; missing means X. */
  platform?: string;
  /** When the approved reply was opened on its site to be sent by hand. */
  handoffAt?: string;
  ownerName?: string | null;
  /** Time of the server's last change to this post's work; older answers are ignored. */
  workRev?: number;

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
  /** Pictures and videos in the post, from X. */
  media?: XMedia[];
  /** What the AI saw in them. */
  mediaAbout?: string;
  /** Claude-written suggestions: style of each, when and by which model, and status. */
  aiStyles?: string[];
  aiGeneratedAt?: string | null;
  aiModel?: string | null;
  aiStatus?: 'working' | 'ready' | 'error' | null;
  /** The one of our accounts the suggestions are written for, like '@name', and why the AI chose it. */
  aiAccount?: string | null;
  aiAccountWhy?: string | null;
  aiError?: string | null;
}

/** `image` is the picture itself, or the still of a video. */
export interface XMedia { type: 'photo' | 'video' | 'animated_gif'; image: string; video?: string; w: number; h: number; alt: string }

/** The server's record of the team's work on one post. */
export interface WorkItem {
  key: string;
  rev: number;
  platform: string;
  xPostId: string | null;
  tweetUrl: string;
  removed: boolean;
  status: PostStatus;
  ownerId: number | null;
  ownerName: string | null;
  lockUntil: number;
  draftText: string | null;
  replyAccount: string | null;
  approverId: number | null;
  rejectionReason: string | null;
  intentUrl: string | null;
  handoffAt: string | null;
  proofUrl: string | null;
  lane: 'API' | 'X hand-off' | 'Manual' | null;
  doneAt: string | null;
  /** How many replies teammates have suggested. */
  suggestions: number;
  label: string | null;
  post: Partial<TweetPost>;
}

/** reply: a suggested reply, or a comment on an idea. shared: something a teammate posted elsewhere. */
export type NoteKind = 'reply' | 'idea' | 'shared';

export interface TeamNote {
  id: number;
  threadKey: string;
  kind: NoteKind;
  text: string;
  link: string | null;
  platform: string | null;
  userId: number;
  userName: string;
  at: string;
  usedByName: string | null;
}

/** A public post from another site. */
export interface WorldItem {
  id: number;
  key: string;
  platform: string;
  url: string;
  title: string;
  text: string;
  author: string;
  community: string;
  /** Missing where the site does not tell us. */
  likes: number | null;
  comments: number | null;
  topics: string[];
  at: string;
  rising: boolean;
  work: WorkItem | null;
}

export interface WorldFeed {
  items: WorldItem[];
  more: boolean;
  sources: { platform: string; lastReadAt: string | null; off: boolean; connect: boolean; error: string | null }[];
  follows: { subreddits: string[]; keywords: string[]; redditEnabled: boolean; redditDailyBudgetUsd: number; redditSpentUsd: number };
}

/** One entry in the Team Feed: a post the team works on, or an idea or link from a teammate. */
export interface FeedItem {
  key: string;
  lastMs: number;
  work: WorkItem | null;
  note: TeamNote | null;
  replies: TeamNote[];
}

export type WorkActionName = 'open' | 'add' | 'claim' | 'release' | 'draft' | 'submit' | 'reject' | 'approve' | 'posted' | 'remove' | 'restore';

export interface ActivityEvent {
  id: number;
  at: string;
  userId: number | null;
  userName: string;
  userRole: UserRole | 'System';
  kind: 'work' | 'team' | 'settings';
  action: string;
  platform: string | null;
  postKey: string | null;
  postLabel: string | null;
  postUrl: string | null;
  /** Whose work or account it was about, when that is someone else. */
  subjectId: number | null;
  subjectName: string | null;
  detail: Record<string, unknown>;
  /** Admins only. */
  ip?: string;
}

/** An account on a site the app cannot post to itself. */
export interface SiteAccount {
  platform: string;
  handle: string;
  label: string;
}

export interface PostMedia {
  type: 'image' | 'video';
  url: string;
  size: number;
  at: number;
}

/** A LinkedIn, Instagram or other account the app can post to by itself. */
export interface ConnectedSite {
  id: string;
  platform: string;
  name: string;
  url: string | null;
  /** False when someone has to sign in to it again. */
  ready: boolean;
}
export interface ConnectedSites {
  /** False until the server has a Zernio key. */
  ready: boolean;
  accounts: ConnectedSite[];
}

/** A new post written by the team: a private draft, or waiting for approval. */
/** One topic people talk about right now. Counted by the engine, named by the AI. */
/** How a trend or post relates to us. Under 6 it does not fit. */
export interface Fit { score: number; how: 'product' | 'topic' | 'fun' | 'none'; line: string; account: string; name: string }
export interface LiveTrend {
  fit: Fit | null;
  id: number; name: string; why: string; direction: 'rising' | 'steady' | 'cooling'; isNew: boolean; recent: number; total: number;
  sites: string[]; themes: string[]; items: { key: string; site: string; at: string; text: string; url: string; by: string; xPostId?: string }[];
}
export interface LiveTrends { trends: LiveTrend[]; checkedAt: string | null; by: 'meaning' | 'words' | null; problem: string | null }

/** What a post or a text can be rejected on. Mirrors backend/engine/criteria.mjs. */
export type PostCriterion = 'freshness' | 'performance' | 'fit' | 'risk';
export type TextCriterion = 'originality' | 'personality' | 'engagement' | 'human' | 'safe';
export type Scores = Record<TextCriterion, number>;

/** When to post, in milliseconds. After `until` the original is too old. */
export interface PostWindow { from: number; to: number; until: number; basis: 'own' | 'field' | 'fresh'; state: 'later' | 'now' | 'late' | 'gone' }
export interface TodaysPlan {
  at: string | null; /** The X search before the list is written: its daily limit, and how the last one went. */ x: { usd: number; last: { at: string; reads: number; usd: number; kept: number; error: string | null } | null }; looked?: number; passed?: number; wrote?: number;
  /** What did not make it: by the engine, or by the person in `by`. */
  rejected: { account: string; idea: string; text: string; format?: PostFormat; concept?: string; source: { name: string; url: string; author: string }; criterion: PostCriterion | TextCriterion; label: string; why: string; by: string | null }[];
  /** After a rejection: why there is no new idea. */
  note?: string | null;
  accounts: {
    account: string; name: string; checked: boolean;
    /** Hours in UTC. */
    bestTime: { from: number; to: number; basis: 'own' | 'field' } | null;
    ideas: { idea: string; why: string; works?: string; window: PostWindow | null; text: string; check: string[]; borrowed?: string; format?: PostFormat; concept?: string; mix?: string | null; scores?: Scores | null; reference: PostReference | null; source: { name: string; url: string; author: string }; used: { status: OwnPost['status']; by: string } | null }[];
  }[];
}

/** What the team keeps changing in the AI's drafts. */
export interface EditLessons { lessons: { account: string; rule: string; seen: number }[]; asWritten: number; changed: number; ownWords: number; sentBack: number; needed: number }

/** The post a suggestion comes from. Read by the server from what the engine stored, never written by the AI. */
export interface PostReference {
  kind: 'x' | 'site' | 'news'; platform: string; url: string; author: string; name: string; text: string; image: string | null; postedAt: string; checkedAt: string | null;
  views: number | null; likes: number | null; reposts: number | null; replies: number | null; followers: number | null;
  /** Views against its followers, and against what the account usually gets. */
  reach: number | null; usual: number | null; /** Other sites: it is in this best percentage of the posts we read there. */ top?: number | null; outlets?: number; /** Posts on X about this news story. */ xPosts?: number; proof: 'viral' | 'rising' | 'unproven' | 'news';
}

export type FindKind = 'fun' | 'small' | 'founder' | 'brand' | 'news' | 'politics';
/** A post that passed our rules: fresh, and doing far better than normal for its size. */
export interface Find { key: string; reference: PostReference; fresh: 'top' | 'preferred' | 'accepted' | 'growing'; kinds: FindKind[]; score: number; fit: Fit | null; topic: { name: string; why: string; direction: string } | null }
export interface Finds { finds: Find[]; /** Did well, but the engine says it does not fit us. */ unfit: Find[]; total: number; looked: number; out: { weak: number; fading: number; noNumbers: number; rejected: number; unfit: number } }

/** What kind of post it is. A picture or video comes with a concept: what someone has to make first. */
export type PostFormat = 'line' | 'creative' | 'video' | 'quote' | 'hijack' | 'founder';
export interface Shape { format?: PostFormat; concept?: string }

export interface PostSource extends Shape { url: string; author: string; draft: string; borrowed?: string; /** The idea in today's plan it started from. */ idea?: string; ref?: PostReference }

/** A suggestion on screen: what the AI first wrote, what it is now, and how it got there. */
export interface SuggestionState extends Shape { first: string; text: string; label: string; borrowed: string; check: string[]; log: { ask: string; said: string }[] }
export interface Suggestion extends SuggestionState { past: SuggestionState[]; sent?: 'draft' | 'approval' }

/** Who an X account is and how it talks. `checked` is false for our first draft. */
export interface Persona {
  handle: string;
  name: string;
  role: string;
  voice: string;
  topics: string;
  avoid: string;
  facts: string;
  examples: string;
  checked: boolean;
}

/** New posts of our own, written from a post that is doing well. */
export interface OurVersions {
  account: string;
  name: string;
  checked: boolean;
  fits: boolean;
  works: string;
  reason: string;
  versions: { angle: string; text: string; check: string[]; borrowed: string; format?: PostFormat; concept?: string }[];
  reference: PostReference | null;
  /** Accounts that already have a version of the same post. */
  already: string[];
}

export interface OwnPost {
  id: string;
  text: string;
  account: string | null;
  status: 'draft' | 'pending' | 'sending' | 'posted';
  platform: string;
  /** The connected account on a site other than X. */
  accountId: string | null;
  media: PostMedia[];
  title: string;
  /** The post this is our own version of. */
  from: PostSource | null;
  /** Why an Admin sent it back, or why it could not be posted. */
  reason: string | null;
  authorId: number;
  authorName: string;
  at: string;
}

/** A reply or post that went live from this app. */
export interface PostedItem {
  id: number;
  at: string | null;
  platform: string;
  text: string;
  url: string | null;
  account: string | null;
  writerId: number | null;
  writerName: string | null;
  approverId: number | null;
  postKey: string | null;
  postUrl: string | null;
  postLabel: string | null;
  /** For a new post: the one it came from. */
  from?: PostSource | null;
  /** Its numbers on X at the last check, or gone when it was deleted there. */
  result?: { gone?: boolean; views?: number; likes?: number; replies?: number; checkedAt?: string } | null;
}

export interface OurResultCard { url: string; kind: 'reply' | 'post'; text: string; views: number; likes: number; replies: number; postedAt: string; answered?: string }
export interface OurPattern { trait: string; times: number; n: number; others: number }
/** How our own replies and posts on X did, compared a day after they went out. */
export interface OurResults {
  days: number;
  /** Posts with numbers from at least a day after posting. */
  known: number;
  waiting: number;
  /** Posts whose next check should have happened already. */
  due: number;
  checkedAt: string | null;
  accounts: Array<{
    account: string;
    replies: { n: number; views: number | null; likes: number | null };
    posts: { n: number; views: number | null; likes: number | null };
    best: OurResultCard[];
    weak: OurResultCard[];
    patterns: OurPattern[];
    waiting: number;
  }>;
  patterns: OurPattern[];
}

export interface PostedPage {
  items: PostedItem[];
  more: boolean;
  total: number;
  platforms: string[];
  accounts: string[];
}

export interface ActivityPerson {
  userId: number;
  name: string;
  opened: number;
  claimed: number;
  expired: number;
  submitted: number;
  replied: number;
  rejected: number;
  reviewed: number;
  removed: number;
  shared: number;
  lastSeenAt: string | null;
  online: boolean;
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

/** How likely our reply to a post is to be seen (0-100), and why. */
export interface ReplyChance {
  score: number;
  reasons: Array<{ good: boolean; text: string }>;
}

export interface EngineWorkerStatus {
  alive: boolean;
  /** All scheduled X reading is on (X_FETCH_SCHEDULE_ACTIVE=1 on the worker). */
  fullSchedule: boolean;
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
  /** X reads for learning while the full schedule is paused. */
  learningReads: 'off' | 'follow' | 'starred';
  aiAutoDraft: boolean;
  aiDailyLimit: number;
  aiProvider: 'cli' | 'api';
  aiCliModel: string;
  brandVoice: string;
  redditEnabled: boolean;
  redditDailyBudgetUsd: number;
  /** Most to spend on X each day for Daily Recommendations. 0 = off. */
  briefReadsUsd: number;
  worldSubreddits: string[];
  worldKeywords: string[];
  defaultXAccount: string;
  siteAccounts: SiteAccount[];
}
