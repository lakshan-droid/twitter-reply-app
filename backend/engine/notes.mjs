// What the team shares with each other: suggested replies on a post, post ideas, links to things
// they posted elsewhere, and comments on those. Also the Team Feed, which shows these together
// with claimed and answered posts.
import crypto from 'node:crypto';
import { recordActivity } from './activity.mjs';
import { getDb } from './db.mjs';
import { change, describePost, freeExpired, owner, platformOf, toWork, withLabel } from './work.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const MAX = { reply: 280, comment: 1000, idea: 3000, shared: 3000 };

const toNote = (r) => ({
  id: Number(r.id),
  threadKey: r.thread_key,
  kind: r.kind,
  text: r.body,
  link: r.link,
  platform: r.platform,
  userId: Number(r.user_id),
  userName: r.user_name,
  at: new Date(Number(r.at_ms)).toISOString(),
  usedByName: r.used_by_name,
});

function readLink(value, required) {
  const raw = String(value || '').trim();
  if (!raw && !required) return { link: null, platform: null };
  let url;
  try {
    url = new URL(raw);
  } catch {
    url = null;
  }
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.href.length > 1000) throw fail(400, 'Add the full link, starting with https://');
  return { link: url.href, platform: platformOf(url) };
}

function readBody(value, max) {
  const body = String(value ?? '').trim();
  if (!body) throw fail(400, 'Write something first.');
  if (body.length > max) throw fail(400, `Keep it under ${max} characters.`);
  return body;
}

const label = (body) => body.replace(/\s+/g, ' ').slice(0, 140);
const threadPost = (root) => ({ key: root.thread_key, platform: root.platform, url: root.link, label: label(root.body) });

async function insert(t, user, now, { thread, kind, body, link = null, platform = null }) {
  await t.run(
    'INSERT INTO engine_notes (thread_key, kind, body, link, platform, user_id, user_name, at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    thread, kind, body, link, platform, user.id, user.name, now
  );
}

/** Add a suggested reply (`post`), a comment (`thread`), a post idea, or a link to something posted elsewhere. */
export async function addNote(user, input, { ip = '', rootDir = process.cwd(), now } = {}) {
  const db = await getDb(rootDir);
  const kind = input?.kind;
  if (kind === 'reply' && input.post) {
    const post = await withLabel(db, describePost(input.post));
    const body = readBody(input.text, post.platform === 'x' ? MAX.reply : MAX.comment);
    await change(post, { user, ip, now, rootDir }, (row, at) => {
      if (Number(row.removed)) throw fail(409, 'This post was removed from the feed.');
      const held = owner(row);
      return {
        patch: { suggestions: Number(row.suggestions) + 1 },
        records: [{ action: 'suggested', subject: held && held.id !== Number(user.id) ? held : null, detail: { text: body } }],
        also: (t) => insert(t, user, at, { thread: post.key, kind, body }),
      };
    });
    return { threadKey: post.key };
  }
  if (kind === 'reply') {
    const body = readBody(input.text, MAX.comment);
    return db.tx(async (t) => {
      const root = await t.get("SELECT * FROM engine_notes WHERE thread_key = ? AND kind IN ('idea', 'shared') AND deleted = 0", String(input.thread || ''));
      if (!root) throw fail(404, 'This was deleted.');
      const at = now ?? Date.now();
      await insert(t, user, at, { thread: root.thread_key, kind, body });
      const own = Number(root.user_id) === Number(user.id);
      await recordActivity(t, { user, ip, action: 'commented', post: threadPost(root), subject: own ? null : { id: Number(root.user_id), name: root.user_name }, detail: { text: body }, now: at });
      return { threadKey: root.thread_key };
    });
  }
  if (kind !== 'idea' && kind !== 'shared') throw fail(400, 'Unknown type.');
  const body = readBody(input.text, MAX[kind]);
  const { link, platform } = readLink(input.link, kind === 'shared');
  const thread = `note:${crypto.randomUUID()}`;
  const at = now ?? Date.now();
  await db.tx(async (t) => {
    await insert(t, user, at, { thread, kind, body, link, platform });
    await recordActivity(t, { user, ip, action: kind === 'idea' ? 'idea_shared' : 'link_shared', post: threadPost({ thread_key: thread, platform, link, body }), detail: { text: body }, now: at });
  });
  return { threadKey: thread };
}

async function liveNote(db, id) {
  const note = await db.get('SELECT * FROM engine_notes WHERE id = ? AND deleted = 0', Number(id) || 0);
  if (!note) throw fail(404, 'This was deleted.');
  return note;
}
const workPost = async (db, key) => {
  const row = await db.get('SELECT * FROM engine_work WHERE post_key = ?', key);
  return { key, platform: row.platform, xPostId: row.x_post_id, url: row.post_url, label: row.post_label, payload: {} };
};
const onPost = (note) => !note.thread_key.startsWith('note:');

