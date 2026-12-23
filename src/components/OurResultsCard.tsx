import React, { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw, ThumbsDown, ThumbsUp } from 'lucide-react';
import { OurResultCard, OurResults } from '../types';
import { ourResults } from '../utils/engineClient';
import { formatCompactNumber } from '../utils/replyHelpers';
import { errorText, safeLink } from './FeedParts';
import { plural, Tabs } from './EngineParts';

const views = (n: number | null) => formatCompactNumber(Math.round(n ?? 0));

const One: React.FC<{ post: OurResultCard }> = ({ post }) => {
  const live = safeLink(post.url);
  return (
    <li>
      <span><b>{views(post.views)}</b> views</span>
      <span>
        <span className="en-clip">{post.text}</span>
        <small>{post.kind === 'reply' ? 'Reply' : 'Post'} · {plural(post.likes, 'like')} · {plural(post.replies, 'reply', 'replies')}{live && <> · <a href={live} target="_blank" rel="noreferrer">View <ExternalLink size={11} /></a></>}</small>
      </span>
    </li>
  );
};

/** What our own replies and posts taught the AI, one account at a time. */
export const OurResultsCard: React.FC<{ isAdmin: boolean; onNotify: (msg: string) => void }> = ({ isAdmin, onNotify }) => {
  const [data, setData] = useState<OurResults | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState('');
  useEffect(() => { ourResults.get().then(setData, (err) => setError(errorText(err))); }, []);

  const check = async () => {
    setBusy(true);
    try {
      const res = await ourResults.check();
      setData(res.results);
      onNotify(res.check.checked ? `Checked ${plural(res.check.checked, 'post')} on X` : res.check.reason || 'Nothing to check yet');
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const one = data?.accounts.find((a) => a.account === picked) ?? data?.accounts[0];
  return (
    <section className="en-card en-ours">
      <header>
        <div>
          <h3>How our own posts do</h3>
          <p className="en-sub">Checked 1 hour, 24 hours and 3 days after posting on X. The AI uses this when it writes.</p>
        </div>
        {isAdmin && <button type="button" className="fx-pill ghost" onClick={() => void check()} disabled={busy} title="Uses one X read per post"><RefreshCw size={13} className={busy ? 'spin-icon' : ''} /> {busy ? 'Checking…' : 'Check now'}</button>}
      </header>
      {error && <p className="en-empty" role="alert">{error}</p>}
      {!data && !error && <p className="en-sub" role="status">Loading…</p>}
      {data && !one && <p className="en-empty">Nothing yet. This starts with the first reply or post that goes out to X from this app.</p>}
      {data && one && <>
        {data.accounts.length > 1 && <Tabs label="Account" value={one.account} onChange={setPicked} tabs={data.accounts.map((a) => ({ id: a.account, name: a.account }))} />}
        {one.best.length === 0
          ? <p className="en-empty">{plural(one.waiting, 'post')} from {one.account} {one.waiting === 1 ? 'is' : 'are'} less than a day old or not checked yet.</p>
          : <>
            <dl className="en-facts">
              {one.replies.n > 0 && <div><dd>{views(one.replies.views)}</dd><dt>views on a usual reply ({one.replies.n})</dt></div>}
              {one.posts.n > 0 && <div><dd>{views(one.posts.views)}</dd><dt>views on a usual post ({one.posts.n})</dt></div>}
            </dl>
            <div className="en-ours-lists">
              <div><h4>Did best</h4><ul>{one.best.map((p) => <One key={p.url} post={p} />)}</ul></div>
              <div>
                <h4>What works for {one.account}</h4>
                {one.patterns.length === 0
                  ? <p className="en-empty">No clear pattern yet. It shows up once enough posts have results.</p>
                  : <ul className="en-findings good">{one.patterns.map((p) => (
                    <li key={p.trait}>{p.times > 1 ? <ThumbsUp size={15} aria-label="Does well" /> : <ThumbsDown size={15} aria-label="Does badly" />}<span>A post that {p.trait}<small>{p.n} posts against {p.others}</small></span><b>{p.times}× views</b></li>
                  ))}</ul>}
                {one.weak.length > 0 && <><h4>Did worst</h4><ul>{one.weak.map((p) => <One key={p.url} post={p} />)}</ul></>}
              </div>
            </div>
          </>}
        {data.due > 0 && <p className="en-sub">{plural(data.due, 'post')} {data.due === 1 ? 'is' : 'are'} waiting for a check.</p>}
      </>}
    </section>
  );
};
