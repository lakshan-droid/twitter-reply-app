import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Brain, Check, GraduationCap, Star, ThumbsDown, ThumbsUp } from 'lucide-react';
import { EngineBudget, EngineSettings, EngineWorkerStatus, TweetPost } from '../types';
import { liveAgeMin, timeAgoLabel } from '../utils/postTime';
import { EngineInsights, learning, LearningDay, PatternRow } from '../utils/engineClient';
import { errorText } from './FeedParts';
import { EditLessonsCard } from './EditLessonsCard';
import { LearningReadsCard } from './LearningReadsCard';
import { OurResultsCard } from './OurResultsCard';
import { Bars, count, dayName, Fold, Meter, pct, plural, StatusCard } from './EngineParts';

interface EngineInsightsViewProps {
  posts: TweetPost[];
  isAdmin: boolean;
  viralThreshold: number;
  onOpenPost: (id: number) => void;
  onSaveThreshold: (t: number) => void;
  onNotify: (msg: string) => void;
  onLearned: () => void;
  settings: EngineSettings | null;
  budget: EngineBudget | null;
  worker: EngineWorkerStatus | null;
}

const DIMENSIONS: Array<{ key: string; label: string; one: string }> = [
  { key: 'topic', label: 'Topics', one: 'Topic' },
  { key: 'type', label: 'Post types', one: 'Post type' },
  { key: 'hook', label: 'Openings', one: 'Opening' },
  { key: 'format', label: 'Formats', one: 'Format' },
  { key: 'hour', label: 'Time of day', one: 'Time of day' },
  { key: 'tier', label: 'Account size', one: 'Followers' },
];

const TYPE_NAMES: Record<string, string> = { Launch: 'Launch posts', News: 'News posts', Opinion: 'Opinions', Question: 'Questions', Tutorial: 'Tutorials', Data: 'Posts that share data', Story: 'Stories', Humor: 'Jokes', Promo: 'Promotions' };
const HOOK_NAMES: Record<string, string> = { 'Breaking / launch': 'breaking news', 'I built...': '“I built…”', Question: 'a question', 'Number / stat': 'a number', Contrarian: 'an unpopular opinion', Prediction: 'a prediction', 'Humor / meme': 'a joke' };
const FORMAT_NAMES: Record<string, string> = { 'Video/GIF': 'Posts with a video', Image: 'Posts with one image', 'Multi-image': 'Posts with several images', 'Quote tweet': 'Quote posts', 'Long post': 'Long posts', 'Text only': 'Text-only posts' };

/** A pattern as words anyone can read. Null when it says nothing useful ("Other", "Unknown"). */
function sayPattern(dimension: string, value: string): string | null {
  if (dimension === 'topic') return `Posts about ${value}`;
  if (dimension === 'type') return TYPE_NAMES[value] ?? null;
  if (dimension === 'hook') return HOOK_NAMES[value] ? `Posts that open with ${HOOK_NAMES[value]}` : null;
  if (dimension === 'format') return FORMAT_NAMES[value] ?? null;
  if (dimension === 'hour') return `Posts made ${value}`;
  if (dimension === 'tier') return value === 'Unknown' ? null : `Accounts with ${value} followers`;
  return null;
}

interface Finding { text: string; n: number; viral: number; lift: number }

/** What did clearly better or worse than average over the 8 days compared. Small groups are pulled towards the average. */
function findings(dimensions: Record<string, PatternRow[]> | undefined): { more: Finding[]; less: Finding[] } {
  const sum = (rows: PatternRow[], get: (r: PatternRow) => number) => rows.reduce((t, r) => t + get(r), 0);
  // Every post has exactly one format, so this dimension adds up to all posts.
  const all = dimensions?.format ?? [];
  const total = sum(all, (r) => r.latest.n + r.previous.n);
  const average = total ? sum(all, (r) => r.latest.viral + r.previous.viral) / total : 0;
  if (!average) return { more: [], less: [] };
  const list: Finding[] = [];
  for (const { key } of DIMENSIONS) {
    for (const r of dimensions?.[key] ?? []) {
      const text = sayPattern(key, r.value);
      const n = r.latest.n + r.previous.n;
      const viral = r.latest.viral + r.previous.viral;
      if (text && n >= 8) list.push({ text, n, viral, lift: (viral + 5 * average) / (n + 5) / average });
    }
  }
  return {
    more: list.filter((f) => f.lift >= 1.3).sort((a, b) => b.lift - a.lift).slice(0, 5),
    less: list.filter((f) => f.lift <= 0.7).sort((a, b) => a.lift - b.lift).slice(0, 3),
  };
}

