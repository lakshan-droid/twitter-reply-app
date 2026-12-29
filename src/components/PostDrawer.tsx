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
  X,
} from 'lucide-react';
import { ActivityList } from './ActivityView';
import { PostMedia } from './PostMedia';
import { RecreatePanel } from './RecreatePanel';
import { SuggestedReplies } from './SuggestedReplies';
import { SuggestionPanel } from './TeamFeedView';
import { platformInfo } from './FeedParts';
import { pct, Tabs } from './EngineParts';
import { AiStatus, isOnX, personas, teamFeed, workKey } from '../utils/engineClient';
import { postedLabel, timeAgoLabel } from '../utils/postTime';
import { ReplyBadge, ReplyReasons } from './ReplyChance';
import {
  AdminSettings,
  ConnectedAccount,
  Persona,
  ReplyChance,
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
    label: 'Share an insight',
    starter: 'In production, we saw the biggest win by pairing this with ',
  },
  {
    id: 'question',
    label: 'Ask a question',
    starter: 'Curious how you are handling edge cases here—are you seeing ',
  },
  {
    id: 'expand',
    label: 'Agree and add',
    starter: 'Spot on. Another piece that makes a huge difference is ',
  },
  {
    id: 'data',
    label: 'Share a number',
    starter: 'In our own numbers, we saw ',
  },
  {
    id: 'followup',
    label: 'Follow up',
    starter: 'Adding a quick follow-up to our earlier note: ',
  },
] as const;

interface PostDrawerProps {
  post: TweetPost | null;
  chance?: ReplyChance;
  allPosts: TweetPost[];
  actor: TeamMember;
  teamMembers: TeamMember[];
  accounts: ConnectedAccount[];
  /** X accounts that are really connected, for posts of our own. */
  xAccounts: ConnectedAccount[];
  onOwnChanged: () => Promise<void>;
  adminSettings: AdminSettings;
  draftText: string;
  selectedAccount: string;
  nowMs: number;
  onClose: () => void;
  onChangeDraftText: (text: string, account?: string) => void;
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
  onGenerateSuggestions?: (id: number, account?: string) => void;
}

