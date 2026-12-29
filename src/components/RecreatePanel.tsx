import React, { useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { ConnectedAccount, OurVersions, Persona, Suggestion, TweetPost } from '../types';
import { ownPost, personas as personaApi, recreate } from '../utils/engineClient';
import { charsLeft } from '../utils/sites';
import { errorText } from './FeedParts';
import { ReferenceCard } from './ReferenceCard';
import { needsMaking, outgoing } from './Concept';
import { suggestion, SuggestionCard, useKept } from './SuggestionCard';

/** Writes new posts of our own from a post that is doing well, in the voice of one of our accounts. */
export const RecreatePanel: React.FC<{ post: Pick<TweetPost, 'text' | 'tweetUrl' | 'handle' | 'authorName'> & { id: number | string }; accounts: ConnectedAccount[]; paused: boolean; onNotify: (message: string) => void; onSaved: () => Promise<void>; /** Handle of the account to start with. */ suggested?: string }> = ({ suggested = '', post, accounts, paused, onNotify, onSaved }) => {
  const [people, setPeople] = useState<Persona[]>([]);
  const [account, setAccount] = useState(suggested);
  const [wish, setWish] = useState('');
  const [{ result, items }, setKept] = useKept<{ result: OurVersions | null; items: Suggestion[] }>(`ours:${post.id}`, { result: null, items: [] });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => { void personaApi.list().then((r) => setPeople(r.personas)).catch(() => {}); }, []);

  const write = async () => {
    setBusy('write');
    setError('');
    try {
      const next = await recreate({ text: post.text, url: post.tweetUrl, account, wish });
      setKept({ result: next, items: next.versions.map((v) => suggestion(v.text, v.angle, v.borrowed, v.check, v)) });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy('');
    }
  };
  const edit = (i: number, update: (item: Suggestion) => Suggestion) => setKept((kept) => ({ ...kept, items: kept.items.map((x, n) => (n === i ? update(x) : x)) }));
  const connected = accounts.find((a) => a.name.toLowerCase() === result?.account.toLowerCase());
  const keep = async (i: number, action: 'save' | 'submit') => {
    if (!result) return;
    setBusy(`${action}${i}`);
    try {
      await ownPost(action, { text: outgoing(items[i].text, items[i], post.tweetUrl), targets: [{ account: connected?.name || result.account }], from: { url: post.tweetUrl, author: post.handle || post.authorName, draft: items[i].first, borrowed: items[i].borrowed, format: items[i].format, concept: items[i].concept } });
      edit(i, (x) => ({ ...x, sent: action === 'save' ? 'draft' : 'approval' }));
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
          {people.map((p) => <option key={p.handle} value={p.handle}>{p.name} · @{p.handle}{p.handle === suggested ? ' (best fit)' : ''}</option>)}
        </select>
        <input maxLength={300} aria-label="Anything it should do" placeholder="Optional: a focus or idea" value={wish} onChange={(e) => setWish(e.target.value)} />
        <button type="submit" className="fx-pill" disabled={Boolean(busy)}>{busy === 'write' ? 'Writing' : result ? 'Write again' : 'Write 3 versions'}</button>
      </form>
      {error && <p className="np-hint warn" role="alert">{error}</p>}
      {result && (
        <div aria-live="polite">
          <div className="rc-for"><b>Written for {result.name}</b><span className="fx-meta">{result.account}</span><p>{result.reason}</p></div>
          <ReferenceCard compact reference={result.reference} url={post.tweetUrl} author={post.authorName} works={result.works} />
          {!result.fits && <p className="np-hint warn">This topic does not suit our accounts well. Think twice before posting.</p>}
          {result.already.length > 0 && <p className="np-hint warn">There is already a version of this post for {result.already.join(', ')}. Use a clearly different point, or skip it.</p>}
          {!connected && <p className="np-hint">{result.account} is not connected yet, so these can only be saved as drafts.</p>}
          {items.map((v, i) => (
            <SuggestionCard key={i} item={v} kind="post" title={`Version ${i + 1}`} account={result.account} url={post.tweetUrl} source={post.text} disabled={Boolean(v.sent)}
              others={items.filter((_, n) => n !== i).map((x) => x.text)} onChange={(update) => edit(i, update)}>
              {v.sent ? <span className="fx-meta">{v.sent === 'draft' ? 'Saved to your drafts' : 'Waiting for approval'}</span> : (
                <>
                  <button type="button" className="fx-pill ghost" disabled={Boolean(busy) || !v.text.trim()} onClick={() => void keep(i, 'save')}>Save draft</button>
                  <button type="button" className="fx-pill" disabled={Boolean(busy) || paused || !connected || needsMaking(v) || !v.text.trim() || charsLeft('x', outgoing(v.text, v, post.tweetUrl).trim()) < 0} onClick={() => void keep(i, 'submit')}><Send size={14} /> Send for approval</button>
                </>
              )}
              {v.borrowed && <p className="sg-borrowed"><b>What we borrowed:</b> {v.borrowed}</p>}
            </SuggestionCard>
          ))}
          <p className="fx-meta">Post one version from one account. Always read it before sending.{!result.checked && ` The persona of ${result.name} is a first draft that nobody has checked yet.`}</p>
        </div>
      )}
    </section>
  );
};
