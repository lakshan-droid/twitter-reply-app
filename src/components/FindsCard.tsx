import React, { useCallback, useEffect, useState } from 'react';
import { ConnectedAccount, Find, FindKind, Finds } from '../types';
import { checkFit, listFinds, rejectFind } from '../utils/engineClient';
import { FIT_PASS, FitLine } from './FitLine';
import { errorText } from './FeedParts';
import { RecreatePanel } from './RecreatePanel';
import { Tabs } from './EngineParts';
import { ReferenceCard } from './ReferenceCard';
import { RejectForm } from './RejectForm';

const KINDS: { id: FindKind; name: string }[] = [
  { id: 'fun', name: 'Just for fun' }, { id: 'small', name: 'Small accounts' }, { id: 'founder', name: 'Founders' }, { id: 'brand', name: 'Brands' }, { id: 'news', name: 'News' }, { id: 'politics', name: 'US politics' },
];
const FRESH: Record<Find['fresh'], { word: string; tone: string }> = {
  top: { word: 'Under 6 hours', tone: 'green' }, preferred: { word: 'Under 12 hours', tone: 'green' }, accepted: { word: 'Under 24 hours', tone: '' }, growing: { word: 'Older, still speeding up', tone: 'amber' },
};
const FIRST = 6;

/** Posts and news that are fresh and did far better than normal, each with its proof and our own version one click away. */
export const FindsCard: React.FC<{ accounts: ConnectedAccount[]; paused: boolean; onNotify: (message: string) => void; onSaved: () => Promise<void>; /** Trends got their fit too. */ onChecked: () => void }> = ({ onChecked, accounts, paused, onNotify, onSaved }) => {
  const [data, setData] = useState<Finds | null>(null);
  const [error, setError] = useState('');
  const [kind, setKind] = useState<FindKind | 'all' | 'unfit'>('all');
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState('');
  const [shown, setShown] = useState(FIRST);
  const [rejecting, setRejecting] = useState('');
  const [busy, setBusy] = useState(false);
  const reject = async (url: string, criterion: string, reason: string) => {
    setBusy(true);
    try { setData(await rejectFind({ url, criterion, reason })); setRejecting(''); onNotify('Rejected. The engine will not build on this post.'); } catch (err) { onNotify(errorText(err)); } finally { setBusy(false); }
  };

  const load = useCallback(async () => {
    try { setData(await listFinds()); setError(''); } catch (err) { setError(errorText(err)); }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 5 * 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const unchecked = (data?.finds || []).filter((f) => !f.fit).length;
  const check = async () => {
    setChecking(true);
    try {
      const next = await checkFit();
      setData(next);
      onChecked();
      if (next.finds.some((f) => !f.fit)) onNotify('The AI did not answer for all of them. Try again in a minute.');
    } catch (err) { onNotify(errorText(err)); } finally { setChecking(false); }
  };
  const of = (k: FindKind | 'all' | 'unfit') => (k === 'unfit' ? data?.unfit || [] : (data?.finds || []).filter((f) => k === 'all' || f.kinds.includes(k)));
  const list = of(kind);
  const out = data ? [
    data.out.weak && `${data.out.weak} had too few views, likes or outlets`, data.out.fading && `${data.out.fading} slowed down after 24 hours`, data.out.noNumbers && `${data.out.noNumbers} come from sites that show no numbers`, data.out.rejected && `${data.out.rejected} rejected by us`, data.out.unfit && `${data.out.unfit} did well but are not relevant to us`,
  ].filter(Boolean).join(', ') : '';

  return (
    <section className="atlas-card rc-card" aria-label="Posts worth recreating">
      <header>
        <div>
          <h3>Posts worth recreating</h3>
          <p>Fresh posts that did far better than normal for their size, and news that many outlets carry. The best ones for us come first.</p>
        </div>
        {unchecked > 0 && <button type="button" className="fx-pill ghost" disabled={checking} onClick={() => void check()}>{checking ? 'Checking' : `Check how ${unchecked} fit us`}</button>}
      </header>
      {error && <p className="np-hint warn" role="alert">{error}</p>}
      {data && data.total + data.unfit.length > 0 && (
        <Tabs label="Kind of post" tabs={[{ id: 'all', name: 'All', n: data.finds.length }, ...KINDS.map((k) => ({ ...k, n: of(k.id).length })), ...(data.unfit.length ? [{ id: 'unfit', name: 'Not relevant to us', n: data.unfit.length }] : [])]} value={kind} onChange={(k) => { setKind(k as FindKind | 'all' | 'unfit'); setShown(FIRST); }} />
      )}
      {data && list.length === 0 && <p className="rc-none">{data.looked === 0 ? 'There are no posts to look at yet.' : data.total === 0 ? 'Nothing is good enough right now.' : 'None of this kind right now.'}</p>}
      <div className="fd-list">
        {list.slice(0, shown).map((f) => {
          const r = f.reference;
          return (
            <article key={f.key} className={open === f.key ? 'open' : undefined}>
              <ReferenceCard reference={r} url={r.url} lead="By">
                <span className={`fx-tag ${FRESH[f.fresh].tone}`}>{FRESH[f.fresh].word}</span>
              </ReferenceCard>
              {f.fit && <FitLine fit={f.fit} />}
              {f.topic && <p className="fd-topic"><b>{f.topic.name}.</b> {f.topic.why}</p>}
              {f.kinds.includes('politics') && <p className="fd-topic">Politics: write about what it means for AI, crypto or markets, and take no side.</p>}
              <button type="button" className="fx-pill ghost" aria-expanded={open === f.key} onClick={() => setOpen(open === f.key ? '' : f.key)}>{open === f.key ? 'Close' : 'Make our version'}</button>
              <button type="button" className="sg-tool" aria-expanded={rejecting === f.key} onClick={() => setRejecting(rejecting === f.key ? '' : f.key)}>Reject</button>
              {rejecting === f.key && <RejectForm post="Nobody builds on it any more." busy={busy} onReject={(_, criterion, reason) => void reject(r.url, criterion, reason)} />}
              {open === f.key && <RecreatePanel suggested={f.fit && f.fit.score >= FIT_PASS ? f.fit.account.slice(1) : ''} post={{ id: f.key, text: r.text, tweetUrl: r.url, handle: r.author, authorName: r.name }} accounts={accounts} paused={paused} onNotify={onNotify} onSaved={onSaved} />}
            </article>
          );
        })}
      </div>
      {list.length > shown && <button type="button" className="fx-more" onClick={() => setShown((n) => n + 12)}>Show more</button>}
      {data && data.looked > 0 && <p className="fd-looked">{data.total} of the {data.looked.toLocaleString()} posts and stories from the last 2 days passed.{out && ` Left out: ${out}.`}</p>}
    </section>
  );
};
