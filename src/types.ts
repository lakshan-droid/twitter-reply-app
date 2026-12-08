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
  | 'Accounts & Team'
  | 'API Cost'
  | 'Admin & Audit';

export type RegionCode = 'US' | 'IN' | 'GB' | 'GLOBAL';

export interface RegionalTrend {
  rank: number;
  name: string;
  tweetCount: number | null;
}

export type StatusFilter = 'All' | 'Unclaimed' | 'In progress' | 'Pending approval' | 'Replied';
export type SortOption = 'Relevance' | 'Fastest growing' | 'Latest';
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
  trigger: 'Auto' | 'Manual' | 'Initial' | 'Regional';
  topic: string;
  mode: 'since_id' | '24h_window' | 'trends';
  fetchedCount: number;
  addedCount: number;
  creditsUsedUsd: number;
  durationMs: number;
}
