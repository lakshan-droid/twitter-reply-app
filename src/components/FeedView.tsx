import React, { useEffect, useState } from 'react';
import { PostMedia } from './PostMedia';
import { ReplyBadge } from './ReplyChance';
import { chanceOf } from '../utils/engineClient';
import { Image as ImageIcon } from 'lucide-react';
import { HEYOPEN_ALL_TOPIC, HEYOPEN_TOPICS } from '../utils/heyOpenTopics';
import {
  ArrowUpRight,
  Bookmark,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Heart,
  LayoutGrid,
  MessageCircle,
  Plus,
  Repeat2,
  Table2,
  X,
} from 'lucide-react';
import {
  PostedWithin,
  ReplyChance,
  SortOption,
  StatusFilter,
  TeamMember,
  TweetPost,
  ViewMode,
} from '../types';
import { formatCompactNumber } from '../utils/replyHelpers';
import { postedLabel, timeAgoLabel } from '../utils/postTime';
import { buildShareableText, downloadPostsCsv } from '../utils/exportLinks';

interface FeedViewProps {
  posts: TweetPost[];
  filteredPosts: TweetPost[];
  teamMembers: TeamMember[];
  showStats: boolean;
  onToggleStats: () => void;
  viewMode: ViewMode;
  onChangeViewMode: (m: ViewMode) => void;
  statusFilter: StatusFilter;
  onChangeStatusFilter: (s: StatusFilter) => void;
  selectedTopic: string;
  onChangeTopic: (t: string) => void;
  sortBy: SortOption;
  onChangeSort: (s: SortOption) => void;
  postedWithin: PostedWithin;
  onChangePostedWithin: (w: PostedWithin) => void;
  /** Posts at or above this predicted chance (0..1) count as "Likely viral". */
  viralThreshold?: number;
  replyChances: Record<string, ReplyChance>;
  selectedRowIds: Set<number>;
  onToggleRowCheck: (id: number) => void;
  onClearChecked: () => void;
  onBulkClaim: () => void;
  onBulkBookmark: () => void;
  activePostId: number | null;
  onOpenPost: (id: number) => void;
  onOpenAddModal: () => void;
  onFetchLivePosts: () => void;
  isFetchingLive: boolean;
  isAdmin?: boolean;
  searchTagQuery: string;
  onChangeSearchTagQuery: (q: string) => void;
  onNotify?: (msg: string) => void;
  savedIds: Set<number>;
}

