import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, Loader2, Search } from 'lucide-react';
import { PostedItem, PostedPage, TeamMember, TweetPost } from '../types';
import { activity, isOnX, workKey } from '../utils/engineClient';
import { formatCompactNumber } from '../utils/replyHelpers';
import { SavedReference } from './ReferenceCard';
import { Avatar, Body, dayLabel, errorText, platformInfo, safeLink } from './FeedParts';

interface PostHistoryViewProps {
  posts: TweetPost[];
  teamMembers: TeamMember[];
  onNotify: (message: string) => void;
}

/** Replies sent before the server kept a history are only in this browser's list. */
const olderReplies = (posts: TweetPost[]): PostedItem[] => posts
  .filter((p) => p.status === 'Replied' && p.proofUrl && !p.proofUrl.includes('/intent/'))
  .map((p) => ({
    id: -p.id, at: null, platform: p.platform || (isOnX(p) ? 'x' : 'web'), text: p.draftText || '', url: p.proofUrl || null, account: p.replyAccount === '@company_official' ? null : p.replyAccount,
    writerId: p.ownerId, writerName: p.ownerName || null, approverId: p.approverId ?? null, postKey: workKey(p), postUrl: p.tweetUrl, postLabel: `${p.handle}: ${p.text}`.slice(0, 140),
  }));

/** Everything that went live from this app: what was said, where, from which account and by whom. */
export const PostHistoryView: React.FC<PostHistoryViewProps> = ({ posts, teamMembers, onNotify }) => {
  const [platform, setPlatform] = useState('');
  const [account, setAccount] = useState('');
  const [userId, setUserId] = useState('');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<PostedPage | null>(null);
  const [error, setError] = useState('');
  const size = useRef(30);
  const asked = useRef(0);

  useEffect(() => { const t = setTimeout(() => setSearch(typed.trim()), 350); return () => clearTimeout(t); }, [typed]);
  const load = useCallback(async () => {
    const ask = ++asked.current;
    try {
      const res = await activity.posted({ platform, account, userId, search, limit: size.current });
      if (ask === asked.current) { setData(res); setError(''); }
    } catch (err) {
      if (ask === asked.current) setError(errorText(err));
    }
  }, [platform, account, userId, search]);
  useEffect(() => {
    size.current = 30;
    void load();
    const t = setInterval(() => void load(), 20_000);
    return () => { asked.current += 1; clearInterval(t); };
  }, [load]);

  const known = new Set(data?.items.map((i) => i.postKey));
  const words = search.toLowerCase();
  const older = !data || data.more ? [] : olderReplies(posts).filter((i) => !known.has(i.postKey) && (!platform || i.platform === platform) && (!account || i.account === account)
    && (!userId || i.writerId === Number(userId)) && (!words || `${i.text} ${i.postLabel}`.toLowerCase().includes(words)));
  const items = [...(data?.items || []), ...older];
  const nameOf = (id: number | null, name?: string | null) => name || teamMembers.find((m) => m.id === id)?.name;
  const filtered = Boolean(platform || account || userId || search);
  let day = '';

  return (
    <div className="ph-page">
      <div className="ph-filters">
        <label className="fx-search"><Search size={16} /><input type="search" aria-label="Search what was posted" placeholder="Search what was posted" value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
        <select aria-label="Site" value={platform} onChange={(e) => setPlatform(e.target.value)}><option value="">All sites</option>{data?.platforms.map((p) => <option key={p} value={p}>{platformInfo(p).name}</option>)}</select>
        <select aria-label="Account" value={account} onChange={(e) => setAccount(e.target.value)}><option value="">All accounts</option>{data?.accounts.map((a) => <option key={a}>{a}</option>)}</select>
        <select aria-label="Written by" value={userId} onChange={(e) => setUserId(e.target.value)}><option value="">Written by anyone</option>{teamMembers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
      </div>
      {data && <p className="ph-count">{data.total + older.length} {filtered ? 'found' : 'posted'}</p>}
      {error && <div role="alert" className="fx-empty">{error}</div>}
      {!data && !error && <div className="fx-empty"><Loader2 size={22} className="spin-icon" aria-label="Loading" /></div>}
      {data && items.length === 0 && <div className="fx-empty"><strong>{filtered ? 'Nothing found' : 'Nothing posted yet'}</strong>{filtered ? 'Try another word or filter.' : 'Every reply and post that goes live from this app is kept here.'}</div>}
      {items.map((i) => {
        const label = i.at ? dayLabel(i.at) : 'Earlier';
        const heading = label !== day;
        day = label;
        const site = platformInfo(i.platform);
        const writer = nameOf(i.writerId, i.writerName);
        const approver = nameOf(i.approverId);
        const live = safeLink(i.url);
        const original = safeLink(i.postUrl);
        return (
          <React.Fragment key={i.id}>
            {heading && <h3 className="day-label">{label}</h3>}
            <article className="ph-item">
              <Avatar name={site.name} mark={site.mark} color={site.color} />
              <div className="fx-main">
                <div className="fx-head">
                  <strong>{i.account || site.name}</strong>
                  <span className="fx-meta">{i.account && `on ${site.name}`}{i.at && ` · ${new Date(i.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}</span>
                </div>
                <Body text={i.text || 'The text was not saved.'} />
                <div className="ph-original">{i.postKey?.startsWith('note:own-') ? 'New post' : <>Reply to {original ? <a href={original} target="_blank" rel="noreferrer">{i.postLabel || 'the original post'}</a> : i.postLabel}</>}</div>
                <SavedReference from={i.from} />
                {i.result && <div className="ph-numbers">{i.result.gone ? 'No longer on X' : <><b>{formatCompactNumber(i.result.views ?? 0)}</b> views · <b>{formatCompactNumber(i.result.likes ?? 0)}</b> likes · <b>{formatCompactNumber(i.result.replies ?? 0)}</b> replies</>}</div>}
                <div className="ph-foot">
                  <span>{writer && <>Written by <b>{writer}</b></>}{approver && <> · Approved by <b>{approver}</b></>}</span>
                  <button type="button" className="fx-icon" aria-label="Copy the text" title="Copy the text" onClick={() => navigator.clipboard?.writeText(i.text).then(() => onNotify('Copied'), () => onNotify('Could not copy'))}><Copy size={15} /></button>
                  {live && <a className="fx-pill ghost" href={live} target="_blank" rel="noreferrer">View live <ExternalLink size={13} /></a>}
                </div>
              </div>
            </article>
          </React.Fragment>
        );
      })}
      {data?.more && size.current < 200 && <button type="button" className="fx-more" onClick={() => { size.current = Math.min(200, size.current + 50); void load(); }}>Show older</button>}
    </div>
  );
};