/** The person writing the reply took this suggestion, so its author gets the credit. */
export async function useNote(user, id, { ip = '', rootDir = process.cwd(), now } = {}) {
  const db = await getDb(rootDir);
  const note = await liveNote(db, id);
  if (!onPost(note)) throw fail(400, 'Only suggested replies can be used.');
  const author = { id: Number(note.user_id), name: note.user_name };
  await change(await workPost(db, note.thread_key), { user, ip, now, rootDir }, (row) => {
    if (Number(row.removed)) throw fail(409, 'This post was removed from the feed.');
    const held = owner(row);
    if (row.status !== 'New' && !(row.status === 'Claimed' && held?.id === Number(user.id))) throw fail(409, 'Only the person writing this reply can use a suggestion.');
    if (Number(note.used_by_id ?? -1) === Number(user.id)) return { patch: {} };
    return {
      patch: { suggestions: Number(row.suggestions) },
      records: [{ action: 'suggestion_used', subject: author.id === Number(user.id) ? null : author, detail: { text: note.body } }],
      also: (t) => t.run('UPDATE engine_notes SET used_by_id = ?, used_by_name = ? WHERE id = ?', user.id, user.name, note.id),
    };
  });
  return { ok: true };
}

/** Hidden, never erased; the activity record keeps the text. Deleting an idea hides its comments too. */
export async function deleteNote(user, id, { ip = '', rootDir = process.cwd(), now } = {}) {
  const db = await getDb(rootDir);
  const note = await liveNote(db, id);
  const own = Number(note.user_id) === Number(user.id);
  if (!own && user.role !== 'Admin') throw fail(403, 'Only the person who wrote this or an Admin can delete it.');
  const record = { action: 'note_deleted', subject: own ? null : { id: Number(note.user_id), name: note.user_name }, detail: { text: note.body } };
  const hide = async (t) => {
    const res = await t.run('UPDATE engine_notes SET deleted = 1 WHERE id = ? AND deleted = 0', note.id);
    if (!Number(res.changes)) throw fail(404, 'This was deleted.');
  };
  if (onPost(note)) {
    await change(await workPost(db, note.thread_key), { user, ip, now, rootDir }, (row) => ({
      patch: { suggestions: Math.max(0, Number(row.suggestions) - 1) }, records: [record], also: hide,
    }));
  } else {
    await db.tx(async (t) => {
      await hide(t);
      const root = await t.get("SELECT * FROM engine_notes WHERE thread_key = ? AND kind <> 'reply'", note.thread_key);
      await recordActivity(t, { user, ip, post: threadPost(root), now: now ?? Date.now(), ...record });
    });
  }
  return { ok: true };
}

async function notesOf(db, keys) {
  if (!keys.length) return [];
  return (await db.all(`SELECT * FROM engine_notes WHERE deleted = 0 AND thread_key IN (${keys.map(() => '?').join(', ')}) ORDER BY id`, ...keys)).map(toNote);
}

export async function listNotes(threadKey, rootDir = process.cwd()) {
  return { notes: await notesOf(await getDb(rootDir), [String(threadKey || '')]) };
}

const HAS_REPLY = "EXISTS (SELECT 1 FROM engine_notes n WHERE n.thread_key = a.post_key AND n.deleted = 0 AND n.kind = 'reply')";
const hasRoot = (kinds) => `EXISTS (SELECT 1 FROM engine_notes n WHERE n.thread_key = a.post_key AND n.deleted = 0 AND n.kind IN (${kinds}))`;
const FILTERS = {
  all: `(w.status <> 'New' OR (w.post_key IS NOT NULL AND ${HAS_REPLY}) OR ${hasRoot("'idea', 'shared'")})`,
  claimed: "w.status IN ('Claimed', 'Pending approval')",
  posted: `(w.status = 'Replied' OR ${hasRoot("'shared'")})`,
  suggestions: `(w.post_key IS NOT NULL AND ${HAS_REPLY})`,
  ideas: hasRoot("'idea'"),
};

/** One entry per post or idea, the one with the latest news first. Everyone on the team sees the same feed. */
export async function teamFeed({ filter, before, limit } = {}, rootDir = process.cwd(), now = Date.now()) {
  const db = await getDb(rootDir);
  await freeExpired(rootDir, now);
  const size = Math.min(500, Math.max(1, Number(limit) || 20));
  const rows = await db.all(
    `SELECT a.post_key, MAX(a.at_ms) AS last_ms FROM engine_activity a LEFT JOIN engine_work w ON w.post_key = a.post_key
     WHERE a.action IN ('claimed', 'submitted', 'approved', 'posted', 'handoff_opened', 'reply_verified', 'suggested', 'commented', 'idea_shared', 'link_shared')
       AND a.post_key IS NOT NULL AND (w.post_key IS NULL OR w.removed = 0) AND ${FILTERS[filter] || FILTERS.all}
     GROUP BY a.post_key HAVING MAX(a.at_ms) < ? ORDER BY last_ms DESC, a.post_key LIMIT ?`,
    Number(before) > 0 ? Number(before) : Number.MAX_SAFE_INTEGER, size + 1
  );
  const page = rows.slice(0, size);
  const keys = page.map((r) => r.post_key);
  const notes = await notesOf(db, keys);
  const work = keys.length ? await db.all(`SELECT * FROM engine_work WHERE post_key IN (${keys.map(() => '?').join(', ')})`, ...keys) : [];
  return {
    items: page.map((r) => {
      const row = work.find((w) => w.post_key === r.post_key);
      const thread = notes.filter((n) => n.threadKey === r.post_key);
      return { key: r.post_key, lastMs: Number(r.last_ms), work: row ? toWork(row) : null, note: thread.find((n) => n.kind !== 'reply') || null, replies: thread.filter((n) => n.kind === 'reply') };
    }),
    more: rows.length > size,
  };
}
