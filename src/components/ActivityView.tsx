import React, { useCallback, useEffect, useState } from 'react';
import { Ban, Check, Eye, ExternalLink, Hand, Lightbulb, LogIn, PenLine, RotateCcw, Send, Settings, Timer, Trash2, Undo2, Users, X } from 'lucide-react';
import { ActivityEvent, ActivityPerson, TeamMember } from '../types';
import { activity, workAction } from '../utils/engineClient';
import { dayLabel, errorText, PersonAvatar, safeLink } from './FeedParts';

const REFRESH_MS = 15_000;
const str = (value: unknown) => (typeof value === 'string' ? value : '');

function ago(iso: string | null): string {
  if (!iso) return 'never';
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  if (min < 24 * 60) return `${Math.floor(min / 60)}h ago`;
  return `${Math.floor(min / 1440)}d ago`;
}

/** "Priya rejected Arun's draft": what follows the person's name. */
function sentence(e: ActivityEvent): string {
  const d = e.detail;
  const other = e.subjectName && e.subjectId !== e.userId ? e.subjectName : '';
  const whose = other ? `${other}'s` : 'their own';
  // A new post, not a reply to one.
  if (e.postKey?.startsWith('note:own-')) {
    switch (e.action) {
      case 'submitted': return 'sent a new post for approval';
      case 'rejected': return `sent back ${whose} new post`;
      case 'posted': return `approved and posted ${whose} new post${d.edited ? ' after editing it' : ''}`;
      case 'post_failed': return `could not post ${whose} new post`;
      case 'post_withdrawn': return 'took back a new post before it was approved';
      case 'draft_deleted': return 'deleted a draft of a new post';
    }
  }
  switch (e.action) {
    case 'opened': return 'opened a post';
    case 'added': return 'added a post to the feed';
    case 'claimed': return 'claimed a post';
    case 'released': return other ? `released ${whose} claim` : 'released their claim';
    case 'claim_expired': return `freed ${other ? `${whose}` : 'a'} claim after 15 minutes`;
    case 'draft_edited': return 'edited a draft';
    case 'submitted': return d.followUp ? 'sent a follow-up for approval' : 'sent a draft for approval';
    case 'rejected': return `sent back ${whose} draft`;
    case 'posted': if (e.platform !== 'x') return `posted ${whose} reply`; return `approved and posted ${whose} reply${d.edited ? ' after editing it' : ''}`;
    case 'approved': return `approved ${whose} reply${d.edited ? ' after editing it' : ''}`;
    case 'handoff_opened': return `approved ${whose} reply and opened it in X`;
    case 'reply_verified': return `found ${other ? whose : 'a'} reply live on X`;
    case 'post_failed': return `could not post ${whose} reply`;
    case 'removed': return 'removed a post from the feed';
    case 'restored': return 'restored a post to the feed';
    case 'suggested': return other ? `suggested a reply to ${other}` : 'suggested a reply';
    case 'suggestion_used': return `used ${whose} suggested reply`;
    case 'commented': return other ? `commented on ${whose} post in the Team Feed` : 'commented on their own post in the Team Feed';
    case 'idea_shared': return 'shared a post idea';
    case 'link_shared': return 'shared something they posted';
    case 'note_deleted': return `deleted ${other ? `something ${other} wrote` : 'something they wrote'} in the Team Feed`;
    case 'signed_in': return d.method ? `signed in with ${str(d.method)}` : 'signed in';
    case 'signed_out': return 'signed out';
    case 'signed_up': return 'created an account';
    case 'sign_in_failed': return ': a sign-in with a wrong password';
    case 'member_added': return `added ${other} to the team`;
    case 'member_removed': return `removed ${other} from the team`;
    case 'member_changed':
      if (d.to) return `changed ${other}'s role from ${str(d.from)} to ${str(d.to)}`;
      if (typeof d.active === 'boolean') return `${d.active ? 'reactivated' : 'deactivated'} ${other}`;
      return `updated ${other}'s details`;
    case 'x_account_connected': return `connected the X account ${str(d.account)}`;
    case 'x_account_removed': return `disconnected the X account ${str(d.account)}`;
    case 'x_fetched': return `fetched posts from X (${str(d.topic)}): ${Number(d.posts) || 0} new, $${(Number(d.costUsd) || 0).toFixed(3)}`;
    case 'settings_changed': return `· ${str(d.what)}${d.target ? `: ${str(d.target)}` : ''}`;
    default: return e.action.replaceAll('_', ' ');
  }
}


