import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowBigUp, ExternalLink, Hand, Loader2, MessageCircle, MessageSquare, RefreshCw, Search, Share2, TrendingUp } from 'lucide-react';
import { TeamMember, TweetPost, WorkItem, WorldFeed, WorldItem } from '../types';
import { engine, teamFeed, workAction, world } from '../utils/engineClient';
import { formatCompactNumber } from '../utils/replyHelpers';
import { Avatar, Body, errorText, platformInfo, PLATFORMS, ReplyBox, Row, safeLink, shortTime, Tag } from './FeedParts';

const TABS = ['all', 'reddit', 'linkedin', 'hackernews', 'news', 'bluesky', 'quora', 'youtube', 'tiktok', 'instagram', 'producthunt'];
const PAGE = 30;

/** The post as the rest of the app knows it, so it can be claimed, answered and approved like one from X. */
const asPost = (i: WorldItem): Partial<TweetPost> & Pick<TweetPost, 'tweetUrl'> => ({
  tweetUrl: i.url, platform: i.platform, authorName: i.author || i.community, handle: i.author ? i.community : '', text: [i.title, i.text].filter(Boolean).join('\n\n'),
  postedAt: i.at, likes: i.likes || 0, replies: i.comments || 0, reposts: 0, views: 0,
});

interface WorldFeedViewProps {
  actor: TeamMember;
  onNotify: (message: string) => void;
  onOpenWork: (work: WorkItem) => void;
}

