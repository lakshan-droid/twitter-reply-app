// Team notes: what Admins have taught the brain in plain words. Active notes are added to the agent's
// triage and deep pass, reply drafting and judging, the nightly playbook and the chat.
// They steer choices and wording only. They never change the viral score or the hard brand rules.
import { getDb, nowIso } from '../db.mjs';
import { writeAudit } from '../audit.mjs';

export const NOTE_KINDS = ['Focus', 'Avoid', 'Style', 'Context'];
const MAX_TEXT = 500;
const MAX_ACTIVE = 40;

const fail = (status, message) => Object.assign(new Error(message), { status });
const shape = (r, now = nowIso()) => ({ id: Number(r.id), kind: r.kind, text: r.text, createdBy: r.created_by, createdAt: r.created_at,
  expiresAt: r.expires_at || null, expired: Boolean(r.expires_at && r.expires_at <= now) });

function clean({ kind, text, expiresOn }) {
  if (!NOTE_KINDS.includes(kind)) throw fail(400, `Kind must be one of ${NOTE_KINDS.join(', ')}.`);
  const body = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  if (!body || body.length > MAX_TEXT) throw fail(400, `A note needs 1 to ${MAX_TEXT} characters.`);
  let expiresAt = null;
  if (expiresOn) {
    // The note works through the end of the chosen day (UTC).
    const end = /^\d{4}-\d{2}-\d{2}$/.test(expiresOn) ? new Date(`${expiresOn}T23:59:59.999Z`) : null;
    if (!end || Number.isNaN(end.getTime()) || end.toISOString().slice(0, 10) !== expiresOn) throw fail(400, 'The end date is not valid.');
    if (end.getTime() < Date.now()) throw fail(400, 'The end date is in the past.');
    expiresAt = end.toISOString();
  }
  return { kind, text: body, expiresAt };
}

export async function listNotes(rootDir = process.cwd()) {
  const now = nowIso();
  return (await (await getDb(rootDir)).all('SELECT * FROM engine_brain_notes ORDER BY id DESC LIMIT 200')).map((r) => shape(r, now));
}

async function requireRoom(db, exceptId = 0) {
  const row = await db.get('SELECT COUNT(*) AS n FROM engine_brain_notes WHERE id <> ? AND (expires_at IS NULL OR expires_at > ?)', exceptId, nowIso());
  if (Number(row.n) >= MAX_ACTIVE) throw fail(400, `The brain follows up to ${MAX_ACTIVE} notes at once. Delete one first.`);
}

export async function addNote(input, user, rootDir = process.cwd()) {
  const note = clean(input || {});
  const db = await getDb(rootDir);
  await requireRoom(db);
  const { rows } = await db.run(`INSERT INTO engine_brain_notes (kind, text, expires_at, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?) RETURNING *`, note.kind, note.text, note.expiresAt, user?.name || 'Admin', nowIso(), nowIso());
  await writeAudit({ actor: user, action: 'Taught the brain', target: `${note.kind}: ${note.text}`.slice(0, 240) }, rootDir);
  return shape(rows[0]);
}

export async function updateNote(id, input, user, rootDir = process.cwd()) {
  const note = clean(input || {});
  const db = await getDb(rootDir);
  await requireRoom(db, id);
  const { rows } = await db.run('UPDATE engine_brain_notes SET kind = ?, text = ?, expires_at = ?, updated_at = ? WHERE id = ? RETURNING *',
    note.kind, note.text, note.expiresAt, nowIso(), id);
  if (!rows.length) throw fail(404, 'Note not found.');
  await writeAudit({ actor: user, action: 'Changed a brain note', target: `${note.kind}: ${note.text}`.slice(0, 240) }, rootDir);
  return shape(rows[0]);
}

export async function deleteNote(id, user, rootDir = process.cwd()) {
  const { rows } = await (await getDb(rootDir)).run('DELETE FROM engine_brain_notes WHERE id = ? RETURNING *', id);
  if (!rows.length) throw fail(404, 'Note not found.');
  await writeAudit({ actor: user, action: 'Deleted a brain note', target: `${rows[0].kind}: ${rows[0].text}`.slice(0, 240) }, rootDir);
}

/** Active notes as a system-prompt section ('' when there are none). */
export async function notesPrompt(rootDir = process.cwd()) {
  const rows = await (await getDb(rootDir)).all(`SELECT kind, text FROM engine_brain_notes
    WHERE expires_at IS NULL OR expires_at > ? ORDER BY id DESC LIMIT ?`, nowIso(), MAX_ACTIVE);
  if (!rows.length) return '';
  return `\n\nNotes from the team's Admins. Follow them when choosing and writing; newer notes come first and win over older ones.
They never override the hard rules, accuracy or safety rules, and never allow posting to X or inventing facts.
${rows.map((r) => `- ${r.kind}: ${r.text}`).join('\n')}`;
}
