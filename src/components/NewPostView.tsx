import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2, Pencil, Send, Trash2, Undo2, X } from 'lucide-react';
import { ConnectedAccount, ConnectedSite, OwnPost, PostMedia, PostSource, TeamMember } from '../types';
import { ownPost, sendOwnPost } from '../utils/engineClient';
import { charsLeft, FILE_TYPES, siteLabel, siteProblem, uploadFile } from '../utils/sites';
import { postNewToX } from '../utils/xApiClient';
import { Avatar, Body, errorText, PersonAvatar, platformInfo, shortTime, Tag } from './FeedParts';

const STASH = 'echo-new-post';

const Count: React.FC<{ left: number; site?: string }> = ({ left, site }) => (
  <span className={`np-count${left < 0 ? ' over' : left <= 20 ? ' near' : ''}`} title="Characters left">{left}{site && ` on ${site}`}</span>
);
const cost = (platform: string, text: string) => (platform === 'x' && /https?:\/\/\S+/i.test(text) ? 'X charges about $0.20 for a post with a link.' : '');

/** An account a post can go out from. */
interface Target { key: string; platform: string; name: string; note: string; accountId?: string; ready: boolean }
const targetsOf = (accounts: ConnectedAccount[], sites: ConnectedSite[]): Target[] => [
  ...accounts.map((a) => ({ key: `x:${a.name}`, platform: 'x', name: a.name, note: a.department, ready: true })),
  ...sites.map((s) => ({ key: s.id, platform: s.platform, name: s.name, note: '', accountId: s.id, ready: s.ready })),
];
const keyOf = (p: OwnPost) => p.accountId || `x:${p.account}`;

const Source: React.FC<{ from: PostSource | null | undefined }> = ({ from }) => (from ? <p className="np-hint">Our version of <a href={from.url} target="_blank" rel="noreferrer">a post by {from.author || 'someone else'}</a></p> : null);

const useGrow = (text: string) => {
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (box.current) { box.current.style.height = 'auto'; box.current.style.height = `${box.current.scrollHeight}px`; } }, [text]);
  return box;
};

const MediaRow: React.FC<{ media: PostMedia[]; onRemove?: (index: number) => void }> = ({ media, onRemove }) => (media.length === 0 ? null : (
  <div className="np-media">
    {media.map((m, i) => (
      <figure key={m.url + i}>
        {m.type === 'video' ? <video src={m.url} controls preload="metadata" /> : <img src={m.url} alt={`Picture ${i + 1}`} referrerPolicy="no-referrer" />}
        {onRemove && <button type="button" aria-label={`Remove ${m.type === 'video' ? 'the video' : `picture ${i + 1}`}`} onClick={() => onRemove(i)}><X size={14} /></button>}
      </figure>
    ))}
  </div>
));

interface CommonProps {
  actor: TeamMember;
  teamMembers: TeamMember[];
  accounts: ConnectedAccount[];
  sites: ConnectedSite[];
  onNotify: (message: string) => void;
  onChanged: () => Promise<void>;
}

