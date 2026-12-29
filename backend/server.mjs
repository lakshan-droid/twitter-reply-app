import crypto from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { recordSafely } from './engine/activity.mjs';
import { handleEngineRequest, workerStatus } from './engine/routes.mjs';
import { beginPosting, confirmHandoffs } from './engine/work.mjs';
import { beginOwnPost } from './engine/own.mjs';
import { upsertFetchedPosts } from './engine/posts.mjs';
import { watchHandlesForApp } from './engine/watchlists.mjs';
import {
  authenticateRequest,
  checkRateLimit,
  getClientIp,
  handleAuthRequest,
} from './auth.mjs';
import {
  getWorkspaceState,
  migrateLocalFilesToSupabase,
  syncWorkspaceState,
} from './workspaceStore.mjs';
import {
  enforceReplyPolicy,
  ensureXAccountsLoaded,
  fetchRegionalTrends,
  fetchViralPosts,
  fetchXApiUsage,
  getXApiConfigStatus,
  handleXOAuth2Callback,
  labelXAccount,
  loadEnvFile,
  postTweetReply,
  recordPostedReplyPolicyLog,
  removeXAccount,
  startXOAuth2,
  verifyAndSaveXUserTokens,
  verifyRepliesBatch,
  verifyReplyPosted,
} from './xApi.mjs';

const PORT = Number(process.env.API_PORT || 8000);

function sendJson(res, status, data) {
  const headers = {
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  };
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      try {
        return Promise.resolve(req.body.trim() ? JSON.parse(req.body) : {});
      } catch {
        return Promise.reject(new Error('Invalid JSON body'));
      }
    }
    return Promise.resolve(req.body || {});
  }
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

/** Record an X account or X reading action in the Activity Manager. */
const track = (req, action, detail = {}, user = authenticateRequest(req)) =>
  recordSafely({ user: user || undefined, kind: 'settings', action, detail, ip: getClientIp(req) });

