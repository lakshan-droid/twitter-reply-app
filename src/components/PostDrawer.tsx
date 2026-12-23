import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  Lock,
  RefreshCw,
  Trash2,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { ActivityList } from './ActivityView';
import { SuggestionPanel } from './TeamFeedView';
import { platformInfo } from './FeedParts';
import { AiStatus, isOnX, teamFeed, workKey } from '../utils/engineClient';
import { postedLabel, timeAgoLabel } from '../utils/postTime';
import {
  AdminSettings,
  ConnectedAccount,
  TeamMember,
  TweetPost,
} from '../types';
import {
  containsUrl,
  findSimilarReply,
  formatCompactNumber,
  formatCountdown,
} from '../utils/replyHelpers';

const COMMENT_TYPES = [
  {
    id: 'insight',
    label: 'Technical Insight',
    starter: 'In production, we saw the biggest win by pairing this with ',
  },
  {
    id: 'question',
    label: 'Ask Question',
    starter: 'Curious how you are handling edge cases here—are you seeing ',
  },
  {
    id: 'expand',
    label: 'Agree & Expand',
    starter: 'Spot on. Another piece that makes a huge difference is ',
  },
  {
    id: 'data',
    label: 'Benchmark / Data',
    starter: 'Our benchmarks showed a ~40% latency drop when ',
  },
  {
    id: 'followup',
    label: 'Follow-up Reply',
    starter: 'Adding a quick follow-up to our earlier note: ',
  },
] as const;

interface PostDrawerProps {
  post: TweetPost | null;
  allPosts: TweetPost[];
  actor: TeamMember;
  teamMembers: TeamMember[];
  accounts: ConnectedAccount[];
  adminSettings: AdminSettings;
  draftText: string;
  selectedAccount: string;
  nowMs: number;
  onClose: () => void;
  onChangeDraftText: (text: string) => void;
  onChangeAccount: (acc: string) => void;
  onClaim: (id: number) => void;
  onRelease: (id: number) => void;
  /** Admins: take the post out of everyone's feed (it can be restored). */
  onRemove: (id: number) => void;
  onSubmitForApproval: (id: number, text?: string) => void;
  onApproveAndPost: (id: number, finalText: string, selectedAccount?: string) => void;
  onRejectDraft: (id: number, reason: string) => void;
  /** For sites the app cannot post to: the approved reply is live at this link. */
  onMarkPosted: (id: number, url: string) => void;
  onNotify: (message: string) => void;
  /** Claude reply suggestions (engine) */
  ai?: AiStatus | null;
  generatingSuggestions?: boolean;
  onGenerateSuggestions?: (id: number) => void;
}

