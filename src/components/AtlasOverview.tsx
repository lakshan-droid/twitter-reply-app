import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  Eye,
  Heart,
  Lock,
  MessageCircle,
  Plus,
  Repeat2,
  Send,
  Sparkles,
} from 'lucide-react';
import {
  AdminSettings,
  ConnectedAccount,
  NavPage,
  TeamMember,
  TweetPost,
} from '../types';
import {
  containsUrl,
  findSimilarReply,
  formatCompactNumber,
  formatCountdown,
} from '../utils/replyHelpers';
import { DotMatrixNumber } from './DotMatrixNumber';

interface AtlasOverviewProps {
  posts: TweetPost[];
  actor: TeamMember;
  teamMembers: TeamMember[];
  accounts: ConnectedAccount[];
  adminSettings: AdminSettings;
  nowMs: number;
  onNavigate: (page: NavPage) => void;
  onOpenCommandPalette: () => void;
  onOpenAddModal: () => void;
  onClaim: (id: number) => void;
  onRelease: (id: number) => void;
  onSubmitForApproval: (id: number, text: string, account: string) => void;
  onApproveAndPost: (id: number, text: string) => void;
}

export const AtlasOverview: React.FC<AtlasOverviewProps> = ({
  posts,
  actor,
  teamMembers,
  accounts,
  adminSettings,
  nowMs,
  onNavigate,
  onOpenCommandPalette,
  onOpenAddModal,
  onClaim,
  onRelease,
  onSubmitForApproval,
  onApproveAndPost,
}) => {
  const [selectedId, setSelectedId] = useState<number>(posts[0]?.id ?? 1);
  const [openDropdownId, setOpenDropdownId] = useState<number | null>(null);
  const [commentType, setCommentType] = useState<string>('insight');
  const [drafts, setDrafts] = useState<Record<number, { text: string; account: string }>>({});

  const COMMENT_TYPES = [
    { id: 'insight', label: 'Technical Insight', starter: 'In production, we saw the biggest win by pairing this with ' },
    { id: 'question', label: 'Ask Question', starter: 'Curious how you are handling edge cases here—are you seeing ' },
    { id: 'expand', label: 'Agree & Expand', starter: 'Spot on. Another piece that makes a huge difference is ' },
    { id: 'data', label: 'Benchmark / Data', starter: 'Our benchmarks showed a ~40% latency drop when ' },
  ];

  const pendingPosts = posts.filter((p) => p.status === 'Pending approval');
  const topPending = pendingPosts[0] || null;
  const repliedCount = posts.filter((p) => p.status === 'Replied').length;
  const unclaimedCount = posts.filter((p) => p.status === 'New').length;

  const selectedPost = posts.find((p) => p.id === selectedId) || posts[0] || null;
  const currentDraft = selectedPost
    ? drafts[selectedPost.id] || {
        text: selectedPost.draftText || '',
        account: selectedPost.replyAccount || '@company_official',
      }
    : { text: '', account: '@company_official' };

  const authorizedAccounts = accounts.filter(
    (a) => a.connected && a.authorizedUserIds.includes(actor.id)
  );
  const canApproveTop =
    topPending &&
    (actor.role === 'Approver' || actor.role === 'Admin') &&
    topPending.ownerId !== actor.id;

  const updateDraft = (postId: number, patch: Partial<{ text: string; account: string }>) => {
    const base = drafts[postId] || {
      text: posts.find((p) => p.id === postId)?.draftText || '',
      account: posts.find((p) => p.id === postId)?.replyAccount || '@company_official',
    };
    setDrafts((prev) => ({ ...prev, [postId]: { ...base, ...patch } }));
  };

  const similarPost = selectedPost
    ? findSimilarReply(selectedPost, currentDraft.text, posts)
    : null;
  const hasUrl = containsUrl(currentDraft.text);
  const owner = selectedPost?.ownerId !== null && selectedPost?.ownerId !== undefined
    ? teamMembers[selectedPost.ownerId]
    : null;
  const mine = selectedPost?.ownerId === actor.id;
  const lockedByOther =
    selectedPost?.status === 'Claimed' && selectedPost.ownerId !== null && !mine;
  const canApproveSelected =
    selectedPost &&
    (actor.role === 'Approver' || actor.role === 'Admin') &&
    selectedPost.ownerId !== actor.id;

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
            {unclaimedCount} new viral threads need a reply today. {repliedCount} posted from{' '}
            <strong>@company_official</strong>, and {pendingPosts.length} waiting for approval.
          </p>

          <div className="atlas-brief-foot">
            <button
              type="button"
              className="btn dark"
              style={{ borderRadius: 999, padding: '6px 13px', fontSize: 12 }}
              onClick={onOpenAddModal}
            >
              <Plus size={13} /> Add Tweet Link
            </button>
            <button
              type="button"
              className="atlas-link-btn"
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
                  Reply to {topPending.handle} · {topPending.score}/100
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
                  onClick={() => setSelectedId(topPending.id)}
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
          onClick={() => onNavigate('Feed')}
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

      {/* PREVIOUS STYLE TWITTER LINK LISTING + REPLY COMPOSER */}
      <div className="atlas-row-3" style={{ gridTemplateColumns: '1.1fr 1fr', alignItems: 'start' }}>
        {/* Left: Listed Twitter/X Links */}
        <section className="atlas-card" style={{ padding: 16 }} aria-label="Trending tweet links">
          <div className="atlas-card-head" style={{ marginBottom: 12 }}>
            <div>
              <div style={{ fontWeight: 750, fontSize: 15 }}>Trending Tweet Links ({posts.length})</div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                Click any tweet to inspect, open on X, or draft a company reply
              </div>
            </div>
            <button
              type="button"
              className="atlas-pill-btn"
              onClick={() => onNavigate('Feed')}
            >
              Table view
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {posts.map((post) => {
              const postOwner = post.ownerId !== null ? teamMembers[post.ownerId] : null;
              const isSelected = selectedPost?.id === post.id;
              return (
                <article
                  key={post.id}
                  className={`x-card ${isSelected ? 'selected' : ''}`}
                  style={{ padding: '13px 15px' }}
                  onClick={() => setSelectedId(post.id)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8 }}>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {post.categories.map((c) => (
                        <span key={c} className="cat-pill">{c}</span>
                      ))}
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
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--coral)', whiteSpace: 'nowrap' }}>
                      {post.score}/100 · ▲ {post.momentum}/m
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 8 }}>
                    <div className="actor-avatar" style={{ background: '#14161a' }}>
                      {post.initials}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>{post.authorName}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                        {post.handle} · {post.timeAgo}
                      </div>
                    </div>
                    <a
                      href={post.tweetUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn"
                      style={{ marginLeft: 'auto', padding: '4px 9px', fontSize: 11.5, textDecoration: 'none' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      𝕏 Link <ExternalLink size={11} />
                    </a>
                  </div>

                  <p style={{ margin: '0 0 10px', fontSize: 13, lineHeight: 1.5 }}>{post.text}</p>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, color: 'var(--muted)', borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                    <div style={{ display: 'flex', gap: 12 }}>
                      <span><MessageCircle size={12} style={{ verticalAlign: '-2px' }} /> {post.replies}</span>
                      <span><Repeat2 size={12} style={{ verticalAlign: '-2px' }} /> {post.reposts}</span>
                      <span><Heart size={12} style={{ verticalAlign: '-2px' }} /> {formatCompactNumber(post.likes)}</span>
                      <span><Eye size={12} style={{ verticalAlign: '-2px' }} /> {formatCompactNumber(post.views)}</span>
                    </div>
                    <div
                      className="assignee-dropdown-wrap"
                      onClick={(e) => e.stopPropagation()}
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
                              Approved by {teamMembers[post.approverId]?.name}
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
                                setSelectedId(post.id);
                                setOpenDropdownId(null);
                              }}
                            >
                              Open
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
        </section>

        {/* Right: Selected Tweet Detail & Reply Composer */}
        <section
          className="atlas-card"
          style={{ position: 'sticky', top: 18, padding: 18 }}
          aria-label="Selected tweet composer"
        >
          {selectedPost ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontWeight: 750, fontSize: 15 }}>
                    Reply to {selectedPost.authorName}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {selectedPost.handle} · {selectedPost.timestampLabel}
                  </div>
                </div>
                <a
                  href={selectedPost.tweetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn"
                  style={{ padding: '5px 10px', fontSize: 12, textDecoration: 'none' }}
                >
                  Open on X <ExternalLink size={12} />
                </a>
              </div>

              <div style={{ background: 'var(--surface-subtle)', border: '1px solid var(--line)', borderRadius: 12, padding: 12, fontSize: 13 }}>
                {selectedPost.text}
              </div>

              <div style={{ background: 'var(--coral-soft)', border: '1px solid #ffd5c8', borderRadius: 12, padding: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#b9380f', marginBottom: 4 }}>
                  <Sparkles size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  AI Brand-Voice Suggestions
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginBottom: 8 }}>
                  {selectedPost.why}
                </div>
                {selectedPost.status !== 'Replied' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {selectedPost.aiSuggestions.map((s, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="ai-chip"
                        onClick={() => updateDraft(selectedPost.id, { text: s })}
                      >
                        + Use suggestion {idx + 1}: &ldquo;{s}&rdquo;
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {selectedPost.status === 'Replied' ? (
                <div style={{ background: 'var(--green-soft)', border: '1px solid #bbf7d0', borderRadius: 12, padding: 12 }}>
                  <div style={{ fontWeight: 700, color: 'var(--green)', fontSize: 12.5, marginBottom: 4 }}>
                    ✓ Posted via {selectedPost.replyAccount} ({selectedPost.lane})
                  </div>
                  <p style={{ margin: '0 0 6px', fontSize: 13 }}>{selectedPost.draftText}</p>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                    Drafted by {owner?.name} · {selectedPost.doneTime}
                  </div>
                </div>
              ) : selectedPost.status === 'Pending approval' ? (
                <div style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 12 }}>
                  <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 6 }}>
                    Pending Approver Review (by {owner?.name})
                  </div>
                  <p style={{ background: 'var(--surface-subtle)', padding: 10, borderRadius: 8, fontSize: 13, margin: '0 0 10px' }}>
                    {selectedPost.draftText}
                  </p>
                  {canApproveSelected ? (
                    <button
                      type="button"
                      className="btn coral"
                      disabled={adminSettings.pauseAllPosting}
                      onClick={() => onApproveAndPost(selectedPost.id, selectedPost.draftText || '')}
                    >
                      <Send size={13} /> Approve &amp; Post
                    </button>
                  ) : (
                    <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                      Waiting for another Approver (CTO / Founder) to approve.
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <strong style={{ fontSize: 12.5 }}>Draft as {actor.name}</strong>
                    {selectedPost.status === 'New' ? (
                      <button type="button" className="btn" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => onClaim(selectedPost.id)}>
                        Claim 15m
                      </button>
                    ) : mine ? (
                      <button type="button" className="btn" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => onRelease(selectedPost.id)}>
                        Release
                      </button>
                    ) : null}
                  </div>

                  <div className="comment-type-bar" role="group" aria-label="Comment type options">
                    {COMMENT_TYPES.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className={`comment-type-pill ${commentType === t.id ? 'active' : ''}`}
                        disabled={lockedByOther}
                        onClick={() => {
                          setCommentType(t.id);
                          if (!currentDraft.text.trim()) {
                            updateDraft(selectedPost.id, { text: t.starter });
                          }
                        }}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  <select
                    aria-label="Company X account"
                    className="btn"
                    style={{ width: '100%', marginBottom: 8 }}
                    disabled={lockedByOther}
                    value={currentDraft.account}
                    onChange={(e) => updateDraft(selectedPost.id, { account: e.target.value })}
                  >
                    {authorizedAccounts.map((acc) => (
                      <option key={acc.id} value={acc.name}>
                        {acc.name} ({acc.repliesToday}/{acc.dailyCap} today)
                      </option>
                    ))}
                  </select>

                  <textarea
                    className="reply-textarea"
                    maxLength={280}
                    disabled={lockedByOther}
                    placeholder="Write a helpful reply in our brand voice..."
                    value={currentDraft.text}
                    onChange={(e) => updateDraft(selectedPost.id, { text: e.target.value })}
                  />

                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--muted)', marginTop: 6 }}>
                    <span>
                      {lockedByOther ? (
                        <><Lock size={11} style={{ verticalAlign: '-1px' }} /> Locked by {owner?.name}</>
                      ) : selectedPost.status === 'Claimed' ? (
                        <><Clock size={11} style={{ verticalAlign: '-1px' }} /> Lock: {formatCountdown(selectedPost.lockUntil - nowMs)}</>
                      ) : (
                        'Requires approval before posting'
                      )}
                    </span>
                    <span>{currentDraft.text.length}/280</span>
                  </div>

                  {currentDraft.text.trim() && (
                    <div style={{ marginTop: 6, fontSize: 12 }}>
                      {similarPost ? (
                        <div style={{ color: 'var(--red)', display: 'flex', gap: 5, alignItems: 'center' }}>
                          <AlertTriangle size={13} /> Too similar to reply on #{similarPost.id}
                        </div>
                      ) : (
                        <div style={{ color: 'var(--green)', display: 'flex', gap: 5, alignItems: 'center' }}>
                          <CheckCircle2 size={13} /> Original phrasing verified
                        </div>
                      )}
                      {hasUrl && (
                        <div style={{ color: 'var(--amber)', display: 'flex', gap: 5, alignItems: 'center', marginTop: 4 }}>
                          <AlertTriangle size={13} /> Link warning: $0.20 API rate instead of $0.015
                        </div>
                      )}
                    </div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                    <button
                      type="button"
                      className="btn coral"
                      disabled={lockedByOther || !currentDraft.text.trim() || !!similarPost || adminSettings.pauseAllPosting}
                      onClick={() => onSubmitForApproval(selectedPost.id, currentDraft.text, currentDraft.account)}
                    >
                      <Send size={13} /> Submit for Approval
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
};
