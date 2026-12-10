// All engine X reads are accounted for before callers store or filter posts.
import crypto from 'node:crypto';
import { getDb, getState, setState, inList } from './db.mjs';
import { recordReads } from './budget.mjs';
import { runXSearch, lookupTweets, cleanEnvToken, loadEnvFile } from '../xApi.mjs';

const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const newer = (a, b) => !a ? b : !b ? a : BigInt(a) > BigInt(b) ? a : b;

export function isOldCursorError(err) {
  const detail = `${err?.message || ''} ${JSON.stringify(err?.errors || [])}`;
  return err?.status === 400 && /since_?id/i.test(detail) &&
    /old|recent|invalid|range|greater|earli|less|minimum/i.test(detail);
}

export function createXGateway({ search = runXSearch, lookup = lookupTweets, dbFor = getDb,
  record = recordReads, clock = Date.now } = {}) {
  async function recordResult({ tweets = [], ...entry }, rootDir = process.cwd()) {
    const db = await dbFor(rootDir);
    const ids = [...new Set(tweets.map((t) => String(t.id)))];
    const known = new Set();
    for (let i = 0; i < ids.length; i += 300) {
      const { sql, params } = inList(ids.slice(i, i + 300));
      for (const row of await db.all(`SELECT x_post_id FROM engine_posts WHERE x_post_id IN (${sql})`, ...params)) {
        known.add(String(row.x_post_id));
      }
    }
    const duplicates = tweets.filter((t) => known.has(String(t.id))).length;
    await record({ ...entry, reads: tweets.length, duplicates }, rootDir);
    return duplicates;
  }

  async function gatewaySearch({ key, query, maxResults, sortOrder = 'recency', category, note = '',
    minIntervalMs = 60_000, bearerToken, userId, nextToken, ...window }, rootDir = process.cwd()) {
    const db = await dbFor(rootDir);
    const cursorKey = `xcursor:${key}`;
    const requestKey = `xrequest:${hash(`${key}\n${query}`)}`;
    // Claim the request before reading X, including concurrent callers on other workers.
    const claim = await db.tx(async (t) => {
      await t.run('INSERT INTO engine_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING',
        requestKey, '{}', new Date(clock()).toISOString());
      if (t.dialect === 'pg') await t.get('SELECT key FROM engine_state WHERE key = ? FOR UPDATE', requestKey);
      const last = await getState(t, requestKey, {});
      const paging = nextToken && last.nextToken === nextToken;
      if (nextToken && !paging) return null;
      if (!paging && minIntervalMs > 0 && last.at !== undefined && clock() - last.at < minIntervalMs) return null;
      const sinceId = paging ? last.sinceId : await getState(t, cursorKey, '');
      await setState(t, requestKey, { at: clock(), sinceId });
      return { sinceId };
    });
    if (!claim) return { tweets: [], users: [], cached: true };
    const args = { ...window, bearerToken: bearerToken || cleanEnvToken(loadEnvFile(rootDir).X_API_BEARER_TOKEN),
      searchQuery: query, maxResults, sortOrder, sinceId: claim.sinceId, nextToken };
    let result;
    try {
      result = await search(args);
    } catch (err) {
      if (!args.sinceId || !isOldCursorError(err)) throw err;
      args.sinceId = '';
      result = await search(args);
    }
    const duplicates = await recordResult({ tweets: result.tweets, category, note, userId, endpoint: 'search/recent' }, rootDir);
    await db.tx(async (t) => {
      const newest = result.newestId || result.meta?.newest_id;
      if (newest) await setState(t, cursorKey, newer(await getState(t, cursorKey, ''), newest));
      // Subsequent pages must use the original lower bound, not the advanced cursor.
      await setState(t, requestKey, { at: clock(), sinceId: args.sinceId, nextToken: result.nextToken || null });
    });
    return { ...result, duplicates };
  }

  async function gatewayLookup({ ids, category, note = '', userId }, rootDir = process.cwd()) {
    const result = await lookup({ ids, rootDir });
    const duplicates = await recordResult({ tweets: result.tweets, category, note, userId, endpoint: 'tweets lookup' }, rootDir);
    return { ...result, duplicates };
  }
  return { gatewaySearch, gatewayLookup, recordResult };
}

export const { gatewaySearch, gatewayLookup, recordResult } = createXGateway();
