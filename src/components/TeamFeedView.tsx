import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Lightbulb, Link2, Loader2, MessageCircle, PenLine, Send, Trash2 } from 'lucide-react';
import { FeedItem, NoteKind, TeamMember, TeamNote, TweetPost, WorkItem } from '../types';
import { teamFeed } from '../utils/engineClient';
import { formatCountdown } from '../utils/replyHelpers';
import { Avatar, Body, errorText, NoteList, PersonAvatar, platformInfo, ReplyBox, Row, safeLink, shortTime, Tag } from './FeedParts';

const REFRESH_MS = 15_000;
const TABS = [['all', 'All'], ['claimed', 'Claimed'], ['posted', 'Posted'], ['suggestions', 'Suggestions'], ['ideas', 'Ideas']] as const;

interface CommonProps {
  actor: TeamMember;
  teamMembers: TeamMember[];
  onNotify: (message: string) => void;
}

/** The original post, embedded the way X shows a quoted post. */
const Quote: React.FC<{ work: WorkItem; onOpen: () => void }> = ({ work: w, onOpen }) => (
  <button type="button" className="fx-quote" onClick={onOpen}>
    <span className="fx-head">
      <Avatar name={w.post.authorName || w.post.handle || '?'} size="small" platform={w.platform} />
      <strong>{w.post.authorName || w.post.handle || platformInfo(w.platform).name}</strong>
      <span className="fx-meta">{w.post.handle}</span>
      {w.post.postedAt && <span className="fx-time">· {shortTime(w.post.postedAt)}</span>}
    </span>
    <span className="fx-quote-text">{w.post.text || w.label || w.tweetUrl}</span>
  </button>
);

const Entry: React.FC<CommonProps & { item: FeedItem; now: number; onChanged: () => void; onOpenWork: (work: WorkItem) => void }> = ({ item, now, actor, teamMembers, onNotify, onChanged, onOpenWork }) => {
  const [writing, setWriting] = useState(false);
  const { work: w, note, replies } = item;
  const list = <NoteList notes={replies} actor={actor} teamMembers={teamMembers} onNotify={onNotify} onChanged={onChanged} />;
  const send = (add: (text: string) => Promise<unknown>) => async (text: string) => { await add(text); setWriting(false); onChanged(); };

  if (w) {
    const site = platformInfo(w.platform);
    const mine = w.ownerId === actor.id;
    const open = () => onOpenWork(w);
    const who = w.ownerName || 'A teammate';
    const approver = teamMembers.find((m) => m.id === w.approverId)?.name;
    const live = w.status === 'Replied';
    const waiting = w.status === 'Pending approval';
    const approved = w.status === 'Claimed' && Boolean(w.handoffAt);
    const claimed = w.status === 'Claimed' && !approved && w.lockUntil > now;
    const actions = (
      <div className="fx-actions">
        {mine && w.status === 'Claimed' ? <button type="button" className="fx-act strong" onClick={open}><PenLine size={17} /> {approved ? 'Finish posting' : 'Write reply'}</button>
          : <button type="button" className="fx-act" aria-expanded={writing} onClick={() => setWriting((v) => !v)}><MessageCircle size={17} /> Suggest a reply</button>}
        {waiting && actor.role === 'Admin' && !mine && <button type="button" className="fx-act strong" onClick={open}><Send size={16} /> Review</button>}
        {live && safeLink(w.proofUrl) && <a className="fx-act" href={safeLink(w.proofUrl)} target="_blank" rel="noreferrer"><ExternalLink size={16} /> View reply</a>}
        <a className="fx-act" href={safeLink(w.tweetUrl)} target="_blank" rel="noreferrer"><ExternalLink size={16} /> Open on {site.name}</a>
      </div>
    );
    return (
      <article className="fx-entry">
        {live || waiting || approved || claimed ? (
          <Row name={who} time={shortTime(live && w.doneAt ? w.doneAt : item.lastMs)} meta={live ? `replied on ${site.name}` : ''} avatar={<PersonAvatar id={w.ownerId} name={who} team={teamMembers} />} line={replies.length > 0}
            tag={live ? <Tag tone="green">Live</Tag> : waiting ? <Tag tone="amber">Waiting for approval</Tag> : approved ? <Tag tone="amber">Approved, not sent yet</Tag> : <Tag tone="coral">Claimed · {formatCountdown(w.lockUntil - now)}</Tag>}>
            {claimed ? <div className="fx-text soft">{mine ? 'You are writing a reply to this post.' : 'Is writing a reply to this post. Got an idea for it?'}</div> : <Body text={w.draftText || ''} />}
            <Quote work={w} onOpen={open} />
            {live && approver && <div className="fx-note">Approved by {approver}{w.replyAccount ? ` · sent from ${w.replyAccount}` : ''}</div>}
            {actions}
          </Row>
        ) : (
          <Row name={w.post.authorName || w.post.handle || site.name} meta={w.post.handle} time={shortTime(w.post.postedAt)} avatar={<Avatar name={w.post.authorName || w.post.handle || '?'} platform={w.platform} />} line={replies.length > 0} tag={<Tag>Free to claim</Tag>} onClick={open}>
            <Body text={w.post.text || w.label || w.tweetUrl} />
            {actions}
          </Row>
        )}
        {list}
        {writing && <ReplyBox actor={actor} autoFocus label={w.ownerName && !mine ? `Suggest a reply for ${w.ownerName}` : 'Suggest a reply'} button="Suggest" max={w.platform === 'x' ? 280 : 1000} onNotify={onNotify}
          onSend={send((text) => teamFeed.add({ kind: 'reply', text, post: { ...w.post, platform: w.platform, tweetUrl: w.tweetUrl, xPostId: w.xPostId || undefined } }))} />}
      </article>
    );
  }
  if (!note) return null;
  const link = safeLink(note.link);
  const site = platformInfo(note.platform);
  return (
    <article className="fx-entry">
      <Row name={note.userName} time={shortTime(note.at)} meta={note.kind === 'shared' ? `posted on ${site.name}` : ''} avatar={<PersonAvatar id={note.userId} name={note.userName} team={teamMembers} />} line={replies.length > 0}
        tag={note.kind === 'idea' ? <Tag tone="coral"><Lightbulb size={12} /> Idea</Tag> : <Tag tone="green">Live</Tag>}>
        <Body text={note.text} />
        {link && <a className="fx-linkcard" href={link} target="_blank" rel="noreferrer"><Avatar name={site.name} mark={site.mark} color={site.color} size="small" /><span><strong>{site.name}</strong><small>{link.replace(/^https?:\/\/(www\.)?/, '')}</small></span><ExternalLink size={15} /></a>}
        <div className="fx-actions">
          <button type="button" className="fx-act" aria-expanded={writing} onClick={() => setWriting((v) => !v)}><MessageCircle size={17} /> Comment</button>
          {(note.userId === actor.id || actor.role === 'Admin') && <button type="button" className="fx-act" onClick={() => void teamFeed.remove(note.id).then(() => onNotify('Deleted')).catch((err) => onNotify(errorText(err))).finally(onChanged)}><Trash2 size={16} /> Delete</button>}
        </div>
      </Row>
      {list}
      {writing && <ReplyBox actor={actor} autoFocus label="Write a comment" button="Comment" max={1000} onNotify={onNotify} onSend={send((text) => teamFeed.add({ kind: 'reply', text, thread: note.threadKey }))} />}
    </article>
  );
};

