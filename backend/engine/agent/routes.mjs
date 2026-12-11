// Agent API. Authentication is supplied by the engine's existing request handler.
import { getDb, parseJson, utcDay } from '../db.mjs';
import { getSettings, updateSettings } from '../settings.mjs';
import { aiConfigured, httpError } from '../ai/replies.mjs';
import { workerStatus } from '../routes.mjs';
import { alertChannels } from './notify.mjs';

async function loadAgentModule(name) {
  const url = new URL(`./${name}.mjs`, import.meta.url);
  try {
    return await import(url.href);
  } catch (err) {
    // Parallel agent work may not have installed this module yet.
    if (err.code === 'ERR_MODULE_NOT_FOUND' && err.url === url.href) return {};
    throw err;
  }
}

const agentSettings = (settings) => Object.fromEntries(Object.entries(settings).filter(([key]) => key.startsWith('agent')));
const array = (value) => { const parsed = parseJson(value, []); return Array.isArray(parsed) ? parsed : []; };
const numeric = (row, keys) => Object.fromEntries(keys.map((key) => [key, row[key] == null ? null : Number(row[key])]));

function adminOnly(user) {
  if (user?.role !== 'Admin') throw httpError(403, 'Only Admins can do this.');
}

function queryInt(url, key, fallback, min, max) {
  const raw = url.searchParams.get(key);
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!raw.trim() || !Number.isInteger(n) || n < min || n > max) throw httpError(400, `Invalid ${key}`);
  return n;
}

async function usageFromRuns(rootDir) {
  const db = await getDb(rootDir);
  const day = utcDay();
  const until = new Date(`${day}T00:00:00.000Z`);
  until.setUTCDate(until.getUTCDate() + 1);
  const rows = await db.all(`SELECT stage, COUNT(*) AS n, COALESCE(SUM(cost_usd), 0) AS cost
    FROM engine_agent_runs WHERE started_at >= ? AND started_at < ? GROUP BY stage`, `${day}T00:00:00.000Z`, until.toISOString());
  return {
    day,
    triage: Number(rows.find((r) => r.stage === 'triage')?.n || 0),
    deep: Number(rows.find((r) => r.stage === 'deep')?.n || 0),
    costUsd: rows.reduce((sum, r) => sum + Number(r.cost), 0),
  };
}

function playbook(row) {
  if (!row) return null;
  return { ...row, version: Number(row.version), created_at: row.created_at ?? row.createdAt,
    content: parseJson(row.content, {}), stats: parseJson(row.stats, {}) };
}

async function playbooks(module, rootDir) {
  return {
    active: playbook(await module.activePlaybook?.(rootDir)),
    versions: (await module.listPlaybooks?.(rootDir) ?? []).map(playbook),
  };
}

function validateSettings(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, 'Expected a settings object');
  const ranges = { agentTriageDailyLimit: [0, 10000], agentDeepDailyLimit: [0, 10000],
    agentDailyBudgetUsd: [0, 1000], agentAlertMinPriority: [1, 3] };
  for (const [key, value] of Object.entries(body)) {
    if (key === 'agentEnabled' && typeof value === 'boolean') continue;
    const range = ranges[key];
    if (!range || typeof value !== 'number' || !Number.isFinite(value) || value < range[0] || value > range[1]
      || (key !== 'agentDailyBudgetUsd' && !Number.isInteger(value))) throw httpError(400, `Invalid agent setting: ${key}`);
  }
  return body;
}