const caught = (d: LearningDay) => d.accuracy?.earlyCatchRate ?? null;

/** One line: the share of viral posts flagged within 30 minutes, by day. */
const CatchChart: React.FC<{ days: LearningDay[] }> = ({ days }) => {
  const [at, setAt] = useState<number | null>(null);
  const time = (d: LearningDay) => Date.parse(`${d.day}T00:00:00Z`);
  const start = time(days[0]);
  const span = Math.max(1, time(days[days.length - 1]) - start);
  const x = (d: LearningDay) => ((time(d) - start) / span) * 100;
  const y = (d: LearningDay) => 100 - (caught(d) ?? 0) * 100;
  const shown = days[at ?? days.length - 1];
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const pos = ((e.clientX - box.left) / box.width) * 100;
    setAt(days.reduce((best, d, i) => (Math.abs(x(d) - pos) < Math.abs(x(days[best]) - pos) ? i : best), 0));
  };
  return (
    <div className="en-chart">
      <div className="en-axis" aria-hidden="true"><span>100%</span><span>50%</span><span>0%</span></div>
      <div className="en-plot" role="img" aria-label={`Viral posts caught early, from ${pct(caught(days[0]))} on ${dayName(days[0].day)} to ${pct(caught(days[days.length - 1]))} on ${dayName(days[days.length - 1].day)}`}
        onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {[0, 50, 100].map((g) => <line key={g} x1="0" x2="100" y1={g} y2={g} />)}
          <polyline points={days.map((d) => `${x(d)},${y(d)}`).join(' ')} />
        </svg>
        {at !== null && <i className="en-cross" style={{ left: `${x(shown)}%` }} />}
        <i className="en-dot" style={{ left: `${x(shown)}%`, top: `${y(shown)}%` }} />
        <span className="en-tip" style={{ left: `${x(shown)}%`, top: `${y(shown)}%`, transform: `translate(${x(shown) > 70 ? '-100%' : x(shown) < 30 ? '0' : '-50%'}, ${y(shown) < 35 ? '14px' : 'calc(-100% - 12px)'})` }}>
          <b>{pct(caught(shown))}</b> {dayName(shown.day)}
        </span>
      </div>
      <div className="en-days" aria-hidden="true"><span>{dayName(days[0].day)}</span><span>{dayName(days[days.length - 1].day)}</span></div>
    </div>
  );
};

