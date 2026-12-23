import React, { useEffect, useState } from 'react';
import { AlertTriangle, Send } from 'lucide-react';
import { ConnectedAccount, OurVersions, Persona, TweetPost } from '../types';
import { ownPost, personas as personaApi, recreate } from '../utils/engineClient';
import { charsLeft } from '../utils/sites';
import { errorText } from './FeedParts';

interface Item { angle: string; text: string; first: string; check: string[]; sent?: 'draft' | 'approval' }

/** Writes new posts of our own from a post that is doing well, in the voice of one of our accounts. */
export const RecreatePanel: React.FC<{ post: TweetPost; accounts: ConnectedAccount[]; paused: boolean; onNotify: (message: string) => void; onSaved: () => Promise<void> }> = ({ post, accounts, paused, onNotify, onSaved }) => {
  const [people, setPeople] = useState<Persona[]>([]);
  const [account, setAccount] = useState('');
  const [wish, setWish] = useState('');
  const [result, setResult] = useState<OurVersions | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => { void personaApi.list().then((r) => setPeople(r.personas)).catch(() => {}); }, []);

  const write = async () => {
    setBusy('write');
    setError('');
    try {
      const next = await recreate({ text: post.text, url: post.tweetUrl, account, wish });
      setResult(next);
      setItems(next.versions.map((v) => ({ ...v, first: v.text })));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy('');
    }
  };
  const edit = (i: number, patch: Partial<Item>) => setItems((list) => list.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  const connected = accounts.find((a) => a.name.toLowerCase() === result?.account.toLowerCase());
  const keep = async (i: number, action: 'save' | 'submit') => {
    if (!result) return;
    setBusy(`${action}${i}`);
    try {
      await ownPost(action, { text: items[i].text, targets: [{ account: connected?.name || result.account }], from: { url: post.tweetUrl, author: post.handle || post.authorName, draft: items[i].first } });
      edit(i, { sent: action === 'save' ? 'draft' : 'approval' });
      onNotify(action === 'save' ? 'Saved to your drafts in New Post' : `Sent for approval, to go out as ${result.account}`);
      await onSaved();
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="rc-panel" aria-label="Recreate our version">
      <h3>Make our own version</h3>
      <p className="fx-meta">The AI takes the idea and writes new posts in the voice of one of our accounts.</p>
      <form className="rc-form" onSubmit={(e) => { e.preventDefault(); void write(); }}>
        <select aria-label="Account to write for" value={account} onChange={(e) => setAccount(e.target.value)}>
          <option value="">Best account (AI chooses)</option>
          {people.map((p) => <option key={p.handle} value={p.handle}>{p.name} · @{p.handle}</option>)}
        </select>
        <input maxLength={300} aria-label="Anything it should do" placeholder="Optional: a focus or idea" value={wish} onChange={(e) => setWish(e.target.value)} />
        <button type="submit" className="fx-pill" disabled={Boolean(busy)}>{busy === 'write' ? 'Writing' : result ? 'Write again' : 'Write 3 versions'}</button>
      </form>
      {error && <p className="np-hint warn" role="alert">{error}</p>}
      {result && (
        <div aria-live="polite">
          <div className="rc-for"><b>Written for {result.name}</b><span className="fx-meta">{result.account}</span><p>{result.reason}</p><p><b>Why the original works:</b> {result.works}</p></div>
          {!result.fits && <p className="np-hint warn">This topic does not suit our accounts well. Think twice before posting.</p>}
          {result.already.length > 0 && <p className="np-hint warn">There is already a version of this post for {result.already.join(', ')}. Use a clearly different point, or skip it.</p>}
          {!connected && <p className="np-hint">{result.account} is not connected yet, so these can only be saved as drafts.</p>}
          {items.map((v, i) => {
            const left = charsLeft('x', v.text.trim());
            return (
              <article key={i} className="rc-item">
                <strong>{v.angle || `Version ${i + 1}`}</strong>
                <textarea aria-label={`Version ${i + 1}`} rows={Math.min(9, v.text.split('\n').length + Math.ceil(v.text.length / 60))} value={v.text} disabled={Boolean(v.sent)} onChange={(e) => edit(i, { text: e.target.value })} />
                {!v.sent && v.check.map((c) => <p key={c} className="np-hint warn"><AlertTriangle size={13} aria-hidden="true" /> {c}</p>)}
                <div className="np-foot">
                  <span className={`np-count${left < 0 ? ' over' : ''}`} title="Characters left">{left}</span>
                  {v.sent ? <span className="fx-meta">{v.sent === 'draft' ? 'Saved to your drafts' : 'Waiting for approval'}</span> : (
                    <>
                      <button type="button" className="fx-pill ghost" disabled={Boolean(busy) || !v.text.trim()} onClick={() => void keep(i, 'save')}>Save draft</button>
                      <button type="button" className="fx-pill" disabled={Boolean(busy) || paused || !connected || !v.text.trim() || left < 0} onClick={() => void keep(i, 'submit')}><Send size={14} /> Send for approval</button>
                    </>
                  )}
                </div>
              </article>
            );
          })}
          <p className="fx-meta">Post one version from one account. Always read it before sending.{!result.checked && ` The persona of ${result.name} is a first draft that nobody has checked yet.`}</p>
        </div>
      )}
    </section>
  );
};
