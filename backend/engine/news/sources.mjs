// News sources: defaults, team-managed list, and polling.
import { getDb, nowIso } from '../db.mjs';
import { fetchSource } from './fetchers.mjs';
import { splitPublisher, tokenize } from './text.mjs';

/** Words to match stories on: headline (twice, it matters most) plus a real summary. */
function tokensFor(source, it) {
  if (source.kind === 'gnews') return tokenize(splitPublisher(it.title).title); // summary is just related links
  if (source.kind === 'hn' || source.kind === 'page') return tokenize(it.title);
  return tokenize(`${it.title} ${it.title} ${(it.summary || '').slice(0, 300)}`);
}

/**
 * Starting set. Official bodies count more (weight) and are read more often,
 * because a statement from them can set off a wave of posts within minutes.
 */
export const DEFAULT_SOURCES = [
  // Official: policy & markets
  { name: 'Federal Reserve – press releases', kind: 'rss', url: 'https://www.federalreserve.gov/feeds/press_all.xml', official: 1, weight: 3, every_min: 5, topic: 'Macro & policy' },
  { name: 'SEC – press releases', kind: 'rss', url: 'https://www.sec.gov/news/pressreleases.rss', official: 1, weight: 2.5, every_min: 10, topic: 'Macro & policy' },
  { name: 'White House – news', kind: 'rss', url: 'https://www.whitehouse.gov/news/feed/', official: 1, weight: 2.5, every_min: 10, topic: 'Macro & policy' },
  // Official: AI labs
  { name: 'OpenAI – news', kind: 'rss', url: 'https://openai.com/news/rss.xml', official: 1, weight: 2.5, every_min: 10, topic: 'AI & data' },
  { name: 'Anthropic – news', kind: 'page', url: 'https://www.anthropic.com/news', link_prefix: '/news', official: 1, weight: 2.5, every_min: 15, topic: 'AI & data' },
  { name: 'Google AI blog', kind: 'rss', url: 'https://blog.google/technology/ai/rss/', official: 1, weight: 2, every_min: 15, topic: 'AI & data' },
  { name: 'Hugging Face blog', kind: 'rss', url: 'https://huggingface.co/blog/feed.xml', official: 1, weight: 1.5, every_min: 30, topic: 'AI & data' },
  // Communities
  { name: 'Hacker News – front page', kind: 'hn', url: 'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=40', official: 0, weight: 1.5, every_min: 10 },
  // News sites
  { name: 'TechCrunch – AI', kind: 'rss', url: 'https://techcrunch.com/category/artificial-intelligence/feed/', official: 0, weight: 1, every_min: 15, topic: 'AI & data' },
  { name: 'The Verge – AI', kind: 'rss', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', official: 0, weight: 1, every_min: 15, topic: 'AI & data' },
  { name: 'CoinDesk', kind: 'rss', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', official: 0, weight: 1, every_min: 15, topic: 'Web3' },
  { name: 'Cointelegraph', kind: 'rss', url: 'https://cointelegraph.com/rss', official: 0, weight: 1, every_min: 15, topic: 'Web3' },
  // Google News searches (any topic you care about)
  { name: 'Google News: Fed / rates', kind: 'gnews', url: 'Federal Reserve OR FOMC OR "interest rates" OR Powell', official: 0, weight: 1, every_min: 15, topic: 'Macro & policy' },
  { name: 'Google News: AI launches', kind: 'gnews', url: 'OpenAI OR Anthropic OR Gemini OR "new AI model" OR DeepSeek', official: 0, weight: 1, every_min: 15, topic: 'AI & data' },
  { name: 'Google News: crypto', kind: 'gnews', url: 'bitcoin OR ethereum OR "crypto ETF" OR stablecoin', official: 0, weight: 1, every_min: 15, topic: 'Web3' },
  // Migration 17 adds these two to databases that already have a list.
  { name: 'Google News: US politics, crypto and AI', kind: 'gnews', url: '(Trump OR Congress OR Senate OR "White House") (crypto OR bitcoin OR stablecoin OR "artificial intelligence")', official: 0, weight: 1, every_min: 15, topic: 'Macro & policy' },
  { name: 'Google News: US politics and stocks', kind: 'gnews', url: '(tariffs OR Trump OR "Supreme Court") ("stock market" OR Nasdaq OR Nvidia OR chips)', official: 0, weight: 1, every_min: 15, topic: 'Macro & policy' },
  // Migration 18.
  { name: 'Google News: memes and viral videos', kind: 'gnews', url: '(meme OR "goes viral" OR "viral video" OR "internet reacts")', official: 0, weight: 1, every_min: 20, topic: 'Internet culture' },
];

export const SOURCE_KINDS = ['rss', 'hn', 'gnews', 'page'];

export async function ensureDefaultSources(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  if (Number((await db.get('SELECT COUNT(*) AS n FROM engine_news_sources')).n) > 0) return;
  await db.tx(async (t) => {
    for (const s of DEFAULT_SOURCES) {
      await t.run(
        `INSERT INTO engine_news_sources (name, kind, url, link_prefix, topic, official, weight, every_min)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (kind, url) DO NOTHING`,
        s.name,
        s.kind,
        s.url,
        s.link_prefix || null,
        s.topic || null,
        s.official,
        s.weight,
        s.every_min
      );
    }
  });
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** Only public http(s) URLs: never the server's own network. */
function assertPublicUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw httpError(400, 'That is not a valid URL.');
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw httpError(400, 'Only http and https URLs are allowed.');
  const h = u.hostname.toLowerCase();
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    h === '[::1]' ||
    h.startsWith('[fc') ||
    h.startsWith('[fd') ||
    h.startsWith('[fe80')
  ) {
    throw httpError(400, 'Private and local addresses cannot be used as sources.');
  }
  return u.toString();
}

function mapSource(s) {
  return {
    id: Number(s.id),
    name: s.name,
    kind: s.kind,
    url: s.url,
    linkPrefix: s.link_prefix,
    topic: s.topic,
    official: Boolean(Number(s.official)),
    weight: Number(s.weight),
    everyMin: Number(s.every_min),
    enabled: Boolean(Number(s.enabled)),
    lastCheckedAt: s.last_checked_at,
    lastOkAt: s.last_ok_at,
    lastError: s.last_error,
    itemsSeen: Number(s.items_seen),
  };
}

export async function listSources(rootDir = process.cwd()) {
  await ensureDefaultSources(rootDir);
  const db = await getDb(rootDir);
  return (await db.all('SELECT * FROM engine_news_sources ORDER BY official DESC, weight DESC, name')).map(mapSource);
}

export async function addSource(body, rootDir = process.cwd()) {
  const kind = String(body.kind || '');
  if (!SOURCE_KINDS.includes(kind)) throw httpError(400, `Kind must be one of: ${SOURCE_KINDS.join(', ')}.`);
  const name = String(body.name || '').trim().slice(0, 120);
  let url = String(body.url || '').trim();
  if (!url) throw httpError(400, kind === 'gnews' ? 'Enter a search query.' : 'Enter a URL.');
  url = kind !== 'gnews' ? assertPublicUrl(url) : url.slice(0, 300);
  const db = await getDb(rootDir);
  if (await db.get('SELECT 1 AS x FROM engine_news_sources WHERE kind = ? AND url = ?', kind, url)) {
    throw httpError(409, 'That source is already on the list.');
  }
  const weight = Math.min(5, Math.max(0.2, Number(body.weight) || (body.official ? 2.5 : 1)));
  const every = Math.min(1440, Math.max(5, Math.round(Number(body.everyMin) || 15)));
  const row = await db.get(
    `INSERT INTO engine_news_sources (name, kind, url, link_prefix, topic, official, weight, every_min)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    name || (kind === 'gnews' ? `Google News: ${url}` : new URL(url).host),
    kind,
    url,
    kind === 'page' ? String(body.linkPrefix || '').trim() || null : null,
    body.topic ? String(body.topic).slice(0, 60) : null,
    body.official ? 1 : 0,
    weight,
    every
  );
  return Number(row.id);
}

export async function getSourceRow(id, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  return db.get('SELECT * FROM engine_news_sources WHERE id = ?', Number(id));
}

export async function updateSource(id, patch, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const s = await db.get('SELECT * FROM engine_news_sources WHERE id = ?', Number(id));
  if (!s) throw httpError(404, 'Source not found.');
  const enabled = typeof patch.enabled === 'boolean' ? (patch.enabled ? 1 : 0) : Number(s.enabled);
  const official = typeof patch.official === 'boolean' ? (patch.official ? 1 : 0) : Number(s.official);
  const weight = patch.weight !== undefined ? Math.min(5, Math.max(0.2, Number(patch.weight) || Number(s.weight))) : Number(s.weight);
  const every = patch.everyMin !== undefined ? Math.min(1440, Math.max(5, Math.round(Number(patch.everyMin) || Number(s.every_min)))) : Number(s.every_min);
  await db.run('UPDATE engine_news_sources SET enabled = ?, official = ?, weight = ?, every_min = ? WHERE id = ?', enabled, official, weight, every, s.id);
  return s;
}

export async function removeSource(id, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const s = await db.get('SELECT * FROM engine_news_sources WHERE id = ?', Number(id));
  if (!s) throw httpError(404, 'Source not found.');
  await db.tx(async (t) => {
    await t.run('DELETE FROM engine_news_items WHERE source_id = ? AND story_id IS NULL', s.id);
    await t.run('DELETE FROM engine_news_sources WHERE id = ?', s.id);
  });
  return s;
}

/** Read one source now and store new items. Returns how many new items it found. */
export async function pollSource(source, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const at = nowIso();
  try {
    const r = await fetchSource(source);
    // A page's first look (or a feed never read) only records what is there,
    // so old articles are not reported as news.
    const silent = source.kind === 'page' ? !Number(source.baseline_done) : Number(source.items_seen) === 0;
    let added = 0;
    await db.tx(async (t) => {
      for (const it of r.items) {
        const guid = String(it.guid).slice(0, 500);
        const existing = await t.get('SELECT id FROM engine_news_items WHERE source_id = ? AND guid = ?', source.id, guid);
        if (existing) {
          // Known item: only its score can change (e.g. Hacker News points climbing).
          if (it.nativeScore !== undefined && it.nativeScore !== null) {
            await t.run('UPDATE engine_news_items SET native_score = ? WHERE id = ?', it.nativeScore, existing.id);
          }
          continue;
        }
        await t.run(
          `INSERT INTO engine_news_items (source_id, guid, title, url, summary, published_at, native_score, tokens, silent)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (source_id, guid) DO NOTHING`,
          source.id,
          guid,
          it.title.slice(0, 300),
          safeUrl(it.url),
          it.summary || '',
          it.published,
          it.nativeScore ?? null,
          JSON.stringify(tokensFor(source, it)),
          silent && !isFresh(it.published) ? 1 : 0
        );
        added += 1;
      }
      await t.run(
        `UPDATE engine_news_sources SET last_checked_at = ?, last_ok_at = ?, last_error = NULL, etag = ?, last_modified = ?,
           items_seen = items_seen + ?, baseline_done = 1 WHERE id = ?`,
        at,
        at,
        r.etag,
        r.lastModified,
        added,
        source.id
      );
    });
    return { added, notModified: r.notModified };
  } catch (err) {
    await db.run('UPDATE engine_news_sources SET last_checked_at = ?, last_error = ? WHERE id = ?', at, String(err?.message || err).slice(0, 300), source.id);
    return { added: 0, error: err?.message || String(err) };
  }
}

/** Only http(s) links are kept (a feed could carry javascript: or data: links). */
function safeUrl(u) {
  return typeof u === 'string' && /^https?:\/\//i.test(u.trim()) ? u.trim().slice(0, 1000) : null;
}

/** On a first read, items from the last 6 hours still count as news. */
function isFresh(iso) {
  return Boolean(iso) && Date.now() - new Date(iso).getTime() < 6 * 3_600_000;
}

/** Read every source that is due. */
export async function pollDueSources(rootDir = process.cwd()) {
  await ensureDefaultSources(rootDir);
  const db = await getDb(rootDir);
  const now = Date.now();
  const due = (await db.all('SELECT * FROM engine_news_sources WHERE enabled = 1'))
    .filter((s) => !s.last_checked_at || new Date(s.last_checked_at).getTime() + Number(s.every_min) * 60_000 <= now)
    .sort((a, b) => Number(b.official) - Number(a.official) || Number(b.weight) - Number(a.weight));
  const results = [];
  for (let i = 0; i < due.length; i += 4) {
    const batch = due.slice(i, i + 4);
    results.push(...(await Promise.all(batch.map((s) => pollSource(s, rootDir).then((r) => ({ name: s.name, ...r }))))));
  }
  return results;
}
