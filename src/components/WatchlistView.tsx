import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { WatchlistAccount } from '../types';

interface WatchlistViewProps {
  watchlist: WatchlistAccount[];
  onAddAccount: (acc: Omit<WatchlistAccount, 'id' | 'lastChecked' | 'postsToday' | 'enabled'>) => void;
  onToggleAccount: (id: string) => void;
  onRemoveAccount: (id: string) => void;
}

export const WatchlistView: React.FC<WatchlistViewProps> = ({
  watchlist,
  onAddAccount,
  onToggleAccount,
  onRemoveAccount,
}) => {
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [category, setCategory] = useState<WatchlistAccount['category']>('Big Tech & Founders');
  const [filterCat, setFilterCat] = useState<string>('All');

  const visible = watchlist.filter(
    (w) => filterCat === 'All' || w.category === filterCat
  );

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !handle.trim()) return;
    onAddAccount({
      name: name.trim(),
      handle: handle.trim().startsWith('@') ? handle.trim() : `@${handle.trim()}`,
      category,
      followers: '120K',
    });
    setName('');
    setHandle('');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="kpi-card">
        <strong style={{ fontSize: 15 }}>Watchlist Collector (80–100 Monitored Accounts)</strong>
        <p style={{ margin: '4px 0 12px', fontSize: 12.5, color: 'var(--muted)' }}>
          Checks newest posts every few minutes to catch viral conversations early while minimizing X API reads.
        </p>

        <form onSubmit={handleAdd} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            className="btn"
            style={{ flex: 1, minWidth: 160, textAlign: 'left', fontWeight: 400 }}
            placeholder="Account name (e.g. Dario Amodei)"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            className="btn"
            style={{ width: 170, textAlign: 'left', fontWeight: 400 }}
            placeholder="@handle"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
          />
          <select
            className="btn"
            value={category}
            onChange={(e) => setCategory(e.target.value as WatchlistAccount['category'])}
          >
            <option value="Big Tech & Founders">Big Tech &amp; Founders</option>
            <option value="Crypto Leaders">Crypto Leaders</option>
            <option value="AI Researchers">AI Researchers</option>
          </select>
          <button type="submit" className="btn dark">
            <Plus size={14} /> Add Account
          </button>
        </form>
      </div>

      <div className="feed-card-shell">
        <div className="feed-tabs-bar" style={{ padding: '10px 16px' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {['All', 'Big Tech & Founders', 'Crypto Leaders', 'AI Researchers'].map((c) => (
              <button
                key={c}
                type="button"
                className={`btn ${filterCat === c ? 'dark' : ''}`}
                style={{ padding: '5px 11px', fontSize: 12 }}
                onClick={() => setFilterCat(c)}
              >
                {c}
              </button>
            ))}
          </div>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{visible.length} accounts</span>
        </div>

        <div className="table-wrapper" tabIndex={0} role="region" aria-label="Watchlist accounts">
          <table className="data-table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Category</th>
                <th>Followers</th>
                <th>Posts Today</th>
                <th>Last Checked</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {visible.map((w) => (
                <tr key={w.id}>
                  <td>
                    <strong>{w.name}</strong>{' '}
                    <span style={{ color: 'var(--muted)' }}>{w.handle}</span>
                  </td>
                  <td><span className="cat-pill">{w.category}</span></td>
                  <td>{w.followers}</td>
                  <td>{w.postsToday}</td>
                  <td style={{ color: 'var(--muted)' }}>{w.lastChecked}</td>
                  <td>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={w.enabled}
                      className={`switch-track ${w.enabled ? 'on' : ''}`}
                      onClick={() => onToggleAccount(w.id)}
                    >
                      <span className="switch-thumb" />
                    </button>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: 6 }}
                      aria-label={`Remove ${w.handle}`}
                      onClick={() => onRemoveAccount(w.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
