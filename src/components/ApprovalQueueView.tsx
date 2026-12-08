import React, { useState } from 'react';
import { CheckCircle2, ExternalLink, Send, XCircle } from 'lucide-react';
import { AdminSettings, ConnectedAccount, TeamMember, TweetPost } from '../types';

interface ApprovalQueueViewProps {
  posts: TweetPost[];
  actor: TeamMember;
  teamMembers: TeamMember[];
  accounts: ConnectedAccount[];
  adminSettings: AdminSettings;
  onApproveAndPost: (postId: number, editedText: string, selectedAccount?: string) => void;
  onReject: (postId: number, reason: string) => void;
}

export const ApprovalQueueView: React.FC<ApprovalQueueViewProps> = ({
  posts,
  actor,
  teamMembers,
  accounts,
  adminSettings,
  onApproveAndPost,
  onReject,
}) => {
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [selectedAccounts, setSelectedAccounts] = useState<Record<number, string>>({});
  const [reasons, setReasons] = useState<Record<number, string>>({});

  const pending = posts.filter((p) => p.status === 'Pending approval');
  const isApprover = actor.role === 'Admin';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="kpi-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <strong style={{ fontSize: 15 }}>Mandatory Approval Queue ({pending.length})</strong>
          <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
            No reply is published to X without an Approver (CTO / Founder). Authors cannot approve their own drafts.
          </div>
        </div>
        {!isApprover && (
          <span className="status-pill claimed">
            Viewing as {actor.roleTitle} (Read-only — only Admin posts to the company X account)
          </span>
        )}
      </div>

      {pending.length === 0 ? (
        <div className="kpi-card" style={{ textAlign: 'center', padding: 40, color: 'var(--muted)' }}>
          <CheckCircle2 size={28} style={{ color: 'var(--green)', marginBottom: 8 }} />
          <div>All caught up! No drafts pending approval.</div>
        </div>
      ) : (
        pending.map((post) => {
          const author = post.ownerId !== null ? teamMembers.find((m) => m.id === post.ownerId) || null : null;
          const draftVal = edits[post.id] ?? post.draftText ?? '';
          const accountVal = selectedAccounts[post.id] ?? post.replyAccount ?? accounts[0]?.name ?? '@company_official';

          return (
            <div key={post.id} className="kpi-card" style={{ display: 'grid', gridTemplateColumns: '1fr 1.1fr', gap: 18 }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                  <strong>
                    {post.authorName} <span style={{ color: 'var(--muted)', fontWeight: 500 }}>{post.handle}</span>
                  </strong>
                  <a href={post.tweetUrl} target="_blank" rel="noreferrer" className="btn" style={{ padding: '3px 8px', fontSize: 11.5, textDecoration: 'none' }}>
                    𝕏 Post <ExternalLink size={11} />
                  </a>
                </div>
                <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--ink-secondary)', background: 'var(--surface-subtle)', padding: 12, borderRadius: 10 }}>
                  {post.text}
                </p>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                  Drafted by <strong>{author?.name}</strong> ({author?.roleTitle}) · Suggested account: <strong>{post.replyAccount}</strong>
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                  <label style={{ fontSize: 12, fontWeight: 700 }}>
                    Proposed Reply (editable by Admin)
                  </label>
                  {isApprover && (
                    <select
                      aria-label="Post from X account"
                      className="btn"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      value={accountVal}
                      onChange={(e) =>
                        setSelectedAccounts((prev) => ({ ...prev, [post.id]: e.target.value }))
                      }
                    >
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.name}>
                          Post as {acc.name} ({acc.department})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <textarea
                  className="reply-textarea"
                  maxLength={280}
                  disabled={!isApprover}
                  value={draftVal}
                  onChange={(e) => setEdits((prev) => ({ ...prev, [post.id]: e.target.value }))}
                />
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn coral"
                    disabled={!isApprover || adminSettings.pauseAllPosting || !draftVal.trim()}
                    onClick={() => onApproveAndPost(post.id, draftVal, accountVal)}
                  >
                    <Send size={13} /> Approve &amp; Post as {accountVal}
                  </button>

                  <input
                    className="btn"
                    style={{ flex: 1, minWidth: 140, textAlign: 'left', fontWeight: 400 }}
                    placeholder="Rejection reason..."
                    disabled={!isApprover}
                    value={reasons[post.id] || ''}
                    onChange={(e) => setReasons((prev) => ({ ...prev, [post.id]: e.target.value }))}
                  />
                  <button
                    type="button"
                    className="btn"
                    disabled={!isApprover}
                    onClick={() => onReject(post.id, reasons[post.id] || 'Needs revision')}
                  >
                    <XCircle size={13} /> Reject
                  </button>
                </div>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
};
