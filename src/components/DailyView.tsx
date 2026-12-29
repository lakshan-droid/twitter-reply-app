import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Send, Sparkles } from 'lucide-react';
import { ConnectedAccount, PostWindow, ReplyChance, TextCriterion, TodaysPlan, TweetPost } from '../types';
import { chanceOf, engine, ownPost, plan as api } from '../utils/engineClient';
import { charsLeft } from '../utils/sites';
import { Concept, needsMaking, outgoing } from './Concept';
import { Tabs } from './EngineParts';
import { errorText, safeLink } from './FeedParts';
import { ReferenceCard } from './ReferenceCard';
import { ReplyBadge } from './ReplyChance';
import { suggestion, SuggestionCard, useKept } from './SuggestionCard';

const hourLabel = (utc: number) => { const d = new Date(); d.setUTCHours(utc, 0, 0, 0); return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayOf = (ms: number) => { const days = Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000); return days === 0 ? '' : days === 1 ? 'tomorrow ' : days === -1 ? 'yesterday ' : `${new Date(ms).toLocaleDateString([], { weekday: 'long' })} `; };
const BASIS = { own: 'when posts of this account do best', field: 'when posts in our topics go viral most', fresh: '' };
/** Short: for the list of the day. */
const whenShort = (w: PostWindow) => (w.state === 'gone' ? 'Too late' : w.state === 'late' || w.state === 'now' ? 'Now' : `${dayOf(w.from).replace('tomorrow', 'Tomorrow')}${clock(w.from)}`);
const whenLong = (w: PostWindow) => (w.state === 'gone' ? 'Too late: the original is old by now.'
  : w.state === 'late' ? `Post it now, or before ${dayOf(w.until)}${clock(w.until)}. After that the original is old.`
  : w.state === 'now' ? `Post it now, before ${dayOf(w.to)}${clock(w.to)}` : `Post it ${dayOf(w.from)}between ${clock(w.from)} and ${clock(w.to)}`);
const X_LIMITS = [0, 1, 2, 5];

const SCORES: [TextCriterion, string][] = [['originality', 'original'], ['personality', 'our voice'], ['engagement', 'reactions'], ['human', 'sounds human'], ['safe', 'safe']];
const USED = { draft: 'is working on this', pending: 'sent this for approval', sending: 'sent this out', posted: 'posted this' };

