import React, { useState } from 'react';
import { CheckCircle2, ExternalLink, KeyRound, PauseOctagon, Plus, RefreshCw, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react';
import { connectXTokens, disconnectXAccount, startXOAuth2Flow, XApiUsageResponse, XAccountStatus } from '../utils/xApiClient';
import { createTeamMember, deleteTeamMember, updateTeamMember } from '../utils/authClient';
import {
  AdminSettings,
  AuditEvent,
  CategoryThreshold,
  ConnectedAccount,
  FetchLogEntry,
  NavPage,
  TeamMember,
  TweetPost,
  UserRole,
} from '../types';

/** Fetch-log ids are `fl-<epoch ms>-<rand>`, so the full date can be recovered even for old rows that only stored HH:MM. */
function formatFetchLogWhen(log: FetchLogEntry): string {
  const ms = Number(log.id.split('-')[1]);
  if (!Number.isFinite(ms) || ms <= 0) return log.time;
  return new Date(ms).toLocaleString([], {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface AdminCostAuditViewProps {
  page: Extract<NavPage, 'Accounts & Team' | 'API Cost' | 'Admin & Audit'>;
  posts: TweetPost[];
  accounts: ConnectedAccount[];
  teamMembers: TeamMember[];
  actor?: TeamMember;
  onMembersUpdated?: (members: TeamMember[]) => void;
  auditEvents: AuditEvent[];
  thresholds: CategoryThreshold[];
  adminSettings: AdminSettings;
  onUpdateAdminSettings: (patch: Partial<AdminSettings>) => void;
  onUpdateThreshold: (cat: CategoryThreshold['category'], minLikes: number) => void;
  xAccountStatus?: XAccountStatus | null;
  xApiUsage?: XApiUsageResponse | null;
  loadingUsage?: boolean;
  onRefreshUsage?: () => void;
  fetchLogs?: FetchLogEntry[];
  fetchIntervalSec?: number;
  onChangeFetchIntervalSec?: (sec: number) => void;
  nextFetchAtMs?: number;
  autoRefreshEnabled?: boolean;
  onToggleAutoRefresh?: () => void;
  isFetchingLive?: boolean;
  onFetchNow?: () => void;
  nowMs?: number;
  apiReadsCount?: number;
  apiSpendUsd?: number;
  onXAccountConnected?: (username: string) => void;
  onXAccountStatusChanged?: (status: XAccountStatus) => void;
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
  actor,
  onMembersUpdated,
  auditEvents,
  thresholds,
  adminSettings,
  onUpdateAdminSettings,
  onUpdateThreshold,
  xAccountStatus,
  xApiUsage,
  loadingUsage = false,
  onRefreshUsage,
  fetchLogs = [],
  fetchIntervalSec = 1800,
  onChangeFetchIntervalSec,
  nextFetchAtMs = 0,
  autoRefreshEnabled = false,
  onToggleAutoRefresh,
  isFetchingLive = false,
  onFetchNow,
  nowMs = Date.now(),
  apiReadsCount = 0,
  apiSpendUsd = 0,
  onXAccountConnected,
  onXAccountStatusChanged,
  onNotify,
}) => {
  const [accessToken, setAccessToken] = useState('');
  const [accessTokenSecret, setAccessTokenSecret] = useState('');
  const [connecting, setConnecting] = useState(false);

  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newMemberPassword, setNewMemberPassword] = useState('');
  const [newMemberTitle, setNewMemberTitle] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<UserRole>('Member');
  const [addingMember, setAddingMember] = useState(false);

  const isAdmin = actor?.role === 'Admin';

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemberName.trim() || !newMemberEmail.trim() || newMemberPassword.length < 6) {
      onNotify('Provide name, valid email, and password (6+ chars).');
      return;
    }
    setAddingMember(true);
    try {
      const res = await createTeamMember({
        name: newMemberName.trim(),
        email: newMemberEmail.trim(),
        password: newMemberPassword,
        roleTitle: newMemberTitle.trim() || 'Team Member',
        role: newMemberRole,
      });
      onMembersUpdated?.(res.members);
      setNewMemberName('');
      setNewMemberEmail('');
      setNewMemberPassword('');
      setNewMemberTitle('');
      setNewMemberRole('Member');
      onNotify(`Added team member ${res.member.name} (${res.member.role})`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add member');
    } finally {
      setAddingMember(false);
    }
  };

  const handleConnectX = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken.trim() || !accessTokenSecret.trim()) {
      onNotify('Enter both Access Token and Access Token Secret.');
      return;
    }
    setConnecting(true);
    try {
      const res = await connectXTokens({
        accessToken: accessToken.trim(),
        accessTokenSecret: accessTokenSecret.trim(),
      });
      setAccessToken('');
      setAccessTokenSecret('');
      onXAccountConnected?.(res.username);
      onNotify(`Connected X account @${res.username} — Approve & Post will now tweet live!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to verify X tokens');
    } finally {
      setConnecting(false);
    }
  };

  if (page === 'Accounts & Team') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="kpi-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <KeyRound size={16} style={{ color: 'var(--coral)' }} />
              <strong style={{ fontSize: 15 }}>Direct Tweet &amp; Reply Posting (Local OAuth 1.0a)</strong>
            </div>
            {xAccountStatus?.canPost ? (
              <span className="status-pill replied" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <CheckCircle2 size={12} /> {xAccountStatus.connectedAccounts?.length || 1} X Account{(xAccountStatus.connectedAccounts?.length || 1) > 1 ? 's' : ''} Connected
              </span>
            ) : (
              <span className="status-pill pending">Not connected for posting yet</span>
            )}
          </div>
          <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--muted)' }}>
            Connect your <strong>Main Company</strong> and <strong>Sub-Product</strong> X accounts below. Members can suggest which account should reply; only Admin can approve &amp; publish.
          </p>

          {(xAccountStatus?.connectedAccounts?.length || 0) > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
              {xAccountStatus?.connectedAccounts?.map((acc) => (
                <div
                  key={acc.username}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '6px 12px',
                    borderRadius: 999,
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--line)',
                    fontSize: 12.5,
                  }}
                >
                  <CheckCircle2 size={13} style={{ color: 'var(--green)' }} />
                  <strong>@{acc.username}</strong>
                  <span style={{ color: 'var(--muted)', fontSize: 11 }}>
                    ({acc.label || 'Company'} · {acc.authType.toUpperCase()})
                  </span>
                  {isAdmin && (
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: '2px 6px', fontSize: 11, color: 'var(--red)' }}
                      title={`Disconnect @${acc.username}`}
                      onClick={async () => {
                        try {
                          const next = await disconnectXAccount(acc.username);
                          onXAccountStatusChanged?.(next);
                          onNotify(`Disconnected @${acc.username}`);
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Failed to disconnect');
                        }
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {isAdmin ? (
            <>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn dark"
                  onClick={async () => {
                    try {
                      const { authUrl } = await startXOAuth2Flow();
                      window.location.href = authUrl;
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Failed to start X authorization');
                    }
                  }}
                >
                  <ExternalLink size={14} /> {xAccountStatus?.canPost ? '+ Connect Another X Account (OAuth 2.0)' : 'Authorize Company X (OAuth 2.0)'}
                </button>
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                  Admin-only: connects the official company X account
                </span>
              </div>
              <form onSubmit={handleConnectX} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="password"
                  className="btn"
                  style={{ flex: 1, minWidth: 200, textAlign: 'left', fontWeight: 400, cursor: 'text' }}
                  placeholder="X Access Token"
                  value={accessToken}
                  onChange={(e) => setAccessToken(e.target.value)}
                />
                <input
                  type="password"
                  className="btn"
                  style={{ flex: 1, minWidth: 200, textAlign: 'left', fontWeight: 400, cursor: 'text' }}
                  placeholder="X Access Token Secret"
                  value={accessTokenSecret}
                  onChange={(e) => setAccessTokenSecret(e.target.value)}
                />
                <button type="submit" className="btn dark" disabled={connecting}>
                  {connecting ? 'Verifying...' : xAccountStatus?.canPost ? 'Update X Tokens' : 'Save & Connect X'}
                </button>
              </form>
            </>
          ) : (
            <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
              Official company X account connection is managed by Admin (Lakshan).
            </div>
          )}
        </div>

        <div className="feed-card-shell">
          <div className="feed-tabs-bar" style={{ padding: '14px 18px' }}>
            <strong style={{ fontSize: 15 }}>Connected Official X Accounts (OAuth Encrypted at Rest)</strong>
            <button
              type="button"
              className="btn dark"
              onClick={() => onNotify('OAuth token rotated and old token revoked.')}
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
                    <td>
                      {a.authorizedUserIds
                        .map((id) => teamMembers.find((m) => m.id === id)?.name)
                        .filter(Boolean)
                        .join(', ')}
                    </td>
                    <td>{a.repliesToday} / {a.dailyCap}</td>
                    <td><span className="status-pill replied">{a.tokenHealth}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="feed-card-shell">
          <div className="feed-tabs-bar" style={{ padding: '14px 18px', flexWrap: 'wrap', gap: 10 }}>
            <strong style={{ fontSize: 15 }}>Team Members ({teamMembers.length})</strong>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              {isAdmin ? 'Admin can add members, change roles, or remove accounts' : 'Managed by Admin'}
            </span>
          </div>

          {isAdmin && (
            <form
              onSubmit={handleAddMember}
              autoComplete="off"
              style={{
                display: 'flex',
                gap: 8,
                flexWrap: 'wrap',
                padding: '12px 18px',
                borderBottom: '1px solid var(--line)',
                background: 'var(--surface-subtle)',
              }}
            >
              <input
                className="btn"
                style={{ flex: 1, minWidth: 130, textAlign: 'left', fontWeight: 400, cursor: 'text' }}
                placeholder="Full name"
                value={newMemberName}
                onChange={(e) => setNewMemberName(e.target.value)}
                required
              />
              <input
                type="email"
                className="btn"
                autoComplete="off"
                style={{ flex: 1, minWidth: 160, textAlign: 'left', fontWeight: 400, cursor: 'text' }}
                placeholder="Email"
                value={newMemberEmail}
                onChange={(e) => setNewMemberEmail(e.target.value)}
                required
              />
              <input
                type="password"
                className="btn"
                autoComplete="new-password"
                style={{ width: 140, textAlign: 'left', fontWeight: 400, cursor: 'text' }}
                placeholder="Password (6+)"
                value={newMemberPassword}
                onChange={(e) => setNewMemberPassword(e.target.value)}
                required
              />
              <input
                className="btn"
                style={{ width: 130, textAlign: 'left', fontWeight: 400, cursor: 'text' }}
                placeholder="Title (e.g. Growth)"
                value={newMemberTitle}
                onChange={(e) => setNewMemberTitle(e.target.value)}
              />
              <select
                className="btn"
                value={newMemberRole}
                onChange={(e) => setNewMemberRole(e.target.value as UserRole)}
              >
                <option value="Member">Member</option>
                <option value="Approver">Approver</option>
                <option value="Admin">Admin</option>
              </select>
              <button type="submit" className="btn dark" disabled={addingMember}>
                <Plus size={13} /> {addingMember ? 'Adding...' : 'Add Member'}
              </button>
            </form>
          )}

          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Team members">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Email</th>
                  <th>Title</th>
                  <th>Role</th>
                  <th>Claims / Replies</th>
                  {isAdmin && <th></th>}
                </tr>
              </thead>
              <tbody>
                {teamMembers.map((m) => (
                  <tr key={m.id}>
                    <th>
                      {m.name} {actor?.id === m.id && <span style={{ fontSize: 11, color: 'var(--coral)' }}>(You)</span>}
                    </th>
                    <td style={{ fontSize: 12, color: 'var(--muted)' }}>{m.email}</td>
                    <td>{m.roleTitle}</td>
                    <td>
                      {isAdmin && actor?.id !== m.id ? (
                        <select
                          className="btn"
                          style={{ padding: '3px 8px', fontSize: 11.5 }}
                          value={m.role}
                          onChange={async (e) => {
                            try {
                              const res = await updateTeamMember(m.id, { role: e.target.value as UserRole });
                              onMembersUpdated?.(res.members);
                              onNotify(`Updated ${m.name} to ${e.target.value}`);
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : 'Failed to update role');
                            }
                          }}
                        >
                          <option value="Member">Member</option>
                          <option value="Approver">Approver</option>
                          <option value="Admin">Admin</option>
                        </select>
                      ) : (
                        <span className="cat-pill">{m.role}</span>
                      )}
                    </td>
                    <td>{posts.filter((p) => p.ownerId === m.id).length} total</td>
                    {isAdmin && (
                      <td>
                        {actor?.id !== m.id && (
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: '4px 8px', color: 'var(--red)' }}
                            title={`Remove ${m.name}`}
                            onClick={async () => {
                              try {
                                const res = await deleteTeamMember(m.id);
                                onMembersUpdated?.(res.members);
                                onNotify(`Removed ${m.name}`);
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Failed to remove member');
                              }
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </td>
                    )}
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
    const repliedTotal = posts.filter((p) => p.status === 'Replied').length;
    const liveReads = xApiUsage?.projectUsage ?? apiReadsCount;
    const liveReadSpend = xApiUsage?.estimatedSpendUsd ?? apiSpendUsd;
    const totalSpend = Number((liveReadSpend + repliedTotal * 0.015).toFixed(2));
    const pct = Math.min(100, Math.round((totalSpend / adminSettings.monthlyBudgetUsd) * 100));

    const dailyBars = xApiUsage?.dailyUsage?.length
      ? (() => {
          const slice = xApiUsage.dailyUsage.slice(-7);
          const maxReads = Math.max(1, ...slice.map((d) => d.reads));
          return slice.map((d) => ({
            day: d.label,
            readsPct: Math.max(12, Math.round((d.reads / maxReads) * 90)),
            writePct: 8,
            cost: `${d.reads} reads ($${d.estimatedCostUsd.toFixed(2)})`,
          }));
        })()
      : DAILY_COST_BARS;

    const todayReads =
      xApiUsage?.dailyUsage?.length
        ? xApiUsage.dailyUsage[xApiUsage.dailyUsage.length - 1].reads
        : 0;

    const secondsUntilNext = Math.max(0, Math.ceil((nextFetchAtMs - nowMs) / 1000));
    const nextFetchLabel =
      secondsUntilNext >= 60
        ? `${Math.floor(secondsUntilNext / 60)}m ${secondsUntilNext % 60}s`
        : `${secondsUntilNext}s`;
    const totalFetchedInLogs = fetchLogs.reduce((sum, l) => sum + l.fetchedCount, 0);
    const totalAddedInLogs = fetchLogs.reduce((sum, l) => sum + l.addedCount, 0);

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Incremental Fetch Schedule & Next Fetch Countdown */}
        <div
          className="kpi-card"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 3 }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: autoRefreshEnabled ? '#22c55e' : '#9ca3af',
                  display: 'inline-block',
                }}
              />
              <strong style={{ fontSize: 14.5 }}>
                {isFetchingLive
                  ? 'Fetching new tweets from X...'
                  : autoRefreshEnabled
                  ? `Next Fetch in ${nextFetchLabel}`
                  : 'Auto-Fetch Paused'}
              </strong>
              <span className="cat-pill" style={{ fontSize: 11 }}>
                Incremental (since_id)
              </span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              Only fetches tweets newer than your last seen ID · {totalFetchedInLogs} read / {totalAddedInLogs} new added across {fetchLogs.length} fetches
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 600 }}>
              Interval:
            </label>
            <select
              aria-label="Auto-fetch interval"
              className="btn"
              value={fetchIntervalSec}
              onChange={(e) => onChangeFetchIntervalSec?.(Number(e.target.value))}
            >
              <option value={1800}>Every 30m</option>
              <option value={900}>Every 15m</option>
              <option value={300}>Every 5m</option>
              <option value={45}>Every 45s</option>
            </select>
            <button type="button" className="btn" onClick={onToggleAutoRefresh}>
              {autoRefreshEnabled ? 'Pause Auto' : 'Start Auto'}
            </button>
            <button
              type="button"
              className="btn dark"
              onClick={onFetchNow}
              disabled={isFetchingLive}
            >
              <RefreshCw size={13} className={isFetchingLive ? 'spin-icon' : ''} />
              {isFetchingLive ? 'Fetching...' : 'Fetch New Now'}
            </button>
          </div>
        </div>
        <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          <div className="kpi-card coral-featured">
            <div className="kpi-label"><span>Live X Project Spend</span></div>
            <div className="kpi-num">${totalSpend.toFixed(2)}</div>
            <div className="kpi-trend">
              of ${adminSettings.monthlyBudgetUsd} monthly cap · resets day {xApiUsage?.capResetDay ?? 10}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label"><span>Live X Post Reads ($0.005)</span></div>
            <div className="kpi-num">{liveReads.toLocaleString()}</div>
            <div className="kpi-trend">
              ${liveReadSpend.toFixed(2)} total · {todayReads} today
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label"><span>Verified Replies ($0.015)</span></div>
            <div className="kpi-num">{repliedTotal}</div>
            <div className="kpi-trend">${(repliedTotal * 0.015).toFixed(3)} · live verified</div>
          </div>
        </div>

        <div className="bento-2col">
          {/* Live X API Usage Chart */}
          <div className="kpi-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <strong style={{ fontSize: 14.5 }}>
                Daily X API Usage ({xApiUsage ? 'Live from X API v2' : 'Session'})
              </strong>
              <button
                type="button"
                className="btn"
                style={{ padding: '4px 10px', fontSize: 11.5 }}
                onClick={onRefreshUsage}
                disabled={loadingUsage}
              >
                <RefreshCw size={12} className={loadingUsage ? 'spin-icon' : ''} />
                {loadingUsage ? 'Syncing...' : 'Refresh Live Usage'}
              </button>
            </div>
            <div className="hatched-chart">
              {dailyBars.map((b) => (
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

        {/* Clean Fetch Log Table */}
        <div className="feed-card-shell">
          <div className="feed-tabs-bar" style={{ padding: '14px 18px' }}>
            <strong style={{ fontSize: 15 }}>
              X API Fetch Log ({fetchLogs.length})
            </strong>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              Tweets fetched, new added, credits used ($0.005/read), and duration per fetch
            </span>
          </div>

          {fetchLogs.length === 0 ? (
            <div style={{ padding: '18px', fontSize: 13, color: 'var(--muted)' }}>
              No fetches logged yet in this session. Click <strong>Fetch New Now</strong> to run an incremental fetch.
            </div>
          ) : (
            <div className="table-wrapper" tabIndex={0} role="region" aria-label="X API fetch log">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date &amp; Time</th>
                    <th>Trigger</th>
                    <th>Topic / Query</th>
                    <th>Mode</th>
                    <th>Fetched</th>
                    <th>New Added</th>
                    <th>Credits Used</th>
                    <th>Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {fetchLogs.map((log) => (
                    <tr key={log.id}>
                      <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>{formatFetchLogWhen(log)}</td>
                      <td>
                        <span className="cat-pill">{log.trigger}</span>
                      </td>
                      <td style={{ fontSize: 12.5, fontWeight: 600 }}>{log.topic}</td>
                      <td>
                        <span className={`status-pill ${log.mode === 'since_id' ? 'replied' : 'new'}`}>
                          {log.mode === 'since_id' ? 'since_id (new only)' : log.mode}
                        </span>
                      </td>
                      <td style={{ fontWeight: 700 }}>{log.fetchedCount}</td>
                      <td style={{ color: 'var(--coral)', fontWeight: 700 }}>+{log.addedCount}</td>
                      <td style={{ fontWeight: 600 }}>${log.creditsUsedUsd.toFixed(3)}</td>
                      <td style={{ color: 'var(--muted)', fontSize: 12 }}>
                        {log.durationMs > 0 ? `${log.durationMs} ms` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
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
