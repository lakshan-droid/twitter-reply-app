import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bot, Copy, ExternalLink, Pause } from 'lucide-react';
import { TweetPost } from '../types';
import { agent, AgentBrief, AgentPlaybook, AgentRun, AgentSettings, AgentStats, AgentStatus } from '../utils/engineClient';
import { shortTime, Tag } from './FeedParts';
import { count, dayName, Meter, pct, plural, StatusCard, Tabs } from './EngineParts';

interface AgentViewProps {
  posts: TweetPost[];
  isAdmin: boolean;
  onOpenPost: (id: number, draft?: string) => void;
  onNotify: (message: string) => void;
}

const PRIORITY = ['Skipped', 'Low', 'High', 'Urgent'];
const money = (value: number | undefined) => `$${Number(value ?? 0).toFixed(2)}`;
const describe = (value: unknown): string => typeof value === 'string' ? value : JSON.stringify(value);
const safeUrl = (value: string | null) => value && /^https?:\/\//i.test(value) ? value : undefined;
const at = (handle: string) => `@${handle.replace(/^@/, '')}`;
type Tab = 'replies' | 'brief' | 'playbook' | 'results' | 'settings';
type Filter = 'High+' | 'All' | 'Alerts';

/** One post the agent looked at. The reply comes first; how it got there is folded away. */
const Pick: React.FC<{ run: AgentRun; post: TweetPost | undefined; onOpenPost: AgentViewProps['onOpenPost']; onNotify: AgentViewProps['onNotify'] }> = ({ run, post, onOpenPost, onNotify }) => {
  const [chosen, setChosen] = useState(0);
  const draft = run.drafts[chosen] ?? run.drafts[0];
  const url = safeUrl(run.url);
  const text = run.text || run.title || '';
  const seconds = run.finished_at ? (Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000 : NaN;
  return (
    <article className="en-pick">
      <header>
        <strong>{run.handle ? at(run.handle) : run.title || 'News story'}</strong>
        <span className="fx-meta">{shortTime(run.started_at)}</span>
        {run.alerted && <Tag>Alert sent</Tag>}
        <Tag tone={run.priority >= 3 ? 'coral' : run.priority === 2 ? 'amber' : undefined}>{PRIORITY[run.priority] ?? 'Skipped'}</Tag>
      </header>
      {run.handle && text && <p className="en-clip en-quoted">{text}</p>}
      {run.why_now && <p><b>Why now:</b> {run.why_now}</p>}
      {draft && (
        <div className="en-draft">
          {run.drafts.length > 1
            ? <Tabs label="Reply style" value={String(run.drafts.indexOf(draft))} onChange={(i) => setChosen(Number(i))} tabs={run.drafts.map((d, i) => ({ id: String(i), name: d.style || `Reply ${i + 1}` }))} />
            : <small>{draft.style || 'Suggested reply'}</small>}
          <p>{draft.text}</p>
        </div>
      )}
      <footer>
        {draft && post && <button type="button" className="fx-pill" onClick={() => onOpenPost(post.id, draft.text)}>Use this reply</button>}
        {draft && <button type="button" className="fx-pill ghost" onClick={() => {
          void navigator.clipboard.writeText(draft.text).then(() => onNotify('Reply copied')).catch(() => onNotify('Could not copy. Select the text and copy it.'));
        }}><Copy size={13} /> Copy</button>}
        {!draft && post && <button type="button" className="fx-pill ghost" onClick={() => onOpenPost(post.id)}>Open post</button>}
        {url && <a className="fx-pill ghost" href={url} target="_blank" rel="noopener noreferrer">View on X <ExternalLink size={13} /></a>}
      </footer>
      {run.error && <p className="np-hint warn">It could not finish this one: {run.error}</p>}
      <details className="en-more">
        <summary>How it decided</summary>
        {run.angle && <p><b>Angle:</b> {run.angle}</p>}
        {draft?.reason && <p><b>About this reply:</b> {draft.reason}</p>}
        <p>{run.stage === 'deep' ? 'Close look' : 'Quick check'} on {new Date(run.started_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}, cost {money(run.cost_usd)}{Number.isFinite(seconds) && `, ${Math.max(0, seconds).toFixed(1)} seconds`}. {run.tools_used.length > 0 && `Looked at: ${run.tools_used.map((t) => t.replace(/_/g, ' ')).join(', ')}.`}</p>
      </details>
    </article>
  );
};

export const AgentView: React.FC<AgentViewProps> = ({ posts, isAdmin, onOpenPost, onNotify }) => {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [books, setBooks] = useState<{ active: AgentPlaybook | null; versions: AgentPlaybook[] }>({ active: null, versions: [] });
  const [briefs, setBriefs] = useState<AgentBrief[]>([]);
  const [stats, setStats] = useState<AgentStats>({});
  const [filter, setFilter] = useState<Filter>('High+');
  const [tab, setTab] = useState<Tab>('replies');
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
  const usage = status?.usage;
  const spent = Number(usage?.costUsd ?? 0);
  const budget = status?.settings.agentDailyBudgetUsd ?? 0;
  const checks = Number(usage?.triage ?? usage?.triageCalls ?? 0);
  const looks = Number(usage?.deep ?? usage?.deepCalls ?? 0);
  const state = !status ? null
    : !status.enabled ? { tone: 'wait' as const, title: 'The agent is switched off', text: 'It is not reading posts or writing replies.' }
    : !status.configured ? { tone: 'warn' as const, title: 'The agent has no AI key', text: 'Add an AI key on the server so it can read posts and write replies.' }
    : !status.worker.alive ? { tone: 'warn' as const, title: 'The agent is not running', text: 'It is switched on, but the background worker is offline, so no new posts are being checked.' }
    : spent >= budget ? { tone: 'warn' as const, title: 'The agent has used today’s budget', text: 'It starts again at midnight UTC.' }
    : { tone: 'good' as const, title: 'The agent is working', text: 'It reads new posts, picks the ones worth answering and writes replies for you to check.' };
  const [today, ...older] = briefs;
  const showAlerts = Boolean(status?.channels.length);

  const briefBody = (brief: AgentBrief) => <>
    {!!brief.content.rising?.length && <><h4>What is rising</h4><ul>{brief.content.rising.map((item, i) => <li key={i}>{describe(item)}</li>)}</ul></>}
    {!!brief.content.angles?.length && <><h4>Ideas for us</h4><ul>{brief.content.angles.map((item, i) => <li key={i}>{describe(item)}</li>)}</ul></>}
  </>;

  return (
    <div className="en-page">
      {error && <p role="alert" className="np-hint warn">{error} <button type="button" className="fx-pill ghost" onClick={() => void load()}>Try again</button></p>}
      {!state && !error && <p className="en-loading" role="status">Loading the agent…</p>}
      {state && status && (
        <StatusCard tone={state.tone} title={state.title} icon={state.tone === 'good' ? <Bot size={20} /> : state.tone === 'wait' ? <Pause size={20} /> : <AlertTriangle size={20} />}
          action={isAdmin && <button type="button" role="switch" className="en-switch" aria-label="Agent on" aria-checked={status.enabled} disabled={busy}
            onClick={() => void action(() => save({ agentEnabled: !status.enabled }))}><i /></button>}>
          <p>{state.text}</p>
          <Meter value={spent} max={budget} label="Budget used today">Today: {plural(checks, 'quick check')}, {plural(looks, 'close look')}, {money(spent)} of {money(budget)} spent</Meter>
        </StatusCard>
      )}

      <Tabs<Tab> label="Agent sections" value={tab} onChange={setTab} tabs={[
        { id: 'replies', name: 'Replies to check' }, { id: 'brief', name: 'Daily brief' }, { id: 'playbook', name: 'Playbook' }, { id: 'results', name: 'Results' },
        ...(isAdmin ? [{ id: 'settings' as const, name: 'Settings' }] : []),
      ]} />

      {tab === 'replies' && <section className="en-card" aria-label="Replies to check">
        <div className="en-row">
          <p className="en-sub">Nothing is posted until someone on the team sends it.</p>
          <select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
            <option value="High+">Worth a reply</option>
            {showAlerts && <option value="Alerts">Alerts sent</option>}
            <option value="All">Everything it checked</option>
          </select>
        </div>
        {runs.length === 0 && <p className="en-empty">{loading ? 'Loading…' : filter === 'All' ? 'It has not checked any posts yet.' : 'Nothing worth a reply yet. New picks show up here on their own.'}</p>}
        {runs.map((run) => <Pick key={run.id} run={run} onOpenPost={onOpenPost} onNotify={onNotify}
          post={posts.find((p) => run.x_post_id && (p.xPostId || p.tweetUrl?.match(/status\/(\d+)/)?.[1]) === run.x_post_id)} />)}
      </section>}

      {tab === 'brief' && <section className="en-card en-read" aria-label="Daily brief">
        {today ? <>
          <small className="fx-meta">{dayName(today.day)}</small>
          <h3>{today.content.headline || 'Daily brief'}</h3>
          {briefBody(today)}
          {today.delivered.length > 0 && <p className="en-sub">Also sent to {today.delivered.join(', ')}.</p>}
        </> : <p className="en-empty">No brief yet. The agent writes one every night, with what is rising and what we could say.</p>}
        {older.map((brief) => <details className="en-more" key={brief.day}><summary>{dayName(brief.day)}: {brief.content.headline || 'Daily brief'}</summary>{briefBody(brief)}</details>)}
      </section>}

      {tab === 'playbook' && <section className="en-card en-read" aria-label="Playbook">
        <h3>What it tells itself to do</h3>
        <p className="en-sub">The agent rewrites these rules every night from what worked. It follows them when it picks posts and writes replies.</p>
        {!selected && <p className="en-empty">No playbook yet. The first one comes after a night with enough results.</p>}
        {selected && <>
          {books.versions.length > 1 && <div className="en-row">
            <select aria-label="Playbook version" value={selected.version} onChange={(e) => setVersion(Number(e.target.value))}>
              {books.versions.map((book) => <option key={book.version} value={book.version}>{dayName(book.day)}, version {book.version}{book.version === books.active?.version ? ' (in use)' : ''}</option>)}
            </select>
            {isAdmin && selected.version !== books.active?.version && <button type="button" className="fx-pill" disabled={busy} onClick={() => void action(async () => {
              const result = await agent.activate(selected.version);
              setBooks(result);
              onNotify(result.available ? 'The agent now follows this version' : 'This version cannot be used yet');
            })}>Use this version</button>}
          </div>}
          {selected.content.summary && <p>{selected.content.summary}</p>}
          {!!selected.content.rules?.length && <><h4>Do</h4><ul className="en-rules">{selected.content.rules.map((rule, i) => <li key={i}><b>{rule.rule}</b><small>{rule.evidence}</small></li>)}</ul></>}
          {!!selected.content.avoid?.length && <><h4>Avoid</h4><ul>{selected.content.avoid.map((item, i) => <li key={i}>{item}</li>)}</ul></>}
          {!!selected.content.replyStyles?.length && <><h4>How to reply</h4><ul className="en-rules">{selected.content.replyStyles.map((style, i) => <li key={i}><b>{style.style}</b><small>{style.when}</small></li>)}</ul></>}
          {!!selected.content.hotTopics?.length && <><h4>Topics to watch</h4><p>{selected.content.hotTopics.join(', ')}</p></>}
          {!!selected.content.watchAccounts?.length && <><h4>Accounts to watch</h4><p>{selected.content.watchAccounts.join(', ')}</p></>}
        </>}
      </section>}

      {tab === 'results' && <section className="en-card en-read" aria-label="Results">
        <h3>The last 7 days</h3>
        {!stats.viralPosts && stats.precision == null ? <p className="en-empty">No results yet. They appear about a day after the agent picks a post.</p> : <dl className="en-facts plain">
          <div><dd>{count(stats.caughtViralPosts)} of {count(stats.viralPosts)}</dd><dt>viral posts picked in time{stats.recall != null && ` (${pct(stats.recall)})`}</dt></div>
          <div><dd>{pct(stats.precision)}</dd><dt>of its High and Urgent picks went viral</dt></div>
        </dl>}
        {missed.length > 0 && <><h4>Viral posts it missed</h4><ul className="en-rules">{missed.map((item) => <li key={item.postId}><b>{at(item.untrusted_text.handle)}</b><small className="en-clip">{item.untrusted_text.text}</small></li>)}</ul>
          <p className="en-sub">It uses these to improve its playbook.</p></>}
      </section>}

      {tab === 'settings' && isAdmin && settings && <form className="en-card en-form" onSubmit={(e) => { e.preventDefault(); void action(() => save(settings)); }}>
        <h3>Daily limits</h3>
        {([
          ['agentDailyBudgetUsd', 'Most it may spend (USD)', 'It stops for the day when this is used up.', 1000, 0.01],
          ['agentTriageDailyLimit', 'Quick checks', 'Is this post worth a closer look?', 10000, 1],
          ['agentDeepDailyLimit', 'Close looks', 'Research and reply writing. These cost the most.', 10000, 1],
        ] as const).map(([key, label, hint, max, step]) => <label key={key}><span><b>{label}</b><small>{hint}</small></span><input type="number" required min={0} max={max} step={step}
          value={Number.isNaN(settings[key]) ? '' : settings[key]} onChange={(e) => setSettings({ ...settings, [key]: e.target.valueAsNumber })} /></label>)}
        <label><span><b>Alert us from</b><small>{showAlerts ? `Sent to ${status?.channels.join(', ')}.` : 'Picks show in the app. No chat app is connected for alerts.'}</small></span><select value={settings.agentAlertMinPriority}
          onChange={(e) => setSettings({ ...settings, agentAlertMinPriority: Number(e.target.value) })}>
          {[1, 2, 3].map((priority) => <option key={priority} value={priority}>{PRIORITY[priority]}</option>)}
        </select></label>
        <div className="en-row">
          <button type="button" className="fx-pill ghost" disabled={busy} title="Grades results, rewrites the playbook and writes a new brief" onClick={() => void action(async () => {
            const result = await agent.runNightly();
            onNotify(!result.available || result.result == null ? 'There was nothing to update yet' : 'Playbook and brief updated');
          })}>{busy ? 'Working…' : 'Update playbook and brief now'}</button>
          <button type="submit" className="fx-pill" disabled={busy}>Save</button>
        </div>
      </form>}
    </div>
  );
};
