import React from 'react';
import { PauseOctagon, RotateCcw, ShieldAlert } from 'lucide-react';
import {
  AdminSettings,
  AuditEvent,
  CategoryThreshold,
  ConnectedAccount,
  NavPage,
  TeamMember,
  TweetPost,
} from '../types';

interface AdminCostAuditViewProps {
  page: Extract<NavPage, 'Accounts & Team' | 'API Cost' | 'Admin & Audit'>;
  posts: TweetPost[];
  accounts: ConnectedAccount[];
  teamMembers: TeamMember[];
  auditEvents: AuditEvent[];
  thresholds: CategoryThreshold[];
  adminSettings: AdminSettings;
  onUpdateAdminSettings: (patch: Partial<AdminSettings>) => void;
  onUpdateThreshold: (cat: CategoryThreshold['category'], minLikes: number) => void;
  onNotify: (msg: string) => void;
}

const DAILY_COST_BARS = [
  { day: 'Mon', readsPct: 45, writePct: 18, cost: '$8.40' },
  { day: 'Tue', readsPct: 68, writePct: 24, cost: '$12.10' },
  { day: 'Wed', readsPct: 54, writePct: 20, cost: '$9.85' },
  { day: 'Thu', readsPct: 78, writePct: 30, cost: '$14.60' },
  { day: 'Fri', readsPct: 86, writePct: 26, cost: '$15.90' },
  { day: 'Sat', readsPct: 40, writePct: 14, cost: '$7.20' },
  { day: 'Sun', readsPct: 52, writePct: 16, cost: '$9.15' },
];

