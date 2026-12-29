import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowUp, Loader2, RefreshCw, ThumbsDown, Undo2 } from 'lucide-react';
import { Shape, Suggestion } from '../types';
import { revise } from '../utils/engineClient';
import { charsLeft } from '../utils/sites';
import { Concept, FORMAT_NAMES, needsMaking, outgoing } from './Concept';
import { errorText } from './FeedParts';
import { RejectForm, TEXT_CRITERIA } from './RejectForm';

export const suggestion = (text: string, label = '', borrowed = '', check: string[] = [], { format, concept }: Shape = {}): Suggestion => ({ format, concept, first: text, text, label, borrowed, check, log: [], past: [] });

/** State that survives closing the panel or a reload, in this browser tab only. */
export function useKept<T>(key: string, start: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const name = `echo-kept:${key}`;
  const [value, setValue] = useState<T>(() => { try { const kept = sessionStorage.getItem(name); return kept ? JSON.parse(kept) : start; } catch { return start; } });
  useEffect(() => { try { sessionStorage.setItem(name, JSON.stringify(value)); } catch { /* storage is full or off */ } }, [name, value]);
  return [value, setValue];
}

/** One suggestion: edit it, tell the AI what to change, ask for a new one, or reject it. The others stay as they are. */
export const SuggestionCard: React.FC<{
  item: Suggestion; kind: 'reply' | 'post'; account: string; url: string; source: string; others: string[]; title: string; disabled?: boolean;
  onChange: (update: (item: Suggestion) => Suggestion) => void;
  /** Rejects the post itself, where another one can take its place. */
  onRejectPost?: (criterion: string, reason: string) => Promise<void>;
  /** What can be done with the finished text. */
  children?: React.ReactNode;
}> = ({ item, kind, account, url, source, others, title, disabled, onChange, onRejectPost, children }) => {
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState<'' | 'change' | 'new' | 'reject'>('');
  const [error, setError] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (box.current?.scrollHeight) { box.current.style.height = 'auto'; box.current.style.height = `${box.current.scrollHeight + 2}px`; } }, [item.text]);
  const left = charsLeft('x', outgoing(item.text, item, url).trim());
  const off = disabled || Boolean(busy);
  const last = item.log[item.log.length - 1];

  const run = async (action: 'change' | 'new' | 'reject', words = '', criterion = '') => {
    const failed = TEXT_CRITERIA.find((c) => c.id === criterion)?.name;
    setBusy(action);
    setError('');
    try {
      const next = await revise({ kind, action, text: item.text, format: item.format, concept: item.concept, account, url, source, others, ...(action === 'reject' ? { criterion, reason: words } : { ask: words }), asked: item.log.map((l) => l.ask).filter(Boolean) });
      onChange((old) => ({
        // A changed text still counts as the same draft, a new one starts over.
        ...old, first: action === 'change' ? old.first : next.text, text: next.text, label: next.label || old.label, borrowed: next.borrowed || old.borrowed, format: next.format, concept: next.concept, check: next.check,
        log: action === 'change' ? [...old.log, { ask: words, said: next.said }] : [{ ask: '', said: action === 'reject' ? `Rejected: ${failed}${words ? ` (${words})` : ''}. Here is a new one.` : 'Here is a new one.' }],
        past: [...old.past, { first: old.first, text: old.text, label: old.label, borrowed: old.borrowed, format: old.format, concept: old.concept, check: old.check, log: old.log }].slice(-10),
      }));
      setAsk('');
      setRejecting(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy('');
    }
  };
  const undo = () => onChange((old) => { const before = old.past[old.past.length - 1]; return before ? { ...old, ...before, past: old.past.slice(0, -1) } : old; });

  return (
    <article className="sg-card" aria-busy={Boolean(busy)}>
      <div className="sg-head">
        <strong>{item.label || title}</strong>
        {kind === 'post' && item.format && <span className="fx-tag">{FORMAT_NAMES[item.format]}</span>}
        {item.past.length > 0 && <button type="button" className="sg-tool" disabled={off} onClick={undo}><Undo2 size={14} aria-hidden="true" /> Undo</button>}
        <button type="button" className="sg-tool" disabled={off} onClick={() => void run('new')}>{busy === 'new' ? <Loader2 size={14} className="spin-icon" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />} {busy === 'new' ? 'Writing' : 'New one'}</button>
        <button type="button" className="sg-tool" disabled={off} aria-expanded={rejecting} onClick={() => setRejecting((v) => !v)}><ThumbsDown size={14} aria-hidden="true" /> Reject</button>
      </div>
      <textarea ref={box} aria-label={title} rows={2} value={item.text} disabled={off} onChange={(e) => { const text = e.target.value; onChange((old) => ({ ...old, text })); }} />
      <Concept format={item.format} concept={item.concept} />
      {item.check.map((c) => <p key={c} className="np-hint warn"><AlertTriangle size={13} aria-hidden="true" /> {c}</p>)}
      {rejecting && (
        <RejectForm text post={onRejectPost && 'The post is not used again, and an idea from another post takes this place.'} busy={off} onReject={(about, criterion, reason) => {
          if (about === 'text' || !onRejectPost) { void run('reject', reason, criterion); return; }
          setBusy('reject');
          void onRejectPost(criterion, reason).catch((err) => setError(errorText(err))).finally(() => setBusy(''));
        }} />
      )}
      {last && <p className="sg-said" role="status">{last.ask && <b>“{last.ask}” </b>}{last.said}</p>}
      <form className="sg-ask" onSubmit={(e) => { e.preventDefault(); if (ask.trim()) void run('change', ask.trim()); }}>
        <input maxLength={500} aria-label={`Tell the AI what to change in: ${title}`} placeholder="Tell the AI what to change" value={ask} disabled={off} onChange={(e) => setAsk(e.target.value)} />
        <button type="submit" className="sg-send" aria-label="Change it" title="Change it" disabled={off || !ask.trim() || !item.text.trim()}>{busy === 'change' ? <Loader2 size={16} className="spin-icon" /> : <ArrowUp size={16} />}</button>
      </form>
      {error && <p className="np-hint warn" role="alert">{error}</p>}
      {kind === 'post' && needsMaking(item) && <p className="np-hint">Make the {item.format === 'video' ? 'video' : 'picture'} first. Save this as a draft, then post it by hand on X, because pictures cannot go to X from here yet.</p>}
      {kind === 'post' && item.format === 'quote' && <p className="np-hint">The link of the original is added at the end, so X shows it as a quote.</p>}
      <div className="np-foot"><span className={`np-count${left < 0 ? ' over' : ''}`} title="Characters left">{left}</span>{children}</div>
    </article>
  );
};
