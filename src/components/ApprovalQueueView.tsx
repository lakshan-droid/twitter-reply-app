import React, { useState } from 'react';
import { CheckCircle2, ExternalLink, Send, XCircle } from 'lucide-react';
import { AdminSettings, TeamMember, TweetPost } from '../types';

interface ApprovalQueueViewProps {
  posts: TweetPost[];
  actor: TeamMember;
  teamMembers: TeamMember[];
  adminSettings: AdminSettings;
  onApproveAndPost: (postId: number, editedText: string) => void;
  onReject: (postId: number, reason: string) => void;
}

export const ApprovalQueueView: React.FC<ApprovalQueueViewProps> = ({
  posts,
  actor,
  teamMembers,
  adminSettings,
  onApproveAndPost,
  onReject,
}) => {
  const [edits, setEdits] = useState<Record<number, string>>({});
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
          const isSelf = post.ownerId === actor.id;
          const draftVal = edits[post.id] ?? post.draftText ?? '';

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
                  Drafted by <strong>{author?.name}</strong> ({author?.roleTitle}) · Target handle: <strong>{post.replyAccount}</strong>
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                  Proposed Reply (editable by Approver)
                </label>
                <textarea
                  className="reply-textarea"
                  maxLength={280}
                  disabled={!isApprover || isSelf}
                  value={draftVal}
                  onChange={(e) => setEdits((prev) => ({ ...prev, [post.id]: e.target.value }))}
                />
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn coral"
                    disabled={!isApprover || isSelf || adminSettings.pauseAllPosting || !draftVal.trim()}
                    onClick={() => onApproveAndPost(post.id, draftVal)}
                  >
                    <Send size={13} /> Approve &amp; Post
                  </button>

                  <input
                    className="btn"
                    style={{ flex: 1, minWidth: 140, textAlign: 'left', fontWeight: 400 }}
                    placeholder="Rejection reason..."
                    disabled={!isApprover || isSelf}
                    value={reasons[post.id] || ''}
                    onChange={(e) => setReasons((prev) => ({ ...prev, [post.id]: e.target.value }))}
                  />
                  <button
                    type="button"
                    className="btn"
                    disabled={!isApprover || isSelf}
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