export const AdminCostAuditView: React.FC<AdminCostAuditViewProps> = ({
  page,
  posts,
  accounts,
  teamMembers,
  auditEvents,
  thresholds,
  adminSettings,
  onUpdateAdminSettings,
  onUpdateThreshold,
  onNotify,
}) => {
  if (page === 'Accounts & Team') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="feed-card-shell">
          <div className="feed-tabs-bar" style={{ padding: '14px 18px' }}>
            <strong style={{ fontSize: 15 }}>Connected Official X Accounts (OAuth Encrypted at Rest)</strong>
            <button
              type="button"
              className="btn dark"
              onClick={() => onNotify('OAuth token rotated and old token revoked (demo).')}
            >
              <RotateCcw size={13} /> Revoke &amp; Rotate Token
            </button>
          </div>
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Connected X accounts">
            <table className="data-table">
              <thead>
                <tr>
                  <th>X Account</th>
                  <th>Scope</th>
                  <th>Authorized Members</th>
                  <th>Replies Today</th>
                  <th>Token Health</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.id}>
                    <th>{a.name}</th>
                    <td>{a.department}</td>
                    <td>{a.authorizedUserIds.map((id) => teamMembers[id]?.name).join(', ')}</td>
                    <td>{a.repliesToday} / {a.dailyCap}</td>
                    <td><span className="status-pill replied">{a.tokenHealth}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="feed-card-shell">
          <div className="feed-tabs-bar" style={{ padding: '14px 18px' }}>
            <strong style={{ fontSize: 15 }}>Team Members &amp; Security (2FA Enforced)</strong>
          </div>
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Team members">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Title</th>
                  <th>Role</th>
                  <th>2FA</th>
                  <th>Claims / Replies</th>
                </tr>
              </thead>
              <tbody>
                {teamMembers.map((m) => (
                  <tr key={m.id}>
                    <th>{m.name}</th>
                    <td>{m.roleTitle}</td>
                    <td><span className="cat-pill">{m.role}</span></td>
                    <td><span className="status-pill replied">{m.twoFactorEnabled ? '2FA Active' : 'Pending'}</span></td>
                    <td>
                      {posts.filter((p) => p.ownerId === m.id).length} total
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (page === 'API Cost') {
    const mtd = 212;
    const pct = Math.min(100, Math.round((mtd / adminSettings.monthlyBudgetUsd) * 100));

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="kpi-grid">
          <div className="kpi-card coral-featured">
            <div className="kpi-label"><span>Month-to-Date Spend</span></div>
            <div className="kpi-num">${mtd}.00</div>
            <div className="kpi-trend">of ${adminSettings.monthlyBudgetUsd} monthly cap</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label"><span>Post Reads ($0.005)</span></div>
            <div className="kpi-num">1,840</div>
            <div className="kpi-trend">$9.20 today · deduped</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label"><span>API Replies ($0.015)</span></div>
            <div className="kpi-num">{posts.filter((p) => p.status === 'Replied').length}</div>
            <div className="kpi-trend">$0.20 if URL included</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label"><span>Auto-Pause Threshold</span></div>
            <div className="kpi-num">90%</div>
            <div className="kpi-trend">Alert at 80% · Pause at 90%</div>
          </div>
        </div>

        <div className="bento-2col">
          {/* Finexy Hatched Bar Chart */}
          <div className="kpi-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
              <strong style={{ fontSize: 14.5 }}>Daily X API Spend (Reads vs. Replies)</strong>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Last 7 days</span>
            </div>
            <div className="hatched-chart">
              {DAILY_COST_BARS.map((b) => (
                <div key={b.day} className="hatched-bar-col" title={`${b.day}: ${b.cost}`}>
                  <div className="hatched-bar-fill" style={{ height: `${b.readsPct}%` }} />
                  <div className="hatched-bar-base" style={{ height: `${b.writePct}%` }} />
                  <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600 }}>{b.day}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Finexy Striped Budget Bar */}
          <div className="kpi-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              <strong style={{ fontSize: 14.5 }}>Monthly Budget Cap</strong>
              <div style={{ fontSize: 28, fontWeight: 800, margin: '8px 0 4px' }}>
                {pct}% <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)' }}>used</span>
              </div>
              <div className="striped-budget-track" style={{ margin: '10px 0 14px' }}>
                <div className="striped-budget-fill" style={{ width: `${pct}%` }} />
              </div>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              Collection pauses automatically at 90% (${Math.round(adminSettings.monthlyBudgetUsd * 0.9)}) to prevent unexpected X API bills.
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="bento-2col">
        {/* Emergency & Brand Voice */}
        <div className="kpi-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 15 }}>Safety &amp; Brand Voice</strong>
            <button
              type="button"
              className={`btn ${adminSettings.pauseAllPosting ? 'coral' : 'dark'}`}
              onClick={() => {
                const next = !adminSettings.pauseAllPosting;
                onUpdateAdminSettings({ pauseAllPosting: next });
                onNotify(next ? 'EMERGENCY PAUSE: All posting halted.' : 'Posting resumed.');
              }}
            >
              <PauseOctagon size={14} />
              {adminSettings.pauseAllPosting ? 'Resume Posting' : 'Emergency Pause All'}
            </button>
          </div>

          <label style={{ fontSize: 12, fontWeight: 650 }}>
            AI Brand Voice ({adminSettings.llmProvider})
            <textarea
              className="reply-textarea"
              style={{ marginTop: 6 }}
              value={adminSettings.brandVoice}
              onChange={(e) => onUpdateAdminSettings({ brandVoice: e.target.value })}
            />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, fontSize: 12 }}>
            <div style={{ background: 'var(--surface-subtle)', padding: 10, borderRadius: 10 }}>
              <div style={{ color: 'var(--muted)' }}>Daily Limit</div>
              <strong>{adminSettings.dailyPostLimit} / day</strong>
            </div>
            <div style={{ background: 'var(--surface-subtle)', padding: 10, borderRadius: 10 }}>
              <div style={{ color: 'var(--muted)' }}>Hourly Limit</div>
              <strong>{adminSettings.hourlyPostLimit} / hr</strong>
            </div>
            <div style={{ background: 'var(--surface-subtle)', padding: 10, borderRadius: 10 }}>
              <div style={{ color: 'var(--muted)' }}>Min Delay</div>
              <strong>{adminSettings.minDelayMinutes} min</strong>
            </div>
          </div>
        </div>

        {/* Category Virality Thresholds */}
        <div className="kpi-card">
          <strong style={{ fontSize: 15, display: 'block', marginBottom: 10 }}>
            Virality Thresholds by Category
          </strong>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {thresholds.map((t) => (
              <div
                key={t.category}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 10px',
                  borderRadius: 10,
                  background: 'var(--surface-subtle)',
                  fontSize: 12.5,
                }}
              >
                <strong>{t.category}</strong>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ color: 'var(--muted)' }}>Min Likes:</span>
                  <input
                    type="number"
                    className="btn"
                    style={{ width: 78, padding: '4px 8px' }}
                    value={t.minLikes}
                    onChange={(e) => onUpdateThreshold(t.category, Number(e.target.value))}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Append-Only Security Audit Log */}
      <div className="feed-card-shell">
        <div className="feed-tabs-bar" style={{ padding: '14px 18px' }}>
          <strong style={{ fontSize: 15 }}>
            <ShieldAlert size={15} style={{ verticalAlign: '-2px', marginRight: 6, color: 'var(--coral)' }} />
            Append-Only Security Audit Log
          </strong>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>Immutable · IP &amp; role tracked</span>
        </div>
        <div className="table-wrapper" tabIndex={0} role="region" aria-label="Security audit log">
          <table className="data-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>Action</th>
                <th>Target</th>
                <th>X Account</th>
                <th>IP Address</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {auditEvents.map((ev) => (
                <tr key={ev.id}>
                  <th>{ev.who}</th>
                  <td><span className="cat-pill">{ev.role}</span></td>
                  <td>{ev.action}</td>
                  <td>{ev.target}</td>
                  <td>{ev.account}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{ev.ip}</td>
                  <td style={{ color: 'var(--muted)' }}>{ev.time}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
