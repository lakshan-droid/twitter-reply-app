// /api/engine/* — the engine's API. Every route needs a signed-in user.
//
// The app keeps its own posts and workflow; it calls GET /api/engine/sync every
// few seconds for the engine overlay (viral chance, reasons, Claude suggestions,
// stars, fresh numbers) and for new posts the engine found. None of these routes
// read from X except "search X for a story", "read sources now" and "check our results now".
import { activitySummary, listActivity, postedHistory, touchPresence } from './activity.mjs';
import { listAudit, writeAudit } from './audit.mjs';
import { getBudgetHistory, getBudgetStatus } from './budget.mjs';
import { getDb, getState } from './db.mjs';
import { ensurePostFromApp, getPostRowByX, listOverlay, overlayFields } from './posts.mjs';
import { getSettings, updateSettings } from './settings.mjs';
import { getInsights, runDailyLearning } from './learning/daily.mjs';
import { rescoreRecent } from './learning/scoring.mjs';
import { addSource, getSourceRow, listSources, pollSource, removeSource, updateSource } from './news/sources.mjs';
import { clusterNewItems, crossCheckX, dismissStory, listStories, refreshStoryHeat } from './news/stories.mjs';
import { runNewsCycle } from './news/cycle.mjs';
import { aiProviderInfo, aiUsageToday, requestSuggestions } from './ai/replies.mjs';
import { listWork, removedIds, workAction } from './work.mjs';
import { refreshWorldFromApp, worldFeed } from './world.mjs';
import { recreatePost } from './ai/recreate.mjs';
import { reviseSuggestion } from './ai/revise.mjs';
import { referenceFor } from './reference.mjs';
import { judgeAll, listFinds, rejectSource } from './finds.mjs';
import { listPersonas, savePersona } from './personas.mjs';
import { checkResults, resultsSummary } from './results.mjs';
import { learnReplyEffects } from './opportunity.mjs';
import { listTrends, refreshTrendsNow } from './trends.mjs';
import { todaysPlan, writePlan, replaceIdea } from './plan.mjs';
import { removeLesson } from './learning/edits.mjs';
import { checkSending, listOwn, ownAction, sendOwnPost } from './own.mjs';
import { connectSite, finishUpload, removeSite, siteAccounts, startUpload, uploadSmall, zernioKey } from './zernio.mjs';
import { enforceReplyPolicy } from '../xApi.mjs';
import { addNote, deleteNote, listNotes, teamFeed, useNote } from './notes.mjs';
import {
  addAccount,
  createWatchlist,
  deleteWatchlist,
  ensureSeedData,
  getAccount,
  listWatchlists,
  removeAccount,
  updateAccount,
  updateWatchlist,
  watchHandlesForApp,
} from './watchlists.mjs';