export async function handleXApiRequest(req, res) {
  if (await handleAuthRequest(req, res, readJsonBody)) {
    return true;
  }

  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return true;
  }

  const url = new URL(req.url || '/', 'http://localhost');

  if (url.pathname === '/api/mcp') {
    const { handleMcpRequest } = await import('./engine/mcp/server.mjs');
    await handleMcpRequest(req, res);
    return true;
  }

  // ---- cloud scheduler: runs the scheduled Hey Open fetch without any local worker ----
  // Called by Vercel Cron (or any scheduler) at 9, 13, 17 and 21 IST with
  // `Authorization: Bearer <CRON_SECRET>`. Safe to call more often: a slot runs once.
  if (url.pathname === '/api/cron/scheduled-fetch') {
    const secret = loadEnvFile(process.cwd()).CRON_SECRET || process.env.CRON_SECRET || '';
    const given = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!secret || given.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret))) {
      sendJson(res, 401, { error: 'Unauthorized.' });
      return true;
    }
    if (process.env.X_FETCH_SCHEDULE_ACTIVE !== '1') {
      sendJson(res, 200, { ran: false, result: 'Fetching schedule is paused.' });
      return true;
    }
    try {
      const { runScheduledFetch } = await import('./engine/digest.mjs');
      const result = await runScheduledFetch(process.cwd());
      sendJson(res, 200, { ran: Boolean(result), result: result || 'No run due at this time.' });
    } catch (err) {
      sendJson(res, err?.status || 500, { error: err?.message || String(err) });
    }
    return true;
  }

  // ---- engine (viral scoring, watchlists & stars, news, learning, Claude suggestions) ----
  if (url.pathname.startsWith('/api/engine/')) {
    const ip = getClientIp(req);
    const limit = checkRateLimit(`engine:${ip}`, 300, 60_000);
    if (!limit.allowed) {
      sendJson(res, 429, { error: `Rate limit exceeded. Retry in ${limit.retryAfterSec}s.` });
      return true;
    }
    const sessionUser = authenticateRequest(req);
    if (!sessionUser) {
      sendJson(res, 401, { error: 'Authentication required.' });
      return true;
    }
    await handleEngineRequest(req, res, { user: sessionUser, url, readJsonBody, sendJson, ip });
    return true;
  }

  if (url.pathname.startsWith('/api/workspace/') || url.pathname.startsWith('/api/migrate/')) {
    const sessionUser = authenticateRequest(req);
    if (!sessionUser) {
      sendJson(res, 401, { error: 'Authentication required.' });
      return true;
    }
    if (url.pathname === '/api/workspace/state' && req.method === 'GET') {
      try {
        const state = await getWorkspaceState();
        sendJson(res, 200, state);
      } catch (err) {
        sendJson(res, 500, { error: err?.message || 'Failed to load workspace state' });
      }
      return true;
    }
    if (url.pathname === '/api/workspace/sync' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (
          sessionUser.role !== 'Admin' &&
          (body.adminSettings || body.thresholds || body.watchlist || body.cursors)
        ) {
          sendJson(res, 403, { error: 'Only Admin can modify workspace settings, thresholds, or watchlist.' });
          return true;
        }
        const result = await syncWorkspaceState(body, process.cwd(), sessionUser);
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 500, { error: err?.message || 'Failed to sync workspace state' });
      }
      return true;
    }
    if (url.pathname === '/api/migrate/local-to-supabase' && req.method === 'POST') {
      if (sessionUser.role !== 'Admin') {
        sendJson(res, 403, { error: 'Only Admin can run Supabase migration.' });
        return true;
      }
      try {
        const result = await migrateLocalFilesToSupabase();
        sendJson(res, 200, result);
      } catch (err) {
        const status = typeof err?.status === 'number' ? err.status : 500;
        sendJson(res, status, { error: err?.message || 'Migration failed' });
      }
      return true;
    }
  }

  if (url.pathname.startsWith('/api/x/')) {
    const ip = getClientIp(req);
    const limit = checkRateLimit(`xapi:${ip}`, 60, 60_000);
    if (!limit.allowed) {
      sendJson(res, 429, { error: `Rate limit exceeded. Retry in ${limit.retryAfterSec}s.` });
      return true;
    }

    if (url.pathname !== '/api/x/callback') {
      const sessionUser = authenticateRequest(req);
      if (!sessionUser) {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }

      const adminOnlyPaths = new Set([
        '/api/x/oauth/start',
        '/api/x/connect-tokens',
        '/api/x/reply',
        '/api/x/post',
        '/api/x/usage',
        '/api/x/viral',
        '/api/x/trends',
      ]);
      if (
        (adminOnlyPaths.has(url.pathname) || url.pathname.startsWith('/api/x/accounts/')) &&
        sessionUser.role !== 'Admin'
      ) {
        sendJson(res, 403, {
          error: 'Only Admin can manage X accounts, trigger paid X fetches, or post replies.',
        });
        return true;
      }
    }
  }

  if (url.pathname === '/api/x/health' && req.method === 'GET') {
    await ensureXAccountsLoaded();
    sendJson(res, 200, getXApiConfigStatus());
    return true;
  }

  if (url.pathname === '/api/x/usage' && req.method === 'GET') {
    try {
      const days = url.searchParams.get('days') || 30;
      const result = await fetchXApiUsage({ days });
      sendJson(res, 200, result);
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      sendJson(res, status, {
        error: err?.message || 'Failed to fetch X API usage',
      });
    }
    return true;
  }

  if (url.pathname === '/api/x/viral' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      if (body?.manualTrigger !== true) {
        sendJson(res, 400, { error: 'X API fetch can only be triggered manually from the frontend.' });
        return true;
      }
      const topic = body.topic || url.searchParams.get('topic') || 'All';
      const query = body.query || url.searchParams.get('query') || '';
      const maxResults = body.maxResults || url.searchParams.get('maxResults') || 15;
      const existingUrls = Array.isArray(body.existingUrls) ? body.existingUrls : [];
      // The engine's watchlist (lists + stars) is the source of truth for watched accounts.
      let watchlistHandles = Array.isArray(body.watchlistHandles) ? body.watchlistHandles : undefined;
      let watcherRunning = false;
      try {
        const engineHandles = await watchHandlesForApp();
        if (engineHandles.length) watchlistHandles = engineHandles;
        watcherRunning = (await workerStatus()).alive;
      } catch {
        // engine database not reachable: keep the app's own behaviour
      }
      // While the engine worker runs, it already checks every watched account (every 2-15 min);
      // reading them again here would pay twice for the same posts.
      const includeWatchlist =
        !watcherRunning && (body.includeWatchlist !== undefined ? Boolean(body.includeWatchlist) : true);
      const watchlistSinceId = body.watchlistSinceId || '';
      const keywordSinceId = body.keywordSinceId || '';

      const result = await fetchViralPosts({
        topic,
        query,
        maxResults,
        existingUrls,
        watchlistHandles,
        includeWatchlist,
        watchlistSinceId,
        keywordSinceId,
        force: true,
      });
      // Let the engine score and learn from what the app fetched (no extra X reads).
      try {
        if (Array.isArray(result?.posts) && result.posts.length) await upsertFetchedPosts(result.posts);
      } catch (engineErr) {
        console.error('[engine] could not store fetched posts:', engineErr?.message || engineErr);
      }
      await track(req, 'x_fetched', { topic, posts: result?.posts?.length || 0, reads: result?.meta?.fetchedCount || 0, costUsd: result?.meta?.readCostUsd || 0 });
      sendJson(res, 200, { ...result, meta: { ...(result?.meta || {}), watcherRunning } });
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      sendJson(res, status, {
        error: err?.message || 'Failed to fetch viral posts from X API',
      });
    }
    return true;
  }

  if (url.pathname === '/api/x/oauth/start' && req.method === 'GET') {
    try {
      const host = req.headers.host || 'localhost:5173';
      const fwdProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
      const proto = fwdProto || (host.includes('localhost') || host.startsWith('127.') ? 'http' : 'https');
      const originUrl = `${proto}://${host}`;
      const result = startXOAuth2(process.cwd(), originUrl);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { error: err?.message || 'Failed to start OAuth2' });
    }
    return true;
  }

  if (url.pathname === '/api/x/callback' && req.method === 'GET') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const errParam = url.searchParams.get('error');
    if (errParam || !code || !state) {
      res.writeHead(302, {
        Location: `/?x_oauth_error=${encodeURIComponent(errParam || 'Missing code/state')}`,
      });
      res.end();
      return true;
    }
    try {
      const result = await handleXOAuth2Callback({ code, state });
      await track(req, 'x_account_connected', { account: `@${result.username}` });
      res.writeHead(302, {
        Location: `/?x_connected=${encodeURIComponent(result.username)}${result.kept ? '' : '&x_not_kept=1'}`,
      });
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OAuth callback failed';
      res.writeHead(302, {
        Location: `/?x_oauth_error=${encodeURIComponent(msg)}`,
      });
      res.end();
    }
    return true;
  }

  if (url.pathname === '/api/x/connect-tokens' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const result = await verifyAndSaveXUserTokens({
        accessToken: body.accessToken,
        accessTokenSecret: body.accessTokenSecret,
      });
      await track(req, 'x_account_connected', { account: `@${result?.username || ''}` });
      sendJson(res, 200, result);
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 400;
      sendJson(res, status, {
        error: err?.message || 'Failed to verify X Access Tokens',
      });
    }
    return true;
  }

  if (url.pathname === '/api/x/reply' && req.method === 'POST') {
    try {
      const approverUser = authenticateRequest(req);
      const body = await readJsonBody(req);
      await enforceReplyPolicy({
        text: body.text,
        inReplyToTweetId: body.inReplyToTweetId,
        approverUser,
      });
      // Reserved before anything is sent, so two people can never post the same reply. If the record
      // cannot be written, nothing is posted.
      const work = await beginPosting(approverUser, body, { ip: getClientIp(req) });
      // Once X has answered, a problem with our own record must not look like a failed post.
      const save = async (step) => {
        try {
          await step();
        } catch (recordErr) {
          console.error('[activity] could not save the result of a reply:', recordErr?.message || recordErr);
        }
      };
      let result;
      try {
        result = await postTweetReply({
          text: body.text,
          inReplyToTweetId: body.inReplyToTweetId,
          mode: body.mode || 'reply',
          accountUsername: body.accountUsername || '',
        });
      } catch (postErr) {
        await save(() => (postErr?.code === 'X_MENTION_REQUIRED' && postErr.intentUrl
          ? work.handedOff(postErr.intentUrl, body.accountUsername)
          : work.failed(postErr?.message)));
        throw postErr;
      }
      await save(() => work.posted(result));
      await recordPostedReplyPolicyLog({
        text: body.text,
        inReplyToTweetId: body.inReplyToTweetId,
        approverUser,
      });
      sendJson(res, 200, result);
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      sendJson(res, status, {
        error: err?.message || 'Failed to post reply to X',
        ...(err?.code ? { code: err.code } : {}),
        ...(err?.intentUrl ? { intentUrl: err.intentUrl } : {}),
      });
    }
    return true;
  }

  // A new post, not a reply. X lets the app send these directly.
  if (url.pathname === '/api/x/post' && req.method === 'POST') {
    try {
      const approverUser = authenticateRequest(req);
      const body = await readJsonBody(req);
      await enforceReplyPolicy({ text: body.text, approverUser });
      const own = await beginOwnPost(approverUser, body, { ip: getClientIp(req) });
      // Once X has answered, a problem with our own record must not look like a failed post.
      const save = (step) => step.catch((err) => console.error('[activity] could not save the result of a post:', err?.message || err));
      let result;
      try {
        result = await postTweetReply({ text: own.text, mode: 'standalone', accountUsername: own.account });
      } catch (postErr) {
        await save(own.failed(postErr?.message));
        throw postErr;
      }
      await save(own.posted(result));
      await recordPostedReplyPolicyLog({ text: own.text, approverUser });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, typeof err?.status === 'number' ? err.status : 500, { error: err?.message || 'Failed to post to X' });
    }
    return true;
  }

  if (url.pathname === '/api/x/verify-reply' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const result = await verifyReplyPosted({
        inReplyToTweetId: body.inReplyToTweetId,
        expectedText: body.expectedText,
        username: body.username,
      });
      sendJson(res, 200, result);
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      sendJson(res, status, {
        error: err?.message || 'Failed to verify reply on X',
      });
    }
    return true;
  }

  if (url.pathname === '/api/x/verify-batch' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const items = Array.isArray(body.items) ? body.items : [];
      const result = await verifyRepliesBatch({ items, username: body.username });
      const found = result.results.filter((r) => r.verified && r.tweetUrl)
        .map((r) => ({ xPostId: items.find((i) => i.id === r.id)?.inReplyToTweetId, url: r.tweetUrl }));
      if (found.length) {
        await confirmHandoffs(found, result.username).catch((err) => console.error('[activity] could not save verified replies:', err?.message || err));
      }
      sendJson(res, 200, result);
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      sendJson(res, status, {
        error: err?.message || 'Failed to batch verify replies on X',
      });
    }
    return true;
  }

  if (url.pathname === '/api/x/trends' && (req.method === 'GET' || req.method === 'POST')) {
    try {
      const body = req.method === 'POST' ? await readJsonBody(req) : {};
      const region = body.region || url.searchParams.get('region') || 'US';
      const trendQuery = body.trendQuery || url.searchParams.get('trendQuery') || '';
      const maxResults = body.maxResults || url.searchParams.get('maxResults') || 15;
      const existingUrls = Array.isArray(body.existingUrls) ? body.existingUrls : [];
      const result = await fetchRegionalTrends({
        region,
        trendQuery,
        maxResults,
        existingUrls,
      });
      await track(req, 'x_fetched', { topic: `Trends: ${region}`, posts: result?.posts?.length || 0, reads: result?.meta?.fetchedCount || 0, costUsd: result?.meta?.readCostUsd || 0 });
      sendJson(res, 200, result);
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      sendJson(res, status, {
        error: err?.message || 'Failed to fetch regional trends from X API',
      });
    }
    return true;
  }

  const accMatch = url.pathname.match(/^\/api\/x\/accounts\/([^/]+)$/);
  if (accMatch && (req.method === 'DELETE' || req.method === 'PATCH')) {
    const account = `@${decodeURIComponent(accMatch[1])}`;
    try {
      if (req.method === 'DELETE') {
        const status = await removeXAccount(account);
        await track(req, 'x_account_removed', { account });
        sendJson(res, 200, status);
      } else {
        sendJson(res, 200, await labelXAccount(account, (await readJsonBody(req)).label));
      }
    } catch (err) {
      sendJson(res, typeof err?.status === 'number' ? err.status : 500, { error: err?.message || 'Could not change this account' });
    }
    return true;
  }

  return false;
}

// Works on Windows too (argv[1] is a C:\ path there, not a file:// URL).
const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const server = http.createServer(async (req, res) => {
    const handled = await handleXApiRequest(req, res);
    if (!handled) {
      sendJson(res, 404, { error: 'Not found' });
    }
  });
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Local X API backend listening on http://127.0.0.1:${PORT}`);
  });
}
