import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, Check, LogOut, Moon, Search, Sparkles, Sun } from 'lucide-react';
import {
  CONNECTED_ACCOUNTS,
  INITIAL_ADMIN_SETTINGS,
  INITIAL_AUDIT,
  INITIAL_POSTS,
  INITIAL_THRESHOLDS,
  INITIAL_WATCHLIST,
  TEAM_MEMBERS,
} from './data/mockData';
import {
  AdminSettings,
  AuditEvent,
  CategoryThreshold,
  FetchLogEntry,
  NavPage,
  RegionCode,
  RegionalTrend,
  PostedWithin,
  SortOption,
  StatusFilter,
  TeamMember,
  TopicCategory,
  TweetPost,
  ViewMode,
  WatchlistAccount,
} from './types';
import { formatNowTime } from './utils/replyHelpers';
import { bestNowScore, liveAgeMin, liveMomentum } from './utils/postTime';
import { getSession, logoutSession } from './utils/authClient';
import {
  fetchWorkspaceState,
  pushWorkspaceSync,
  runLocalToSupabaseMigration,
} from './utils/workspaceClient';
import {
  fetchLiveViralPosts,
  fetchRegionalTrendsFromX,
  getXAccountStatus,
  getXApiUsage,
  postReplyToX,
  startXOAuth2Flow,
  verifyRepliesBatchOnX,
  XApiError,
  XApiUsageResponse,
  XAccountStatus,
} from './utils/xApiClient';
import { Sidebar } from './components/Sidebar';
import { AtlasOverview } from './components/AtlasOverview';
import { FeedView } from './components/FeedView';
import { RegionalTrendsView } from './components/RegionalTrendsView';
import { PostDrawer } from './components/PostDrawer';
import { ApprovalQueueView } from './components/ApprovalQueueView';
import { PostedLinksView } from './components/PostedLinksView';
import { WatchlistView } from './components/WatchlistView';
import { AdminCostAuditView } from './components/AdminCostAuditView';
import { ModalDialog } from './components/ModalDialog';
import { AuthScreen } from './components/AuthScreen';
import { EngineBudgetCard } from './components/EngineBudgetCard';
import { EngineInsightsView } from './components/EngineInsightsView';
import { AgentView } from './components/AgentView';
import { BrainView } from './components/BrainView';
import { NewsSignalsView } from './components/NewsSignalsView';
import { AiStatus, applyEngineSync, engine, EngineSync, WatchlistsResponse } from './utils/engineClient';
import { EngineAccount, EngineWatchlist } from './types';
import { HEYOPEN_ALL_TOPIC } from './utils/heyOpenTopics';

const SECTION_HEADERS: Record<NavPage, { title: string; subtitle: string }> = {
  Overview: {
    title: 'Overview & Viral Tweet Workspace',
    subtitle: 'Top stats, pending approvals, and live X links ready for team replies.',
  },
  Feed: {
    title: 'Ranked Viral Feed',
    subtitle: 'All collected X posts ranked by virality, category, and momentum.',
  },
  'Regional Trends': {
    title: 'Regional Trending Explore',
    subtitle: 'Switch between US, India, UK, and Global trending topics & top viral posts.',
  },
  'Approval Queue': {
    title: 'Approval Queue',
    subtitle: 'Mandatory review before any reply is published to X.',
  },
  'Posted Links': {
    title: 'Completed & Posted Links',
    subtitle: 'Verified live X replies, original thread links, and team posting stats.',
  },
  'My Drafts': {
    title: 'My Drafts & Claims',
    subtitle: 'Posts you have claimed, drafted, or submitted for approval.',
  },
  Watchlist: {
    title: 'Watchlists & Starred Accounts',
    subtitle: 'Accounts the engine watches; starred ones are checked every 2 minutes.',
  },
  'News Signals': {
    title: 'News Signals',
    subtitle: 'Official statements, news sites and communities, grouped into stories and checked against X.',
  },
  'Engine Insights': {
    title: 'Engine Insights',
    subtitle: 'What the engine learned, how accurate it is getting, and what is rising today.',
  },
  Agent: {
    title: 'Agent',
    subtitle: 'Decisions, reply drafts, playbooks and daily briefs from the always-on agent.',
  },
  Brain: {
    title: 'Talk to the Brain',
    subtitle: 'Ask what it has learned, and teach it what matters. Admins only.',
  },
  'Accounts & Team': {
    title: 'Team Members & Connected Accounts',
    subtitle: 'Manage official company X handles, OAuth token health, and 2FA roles.',
  },
  'API Cost': {
    title: 'API Cost & Limits',
    subtitle: 'Pay-per-use X API spend ($0.005/read, $0.015/reply) and monthly budget cap.',
  },
  'Admin & Audit': {
    title: 'Admin Settings & Security Audit',
    subtitle: 'Brand voice, category virality thresholds, emergency pause, and append-only log.',
  },
};

const DUMMY_TWEET_IDS = [
  '1892049182736451001',
  '1892044112009812345',
  '1892038912345678901',
  '1892021000112233445',
  '1892011122334455667',
];

const EXCLUDED_HANDLES = new Set(['@elonmusk', '@cz_binance']);

function isRealPost(p: TweetPost): boolean {
  const url = String(p?.tweetUrl || '');
  if (DUMMY_TWEET_IDS.some((id) => url.includes(id))) return false;
  if (EXCLUDED_HANDLES.has(String(p?.handle || '').toLowerCase())) return false;
  // Posts the engine tracks may be brand new (few views yet) — that is the point of being early.
  return (p?.views ?? 0) >= 3000 || Boolean(p?.engineTracked);
}