const SMALL_FILE = 4 * 1024 * 1024;
/** The file as sent. Vercel has already read the body; the local server has not. */
async function readBytes(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > SMALL_FILE) throw Object.assign(new Error('This file is too large.'), { status: 413 });
    parts.push(part);
  }
  return Buffer.concat(parts);
}
function originOf(req) {
  const host = req.headers.host || 'localhost:5173';
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (/^(localhost|127\.)/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}

function adminOnly(user) {
  if (user.role !== 'Admin') {
    const err = new Error('Only Admins can do this.');
    err.status = 403;
    throw err;
  }
}

/** Is the worker running? (Its heartbeat lives in the shared database, so this works from Vercel too.) */
export async function workerStatus(rootDir = process.cwd()) {
  const hb = await getState(await getDb(rootDir), 'worker:heartbeat', null);
  const alive = Boolean(hb?.at && Date.now() - new Date(hb.at).getTime() < 90_000);
  return { alive, lastHeartbeat: hb?.at || null, pid: hb?.pid || null, host: hb?.host || null, fullSchedule: Boolean(hb?.fullSchedule), jobs: hb?.jobs || [] };
}

async function syncPayload(rootDir, { user, since }) {
  await touchPresence(user, rootDir);
  // Taken before reading, so a change made meanwhile is sent again next time rather than missed.
  const serverTime = Date.now();
  const work = await listWork(since, rootDir);
  const removed = await removedIds(rootDir);
  const settings = await getSettings(rootDir);
  const { overlay, newPosts, replyChances } = await listOverlay({ hours: 48, threshold: Math.min(0.3, settings.viralThreshold) }, rootDir);
  return {
    overlay,
    replyChances,
    newPosts: newPosts.filter((p) => !removed.has(String(p.xPostId))),
    work,
    own: await listOwn(user, rootDir),
    budget: await getBudgetStatus(rootDir),
    settings,
    worker: await workerStatus(rootDir),
    ai: { ...(await aiProviderInfo(rootDir)), usage: await aiUsageToday(rootDir) },
    serverTime,
  };
}

export async function handleEngineRequest(req, res, { user, url, readJsonBody, sendJson, ip, rootDir = process.cwd() }) {
  const p = url.pathname;
  const m = req.method;

  try {
    await ensureSeedData(rootDir);

    if (p.startsWith('/api/engine/brain/')) {
      const { handleBrainRequest } = await import('./brain/routes.mjs');
      return handleBrainRequest(req, res, { user, url, readJsonBody, sendJson, rootDir });
    }
    if (p.startsWith('/api/engine/agent/')) {
      const { handleAgentRequest } = await import('./agent/routes.mjs');
      return handleAgentRequest(req, res, { user, url, readJsonBody, sendJson, rootDir });
    }

    // ---- sync / status ----
    if (p === '/api/engine/sync' && m === 'GET') return sendJson(res, 200, await syncPayload(rootDir, { user, since: Number(url.searchParams.get('since')) || 0 }));

    // ---- the team's work and who did what ----
    if (p === '/api/engine/work' && m === 'POST') {
      return sendJson(res, 200, { work: await workAction(user, (await readJsonBody(req)) || {}, { ip, rootDir }) });
    }
    if (p === '/api/engine/feed' && m === 'GET') {
      const q = Object.fromEntries(['filter', 'before', 'limit'].map((k) => [k, url.searchParams.get(k)]));
      return sendJson(res, 200, await teamFeed(q, rootDir));
    }
    if (p === '/api/engine/world' && m === 'GET') {
      const q = Object.fromEntries(['platform', 'sort', 'search', 'offset', 'limit'].map((k) => [k, url.searchParams.get(k)]));
      return sendJson(res, 200, await worldFeed(q, rootDir));
    }
    if (p === '/api/engine/world/refresh' && m === 'POST') return sendJson(res, 200, await refreshWorldFromApp(rootDir));
    if (p === '/api/engine/notes' && m === 'GET') return sendJson(res, 200, await listNotes(url.searchParams.get('thread'), rootDir));
    if (p === '/api/engine/notes' && m === 'POST') return sendJson(res, 201, await addNote(user, (await readJsonBody(req)) || {}, { ip, rootDir }));
    if (p === '/api/engine/own' && m === 'POST') return sendJson(res, 200, { post: await ownAction(user, (await readJsonBody(req)) || {}, { ip, rootDir }) });
    if (p === '/api/engine/own/send' && m === 'POST') {
      const body = (await readJsonBody(req)) || {};
      await enforceReplyPolicy({ text: body.text, approverUser: user, pauseOnly: true, rootDir });
      return sendJson(res, 200, { post: await sendOwnPost(user, body, { ip, rootDir }) });
    }
    if (p === '/api/engine/recreate' && m === 'POST') return sendJson(res, 200, await recreatePost(user, (await readJsonBody(req)) || {}, { rootDir }));
    // One suggestion: change it, write a new one, or reject it. And the proof behind any suggestion.
    if (p === '/api/engine/revise' && m === 'POST') return sendJson(res, 200, await reviseSuggestion(user, (await readJsonBody(req)) || {}, { rootDir }));
    if (p === '/api/engine/reference' && m === 'GET') return sendJson(res, 200, { reference: await referenceFor(url.searchParams.get('url'), rootDir) });
    if (p === '/api/engine/finds' && m === 'GET') return sendJson(res, 200, await listFinds({}, rootDir));
    if (p === '/api/engine/finds/reject' && m === 'POST') {
      await rejectSource(user, (await readJsonBody(req)) || {}, rootDir);
      return sendJson(res, 200, await listFinds({}, rootDir));
    }
    if (p === '/api/engine/finds/fit' && m === 'POST') {
      await judgeAll(rootDir);
      return sendJson(res, 200, await listFinds({}, rootDir));
    }
    // ---- live trends and daily recommendations ----
    if (p === '/api/engine/trends' && m === 'GET') return sendJson(res, 200, await listTrends({}, rootDir));
    if (p === '/api/engine/trends/refresh' && m === 'POST') {
      await refreshTrendsNow(rootDir);
      await judgeAll(rootDir);
      return sendJson(res, 200, await listTrends({}, rootDir));
    }
    if (p === '/api/engine/plan' && m === 'GET') return sendJson(res, 200, await todaysPlan(rootDir));
    if (p === '/api/engine/plan' && m === 'POST') {
      await writePlan({ user }, rootDir);
      return sendJson(res, 200, await todaysPlan(rootDir));
    }
    if (p === '/api/engine/plan/reject' && m === 'POST') return sendJson(res, 200, await replaceIdea(user, (await readJsonBody(req)) || {}, rootDir));
    if (p === '/api/engine/personas' && m === 'GET') return sendJson(res, 200, { personas: await listPersonas(rootDir) });
    if (p === '/api/engine/personas' && m === 'PUT') return sendJson(res, 200, { persona: await savePersona(user, (await readJsonBody(req)) || {}, { ip, rootDir }) });
    if (p === '/api/engine/results' && m === 'GET') return sendJson(res, 200, await resultsSummary(rootDir));
    if (p === '/api/engine/results/check' && m === 'POST') {
      adminOnly(user);
      const check = await checkResults(rootDir, { userId: user.id });
      if (check.checked) await learnReplyEffects(rootDir);
      return sendJson(res, 200, { check, results: await resultsSummary(rootDir) });
    }
    if (p === '/api/engine/own/check' && m === 'POST') return sendJson(res, 200, await checkSending(rootDir));

    // ---- accounts on LinkedIn, Instagram and other sites ----
    if (p === '/api/engine/sites' && m === 'GET') return sendJson(res, 200, { ready: Boolean(zernioKey(rootDir)), accounts: await siteAccounts(rootDir, { fresh: url.searchParams.get('fresh') === '1' }) });
    if (p === '/api/engine/sites/connect' && m === 'POST') {
      adminOnly(user);
      const body = (await readJsonBody(req)) || {};
      const result = await connectSite(body, originOf(req), rootDir);
      await writeAudit({ actor: user, action: 'Connecting an account', target: `${body.platform}${body.platform === 'bluesky' ? `: ${String(body.handle).slice(0, 80)}` : ''}`, ip }, rootDir);
      return sendJson(res, 200, result);
    }
    const siteMatch = p.match(/^\/api\/engine\/sites\/accounts\/([\w-]{1,80})$/);
    if (siteMatch && m === 'DELETE') {
      adminOnly(user);
      const gone = await removeSite(siteMatch[1], rootDir);
      await writeAudit({ actor: user, action: 'Removed an account', target: `${gone.platform}: ${gone.name}`, ip }, rootDir);
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/engine/sites/file' && m === 'POST') return sendJson(res, 200, { media: await uploadSmall(await readBytes(req), url.searchParams.get('type'), rootDir) });
    if (p === '/api/engine/sites/upload' && m === 'POST') return sendJson(res, 200, await startUpload((await readJsonBody(req)) || {}, rootDir));
    if (p === '/api/engine/sites/upload/done' && m === 'POST') return sendJson(res, 200, { media: await finishUpload((await readJsonBody(req)) || {}, rootDir) });
    const noteMatch = p.match(/^\/api\/engine\/notes\/(\d+)(\/use)?$/);
    if (noteMatch?.[2] && m === 'POST') return sendJson(res, 200, await useNote(user, noteMatch[1], { ip, rootDir }));
    if (noteMatch && !noteMatch[2] && m === 'DELETE') return sendJson(res, 200, await deleteNote(user, noteMatch[1], { ip, rootDir }));
    if (p === '/api/engine/activity' && m === 'GET') {
      const q = Object.fromEntries(['userId', 'action', 'kind', 'post', 'before', 'limit'].map((k) => [k, url.searchParams.get(k)]));
      return sendJson(res, 200, await listActivity(user, q, rootDir));
    }
    if (p === '/api/engine/posted' && m === 'GET') {
      const q = Object.fromEntries(['platform', 'account', 'userId', 'search', 'before', 'limit'].map((k) => [k, url.searchParams.get(k)]));
      return sendJson(res, 200, await postedHistory(q, rootDir));
    }
    if (p === '/api/engine/activity/summary' && m === 'GET') {
      return sendJson(res, 200, await activitySummary(user, url.searchParams.get('days'), rootDir));
    }
    if (p === '/api/engine/status' && m === 'GET') {
      return sendJson(res, 200, { budget: await getBudgetStatus(rootDir), worker: await workerStatus(rootDir) });
    }
    if (p === '/api/engine/watch-handles' && m === 'GET') {
      return sendJson(res, 200, { handles: await watchHandlesForApp(rootDir) });
    }

    // ---- budget & settings ----
    if (p === '/api/engine/budget' && m === 'GET') {
      const days = Math.min(90, Math.max(1, Number(url.searchParams.get('days')) || 30));
      return sendJson(res, 200, { today: await getBudgetStatus(rootDir), history: await getBudgetHistory(days, rootDir) });
    }
    if (p === '/api/engine/settings' && m === 'GET') return sendJson(res, 200, { settings: await getSettings(rootDir) });
    if (p === '/api/engine/settings' && m === 'PATCH') {
      adminOnly(user);
      const { settings, changed } = await updateSettings(await readJsonBody(req), rootDir);
      if (changed.includes('viralThreshold')) await rescoreRecent(6, rootDir);
      if (changed.some((k) => k !== 'brandVoice')) await writeAudit({ actor: user, action: `Updated engine settings: ${changed.join(', ')}`, ip }, rootDir);
      return sendJson(res, 200, { settings, budget: await getBudgetStatus(rootDir) });
    }

    // ---- learning ----
    if (p === '/api/engine/insights' && m === 'GET') return sendJson(res, 200, await getInsights(rootDir));
    if (p === '/api/engine/learning/run' && m === 'POST') {
      adminOnly(user);
      const result = await runDailyLearning({ force: true, actor: user }, rootDir);
      return sendJson(res, 200, { summary: result.summary, insights: await getInsights(rootDir) });
    }

    if (p === '/api/engine/learning/lessons/remove' && m === 'POST') {
      adminOnly(user);
      const { rule } = (await readJsonBody(req)) || {};
      const edits = await removeLesson(rule, rootDir);
      await writeAudit({ actor: user, action: 'Removed a lesson from edits', target: String(rule).slice(0, 240), ip }, rootDir);
      return sendJson(res, 200, { edits });
    }

    // ---- Claude reply suggestions ----
    if (p === '/api/engine/posts/suggestions' && m === 'POST') {
      // Any team member can ask; the daily cap applies. The app sends the post it has.
      const body = await readJsonBody(req);
      const row = await ensurePostFromApp(body.post || {}, rootDir);
      await requestSuggestions(row.id, { brandVoice: body.brandVoice, account: body.account, rootDir });
      const fresh = await getPostRowByX(row.x_post_id, rootDir);
      return sendJson(res, 200, { xPostId: row.x_post_id, overlay: overlayFields(fresh), ai: { usage: await aiUsageToday(rootDir) } });
    }

    // ---- outside news ----
    if (p === '/api/engine/news' && m === 'GET') {
      const hours = Math.min(168, Math.max(1, Number(url.searchParams.get('hours')) || 48));
      return sendJson(res, 200, { stories: await listStories({ hours }, rootDir), sources: await listSources(rootDir) });
    }
    if (p === '/api/engine/news/refresh' && m === 'POST') {
      const result = await runNewsCycle(rootDir);
      return sendJson(res, 200, { result, stories: await listStories({}, rootDir), sources: await listSources(rootDir) });
    }
    if (p === '/api/engine/news/sources' && m === 'POST') {
      adminOnly(user);
      const id = await addSource(await readJsonBody(req), rootDir);
      const src = await getSourceRow(id, rootDir);
      await pollSource(src, rootDir); // first look right away (records what is there)
      await writeAudit({ actor: user, action: 'Added news source', target: src.name, ip }, rootDir);
      return sendJson(res, 201, { sources: await listSources(rootDir) });
    }
    const srcMatch = p.match(/^\/api\/engine\/news\/sources\/(\d+)$/);
    if (srcMatch && m === 'PATCH') {
      adminOnly(user);
      await updateSource(srcMatch[1], await readJsonBody(req), rootDir);
      return sendJson(res, 200, { sources: await listSources(rootDir) });
    }
    if (srcMatch && m === 'DELETE') {
      adminOnly(user);
      const s = await removeSource(srcMatch[1], rootDir);
      await writeAudit({ actor: user, action: 'Removed news source', target: s.name, ip }, rootDir);
      return sendJson(res, 200, { sources: await listSources(rootDir) });
    }
    const storyMatch = p.match(/^\/api\/engine\/news\/stories\/(\d+)\/(xcheck|dismiss)$/);
    if (storyMatch && m === 'POST') {
      if (storyMatch[2] === 'dismiss') {
        await dismissStory(storyMatch[1], rootDir);
      } else {
        const r = await crossCheckX({ storyId: storyMatch[1], userId: user.id }, rootDir);
        if (r.reason) return sendJson(res, 400, { error: `Cannot search X: ${r.reason}` });
        if (r.checked === 0) return sendJson(res, 429, { error: 'Discovery read budget is used up for today, or the story has too few keywords.' });
        await clusterNewItems(rootDir);
        await refreshStoryHeat(rootDir);
      }
      return sendJson(res, 200, { stories: await listStories({}, rootDir) });
    }

    // ---- audit ----
    if (p === '/api/engine/audit' && m === 'GET') {
      return sendJson(res, 200, { audit: await listAudit(Number(url.searchParams.get('limit')) || 200, rootDir) });
    }

    // ---- watchlists & stars ----
    if (p === '/api/engine/watchlists' && m === 'GET') return sendJson(res, 200, await listWatchlists(rootDir));
    if (p === '/api/engine/watchlists' && m === 'POST') {
      const body = await readJsonBody(req);
      const id = await createWatchlist(body, user, rootDir);
      await writeAudit({ actor: user, action: 'Created watchlist', target: String(body.name || '').trim(), ip }, rootDir);
      return sendJson(res, 201, { id, ...(await listWatchlists(rootDir)) });
    }
    const listMatch = p.match(/^\/api\/engine\/watchlists\/(\d+)$/);
    if (listMatch && m === 'PATCH') {
      const body = await readJsonBody(req);
      const before = await updateWatchlist(listMatch[1], body, rootDir);
      if (typeof body.enabled === 'boolean' && Boolean(Number(before.enabled)) !== body.enabled) {
        await writeAudit({ actor: user, action: body.enabled ? 'Resumed watchlist' : 'Paused watchlist', target: before.name, ip }, rootDir);
      }
      return sendJson(res, 200, await listWatchlists(rootDir));
    }
    if (listMatch && m === 'DELETE') {
      const row = await deleteWatchlist(listMatch[1], rootDir);
      await writeAudit({ actor: user, action: 'Deleted watchlist (accounts kept as Unsorted)', target: row.name, ip }, rootDir);
      return sendJson(res, 200, await listWatchlists(rootDir));
    }
    if (p === '/api/engine/accounts' && m === 'POST') {
      const id = await addAccount(await readJsonBody(req), user, rootDir);
      const acc = await getAccount(id, rootDir);
      await writeAudit({ actor: user, action: acc?.starred ? 'Added & starred account' : 'Added account to watchlist', target: acc?.handle || '', ip }, rootDir);
      return sendJson(res, 201, { account: acc, ...(await listWatchlists(rootDir)) });
    }
    const accMatch = p.match(/^\/api\/engine\/accounts\/(\d+)$/);
    if (accMatch && m === 'PATCH') {
      const body = await readJsonBody(req);
      const { before, after } = await updateAccount(accMatch[1], body, rootDir);
      if (typeof body.starred === 'boolean' && Boolean(Number(before.starred)) !== body.starred) {
        await writeAudit({ actor: user, action: body.starred ? 'Starred account' : 'Unstarred account', target: after.handle, ip }, rootDir);
      }
      return sendJson(res, 200, { account: after, ...(await listWatchlists(rootDir)) });
    }
    if (accMatch && m === 'DELETE') {
      const row = await removeAccount(accMatch[1], rootDir);
      await writeAudit({ actor: user, action: 'Removed account from watchlist', target: `@${row.handle}`, ip }, rootDir);
      return sendJson(res, 200, await listWatchlists(rootDir));
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    if (status >= 500 && err?.code !== 'ENGINE_NOT_CONFIGURED') console.error('[engine]', err);
    return sendJson(res, status, { error: err?.message || 'Engine request failed', ...(err?.code ? { code: err.code } : {}) });
  }
}