const Item: React.FC<WorldFeedViewProps & { item: WorldItem; onChanged: () => void }> = ({ item: i, actor, onNotify, onOpenWork, onChanged }) => {
  const [box, setBox] = useState<'suggest' | 'share' | null>(null);
  const [busy, setBusy] = useState(false);
  const site = platformInfo(i.platform);
  const w = i.work;
  const taken = w && w.status !== 'New';
  const mine = w?.ownerId === actor.id;
  const claim = async () => {
    setBusy(true);
    try {
      const work = await workAction('claim', asPost(i));
      if (work) onOpenWork(work);
      onNotify('Claimed for 15 minutes');
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  const toggle = (next: 'suggest' | 'share') => setBox((v) => (v === next ? null : next));
  return (
    <article className="fx-entry">
      <Row name={i.author || i.community} meta={i.author ? i.community : ''} time={shortTime(i.at)} avatar={<Avatar name={site.name} mark={site.mark} color={site.color} />}
        tag={i.rising ? <Tag tone="coral"><TrendingUp size={12} /> Taking off</Tag> : null}>
        <Body text={i.title} />
        {i.text && <div className="fx-sub"><Body text={i.text} max={200} /></div>}
        {(taken || i.topics.length > 0) && (
          <div className="fx-tags">
            {taken && <button type="button" onClick={() => onOpenWork(w)}><Tag tone={w.status === 'Replied' ? 'green' : 'amber'}>{w.status === 'Replied' ? `${w.ownerName} replied` : `${mine ? 'You are' : `${w.ownerName} is`} on this`}</Tag></button>}
            {i.topics.slice(0, 2).map((t) => <Tag key={t}>{t}</Tag>)}
          </div>
        )}
        <div className="fx-actions">
          {!taken && <button type="button" className="fx-act strong" disabled={busy} onClick={() => void claim()}><Hand size={17} /> Claim</button>}
          {taken && mine && w.status === 'Claimed' && <button type="button" className="fx-act strong" onClick={() => onOpenWork(w)}><Hand size={17} /> Continue</button>}
          <button type="button" className="fx-act" aria-expanded={box === 'suggest'} onClick={() => toggle('suggest')}><MessageCircle size={17} /> Suggest{w && w.suggestions > 0 ? ` ${w.suggestions}` : ''}</button>
          <button type="button" className="fx-act" aria-expanded={box === 'share'} onClick={() => toggle('share')}><Share2 size={16} /> Share</button>
          {i.likes !== null && <span className="fx-act count" title="Likes and comments"><ArrowBigUp size={18} /> {formatCompactNumber(i.likes)} <MessageSquare size={15} /> {formatCompactNumber(i.comments || 0)}</span>}
          <a className="fx-act" href={safeLink(i.url)} target="_blank" rel="noreferrer" aria-label={`Open on ${site.name}`} title={`Open on ${site.name}`}><ExternalLink size={16} /></a>
        </div>
      </Row>
      {box === 'suggest' && <ReplyBox key="suggest" actor={actor} autoFocus label={taken && !mine ? `Suggest a reply for ${w.ownerName}` : 'Suggest a reply'} button="Suggest" max={1000} onNotify={onNotify}
        onSend={async (text) => { await teamFeed.add({ kind: 'reply', text, post: asPost(i) }); setBox(null); onNotify('Suggested. Your team can see it in the Team Feed.'); onChanged(); }} />}
      {box === 'share' && <ReplyBox key="share" actor={actor} autoFocus label="Tell the team why this matters" button="Share" max={1000} onNotify={onNotify}
        onSend={async (text) => { await teamFeed.add({ kind: 'idea', text, link: i.url }); setBox(null); onNotify('Shared to the Team Feed'); }} />}
    </article>
  );
};

const Follows: React.FC<{ follows: WorldFeed['follows']; onNotify: (message: string) => void; onSaved: () => void }> = ({ follows, onNotify, onSaved }) => {
  const [open, setOpen] = useState(false);
  const [subs, setSubs] = useState('');
  const [words, setWords] = useState('');
  const [budget, setBudget] = useState('');
  const [reddit, setReddit] = useState(true);
  const list = (value: string) => value.split(/[\n,]/).map((v) => v.trim()).filter(Boolean);
  const save = async () => {
    try {
      await engine.updateSettings({ worldSubreddits: list(subs), worldKeywords: list(words), redditDailyBudgetUsd: Number(budget) || 0, redditEnabled: reddit });
      setOpen(false);
      onNotify('Saved. New posts arrive over the next few minutes.');
      onSaved();
    } catch (err) {
      onNotify(errorText(err));
    }
  };
  if (!open) return <button type="button" className="fx-pill ghost" onClick={() => { setSubs(follows.subreddits.join(', ')); setWords(follows.keywords.join(', ')); setBudget(String(follows.redditDailyBudgetUsd)); setReddit(follows.redditEnabled); setOpen(true); }}>Edit</button>;
  return (
    <div className="fx-form">
      <label>Keywords<textarea rows={3} value={words} onChange={(e) => setWords(e.target.value)} /></label>
      <label>Subreddits<textarea rows={3} value={subs} onChange={(e) => setSubs(e.target.value)} /></label>
      <label className="check"><input type="checkbox" checked={reddit} onChange={(e) => setReddit(e.target.checked)} /> Read Reddit</label>
      <label>Most to spend on Reddit per day ($)<input type="number" min={0} max={20} step={0.5} value={budget} onChange={(e) => setBudget(e.target.value)} /></label>
      <div className="fx-small"><button type="button" className="fx-pill" onClick={() => void save()}>Save</button><button type="button" className="fx-pill ghost" onClick={() => setOpen(false)}>Cancel</button></div>
    </div>
  );
};

export const WorldFeedView: React.FC<WorldFeedViewProps> = ({ actor, onNotify, onOpenWork }) => {
  const [platform, setPlatform] = useState('all');
  const [sort, setSort] = useState<'top' | 'latest'>('top');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<WorldFeed | null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const size = useRef(PAGE);
  const asked = useRef(0);

  useEffect(() => { const t = setTimeout(() => setSearch(typed.trim()), 350); return () => clearTimeout(t); }, [typed]);

  const load = useCallback(async () => {
    const ask = ++asked.current;
    try {
      const res = await world.list({ platform, sort, search, limit: size.current });
      if (ask !== asked.current) return;
      setData(res);
      setError('');
    } catch (err) {
      if (ask === asked.current) setError(errorText(err));
    }
  }, [platform, sort, search]);
  const latestLoad = useRef(load);
  latestLoad.current = load;

  useEffect(() => { size.current = PAGE; setData((d) => d && { ...d, items: [] }); void load(); }, [load]);

  // The server reads only the sites that are due, so asking every minute costs nothing extra.
  const read = useCallback(async (loud = false) => {
    setReading(true);
    try {
      const { added } = await world.refresh();
      if (loud) onNotify(added ? `${added} new posts` : 'You are up to date');
      await latestLoad.current();
    } catch (err) {
      if (loud) onNotify(errorText(err));
    } finally {
      setReading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    void read();
    const t = setInterval(() => { if (!document.hidden) void read(); }, 60_000);
    return () => clearInterval(t);
  }, [read]);

  const status = data?.sources.find((s) => s.platform === platform);
  const notConnected = status?.connect && 'Reddit needs a key before it can be read. Add TREG_TOKEN to the server settings.';
  return (
    <div className="fx-layout">
      <div className="fx-column">
        <header className="fx-top">
          <div className="fx-title">
            <h2>World Feed</h2>
            <div className="fx-sort" role="group" aria-label="Order">
              <button type="button" aria-pressed={sort === 'top'} onClick={() => setSort('top')}>Top</button>
              <button type="button" aria-pressed={sort === 'latest'} onClick={() => setSort('latest')}>Latest</button>
            </div>
            <button type="button" className="fx-icon" aria-label="Look for new posts" title="Look for new posts" disabled={reading} onClick={() => void read(true)}><RefreshCw size={17} className={reading ? 'spin-icon' : ''} /></button>
          </div>
          <div className="fx-tabs scroll" role="tablist" aria-label="Sites">
            {TABS.map((id) => (
              <button key={id} type="button" role="tab" aria-selected={platform === id} onClick={() => setPlatform(id)}>
                <span>{id !== 'all' && <i style={{ background: PLATFORMS[id].color }}>{PLATFORMS[id].mark}</i>}{id === 'all' ? 'All' : PLATFORMS[id].name}</span>
              </button>
            ))}
          </div>
        </header>
        {error && <div role="alert" className="fx-empty">{error}</div>}
        {data?.items.map((item) => <Item key={item.id} item={item} actor={actor} onNotify={onNotify} onOpenWork={onOpenWork} onChanged={() => void load()} />)}
        {!error && (!data || data.items.length === 0) && (
          <div className="fx-empty">
            {notConnected ? <><strong>Reddit is not connected yet</strong>{notConnected}</>
              : !data || reading ? <><Loader2 size={22} className="spin-icon" /> Reading the latest posts</>
                : <><strong>No posts found</strong>{search ? 'Try another word.' : status?.off ? 'Reading Reddit is switched off.' : status?.error || 'New posts show up here as they are found.'}</>}
          </div>
        )}
        {data?.more && data.items.length < 200 && <button type="button" className="fx-more" onClick={() => { size.current = Math.min(200, size.current + PAGE); void load(); }}>Show more</button>}
      </div>
      <aside className="fx-side">
        <label className="fx-search"><Search size={16} /><input type="search" aria-label="Search the World Feed" placeholder="Search posts" value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
        {data && (
          <>
            <section>
              <h3>Following</h3>
              <div className="fx-tags">{data.follows.keywords.map((k) => <Tag key={k}>{k}</Tag>)}{data.follows.redditEnabled && data.follows.subreddits.map((s) => <Tag key={s}>r/{s}</Tag>)}</div>
              {actor.role === 'Admin' && <Follows follows={data.follows} onNotify={onNotify} onSaved={() => void read()} />}
            </section>
            <section>
              <h3>Sites</h3>
              {data.sources.map((s) => (
                <button key={s.platform} type="button" className="fx-side-row" onClick={() => setPlatform(s.platform)} title={s.error || undefined}>
                  <Avatar name={platformInfo(s.platform).name} mark={platformInfo(s.platform).mark} color={platformInfo(s.platform).color} size="small" />
                  <span><strong>{platformInfo(s.platform).name}</strong></span>
                  <time className={s.connect || s.error ? 'bad' : ''}>{s.off ? 'Off' : s.connect ? 'Needs key' : s.error ? 'Problem' : s.lastReadAt ? shortTime(s.lastReadAt) : 'Soon'}</time>
                </button>
              ))}
              {data.follows.redditEnabled && !data.sources.some((s) => s.connect) && <p>Reddit today: ${data.follows.redditSpentUsd.toFixed(2)} of ${data.follows.redditDailyBudgetUsd.toFixed(2)}</p>}
            </section>
          </>
        )}
      </aside>
    </div>
  );
};
