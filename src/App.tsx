import React, { useEffect, useMemo, useState } from 'react';
import { Bell, Check, LogOut, Search, Sparkles } from 'lucide-react';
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
  NavPage,
  SortOption,
  StatusFilter,
  TopicCategory,
  TweetPost,
  ViewMode,
  WatchlistAccount,
} from './types';
import { formatNowTime } from './utils/replyHelpers';
import { Sidebar } from './components/Sidebar';
import { AtlasOverview } from './components/AtlasOverview';
import { FeedView } from './components/FeedView';
import { PostDrawer } from './components/PostDrawer';
import { ApprovalQueueView } from './components/ApprovalQueueView';
import { WatchlistView } from './components/WatchlistView';
import { AdminCostAuditView } from './components/AdminCostAuditView';
import { ModalDialog } from './components/ModalDialog';
import { AuthScreen } from './components/AuthScreen';

const SECTION_HEADERS: Record<NavPage, { title: string; subtitle: string }> = {
  Overview: {
    title: 'Overview & Viral Tweet Workspace',
    subtitle: 'Top stats, pending approvals, and live X links ready for team replies.',
  },
  Feed: {
    title: 'Ranked Viral Feed',
    subtitle: 'All collected X posts ranked by virality score, category, and momentum.',
  },
  'Approval Queue': {
    title: 'Approval Queue',
    subtitle: 'Mandatory CTO & Founder review before any reply is published to X.',
  },
  'My Drafts': {
    title: 'My Drafts & Claims',
    subtitle: 'Posts you have claimed, drafted, or submitted for approval.',
  },
  Watchlist: {
    title: 'Watchlist Manager',
    subtitle: 'Monitored founders, crypto leaders, and AI researchers.',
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

export function App() {
  const [posts, setPosts] = useState<TweetPost[]>(INITIAL_POSTS);
  const [watchlist, setWatchlist] = useState<WatchlistAccount[]>(INITIAL_WATCHLIST);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>(INITIAL_AUDIT);
  const [thresholds, setThresholds] = useState<CategoryThreshold[]>(INITIAL_THRESHOLDS);
  const [adminSettings, setAdminSettings] = useState<AdminSettings>(INITIAL_ADMIN_SETTINGS);

  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [actorId, setActorId] = useState<number>(0);
  const [activePage, setActivePage] = useState<NavPage>('Overview');
  const [showStats, setShowStats] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [selectedTopic, setSelectedTopic] = useState<TopicCategory | 'All'>('All');
  const [sortBy, setSortBy] = useState<SortOption>('Relevance');

  const [selectedRowIds, setSelectedRowIds] = useState<Set<number>>(new Set());
  const [savedIds, setSavedIds] = useState<Set<number>>(new Set([1]));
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
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const actor = TEAM_MEMBERS[actorId] || TEAM_MEMBERS[0];
  const notify = (msg: string) => setToast(msg);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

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
    return posts
      .filter((p) => {
        if (activePage === 'My Drafts' && p.ownerId !== actorId) return false;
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
        if (selectedTopic !== 'All' && !p.categories.includes(selectedTopic))
          return false;
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'Relevance') return b.score - a.score;
        if (sortBy === 'Fastest growing') return b.momentum - a.momentum;
        return a.ageMin - b.ageMin;
      });
  }, [posts, activePage, actorId, statusFilter, selectedTopic, sortBy]);

  const drawerPost = useMemo(
    () => posts.find((p) => p.id === drawerPostId) || null,
    [posts, drawerPostId]
  );

  const getDraft = (post: TweetPost | null) => {
    if (!post) return { text: '', account: '@company_official' };
    return (
      drafts[post.id] || {
        text: post.draftText || '',
        account: post.replyAccount || '@company_official',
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
            engagements: [
              ...(p.engagements || []).filter((e) => e.userId !== actorId),
              {
                id: `eng-${Date.now()}`,
                userId: actorId,
                account: d.account,
                commentType: 'Reply Draft',
                status: 'Pending approval',
                replyPreview: d.text.trim(),
                time: 'Just now',
              },
            ],
          }
          : p
      )
    );
    pushAudit('Submitted draft for approval', `${post.authorName} (#${post.id})`, d.account);
    notify('Draft submitted to Approval Queue');
  };

  const handleApproveAndPost = (postId: number, finalText: string) => {
    const post = posts.find((p) => p.id === postId);
    if (!post) return;
    if (actor.role === 'Member' || post.ownerId === actorId) {
      notify('Security rule: Only another Approver or Admin can approve this draft.');
      return;
    }
    const lane = post.eligibleForApi ? 'API' : 'X hand-off';
    const doneTime = formatNowTime();
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
            ...p,
            status: 'Replied',
            approverId: actorId,
            draftText: finalText,
            verified: true,
            lane,
            doneTime,
            proofUrl: `https://x.com/${p.replyAccount.slice(1)}/status/${Date.now()}`,
            checkin1h: 'Scheduled in 1h',
            checkin24h: 'Scheduled in 24h',
            engagements: [
              ...(p.engagements || []).filter((e) => e.userId !== (p.ownerId ?? actorId)),
              {
                id: `eng-${Date.now()}`,
                userId: p.ownerId ?? actorId,
                account: p.replyAccount,
                commentType: 'Approved Reply',
                status: 'Replied',
                replyPreview: finalText,
                time: doneTime,
              },
            ],
          }
          : p
      )
    );
    pushAudit(`Approved & posted (${lane})`, `${post.authorName} (#${post.id})`, post.replyAccount);
    notify(`Approved & posted via ${post.replyAccount} (${lane})`);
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
      likes: 410,
      reposts: 58,
      replies: 32,
      views: 19400,
      score: 91,
      momentum: 310,
      ageMin: 1,
      why: `Manually added by ${actor.name} for team evaluation.`,
      aiSuggestions: [
        'Great point—shipping fast with strict automated checks is the sweet spot.',
        'We saw the same pattern in production: deterministic guardrails beat prompt-only fixes.',
        'Curious how your team is measuring latency across those workflows.',
      ],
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

  const pendingApprovalCount = posts.filter((p) => p.status === 'Pending approval').length;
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

  if (!isAuthenticated) {
    return (
      <AuthScreen
        onLogin={(id) => {
          setActorId(id);
          setIsAuthenticated(true);
          notify(`Signed in as ${TEAM_MEMBERS[id]?.name || 'Elena Vance'}`);
        }}
      />
    );
  }

  return (
    <div className="atlas-shell">
      <Sidebar
        activePage={activePage}
        onSelectPage={setActivePage}
        pendingApprovalCount={pendingApprovalCount}
        actor={actor}
        teamMembers={TEAM_MEMBERS}
        actorId={actorId}
        onChangeActor={(id) => {
          setActorId(id);
          notify(`Switched to ${TEAM_MEMBERS[id].name} (${TEAM_MEMBERS[id].roleTitle})`);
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
              onClick={() => setIsAuthenticated(false)}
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
            teamMembers={TEAM_MEMBERS}
            accounts={CONNECTED_ACCOUNTS}
            adminSettings={adminSettings}
            nowMs={nowMs}
            onNavigate={setActivePage}
            onOpenCommandPalette={() => setCmdOpen(true)}
            onOpenAddModal={() => setAddModalOpen(true)}
            onClaim={handleClaim}
            onRelease={handleRelease}
            onSubmitForApproval={(postId, text, account) => {
              const post = posts.find((p) => p.id === postId);
              if (!post || !text.trim()) return;
              setPosts((prev) =>
                prev.map((p) =>
                  p.id === postId
                    ? {
                      ...p,
                      ownerId: actorId,
                      status: 'Pending approval',
                      draftText: text.trim(),
                      replyAccount: account,
                      lockUntil: 0,
                      rejectionReason: undefined,
                      engagements: [
                        ...(p.engagements || []).filter((e) => e.userId !== actorId),
                        {
                          id: `eng-${Date.now()}`,
                          userId: actorId,
                          account,
                          commentType: 'Reply Draft',
                          status: 'Pending approval',
                          replyPreview: text.trim(),
                          time: 'Just now',
                        },
                      ],
                    }
                    : p
                )
              );
              pushAudit('Submitted draft for approval', `${post.authorName} (#${post.id})`, account);
              notify('Draft submitted to Approval Queue');
            }}
            onApproveAndPost={handleApproveAndPost}
          />
        )}

        {(activePage === 'Feed' || activePage === 'My Drafts') && (
          <FeedView
            posts={posts}
            filteredPosts={filteredPosts}
            teamMembers={TEAM_MEMBERS}
            showStats={showStats}
            onToggleStats={() => setShowStats((v) => !v)}
            viewMode={viewMode}
            onChangeViewMode={setViewMode}
            statusFilter={statusFilter}
            onChangeStatusFilter={setStatusFilter}
            selectedTopic={selectedTopic}
            onChangeTopic={setSelectedTopic}
            sortBy={sortBy}
            onChangeSort={setSortBy}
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
            savedIds={savedIds}
          />
        )}

        {activePage === 'Approval Queue' && (
          <ApprovalQueueView
            posts={posts}
            actor={actor}
            teamMembers={TEAM_MEMBERS}
            adminSettings={adminSettings}
            onApproveAndPost={handleApproveAndPost}
            onReject={handleRejectDraft}
          />
        )}

        {activePage === 'Watchlist' && (
          <WatchlistView
            watchlist={watchlist}
            onAddAccount={(acc) => {
              setWatchlist((prev) => [
                {
                  ...acc,
                  id: `w-${Date.now()}`,
                  lastChecked: 'Just now',
                  postsToday: 0,
                  enabled: true,
                },
                ...prev,
              ]);
              notify(`Added ${acc.handle} to watchlist`);
            }}
            onToggleAccount={(id) =>
              setWatchlist((prev) =>
                prev.map((w) => (w.id === id ? { ...w, enabled: !w.enabled } : w))
              )
            }
            onRemoveAccount={(id) =>
              setWatchlist((prev) => prev.filter((w) => w.id !== id))
            }
          />
        )}

        {(activePage === 'Accounts & Team' ||
          activePage === 'API Cost' ||
          activePage === 'Admin & Audit') && (
            <AdminCostAuditView
              page={activePage}
              posts={posts}
              accounts={CONNECTED_ACCOUNTS}
              teamMembers={TEAM_MEMBERS}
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
              onNotify={notify}
            />
          )}
        </div>
      </main>

      <PostDrawer
        post={drawerPost}
        allPosts={posts}
        actor={actor}
        teamMembers={TEAM_MEMBERS}
        accounts={CONNECTED_ACCOUNTS}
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
              <strong>{p.authorName}</strong> ({p.handle}) ·{' '}
              <span style={{ color: 'var(--coral)' }}>{p.score}/100</span>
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