/** Icon and colour for each kind of event. */
function look(action: string): [React.ReactNode, string] {
  switch (action) {
    case 'opened': return [<Eye size={15} />, ''];
    case 'claimed': return [<Hand size={15} />, 'coral'];
    case 'released': case 'claim_expired': case 'post_withdrawn': return [<Timer size={15} />, ''];
    case 'draft_edited': return [<PenLine size={15} />, ''];
    case 'submitted': return [<Send size={14} />, 'amber'];
    case 'posted': case 'approved': case 'reply_verified': case 'handoff_opened': return [<Check size={16} />, 'green'];
    case 'rejected': return [<Undo2 size={15} />, 'red'];
    case 'post_failed': case 'sign_in_failed': return [<Ban size={15} />, 'red'];
    case 'removed': case 'draft_deleted': case 'note_deleted': case 'member_removed': case 'x_account_removed': return [<Trash2 size={14} />, 'red'];
    case 'restored': return [<RotateCcw size={14} />, ''];
    case 'signed_in': case 'signed_out': return [<LogIn size={14} />, ''];
    case 'signed_up': case 'member_added': case 'member_changed': return [<Users size={14} />, ''];
    case 'suggested': case 'suggestion_used': case 'commented': case 'idea_shared': case 'link_shared': return [<Lightbulb size={15} />, 'coral'];
    default: return [<Settings size={14} />, ''];
  }
}

const EventRow: React.FC<{ event: ActivityEvent; onPost?: (event: ActivityEvent) => void; onRestore?: (event: ActivityEvent) => void }> = ({ event: e, onPost, onRestore }) => {
  const note = str(e.detail.reason) || str(e.detail.error) || str(e.detail.text);
  const live = safeLink(str(e.detail.url));
  const link = safeLink(e.postUrl);
  const [icon, tone] = look(e.action);
  const when = new Date(e.at);
  return (
    <li className="am-event">
      <span className={`am-icon ${tone}`} aria-hidden="true">{icon}</span>
      <div className="am-body">
        <div className="am-line">
          <span><strong>{e.userName}</strong> {sentence(e)}</span>
          <time dateTime={e.at} title={`${when.toLocaleString()}${e.ip ? ` · IP ${e.ip}` : ''}`}>{when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
        </div>
        {onPost && e.postLabel && (
          <div className="am-post">
            <button type="button" onClick={() => onPost(e)} title="Show everything done on this post">{e.postLabel}</button>
            {link && <a href={link} target="_blank" rel="noreferrer" aria-label="Open the post" title="Open the post"><ExternalLink size={13} /></a>}
          </div>
        )}
        {note && <div className="am-note">{note}</div>}
        {live && <a className="am-live" href={live} target="_blank" rel="noreferrer">View it live</a>}
        {onRestore && e.action === 'removed' && <button type="button" className="fx-pill ghost" style={{ marginTop: 7 }} onClick={() => onRestore(e)}><RotateCcw size={13} /> Restore</button>}
      </div>
    </li>
  );
};

interface ActivityListProps {
  title?: string;
  userId?: number;
  /** Only these, separated by commas. */
  actions?: string;
  post?: string;
  live?: boolean;
  /** Load again when this changes. */
  refreshKey?: unknown;
  onPost?: (event: ActivityEvent) => void;
  onRestore?: (event: ActivityEvent) => void;
}

/** Remount with a new `key` when the filters change, so results never mix. */
export const ActivityList: React.FC<ActivityListProps> = ({ title, userId, actions, post, live = false, refreshKey, onPost, onRestore }) => {
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (before?: number) => {
    try {
      const res = await activity.list({ userId, action: actions, post, before, limit: 50 });
      setEvents((prev) => {
        if (!prev) return res.events;
        if (before) return [...prev, ...res.events];
        // Newest page again: keep older rows already loaded below it.
        const oldest = res.events.at(-1)?.id ?? 0;
        return [...res.events, ...(res.more ? prev.filter((e) => e.id < oldest) : [])];
      });
      setMore((prev) => (before ? res.more : prev || res.more));
      setError('');
    } catch (err) {
      setError(errorText(err));
    }
  }, [userId, actions, post]);

  useEffect(() => { void load(); }, [load, refreshKey]);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [live, load]);

  const days: [string, ActivityEvent[]][] = [];
  for (const e of events || []) {
    const label = dayLabel(e.at);
    if (days.at(-1)?.[0] === label) days.at(-1)![1].push(e);
    else days.push([label, [e]]);
  }
  return (
    <section className={title ? 'am-list boxed' : 'am-list'} aria-label={title || 'Timeline'}>
      {title && <h3>{title}</h3>}
      {error && <div role="alert" className="am-quiet">{error}</div>}
      {!events && !error && <div className="am-quiet">Loading…</div>}
      {events?.length === 0 && <div className="am-quiet">Nothing here yet.</div>}
      {days.map(([label, list]) => (
        <React.Fragment key={label}>
          <h4 className="day-label">{label}</h4>
          <ul>{list.map((e) => <EventRow key={e.id} event={e} onPost={onPost} onRestore={onRestore} />)}</ul>
        </React.Fragment>
      ))}
      {events && more && <button type="button" className="fx-pill ghost" style={{ margin: '12px 0 4px' }} onClick={() => void load(events.at(-1)?.id)}>Show older</button>}
    </section>
  );
};

