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
  | 'Approval Queue'
  | 'My Drafts'
  | 'Watchlist'
  | 'Accounts & Team'
  | 'API Cost'
  | 'Admin & Audit';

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

export interface TweetEngagement {
  id: string;
  userId: number;
  account: string;
  commentType: string;
  status: 'Drafting' | 'Pending approval' | 'Replied';
  replyPreview: string;
  time: string;
}

export interface TweetPost {
  id: number;
  authorName: string;
  handle: string;
  initials: string;
  avatarTone: 'coral' | 'slate' | 'emerald' | 'indigo';
  categories: TopicCategory[];
  source: 'Keyword Search' | 'Watchlist';
  text: string;
  tweetUrl: string;
  timeAgo: string;
  timestampLabel: string;
  likes: number;
  reposts: number;
  replies: number;
  views: number;
  score: number;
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
  proofUrl?: string;
  doneTime?: string;
  verified?: boolean;
  lane?: 'API' | 'X hand-off' | 'Manual';
  checkin1h?: string;
  checkin24h?: string;
  engagements?: TweetEngagement[];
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