const PlanIdea: React.FC<{
  name: string; idea: TodaysPlan['accounts'][number]['ideas'][number]; account: string; connected?: string; paused: boolean; others: string[]; onNotify: (message: string) => void; onKept: () => Promise<unknown>;
  onReject: (criterion: string, reason: string) => Promise<void>;
}> = ({ name, idea, account, connected, paused, others, onNotify, onKept, onReject }) => {
  const [item, setItem] = useKept(`plan:${name}`, suggestion(idea.text, idea.idea, idea.borrowed, idea.check, idea));
  const [busy, setBusy] = useState(false);
  const { source, used } = idea;
  const keep = async (action: 'save' | 'submit') => {
    setBusy(true);
    try {
      await ownPost(action, { text: outgoing(item.text, item, source.url), targets: [{ account: connected || account }], from: { url: source.url, author: source.author, draft: item.first, borrowed: item.borrowed, format: item.format, concept: item.concept, idea: idea.text } });
      onNotify(action === 'save' ? 'Saved to your drafts in New Post' : `Sent for approval, to go out as ${account}`);
      await onKept();
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="tp-idea">
      {idea.window && !used && <p className={`tp-when ${idea.window.state}`}><Clock size={14} aria-hidden="true" /> <b>{whenLong(idea.window)}</b> {(idea.window.state === 'later' || idea.window.state === 'now') && <small>{BASIS[idea.window.basis]}</small>}</p>}
      <SuggestionCard item={item} kind="post" title={idea.idea} account={account} url={source.url} source={idea.reference?.text || source.name} others={others} disabled={busy || Boolean(used)} onChange={setItem} onRejectPost={used ? undefined : onReject}>
        {used ? <span className="fx-meta">{used.by} {USED[used.status]}</span> : (
          <>
            <button type="button" className="fx-pill ghost" disabled={busy || !item.text.trim()} onClick={() => void keep('save')}>Save draft</button>
            <button type="button" className="fx-pill" disabled={busy || paused || !connected || needsMaking(item) || !item.text.trim() || charsLeft('x', outgoing(item.text, item, source.url).trim()) < 0} onClick={() => void keep('submit')}><Send size={14} /> Send for approval</button>
          </>
        )}
      </SuggestionCard>
      {idea.scores && item.text === idea.text && (
        <p className="tp-scores" title="Each point is scored from 0 to 10. Under 6 is rejected.">Passed: {SCORES.map(([id, label], n) => <React.Fragment key={id}>{n > 0 && ' · '}{label} <b>{idea.scores?.[id]}</b></React.Fragment>)}</p>
      )}
      <ReferenceCard reference={idea.reference} url={source.url} author={source.name} works={idea.works} fits={idea.why} borrowed={item.borrowed} />
    </div>
  );
};

/** The Daily Recommendations page: what each account could post today, who to answer, and what was rejected. */
export const DailyView: React.FC<{
  posts: TweetPost[]; chances: Record<string, ReplyChance>; accounts: ConnectedAccount[]; paused: boolean; isAdmin: boolean;
  onOpenPost: (id: number) => void; onNotify: (message: string) => void; onSaved: () => Promise<void>;
}> = ({ posts, chances, accounts, paused, isAdmin, onOpenPost, onNotify, onSaved }) => {
  const [data, setData] = useState<TodaysPlan | null>(null);
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try { setData(await api.get()); setError(''); } catch (err) { setError(errorText(err)); }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 5 * 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const write = async () => {
    setBusy('write');
    setError('');
    try { setData(await api.write()); } catch (err) { setError(errorText(err)); } finally { setBusy(''); }
  };
  const reject = async (from: string, url: string, criterion: string, reason: string) => {
    const next = await api.reject({ account: from, url, criterion, reason });
    setData(next);
    onNotify(next.note || 'Rejected. A new idea from another post took its place.');
  };
  const setLimit = async (usd: number) => {
    setBusy('limit');
    try {
      await engine.updateSettings({ briefReadsUsd: usd });
      await load();
      onNotify(usd ? `The engine now searches X each morning, for up to $${usd} a day` : 'The engine no longer searches X for this list');
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      setBusy('');
    }
  };
  const today = (data?.accounts ?? []).flatMap((a) => a.ideas.flatMap((i) => (i.window && !i.used ? [{ account: a.account, name: a.name, idea: i.idea, window: i.window, url: i.source.url }] : [])))
    .sort((a, b) => Number(a.window.state === 'gone') - Number(b.window.state === 'gone') || a.window.from - b.window.from);
  const mine = data?.accounts.find((a) => a.account === account) ?? data?.accounts[0];
  const connected = accounts.find((a) => a.name.toLowerCase() === mine?.account.toLowerCase());
  const out = data?.rejected.filter((x) => x.account === mine?.account) ?? [];
  const answer = mine ? posts
    .flatMap((post) => { const chance = chanceOf(chances, post); return post.status === 'New' && post.aiAccount?.toLowerCase() === mine.account.toLowerCase() && chance && chance.score >= 40 ? [{ post, chance }] : []; })
    .sort((a, b) => b.chance.score - a.chance.score).slice(0, 3) : [];

  return (
    <section className="atlas-card rc-card tp-card" aria-label="Daily recommendations">
      <header>
        <div>
          <h3>{data?.at ? `Written ${new Date(data.at).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}` : 'Today'}</h3>
          <p>{data?.at && data.looked ? `The engine looked at ${data.looked.toLocaleString()} posts and stories, and ${data.passed} passed. It wrote ${data.wrote} ideas from them and kept the best.` : 'Up to three post ideas for each account, built on posts that did unusually well.'}</p>
        </div>
        <button type="button" className="fx-pill ghost" disabled={Boolean(busy)} onClick={() => void write()}><Sparkles size={14} /> {busy === 'write' ? 'Writing' : data?.at ? 'New ideas' : 'Write ideas'}</button>
      </header>
      {busy === 'write' && <p className="np-hint" role="status">The engine writes ideas, checks them, and tries again where they were not good enough. This takes one to three minutes.</p>}
      {error && <p className="np-hint warn" role="alert">{error}</p>}
      {data && !data.at && !error && <p className="rc-none">There are no ideas for today yet. The engine writes them every morning when the background worker runs.</p>}
      {data && mine && (
        <>
          {today.length > 0 && (
            <ol className="tp-day" aria-label="When to post today">
              {today.map((t) => (
                <li key={`${t.account}:${t.url}`}><button type="button" onClick={() => setAccount(t.account)}><b>{whenShort(t.window)}</b><span>{t.name}</span><em>{t.idea}</em></button></li>
              ))}
            </ol>
          )}
          <Tabs label="Account" tabs={data.accounts.map((a) => ({ id: a.account, name: a.name, n: a.ideas.filter((i) => !i.used).length }))} value={mine.account} onChange={setAccount} />
          <p className="tp-line">
            <span>{mine.account}</span>
            {!mine.bestTime && mine.ideas.length > 0 && <span><Clock size={13} aria-hidden="true" /> We do not know the best hours of this account yet, so sooner is better.</span>}
            {mine.bestTime && mine.ideas.length === 0 && <span><Clock size={13} aria-hidden="true" /> Best time to post: {hourLabel(mine.bestTime.from)} to {hourLabel(mine.bestTime.to)} <small>({mine.bestTime.basis === 'own' ? 'from our own posts' : 'when posts in our topics go viral most'})</small></span>}
          </p>
          {mine.ideas.length === 0 && <p className="rc-none">Nothing good enough for this account today.</p>}
          {mine.ideas.length > 0 && <div className="tp-ideas">
            {mine.ideas.map((i) => (
              <PlanIdea key={`${data.at}:${mine.account}:${i.source.url}`} name={`${data.at}:${mine.account}:${i.source.url}`} idea={i} onReject={(criterion, reason) => reject(mine.account, i.source.url, criterion, reason)} account={mine.account} connected={connected?.name} paused={paused}
                others={mine.ideas.filter((x) => x !== i).map((x) => x.text)} onNotify={onNotify} onKept={() => Promise.all([load(), onSaved()])} />
            ))}
          </div>}
          {!connected && mine.ideas.length > 0 && <p className="np-hint">{mine.account} is not connected yet, so its ideas can only be saved as drafts.</p>}
          {answer.length > 0 && (
            <div className="tp-replies">
              <h4>Reply from this account</h4>
              {answer.map(({ post, chance }) => (
                <button key={post.id} type="button" onClick={() => onOpenPost(post.id)}><ReplyBadge chance={chance} /><span><b>{post.authorName}</b> {post.text}</span></button>
              ))}
            </div>
          )}
          {out.length > 0 && (
            <details className="tp-out">
              <summary>Rejected for this account ({out.length})</summary>
              <ul>
                {out.map((x) => (
                  <li key={`${x.source.url}:${x.text}`}>
                    <p>{x.text}</p>
                    <Concept format={x.format} concept={x.concept} />
                    <small><b>{x.label}</b>{x.by && ` (rejected by ${x.by})`}{x.why && `: ${x.why}`} <a href={safeLink(x.source.url)} target="_blank" rel="noreferrer">See the original</a></small>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {!mine.checked && <p className="rc-none">The persona of {mine.name} is a first draft that nobody has checked yet.</p>}
        </>
      )}
      {data && (
        <div className="tp-x">
          <p><b>New posts from X</b> {data.x.usd ? `One search each morning, for up to $${data.x.usd} a day.` : 'Off. The ideas come from posts someone fetched, and from the free sites.'}
            {data.x.last && <small>{data.x.last.error ? `The last search failed: ${data.x.last.error}` : `Last search ${new Date(data.x.last.at).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}: ${data.x.last.reads} posts for $${data.x.last.usd.toFixed(2)}, ${data.x.last.kept} worth keeping.`}</small>}</p>
          {isAdmin && (
            <label>Daily limit <select value={data.x.usd} disabled={Boolean(busy)} onChange={(e) => void setLimit(Number(e.target.value))}>
              {[...new Set([...X_LIMITS, data.x.usd])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>{v ? `$${v} a day` : 'Off'}</option>)}
            </select></label>
          )}
        </div>
      )}
    </section>
  );
};