const POSTED = 'posted,reply_verified,handoff_opened,post_failed';
const REVIEWS = 'submitted,approved,rejected';
const IDEAS = 'suggested,suggestion_used,commented,idea_shared,link_shared,note_deleted';
const FILTERS: [string, string][] = [
  ['Highlights', `claimed,added,removed,restored,${REVIEWS},${POSTED},suggested,idea_shared,link_shared`],
  ['Posted', POSTED],
  ['Drafts and approvals', `${REVIEWS},draft_edited,post_withdrawn`],
  ['Claims', 'claimed,released,claim_expired'],
  ['Ideas and suggestions', IDEAS],
  ['Removed', 'removed,restored,draft_deleted'],
  ['Opened posts', 'opened'],
  ['Team and settings', 'signed_in,signed_out,signed_up,sign_in_failed,member_added,member_removed,member_changed,x_account_connected,x_account_removed,x_fetched,settings_changed'],
  ['Everything', ''],
];

/** The path of a post through the team, in order. */
const STEPS: [keyof ActivityPerson, string][] = [['opened', 'Opened'], ['claimed', 'Claimed'], ['submitted', 'Sent for approval'], ['replied', 'Went live']];
/** Shown in words, and only when there is something to say. */
const extras = (p: ActivityPerson) => ([
  [p.reviewed, 'draft reviewed', 'drafts reviewed'], [p.rejected, 'draft sent back to them', 'drafts sent back to them'], [p.expired, 'claim ran out', 'claims ran out'],
  [p.shared, 'idea or suggestion', 'ideas and suggestions'], [p.removed, 'post removed', 'posts removed'],
] as [number, string, string][]).filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);