export async function handleAgentRequest(req, res, {
  user, url, readJsonBody, sendJson, rootDir = process.cwd(), loadModule = loadAgentModule,
}) {
  const p = url.pathname.slice('/api/engine/agent/'.length);
  const m = req.method;
  try {
    if (!user) throw httpError(401, 'Sign in required');
    if (p === 'status' && m === 'GET') {
      const settings = agentSettings(await getSettings(rootDir));
      const module = await loadModule('run');
      const usage = await module.agentUsageToday?.(rootDir) ?? await usageFromRuns(rootDir);
      return sendJson(res, 200, { enabled: settings.agentEnabled, configured: await aiConfigured(rootDir),
        channels: alertChannels(rootDir), usage, settings, worker: await workerStatus(rootDir) });
    }
    if (p === 'runs' && m === 'GET') {
      const limit = queryInt(url, 'limit', 50, 1, 200);
      const minPriority = queryInt(url, 'minPriority', 0, 0, 3);
      const alertsOnly = url.searchParams.get('alerted') === '1';
      const db = await getDb(rootDir);
      const rows = await db.all(`SELECT r.*, p.x_post_id, p.author_handle AS handle, p.text,
        p.tweet_url AS url, p.viral_score, s.title
        FROM engine_agent_runs r LEFT JOIN engine_posts p ON p.id = r.post_id
        LEFT JOIN engine_news_stories s ON s.id = r.story_id
        WHERE r.priority >= ? ${alertsOnly ? 'AND r.alerted = 1' : ''}
        ORDER BY r.started_at DESC, r.id DESC LIMIT ?`, minPriority, limit);
      return sendJson(res, 200, { runs: rows.map((r) => ({ ...r,
        ...numeric(r, ['id', 'event_id', 'post_id', 'story_id', 'priority', 'input_tokens', 'output_tokens', 'cost_usd', 'playbook_version', 'outcome_viral', 'viral_score']),
        alerted: Boolean(Number(r.alerted)), drafts: array(r.drafts), tools_used: array(r.tools_used) })) });
    }
    if (p === 'events' && m === 'GET') {
      const status = url.searchParams.get('status') ?? 'new';
      if (!['new', 'triaged', 'skipped', 'done', 'error'].includes(status)) throw httpError(400, 'Invalid status');
      const db = await getDb(rootDir);
      const counts = await db.all('SELECT kind, COUNT(*) AS count FROM engine_agent_events WHERE status = ? GROUP BY kind', status);
      const rows = await db.all('SELECT * FROM engine_agent_events WHERE status = ? ORDER BY created_at DESC, id DESC LIMIT 20', status);
      const byKind = Object.fromEntries(counts.map((r) => [r.kind, Number(r.count)]));
      return sendJson(res, 200, { status, count: counts.reduce((sum, r) => sum + Number(r.count), 0), byKind,
        events: rows.map((r) => ({ ...r, ...numeric(r, ['id', 'post_id', 'story_id']), detail: parseJson(r.detail, {}) })) });
    }
    if (p === 'settings' && m === 'PATCH') {
      adminOnly(user);
      const result = await updateSettings(validateSettings(await readJsonBody(req)), rootDir);
      return sendJson(res, 200, { settings: agentSettings(result.settings) });
    }
    if (p === 'playbook' && m === 'GET') return sendJson(res, 200, await playbooks(await loadModule('nightly'), rootDir));
    const activate = p.match(/^playbook\/(\d+)\/activate$/);
    if (activate && m === 'POST') {
      adminOnly(user);
      const version = Number(activate[1]);
      if (!Number.isSafeInteger(version) || version < 1) throw httpError(400, 'Invalid version');
      const module = await loadModule('nightly');
      if (typeof module.activatePlaybook !== 'function') return sendJson(res, 200, { active: null, versions: [], available: false });
      await module.activatePlaybook(version, rootDir);
      return sendJson(res, 200, { ...(await playbooks(module, rootDir)), available: true });
    }
    if (p === 'briefs' && m === 'GET') {
      const module = await loadModule('nightly');
      const briefs = await module.latestBriefs?.(rootDir) ?? [];
      return sendJson(res, 200, { briefs: briefs.slice(0, 14).map((r) => ({ ...r,
        content: parseJson(r.content, {}), delivered: array(r.delivered) })) });
    }
    if (p === 'stats' && m === 'GET') {
      const module = await loadModule('nightly');
      return sendJson(res, 200, { stats: await module.agentStats?.(rootDir) ?? {} });
    }
    if (p === 'nightly/run' && m === 'POST') {
      adminOnly(user);
      const module = await loadModule('nightly');
      const available = typeof module.runNightly === 'function';
      return sendJson(res, 200, { result: available ? await module.runNightly(rootDir, { force: true }) ?? null : null, available });
    }
    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    if (status >= 500 && err?.code !== 'ENGINE_NOT_CONFIGURED') console.error('[agent]', err);
    return sendJson(res, status, { error: err?.message || 'Agent request failed', ...(err?.code ? { code: err.code } : {}) });
  }
}
