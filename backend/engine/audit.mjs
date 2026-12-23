// Engine audit log (engine actions: settings, watchlists, sources, learning runs).
import { recordActivity } from './activity.mjs';
import { getDb } from './db.mjs';

export const SYSTEM_ACTOR = { id: null, name: 'System', role: 'System' };

export async function writeAudit({ actor = SYSTEM_ACTOR, action, target = '', account = '—', ip = '' }, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  await db.run(
    `INSERT INTO engine_audit (user_id, actor_name, actor_role, action, target, x_account, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    actor?.id ?? null,
    actor?.name || 'System',
    actor?.role || 'System',
    action,
    target,
    account,
    ip || ''
  );
  await recordActivity(db, { user: actor || SYSTEM_ACTOR, kind: 'settings', action: 'settings_changed', detail: { what: action, target }, ip });
}

function formatTime(iso) {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Newest first, in the shape the frontend's AuditEvent type expects. */
export async function listAudit(limit = 200, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const rows = await db.all('SELECT * FROM engine_audit ORDER BY id DESC LIMIT ?', Math.min(1000, Math.max(1, Number(limit) || 200)));
  return rows.map((r) => ({
    id: `eng-${r.id}`,
    who: r.actor_name,
    role: r.actor_role,
    action: r.action,
    target: r.target,
    account: r.x_account,
    ip: r.ip,
    time: formatTime(r.at),
  }));
}