/** A post waiting for approval. Admins can change it, choose the account and send it. */
export const OwnPostCard: React.FC<CommonProps & { post: OwnPost; paused: boolean }> = ({ post, actor, teamMembers, accounts, sites, paused, onNotify, onChanged }) => {
  const mine = post.authorId === actor.id;
  const sending = post.status === 'sending';
  const canApprove = actor.role === 'Admin' && !mine && !sending;
  const [text, setText] = useState(post.text);
  const [picked, setPicked] = useState(keyOf(post));
  const [reason, setReason] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useGrow(text);
  const site = siteLabel(post);
  const options = targetsOf(accounts, sites).filter((t) => t.platform === post.platform && t.ready);
  // Written for one account, so another one never takes its place by itself. Without an account, X uses the default.
  const target = options.find((t) => t.key.toLowerCase() === picked.toLowerCase()) || (post.platform === 'x' && !post.account ? options[0] : undefined);
  const left = charsLeft(post.platform, text.trim());
  const run = async (step: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      const said = await step();
      onNotify(typeof said === 'string' ? said : done);
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      await onChanged();
      setBusy(false);
    }
  };
  const send = async () => {
    if (!target) return;
    if (post.platform === 'x') { await postNewToX({ id: post.id, text, account: target.name }); return; }
    const { post: after } = await sendOwnPost({ id: post.id, text, accountId: target.accountId!, agreed });
    if (after.status === 'sending') return `On its way to ${site}. It will show as live in a moment.`;
  };
  return (
    <article className="np-card">
      <PersonAvatar id={post.authorId} name={post.authorName} team={teamMembers} platform={post.platform} />
      <div className="fx-main">
        <div className="fx-head"><strong>{post.authorName}</strong><span className="fx-meta">wrote a post for {site}</span><span className="fx-time">· {shortTime(post.at)}</span><Tag tone="amber">{sending ? 'Being sent' : 'Waiting for approval'}</Tag></div>
        {post.reason && !sending && <p className="np-reason"><b>Not posted:</b> {post.reason}</p>}
        {post.title && <strong className="np-title">{post.title}</strong>}
        {canApprove ? <textarea ref={box} className="np-edit" aria-label="Post text" value={text} onChange={(e) => setText(e.target.value)} /> : <Body text={post.text} />}
        <MediaRow media={post.media} />
        <Source from={post.from} />
        {canApprove && post.platform === 'tiktok' && reason === null && (
          <label className="np-agree"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> I checked this post and agree to publish it publicly on TikTok.</label>
        )}
        {canApprove ? (
          reason === null ? (
            <div className="np-foot">
              {options.length === 0 ? <span className="fx-meta">No {site} account is connected</span> : (
                <select className="np-account" aria-label="Account to post from" value={target?.key || ''} onChange={(e) => setPicked(e.target.value)}>
                  {!target && <option value="">Choose an account</option>}
                  {options.map((t) => <option key={t.key} value={t.key}>Post as {t.name}{t.note && ` (${t.note})`}</option>)}
                </select>
              )}
              <Count left={left} />
              <button type="button" className="fx-pill ghost" disabled={busy} onClick={() => setReason('')}><Undo2 size={14} /> Send back</button>
              <button type="button" className="fx-pill" disabled={busy || paused || !target || (!text.trim() && !post.media.length) || left < 0 || (post.platform === 'tiktok' && !agreed)}
                onClick={() => void run(send, `Posted as ${target?.name}`)}><Send size={14} /> {busy ? 'Posting' : 'Approve and post'}</button>
            </div>
          ) : (
            <form className="np-foot" onSubmit={(e) => { e.preventDefault(); void run(() => ownPost('back', { id: post.id, reason }), `Sent back to ${post.authorName}`); }}>
              <input autoFocus maxLength={500} aria-label="What should change" placeholder="What should change?" value={reason} onChange={(e) => setReason(e.target.value)} />
              <button type="button" className="fx-pill ghost" onClick={() => setReason(null)}>Cancel</button>
              <button type="submit" className="fx-pill" disabled={busy}>Send back</button>
            </form>
          )
        ) : (
          <div className="np-foot">
            <span className="fx-meta">{post.account && `From ${post.account}. `}{sending ? `Waiting for ${site} to confirm.` : mine && (actor.role === 'Admin' ? 'Another Admin has to approve it.' : 'An Admin has to approve it.')}</span>
            {mine && !sending && <button type="button" className="fx-pill ghost" disabled={busy} onClick={() => void run(() => ownPost('withdraw', { id: post.id }), 'Moved back to your drafts')}><Undo2 size={14} /> Take back</button>}
          </div>
        )}
        {canApprove && (paused || cost(post.platform, text)) && <p className="np-hint">{paused ? 'Posting is paused in Settings.' : cost(post.platform, text)}</p>}
      </div>
    </article>
  );
};

