import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, Copy, RefreshCw } from 'lucide-react';
import { TweetPost } from '../types';
import { agent, AgentBrief, AgentPlaybook, AgentRun, AgentSettings, AgentStats, AgentStatus } from '../utils/engineClient';

interface AgentViewProps {
  posts: TweetPost[];
  isAdmin: boolean;
  onOpenPost: (id: number, draft?: string) => void;
  onNotify: (message: string) => void;
}

const card: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 };
const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' };
const muted: React.CSSProperties = { fontSize: 12, color: 'var(--muted)' };
const labels = ['Skip', 'Low', 'High', 'Urgent'];
const money = (value: number | undefined) => `$${Number(value ?? 0).toFixed(2)}`;
const pct = (value: number | null | undefined) => value == null ? '—' : `${Math.round(Number(value) * 100)}%`;
const describe = (value: unknown): string => typeof value === 'string' ? value : JSON.stringify(value);
const safeUrl = (value: string | null) => value && /^https?:\/\//i.test(value) ? value : undefined;

export const AgentView: React.FC<AgentViewProps> = ({ posts, isAdmin, onOpenPost, onNotify }) => {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [books, setBooks] = useState<{ active: AgentPlaybook | null; versions: AgentPlaybook[] }>({ active: null, versions: [] });
  const [briefs, setBriefs] = useState<AgentBrief[]>([]);
  const [stats, setStats] = useState<AgentStats>({});
  const [filter, setFilter] = useState<'All' | 'High+' | 'Alerts'>('All');
  const [version, setVersion] = useState<number | null>(null);
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const loadingGeneration = useRef<number | null>(null);

  const load = useCallback(async () => {
    const current = generation.current;
    if (loadingGeneration.current === current) return;
    loadingGeneration.current = current;
    setLoading(true);
    try {
      const [nextStatus, decisions, playbooks, daily, accuracy] = await Promise.all([
        agent.status(), agent.runs(filter), agent.playbook(), agent.briefs(), agent.stats(),
      ]);
      if (current !== generation.current) return;
      setStatus(nextStatus);
      // Polling must not overwrite settings the admin is editing.
      setSettings((previous) => previous ?? nextStatus.settings);
      setRuns(decisions.runs);
      setBooks(playbooks);
      setBriefs(daily.briefs);
      setStats(accuracy.stats);
      setError('');
    } catch (err) {
      if (current === generation.current) setError(err instanceof Error ? err.message : 'Could not load agent');
    } finally {
      if (current === generation.current) setLoading(false);
      if (loadingGeneration.current === current) loadingGeneration.current = null;
    }
  }, [filter]);

  useEffect(() => {
    generation.current += 1;
    void load();
    const timer = window.setInterval(() => void load(), 20_000);
    return () => { window.clearInterval(timer); generation.current += 1; };
  }, [load]);

  const action = async (work: () => Promise<void>) => {
    setBusy(true);
    try { await work(); await load(); }
    catch (err) { onNotify(err instanceof Error ? err.message : 'Agent action failed'); }
    finally { setBusy(false); }
  };

  const save = async (patch: Partial<AgentSettings>) => {
    const result = await agent.updateSettings(patch);
    setSettings(result.settings);
    setStatus((previous) => previous ? { ...previous, enabled: result.settings.agentEnabled, settings: result.settings } : previous);
    onNotify('Agent settings saved');
  };

  const selected = books.versions.find((book) => book.version === version) ?? books.active;
  const missed = stats.missed ?? [];
  return (
    <div style={{ ...card, gap: 16 }}>
      {error && <div role="alert" className="kpi-card" style={{ color: 'var(--coral)' }}>{error} <button className="btn" onClick={() => void load()}>Retry</button></div>}
      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
        <div className="kpi-card coral-featured" style={card}>
          <strong style={row}><Bot size={17} /> Agent {status ? status.enabled ? 'on' : 'off' : 'loading…'}</strong>
          {isAdmin && <label style={row}><input type="checkbox" role="switch" aria-label="Enable agent" checked={status?.enabled ?? false}
            disabled={busy || !status} onChange={(e) => void action(() => save({ agentEnabled: e.target.checked }))} /> Enabled</label>}
          <span style={muted}>{status?.configured ? 'AI configured' : 'AI not configured'} · Worker {status?.worker.alive ? 'online' : 'offline'}</span>
        </div>
        <div className="kpi-card" style={card}>
          <strong>Today’s usage (UTC)</strong>
          <span>Triage {Number(status?.usage.triage ?? status?.usage.triageCalls ?? 0)} / {status?.settings.agentTriageDailyLimit ?? '—'}</span>
          <span>Deep {Number(status?.usage.deep ?? status?.usage.deepCalls ?? 0)} / {status?.settings.agentDeepDailyLimit ?? '—'}</span>
          <span>{money(status?.usage.costUsd)} spent / {status ? money(status.settings.agentDailyBudgetUsd) : '—'} budget</span>
        </div>
        <div className="kpi-card" style={card}>
          <strong>Alert channels</strong>
          <span style={{ ...muted, overflowWrap: 'anywhere' }}>{status?.channels.length ? status.channels.join(', ') : 'No Slack/Telegram configured — add SLACK_WEBHOOK_URL or TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID'}</span>
        </div>
      </div>

      <section className="kpi-card" style={card} aria-label="Decisions">
        <div style={{ ...row, justifyContent: 'space-between' }}>
          <strong>Decisions</strong>
          <div style={row}>{(['All', 'High+', 'Alerts'] as const).map((value) => <button type="button" className="btn" key={value} aria-pressed={filter === value}
            style={filter === value ? { color: 'var(--coral)', borderColor: 'var(--coral)' } : undefined} onClick={() => setFilter(value)}>{value}</button>)}
            <button type="button" className="btn" disabled={loading} onClick={() => void load()}><RefreshCw size={13} /> Refresh</button>
          </div>
        </div>
        <span style={muted}>Refreshes every 20 seconds. Drafts are for team review.</span>
        {runs.length === 0 && <p style={muted}>{loading ? 'Loading decisions…' : 'No decisions for this filter yet.'}</p>}
        {runs.map((run) => {
          const post = posts.find((p) => run.x_post_id && (p.xPostId || p.tweetUrl?.match(/status\/(\d+)/)?.[1]) === run.x_post_id);
          const duration = run.finished_at ? Math.max(0, (Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000) : null;
          return <article key={run.id} style={{ ...card, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
            <div style={row}><span className={`status-pill ${run.priority >= 2 ? 'pending' : 'new'}`}>{labels[run.priority] ?? 'Skip'}</span>
              <strong>{run.handle ? `@${run.handle.replace(/^@/, '')}` : run.title || 'Agent event'}</strong>
              {safeUrl(run.url) && <a href={safeUrl(run.url)} target="_blank" rel="noopener noreferrer">View post</a>}
              {run.alerted && <span className="cat-pill">Alert sent</span>}
            </div>
            <div style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{(run.text || run.title || '').slice(0, 320)}</div>
            {run.why_now && <div><strong>Why now:</strong> {run.why_now}</div>}
            {run.angle && <div><strong>Angle:</strong> {run.angle}</div>}
            {run.drafts.map((draft, index) => <div key={index} className="ai-chip" style={{ ...card, textAlign: 'left', whiteSpace: 'normal' }}>
              <strong>{draft.style}</strong><span style={{ whiteSpace: 'pre-wrap' }}>{draft.text}</span>
              {draft.reason && <span style={muted}>{draft.reason}</span>}
              <div style={row}><button type="button" className="btn" onClick={() => {
                void navigator.clipboard.writeText(draft.text).then(() => onNotify('Draft copied')).catch(() => onNotify('Could not copy draft'));
              }}><Copy size={12} /> Copy</button>
                <button type="button" className="btn" disabled={!post} title={post ? 'Open this draft for review' : 'This post is not in the feed'}
                  onClick={() => post && onOpenPost(post.id, draft.text)}>Use in drawer</button></div>
            </div>)}
            {run.error && <div style={{ color: 'var(--coral)', fontSize: 12 }}>{run.error}</div>}
            <div style={muted}>Tools: {run.tools_used.join(', ') || 'None'} · {run.stage} · {money(run.cost_usd)} · {new Date(run.started_at).toLocaleString()}
              {duration !== null && Number.isFinite(duration) ? ` · ${duration.toFixed(1)}s` : ''}</div>
          </article>;
        })}
      </section>

      <div className="bento-2col" style={{ minWidth: 0 }}>
        <section className="kpi-card" style={card} aria-label="Playbook">
          <strong>Playbook {books.active ? `· Active v${books.active.version}` : ''}</strong>
          <p style={{ margin: 0 }}>{books.active?.content.summary || 'No active playbook yet.'}</p>
          {books.versions.length > 0 && <div style={row}>
            <select aria-label="Playbook version" value={selected?.version ?? ''} onChange={(e) => setVersion(Number(e.target.value))}>
              {books.versions.map((book) => <option key={book.version} value={book.version}>v{book.version} · {book.day}</option>)}
            </select>
            {isAdmin && <button type="button" className="btn" disabled={busy || !selected || selected.version === books.active?.version}
              onClick={() => selected && void action(async () => {
                const result = await agent.activate(selected.version);
                setBooks(result);
                onNotify(result.available ? 'Playbook activated' : 'Playbook activation is not available yet');
              })}>Make active</button>}
          </div>}
          {selected && <>
            {selected.version !== books.active?.version && <p>{selected.content.summary}</p>}
            <span style={muted}>v{selected.version} · {selected.day}{selected.created_at ? ` · ${new Date(selected.created_at).toLocaleString()}` : ''}</span>
            {(selected.content.rules ?? []).map((rule, index) => <div key={index}><strong>{rule.rule}</strong><div style={muted}>{rule.evidence}</div></div>)}
            {!!selected.content.avoid?.length && <div><strong>Avoid</strong><ul>{selected.content.avoid.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
          </>}
        </section>
        <section className="kpi-card" style={card} aria-label="Agent accuracy">
          <strong>Agent accuracy (7 days)</strong>
          <div>Precision: <strong>{pct(stats.precision)}</strong></div>
          <div>Recall: <strong>{pct(stats.recall)}</strong></div>
          <div>Caught early: <strong>{stats.caughtViralPosts ?? 0}</strong> of {stats.viralPosts ?? 0} viral posts</div>
          <div>Missed viral posts: <strong>{missed.length}</strong></div>
          {missed.length > 0 && <ul style={{ margin: 0, paddingLeft: 18 }}>{missed.map((item) => <li key={item.postId} style={{ overflowWrap: 'anywhere' }}>
            <strong>@{item.untrusted_text.handle.replace(/^@/, '')}</strong> · {item.untrusted_text.text.slice(0, 140)}</li>)}</ul>}
          {stats.precision == null && stats.recall == null && <span style={muted}>Accuracy appears after outcomes have been graded.</span>}
        </section>
      </div>

      <section className="kpi-card" style={card} aria-label="Daily briefs">
        <div style={{ ...row, justifyContent: 'space-between' }}><strong>Daily briefs</strong>
          {isAdmin && <button type="button" className="btn" disabled={busy} onClick={() => void action(async () => {
            const result = await agent.runNightly();
            onNotify(!result.available || result.result == null ? 'Nightly run returned no result; it may not be available yet' : 'Nightly run finished');
          })}>{busy ? 'Working…' : 'Run nightly now'}</button>}
        </div>
        {!briefs.length && <span style={muted}>No daily briefs yet.</span>}
        {briefs.map((brief) => <article key={brief.day} style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <div style={muted}>{brief.day}</div><strong>{brief.content.headline || 'Daily brief'}</strong>
          {!!brief.content.rising?.length && <div>Rising<ul>{brief.content.rising.map((item, index) => <li key={index}>{describe(item)}</li>)}</ul></div>}
          {!!brief.content.angles?.length && <div>Angles<ul>{brief.content.angles.map((item, index) => <li key={index}>{describe(item)}</li>)}</ul></div>}
          <span style={muted}>Delivered: {brief.delivered.join(', ') || 'No channels'}</span>
        </article>)}
      </section>

      {isAdmin && settings && <form className="kpi-card" style={card} onSubmit={(e) => { e.preventDefault(); void action(() => save(settings)); }}>
        <strong>Agent settings</strong>
        <div style={row}>{([
          ['agentTriageDailyLimit', 'Triage calls / day', 10000, 1],
          ['agentDeepDailyLimit', 'Deep passes / day', 10000, 1],
          ['agentDailyBudgetUsd', 'Daily budget (USD)', 1000, 0.01],
        ] as const).map(([key, label, max, step]) => <label key={key} style={card}>{label}<input type="number" required min={0} max={max} step={step}
          value={settings[key]} onChange={(e) => setSettings({ ...settings, [key]: e.target.valueAsNumber })} /></label>)}
          <label style={card}>Alert threshold<select value={settings.agentAlertMinPriority}
            onChange={(e) => setSettings({ ...settings, agentAlertMinPriority: Number(e.target.value) })}>
            {[1, 2, 3].map((priority) => <option key={priority} value={priority}>{labels[priority]}</option>)}
          </select></label>
        </div>
        <button type="submit" className="btn" style={{ alignSelf: 'flex-start' }} disabled={busy}>Save settings</button>
      </form>}
    </div>
  );
};
