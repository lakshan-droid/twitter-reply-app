import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Heart,
  MessageCircle,
  Plus,
  Repeat2,
  Sparkles,
} from 'lucide-react';
import {
  AdminSettings,
  NavPage,
  TeamMember,
  TweetPost,
} from '../types';
import { formatCompactNumber } from '../utils/replyHelpers';
import { buildShareableText, downloadPostsCsv } from '../utils/exportLinks';
import { DotMatrixNumber } from './DotMatrixNumber';

interface AtlasOverviewProps {
  posts: TweetPost[];
  actor: TeamMember;
  teamMembers: TeamMember[];
  adminSettings: AdminSettings;
  onNavigate: (page: NavPage) => void;
  onOpenPost: (postId: number) => void;
  onOpenCommandPalette: () => void;
  onOpenAddModal: () => void;
  onFetchLivePosts: () => void;
  isFetchingLive: boolean;
  autoRefreshEnabled: boolean;
  onToggleAutoRefresh: () => void;
  fetchIntervalSec?: number;
  nextFetchAtMs?: number;
  nowMs?: number;
  lastSyncedLabel: string;
  onClaim: (id: number) => void;
  onRelease: (id: number) => void;
  onApproveAndPost: (id: number, text: string) => void;
  onNotify?: (msg: string) => void;
}