export const FeedView: React.FC<FeedViewProps> = ({
  posts,
  filteredPosts,
  teamMembers,
  showStats,
  onToggleStats,
  viewMode,
  onChangeViewMode,
  statusFilter,
  onChangeStatusFilter,
  selectedTopic,
  onChangeTopic,
  sortBy,
  onChangeSort,
  postedWithin,
  onChangePostedWithin,
  viralThreshold = 0.5,
  selectedRowIds,
  onToggleRowCheck,
  onClearChecked,
  onBulkClaim,
  onBulkBookmark,
  activePostId,
  onOpenPost,
  onOpenAddModal,
  replyChances,
  onFetchLivePosts: _onFetchLivePosts,
  isFetchingLive: _isFetchingLive,
  isAdmin: _isAdmin = false,
  searchTagQuery,
  onChangeSearchTagQuery,
  onNotify,
  savedIds,
}) => {
  const [openDropdownId, setOpenDropdownId] = useState<number | null>(null);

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
  const newCount = posts.filter((p) => p.status === 'New').length;
  const likelyViralCount = posts.filter((p) => (p.viralChance ?? 0) >= viralThreshold && p.status !== 'Replied').length;
  const inProgressCount = posts.filter(
    (p) => p.status === 'Claimed' || p.status === 'Approved' || p.status === 'Verifying'
  ).length;
  const pendingCount = posts.filter((p) => p.status === 'Pending approval').length;
  const repliedCount = posts.filter((p) => p.status === 'Replied').length;

  const statusPillClass = (status: TweetPost['status']) => {
    if (status === 'New') return 'new';
    if (status === 'Claimed' || status === 'Approved' || status === 'Verifying')
      return 'claimed';
    if (status === 'Pending approval') return 'pending';
    return 'replied';
  };

  return (
    <>
      {/* Uxerflow-style Action Toolbar */}
      <div className="action-toolbar">
        <div className="toolbar-left">
          <button
            type="button"
            className={`btn ${viewMode === 'table' ? 'dark' : ''}`}
            onClick={() => onChangeViewMode('table')}
          >
            <Table2 size={14} /> Table View
          </button>
          <button
            type="button"
            className={`btn ${viewMode === 'cards' ? 'dark' : ''}`}
            onClick={() => onChangeViewMode('cards')}
          >
            <LayoutGrid size={14} /> Card View
          </button>

          <select
            aria-label="Filter by topic category"
            className="btn"
            value={selectedTopic}
            onChange={(e) => onChangeTopic(e.target.value)}
          >
            <option value="All">All Topics + Watchlist</option>
            <option value="Watchlist">Watchlist (High Priority)</option>
            <optgroup label="Hey Open">
              <option value={HEYOPEN_ALL_TOPIC}>All Hey Open themes (last 3h)</option>
              {HEYOPEN_TOPICS.map((t) => (
                <option key={t} value={t}>{t.replace(/^Hey Open: /, '')}</option>
              ))}
            </optgroup>
            <optgroup label="AI and crypto topics">
            <option value="Founder posts">Founder posts</option>
            <option value="US politics x crypto, AI, stocks">US politics x crypto, AI, stocks</option>
            <option value="Agents / computer use">Agents / computer use</option>
            <option value="Coding agents / vibe coding">Coding agents / vibe coding</option>
            <option value="Model launch / new model">Model launch / new model</option>
            <option value="Open source / open weights">Open source / open weights</option>
            <option value="Benchmarks / evals">Benchmarks / evals</option>
            <option value="AI & jobs / society">AI &amp; jobs / society</option>
            <option value="AI for science / research">AI for science / research</option>
            <option value="AI safety / security">AI safety / security</option>
            <option value="Consumer apps / features">Consumer apps / features</option>
            <option value="Image / video generation">Image / video generation</option>
            <option value="Business / IPO / funding">Business / IPO / funding</option>
            <option value="Prompting / tips / tutorials">Prompting / tips / tutorials</option>
            <option value="Crypto x AI">Crypto x AI</option>
            <option value="AI agents + payments (x402)">AI agents + payments (x402)</option>
            <option value="Decentralized training / open models">Decentralized training / open models</option>
            <option value="Verifiable / private AI (TEE, ZK)">Verifiable / private AI (TEE, ZK)</option>
            <option value="AI x crypto market / trading">AI x crypto market / trading</option>
            <option value="Exchanges / big crypto co. AI moves">Exchanges / big crypto co. AI moves</option>
            <option value="Agent tokens / launchpads">Agent tokens / launchpads</option>
            <option value="Bittensor / subnets">Bittensor / subnets</option>
            </optgroup>
          </select>

          <select
            aria-label="Sort posts"
            className="btn"
            value={sortBy}
            onChange={(e) => onChangeSort(e.target.value as SortOption)}
          >
            <option value="Best right now">Sort: Best to reply now</option>
            <option value="Latest">Sort: Latest</option>
            <option value="Viral chance">Sort: Viral chance</option>
            <option value="Fastest growing">Sort: Fastest growing</option>
            <option value="Relevance">Sort: Relevance</option>
          </select>

          <select
            aria-label="Posted within"
            className="btn"
            value={postedWithin}
            onChange={(e) => onChangePostedWithin(e.target.value as PostedWithin)}
            title="Hides unclaimed posts older than this. Posts you are working on always show."
          >
            <option value="6h">Posted: last 6 hours</option>
            <option value="24h">Posted: last 24 hours</option>
            <option value="48h">Posted: last 2 days</option>
            <option value="7d">Posted: last 7 days</option>
            <option value="all">Posted: any time</option>
          </select>

          <div className="toggle-wrap">
            <span>Show Statistics</span>
            <button
              type="button"
              role="switch"
              aria-checked={showStats}
              aria-label="Show Statistics"
              className={`switch-track ${showStats ? 'on' : ''}`}
              onClick={onToggleStats}
            >
              <span className="switch-thumb" />
            </button>
          </div>
        </div>

        <div className="toolbar-right" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="text"
            aria-label="Viral AI search tag"
            className="btn"
            style={{ width: 155, textAlign: 'left', fontWeight: 500, cursor: 'text' }}
            placeholder="Filter keyword..."
            value={searchTagQuery}
            onChange={(e) => onChangeSearchTagQuery(e.target.value)}
          />
          <button
            type="button"
            className="btn"
            title="Copy displayed X links + reply ideas for manual sharing"
            onClick={() => {
              const target = selectedRowIds.size > 0
                ? filteredPosts.filter((p) => selectedRowIds.has(p.id))
                : filteredPosts;
              if (target.length === 0) return;
              navigator.clipboard?.writeText(buildShareableText(target)).catch(() => {});
              onNotify?.(`Copied ${target.length} X links & reply ideas to clipboard`);
            }}
          >
            <Copy size={14} /> Copy Links
          </button>
          <button
            type="button"
            className="btn"
            title="Download displayed posts as CSV for Sheets/Excel"
            onClick={() => {
              const target = selectedRowIds.size > 0
                ? filteredPosts.filter((p) => selectedRowIds.has(p.id))
                : filteredPosts;
              if (target.length === 0) return;
              downloadPostsCsv(target);
              onNotify?.(`Exported ${target.length} X posts to CSV`);
            }}
          >
            <Download size={14} /> CSV
          </button>
          <button type="button" className="btn dark" onClick={onOpenAddModal}>
            <Plus size={14} /> Add Post Link
          </button>
        </div>
      </div>

      {/* Collapsible 4-Card KPI Row (Finexy Coral Featured + Uxerflow Stats) */}
      <div className={`stats-collapse ${showStats ? '' : 'hidden'}`}>
        <div className="stats-collapse-inner">
          <div className="kpi-grid">
            <div className="kpi-card coral-featured">
              <div className="kpi-label">
                <span>Viral Posts Collected</span>
                <ArrowUpRight size={15} />
              </div>
              <div className="kpi-num">{posts.length}</div>
              <div className="kpi-trend">
                <span className="trend-pill">+18%</span>
                <span>from keyword &amp; watchlist</span>
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-label">
                <span>Pending Approval</span>
                <ArrowUpRight size={15} />
              </div>
              <div className="kpi-num">{pendingCount}</div>
              <div className="kpi-trend">
                <span className="trend-pill">CTO / Approver</span>
                <span>mandatory review</span>
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-label">
                <span>Unclaimed / Active</span>
                <ArrowUpRight size={15} />
              </div>
              <div className="kpi-num">
                {newCount} / {inProgressCount}
              </div>
              <div className="kpi-trend">
                <span>New vs. 15m claimed locks</span>
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-label">
                <span>Replies Posted</span>
                <ArrowUpRight size={15} />
              </div>
              <div className="kpi-num">{repliedCount}</div>
              <div className="kpi-trend">
                <span className="trend-pill">Verified</span>
                <span>from @company_official</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Feed Shell */}
      <div className="feed-card-shell">
        <div className="feed-tabs-bar">
          <div className="tablist" role="tablist" aria-label="Post status tabs">
            {(
              [
                ['All', posts.length],
                ['Likely viral', likelyViralCount],
                ['Unclaimed', newCount],
                ['In progress', inProgressCount],
                ['Pending approval', pendingCount],
                ['Replied', repliedCount],
              ] as [StatusFilter, number][]
            ).map(([label, count]) => (
              <button
                key={label}
                type="button"
                role="tab"
                aria-selected={statusFilter === label}
                className="tab-btn"
                onClick={() => onChangeStatusFilter(label)}
              >
                <span>{label}</span>
                <span className="tab-badge">{count}</span>
              </button>
            ))}
          </div>

          <span style={{ fontSize: 12, color: 'var(--muted)' }}>
            Showing {filteredPosts.length} ranked posts
          </span>
        </div>

        {viewMode === 'table' ? (
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Ranked viral posts table">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 36 }}></th>
                  <th>Post</th>
                  <th>Topic</th>
                  <th title="How likely our reply is to be seen, from 0 to 100">Reply chance</th>
                  <th title="Engine's predicted chance this post goes viral">Viral</th>
                  <th>Engagement</th>
                  <th>Status</th>
                  <th>Assignee</th>
                  <th>Link</th>
                </tr>
              </thead>
              <tbody>
                {filteredPosts.map((post) => {
                  const isChecked = selectedRowIds.has(post.id);
                  const owner =
                    post.ownerId !== null ? teamMembers.find((m) => m.id === post.ownerId) || null : null;
                  return (
                    <tr
                      key={post.id}
                      className={isChecked ? 'checked-row' : ''}
                      onClick={() => onOpenPost(post.id)}
                    >
                      <td onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${post.authorName}`}
                          checked={isChecked}
                          onChange={() => onToggleRowCheck(post.id)}
                          style={{ accentColor: 'var(--coral)', width: 15, height: 15, cursor: 'pointer' }}
                        />
                      </td>
                      <td style={{ maxWidth: 360 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 13 }}>
                          <span>{post.authorName}</span>
                          <span style={{ fontWeight: 500, fontSize: 11.5, color: 'var(--muted)' }} title={postedLabel(post)}>
                            · {timeAgoLabel(post)}
                          </span>
                          {post.source === 'Watchlist' && (
                            <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--coral)' }}>
                              ★ Watchlist
                            </span>
                          )}
                        </div>
                        <div
                          style={{
                            fontSize: 12,
                            color: 'var(--ink-secondary)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {post.text}
                        </div>
                        {Boolean(post.media?.length) && <small className="pm-note"><ImageIcon size={12} aria-hidden="true" /> {post.media!.some((m) => m.type !== 'photo') ? 'Video' : post.media!.length > 1 ? `${post.media!.length} pictures` : 'Picture'}</small>}
                      </td>
                      <td>
                        <span
                          className="cat-pill"
                          style={{
                            background: 'rgba(255, 90, 38, 0.12)',
                            color: 'var(--coral)',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {post.subtopic || post.categories[0] || 'AI'}
                        </span>
                      </td>
                      <td>{chanceOf(replyChances, post) ? <ReplyBadge chance={chanceOf(replyChances, post)} /> : <span style={{ fontSize: 12, color: 'var(--muted)' }}>—</span>}</td>
                      <td>
                        <ViralChance post={post} threshold={viralThreshold} />
                      </td>
                      <td style={{ fontSize: 12, color: 'var(--ink-secondary)', whiteSpace: 'nowrap' }}>
                        {formatCompactNumber(post.likes)} ♥ ·{' '}
                        {formatCompactNumber(post.views)} views
                      </td>
                      <td>
                        <span className={`status-pill ${statusPillClass(post.status)}`}>
                          {post.status}
                        </span>
                      </td>
                      <td
                        style={{ fontSize: 12 }}
                        onClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                      >
                        <div className="assignee-dropdown-wrap">
                          <button
                            type="button"
                            className="assignee-dropdown-btn"
                            aria-expanded={openDropdownId === post.id}
                            onClick={() =>
                              setOpenDropdownId((prev) => (prev === post.id ? null : post.id))
                            }
                          >
                            {owner ? (
                              <>
                                <span
                                  className="actor-avatar"
                                  style={{ width: 18, height: 18, fontSize: 9, background: owner.avatarColor }}
                                >
                                  {owner.initials}
                                </span>
                                <span>{owner.name}</span>
                              </>
                            ) : (
                              <span>Unclaimed</span>
                            )}
                            <ChevronDown size={12} />
                          </button>

                          {openDropdownId === post.id && (
                            <div className="assignee-dropdown-menu" role="region" aria-label="Tweet assignee details">
                              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', marginBottom: 6 }}>
                                CHOSEN BY
                              </div>
                              {owner ? (
                                <div className="assignee-menu-row" style={{ background: 'var(--surface-subtle)' }}>
                                  <span
                                    className="actor-avatar"
                                    style={{ width: 26, height: 26, fontSize: 10, background: owner.avatarColor }}
                                  >
                                    {owner.initials}
                                  </span>
                                  <div>
                                    <div style={{ fontWeight: 700 }}>{owner.name}</div>
                                    <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                                      {owner.roleTitle} · {post.status}
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                <div style={{ fontSize: 12, color: 'var(--muted)', padding: '2px 0 6px' }}>
                                  Nobody has chosen this tweet yet.
                                </div>
                              )}
                              {post.approverId !== undefined && (
                                <div style={{ fontSize: 11.5, color: 'var(--green)', paddingTop: 6, fontWeight: 600 }}>
                                  Approved by {teamMembers.find((m) => m.id === post.approverId)?.name}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <a
                            href={post.tweetUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="btn"
                            style={{ padding: '4px 9px', fontSize: 11.5, textDecoration: 'none' }}
                          >
                            𝕏 <ExternalLink size={11} />
                          </a>
                          {post.proofUrl && (
                            <a
                              href={post.proofUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="btn dark"
                              style={{ padding: '4px 9px', fontSize: 11.5, textDecoration: 'none' }}
                            >
                              Posted <ArrowUpRight size={11} />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="cards-grid">
            {filteredPosts.map((post) => {
              const owner = post.ownerId !== null ? teamMembers.find((m) => m.id === post.ownerId) || null : null;
              return (
                <article
                  key={post.id}
                  className={`x-card ${activePostId === post.id ? 'selected' : ''}`}
                  onClick={() => onOpenPost(post.id)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {post.status === 'New' && <ReplyBadge chance={chanceOf(replyChances, post)} />}
                      {post.categories.map((c) => (
                        <span key={c} className="cat-pill">
                          {c}
                        </span>
                      ))}
                    </div>
                    <span className={`status-pill ${statusPillClass(post.status)}`}>
                      {post.status}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 8 }}>
                    <div
                      className="actor-avatar"
                      style={{
                        background:
                          post.avatarTone === 'coral'
                            ? 'var(--coral)'
                            : post.avatarTone === 'emerald'
                              ? '#0f766e'
                              : post.avatarTone === 'indigo'
                                ? '#4f46e5'
                                : '#14161a',
                      }}
                    >
                      {post.initials}
                    </div>
                    <div>
                      <div style={{ fontWeight: 700 }}>{post.authorName}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--muted)' }} title={postedLabel(post)}>
                        {post.handle} · {timeAgoLabel(post)}
                      </div>
                    </div>
                    <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
                      {(post.priority === 'High' || post.source === 'Watchlist') && (
                        <span
                          className="status-pill new"
                          style={{ fontSize: 10, padding: '2px 7px', marginBottom: 3, display: 'inline-block' }}
                        >
                          HIGH PRIORITY
                        </span>
                      )}
                    </div>
                  </div>

                  <p style={{ margin: '0 0 12px', fontSize: 13 }}>{post.text}</p>
                  <PostMedia post={post} preview />

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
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
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      {post.proofUrl && (
                        <a
                          href={post.proofUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          style={{ color: 'var(--coral)', fontWeight: 700, textDecoration: 'none' }}
                        >
                          Posted ↗
                        </a>
                      )}
                      {savedIds.has(post.id) && <Bookmark size={12} fill="currentColor" />}
                      {owner ? owner.name : 'Unclaimed'}
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating Bulk Action Bar (Uxerflow microinteraction) */}
      {selectedRowIds.size > 0 && (
        <div className="floating-bulk-bar" role="region" aria-label="Bulk actions">
          <strong style={{ fontSize: 12.5 }}>{selectedRowIds.size} Selected</strong>
          <button type="button" className="btn coral" style={{ padding: '6px 12px' }} onClick={onBulkClaim}>
            Claim Selected
          </button>
          <button type="button" className="btn" style={{ padding: '6px 12px' }} onClick={onBulkBookmark}>
            <Bookmark size={13} /> Save
          </button>
          <button
            type="button"
            className="btn"
            style={{ padding: 6, border: 0 }}
            aria-label="Clear selection"
            onClick={onClearChecked}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </>
  );
};

/** Predicted viral chance with the reasons as a tooltip, and the real outcome once known. */
const ViralChance: React.FC<{ post: TweetPost; threshold: number }> = ({ post, threshold }) => {
  const agentBadge = (post.agentPriority ?? 0) >= 2 ? (
    <span className="status-pill pending" title={post.agentWhy} style={{ fontSize: 10, padding: '2px 6px', marginLeft: 4 }}>
      Agent: {post.agentPriority === 3 ? 'Urgent' : 'High'}
    </span>
  ) : null;
  if (post.viralChance === null || post.viralChance === undefined) {
    return <span style={{ fontSize: 12, color: 'var(--muted)' }}>—{agentBadge}</span>;
  }
  const pct = Math.round(post.viralChance * 100);
  const hot = post.viralChance >= threshold;
  const why = (post.scoreReasons || []).map((r) => `${r.impact > 0 ? '▲' : '▼'} ${r.label}`).join(' · ');
  return (
    <div title={why || undefined}>
      <span style={{ fontSize: 12.5, fontWeight: 750, whiteSpace: 'nowrap', color: hot ? 'var(--coral)' : 'var(--ink-secondary)', display: 'block' }}>
        {hot ? '🔥 ' : ''}
        {pct}%
        {agentBadge}
      </span>
      {post.isViral !== null && post.isViral !== undefined ? (
        <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>{post.isViral ? 'Went viral' : 'Did not go viral'}</span>
      ) : (
        post.starred && <span style={{ fontSize: 10.5, color: 'var(--coral)' }}>★ Starred</span>
      )}
    </div>
  );
};