export const EngineInsightsView: React.FC<EngineInsightsViewProps> = ({ posts, isAdmin, viralThreshold, onOpenPost, onSaveThreshold, onNotify, onLearned, settings, budget, worker }) => {
  const [data, setData] = useState<EngineInsights | null>(null);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [dimension, setDimension] = useState('topic');
  const [threshold, setThreshold] = useState(Math.round(viralThreshold * 100));

  useEffect(() => setThreshold(Math.round(viralThreshold * 100)), [viralThreshold]);

  const load = useCallback(async () => {
    try {
      setData(await learning.insights());
      setError('');
    } catch (err) {
      setError(errorText(err));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const hot = useMemo(
    () => posts
      .filter((p) => liveAgeMin(p) <= 180 && p.status !== 'Replied' && p.viralChance != null)
      .sort((a, b) => (b.viralChance ?? 0) - (a.viralChance ?? 0))
      .slice(0, 5),
    [posts]
  );
  const found = useMemo(() => findings(data?.latest?.patterns?.dimensions), [data]);

  const runNow = async () => {
    setRunning(true);
    try {
      const res = await learning.runNow();
      setData(res.insights);
      onNotify('The engine finished learning');
      onLearned();
    } catch (err) {
      onNotify(errorText(err));
    } finally {
      setRunning(false);
    }
  };
  const saveThreshold = () => { if (threshold !== Math.round(viralThreshold * 100)) onSaveThreshold(threshold / 100); };

  if (!data) {
    return error
      ? <StatusCard tone="warn" icon={<AlertTriangle size={20} />} title="Could not load what the engine learned" action={<button type="button" className="fx-pill" onClick={() => void load()}>Try again</button>}><p>{error}</p></StatusCard>
      : <p className="en-loading" role="status">Loading what the engine learned…</p>;
  }

  const { model, totals } = data;
  const learned = model.kind !== 'heuristic';
  const measured = data.learningCurve.filter((d) => caught(d) !== null);
  const now = measured[measured.length - 1];
  const first = measured[0];
  const rate = now ? caught(now) : null;
  const minutes = now?.accuracy.medianMinutesToAlert;
  const change = measured.length > 1 ? Math.round(((rate ?? 0) - (caught(first) ?? 0)) * 100) : 0;
  const stale = data.lastRun && Date.now() - Date.parse(data.lastRun.at) > 36 * 3_600_000;
  const rows = data.latest?.patterns?.dimensions?.[dimension] ?? [];
  // One lucky post is not a pattern, so accounts need a few results first.
  const accounts = (data.latest?.accounts ?? []).filter((a) => a.labeledPosts >= 5);
  const compared = model.metrics.compared as { simple: number | null; trees: number | null } | undefined;
  const ablation = model.metrics.ablation as Record<'withNew' | 'withoutNew', { auc?: number | null; earlyCatchRate?: number | null } | undefined> | undefined;

  return (
    <div className="en-page">
      {learned ? (
        <StatusCard tone={stale ? 'warn' : 'good'} icon={stale ? <AlertTriangle size={20} /> : <Check size={20} />}
          title={rate !== null ? `It spotted ${pct(rate)} of viral posts in their first 30 minutes` : 'It has learned from our own posts'}>
          <p>
            {now ? `Measured on ${dayName(now.day)}${minutes != null ? `. It usually noticed ${Math.round(minutes)} minutes after posting` : ''}. ` : 'It needs a few more results before it can measure itself. '}
            {Math.abs(change) >= 3 && `That is ${Math.abs(change)} points ${change > 0 ? 'better' : 'worse'} than on ${dayName(first.day)}.`}
          </p>
          {stale && <p><b>It has not learned since {new Date(data.lastRun!.at).toLocaleDateString()}.</b> Check that the background worker is running.</p>}
        </StatusCard>
      ) : (
        <StatusCard tone="wait" icon={<GraduationCap size={20} />} title="Still collecting posts to learn from">
          <p>For now it scores posts with general rules. It switches to what works for us after {data.minSamples} posts with a known result, {data.minPositives} of them viral. A result is known about a day after a post goes out.</p>
          <Meter value={totals.labelled} max={data.minSamples} label="Posts with a known result">{count(totals.labelled)} of {data.minSamples} posts, {count(totals.viral)} viral so far</Meter>
        </StatusCard>
      )}

      <dl className="en-facts">
        <div><dd>{count(totals.posts)}</dd><dt>posts read</dt></div>
        <div><dd>{count(totals.labelled)}</dd><dt>with a known result</dt></div>
        <div><dd>{count(totals.viral)}</dd><dt>went viral</dt></div>
      </dl>

      <LearningReadsCard settings={settings} budget={budget} worker={worker} limits={data.learningLimits} isAdmin={isAdmin} onNotify={onNotify} onChanged={onLearned} />

      <OurResultsCard isAdmin={isAdmin} onNotify={onNotify} />

      <EditLessonsCard key={data.edits.lessons.length} edits={data.edits} isAdmin={isAdmin} onNotify={onNotify} />

      <section className="en-card">
        <h3>Are its reply picks right?</h3>
        {data.replyProof?.times != null
          ? <p className="en-sub">Replies to posts it scored 65 or more got <b>{data.replyProof.times}×</b> the views of our other replies ({data.replyProof.top} against {data.replyProof.rest}).{data.replyProof.times < 1.2 && ' That is not clearly better yet. It keeps adjusting with every reply.'}</p>
          : <p className="en-sub">It compares our replies to high-scoring posts with the rest. It needs at least 5 of each, with a result after 24 hours. So far: {data.replyProof?.top ?? 0} and {data.replyProof?.rest ?? 0}.</p>}
      </section>

      <div className="en-two">
        <div>
        <section className="en-card">
          <h3>Likely to go viral now</h3>
          <p className="en-sub">Posts from the last 3 hours, best chance first.</p>
          {hot.length === 0 && <p className="en-empty">Nothing promising in the last 3 hours.</p>}
          {hot.map((p) => {
            const why = (p.scoreReasons ?? []).filter((r) => r.impact > 0).slice(0, 2).map((r) => r.label).join(', ');
            return (
              <button key={p.id} type="button" className="en-hot" onClick={() => onOpenPost(p.id)}>
                <span className={(p.viralChance ?? 0) >= viralThreshold ? 'high' : ''}><b>{pct(p.viralChance)}</b>chance</span>
                <span>
                  <strong>{p.starred && <Star size={12} fill="currentColor" aria-label="Starred" />}{p.authorName}<small>{timeAgoLabel(p)}</small></strong>
                  <span className="en-clip">{p.text}</span>
                  {why && <small>{why}</small>}
                </span>
              </button>
            );
          })}
        </section>
        <section className="en-card">
          <h3>Is it getting better?</h3>
          <p className="en-sub">Viral posts it flagged within 30 minutes, day by day.</p>
          {measured.length > 1 ? <CatchChart days={measured} /> : <p className="en-empty">The chart starts after two days of results.</p>}
        </section>
        </div>
        <div>
        <section className="en-card">
          <h3>What works right now</h3>
          <p className="en-sub">Compared with an average post, over the last 8 days of results.</p>
          {found.more.length + found.less.length === 0 && <p className="en-empty">No clear winners yet. This fills in as more posts get a result.</p>}
          {found.more.length > 0 && <ul className="en-findings good">{found.more.map((f) => (
            <li key={f.text}><ThumbsUp size={15} aria-label="Does well" /><span>{f.text}<small>{f.viral} of {f.n} went viral</small></span><b>{f.lift.toFixed(1)}×</b></li>
          ))}</ul>}
          {found.less.length > 0 && <>
            <h4>Usually not worth it</h4>
            <ul className="en-findings">{found.less.map((f) => (
              <li key={f.text}><ThumbsDown size={15} aria-label="Does badly" /><span>{f.text}<small>{f.viral} of {f.n} went viral</small></span><b>{f.lift.toFixed(1)}×</b></li>
            ))}</ul>
          </>}
        </section>
        <section className="en-card">
          <h3>Accounts that go viral most</h3>
          <p className="en-sub">Good ones to star and reply to early.</p>
          {accounts.length === 0
            ? <p className="en-empty">This fills in once posts have results.</p>
            : <Bars rows={accounts.slice(0, 6).map((a) => ({ key: a.handle, value: a.viralHits / a.labeledPosts, note: `${a.viralHits} of ${plural(a.labeledPosts, 'post')}`, name: <>{a.starred && <Star size={12} fill="currentColor" aria-label="Starred" />}{a.name || a.handle}</> }))} />}
        </section>
        </div>
      </div>

      <Fold title="How it learns" hint="The daily routine">
        <ol className="en-steps">
          <li><b>Scores</b> every post when it first sees it, then again as the post grows.</li>
          <li><b>Checks</b> about a day later whether the post really went viral for that account.</li>
          <li><b>Compares</b> its guesses with what happened, every night.</li>
          <li><b>Learns</b> from the difference. A new version is only used if it does at least as well as the old one.</li>
          <li><b>Listens</b> to how you change its drafts, and writes the next ones that way.</li>
        </ol>
      </Fold>

      {isAdmin && (
        <Fold title="Settings" hint="Admins only">
          <label className="en-range" htmlFor="viral-threshold">
            <span>Call a post “likely viral” from <b>{threshold}%</b></span>
            <input id="viral-threshold" type="range" min={5} max={95} step={5} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))}
              onMouseUp={saveThreshold} onKeyUp={saveThreshold} onTouchEnd={saveThreshold} />
            <small><span>More alerts, more false alarms</span><span>Fewer, surer alerts</span></small>
          </label>
          <div className="en-row">
            <span>{data.lastRun ? `Last learned ${new Date(data.lastRun.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : 'It has not learned yet.'} It runs every night on its own.</span>
            <button type="button" className="fx-pill" onClick={() => void runNow()} disabled={running}><Brain size={15} /> {running ? 'Learning…' : 'Learn now'}</button>
          </div>
        </Fold>
      )}

      <Fold title="All the numbers" hint="For anyone who wants the detail">
        <div className="en-detail-head">
          <h4>Latest day against the 7 days before ({count(data.latest?.patterns?.latestCount)} and {count(data.latest?.patterns?.previousCount)} posts)</h4>
          <select aria-label="Compare by" value={dimension} onChange={(e) => setDimension(e.target.value)}>{DIMENSIONS.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}</select>
        </div>
        <div className="en-table" tabIndex={0} role="region" aria-label="Pattern comparison">
          <table>
            <thead><tr><th>{DIMENSIONS.find((d) => d.key === dimension)?.one}</th><th>Posts</th><th>Viral</th><th>Latest rate</th><th>Rate before</th><th>Against average</th><th>Trend</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={7}>Nothing to compare yet.</td></tr>}
              {rows.map((r) => (
                <tr key={r.value}><td>{r.value}</td><td>{r.latest.n}</td><td>{r.latest.viral}</td><td>{r.latest.n ? pct(r.latest.rate) : '—'}</td><td>{r.previous.n ? pct(r.previous.rate) : '—'}</td>
                  <td>{r.lift !== null ? `${r.lift.toFixed(2)}×` : '—'}</td><td>{r.change > 0.3 ? '↑ Rising' : r.change < -0.3 ? '↓ Cooling' : 'Steady'}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <h4>Its own marks, by day</h4>
        <div className="en-table" tabIndex={0} role="region" aria-label="Marks by day">
          <table>
            <thead><tr><th>Day</th><th>Guesses checked</th><th>Caught in 30 min</th><th title="0.5 is guessing, 1.0 is perfect">Ranking score</th><th>Flagged posts that went viral</th></tr></thead>
            <tbody>
              {data.learningCurve.length === 0 && <tr><td colSpan={5}>No days yet.</td></tr>}
              {data.learningCurve.slice(-14).reverse().map((d) => <tr key={d.day}><td>{dayName(d.day)}</td><td>{d.accuracy?.n ?? 0}</td><td>{pct(caught(d))}</td><td>{d.accuracy?.auc?.toFixed(2) ?? '—'}</td><td>{pct(d.accuracy?.precisionAtThreshold)}</td></tr>)}
            </tbody>
          </table>
        </div>
        <p className="en-sub">
          The ranking score runs from 0.5 (guessing) to 1.0 (perfect). {learned ? `Version ${model.id} learned from ${count(model.samples)} examples, ${count(model.positives)} of them viral.` : 'No version of our own yet.'}
          {learned && compared?.trees != null && ` It tried two methods: decision trees scored ${compared.trees.toFixed(3)} and simple weights ${compared.simple?.toFixed(3) ?? '—'}. This version uses ${model.kind === 'trees' ? 'decision trees' : 'simple weights'}.`} {plural(totals.snapshots, 'growth check')} stored.
          {ablation && ` Ranking score with the newest signals ${ablation.withNew?.auc?.toFixed(3) ?? '—'}, without them ${ablation.withoutNew?.auc?.toFixed(3) ?? '—'}. Caught early: ${pct(ablation.withNew?.earlyCatchRate)} with, ${pct(ablation.withoutNew?.earlyCatchRate)} without.`}
        </p>
        {data.latest?.summary && <p className="en-sub"><b>Report of {dayName(data.latest.day)}:</b> {data.latest.summary}</p>}
      </Fold>
    </div>
  );
};