export const PostDrawer: React.FC<PostDrawerProps> = ({
  post,
  chance,
  allPosts,
  actor,
  teamMembers,
  accounts,
  xAccounts,
  onOwnChanged,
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
  const [tab, setTab] = useState<'reply' | 'ours'>('reply');
  const postId = post?.id;
  const [people, setPeople] = useState<Persona[]>([]);
  const [voice, setVoice] = useState('');
  useEffect(() => { setTab('reply'); setVoice(''); }, [postId]);
  const open = postId !== undefined;
  // Without the list the AI still chooses the account itself.
  useEffect(() => { if (open) personas.list().then((r) => setPeople(r.personas), () => undefined); }, [open]);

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

  const writing = generatingSuggestions || post.aiStatus === 'working';
  const suits = accounts.find((a) => a.name.toLowerCase() === post.aiAccount?.toLowerCase());
  const reasons = (post.scoreReasons || []).filter((x) => x.impact > 0).map((x) => x.label);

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
            <strong>{onX ? 'Post on X' : `Post on ${site}`}</strong>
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
              {(post.priority === 'High' || post.source === 'Watchlist') && <span className="fx-tag coral" style={{ marginLeft: 'auto' }}>High priority</span>}
            </div>
            <p style={{ margin: '0 0 10px', fontSize: 15, lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {post.text}
            </p>
            <PostMedia post={post} />
            {post.mediaAbout && <p className="pd-shows"><b>In the {post.media?.[0]?.type === 'photo' ? 'picture' : 'video'}:</b> {post.mediaAbout}</p>}
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              {formatCompactNumber(post.likes)} Likes ·{' '}
              {onX ? `${formatCompactNumber(post.reposts)} Reposts · ${formatCompactNumber(post.views)} Views${post.momentum > 1 ? ` · ${formatCompactNumber(post.momentum)} views a minute` : ''}` : `${formatCompactNumber(post.replies)} Comments`}
            </div>
            {chance && post.status !== 'Replied' && (
              <div className="pd-chance">
                <ReplyBadge chance={chance} />
                <ReplyReasons chance={chance} />
              </div>
            )}
            {onX && (post.viralChance != null || post.why) && (
              <div className="pd-chance">
                {post.isViral != null ? <b>{post.isViral ? 'Went viral' : 'Did not go viral'}</b> : post.viralChance != null && <b>{pct(post.viralChance)} chance to go viral</b>}
                <span>{reasons.length ? reasons.join(', ') : post.why}</span>
              </div>
            )}
          </div>

          {post.text.trim() && <Tabs label="What to do with this post" value={tab} onChange={setTab} tabs={[{ id: 'reply', name: 'Reply' }, { id: 'ours', name: 'Make our version' }]} />}

          {/* Stays mounted, so written versions are still there after a look at the reply. */}
          {post.text.trim() && <div hidden={tab !== 'ours'}><RecreatePanel key={`recreate-${post.id}`} post={post} accounts={xAccounts} paused={adminSettings.pauseAllPosting} onNotify={onNotify} onSaved={onOwnChanged} /></div>}

          <div className="pd-reply" hidden={tab !== 'reply'}>
          {onX && post.status !== 'Pending approval' && <section className="pd-block" aria-label="Suggested replies">
            <header>
              <h3>Suggested replies</h3>
              {onGenerateSuggestions && ai && ai.configured && (<div>
                {people.length > 0 && <select aria-label="Account to write as" value={voice} disabled={writing} onChange={(e) => setVoice(e.target.value)}>
                  <option value="">Best account</option>
                  {people.map((p) => <option key={p.handle} value={p.handle}>As {p.name}</option>)}
                </select>}
                <button type="button" className="fx-pill ghost" onClick={() => onGenerateSuggestions(post.id, voice)} disabled={writing}
                  title={`${ai.usage.generations} of ${ai.usage.limit} AI calls used today. One set uses 2.`}>
                  <RefreshCw size={13} className={writing ? 'spin-icon' : ''} /> {writing ? 'Writing…' : post.aiSuggestions.length ? 'Write new ones' : 'Write replies'}
                </button>
              </div>)}
            </header>
            {(post.aiSuggestions.length === 0 || (ai && !ai.configured)) && (
              <p className="en-sub">
                {!ai ? 'Connecting to the engine…'
                  : !ai.configured ? 'Suggestions need an AI key on the server.'
                  : writing ? 'Writing five replies and picking the best three…'
                  : post.aiStatus === 'error' ? `Could not write replies: ${post.aiError || 'unknown error'}`
                  : 'No suggestions yet.'}
              </p>
            )}
            {post.aiSuggestions.length > 0 && post.aiAccount && <p className="pd-as">
              Written for <b>{post.aiAccount}</b>. {post.aiAccountWhy}
              {!suits && <em> This account is not connected, so pick another one below or connect it under Accounts &amp; Team.</em>}
            </p>}
            {post.aiSuggestions.length > 0 && <SuggestedReplies key={`${post.id}:${post.aiGeneratedAt || ''}`} post={post} disabled={lockedByOther || writing}
              onUse={(text) => { if (post.status === 'Replied') setFollowupText(text); else onChangeDraftText(text, suits?.name); onNotify('Added below. Check it, then send it for approval.'); }} />}
            {post.aiGeneratedAt && post.aiSuggestions.length > 0 && (
              <p className="en-sub">Written by AI at {new Date(post.aiGeneratedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Always read before posting.</p>
            )}
          </section>}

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
                  border: '1px solid var(--line)',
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
                  Write a follow-up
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
                  placeholder="Write a follow-up"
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
                    <Send size={13} /> Send for approval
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
                Waiting for approval<small className="en-sub" style={{ display: 'block', fontWeight: 400 }}>Written by {owner?.name || post.ownerName}{selectedAccount && `, to go out as ${selectedAccount}`}</small>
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
                      <Send size={13} /> {onX ? `Approve and post as ${selectedAccount}` : `Approve, copy and open ${site}${selectedAccount ? ` as ${selectedAccount}` : ''}`}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setShowRejectBox((v) => !v)}
                    >
                      Send back
                    </button>
                  </div>
                  {showRejectBox && (
                    <div style={{ marginTop: 10 }}>
                      <input
                        className="reply-textarea"
                        style={{ minHeight: 40 }}
                        placeholder="What should change?"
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
                        Send back
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                  An Admin has to approve it before it goes out.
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
                <h3>Your reply</h3>
                {post.status === 'New' ? (
                  <button type="button" className="btn" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => onClaim(post.id)}>
                    Claim for 15 minutes
                  </button>
                ) : mine || canApprove ? (
                  <button type="button" className="btn" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => onRelease(post.id)}>
                    {mine ? 'Release' : `Release from ${owner?.name || post.ownerName || 'teammate'}`}
                  </button>
                ) : null}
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
                placeholder="Write your reply, or pick a suggestion"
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
                    'An Admin approves it before it goes out'
                  )}
                </span>
                <span>{draftText.length}/{maxLength}</span>
              </div>

              {(!draftText.trim() || COMMENT_TYPES.some((t) => draftText === t.starter)) && !lockedByOther && <div className="comment-type-bar" style={{ margin: '10px 0 0' }} role="group" aria-label="Ways to start">
                {COMMENT_TYPES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`comment-type-pill ${draftText === t.starter ? 'active' : ''}`}
                    disabled={lockedByOther}
                    onClick={() => handleSelectCommentType(t.id, t.starter, false)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>}

              {draftText.trim() && (
                <div style={{ marginTop: 8, fontSize: 12 }}>
                  {similarPost ? (
                    <div style={{ color: 'var(--red)', display: 'flex', gap: 5, alignItems: 'center' }}>
                      <AlertTriangle size={13} /> Too similar to our reply to {similarPost.handle || similarPost.authorName}.
                    </div>
                  ) : (
                    <div style={{ color: 'var(--green)', display: 'flex', gap: 5, alignItems: 'center' }}>
                      <CheckCircle2 size={13} /> Not a repeat of an earlier reply
                    </div>
                  )}
                  {onX && hasUrl && (
                    <div style={{ color: 'var(--amber)', display: 'flex', gap: 5, alignItems: 'center', marginTop: 4 }}>
                      <AlertTriangle size={13} /> A reply with a link costs $0.20 to post instead of $0.015.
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
                  <Send size={13} /> Send for approval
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

          </div>

          {canApprove && <ActivityList key={workKey(post)} title="Who did what on this post" post={workKey(post)} refreshKey={post.workRev} />}
        </div>
      </div>
    </div>
  );
};
