// Offline test of /api/engine/agent/* (the Agent page's API): shapes, Admin checks and settings validation.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-routes-'));
const envKeys = ['ENGINE_DB_PATH', 'SUPABASE_DB_URL', 'DATABASE_URL', 'VERCEL', 'AWS_LAMBDA_FUNCTION_NAME',
  'OPENROUTER_API_KEY', 'OPENLEDGER_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_PROFILE',
  'ANTHROPIC_CONFIG_DIR', 'SLACK_WEBHOOK_URL', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'];
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
for (const key of envKeys) delete process.env[key];
process.env.ENGINE_DB_PATH = path.join(root, 'engine.db');
process.env.ANTHROPIC_CONFIG_DIR = root;
process.env.SLACK_WEBHOOK_URL = 'https://slack.invalid/routes-test';
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error('Network is disabled in this test'); };

const admin = { id: 1, role: 'Admin' };
const member = { id: 2, role: 'Member' };

let closeAll;
try {
  const database = await import('../backend/engine/db.mjs');
  closeAll = database.closeAll;
  const db = await database.getDb(root);
  const { handleAgentRequest } = await import('../backend/engine/agent/routes.mjs');

  async function call(method, pathAndQuery, { user = admin, body, loadModule } = {}) {
    const url = new URL(`http://local${pathAndQuery}`);
    let out;
    await handleAgentRequest({ method }, {}, {
      user, url, rootDir: root, readJsonBody: async () => body,
      sendJson: (res, status, payload) => { out = { status, body: payload }; },
      ...(loadModule ? { loadModule } : {}),
    });
    return out;
  }

  // ---- seed
  await db.run("INSERT INTO engine_accounts (id, handle, handle_key) VALUES (1, 'builder', 'builder')");
  await db.run(`INSERT INTO engine_posts (id, x_post_id, account_id, author_handle, author_name, text, tweet_url, source, posted_at, viral_score)
    VALUES (1, '123', 1, 'builder', 'B', 'Routing cut latency', 'https://x.com/builder/status/123', 'test', ?, 0.8)`, new Date().toISOString());
  await db.run(`INSERT INTO engine_agent_runs (post_id, stage, priority, decision, why_now, drafts, tools_used, cost_usd, alerted, finished_at)
    VALUES (1, 'deep', 3, 'reply', 'Fast start', ?, ?, 0.12, 1, ?)`,
  JSON.stringify([{ style: 'Insight', text: 'A reply', reason: 'r' }]), JSON.stringify(['get_post_history']), new Date().toISOString());
  await db.run("INSERT INTO engine_agent_runs (post_id, stage, priority, decision) VALUES (1, 'triage', 0, 'skip')");
  await db.run("INSERT INTO engine_agent_events (kind, dedupe_key, post_id, detail) VALUES ('starred_post', '1', 1, '{\"score\":0.8}')");
  for (const v of [1, 2]) {
    await db.run('INSERT INTO engine_playbooks (version, day, content, stats, active) VALUES (?, ?, ?, ?, ?)', v, '2026-12-10',
      JSON.stringify({ summary: `v${v}`, rules: [{ rule: 'r', evidence: '3 of 4' }], watchAccounts: [], hotTopics: [], replyStyles: [], avoid: [] }),
      '{}', v === 2 ? 1 : 0);
  }
  await db.run("INSERT INTO engine_briefs (day, content, delivered) VALUES ('2026-12-10', ?, '[\"slack\"]')",
    JSON.stringify({ headline: 'Routing is rising', rising: ['a'], accounts: [], angles: ['x', 'y', 'z'] }));

  // ---- sign-in required
  assert.equal((await call('GET', '/api/engine/agent/status', { user: null })).status, 401);

  // ---- status
  const status = await call('GET', '/api/engine/agent/status', { user: member });
  assert.equal(status.status, 200);
  assert.equal(status.body.enabled, true);
  assert.equal(status.body.configured, false);
  assert.deepEqual(status.body.channels, ['slack']);
  assert.equal(status.body.usage.deep, 1);
  assert.equal(status.body.settings.agentDeepDailyLimit, 60);
  assert(!('brandVoice' in status.body.settings), 'Only agent settings are returned');

  // ---- runs, filters
  const runs = await call('GET', '/api/engine/agent/runs', { user: member });
  assert.equal(runs.body.runs.length, 2);
  const deep = runs.body.runs.find((r) => r.stage === 'deep');
  assert.equal(deep.handle, 'builder');
  assert.equal(deep.x_post_id, '123');
  assert.deepEqual(deep.tools_used, ['get_post_history']);
  assert.equal(deep.drafts[0].text, 'A reply');
  assert.equal(deep.alerted, true);
  assert.equal((await call('GET', '/api/engine/agent/runs?minPriority=2')).body.runs.length, 1);
  assert.equal((await call('GET', '/api/engine/agent/runs?alerted=1')).body.runs.length, 1);
  assert.equal((await call('GET', '/api/engine/agent/runs?limit=abc')).status, 400);

  // ---- events
  const events = await call('GET', '/api/engine/agent/events');
  assert.equal(events.body.count, 1);
  assert.deepEqual(events.body.byKind, { starred_post: 1 });
  assert.equal(events.body.events[0].detail.score, 0.8);
  assert.equal((await call('GET', '/api/engine/agent/events?status=bogus')).status, 400);

  // ---- playbook: list, Admin-only revert
  const books = await call('GET', '/api/engine/agent/playbook', { user: member });
  assert.equal(books.body.active.version, 2);
  assert.equal(books.body.versions.length, 2);
  assert.equal(books.body.active.content.summary, 'v2');
  assert.equal((await call('POST', '/api/engine/agent/playbook/1/activate', { user: member })).status, 403);
  const reverted = await call('POST', '/api/engine/agent/playbook/1/activate');
  assert.equal(reverted.status, 200);
  assert.equal(reverted.body.active.version, 1);
  assert.equal((await call('POST', '/api/engine/agent/playbook/9/activate')).status, 404);

  // ---- briefs and stats
  const briefs = await call('GET', '/api/engine/agent/briefs');
  assert.equal(briefs.body.briefs[0].content.headline, 'Routing is rising');
  assert.deepEqual(briefs.body.briefs[0].delivered, ['slack']);
  const stats = await call('GET', '/api/engine/agent/stats');
  assert.equal(stats.status, 200);
  assert(Array.isArray(stats.body.stats.missed));

  // ---- settings: Admin only, validated
  assert.equal((await call('PATCH', '/api/engine/agent/settings', { user: member, body: { agentEnabled: false } })).status, 403);
  assert.equal((await call('PATCH', '/api/engine/agent/settings', { body: { agentDailyBudgetUsd: -1 } })).status, 400);
  assert.equal((await call('PATCH', '/api/engine/agent/settings', { body: { brandVoice: 'x' } })).status, 400, 'Only agent keys');
  const saved = await call('PATCH', '/api/engine/agent/settings', { body: { agentEnabled: false, agentDailyBudgetUsd: 2.5 } });
  assert.equal(saved.body.settings.agentEnabled, false);
  assert.equal(saved.body.settings.agentDailyBudgetUsd, 2.5);

  // ---- nightly: Admin only; without AI keys it only grades
  assert.equal((await call('POST', '/api/engine/agent/nightly/run', { user: member })).status, 403);
  const nightly = await call('POST', '/api/engine/agent/nightly/run');
  assert.equal(nightly.body.available, true);
  assert.match(String(nightly.body.result), /^nightly: graded \d+ run\(s\)/);

  // ---- tolerant of missing modules
  const empty = async () => ({});
  assert.equal((await call('GET', '/api/engine/agent/playbook', { loadModule: empty })).body.active, null);
  assert.deepEqual((await call('GET', '/api/engine/agent/briefs', { loadModule: empty })).body.briefs, []);
  assert.equal((await call('GET', '/api/engine/agent/status', { loadModule: empty })).body.usage.deep, 1);

  assert.equal((await call('GET', '/api/engine/agent/unknown')).status, 404);
  console.log('agent-selftest-routes: all checks passed (offline SQLite)');
} finally {
  globalThis.fetch = originalFetch;
  if (closeAll) await closeAll();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await fs.rm(root, { recursive: true, force: true });
}