interface Stash { text: string; id?: string; media: PostMedia[]; title: string; from?: PostSource | null }
const readStash = (): Stash => {
  const empty = { text: '', media: [], title: '' };
  try { return { ...empty, ...JSON.parse(localStorage.getItem(STASH) || '{}') }; } catch { return empty; }
};

export const NewPostView: React.FC<CommonProps & { own: OwnPost[]; paused: boolean; canUpload: boolean; onOpenHistory: () => void; onOpenAccounts: () => void }> = ({ own, paused, canUpload, onOpenHistory, onOpenAccounts, ...common }) => {
  const { actor, accounts, sites, onNotify, onChanged } = common;
  const [draft, setDraft] = useState<Stash>(readStash);
  const { text, id, media, title } = draft;
  const [picked, setPicked] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const box = useGrow(text);
  const drafts = own.filter((p) => p.status === 'draft' && p.id !== id);
  const pending = own.filter((p) => p.status !== 'draft');
  const editing = own.find((p) => p.id === id);
  const all = targetsOf(accounts, sites);
  const wanted = picked || (editing ? [keyOf(editing)] : []);
  const kept = all.filter((t) => t.ready && wanted.includes(t.key));
  // Nothing chosen yet: the default account. An old draft whose account is gone needs a new choice.
  const chosen = picked || id || kept.length ? kept : all.filter((t) => t.ready).slice(0, 1);
  const patch = (next: Partial<Stash>) => setDraft((d) => ({ ...d, ...next }));

  // What was not saved yet survives a reload or a visit to another page.
  useEffect(() => { try { localStorage.setItem(STASH, JSON.stringify(draft)); } catch { /* storage is full or off */ } }, [draft]);

  const tightest = chosen.map((t) => ({ t, left: charsLeft(t.platform, text.trim()) })).sort((a, b) => a.left - b.left)[0];
  const problems = [...new Set(chosen.map((t) => siteProblem(t.platform, media, title)).filter(Boolean))] as string[];
  const platforms = new Set(chosen.map((t) => t.platform));
  const empty = !text.trim() && !media.length;

  const clear = () => { setDraft({ text: '', media: [], title: '' }); setPicked(null); };
  const keep = async (action: 'save' | 'submit') => {
    setBusy(true);
    try {
      await ownPost(action, { id, text, media, title, from: draft.from, targets: chosen.map((t) => (t.accountId ? { accountId: t.accountId } : { account: t.name })) });
      clear();
      onNotify(action === 'save' ? 'Saved to your drafts' : chosen.length > 1 ? `Sent for approval, one for each of ${chosen.length} accounts` : 'Sent for approval');
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      await onChanged();
      setBusy(false);
    }
  };
  const add = async (list: FileList | null) => {
    setUploading(true);
    try {
      for (const file of Array.from(list || [])) {
        const item = await uploadFile(file);
        setDraft((d) => ({ ...d, media: [...d.media, item] }));
      }
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      setUploading(false);
      if (files.current) files.current.value = '';
    }
  };
  const edit = (p: OwnPost) => {
    if (!empty && (text.trim() !== editing?.text)) { onNotify('Save or send what you are writing first.'); return; }
    setDraft({ text: p.text, id: p.id, media: p.media, title: p.title, from: p.from });
    setPicked(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    box.current?.focus();
  };
  const remove = (p: OwnPost) => void ownPost('delete', { id: p.id }).then(() => onNotify('Draft deleted')).catch((err) => onNotify(errorText(err))).finally(() => void onChanged());
  const toggle = (key: string) => setPicked(chosen.some((t) => t.key === key) ? chosen.filter((t) => t.key !== key).map((t) => t.key) : [...chosen.map((t) => t.key), key]);

  return (
    <div className="np-page">
      <section className="np-composer" aria-label="Write a post">
        <Avatar name={actor.name} mark={actor.initials} color={actor.avatarColor} />
        <div className="fx-main">
          <div className="np-targets" role="group" aria-label="Accounts to post from">
            {all.map((t) => {
              const info = platformInfo(t.platform);
              return (
                <button key={t.key} type="button" aria-pressed={chosen.some((c) => c.key === t.key)} disabled={!t.ready} title={t.ready ? `${info.name}${t.note && ` · ${t.note}`}` : `${info.name}: an Admin has to connect it again`} onClick={() => toggle(t.key)}>
                  <i style={{ background: info.color }} aria-hidden="true">{info.mark}</i><span className="np-sr">{info.name} </span>{t.name}
                </button>
              );
            })}
            {actor.role === 'Admin' && <button type="button" className="np-more" onClick={onOpenAccounts}>+ Connect account</button>}
            {all.length === 0 && actor.role !== 'Admin' && <span className="fx-meta">No account is connected yet. Ask an Admin.</span>}
          </div>
          {editing?.reason && <p className="np-reason"><b>Sent back:</b> {editing.reason}</p>}
          {(platforms.has('youtube') || title) && <input className="np-titlebox" maxLength={100} aria-label="Video title" placeholder="Video title for YouTube" value={title} onChange={(e) => patch({ title: e.target.value })} />}
          <textarea ref={box} rows={3} aria-label="Post text" placeholder="What do you want to say?" value={text} onChange={(e) => patch({ text: e.target.value })} />
          <MediaRow media={media} onRemove={(i) => patch({ media: media.filter((_, n) => n !== i) })} />
          {!empty && problems.map((p) => <p key={p} className="np-hint warn">{p}</p>)}
          {platforms.has('x') && cost('x', text) && <p className="np-hint">{cost('x', text)}</p>}
          <div className="np-foot">
            <span>
              {canUpload && (
                <>
                  <input ref={files} type="file" hidden multiple accept={FILE_TYPES} onChange={(e) => void add(e.target.files)} />
                  <button type="button" className="fx-icon" aria-label="Add pictures or a video" title="Add pictures or a video" disabled={uploading} onClick={() => files.current?.click()}>{uploading ? <Loader2 className="np-spin" size={18} /> : <ImagePlus size={18} />}</button>
                </>
              )}
              {uploading && <span className="fx-meta">Uploading</span>}
            </span>
            {tightest && <Count left={tightest.left} site={platforms.size > 1 ? platformInfo(tightest.t.platform).name : ''} />}
            {id && <button type="button" className="fx-pill ghost" disabled={busy} onClick={clear}>Stop editing</button>}
            <button type="button" className="fx-pill ghost" disabled={busy || uploading || empty} onClick={() => void keep('save')}>Save draft</button>
            <button type="button" className="fx-pill" disabled={busy || uploading || empty || !chosen.length || problems.length > 0 || tightest.left < 0} onClick={() => void keep('submit')}>Send for approval</button>
          </div>
        </div>
      </section>

      {drafts.length > 0 && <h3 className="day-label">Your drafts</h3>}
      {drafts.map((p) => (
        <article key={p.id} className="np-card">
          <div className="fx-main">
            {p.reason && <p className="np-reason"><b>Sent back:</b> {p.reason}</p>}
            {p.title && <strong className="np-title">{p.title}</strong>}
            <Body text={p.text} />
            <MediaRow media={p.media} />
            <Source from={p.from} />
            <div className="np-foot">
              <span className="fx-meta">{siteLabel(p)}{p.account ? ` · ${p.account}` : ''} · {shortTime(p.at)}</span>
              <button type="button" className="fx-icon" aria-label="Delete this draft" title="Delete" onClick={() => remove(p)}><Trash2 size={15} /></button>
              <button type="button" className="fx-pill ghost" onClick={() => edit(p)}><Pencil size={13} /> Edit</button>
            </div>
          </div>
        </article>
      ))}

      <h3 className="day-label">Waiting for approval</h3>
      {pending.length === 0 && <p className="np-none">No new posts are waiting.</p>}
      {pending.map((p) => <OwnPostCard key={p.id} {...common} post={p} paused={paused} />)}
      <button type="button" className="fx-morelink" style={{ marginTop: 16 }} onClick={onOpenHistory}>See what already went live</button>
    </div>
  );
};