export const AtlasOverview: React.FC<AtlasOverviewProps> = ({
  posts,
  actor,
  teamMembers,
  adminSettings,
  onNavigate,
  onOpenPost,
  onOpenCommandPalette,
  onOpenAddModal,
  onFetchLivePosts: _onFetchLivePosts,
  isFetchingLive: _isFetchingLive,
  autoRefreshEnabled,
  onToggleAutoRefresh,
  fetchIntervalSec = 1800,
  nextFetchAtMs = 0,
  nowMs = Date.now(),
  lastSyncedLabel: _lastSyncedLabel,
  onClaim,
  onRelease,
  onApproveAndPost,
  onNotify,
}) => {
  const [openDropdownId, setOpenDropdownId] = useState<number | null>(null);
  const [topicFilter, setTopicFilter] = useState<string>('All');
  const [statusTab, setStatusTab] = useState<'all' | 'unclaimed' | 'mine'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllCards, setShowAllCards] = useState(false);
  const [sortMode, setSortMode] = useState<'recent' | 'engagement' | 'views'>('recent');

  useEffect(() => {
    if (openDropdownId === null) return;
    const onDown = () => setOpenDropdownId(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenDropdownId(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openDropdownId]);

  const qLower = searchQuery.trim().toLowerCase();
  const filteredPosts = posts.filter((p) => {
    if (topicFilter === 'Watchlist' && p.source !== 'Watchlist') return false;
    if (
      topicFilter !== 'All' &&
      topicFilter !== 'Watchlist' &&
      p.subtopic !== topicFilter &&
      !p.categories.includes(topicFilter as TweetPost['categories'][number])
    ) {
      return false;
    }
    if (statusTab === 'unclaimed' && p.status !== 'New') return false;
    if (statusTab === 'mine' && p.ownerId !== actor.id) return false;
    if (qLower) {
      const hay = `${p.authorName} ${p.handle} ${p.text} ${p.subtopic || ''}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  const visiblePosts = [...filteredPosts].sort((a, b) => {
    if (sortMode === 'recent') {
      if (a.xPostId && b.xPostId) {
        try {
          const diff = BigInt(b.xPostId) - BigInt(a.xPostId);
          if (diff !== 0n) return diff > 0n ? 1 : -1;
        } catch {
          // fallback below
        }
      }
      if ((a.ageMin ?? 999999) !== (b.ageMin ?? 999999)) {
        return (a.ageMin ?? 999999) - (b.ageMin ?? 999999);
      }
      return b.id - a.id;
    }
    if (sortMode === 'views') {
      return (b.views || 0) - (a.views || 0);
    }
    return b.likes * 3 + b.reposts * 4 + b.replies * 2 - (a.likes * 3 + a.reposts * 4 + a.replies * 2);
  });

  const categoryOptions = [
    'All',
    'Watchlist',
    // Tab 1: AI (12)
    'Benchmarks / evals',
    'AI & jobs / society',
    'AI for science / research',
    'AI safety / security',
    'Agents / computer use',
    'Coding agents / vibe coding',
    'Consumer apps / features',
    'Image / video generation',
    'Model launch / new model',
    'Open source / open weights',
    'Business / IPO / funding',
    'Prompting / tips / tutorials',
    // Tab 2: Crypto x AI (11)
    'Consumer AI apps in crypto',
    'Decentralized training / open models',
    'Prompting / AI how-tos by crypto KOLs',
    'Decentralized compute / GPU',
    'Data / attribution / ownership',
    'AI agents (general, onchain)',
    'AI x crypto market / trading',
    'Verifiable / private AI (TEE, ZK)',
    'Exchanges / big crypto co. AI moves',
    'AI agents + payments (x402)',
    'Agent tokens / launchpads',
  ];

  const getCategoryCount = (cat: string) => {
    if (cat === 'All') return posts.length;
    if (cat === 'Watchlist') return posts.filter((p) => p.source === 'Watchlist').length;
    return posts.filter(
      (p) =>
        p.subtopic === cat || p.categories.includes(cat as TweetPost['categories'][number])
    ).length;
  };

  const pendingPosts = posts.filter((p) => p.status === 'Pending approval');
  const topPending = pendingPosts[0] || null;
  const repliedCount = posts.filter(
    (p) =>
      p.status === 'Replied' &&
      (!p.proofUrl || !p.proofUrl.includes('/intent/tweet'))
  ).length;
  const unclaimedCount = posts.filter((p) => p.status === 'New').length;

  const canApproveTop = Boolean(topPending && actor.role === 'Admin');

  return (
    <div className="atlas-grid">
      {/* TOP STATS & BRIEF SECTION */}
      <div className="atlas-row-1" style={{ gridTemplateColumns: '1.45fr 1fr 0.72fr 0.72fr' }}>
        <section className="atlas-card brief-card" aria-label="Team brief">
          <div className="atlas-card-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="orb-icon coral" aria-hidden="true">✦</span>
              <div>
                <div style={{ fontWeight: 700, fontSize: 13.5 }}>Echo Brief</div>
                <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                  {posts.length} viral posts · {unclaimedCount} unclaimed
                </div>
              </div>
            </div>
            <button
              type="button"
              className="atlas-pill-btn"
              onClick={onOpenCommandPalette}
            >
              <Sparkles size={13} style={{ color: '#8b5cf6' }} /> Talk to Echo
            </button>
          </div>

          <p className="atlas-brief-text" style={{ fontSize: 16, marginBottom: 14 }}>
            {unclaimedCount} new viral threads need a reply today. {repliedCount} replied live to X, and{' '}
            {pendingPosts.length} waiting for approval.
          </p>

          <div className="atlas-brief-foot" style={{ gap: 8, flexWrap: 'nowrap', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap', minWidth: 0 }}>
              <button
                type="button"
                className="btn dark"
                style={{ borderRadius: 999, padding: '6px 11px', fontSize: 11.5, whiteSpace: 'nowrap' }}
                onClick={onOpenAddModal}
              >
                <Plus size={12} /> Add Tweet Link
              </button>
              {actor.role === 'Admin' && (
                <button
                  type="button"
                  className={`btn ${autoRefreshEnabled ? 'dark' : ''}`}
                  style={{ borderRadius: 999, padding: '6px 10px', fontSize: 11.5, whiteSpace: 'nowrap' }}
                  onClick={onToggleAutoRefresh}
                  title={`Admin: click to ${autoRefreshEnabled ? 'pause' : 'start'} 30m auto-fetch`}
                >
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: autoRefreshEnabled ? '#22c55e' : '#9ca3af',
                      display: 'inline-block',
                    }}
                  />
                  {autoRefreshEnabled
                    ? (() => {
                        const secLeft = nextFetchAtMs > 0 ? Math.max(0, Math.ceil((nextFetchAtMs - nowMs) / 1000)) : fetchIntervalSec;
                        const mins = Math.floor(secLeft / 60);
                        const secs = secLeft % 60;
                        const label = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
                        return `${fetchIntervalSec >= 60 ? `${Math.round(fetchIntervalSec / 60)}m` : `${fetchIntervalSec}s`} · ${label}`;
                      })()
                    : 'Start Auto Fetch'}
                </button>
              )}
            </div>
            <button
              type="button"
              className="atlas-link-btn"
              style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
              onClick={() => onNavigate('Feed')}
            >
              Open full table <ArrowRight size={13} />
            </button>
          </div>
        </section>

        <section className="atlas-card approval-card" aria-label="Needs your approval">
          <div className="atlas-card-head" style={{ marginBottom: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontWeight: 700, fontSize: 13.5 }}>Needs approval</span>
              <span className="atlas-count-pill">{pendingPosts.length}</span>
            </div>
            <button
              type="button"
              className="atlas-link-btn"
              onClick={() => onNavigate('Approval Queue')}
            >
              View all
            </button>
          </div>

          {topPending ? (
            <>
              <div className="approval-inner" style={{ padding: '10px 12px' }}>
                <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 4 }}>
                  Reply to {topPending.authorName} · {topPending.source}
                </div>
                <div className="approval-quote">&ldquo;{topPending.draftText}&rdquo;</div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 10 }}>
                <button
                  type="button"
                  className="btn dark"
                  style={{ borderRadius: 999, justifyContent: 'center', padding: '6px 10px' }}
                  disabled={!canApproveTop || adminSettings.pauseAllPosting}
                  onClick={() => onApproveAndPost(topPending.id, topPending.draftText || '')}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ borderRadius: 999, justifyContent: 'center', padding: '6px 10px' }}
                  onClick={() => onOpenPost(topPending.id)}
                >
                  Review
                </button>
              </div>
            </>
          ) : (
            <div style={{ padding: 18, textAlign: 'center', color: 'var(--muted)', fontSize: 12.5 }}>
              All drafts reviewed!
            </div>
          )}
        </section>

        <div
          className="atlas-metric-card green"
          style={{ minHeight: 165, padding: 15 }}
          onClick={() => onNavigate('Feed')}
          role="button"
          tabIndex={0}
        >
          <div className="metric-top-row">
            <span className="metric-pill-tag">Collected</span>
            <span className="metric-arrow-btn"><ArrowUpRight size={13} /></span>
          </div>
          <DotMatrixNumber value={String(posts.length).padStart(2, '0')} />
          <div className="metric-sub-row">
            <span>+{unclaimedCount} new</span>
          </div>
          <div className="ruler-ticks" aria-hidden="true" />
        </div>

        <div
          className="atlas-metric-card coral"
          style={{ minHeight: 165, padding: 15 }}
          onClick={() => onNavigate('Posted Links')}
          role="button"
          tabIndex={0}
        >
          <div className="metric-top-row">
            <span className="metric-pill-tag">Posted</span>
            <span className="metric-arrow-btn"><ArrowUpRight size={13} /></span>
          </div>
          <DotMatrixNumber value={String(repliedCount).padStart(2, '0')} />
          <div className="metric-sub-row">
            <span>{pendingPosts.length} pending</span>
          </div>
          <div className="ruler-ticks" aria-hidden="true" />
        </div>
      </div>

      {/* FULL-WIDTH TRENDING TWEET LINKS SECTION (Click any tweet to open side drawer) */}
      <section className="atlas-card" style={{ padding: 18 }} aria-label="Trending tweet links">
        <div className="atlas-card-head" style={{ marginBottom: 14, flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontWeight: 750, fontSize: 16 }}>
              Trending Tweet Links ({visiblePosts.length})
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
              Click any card to draft &amp; reply, or click 𝕏 Link to open the original post
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="search"
              aria-label="Search tweets"
              className="atlas-pill-btn"
              placeholder="Search tweets or topics..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setShowAllCards(false);
              }}
              style={{ minWidth: 180, cursor: 'text' }}
            />
            <div style={{ display: 'inline-flex', gap: 4 }}>
              {(
                [
                  ['all', 'All'],
                  ['unclaimed', 'Unclaimed'],
                  ['mine', 'My Claims'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`comment-type-pill ${statusTab === key ? 'active' : ''}`}
                  onClick={() => {
                    setStatusTab(key);
                    setShowAllCards(false);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <select
              aria-label="Filter by category"
              className="atlas-pill-btn"
              value={topicFilter}
              onChange={(e) => {
                setTopicFilter(e.target.value);
                setShowAllCards(false);
              }}
              style={{ cursor: 'pointer', fontWeight: 600 }}
            >
              {categoryOptions
                .filter((cat) => cat === 'All' || cat === 'Watchlist' || getCategoryCount(cat) > 0)
                .map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === 'All'
                      ? `All Categories (${getCategoryCount(cat)})`
                      : `${cat} (${getCategoryCount(cat)})`}
                  </option>
                ))}
            </select>
            <select
              aria-label="Sort trending tweets"
              className="atlas-pill-btn"
              value={sortMode}
              onChange={(e) =>
                setSortMode(e.target.value as 'recent' | 'engagement' | 'views')
              }
              style={{ cursor: 'pointer', fontWeight: 600 }}
            >
              <option value="recent">Most Recent</option>
              <option value="engagement">Top Engagement</option>
              <option value="views">Most Viewed</option>
            </select>
            <button
              type="button"
              className="atlas-pill-btn"
              onClick={() => {
                if (visiblePosts.length === 0) return;
                navigator.clipboard?.writeText(buildShareableText(visiblePosts)).catch(() => {});
                onNotify?.(`Copied ${visiblePosts.length} X links & reply ideas to clipboard`);
              }}
            >
              <Copy size={12} /> Copy Links
            </button>
            <button
              type="button"
              className="atlas-pill-btn"
              onClick={() => {
                if (visiblePosts.length === 0) return;
                downloadPostsCsv(visiblePosts);
                onNotify?.(`Exported ${visiblePosts.length} X posts to CSV`);
              }}
            >
              <Download size={12} /> CSV
            </button>
            <button
              type="button"
              className="atlas-pill-btn"
              onClick={() => onNavigate('Feed')}
            >
              Table view
            </button>
          </div>
        </div>

        <div className="cards-grid" style={{ padding: 0 }}>
          {(showAllCards ? visiblePosts : visiblePosts.slice(0, 18)).map((post) => {
            const postOwner = post.ownerId !== null ? teamMembers.find((m) => m.id === post.ownerId) || null : null;
            const primaryCat = post.subtopic || post.categories[0] || 'AI';
            return (
              <article
                key={post.id}
                className="x-card"
                style={{ padding: '15px 16px', display: 'flex', flexDirection: 'column' }}
                onClick={() => onOpenPost(post.id)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8 }}>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span className="cat-pill">{primaryCat}</span>
                    <span
                      className={`status-pill ${
                        post.status === 'Replied'
                          ? 'replied'
                          : post.status === 'Pending approval'
                          ? 'pending'
                          : post.status === 'Claimed'
                          ? 'claimed'
                          : 'new'
                      }`}
                    >
                      {post.status}
                    </span>
                  </div>
                  {post.source === 'Watchlist' && (
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--coral)', whiteSpace: 'nowrap' }}>
                      ★ Watchlist
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 10 }}>
                  <div className="actor-avatar" style={{ background: '#14161a' }}>
                    {post.initials}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {post.authorName}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                      {post.timeAgo}
                    </div>
                  </div>
                  <a
                    href={post.tweetUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn"
                    style={{ marginLeft: 'auto', padding: '4px 10px', fontSize: 11.5, textDecoration: 'none', flexShrink: 0 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    𝕏 Link <ExternalLink size={11} />
                  </a>
                </div>

                <p
                  style={{
                    margin: '0 0 14px',
                    fontSize: 13.5,
                    lineHeight: 1.5,
                    flex: 1,
                    display: '-webkit-box',
                    WebkitLineClamp: 4,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {post.text}
                </p>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 12,
                    color: 'var(--muted)',
                    borderTop: '1px solid var(--line)',
                    paddingTop: 10,
                  }}
                >
                  <div style={{ display: 'flex', gap: 12 }}>
                    <span><MessageCircle size={12} style={{ verticalAlign: '-2px' }} /> {post.replies}</span>
                    <span><Repeat2 size={12} style={{ verticalAlign: '-2px' }} /> {post.reposts}</span>
                    <span><Heart size={12} style={{ verticalAlign: '-2px' }} /> {formatCompactNumber(post.likes)}</span>
                    <span><Eye size={12} style={{ verticalAlign: '-2px' }} /> {formatCompactNumber(post.views)}</span>
                  </div>

                  <div
                    className="assignee-dropdown-wrap"
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="assignee-dropdown-btn"
                      aria-expanded={openDropdownId === post.id}
                      onClick={() =>
                        setOpenDropdownId((prev) => (prev === post.id ? null : post.id))
                      }
                    >
                      {postOwner ? (
                        <>
                          <span
                            className="actor-avatar"
                            style={{
                              width: 18,
                              height: 18,
                              fontSize: 9,
                              background: postOwner.avatarColor,
                            }}
                          >
                            {postOwner.initials}
                          </span>
                          <span>{postOwner.name}</span>
                        </>
                      ) : (
                        <span>Unclaimed</span>
                      )}
                      <ChevronDown size={12} />
                    </button>

                    {openDropdownId === post.id && (
                      <div className="assignee-dropdown-menu" role="region" aria-label="Tweet assignee details">
                        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', marginBottom: 6 }}>
                          CHOSEN BY / STATUS
                        </div>
                        {postOwner ? (
                          <div className="assignee-menu-row" style={{ background: 'var(--surface-subtle)' }}>
                            <span
                              className="actor-avatar"
                              style={{ width: 26, height: 26, fontSize: 10, background: postOwner.avatarColor }}
                            >
                              {postOwner.initials}
                            </span>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontWeight: 700, color: 'var(--ink)' }}>{postOwner.name}</div>
                              <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                                {postOwner.roleTitle} · {post.status}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div style={{ fontSize: 12, color: 'var(--muted)', padding: '4px 2px 8px' }}>
                            No team member has chosen this tweet yet.
                          </div>
                        )}

                        {post.approverId !== undefined && (
                          <div style={{ fontSize: 11.5, color: 'var(--green)', padding: '6px 4px 0', fontWeight: 600 }}>
                            Approved by {teamMembers.find((m) => m.id === post.approverId)?.name}
                          </div>
                        )}

                        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                          {post.status === 'New' && (
                            <button
                              type="button"
                              className="btn dark"
                              style={{ flex: 1, justifyContent: 'center', padding: '5px 8px', fontSize: 11.5 }}
                              onClick={() => {
                                onClaim(post.id);
                                setOpenDropdownId(null);
                              }}
                            >
                              Claim for me
                            </button>
                          )}
                          {post.status === 'Claimed' && post.ownerId === actor.id && (
                            <button
                              type="button"
                              className="btn"
                              style={{ flex: 1, justifyContent: 'center', padding: '5px 8px', fontSize: 11.5 }}
                              onClick={() => {
                                onRelease(post.id);
                                setOpenDropdownId(null);
                              }}
                            >
                              Release
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn"
                            style={{ flex: 1, justifyContent: 'center', padding: '5px 8px', fontSize: 11.5 }}
                            onClick={() => {
                              setOpenDropdownId(null);
                              onOpenPost(post.id);
                            }}
                          >
                            Open panel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {visiblePosts.length === 0 && (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--muted)', fontSize: 13 }}>
            No posts match this filter yet.
          </div>
        )}

        {visiblePosts.length > 18 && (
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: 16 }}>
            <button
              type="button"
              className="btn"
              onClick={() => setShowAllCards((v) => !v)}
              style={{ borderRadius: 999, padding: '7px 18px', fontSize: 12.5, fontWeight: 600 }}
            >
              {showAllCards ? 'Show fewer posts' : `Show all ${visiblePosts.length} posts`}
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
