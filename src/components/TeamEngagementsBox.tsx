import React from 'react';
import { AlertCircle, Users } from 'lucide-react';
import { TeamMember, TweetEngagement } from '../types';

interface TeamEngagementsBoxProps {
  engagements?: TweetEngagement[];
  teamMembers: TeamMember[];
}

export const TeamEngagementsBox: React.FC<TeamEngagementsBoxProps> = ({
  engagements = [],
  teamMembers,
}) => {
  if (engagements.length === 0) {
    return (
      <div
        style={{
          border: '1px dashed var(--line-strong)',
          borderRadius: 12,
          padding: '10px 12px',
          fontSize: 12,
          color: 'var(--muted)',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <Users size={14} />
        <span>No teammates have replied or chosen this tweet yet.</span>
      </div>
    );
  }

  const hasReplied = engagements.some((e) => e.status === 'Replied');

  return (
    <div
      style={{
        border: `1px solid ${hasReplied ? '#fde68a' : 'var(--line)'}`,
        background: hasReplied ? '#fffdf5' : 'var(--surface-subtle)',
        borderRadius: 12,
        padding: 12,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 8,
        }}
      >
        <strong style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {hasReplied ? (
            <AlertCircle size={14} style={{ color: 'var(--amber)' }} />
          ) : (
            <Users size={14} style={{ color: 'var(--coral)' }} />
          )}
          What teammates have done ({engagements.length})
        </strong>
        {hasReplied && (
          <span className="status-pill claimed" style={{ fontSize: 10.5 }}>
            Already replied — check before posting again
          </span>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {engagements.map((eng) => {
          const member = teamMembers[eng.userId];
          return (
            <div
              key={eng.id}
              style={{
                background: '#ffffff',
                border: '1px solid var(--line)',
                borderRadius: 10,
                padding: '8px 10px',
                fontSize: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                <span
                  className="actor-avatar"
                  style={{
                    width: 22,
                    height: 22,
                    fontSize: 9.5,
                    background: member?.avatarColor || '#14161a',
                  }}
                >
                  {member?.initials || 'TM'}
                </span>
                <strong>{member?.name || 'Teammate'}</strong>
                <span className="cat-pill">{eng.account}</span>
                <span className="cat-pill">{eng.commentType}</span>
                <span
                  className={`status-pill ${
                    eng.status === 'Replied'
                      ? 'replied'
                      : eng.status === 'Pending approval'
                      ? 'pending'
                      : 'claimed'
                  }`}
                  style={{ marginLeft: 'auto', fontSize: 10.5 }}
                >
                  {eng.status}
                </span>
              </div>
              <div style={{ color: 'var(--ink-secondary)', fontSize: 12 }}>
                &ldquo;{eng.replyPreview}&rdquo;
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 3 }}>
                {eng.time}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