export const ActivityView: React.FC<{ actor: TeamMember; teamMembers: TeamMember[]; onNotify: (message: string) => void; onChanged: () => void }> = ({ actor, teamMembers, onNotify, onChanged }) => {
  const isAdmin = actor.role === 'Admin';
  const [tab, setTab] = useState<'people' | 'timeline'>('people');
  const [days, setDays] = useState(7);
  const [people, setPeople] = useState<ActivityPerson[] | null>(null);
  const [error, setError] = useState('');
  const [userId, setUserId] = useState<number | undefined>();
  const [filter, setFilter] = useState(0);
  const [post, setPost] = useState<{ key: string; label: string } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let current = true;
    const load = () => activity.summary(days)
      .then((res) => { if (current) { setPeople(res.people); setError(''); } })
      .catch((err) => { if (current) setError(errorText(err)); });
    void load();
    const t = setInterval(load, REFRESH_MS);
    return () => { current = false; clearInterval(t); };
  }, [days]);

  const restore = async (e: ActivityEvent) => {
    try {
      await workAction('restore', { tweetUrl: e.postUrl || '', xPostId: e.postKey?.startsWith('x:') ? e.postKey.slice(2) : undefined });
      onNotify('Post restored to the feed');
      setRefreshKey((k) => k + 1);
      onChanged();
    } catch (err) {
      onNotify(errorText(err));
    }
  };

  const nameOf = (id: number) => people?.find((p) => p.userId === id)?.name || teamMembers.find((m) => m.id === id)?.name || `#${id}`;
  const choices = [...new Set([...teamMembers.map((m) => m.id), ...(people || []).map((p) => p.userId)])];
  const busy = (p: ActivityPerson) => STEPS.some(([key]) => Number(p[key]) > 0) || extras(p).length > 0;
  const active = (people || []).filter((p) => !isAdmin || busy(p)).sort((a, b) => b.replied - a.replied || b.submitted - a.submitted || b.claimed - a.claimed || b.opened - a.opened);
  const idle = isAdmin ? (people || []).filter((p) => !busy(p)) : [];
  const show = (id: number) => { setUserId(id); setPost(null); setFilter(0); setTab('timeline'); };
  const seen = (p: ActivityPerson) => (p.online ? <span className="am-online">Online now</span> : `Last seen ${ago(p.lastSeenAt)}`);

  return (
    <div className="am-page">
      <div className="am-top">
        <div className="fx-tabs" role="tablist" aria-label="Activity">
          <button type="button" role="tab" aria-selected={tab === 'people'} onClick={() => setTab('people')}><span>{isAdmin ? 'People' : 'Your numbers'}</span></button>
          <button type="button" role="tab" aria-selected={tab === 'timeline'} onClick={() => setTab('timeline')}><span>Timeline</span></button>
        </div>
        {tab === 'people' && (
          <div className="fx-sort" role="group" aria-label="Period">
            {([[1, '24 hours'], [7, '7 days'], [30, '30 days']] as const).map(([n, label]) => <button key={n} type="button" aria-pressed={days === n} onClick={() => setDays(n)}>{label}</button>)}
          </div>
        )}
      </div>

      {tab === 'people' ? (
        <>
          {error && <div role="alert" className="am-quiet">{error}</div>}
          {!people && !error && <div className="am-quiet">Loading…</div>}
          {people && active.length === 0 && <div className="am-quiet">Nobody has done anything in this period.</div>}
          {active.map((p) => (
            <article key={p.userId} className="am-person">
              <div className="am-who">
                <PersonAvatar id={p.userId} name={p.name} team={teamMembers} />
                <div><strong>{p.name}</strong><small>{seen(p)}</small></div>
              </div>
              <dl>{STEPS.map(([key, label]) => <div key={key} className={Number(p[key]) ? '' : 'zero'}><dd>{String(p[key])}</dd><dt>{label}</dt></div>)}</dl>
              <div className="am-extra">
                <span>{extras(p).join(' · ')}</span>
                <button type="button" className="fx-pill ghost" onClick={() => show(p.userId)}>See activity</button>
              </div>
            </article>
          ))}
          {idle.length > 0 && (
            <div className="am-idle">
              <h4>No activity in this period</h4>
              {idle.map((p) => <span key={p.userId}><PersonAvatar id={p.userId} name={p.name} team={teamMembers} size="small" /> <b>{p.name}</b> <small>{seen(p)}</small></span>)}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="am-filters">
            {post ? (
              <button type="button" className="am-chip on" onClick={() => setPost(null)} title="Show all posts"><span>Only: {post.label}</span> <X size={14} /></button>
            ) : FILTERS.map(([label], i) => <button key={label} type="button" className={`am-chip${filter === i ? ' on' : ''}`} aria-pressed={filter === i} onClick={() => setFilter(i)}>{label}</button>)}
            {isAdmin && (
              <select aria-label="Person" value={userId ?? ''} onChange={(e) => setUserId(e.target.value === '' ? undefined : Number(e.target.value))}>
                <option value="">Everyone</option>{choices.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
              </select>
            )}
          </div>
          <ActivityList key={`${userId}|${filter}|${post?.key}`} live refreshKey={refreshKey} userId={userId} actions={post ? undefined : FILTERS[filter][1] || undefined} post={post?.key}
            onRestore={isAdmin ? restore : undefined} onPost={(e) => e.postKey && setPost({ key: e.postKey, label: e.postLabel || '' })} />
        </>
      )}
    </div>
  );
};