export function App() {
  const [posts, setPosts] = useState<TweetPost[]>(() => {
    try {
      const saved = localStorage.getItem('xreply-local-posts-v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.filter(isRealPost).map((p: TweetPost) => {
            if (p.status === 'Verifying' || (p.proofUrl && p.proofUrl.includes('/intent/tweet'))) {
              return {
                ...p,
                status: 'Claimed' as const,
                verified: false,
                intentUrl: p.intentUrl || (p.proofUrl?.includes('/intent/tweet') ? p.proofUrl : undefined),
                proofUrl: undefined,
              };
            }
            return p;
          });
        }
      }
    } catch {
      // ignore localStorage parse errors
    }
    return INITIAL_POSTS;
  });
  const [watchlist, setWatchlist] = useState<WatchlistAccount[]>(() => {
    try {
      const saved = localStorage.getItem('xreply-local-watchlist-v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const cleaned = parsed.filter((w: WatchlistAccount) => !EXCLUDED_HANDLES.has(w.handle.toLowerCase()));
          const existingHandles = new Set(cleaned.map((w: WatchlistAccount) => w.handle.toLowerCase()));
          const missing = INITIAL_WATCHLIST.filter((w) => !existingHandles.has(w.handle.toLowerCase()));
          return [...cleaned, ...missing];
        }
      }
    } catch {
      // ignore localStorage parse errors
    }
    return INITIAL_WATCHLIST;
  });
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>(INITIAL_AUDIT);
  const [thresholds, setThresholds] = useState<CategoryThreshold[]>(INITIAL_THRESHOLDS);
  const [adminSettings, setAdminSettings] = useState<AdminSettings>(INITIAL_ADMIN_SETTINGS);

  const [teamMembers, setTeamMembers] = useState<TeamMember[]>(TEAM_MEMBERS);
  const [authChecking, setAuthChecking] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem('echo-theme') === 'dark';
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('echo-sidebar-collapsed') === 'true';
  });
  const [actorId, setActorId] = useState<number>(0);
  const [activePage, setActivePage] = useState<NavPage>('Overview');
  const [showStats, setShowStats] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [selectedTopic, setSelectedTopic] = useState<string>('All');
  const [sortBy, setSortBy] = useState<SortOption>(() => {
    const saved = localStorage.getItem('xreply-sort-v2') as SortOption | null;
    const known: SortOption[] = ['Best right now', 'Latest', 'Viral chance', 'Fastest growing', 'Relevance'];
    return saved && known.includes(saved) ? saved : 'Best right now';
  });
  const [postedWithin, setPostedWithin] = useState<PostedWithin>(
    () => (localStorage.getItem('xreply-posted-within') as PostedWithin | null) || '24h'
  );

  const [selectedRowIds, setSelectedRowIds] = useState<Set<number>>(new Set());
  const [savedIds, setSavedIds] = useState<Set<number>>(new Set());
  const [drawerPostId, setDrawerPostId] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<number, { text: string; account: string }>>({});

  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newAuthor, setNewAuthor] = useState('');
  const [newHandle, setNewHandle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newText, setNewText] = useState('');
  const [newTopic, setNewTopic] = useState<TopicCategory>('Vibe coding');

  const [toast, setToast] = useState<string | null>(null);
  const [isFetchingLive, setIsFetchingLive] = useState(false);
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(false);
  const [fetchIntervalSec, setFetchIntervalSec] = useState<number>(() => {
    const val = Number(localStorage.getItem('xreply-fetch-interval-sec') || 1800);
    return val >= 15 ? val : 1800;
  });
  const [nextFetchAtMs, setNextFetchAtMs] = useState<number>(() => {
    const slotMs = 1800_000;
    return Math.ceil(Date.now() / slotMs) * slotMs;
  });
  const [watchlistSinceId, setWatchlistSinceId] = useState<string>(
    () => localStorage.getItem('xreply-watchlist-since-id') || ''
  );
  const [keywordSinceId, setKeywordSinceId] = useState<string>(
    () => localStorage.getItem('xreply-keyword-since-id') || ''
  );
  const [fetchLogs, setFetchLogs] = useState<FetchLogEntry[]>(() => {
    try {
      const saved = localStorage.getItem('xreply-fetch-logs-v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [lastSyncedLabel, setLastSyncedLabel] = useState<string>(() => formatNowTime());
  const [apiReadsCount, setApiReadsCount] = useState<number>(() => {
    const val = Number(localStorage.getItem('xreply-api-reads') || 0);
    return Number.isFinite(val) ? val : 0;
  });
  const [apiSpendUsd, setApiSpendUsd] = useState<number>(() => {
    const val = Number(localStorage.getItem('xreply-api-spend') || 0);
    return Number.isFinite(val) ? val : 0;
  });
  const [searchTagQuery, setSearchTagQuery] = useState('');
  const [regionalRegion, setRegionalRegion] = useState<RegionCode>('US');
  const [regionalTrends, setRegionalTrends] = useState<RegionalTrend[]>([]);
  const [regionalPosts, setRegionalPosts] = useState<TweetPost[]>([]);
  const [selectedRegionalTrend, setSelectedRegionalTrend] = useState('');
  const [isFetchingRegional, setIsFetchingRegional] = useState(false);
  const [xAccountStatus, setXAccountStatus] = useState<XAccountStatus | null>(null);
  const [xApiUsage, setXApiUsage] = useState<XApiUsageResponse | null>(null);
  const [loadingUsage, setLoadingUsage] = useState(false);
  const [storageMode, setStorageMode] = useState<'local' | 'supabase'>('local');
  const [workspaceHydrated, setWorkspaceHydrated] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  // ---- engine ----
  const [engineSync, setEngineSync] = useState<Omit<EngineSync, 'overlay' | 'newPosts'> | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [engineLists, setEngineLists] = useState<EngineWatchlist[]>([]);
  const [engineAccounts, setEngineAccounts] = useState<EngineAccount[]>([]);
  const [generatingIds, setGeneratingIds] = useState<Set<number>>(new Set());

  const actor = teamMembers.find((m) => m.id === actorId) || teamMembers[0];
  const availableAccounts = useMemo(() => {
    const live = xAccountStatus?.connectedAccounts || [];
    if (live.length === 0) return CONNECTED_ACCOUNTS;
    return live.map((a, idx) => ({
      id: `live-${a.username}`,
      name: `@${a.username}`,
      department: a.label || (idx === 0 ? 'Main Company' : 'Sub-Product'),
      authorizedUserIds: teamMembers.map((m) => m.id),
      connected: true,
      tokenHealth: 'Healthy' as const,
      browserProfile: `X ${a.authType.toUpperCase()}`,
      dailyCap: 25,
      repliesToday: posts.filter(
        (p) => p.status === 'Replied' && p.replyAccount.toLowerCase() === `@${a.username.toLowerCase()}`
      ).length,
    }));
  }, [xAccountStatus?.connectedAccounts, teamMembers, posts]);
  const notify = (msg: string) => setToast(msg);
  const viralThreshold = engineSync?.settings.viralThreshold ?? 0.5;

  // Engine overlay: viral chance + reasons, Claude suggestions, stars, fresh numbers,
  // and new posts the engine found. Cheap (no X reads); every 15 seconds.
  const refreshEngine = useCallback(async () => {
    try {
      const sync = await engine.sync();
      const { overlay, newPosts, ...rest } = sync;
      setEngineSync(rest);
      setAiStatus(sync.ai);
      setPosts((prev) => applyEngineSync(prev, { overlay, newPosts }));
    } catch {
      // engine not reachable: the app keeps working without it
    }
  }, []);

  const applyWatchlists = useCallback((data: WatchlistsResponse) => {
    setEngineLists(data.lists);
    setEngineAccounts(data.accounts);
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    void refreshEngine();
    engine.watchlists().then(applyWatchlists).catch(() => {});
    const t = setInterval(() => void refreshEngine(), 15_000);
    return () => clearInterval(t);
  }, [isAuthenticated, refreshEngine, applyWatchlists]);

  useEffect(() => {
    try {
      localStorage.setItem('xreply-local-posts-v1', JSON.stringify(posts.slice(0, 250)));
    } catch {
      // ignore quota errors
    }
  }, [posts]);

  useEffect(() => {
    try {
      localStorage.setItem('xreply-local-watchlist-v1', JSON.stringify(watchlist));
    } catch {
      // ignore quota errors
    }
  }, [watchlist]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connectedUser = params.get('x_connected');
    const oauthErr = params.get('x_oauth_error');
    const googleErr = params.get('google_error');
    if (connectedUser) {
      setActivePage('Accounts & Team');
      notify(`Connected X account @${connectedUser} — Approve & Post will now tweet live!`);
      window.history.replaceState({}, '', window.location.pathname);
    } else if (oauthErr) {
      setActivePage('Accounts & Team');
      notify(`X OAuth error: ${oauthErr}`);
      window.history.replaceState({}, '', window.location.pathname);
    } else if (googleErr) {
      notify(`Google Sign-In error: ${googleErr}`);
      window.history.replaceState({}, '', window.location.pathname);
    }

    getSession()
      .then((res) => {
        if (res.authenticated && res.user) {
          setTeamMembers(res.members.length ? res.members : TEAM_MEMBERS);
          setActorId(res.user.id);
          setIsAuthenticated(true);
        }
      })
      .catch(() => {
        // ignore if backend not running
      })
      .finally(() => {
        setAuthChecking(false);
      });
  }, []);

  const handleRefreshUsage = async () => {
    setLoadingUsage(true);
    try {
      const usage = await getXApiUsage(30);
      setXApiUsage(usage);
    } catch {
      // ignore if backend not running
    } finally {
      setLoadingUsage(false);
    }
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    const refreshXStatus = () => {
      getXAccountStatus()
        .then(setXAccountStatus)
        .catch(() => {
          // ignore if backend not running
        });
    };
    refreshXStatus();
    const onFocus = () => refreshXStatus();
    window.addEventListener('focus', onFocus);
    const statusInterval = setInterval(refreshXStatus, 30_000);
    if (actor.role === 'Admin') {
      void handleRefreshUsage();
    }

    fetchWorkspaceState()
      .then(async (ws) => {
        setStorageMode(ws.storage);
        if (ws.storage === 'supabase') {
          if (ws.hydrated) {
            if (ws.posts?.length) setPosts(ws.posts.filter(isRealPost));
            if (ws.watchlist?.length) {
              setWatchlist(
                ws.watchlist.filter((w) => !EXCLUDED_HANDLES.has(w.handle.toLowerCase()))
              );
            }
            if (ws.fetchLogs?.length) setFetchLogs(ws.fetchLogs);
            if (ws.auditEvents?.length) setAuditEvents(ws.auditEvents);
            if (ws.adminSettings) setAdminSettings(ws.adminSettings);
            if (ws.thresholds?.length) setThresholds(ws.thresholds);
            if (ws.cursors?.watchlistSinceId) setWatchlistSinceId(ws.cursors.watchlistSinceId);
            if (ws.cursors?.keywordSinceId) setKeywordSinceId(ws.cursors.keywordSinceId);
            if (typeof ws.cursors?.apiReadsCount === 'number') setApiReadsCount(ws.cursors.apiReadsCount);
            if (typeof ws.cursors?.apiSpendUsd === 'number') setApiSpendUsd(ws.cursors.apiSpendUsd);
          } else {
            // Auto-migrate current local data into Supabase on first connection
            await pushWorkspaceSync({
              posts,
              watchlist,
              fetchLogs,
              auditEvents,
              adminSettings,
              thresholds,
              cursors: { watchlistSinceId, keywordSinceId, apiReadsCount, apiSpendUsd },
            });
            if (actor.role === 'Admin') {
              await runLocalToSupabaseMigration().catch(() => {});
            }
            notify('Migrated local workspace data to Supabase!');
          }
          setWorkspaceHydrated(true);
        }
      })
      .catch(() => {
        // ignore if backend/supabase not ready
      });

    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(statusInterval);
    };
  }, [isAuthenticated]);

  // Debounced sync to Supabase whenever workspace data changes
  useEffect(() => {
    if (!isAuthenticated || storageMode !== 'supabase' || !workspaceHydrated) return;
    const t = setTimeout(() => {
      void pushWorkspaceSync({
        posts,
        watchlist,
        fetchLogs,
        auditEvents,
        adminSettings,
        thresholds,
        cursors: { watchlistSinceId, keywordSinceId, apiReadsCount, apiSpendUsd },
      }).catch(() => {});
    }, 1500);
    return () => clearTimeout(t);
  }, [
    isAuthenticated,
    storageMode,
    workspaceHydrated,
    posts,
    watchlist,
    fetchLogs,
    auditEvents,
    adminSettings,
    thresholds,
    watchlistSinceId,
    keywordSinceId,
    apiReadsCount,
    apiSpendUsd,
  ]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', darkMode ? 'dark' : 'light');
    localStorage.setItem('echo-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // Keep the throttle across effect restarts caused by feed updates.
  const handoffVerifyRef = React.useRef({ lastAt: 0, running: false });
  // The hand-off audit id contains the original opening timestamp.
  // Unknown/old opening times are deliberately not polled.
  useEffect(() => {
    const openedAt = new Map<number, number>();
    for (const event of auditEvents) {
      if (event.action !== 'Opened X hand-off (kept in Drafts until posted)') continue;
      const id = Number(event.target.match(/\(#(\d+)\)/)?.[1]);
      const at = Number(event.id.match(/^aud-(\d+)-/)?.[1]);
      if (id && at && at > (openedAt.get(id) || 0)) openedAt.set(id, at);
    }
    const isRecent = (id: number) => {
      const age = Date.now() - (openedAt.get(id) || 0);
      return age >= 0 && age < 30 * 60_000;
    };
    const pendingVerify = posts.filter((p) => Boolean(p.intentUrl) && p.status !== 'Replied' && isRecent(p.id));
    if (pendingVerify.length === 0) return;

    let cancelled = false;
    const runAutoVerify = async () => {
      const recent = pendingVerify.filter((p) => isRecent(p.id));
      if (!recent.length) { clearInterval(interval); return; }
      const throttle = handoffVerifyRef.current;
      if (cancelled || throttle.running || Date.now() - throttle.lastAt < 60_000) return;
      throttle.lastAt = Date.now();
      throttle.running = true;
      try {
        const items = recent.map((p) => {
          const m = p.tweetUrl.match(/\/status\/(\d+)/);
          return {
            id: p.id,
            inReplyToTweetId: p.xPostId || (m ? m[1] : undefined),
            expectedText: p.draftText || '',
            handoffOpenedAt: new Date(openedAt.get(p.id)!).toISOString(),
          };
        });
        const res = await verifyRepliesBatchOnX({
          items,
          username: xAccountStatus?.connectedUsername || undefined,
        });
        if (cancelled || !res.results?.length) return;

        const verifiedMap = new Map(
          res.results.filter((r) => r.verified && r.tweetUrl).map((r) => [r.id, r])
        );
        if (verifiedMap.size === 0) return;

        const doneTime = formatNowTime();
        const handleLabel = res.username ? `@${res.username}` : '@your_account';

        setPosts((prev) =>
          prev.map((p) => {
            const match = verifiedMap.get(p.id);
            if (!match) return p;
            return {
              ...p,
              status: 'Replied',
              verified: true,
              proofUrl: match.tweetUrl,
              replyAccount: handleLabel,
              doneTime,
              checkin1h: 'Scheduled in 1h',
              checkin24h: 'Scheduled in 24h',
            };
          })
        );
        pushAudit(
          'Auto-verified live replies on X',
          `${verifiedMap.size} post(s) verified`,
          handleLabel
        );
        notify(`Auto-verified ${verifiedMap.size} live ${verifiedMap.size === 1 ? 'reply' : 'replies'} on X!`);
      } catch {
        // silent background retry
      } finally {
        handoffVerifyRef.current.running = false;
      }
    };

    const onFocus = () => {
      void runAutoVerify();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void runAutoVerify();
      }
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    const interval = setInterval(() => {
      void runAutoVerify();
    }, 60_000);
    void runAutoVerify();

    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(interval);
    };
  }, [posts, auditEvents, xAccountStatus?.connectedUsername]);

  // ⌘K shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 15-minute claim lock countdown & auto-release
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      setPosts((prev) => {
        let changed = false;
        const expired: TweetPost[] = [];
        const next = prev.map((p) => {
          if (p.status === 'Claimed' && p.lockUntil > 0 && p.lockUntil < now) {
            changed = true;
            expired.push(p);
            return { ...p, ownerId: null, status: 'New' as const, lockUntil: 0 };
          }
          return p;
        });
        if (expired.length > 0) {
          setAuditEvents((ev) => [
            ...expired.map((ep) => ({
              id: `aud-${Date.now()}-${ep.id}`,
              who: 'System',
              role: 'System' as const,
              action: '15m lock expired · returned to New',
              target: `${ep.authorName} (#${ep.id})`,
              account: '—',
              ip: '127.0.0.1',
              time: formatNowTime(),
            })),
            ...ev,
          ]);
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const pushAudit = (action: string, target: string, account = '@company_official') => {
    setAuditEvents((prev) => [
      {
        id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        who: actor.name,
        role: actor.role,
        action,
        target,
        account,
        ip: '10.24.8.42',
        time: formatNowTime(),
      },
      ...prev,
    ]);
  };

  const filteredPosts = useMemo(() => {
    const now = Date.now();
    const windowMin = { '6h': 360, '24h': 1440, '48h': 2880, '7d': 10080, all: Infinity }[postedWithin];
    return posts
      .filter((p) => {
        if (activePage === 'My Drafts' && p.ownerId !== actorId) return false;
        // Old unclaimed posts drop out; anything someone is working on always shows.
        if (p.status === 'New' && liveAgeMin(p, now) > windowMin) return false;
        if (statusFilter === 'Likely viral' && ((p.viralChance ?? 0) < viralThreshold || p.status === 'Replied'))
          return false;
        if (statusFilter === 'Unclaimed' && p.status !== 'New') return false;
        if (
          statusFilter === 'In progress' &&
          p.status !== 'Claimed' &&
          p.status !== 'Approved' &&
          p.status !== 'Verifying'
        )
          return false;
        if (statusFilter === 'Pending approval' && p.status !== 'Pending approval')
          return false;
        if (statusFilter === 'Replied' && p.status !== 'Replied') return false;
        if (selectedTopic !== 'All') {
          if (selectedTopic === 'Watchlist') {
            if (p.source !== 'Watchlist') return false;
          } else if (selectedTopic === HEYOPEN_ALL_TOPIC) {
            if (!p.heyOpenThemes?.length) return false;
          } else if (
            !p.categories.includes(selectedTopic as TopicCategory) &&
            p.subtopic !== selectedTopic &&
            !p.heyOpenThemes?.includes(selectedTopic)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        const ageA = liveAgeMin(a, now);
        const ageB = liveAgeMin(b, now);
        if (sortBy === 'Best right now') {
          const d = bestNowScore(b, now) - bestNowScore(a, now);
          return d !== 0 ? d : ageA - ageB;
        }
        if (sortBy === 'Viral chance') {
          const d = (b.viralChance ?? -1) - (a.viralChance ?? -1);
          return d !== 0 ? d : ageA - ageB;
        }
        if (sortBy === 'Relevance') {
          const aPri = a.priority === 'High' || a.source === 'Watchlist' ? 1 : 0;
          const bPri = b.priority === 'High' || b.source === 'Watchlist' ? 1 : 0;
          if (aPri !== bPri) return bPri - aPri;
          const aEng = a.likes + a.reposts * 2 + a.replies * 1.5;
          const bEng = b.likes + b.reposts * 2 + b.replies * 1.5;
          return bEng - aEng;
        }
        if (sortBy === 'Fastest growing') return liveMomentum(b, now) - liveMomentum(a, now);
        return ageA - ageB;
      });
    // nowMs ticks every second; re-sort once a minute so ages and decay stay current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posts, activePage, actorId, statusFilter, selectedTopic, sortBy, viralThreshold, postedWithin, Math.floor(nowMs / 60_000)]);

  // First time a post is opened without suggestions, ask Claude once (if the engine can).
  useEffect(() => {
    if (!drawerPostId || !aiStatus || !aiStatus.configured) return;
    const p = posts.find((x) => x.id === drawerPostId);
    if (!p || p.status === 'Replied' || p.aiGeneratedAt || p.aiStatus === 'working' || p.aiStatus === 'error') return;
    if ((p.aiSuggestions || []).length > 0 || generatingIds.has(p.id)) return;
    if (!p.xPostId && !/status\/\d+/.test(p.tweetUrl || '')) return;
    void handleGenerateSuggestions(p, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawerPostId, aiStatus?.configured]);

  /** Ask Claude for reply suggestions (drawer button, or automatically on first open). */
  const handleGenerateSuggestions = useCallback(
    async (post: TweetPost, silent = false) => {
      setGeneratingIds((prev) => new Set(prev).add(post.id));
      try {
        const res = await engine.suggest(post, adminSettings.brandVoice);
        setPosts((prev) =>
          prev.map((p) => (p.id === post.id ? { ...p, ...res.overlay, aiSuggestions: res.overlay.aiSuggestions ?? p.aiSuggestions, engineTracked: true } : p))
        );
        setAiStatus((prev) => (prev ? { ...prev, usage: res.ai.usage } : prev));
        if (!silent) notify('New reply suggestions from Claude');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not get suggestions');
      } finally {
        setGeneratingIds((prev) => {
          const next = new Set(prev);
          next.delete(post.id);
          return next;
        });
      }
    },
    [adminSettings.brandVoice]
  );

  const drawerPost = useMemo(
    () => posts.find((p) => p.id === drawerPostId) || null,
    [posts, drawerPostId]
  );

  const getDraft = (post: TweetPost | null) => {
    const defaultAccount = availableAccounts[0]?.name || '@company_official';
    if (!post) return { text: '', account: defaultAccount };
    return (
      drafts[post.id] || {
        text: post.draftText || '',
        account:
          post.replyAccount && post.replyAccount !== '@company_official'
            ? post.replyAccount
            : defaultAccount,
      }
    );
  };

  const handleClaim = (postId: number) => {
    const post = posts.find((p) => p.id === postId);
    if (!post || post.status !== 'New') return;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
            ...p,
            ownerId: actorId,
            status: 'Claimed',
            lockUntil: Date.now() + 15 * 60 * 1000,
          }
          : p
      )
    );
    pushAudit('Claimed post (15m lock)', `${post.authorName} (#${post.id})`);
    notify(`Claimed by ${actor.name} for 15 minutes`);
  };

  const handleRelease = (postId: number) => {
    const post = posts.find((p) => p.id === postId);
    if (!post || post.ownerId !== actorId) return;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId ? { ...p, ownerId: null, status: 'New', lockUntil: 0 } : p
      )
    );
    pushAudit('Released lock', `${post.authorName} (#${post.id})`);
    notify('Lock released back to New');
  };

  const handleSubmitForApproval = (postId: number) => {
    const post = posts.find((p) => p.id === postId);
    if (!post) return;
    const d = getDraft(post);
    if (!d.text.trim()) return;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
            ...p,
            ownerId: actorId,
            status: 'Pending approval',
            draftText: d.text.trim(),
            replyAccount: d.account,
            lockUntil: 0,
            rejectionReason: undefined,
          }
          : p
      )
    );
    pushAudit('Submitted draft for approval', `${post.authorName} (#${post.id})`, d.account);
    notify('Draft submitted to Approval Queue');
  };

  const handleApproveAndPost = async (
    postId: number,
    finalText: string,
    selectedAccount?: string
  ) => {
    const post = posts.find((p) => p.id === postId);
    if (!post) return;
    if (actor.role !== 'Admin') {
      notify('Security rule: Only Admin (Lakshan) can approve and post to the company X account.');
      return;
    }
    if (adminSettings.pauseAllPosting) {
      notify('Emergency pause is active — posting is disabled.');
      return;
    }

    const match = post.tweetUrl.match(/\/status\/(\d+)/);
    const inReplyToTweetId = post.xPostId || (match ? match[1] : undefined);
    const chosenAccount = selectedAccount || post.replyAccount || availableAccounts[0]?.name || '';

    try {
      notify(`Posting reply via ${chosenAccount || 'X'}...`);
      const posted = await postReplyToX({
        text: finalText,
        inReplyToTweetId,
        accountUsername: chosenAccount,
      });

      const doneTime = formatNowTime();
      const handleLabel = `@${posted.username}`;
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                status: 'Replied',
                approverId: actorId,
                draftText: finalText,
                replyAccount: handleLabel,
                verified: true,
                lane: 'API',
                doneTime,
                proofUrl: posted.tweetUrl,
                checkin1h: 'Scheduled in 1h',
                checkin24h: 'Scheduled in 24h',
              }
            : p
        )
      );
      pushAudit(`Approved & posted live to X`, `${post.authorName} (#${post.id})`, handleLabel);
      notify(`Posted live to X via ${handleLabel}!`);
    } catch (err) {
      if (err instanceof XApiError && err.code === 'X_MENTION_REQUIRED' && err.intentUrl) {
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(finalText).catch(() => {});
        }
        window.open(err.intentUrl, '_blank', 'noopener,noreferrer');
        setPosts((prev) =>
          prev.map((p) =>
            p.id === postId
              ? {
                  ...p,
                  status: 'Claimed',
                  approverId: actorId,
                  draftText: finalText,
                  verified: false,
                  lane: 'X hand-off',
                  intentUrl: err.intentUrl,
                  proofUrl: undefined,
                  lockUntil: 0,
                }
              : p
          )
        );
        pushAudit(
          'Opened X hand-off (kept in Drafts until posted)',
          `${post.authorName} (#${post.id})`,
          xAccountStatus?.connectedUsername ? `@${xAccountStatus.connectedUsername}` : post.replyAccount
        );
        notify('Opened X reply composer — kept in Drafts until posted on X.');
        return;
      }

      const msg = err instanceof Error ? err.message : 'Failed to post to X';
      notify(msg);
      if (/access token|not connected/i.test(msg)) {
        setActivePage('Accounts & Team');
      }
    }
  };

  const handleRejectDraft = (postId: number, reason: string) => {
    const post = posts.find((p) => p.id === postId);
    if (!post) return;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
            ...p,
            status: 'Claimed',
            rejectionReason: reason,
            lockUntil: Date.now() + 15 * 60 * 1000,
          }
          : p
      )
    );
    pushAudit(`Rejected draft: ${reason}`, `${post.authorName} (#${post.id})`);
    notify('Draft returned to author with feedback');
  };

  const handleAddPost = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAuthor.trim() || !newText.trim()) return;
    const cleanHandle = newHandle.trim().startsWith('@')
      ? newHandle.trim()
      : `@${newHandle.trim() || 'founder'}`;
    const nextId = Math.max(0, ...posts.map((p) => p.id)) + 1;
    const initials = newAuthor
      .trim()
      .split(/\s+/)
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();

    const created: TweetPost = {
      id: nextId,
      authorName: newAuthor.trim(),
      handle: cleanHandle,
      initials: initials || 'TW',
      avatarTone: 'coral',
      categories: [newTopic],
      source: 'Keyword Search',
      text: newText.trim(),
      tweetUrl:
        newUrl.trim() || `https://x.com/${cleanHandle.slice(1)}/status/${Date.now()}`,
      timeAgo: 'Just now',
      timestampLabel: formatNowTime(),
      // Real numbers are unknown for a pasted link; the engine fills them in once it reads the post.
      xPostId: (newUrl.match(/status\/(\d+)/) || [])[1],
      likes: 0,
      reposts: 0,
      replies: 0,
      views: 0,
      momentum: 0,
      ageMin: 1,
      why: `Manually added by ${actor.name} for team evaluation.`,
      // Written by Claude when the post is opened (engine), not templates.
      aiSuggestions: [],
      engineTracked: true,
      status: 'New',
      ownerId: null,
      eligibleForApi: false,
      replyAccount: '@company_official',
      lockUntil: 0,
    };

    setPosts((prev) => [created, ...prev]);
    pushAudit('Added viral post link', `${created.authorName} (#${created.id})`);
    setNewAuthor('');
    setNewHandle('');
    setNewUrl('');
    setNewText('');
    setAddModalOpen(false);
    setDrawerPostId(nextId);
    notify('Post added to Ranked Feed');
  };

  const appendFetchLog = (entry: Omit<FetchLogEntry, 'id' | 'time'>) => {
    const nextEntry: FetchLogEntry = {
      ...entry,
      id: `fl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      time: formatNowTime(),
    };
    setFetchLogs((prev) => {
      const next = [nextEntry, ...prev].slice(0, 50);
      try {
        localStorage.setItem('xreply-fetch-logs-v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleFetchLivePosts = async (
    topicOverride?: string,
    customQuery?: string,
    silent = false,
    trigger: FetchLogEntry['trigger'] = silent ? 'Auto' : 'Manual'
  ) => {
    if (actor.role !== 'Admin') {
      if (!silent) notify('Only Admin can trigger X API fetches.');
      return;
    }
    if (isFetchingLive) return;
    setIsFetchingLive(true);
    try {
      const targetTopic = topicOverride ?? selectedTopic;
      const enabledHandles = watchlist.filter((w) => w.enabled).map((w) => w.handle);
      const effectiveQuery =
        customQuery !== undefined
          ? customQuery
          : targetTopic !== 'All' && targetTopic !== 'Watchlist'
          ? ''
          : searchTagQuery.trim();
      const useSinceId = customQuery === undefined && targetTopic === selectedTopic;
      const { posts: livePosts, meta } = await fetchLiveViralPosts({
        topic: targetTopic,
        query: effectiveQuery,
        maxResults: 100,
        existingUrls: posts.map((p) => p.tweetUrl),
        watchlistHandles: enabledHandles,
        includeWatchlist: true,
        watchlistSinceId: watchlistSinceId || undefined,
        keywordSinceId: useSinceId ? keywordSinceId || undefined : undefined,
      });

      setLastSyncedLabel(formatNowTime());
      const slotMs = fetchIntervalSec * 1000;
      const nextBoundary =
        meta.nextFetchAtMs ||
        (fetchIntervalSec === 1800
          ? Math.ceil(Date.now() / slotMs) * slotMs
          : Date.now() + slotMs);
      setNextFetchAtMs(nextBoundary);

      if (meta.skipped) {
        const ws = await fetchWorkspaceState().catch(() => null);
        if (ws?.hydrated && ws.posts?.length) {
          setPosts(ws.posts.filter(isRealPost));
        }
        return;
      }

      if (meta.nextWatchlistSinceId) {
        setWatchlistSinceId(meta.nextWatchlistSinceId);
        localStorage.setItem('xreply-watchlist-since-id', meta.nextWatchlistSinceId);
      }
      if (useSinceId && meta.nextKeywordSinceId) {
        setKeywordSinceId(meta.nextKeywordSinceId);
        localStorage.setItem('xreply-keyword-since-id', meta.nextKeywordSinceId);
      }

      appendFetchLog({
        trigger,
        topic: targetTopic === 'All' && effectiveQuery ? effectiveQuery : targetTopic,
        mode: meta.mode || (watchlistSinceId ? 'since_id' : '24h_window'),
        fetchedCount: meta.fetchedCount,
        addedCount: meta.addedCount,
        creditsUsedUsd: meta.readCostUsd,
        durationMs: meta.durationMs ?? 0,
      });

      if (meta.fetchedCount > 0) {
        setApiReadsCount((prev) => {
          const next = prev + meta.fetchedCount;
          localStorage.setItem('xreply-api-reads', String(next));
          return next;
        });
        setApiSpendUsd((prev) => {
          const next = Number((prev + meta.readCostUsd).toFixed(3));
          localStorage.setItem('xreply-api-spend', String(next));
          return next;
        });
      }

      if (livePosts.length > 0) {
        setPosts((prev) => {
          const existing = new Set(prev.map((p) => p.tweetUrl.toLowerCase()));
          const uniqueNew = livePosts.filter((p) => !existing.has(p.tweetUrl.toLowerCase()));
          return [...uniqueNew, ...prev];
        });
        pushAudit(
          'Fetched live X viral posts',
          `${livePosts.length} new posts (${meta.watchlistCount || 0} watchlist, ${meta.keywordCount || 0} keyword) · $${meta.readCostUsd.toFixed(3)}`
        );
        notify(
          `+${livePosts.length} new posts (${meta.fetchedCount} reads · $${meta.readCostUsd.toFixed(3)})`
        );
      } else if (!silent) {
        notify('Checked X — 0 new posts since last fetch (saved API reads)');
      }
    } catch (err) {
      if (!silent) {
        const message = err instanceof Error ? err.message : 'Failed to fetch live X posts';
        notify(`X API fetch failed: ${message}`);
      }
    } finally {
      setIsFetchingLive(false);
    }
  };

  // Auto 30m fetch removed: fetching runs only when Admin clicks Fetch X Posts.

  const handleLoadRegionalTrends = async (
    regionToLoad: RegionCode = regionalRegion,
    trendQueryToLoad: string = selectedRegionalTrend
  ) => {
    if (isFetchingRegional) return;
    setIsFetchingRegional(true);
    try {
      const res = await fetchRegionalTrendsFromX({
        region: regionToLoad,
        trendQuery: trendQueryToLoad,
        maxResults: 15,
      });
      setRegionalTrends(res.trends);
      setRegionalPosts(res.posts);
      if (res.meta.fetchedCount > 0) {
        setApiReadsCount((prev) => {
          const next = prev + res.meta.fetchedCount;
          localStorage.setItem('xreply-api-reads', String(next));
          return next;
        });
        setApiSpendUsd((prev) => {
          const next = Number((prev + res.meta.readCostUsd).toFixed(3));
          localStorage.setItem('xreply-api-spend', String(next));
          return next;
        });
      }
      notify(`Fetched ${res.trends.length} ${res.regionLabel} trends & ${res.posts.length} posts ($${res.meta.readCostUsd.toFixed(3)})`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load regional trends');
    } finally {
      setIsFetchingRegional(false);
    }
  };

  const pendingApprovalCount = posts.filter((p) => p.status === 'Pending approval').length;
  const postedCount = posts.filter(
    (p) => p.status === 'Replied' && (!p.proofUrl || !p.proofUrl.includes('/intent/tweet'))
  ).length;
  const currentDrawerDraft = getDraft(drawerPost);

  const cmdMatches = posts.filter((p) =>
    [p.authorName, p.handle, p.text, ...p.categories]
      .join(' ')
      .toLowerCase()
      .includes(cmdQuery.trim().toLowerCase())
  );

  const todayLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  if (authChecking) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--bg)', color: 'var(--muted)', fontSize: 13 }}>
        Checking session...
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <AuthScreen
        onLogin={({ user, members }) => {
          if (members.length > 0) setTeamMembers(members);
          setActorId(user.id);
          setIsAuthenticated(true);
          notify(`Signed in as ${user.name} (${user.role})`);
        }}
      />
    );
  }

  return (
    <div className={`atlas-shell ${sidebarCollapsed ? '' : 'sidebar-expanded'}`}>
      <Sidebar
        activePage={activePage}
        onSelectPage={setActivePage}
        pendingApprovalCount={pendingApprovalCount}
        postedCount={postedCount}
        actor={actor}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => {
          setSidebarCollapsed((prev) => {
            const next = !prev;
            localStorage.setItem('echo-sidebar-collapsed', String(next));
            return next;
          });
        }}
      />

      <main className="atlas-main">
        {/* Atlas Greeting Topbar */}
        <header className="atlas-topbar">
          <div>
            <div className="atlas-date">{todayLabel}</div>
            <h1 className="atlas-greeting">
              Welcome team · {actor.name} ({actor.roleTitle})
            </h1>
          </div>

          <div className="atlas-search-cluster">
            <button
              type="button"
              className="atlas-ask-btn"
              onClick={() => setCmdOpen(true)}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <Sparkles size={13} style={{ color: 'var(--ink)' }} /> Ask Echo anything...
              </span>
              <span className="kbd-chip">⌘K</span>
            </button>

            {(() => {
              const primaryX =
                xAccountStatus?.connectedAccounts?.[0]?.username ||
                xAccountStatus?.connectedUsername ||
                null;
              const extraCount = Math.max(
                0,
                (xAccountStatus?.connectedAccounts?.length || (primaryX ? 1 : 0)) - 1
              );
              const isConnected = Boolean(xAccountStatus?.canPost && primaryX);

              if (isConnected) {
                return (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setActivePage('Accounts & Team')}
                    title={`Connected X account @${primaryX} — click to manage`}
                    style={{
                      borderRadius: 999,
                      padding: '6px 12px',
                      fontSize: 12,
                      fontWeight: 650,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 7,
                      borderColor: 'rgba(34, 197, 94, 0.35)',
                      background: 'rgba(34, 197, 94, 0.1)',
                      color: '#22c55e',
                    }}
                  >
                    <span
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        background: '#22c55e',
                        display: 'inline-block',
                      }}
                    />
                    @{primaryX}
                    {extraCount > 0 ? ` +${extraCount}` : ''}
                  </button>
                );
              }

              return (
                <button
                  type="button"
                  className="btn dark"
                  onClick={async () => {
                    if (actor.role !== 'Admin') {
                      setActivePage('Accounts & Team');
                      return;
                    }
                    try {
                      const { authUrl } = await startXOAuth2Flow();
                      window.location.href = authUrl;
                    } catch {
                      setActivePage('Accounts & Team');
                    }
                  }}
                  title={
                    actor.role === 'Admin'
                      ? 'Sign in with X (Twitter) to enable live posting'
                      : 'X account not connected (Admin required)'
                  }
                  style={{
                    borderRadius: 999,
                    padding: '6px 12px',
                    fontSize: 12,
                    fontWeight: 650,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: '#f59e0b',
                      display: 'inline-block',
                    }}
                  />
                  {actor.role === 'Admin' ? 'Connect X' : 'X Offline'}
                </button>
              );
            })()}

            {actor.role === 'Admin' && (
              <button
                type="button"
                className="btn dark"
                disabled={isFetchingLive}
                onClick={() => void handleFetchLivePosts(selectedTopic, undefined, false, 'Manual')}
                title="Admin-only: fetch live X posts now"
                style={{
                  borderRadius: 999,
                  padding: '6px 12px',
                  fontSize: 11.5,
                  fontWeight: 650,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                {isFetchingLive ? 'Fetching X...' : 'Fetch X Posts'}
              </button>
            )}

            <button
              type="button"
              className="atlas-bell-btn"
              onClick={() => setDarkMode((v) => !v)}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              title={darkMode ? 'Light mode' : 'Dark mode'}
            >
              {darkMode ? <Sun size={16} /> : <Moon size={16} />}
            </button>

            <button
              type="button"
              className="atlas-bell-btn"
              onClick={() => setActivePage('Approval Queue')}
              aria-label="Approval notifications"
              title="View Approval Queue"
            >
              <Bell size={16} />
              {pendingApprovalCount > 0 && (
                <span className="rail-dot-badge">{pendingApprovalCount}</span>
              )}
            </button>

            <button
              type="button"
              className="atlas-bell-btn"
              onClick={() => {
                void logoutSession();
                setIsAuthenticated(false);
                notify('Signed out');
              }}
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut size={15} />
            </button>
          </div>
        </header>

        {/* Section Title Header right after Welcome team */}
        <div key={activePage} className="page-transition">
          <div className="section-page-header">
            <div>
              <h2 className="section-page-title">{SECTION_HEADERS[activePage].title}</h2>
              <p className="section-page-sub">{SECTION_HEADERS[activePage].subtitle}</p>
            </div>
            <span className={`role-chip ${actor.role.toLowerCase()}`}>
              {actor.role}
            </span>
          </div>

          {activePage === 'Overview' && (
          <AtlasOverview
            posts={posts}
            actor={actor}
            teamMembers={teamMembers}
            adminSettings={adminSettings}
            onNavigate={setActivePage}
            onOpenPost={(id) => setDrawerPostId(id)}
            onOpenCommandPalette={() => setCmdOpen(true)}
            onOpenAddModal={() => setAddModalOpen(true)}
            onFetchLivePosts={() => void handleFetchLivePosts()}
            isFetchingLive={isFetchingLive}
            autoRefreshEnabled={autoRefreshEnabled}
            onToggleAutoRefresh={() => {
              if (actor.role !== 'Admin') {
                notify('Only Admin can start or pause X API fetching.');
                return;
              }
              setAutoRefreshEnabled((v) => !v);
            }}
            fetchIntervalSec={fetchIntervalSec}
            nextFetchAtMs={nextFetchAtMs}
            nowMs={nowMs}
            lastSyncedLabel={lastSyncedLabel}
            onClaim={handleClaim}
            onRelease={handleRelease}
            onApproveAndPost={handleApproveAndPost}
            onNotify={notify}
          />
        )}

        {(activePage === 'Feed' || activePage === 'My Drafts') && (
          <FeedView
            posts={posts}
            isAdmin={actor.role === 'Admin'}
            filteredPosts={filteredPosts}
            teamMembers={teamMembers}
            showStats={showStats}
            onToggleStats={() => setShowStats((v) => !v)}
            viewMode={viewMode}
            onChangeViewMode={setViewMode}
            statusFilter={statusFilter}
            onChangeStatusFilter={setStatusFilter}
            selectedTopic={selectedTopic}
            onChangeTopic={setSelectedTopic}
            sortBy={sortBy}
            onChangeSort={(v) => {
              setSortBy(v);
              localStorage.setItem('xreply-sort-v2', v);
            }}
            postedWithin={postedWithin}
            onChangePostedWithin={(v) => {
              setPostedWithin(v);
              localStorage.setItem('xreply-posted-within', v);
            }}
            viralThreshold={viralThreshold}
            selectedRowIds={selectedRowIds}
            onToggleRowCheck={(id) =>
              setSelectedRowIds((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            onClearChecked={() => setSelectedRowIds(new Set())}
            onBulkClaim={() => {
              selectedRowIds.forEach((id) => handleClaim(id));
              setSelectedRowIds(new Set());
            }}
            onBulkBookmark={() => {
              setSavedIds((prev) => new Set([...prev, ...selectedRowIds]));
              notify(`Saved ${selectedRowIds.size} posts`);
              setSelectedRowIds(new Set());
            }}
            activePostId={drawerPostId}
            onOpenPost={(id) => setDrawerPostId(id)}
            onOpenAddModal={() => setAddModalOpen(true)}
            onFetchLivePosts={() => void handleFetchLivePosts()}
            isFetchingLive={isFetchingLive}
            searchTagQuery={searchTagQuery}
            onChangeSearchTagQuery={setSearchTagQuery}
            onNotify={notify}
            savedIds={savedIds}
          />
        )}

        {activePage === 'Regional Trends' && (
          <RegionalTrendsView
            region={regionalRegion}
            onChangeRegion={(r) => {
              setRegionalRegion(r);
              setSelectedRegionalTrend('');
            }}
            trends={regionalTrends}
            posts={regionalPosts}
            selectedTrend={selectedRegionalTrend}
            onSelectTrend={(trendName) => {
              setSelectedRegionalTrend(trendName);
              void handleLoadRegionalTrends(regionalRegion, trendName);
            }}
            onRefresh={() => void handleLoadRegionalTrends(regionalRegion, selectedRegionalTrend)}
            loading={isFetchingRegional}
            onOpenPost={(id) => {
              const found = regionalPosts.find((p) => p.id === id);
              if (found && !posts.some((p) => p.id === id || p.tweetUrl === found.tweetUrl)) {
                setPosts((prev) => [found, ...prev]);
              }
              setDrawerPostId(id);
            }}
          />
        )}

        {activePage === 'Approval Queue' && (
          <ApprovalQueueView
            posts={posts}
            actor={actor}
            teamMembers={teamMembers}
            accounts={availableAccounts}
            adminSettings={adminSettings}
            onApproveAndPost={handleApproveAndPost}
            onReject={handleRejectDraft}
          />
        )}

        {activePage === 'Posted Links' && (
          <PostedLinksView
            posts={posts}
            teamMembers={teamMembers}
            onOpenPost={(id) => setDrawerPostId(id)}
          />
        )}

        {activePage === 'Watchlist' && (
          <WatchlistView lists={engineLists} accounts={engineAccounts} onChanged={applyWatchlists} onNotify={notify} />
        )}

        {activePage === 'News Signals' && (
          <NewsSignalsView
            posts={posts}
            isAdmin={actor.role === 'Admin'}
            onOpenPost={(id) => setDrawerPostId(id)}
            onNotify={notify}
            onPostsChanged={() => void refreshEngine()}
          />
        )}

        {activePage === 'Brain' && actor.role === 'Admin' && <BrainView onNotify={notify} />}

        {activePage === 'Agent' && (
          <AgentView posts={posts} isAdmin={actor.role === 'Admin'} onNotify={notify}
            onOpenPost={(id, draft) => {
              const post = posts.find((p) => p.id === id);
              if (post && draft !== undefined) setDrafts((prev) => ({ ...prev, [id]: { ...getDraft(post), text: draft } }));
              setDrawerPostId(id);
            }} />
        )}

        {activePage === 'Engine Insights' && (
          <EngineInsightsView
            posts={posts}
            isAdmin={actor.role === 'Admin'}
            viralThreshold={viralThreshold}
            onOpenPost={(id) => setDrawerPostId(id)}
            onSaveThreshold={(t) => {
              engine
                .updateSettings({ viralThreshold: t })
                .then(() => {
                  notify(`Posts at ${Math.round(t * 100)}%+ are now flagged as likely viral`);
                  void refreshEngine();
                })
                .catch((err) => notify(err instanceof Error ? err.message : 'Failed to save threshold'));
            }}
            onNotify={notify}
            onLearned={() => void refreshEngine()}
          />
        )}

        {activePage === 'API Cost' && (
          <EngineBudgetCard
            budget={engineSync?.budget ?? null}
            settings={engineSync?.settings ?? null}
            worker={engineSync?.worker ?? null}
            isAdmin={actor.role === 'Admin'}
            onSaveCap={(dailyReadCap) => {
              engine
                .updateSettings({ dailyReadCap })
                .then(() => {
                  notify(`Engine daily read cap set to ${dailyReadCap.toLocaleString()} reads`);
                  void refreshEngine();
                })
                .catch((err) => notify(err instanceof Error ? err.message : 'Failed to save cap'));
            }}
          />
        )}

        {(activePage === 'Accounts & Team' ||
          activePage === 'API Cost' ||
          activePage === 'Admin & Audit') && (
            <AdminCostAuditView
              page={activePage}
              posts={posts}
              accounts={availableAccounts}
              teamMembers={teamMembers}
              actor={actor}
              onMembersUpdated={setTeamMembers}
              auditEvents={auditEvents}
              thresholds={thresholds}
              adminSettings={adminSettings}
              onUpdateAdminSettings={(patch) =>
                setAdminSettings((prev) => ({ ...prev, ...patch }))
              }
              onUpdateThreshold={(cat, minLikes) =>
                setThresholds((prev) =>
                  prev.map((t) => (t.category === cat ? { ...t, minLikes } : t))
                )
              }
              xAccountStatus={xAccountStatus}
              xApiUsage={xApiUsage}
              loadingUsage={loadingUsage}
              onRefreshUsage={() => void handleRefreshUsage()}
              fetchLogs={fetchLogs}
              fetchIntervalSec={fetchIntervalSec}
              onChangeFetchIntervalSec={(sec) => {
                setFetchIntervalSec(sec);
                localStorage.setItem('xreply-fetch-interval-sec', String(sec));
                setNextFetchAtMs(Date.now() + sec * 1000);
                notify(`Auto-fetch interval set to ${sec}s`);
              }}
              nextFetchAtMs={nextFetchAtMs}
              autoRefreshEnabled={autoRefreshEnabled}
              onToggleAutoRefresh={() => {
              if (actor.role !== 'Admin') {
                notify('Only Admin can start or pause X API fetching.');
                return;
              }
              setAutoRefreshEnabled((v) => !v);
            }}
              isFetchingLive={isFetchingLive}
              onFetchNow={() => void handleFetchLivePosts(selectedTopic, undefined, false, 'Manual')}
              nowMs={nowMs}
              apiReadsCount={apiReadsCount}
              apiSpendUsd={apiSpendUsd}
              onXAccountStatusChanged={setXAccountStatus}
              onXAccountConnected={(username) =>
                void getXAccountStatus().then(setXAccountStatus).catch(() => {
                  setXAccountStatus((prev) => ({
                    configured: prev?.configured ?? true,
                    hasConsumerKey: prev?.hasConsumerKey ?? true,
                    canPost: true,
                    connectedUsername: username,
                  }));
                })
              }
              onNotify={notify}
            />
          )}
        </div>
      </main>

      <PostDrawer
        post={drawerPost}
        allPosts={posts}
        actor={actor}
        teamMembers={teamMembers}
        accounts={availableAccounts}
        adminSettings={adminSettings}
        draftText={currentDrawerDraft.text}
        selectedAccount={currentDrawerDraft.account}
        nowMs={nowMs}
        onClose={() => setDrawerPostId(null)}
        onChangeDraftText={(text) =>
          drawerPost &&
          setDrafts((prev) => ({
            ...prev,
            [drawerPost.id]: { ...getDraft(drawerPost), text },
          }))
        }
        onChangeAccount={(account) =>
          drawerPost &&
          setDrafts((prev) => ({
            ...prev,
            [drawerPost.id]: { ...getDraft(drawerPost), account },
          }))
        }
        onClaim={handleClaim}
        onRelease={handleRelease}
        onSubmitForApproval={handleSubmitForApproval}
        onApproveAndPost={handleApproveAndPost}
        onRejectDraft={handleRejectDraft}
        ai={aiStatus}
        generatingSuggestions={drawerPost ? generatingIds.has(drawerPost.id) : false}
        onGenerateSuggestions={(id: number) => {
          const p = posts.find((x) => x.id === id);
          if (p) void handleGenerateSuggestions(p);
        }}
      />

      {/* ⌘K Command Palette */}
      <ModalDialog
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        titleId="cmd-title"
      >
        <h1 id="cmd-title" style={{ margin: '0 0 10px', fontSize: 16 }}>
          Ask Echo / Quick Search (⌘K)
        </h1>
        <div style={{ position: 'relative', marginBottom: 12 }}>
          <Search
            size={14}
            style={{ position: 'absolute', left: 12, top: 12, color: 'var(--muted)' }}
          />
          <input
            autoFocus
            className="reply-textarea"
            style={{ minHeight: 38, paddingLeft: 34 }}
            placeholder="Search posts, @handles, or topics..."
            value={cmdQuery}
            onChange={(e) => setCmdQuery(e.target.value)}
          />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 260, overflowY: 'auto' }}>
          {cmdMatches.map((p) => (
            <button
              key={p.id}
              type="button"
              className="ai-chip"
              onClick={() => {
                setDrawerPostId(p.id);
                setCmdOpen(false);
              }}
            >
              <strong>{p.authorName}</strong> ({p.handle}){' '}
              {(p.priority === 'High' || p.source === 'Watchlist') && (
                <span style={{ color: 'var(--coral)', fontWeight: 700 }}>· HIGH PRIORITY</span>
              )}
              <div style={{ fontSize: 11.5, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {p.text}
              </div>
            </button>
          ))}
        </div>
      </ModalDialog>

      {/* Add Post Modal */}
      <ModalDialog
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        titleId="add-post-title"
      >
        <h1 id="add-post-title" style={{ margin: '0 0 12px', fontSize: 17 }}>
          Add Viral Post Link
        </h1>
        <form onSubmit={handleAddPost} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <input
            className="reply-textarea"
            style={{ minHeight: 38 }}
            placeholder="Author name (e.g. Pieter Levels)"
            value={newAuthor}
            onChange={(e) => setNewAuthor(e.target.value)}
            required
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <input
              className="reply-textarea"
              style={{ minHeight: 38 }}
              placeholder="@handle"
              value={newHandle}
              onChange={(e) => setNewHandle(e.target.value)}
            />
            <select
              className="btn"
              value={newTopic}
              onChange={(e) => setNewTopic(e.target.value as TopicCategory)}
            >
              <option value="Vibe coding">Vibe coding</option>
              <option value="AI & data">AI &amp; data</option>
              <option value="Multimodal AI">Multimodal AI</option>
              <option value="Uncensored AI">Uncensored AI</option>
              <option value="Web3">Web3</option>
            </select>
          </div>
          <input
            className="reply-textarea"
            style={{ minHeight: 38 }}
            placeholder="Tweet URL (https://x.com/...)"
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
          />
          <textarea
            className="reply-textarea"
            placeholder="Paste post text..."
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            required
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
            <button type="button" className="btn" onClick={() => setAddModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn coral">
              Add to Feed
            </button>
          </div>
        </form>
      </ModalDialog>

      {toast && (
        <div className="toast-banner" role="status" aria-live="polite">
          <Check size={15} style={{ color: 'var(--coral)' }} />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}

export default App;