const Composer: React.FC<Omit<CommonProps, 'teamMembers'> & { onPosted: () => Promise<void> }> = ({ actor, onNotify, onPosted }) => {
  const [kind, setKind] = useState<Exclude<NoteKind, 'reply'>>('idea');
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const [showLink, setShowLink] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (box.current) { box.current.style.height = 'auto'; box.current.style.height = `${box.current.scrollHeight}px`; } }, [text]);
  const needsLink = kind === 'shared';
  const share = async () => {
    setBusy(true);
    try {
      await teamFeed.add({ kind, text, link });
      setText('');
      setLink('');
      setShowLink(false);
      onNotify(kind === 'idea' ? 'Idea shared with the team' : 'Shared with the team');
      await onPosted();
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fx-row fx-compose">
      <Avatar name={actor.name} mark={actor.initials} color={actor.avatarColor} />
      <div className="fx-main">
        <textarea ref={box} rows={1} maxLength={3000} aria-label={needsLink ? 'What you posted' : 'Post idea'} placeholder={needsLink ? 'What did you post?' : 'What should we post about?'} value={text} onChange={(e) => setText(e.target.value)} />
        {(needsLink || showLink) && <input type="url" maxLength={1000} aria-label="Link" placeholder={needsLink ? 'Paste the link to your post' : 'Paste a link'} value={link} onChange={(e) => setLink(e.target.value)} />}
        <div className="fx-tools">
          <button type="button" aria-pressed={!needsLink} onClick={() => setKind('idea')}><Lightbulb size={16} /> Idea</button>
          <button type="button" aria-pressed={needsLink} onClick={() => setKind('shared')}><Send size={15} /> I posted this</button>
          {!needsLink && <button type="button" className="fx-icon" aria-pressed={showLink} aria-label="Add a link" title="Add a link" onClick={() => setShowLink((v) => !v)}><Link2 size={17} /></button>}
          <button type="button" className="fx-pill" disabled={busy || !text.trim() || (needsLink && !link.trim())} onClick={() => void share()}>Share</button>
        </div>
      </div>
    </div>
  );
};

