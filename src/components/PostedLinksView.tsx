import React from 'react';
import { timeAgoLabel } from '../utils/postTime';
import { ArrowUpRight, ExternalLink } from 'lucide-react';
import { TeamMember, TweetPost } from '../types';

interface PostedLinksViewProps {
  posts: TweetPost[];
  teamMembers: TeamMember[];
  onOpenPost: (postId: number) => void;
}

export const PostedLinksView: React.FC<PostedLinksViewProps> = ({
  posts,
  teamMembers,
  onOpenPost,
}) => {
  const pendingCount = posts.filter((p) => p.status === 'Pending approval').length;
  const repliedPosts = posts.filter(
    (p) =>
      p.status === 'Replied' &&
      (!p.proofUrl || !p.proofUrl.includes('/intent/tweet'))
  );
  const apiPostedCount = repliedPosts.filter((p) => p.lane === 'API').length;
  const handoffPostedCount = repliedPosts.filter((p) => p.lane === 'X hand-off').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="kpi-grid">
        <div className="kpi-card coral-featured">
          <div className="kpi-label"><span>Total Posted on X</span></div>
          <div className="kpi-num">{repliedPosts.length}</div>
          <div className="kpi-trend">Verified live replies</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label"><span>API Direct</span></div>
          <div className="kpi-num">{apiPostedCount}</div>
          <div className="kpi-trend">Posted via X API v2</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label"><span>X Hand-off</span></div>
          <div className="kpi-num">{handoffPostedCount}</div>
          <div className="kpi-trend">Auto-verified on X</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label"><span>Pending Approval</span></div>
          <div className="kpi-num">{pendingCount}</div>
          <div className="kpi-trend">Waiting in queue</div>
        </div>
      </div>

      <section className="atlas-card" style={{ padding: 18 }} aria-label="Team posting breakdown">
        <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 10 }}>
          Team Posting Breakdown
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {teamMembers.map((m) => {
            const memberPosted = repliedPosts.filter(
              (p) => p.ownerId === m.id || p.approverId === m.id
            ).length;
            const memberClaimed = posts.filter((p) => p.ownerId === m.id).length;
            return (
              <div
                key={m.id}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 12px',
                  borderRadius: 999,
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--line)',
                  fontSize: 12.5,
                }}
              >
                <span
                  className="actor-avatar"
                  style={{ width: 20, height: 20, fontSize: 9.5, background: m.avatarColor }}
                >
                  {m.initials}
                </span>
                <strong>{m.name}</strong>
                <span style={{ color: 'var(--muted)', fontSize: 11.5 }}>
                  ({m.role}) · <strong style={{ color: 'var(--coral)' }}>{memberPosted}</strong> posted / {memberClaimed} total
                </span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="feed-card-shell" aria-label="Completed and posted links">
        <div className="feed-tabs-bar" style={{ padding: '14px 18px' }}>
          <strong style={{ fontSize: 15 }}>
            Completed &amp; Posted Links ({repliedPosts.length})
          </strong>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>
            Only verified live X replies appear here
          </span>
        </div>

        {repliedPosts.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--muted)', padding: '24px 18px' }}>
            No completed posts yet. Claim a tweet, draft a reply, and approve it to see live posted links here.
          </div>
        ) : (
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Completed and posted X links">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Target Post</th>
                  <th>Posted Reply</th>
                  <th>Original Link</th>
                  <th>Posted Link</th>
                  <th>Team / Lane</th>
                  <th>Completed</th>
                </tr>
              </thead>
              <tbody>
                {repliedPosts.map((post) => {
                  const drafter = post.ownerId !== null ? teamMembers.find((m) => m.id === post.ownerId) || null : null;
                  const approver = post.approverId !== undefined ? teamMembers.find((m) => m.id === post.approverId) || null : null;
                  return (
                    <tr key={post.id} onClick={() => onOpenPost(post.id)}>
                      <td>
                        <div style={{ fontWeight: 700, fontSize: 13 }}>{post.authorName}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>{post.handle}</div>
                      </td>
                      <td style={{ maxWidth: 320 }}>
                        <div
                          style={{
                            fontSize: 12.5,
                            color: 'var(--ink-secondary)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {post.draftText || post.text}
                        </div>
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <a
                          href={post.tweetUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="btn"
                          style={{ padding: '4px 9px', fontSize: 11.5 }}
                        >
                          Original <ExternalLink size={11} />
                        </a>
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        {post.proofUrl ? (
                          <a
                            href={post.proofUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="btn dark"
                            style={{ padding: '4px 9px', fontSize: 11.5 }}
                          >
                            Posted on X <ArrowUpRight size={12} />
                          </a>
                        ) : (
                          <span style={{ fontSize: 12, color: 'var(--muted)' }}>Pending URL</span>
                        )}
                      </td>
                      <td style={{ fontSize: 12 }}>
                        <div>
                          <span className="cat-pill">{post.lane || 'API'}</span>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>
                          {drafter ? `By ${drafter.name}` : 'Team'}
                          {approver ? ` · Approved: ${approver.name}` : ''}
                        </div>
                      </td>
                      <td style={{ fontSize: 12, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                        {post.doneTime || timeAgoLabel(post)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
