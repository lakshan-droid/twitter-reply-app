import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Trash2 } from 'lucide-react';
import { TeamMember, TeamNote } from '../types';
import { teamFeed } from '../utils/engineClient';

/** Colours and short marks for each site. */
export const PLATFORMS: Record<string, { name: string; mark: string; color: string }> = {
  x: { name: 'X', mark: '𝕏', color: '#0f1419' },
  reddit: { name: 'Reddit', mark: 'r/', color: '#ff4500' },
  linkedin: { name: 'LinkedIn', mark: 'in', color: '#0a66c2' },
  quora: { name: 'Quora', mark: 'Q', color: '#b92b27' },
  hackernews: { name: 'Hacker News', mark: 'Y', color: '#f26522' },
  bluesky: { name: 'Bluesky', mark: 'B', color: '#1083fe' },
  youtube: { name: 'YouTube', mark: '▶', color: '#e60000' },
  tiktok: { name: 'TikTok', mark: '♪', color: '#25212b' },
  instagram: { name: 'Instagram', mark: '◎', color: '#c13584' },
  facebook: { name: 'Facebook', mark: 'f', color: '#0866ff' },
  threads: { name: 'Threads', mark: '@', color: '#25212b' },
  producthunt: { name: 'Product Hunt', mark: 'P', color: '#da552f' },
  news: { name: 'News', mark: 'N', color: '#475569' },
  web: { name: 'the web', mark: '↗', color: '#536471' },
};
export const platformInfo = (platform: string | null | undefined) => PLATFORMS[platform || 'web'] || PLATFORMS.web;

export const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Please try again.');
export const safeLink = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : undefined);
export const initialsOf = (name: string) => name.replace(/^[@u/]+(?=\w{2})/, '').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';

export function shortTime(iso: string | number | null | undefined): string {
  const ms = typeof iso === 'number' ? iso : iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return '';
  const min = Math.floor((Date.now() - ms) / 60_000);
  if (min < 1) return 'now';
  if (min < 60) return `${min}m`;
  if (min < 1440) return `${Math.floor(min / 60)}h`;
  return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/** "Today", "Yesterday" or the date, for headings in a list. */
export function dayLabel(iso: string): string {
  const day = new Date(iso);
  const back = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000);
  if (back <= 0) return 'Today';
  if (back === 1) return 'Yesterday';
  return day.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', ...(day.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}

export const Avatar: React.FC<{ name: string; color?: string; mark?: string; platform?: string | null; size?: 'small' }> = ({ name, color, mark, platform, size }) => (
  <span className={`fx-avatar ${size || ''}`} style={{ background: color || '#536471' }} aria-hidden="true">
    {mark || initialsOf(name)}
    {platform && <i style={{ background: platformInfo(platform).color }}>{platformInfo(platform).mark}</i>}
  </span>
);
export const PersonAvatar: React.FC<{ id: number | null; name: string; team: TeamMember[]; platform?: string | null; size?: 'small' }> = ({ id, name, team, platform, size }) => {
  const m = team.find((t) => t.id === id);
  return <Avatar name={name} mark={m?.initials} color={m?.avatarColor} platform={platform} size={size} />;
};

/** One post: avatar on the left, everything else on the right. */
export const Row: React.FC<{ avatar: React.ReactNode; name: string; meta?: string; time?: string; tag?: React.ReactNode; line?: boolean; nested?: boolean; onClick?: () => void; children: React.ReactNode }> = ({ avatar, name, meta, time, tag, line, nested, onClick, children }) => (
  <div className={`fx-row${line ? ' line' : ''}${nested ? ' nested' : ''}${onClick ? ' link' : ''}`}
    onClick={onClick && ((e) => { if (!(e.target as HTMLElement).closest('a, button, textarea, input') && !window.getSelection()?.toString()) onClick(); })}>
    {avatar}
    <div className="fx-main">
      <div className="fx-head"><strong>{name}</strong>{meta && <span className="fx-meta">{meta}</span>}{time && <span className="fx-time">· {time}</span>}{tag}</div>
      {children}
    </div>
  </div>
);

/** Long posts are cut, with a button to read on. */
export const Body: React.FC<{ text: string; max?: number }> = ({ text, max = 320 }) => {
  const [open, setOpen] = useState(false);
  const long = text.length > max + 60;
  return <div className="fx-text">{long && !open ? `${text.slice(0, max).trimEnd()}… ` : text}{long && !open && <button type="button" className="fx-morelink" onClick={() => setOpen(true)}>Show more</button>}</div>;
};

export const Tag: React.FC<{ tone?: 'green' | 'amber' | 'coral'; children: React.ReactNode }> = ({ tone, children }) => <span className={`fx-tag ${tone || ''}`}>{children}</span>;

/** A one-line box that grows when used. */
export const ReplyBox: React.FC<{ actor: TeamMember; label: string; button: string; max: number; initial?: string; autoFocus?: boolean; onSend: (text: string) => Promise<unknown>; onNotify: (message: string) => void }> = ({ actor, label, button, max, initial = '', autoFocus, onSend, onNotify }) => {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (box.current) { box.current.style.height = 'auto'; box.current.style.height = `${box.current.scrollHeight}px`; } }, [text]);
  const send = async () => {
    setBusy(true);
    try {
      await onSend(text);
      setText('');
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fx-reply">
      <Avatar name={actor.name} mark={actor.initials} color={actor.avatarColor} size="small" />
      <textarea ref={box} rows={1} maxLength={max} placeholder={label} aria-label={label} value={text} autoFocus={autoFocus} onChange={(e) => setText(e.target.value)} />
      <button type="button" className="fx-pill" disabled={busy || !text.trim()} onClick={() => void send()}>{busy ? <Loader2 size={14} className="spin-icon" /> : button}</button>
    </div>
  );
};

/** Suggested replies and comments. */
export const NoteList: React.FC<{ notes: TeamNote[]; actor: TeamMember; teamMembers: TeamMember[]; onNotify: (message: string) => void; onChanged: () => void; onUse?: (note: TeamNote) => void }> = ({ notes, actor, teamMembers, onNotify, onChanged, onUse }) => (
  <>
    {notes.map((n, i) => (
      <Row key={n.id} nested line={i < notes.length - 1} name={n.userName} time={shortTime(n.at)} avatar={<PersonAvatar id={n.userId} name={n.userName} team={teamMembers} size="small" />}
        tag={n.usedByName ? <Tag tone="green">Used by {n.usedByName}</Tag> : n.threadKey.startsWith('note:') ? null : <Tag>Suggested reply</Tag>}>
        <Body text={n.text} />
        {(onUse || n.userId === actor.id || actor.role === 'Admin') && (
          <div className="fx-small">
            {onUse && <button type="button" className="fx-pill ghost" onClick={() => onUse(n)}><Check size={13} /> Use this reply</button>}
            {(n.userId === actor.id || actor.role === 'Admin') && (
              <button type="button" className="fx-icon" aria-label={`Delete what ${n.userName} wrote`} title="Delete" onClick={() => void teamFeed.remove(n.id).then(() => onNotify('Deleted')).catch((err) => onNotify(errorText(err))).finally(onChanged)}><Trash2 size={14} /></button>
            )}
          </div>
        )}
      </Row>
    ))}
  </>
);