interface TeamFeedViewProps extends CommonProps {
  posts: TweetPost[];
  nowMs: number;
  onOpenWork: (work: WorkItem) => void;
  onOpenPost: (id: number) => void;
}

export const TeamFeedView: React.FC<TeamFeedViewProps> = ({ posts, actor, teamMembers, nowMs, onNotify, onOpenWork, onOpenPost }) => {
  const [tab, setTab] = useState<string>('all');
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const size = useRef(20);
  const asked = useRef(0);

  // Always loads the whole visible part again, so changed and deleted entries stay right.
  const load = useCallback(async () => {
    const ask = ++asked.current;
    try {
      const res = await teamFeed.list(tab, size.current);
      if (ask !== asked.current) return;
      setItems(res.items);
      setMore(res.more);
      setError('');
    } catch (err) {
      if (ask === asked.current) setError(errorText(err));
    }
  }, [tab]);

  useEffect(() => {
    size.current = 20;
    setItems(null);
    void load();
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => { asked.current += 1; clearInterval(t); };
  }, [load]);

  const working = posts.filter((p) => p.status === 'Claimed' && (p.handoffAt || p.lockUntil > nowMs));
  const waiting = posts.filter((p) => p.status === 'Pending approval');
  const side = (list: TweetPost[], empty: string) => (list.length === 0 ? <p>{empty}</p> : list.slice(0, 5).map((p) => {
    const name = teamMembers.find((m) => m.id === p.ownerId)?.name || p.ownerName || 'Teammate';
    return (
      <button key={p.id} type="button" className="fx-side-row" onClick={() => onOpenPost(p.id)}>
        <PersonAvatar id={p.ownerId} name={name} team={teamMembers} size="small" />
        <span><strong>{name}</strong><small>{p.text || p.tweetUrl}</small></span>
        {p.status === 'Claimed' && !p.handoffAt && <time>{formatCountdown(p.lockUntil - nowMs)}</time>}
      </button>
    );
  }));

  return (
    <div className="fx-layout">
      <div className="fx-column">
        <header className="fx-top">
          <h2>Team Feed</h2>
          <div className="fx-tabs" role="tablist" aria-label="Team Feed">
            {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}><span>{label}</span></button>)}
          </div>
        </header>
        <Composer actor={actor} onNotify={onNotify} onPosted={load} />
        {error && <div role="alert" className="fx-empty">{error}</div>}
        {!items && !error && <div className="fx-empty"><Loader2 size={22} className="spin-icon" aria-label="Loading" /></div>}
        {items?.length === 0 && <div className="fx-empty"><strong>Nothing here yet</strong>Claimed posts, live replies, suggestions and ideas from your team show up here.</div>}
        {items?.map((item) => <Entry key={item.key} item={item} now={nowMs} actor={actor} teamMembers={teamMembers} onNotify={onNotify} onChanged={() => void load()} onOpenWork={onOpenWork} />)}
        {more && <button type="button" className="fx-more" onClick={() => { size.current += 30; void load(); }}>Show more</button>}
      </div>
      <aside className="fx-side">
        <section><h3>Working now</h3>{side(working, 'Nobody is writing a reply right now.')}</section>
        <section><h3>Waiting for approval</h3>{side(waiting, 'No drafts are waiting.')}</section>
      </aside>
    </div>
  );
};

/** Inside a post: what teammates suggest, and a box to suggest a reply for whoever is writing it. */
export const SuggestionPanel: React.FC<CommonProps & { threadKey: string; refreshKey: unknown; forName: string; max: number; canSuggest: boolean; onSuggest: (text: string) => Promise<unknown>; onUse?: (note: TeamNote) => void }> = ({ threadKey, refreshKey, forName, max, canSuggest, onSuggest, ...rest }) => {
  const [notes, setNotes] = useState<TeamNote[]>([]);
  const load = useCallback(() => teamFeed.notes(threadKey).then((r) => setNotes(r.notes)).catch(() => {}), [threadKey]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  if (!canSuggest && notes.length === 0) return null;
  return (
    <section className="fx-panel" aria-label="Team suggestions">
      <h3>Team suggestions{notes.length > 0 && ` · ${notes.length}`}</h3>
      <NoteList {...rest} notes={notes} onChanged={() => void load()} />
      {canSuggest && <ReplyBox label={forName ? `Suggest a reply for ${forName}` : 'Suggest a reply'} button="Suggest" max={max} actor={rest.actor} onNotify={rest.onNotify} onSend={async (text) => { await onSuggest(text); await load(); }} />}
    </section>
  );
};