export const PostDrawer: React.FC<PostDrawerProps> = ({
  post,
  allPosts,
  actor,
  teamMembers,
  accounts,
  adminSettings,
  draftText,
  selectedAccount,
  nowMs,
  onClose,
  onChangeDraftText,
  onChangeAccount,
  onClaim,
  onRelease,
  onRemove,
  onSubmitForApproval,
  onApproveAndPost,
  onRejectDraft,
  onMarkPosted,
  onNotify,
  ai = null,
  generatingSuggestions = false,
  onGenerateSuggestions,
}) => {
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [commentType, setCommentType] = useState<string>('insight');
  const [followupText, setFollowupText] = useState('');
  const [liveUrl, setLiveUrl] = useState('');

  useEffect(() => {
    if (!post) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [post, onClose]);

  if (!post) return null;

  const owner = post.ownerId !== null ? teamMembers.find((m) => m.id === post.ownerId) || null : null;
  const mine = post.ownerId === actor.id;
  const lockedByOther =
    post.status === 'Claimed' && post.ownerId !== null && !mine;
  const canApprove = actor.role === 'Admin';
  const onX = isOnX(post);
  const site = platformInfo(post.platform || (onX ? 'x' : 'web')).name;
  const maxLength = onX ? 280 : 1000;

  const currentText =
    post.status === 'Pending approval' ? post.draftText || draftText : draftText;
  const similarPost = findSimilarReply(post, currentText, allPosts);
  const hasUrl = containsUrl(currentText);

  const handleSelectCommentType = (
    typeId: string,
    starter: string,
    isFollowup = false
  ) => {
    setCommentType(typeId);
    if (isFollowup) {
      if (!followupText.trim()) setFollowupText(starter);
    } else if (!draftText.trim() || COMMENT_TYPES.some((t) => draftText === t.starter)) {
      onChangeDraftText(starter);
    }
  };

  return (
    <div
      className="drawer-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="drawer-panel" role="dialog" aria-label="Post details and reply composer">
        <div className="drawer-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <strong>Post #{post.id}</strong>
            <span className="status-pill pending">{post.status}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <a
              href={post.tweetUrl}
              target="_blank"
              rel="noreferrer"
              className="btn"
              style={{ padding: '5px 10px', fontSize: 12, textDecoration: 'none' }}
            >
              Open on {site} <ExternalLink size={12} />
            </a>
            {canApprove && (
              <button type="button" className="btn" style={{ padding: 6 }} onClick={() => onRemove(post.id)} aria-label="Remove from feed" title="Remove from feed for everyone">
                <Trash2 size={14} />
              </button>
            )}
            <button
              type="button"
              className="btn"
              style={{ padding: 6 }}
              onClick={onClose}
              aria-label="Close drawer"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="drawer-body">
          {/* Native X Post Preview */}
          <div
            style={{
              border: '1px solid var(--line)',
              borderRadius: 14,
              padding: 14,
              background: 'var(--surface-subtle)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
              <div className="actor-avatar" style={{ background: onX ? 'var(--dark)' : platformInfo(post.platform).color }}>
                {onX ? post.initials : platformInfo(post.platform).mark}
              </div>
              <div>
                <div style={{ fontWeight: 700 }}>{post.authorName}</div>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                  {post.handle} · {postedLabel(post) || post.timestampLabel} · {timeAgoLabel(post)}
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
                {onX && <div style={{ fontSize: 11, color: 'var(--coral)', fontWeight: 600 }}>
                  ▲ {post.momentum}/min
                </div>}
              </div>
            </div>
            <p style={{ margin: '0 0 10px', fontSize: 13.5, lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {post.text}
            </p>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              {formatCompactNumber(post.likes)} Likes ·{' '}
              {onX ? `${formatCompactNumber(post.reposts)} Reposts · ${formatCompactNumber(post.views)} Views` : `${formatCompactNumber(post.replies)} Comments`}
            </div>
          </div>

          {/* Why it's viral + AI Brand Voice Suggestions (X posts only) */}
          {onX && <div
            style={{
              border: '1px solid #ffd5c8',
              background: 'var(--coral-soft)',
              borderRadius: 12,
              padding: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#b9380f', flex: 1 }}>
                <Sparkles size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                Reply suggestions from Claude (brand voice)
              </div>
              {onGenerateSuggestions && ai && ai.configured && (
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '3px 9px', fontSize: 11.5 }}
                  onClick={() => onGenerateSuggestions(post.id)}
                  disabled={generatingSuggestions || post.aiStatus === 'working'}
                  title={`Write 3 new replies (${ai.usage.generations}/${ai.usage.limit} API calls used today; 2 per set)`}
                >
                  <RefreshCw size={11} className={generatingSuggestions || post.aiStatus === 'working' ? 'spin-icon' : ''} />
                  {generatingSuggestions || post.aiStatus === 'working'
                    ? 'Writing…'
                    : post.aiSuggestions.length
                      ? 'New suggestions'
                      : 'Write suggestions'}
                </button>
              )}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginBottom: 8 }}>
              {post.why}
            </div>
            {post.viralChance !== null && post.viralChance !== undefined && (
              <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginBottom: 8 }}>
                <strong>Viral chance {Math.round(post.viralChance * 100)}%:</strong>{' '}
                {(post.scoreReasons || [])
                  .filter((r) => r.impact > 0)
                  .map((r) => r.label)
                  .join(' · ') || 'no strong signals yet'}
                {post.isViral !== null && post.isViral !== undefined && (
                  <> · <strong>{post.isViral ? 'Went viral' : 'Did not go viral'}</strong></>
                )}
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {(post.aiSuggestions.length === 0 || (ai && !ai.configured)) && (
                <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                  {!ai
                    ? 'Connecting to the engine…'
                    : !ai.configured
                      ? "Add ANTHROPIC_API_KEY to the server's environment"
                      : generatingSuggestions || post.aiStatus === 'working'
                        ? 'Claude is drafting five replies and choosing the best three…'
                        : post.aiStatus === 'error'
                          ? `Could not write suggestions: ${post.aiError || 'unknown error'}`
                          : 'No suggestions yet.'}
                </div>
              )}
              {post.aiSuggestions.map((s, idx) => (
                <button
                  key={`${post.aiGeneratedAt || ''}-${idx}`}
                  type="button"
                  className="ai-chip"
                  onClick={() =>
                    post.status === 'Replied'
                      ? setFollowupText(s)
                      : onChangeDraftText(s)
                  }
                >
                  + Use {post.aiStyles?.[idx] ? post.aiStyles[idx].toLowerCase() : `suggestion ${idx + 1}`}: &ldquo;{s}&rdquo;
                  <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--muted)' }}>{s.length}/280</span>
                </button>
              ))}
              {post.aiGeneratedAt && (
                <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                  Written by {post.aiModel || 'Claude'} · {new Date(post.aiGeneratedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · always read before posting
                </span>
              )}
            </div>
          </div>}

          {/* Status-based Action Area */}
          {!onX && post.status === 'Claimed' && post.handoffAt ? (
            <div style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 14 }}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>Approved. Now post it on {site}{selectedAccount && ` as ${selectedAccount}`}.</div>
              <p style={{ background: 'var(--surface-subtle)', padding: 10, borderRadius: 8, fontSize: 13, margin: '0 0 12px', whiteSpace: 'pre-wrap' }}>{post.draftText}</p>
              <button type="button" className="btn dark" onClick={() => {
                navigator.clipboard?.writeText(post.draftText || '').then(() => onNotify('Reply copied'), () => onNotify('Could not copy. Select the text and copy it.'));
                window.open(post.tweetUrl, '_blank', 'noopener,noreferrer');
              }}>Copy and open {site} <ExternalLink size={13} /></button>
              {(mine || canApprove) && (
                <form style={{ display: 'flex', gap: 8, marginTop: 14 }} onSubmit={(e) => { e.preventDefault(); onMarkPosted(post.id, liveUrl); setLiveUrl(''); }}>
                  <input className="reply-textarea" style={{ minHeight: 0, flex: 1 }} type="url" required placeholder="Link to your live reply" aria-label="Link to your live reply" value={liveUrl} onChange={(e) => setLiveUrl(e.target.value)} />
                  <button type="submit" className="btn coral">Mark as posted</button>
                </form>
              )}
            </div>
          ) : post.status === 'Replied' ? (
            <>
              <div
                style={{
                  border: '1px solid #bbf7d0',
                  background: 'var(--green-soft)',
                  borderRadius: 12,
                  padding: 14,
                }}
              >
                <div style={{ fontWeight: 700, color: 'var(--green)', marginBottom: 6 }}>
                  ✓ {onX ? `Posted via ${post.replyAccount} (${post.lane})` : `Posted on ${site}${selectedAccount ? ` as ${selectedAccount}` : ''}`}
                </div>
                <p style={{ margin: '0 0 8px', fontSize: 13 }}>{post.draftText}</p>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  Drafted by <strong>{owner?.name || post.ownerName}</strong> · Approved by{' '}
                  <strong>{teamMembers.find((m) => m.id === (post.approverId ?? 0))?.name}</strong> · {post.doneTime}
                </div>
                {post.proofUrl && (
                  <a
                    href={post.proofUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 8, fontSize: 12, fontWeight: 700, color: 'var(--green)' }}
                  >
                    View live reply on {site} <ArrowUpRight size={13} />
                  </a>
                )}
              </div>

              {/* Comment Type Options & Follow-up Composer even on Replied posts */}
              {onX && <div
                style={{
                  border: '1px solid var(--line)',
                  borderRadius: 12,
                  padding: 14,
                }}
              >
                <strong style={{ fontSize: 13, display: 'block', marginBottom: 8 }}>
                  Comment Type Options (Follow-up)
                </strong>
                <div className="comment-type-bar" role="group" aria-label="Comment type options">
                  {COMMENT_TYPES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`comment-type-pill ${commentType === t.id ? 'active' : ''}`}
                      onClick={() => handleSelectCommentType(t.id, t.starter, true)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <textarea
                  className="reply-textarea"
                  maxLength={280}
                  placeholder="Write a follow-up comment in this style..."
                  value={followupText}
                  onChange={(e) => setFollowupText(e.target.value)}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
                  <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                    {followupText.length}/280
                  </span>
                  <button
                    type="button"
                    className="btn coral"
                    disabled={!followupText.trim() || adminSettings.pauseAllPosting}
                    onClick={() => {
                      onSubmitForApproval(post.id, followupText);
                      setFollowupText('');
                    }}
                  >
                    <Send size={13} /> Queue Follow-up
                  </button>
                </div>
              </div>}
            </>
          ) : post.status === 'Pending approval' ? (
            <div
              style={{
                border: '1px solid var(--line)',
                borderRadius: 12,
                padding: 14,
              }}
            >
              <div style={{ fontWeight: 700, marginBottom: 6 }}>
                Pending Admin Review (Drafted by {owner?.name || post.ownerName}{selectedAccount && ` · From: ${selectedAccount}`})
              </div>
              <p
                style={{
                  background: 'var(--surface-subtle)',
                  padding: 10,
                  borderRadius: 8,
                  fontSize: 13,
                  margin: '0 0 12px',
                }}
              >
                {post.draftText}
              </p>

              {canApprove ? (
                <>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    {accounts.length > 0 && <select
                      aria-label="Account to post from"
                      className="btn"
                      value={selectedAccount}
                      onChange={(e) => onChangeAccount(e.target.value)}
                    >
                      {accounts.map((a) => (
                        <option key={a.id} value={a.name}>
                          Post as {a.name}{a.department && ` (${a.department})`}
                        </option>
                      ))}
                    </select>}
                    <button
                      type="button"
                      className="btn coral"
                      disabled={adminSettings.pauseAllPosting}
                      onClick={() => onApproveAndPost(post.id, post.draftText || '', selectedAccount)}
                    >
                      <Send size={13} /> {onX ? `Approve & Post as ${selectedAccount}` : `Approve, copy and open ${site}${selectedAccount ? ` as ${selectedAccount}` : ''}`}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setShowRejectBox((v) => !v)}
                    >
                      Reject with reason
                    </button>
                  </div>
                  {showRejectBox && (
                    <div style={{ marginTop: 10 }}>
                      <input
                        className="reply-textarea"
                        style={{ minHeight: 40 }}
                        placeholder="Reason for rejection..."
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn dark"
                        style={{ marginTop: 8 }}
                        onClick={() => {
                          onRejectDraft(post.id, rejectReason || 'Needs revision');
                          setRejectReason('');
                          setShowRejectBox(false);
                        }}
                      >
                        Confirm Rejection
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                  {post.ownerId === actor.id
                    ? 'Security rule: You cannot approve your own draft. Switch to CTO / Approver to review.'
                    : 'Waiting for an Approver (CTO / Founder) to review and publish.'}
                </div>
              )}
            </div>
          ) : (
            <div
              style={{
                border: '1px solid var(--line)',
                borderRadius: 12,
                padding: 14,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <strong style={{ fontSize: 13 }}>Reply Composer &amp; Comment Type</strong>
                {post.status === 'New' ? (
                  <button type="button" className="btn" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => onClaim(post.id)}>
                    Claim (15m lock)
                  </button>
                ) : mine || canApprove ? (
                  <button type="button" className="btn" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => onRelease(post.id)}>
                    {mine ? 'Release lock' : `Release ${owner?.name || post.ownerName || 'this'}'s lock`}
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
                    onClick={() => handleSelectCommentType(t.id, t.starter, false)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {post.rejectionReason && (
                <div style={{ fontSize: 12, color: 'var(--red)', marginBottom: 8 }}>
                  Rejected: {post.rejectionReason}
                </div>
              )}

              {accounts.length > 0 && <select
                aria-label="Account to post from"
                className="btn"
                style={{ width: '100%', marginBottom: 8 }}
                disabled={lockedByOther}
                value={selectedAccount}
                onChange={(e) => onChangeAccount(e.target.value)}
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.name}>
                    Post as {acc.name}{acc.department && ` (${acc.department})`}
                  </option>
                ))}
              </select>}

              <textarea
                className="reply-textarea"
                maxLength={maxLength}
                disabled={lockedByOther}
                placeholder="Write a helpful reply in our brand voice..."
                value={draftText}
                onChange={(e) => onChangeDraftText(e.target.value)}
              />

              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--muted)', marginTop: 6 }}>
                <span>
                  {lockedByOther ? (
                    <><Lock size={11} style={{ verticalAlign: '-1px' }} /> Locked by {owner?.name || post.ownerName}{post.lockUntil > 0 && ` (${formatCountdown(post.lockUntil - nowMs)})`}</>
                  ) : post.status === 'Claimed' ? (
                    <><Clock size={11} style={{ verticalAlign: '-1px' }} /> {post.lockUntil > 0 ? `Your lock expires in ${formatCountdown(post.lockUntil - nowMs)}` : 'Opened in X. This updates once the reply is live.'}</>
                  ) : (
                    'Mandatory approval required before posting'
                  )}
                </span>
                <span>{draftText.length}/{maxLength}</span>
              </div>

              {draftText.trim() && (
                <div style={{ marginTop: 8, fontSize: 12 }}>
                  {similarPost ? (
                    <div style={{ color: 'var(--red)', display: 'flex', gap: 5, alignItems: 'center' }}>
                      <AlertTriangle size={13} /> Too similar to published reply on #{similarPost.id}.
                    </div>
                  ) : (
                    <div style={{ color: 'var(--green)', display: 'flex', gap: 5, alignItems: 'center' }}>
                      <CheckCircle2 size={13} /> Original phrasing verified
                    </div>
                  )}
                  {onX && hasUrl && (
                    <div style={{ color: 'var(--amber)', display: 'flex', gap: 5, alignItems: 'center', marginTop: 4 }}>
                      <AlertTriangle size={13} /> Link warning: API replies with URLs cost $0.20 instead of $0.015.
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                <button
                  type="button"
                  className="btn coral"
                  disabled={lockedByOther || !draftText.trim() || !!similarPost || adminSettings.pauseAllPosting}
                  onClick={() => onSubmitForApproval(post.id)}
                >
                  <Send size={13} /> Submit for Approval
                </button>
              </div>
            </div>
          )}

          <SuggestionPanel
            key={`suggestions-${workKey(post)}`}
            threadKey={workKey(post)}
            refreshKey={post.workRev}
            actor={actor}
            teamMembers={teamMembers}
            forName={post.ownerId !== null ? owner?.name || post.ownerName || '' : ''}
            canSuggest={!mine}
            max={maxLength}
            onNotify={onNotify}
            onSuggest={(text) => teamFeed.add({ kind: 'reply', text, post })}
            onUse={post.status === 'New' || (post.status === 'Claimed' && mine) ? (note) => {
              onChangeDraftText(note.text);
              onNotify(`${note.userName}'s suggestion is in your reply box`);
              void teamFeed.use(note.id).catch(() => {});
            } : undefined}
          />

          {canApprove && <ActivityList key={workKey(post)} title="Who did what on this post" post={workKey(post)} refreshKey={post.workRev} />}
        </div>
      </div>
    </div>
  );
};
