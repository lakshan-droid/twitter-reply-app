import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, RefreshCw } from 'lucide-react';
import { LiveTrends } from '../types';
import { trends as api } from '../utils/engineClient';
import { FitLine } from './FitLine';
import { errorText, platformInfo, safeLink, shortTime } from './FeedParts';

const MOVES = {
  rising: { tone: 'green', word: 'Rising', icon: <ArrowUpRight size={13} aria-hidden="true" /> },
  steady: { tone: '', word: 'Steady', icon: <ArrowRight size={13} aria-hidden="true" /> },
  cooling: { tone: '', word: 'Cooling', icon: <ArrowDownRight size={13} aria-hidden="true" /> },
};
const siteName = (site: string) => (site === 'news' ? 'News' : platformInfo(site).name);

/** What people are starting to talk about, from every site the engine reads. */
export const LiveTrendsCard: React.FC<{ onOpenPost: (xPostId: string) => boolean; onNotify: (message: string) => void; /** Goes up when the list should be read again. */ version: number }> = ({ version, onOpenPost, onNotify }) => {
  const [data, setData] = useState<LiveTrends | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setData(await api.list()); setError(''); } catch (err) { setError(errorText(err)); }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 5 * 60_000);
    return () => clearInterval(timer);
  }, [load, version]);

  const refresh = async () => {
    setBusy(true);
    try { setData(await api.refresh()); setError(''); } catch (err) { onNotify(errorText(err)); } finally { setBusy(false); }
  };

  return (
    <section className="atlas-card rc-card" aria-label="Live trends">
      <header>
        <div>
          <h3>Live trends</h3>
          <p>What people started talking about in the last 24 hours, on X, other sites and in the news.{data?.checkedAt && ` Updated at ${new Date(data.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`}</p>
        </div>
        <button type="button" className="fx-pill ghost" disabled={busy} onClick={() => void refresh()}><RefreshCw size={14} className={busy ? 'spin-icon' : ''} /> {busy ? 'Looking' : 'Update'}</button>
      </header>
      {error && <p className="np-hint warn" role="alert">{error}</p>}
      {data && data.trends.length === 0 && !error && <p className="rc-none">{data.checkedAt ? 'Nothing stands out right now. It looks again every hour.' : 'It has not looked yet. It looks every hour, or press Update.'}</p>}
      {data && data.trends.length > 0 && (
        <ol className="lt-list">
          {data.trends.map((t) => {
            const move = MOVES[t.direction];
            return (
              <li key={t.id}>
                <div className="lt-head"><strong>{t.name}</strong><span className={`fx-tag ${move.tone}`}>{move.icon} {move.word}</span>{t.isNew && <span className="fx-tag coral">New</span>}</div>
                {t.why && <p>{t.why}</p>}
                <p className="lt-meta">{t.recent} in the last 3 hours, {t.total} today · {t.sites.map(siteName).join(', ')}</p>
                {t.fit && <FitLine fit={t.fit} />}
                <details>
                  <summary>See the posts</summary>
                  <ul>
                    {t.items.map((i) => (
                      <li key={i.key}>
                        <a href={safeLink(i.url)} target="_blank" rel="noreferrer" onClick={(e) => { if (i.xPostId && onOpenPost(i.xPostId)) e.preventDefault(); }}>{i.text}</a>
                        <small>{i.site === 'news' ? 'News' : `${i.by} on ${siteName(i.site)}`} · {shortTime(i.at)}</small>
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            );
          })}
        </ol>
      )}
      {data?.by === 'words' && data.trends.length > 0 && <p className="rc-none">Grouped by shared words for now, because the AI is not connected or did not answer.</p>}
    </section>
  );
};
