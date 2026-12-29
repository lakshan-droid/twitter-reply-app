import React, { useState } from 'react';
import { PostCriterion, TextCriterion } from '../types';

export const POST_CRITERIA: { id: PostCriterion; name: string }[] = [
  { id: 'freshness', name: 'Too old' }, { id: 'performance', name: 'Low impressions' }, { id: 'fit', name: 'Not relevant to us' }, { id: 'risk', name: 'Too risky for us' },
];
export const TEXT_CRITERIA: { id: TextCriterion; name: string }[] = [
  { id: 'originality', name: 'Not original' }, { id: 'personality', name: 'Not our voice' }, { id: 'engagement', name: 'Would not get reactions' }, { id: 'human', name: 'Sounds like AI' }, { id: 'safe', name: 'Wrong or unsafe' },
];

/** Reject on one of our criteria. About the text: a new text. About the post: it is not used again. */
export const RejectForm: React.FC<{ text?: boolean; post?: string; busy: boolean; onReject: (about: 'text' | 'post', criterion: string, reason: string) => void }> = ({ text, post, busy, onReject }) => {
  const [picked, setPicked] = useState('');
  const [reason, setReason] = useState('');
  const chips = (about: 'text' | 'post', list: { id: string; name: string }[]) => (
    <div className="sg-chips">{list.map((c) => <button key={c.id} type="button" disabled={busy} aria-pressed={picked === `${about}:${c.id}`} onClick={() => setPicked(`${about}:${c.id}`)}>{c.name}</button>)}</div>
  );
  return (
    <form className="sg-reject" onSubmit={(e) => { e.preventDefault(); const [about, criterion] = picked.split(':'); if (criterion) onReject(about as 'text' | 'post', criterion, reason.trim()); }}>
      {text && <><span><b>The text.</b> You get a new one from the same post.</span>{chips('text', TEXT_CRITERIA)}</>}
      {post && <><span><b>The post it is based on.</b> {post}</span>{chips('post', POST_CRITERIA)}</>}
      <div className="sg-ask">
        <input maxLength={300} aria-label="More detail" placeholder="More detail (optional)" value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
        <button type="submit" className="fx-pill" disabled={busy || !picked}>{busy ? 'Working' : 'Reject'}</button>
      </div>
    </form>
  );
};
