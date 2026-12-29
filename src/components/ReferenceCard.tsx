import React, { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Concept } from './Concept';
import { PostReference, PostSource } from '../types';
import { referenceOf } from '../utils/engineClient';
import { formatCompactNumber as n } from '../utils/replyHelpers';
import { platformInfo, safeLink } from './FeedParts';

const PROOF = { viral: { tone: 'green', word: 'Went viral' }, rising: { tone: 'amber', word: 'Rising' }, unproven: { tone: '', word: 'Not proven yet' }, news: { tone: '', word: 'News' } };
const TOO_OLD = 48 * 3_600_000;
const when = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const age = (iso: string) => { const h = Math.floor((Date.now() - Date.parse(iso)) / 3_600_000); return h < 1 ? 'less than an hour old' : h < 48 ? `${h} ${h === 1 ? 'hour' : 'hours'} old` : `${Math.floor(h / 24)} days old`; };

/** How big the post is for the account that wrote it. */
const sizeOf = (r: PostReference) => (r.top && r.top <= 10 ? `Top ${r.top}% of the ${platformInfo(r.platform).name} posts we read${r.followers ? `, from an account with ${n(r.followers)} followers` : ''}`
  : r.usual && r.usual >= 1.5 ? `${r.usual}× the usual views of this account`
  : r.reach && r.reach >= 1 && r.followers ? `${r.reach}× its ${n(r.followers)} followers` : r.followers ? `from an account with ${n(r.followers)} followers` : '');

/** The real post a suggestion comes from, with the numbers that prove it. `compact` leaves out its text. */
export const ReferenceCard: React.FC<{ reference: PostReference | null | undefined; url: string; author?: string; works?: string; fits?: string; borrowed?: string; compact?: boolean; lead?: string; children?: React.ReactNode }> = ({ reference: r, url, author, works, fits, borrowed, compact, lead = 'Based on', children }) => {
  const link = safeLink(r?.url || url);
  const numbers = r ? [
    r.views !== null && `${n(r.views)} views`, r.likes !== null && `${n(r.likes)} likes`, r.reposts !== null && `${n(r.reposts)} reposts`, r.replies !== null && `${n(r.replies)} ${r.kind === 'x' ? 'replies' : r.replies === 1 ? 'comment' : 'comments'}`,
    r.outlets ? `Covered by ${r.outlets} ${r.outlets === 1 ? 'source' : 'sources'}` : false,
    r.xPosts ? `${n(r.xPosts)} posts on X about it` : false,
  ].filter(Boolean) as string[] : [];
  const proof = r ? PROOF[r.proof] : PROOF.unproven;
  return (
    <aside className="ref-card" aria-label="Where this comes from">
      <div className="ref-head">
        <span>{lead} <b>{r?.name || author || 'a post'}</b>{r && r.kind !== 'news' && ` on ${platformInfo(r.platform).name}`}</span>
        <span className={`fx-tag ${proof.tone}`}>{proof.word}</span>
        {children}
        {link && <a href={link} target="_blank" rel="noreferrer">Open <ExternalLink size={12} aria-hidden="true" /></a>}
      </div>
      {r && !compact && r.text && <p className="ref-text">{r.text}</p>}
      {r ? (
        <p className="ref-numbers">{numbers.join(' · ')}{sizeOf(r) && <> · <b>{sizeOf(r)}</b></>}
          <small>Posted {when(r.postedAt)}, {age(r.postedAt)}{r.checkedAt && `. Numbers from ${when(r.checkedAt)}`}</small></p>
      ) : <p className="ref-numbers">We have no numbers for this post, so open it before you use the idea.</p>}
      {works && <p><b>Why it worked:</b> {works}</p>}
      {fits && <p><b>Why it fits us:</b> {fits}</p>}
      {borrowed && <p><b>What we borrowed:</b> {borrowed}</p>}
      {r && Date.now() - Date.parse(r.postedAt) > TOO_OLD && <p className="np-hint warn">The original is more than 2 days old, so the moment may have passed.</p>}
    </aside>
  );
};

/** The reference kept with a post of ours: for drafts, approval and history. */
export const SavedReference: React.FC<{ from: PostSource | null | undefined }> = ({ from }) => (from ? <><Concept format={from.format} concept={from.concept} /><ReferenceCard reference={from.ref} url={from.url} author={from.author} borrowed={from.borrowed} /></> : null);

/** The numbers behind a post someone answers, read when it shows. Nothing is drawn when we have none. */
export const ReferenceFor: React.FC<{ url: string }> = ({ url }) => {
  const [reference, setReference] = useState<PostReference | null>(null);
  useEffect(() => {
    let on = true;
    referenceOf(url).then((r) => { if (on) setReference(r); }, () => { /* the post itself is on screen already */ });
    return () => { on = false; };
  }, [url]);
  return reference && <ReferenceCard compact lead="Replying to" reference={reference} url={url} />;
};
