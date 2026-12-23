// The team's work on a post: who holds it, its draft, and whether it was approved and posted.
//
// The server decides every change. Each one is saved only if nobody changed the post in
// the meantime (`rev`), together with its activity record, so two people can never hold
// the same post and nothing happens without a record.
import { isSupabaseReady, sbRequest } from '../supabase.mjs';
import { recordActivity, recordOnce } from './activity.mjs';
import { getDb, parseJson } from './db.mjs';

export const CLAIM_MS = 15 * 60_000;
/** While a reply is being sent to X, nobody else can send one for the same post. */
const POSTING_MS = 90_000;
const RECENT_MS = 7 * 86_400_000;

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
const text = (value, max) => String(value ?? '').trim().slice(0, max);

const PLATFORMS = [
  ['x', /(^|\.)(x|twitter)\.com$/], ['linkedin', /(^|\.)linkedin\.com$/], ['reddit', /(^|\.)(reddit\.com|redd\.it)$/], ['quora', /(^|\.)quora\.com$/],
  ['instagram', /(^|\.)instagram\.com$/], ['tiktok', /(^|\.)tiktok\.com$/], ['bluesky', /(^|\.)bsky\.app$/], ['youtube', /(^|\.)(youtube\.com|youtu\.be)$/],
  ['hackernews', /^news\.ycombinator\.com$/], ['producthunt', /(^|\.)producthunt\.com$/],
];
/** Which site a link belongs to. Google News links hide it, so there the caller may say. */
export function platformOf(url, said = '') {
  const known = PLATFORMS.find(([, host]) => host.test(url.hostname.toLowerCase()))?.[0];
  if (known) return known;
  return said !== 'x' && (said === 'news' || PLATFORMS.some(([name]) => name === said)) ? said : 'web';
}

const PAYLOAD_KEYS = ['id', 'platform', 'authorName', 'handle', 'initials', 'avatarTone', 'categories', 'subtopic', 'heyOpenThemes', 'heyOpenScore',
  'viralStatus', 'source', 'text', 'timestampLabel', 'timeAgo', 'postedAt', 'likes', 'reposts', 'replies', 'views', 'momentum', 'ageMin', 'priority', 'why'];

/** Identify a post. The same X post always gets the same key, however its link is written. */
export function describePost(input) {
  const post = input && typeof input === 'object' ? input : {};
  let url;
  try {
    url = new URL(String(post.tweetUrl || ''));
    if (!['https:', 'http:'].includes(url.protocol)) url = null;
  } catch {
    url = null;
  }
  const onX = url && /^(www\.|mobile\.)?(x|twitter)\.com$/i.test(url.hostname);
  const xPostId = /^\d{1,25}$/.test(String(post.xPostId || '')) ? String(post.xPostId) : (onX && url.pathname.match(/\/status\/(\d{1,25})/)?.[1]) || null;
  if (!xPostId && !url) throw fail(400, 'This post has no valid link.');
  const link = (url && (onX || !xPostId) ? url.href : `https://x.com/i/status/${xPostId}`).slice(0, 1000);
  const payload = {};
  for (const k of PAYLOAD_KEYS) {
    const v = post[k];
    if (typeof v === 'string') payload[k] = v.slice(0, k === 'text' ? 4000 : 300);
    else if (typeof v === 'number' || typeof v === 'boolean') payload[k] = v;
    else if (Array.isArray(v)) payload[k] = v.filter((x) => typeof x === 'string').slice(0, 12).map((x) => x.slice(0, 120));
  }
  return { key: xPostId ? `x:${xPostId}` : `url:${link.toLowerCase()}`, platform: xPostId || onX ? 'x' : platformOf(url, post.platform), xPostId, url: link, payload };
}

/** How the post is named in the activity record. The engine's own copy wins over what the browser sent. */
export async function withLabel(db, post) {
  const known = post.xPostId ? await db.get('SELECT author_handle, text FROM engine_posts WHERE x_post_id = ?', post.xPostId) : null;
  const handle = known?.author_handle || post.payload.handle || '';
  const body = (known?.text || post.payload.text || '').replace(/\s+/g, ' ').trim();
  return { ...post, label: `${handle}${handle && body ? ': ' : ''}${body}`.slice(0, 140) || post.url };
}

const rowPost = (row, label) => ({ key: row.post_key, platform: row.platform, xPostId: row.x_post_id, url: row.post_url, label: label ?? row.post_label });
export const owner = (row) => (row.owner_id === null || row.owner_id === undefined ? null : { id: Number(row.owner_id), name: row.owner_name });
const isExpired = (row, now) => row.status === 'Claimed' && Number(row.lock_until) > 0 && Number(row.lock_until) <= now;

/** What the browser gets. */
export function toWork(row) {
  return {
    key: row.post_key,
    rev: Number(row.rev),
    platform: row.platform,
    xPostId: row.x_post_id,
    tweetUrl: row.post_url,
    removed: Boolean(Number(row.removed)),
    status: row.status,
    ownerId: row.owner_id === null ? null : Number(row.owner_id),
    ownerName: row.owner_name,
    lockUntil: Number(row.lock_until),
    draftText: row.draft_text,
    replyAccount: row.reply_account,
    approverId: row.approver_id === null ? null : Number(row.approver_id),
    rejectionReason: row.rejection_reason,
    intentUrl: row.intent_url,
    handoffAt: row.handoff_at,
    proofUrl: row.proof_url,
    lane: row.lane,
    doneAt: row.done_at,
    suggestions: Number(row.suggestions),
    label: row.post_label,
    post: parseJson(row.payload, {}),
  };
}

/** Work saved before this table existed lives in the app's own post table. */
async function legacyState(post, rootDir) {
  try {
    if (!(await isSupabaseReady(rootDir))) return null;
    const filter = post.xPostId ? `x_post_id=eq.${encodeURIComponent(post.xPostId)}` : `tweet_url=eq.${encodeURIComponent(post.url)}`;
    const p = (await sbRequest(`echo_posts?${filter}&select=payload&limit=1`, { rootDir }))?.[0]?.payload;
    if (!p || !['Claimed', 'Pending approval', 'Replied'].includes(p.status)) return null;
    return p;
  } catch {
    return null;
  }
}

async function ensureRow(post, rootDir) {
  const db = await getDb(rootDir);
  const found = await db.get('SELECT * FROM engine_work WHERE post_key = ?', post.key);
  if (found) return found;
  const old = await legacyState(post, rootDir);
  await db.run(
    `INSERT INTO engine_work (post_key, platform, x_post_id, post_url, post_label, payload, status, owner_id, owner_name, lock_until, draft_text, reply_account,
       approver_id, rejection_reason, intent_url, proof_url, lane, rev)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (post_key) DO NOTHING`,
    post.key, post.platform, post.xPostId, post.url, post.label, JSON.stringify(post.payload), old?.status || 'New', old?.ownerId ?? null, null,
    Number(old?.lockUntil) || 0, old?.draftText || null, old?.replyAccount || null, old?.approverId ?? null, old?.rejectionReason || null,
    old?.intentUrl || null, old?.proofUrl || null, old?.lane || null, 1
  );
  return db.get('SELECT * FROM engine_work WHERE post_key = ?', post.key);
}

const FREE = { status: 'New', owner_id: null, owner_name: null, lock_until: 0 };

/**
 * Read the post, let `decide` choose the change, and save it with its records. If someone else
 * changed the post first, look again and decide again, so a decision is never based on old facts.
 * `also` saves something else in the same step.
 */
export async function change(post, { user, ip = '', now, rootDir, silent = false }, decide) {
  await ensureRow(post, rootDir);
  const db = await getDb(rootDir);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const at = now ?? Date.now();
    const saved = await db.tx(async (t) => {
      const stored = await t.get('SELECT * FROM engine_work WHERE post_key = ?', post.key);
      const lapsed = isExpired(stored, at);
      const row = lapsed ? { ...stored, ...FREE } : stored;
      const { patch, records = [], also } = decide(row, at);
      const next = { ...(lapsed ? FREE : {}), ...patch };
      if (Object.keys(next).length) {
        const cols = Object.keys(next);
        const res = await t.run(
          `UPDATE engine_work SET ${cols.map((c) => `${c} = ?`).join(', ')}, rev = ? WHERE post_key = ? AND rev = ?`,
          ...cols.map((c) => next[c]), Math.max(at, Number(stored.rev) + 1), post.key, stored.rev
        );
        if (!Number(res.changes)) return null;
      }
      if (also) await also(t);
      const named = rowPost(stored, post.label);
      if (lapsed) await recordActivity(t, { action: 'claim_expired', post: named, subject: owner(stored), now: at });
      for (const r of records) await (r.once ? recordOnce : recordActivity)(t, { user, ip, post: named, now: at, ...r });
      return toWork(await t.get('SELECT * FROM engine_work WHERE post_key = ?', post.key));
    });
    if (saved) return saved;
  }
  if (silent) return null;
  throw fail(409, 'Someone else is changing this post right now. Please try again.', 'WORK_BUSY');
}

const holder = (row) => row.owner_name || 'Someone else';

function decideAction(action, body, user) {
  const admin = user.role === 'Admin';
  const mine = (row) => row.owner_id !== null && Number(row.owner_id) === Number(user.id);
  const adminOnly = () => { if (!admin) throw fail(403, 'Only Admins can do this.'); };
  const draft = text(body.draftText, 4000);
  const account = text(body.replyAccount, 80).replace(/^@company_official$/, '') || null;
  const notSending = (row, now) => {
    if (Number(row.posting_until) > now) throw fail(409, 'This reply is being posted right now.', 'WORK_BUSY');
  };

  return (row, now) => {
    if (Number(row.removed) && action !== 'restore') throw fail(409, 'This post was removed from the feed.', 'WORK_REMOVED');
    notSending(row, now);
    switch (action) {
      case 'add':
        return { patch: {}, records: [{ action: 'added' }] };
      case 'claim': {
        if (row.status === 'Claimed' && mine(row)) return { patch: {} };
        if (row.status === 'Claimed') throw fail(409, `${holder(row)} is already working on this post.`, 'WORK_TAKEN');
        if (row.status !== 'New') throw fail(409, `This post is already ${row.status === 'Replied' ? 'replied to' : 'waiting for approval'}.`, 'WORK_TAKEN');
        return { patch: { status: 'Claimed', owner_id: user.id, owner_name: user.name, lock_until: now + CLAIM_MS }, records: [{ action: 'claimed' }] };
      }
      case 'release': {
        if (row.status === 'New') return { patch: {} };
        if (row.status !== 'Claimed') throw fail(409, 'This post is no longer claimed.');
        if (!mine(row) && !admin) throw fail(403, `Only ${holder(row)} or an Admin can release this post.`);
        return { patch: { ...FREE, intent_url: null, handoff_at: null, handoff_by: null }, records: [{ action: 'released', subject: mine(row) ? null : owner(row) }] };
      }
      case 'draft': {
        const canEdit = (row.status === 'Claimed' && mine(row)) || (row.status === 'Pending approval' && admin);
        if (!canEdit) throw fail(409, 'Claim this post before saving a draft.', 'WORK_TAKEN');
        if (draft === (row.draft_text || '') && (!account || account === row.reply_account)) return { patch: {} };
        return { patch: { draft_text: draft, ...(account ? { reply_account: account } : {}) }, records: [{ action: 'draft_edited', once: true }] };
      }
      case 'submit': {
        if (!draft) throw fail(400, 'Write a reply first.');
        if (row.status === 'Claimed' && !mine(row)) throw fail(409, `${holder(row)} is already working on this post.`, 'WORK_TAKEN');
        if (row.status === 'Pending approval') throw fail(409, 'This post already has a draft waiting for approval.', 'WORK_TAKEN');
        return {
          patch: { status: 'Pending approval', owner_id: user.id, owner_name: user.name, lock_until: 0, draft_text: draft, reply_account: account || row.reply_account, rejection_reason: null, intent_url: null, handoff_at: null, handoff_by: null },
          records: [{ action: 'submitted', detail: { text: draft, account, ...(row.status === 'Replied' ? { followUp: true } : {}) } }],
        };
      }
      case 'reject': {
        adminOnly();
        if (row.status !== 'Pending approval') throw fail(409, 'This draft is no longer waiting for approval.');
        const reason = text(body.reason, 500) || 'Needs revision';
        return { patch: { status: 'Claimed', rejection_reason: reason, lock_until: now + CLAIM_MS }, records: [{ action: 'rejected', subject: owner(row), detail: { reason } }] };
      }
      // Sites the app cannot post to yet: an Admin approves, a person posts it there and adds the link.
      case 'approve': {
        adminOnly();
        if (row.platform === 'x') throw fail(400, 'Replies on X are posted from the app.');
        if (row.status !== 'Pending approval') throw fail(409, 'This draft is no longer waiting for approval.');
        if (mine(row)) throw fail(403, 'Approval rule: Approver cannot approve and publish their own draft.');
        if (!draft) throw fail(400, 'Write a reply first.');
        return {
          patch: { status: 'Claimed', approver_id: user.id, draft_text: draft, reply_account: account || row.reply_account, lock_until: 0, lane: 'Manual', handoff_at: new Date(now).toISOString(), handoff_by: user.id },
          records: [{ action: 'approved', subject: owner(row), detail: { text: draft, ...(draft !== (row.draft_text || '').trim() ? { edited: true } : {}) } }],
        };
      }
      case 'posted': {
        if (row.platform === 'x' || row.status !== 'Claimed' || !row.handoff_at) throw fail(409, 'This reply has not been approved yet.');
        if (!mine(row) && !admin) throw fail(403, `Only ${holder(row)} or an Admin can do this.`);
        const url = text(body.url, 1000);
        if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url)) throw fail(400, 'Add the full link to your reply, starting with https://');
        return {
          patch: { status: 'Replied', proof_url: url, lock_until: 0, handoff_at: null, done_at: new Date(now).toISOString() },
          records: [{ action: 'posted', subject: owner(row), detail: { text: row.draft_text, url, account: row.reply_account, approverId: row.approver_id === null ? null : Number(row.approver_id) } }],
        };
      }
      case 'remove':
        adminOnly();
        return { patch: { removed: 1 }, records: [{ action: 'removed', subject: owner(row), detail: { status: row.status } }] };
      case 'restore':
        adminOnly();
        if (!Number(row.removed)) return { patch: {} };
        return { patch: { removed: 0 }, records: [{ action: 'restored' }] };
      default:
        throw fail(400, 'Unknown action.');
    }
  };
}

export async function workAction(user, body, { ip = '', rootDir = process.cwd(), now } = {}) {
  const db = await getDb(rootDir);
  const post = await withLabel(db, describePost(body?.post));
  if (body.action === 'open') {
    await recordOnce(db, { user, ip, action: 'opened', post, now: now ?? Date.now() });
    return null;
  }
  // Check the name before a row is created for it.
  if (!['add', 'claim', 'release', 'draft', 'submit', 'reject', 'approve', 'posted', 'remove', 'restore'].includes(body.action)) throw fail(400, 'Unknown action.');
  return change(post, { user, ip, now, rootDir }, decideAction(body.action, body, user));
}

/** Free the claims that ran out. */
export async function freeExpired(rootDir = process.cwd(), now = Date.now()) {
  const db = await getDb(rootDir);
  const lapsed = await db.all("SELECT * FROM engine_work WHERE status = 'Claimed' AND lock_until > 0 AND lock_until <= ? LIMIT 50", now);
  for (const row of lapsed) await change(rowPost(row), { now, rootDir, silent: true }, () => ({ patch: {} }));
}

/** Everything the browser has not seen yet. */
export async function listWork(since = 0, rootDir = process.cwd(), now = Date.now()) {
  await freeExpired(rootDir, now);
  const db = await getDb(rootDir);
  const rows = Number(since) > 0
    ? await db.all('SELECT * FROM engine_work WHERE rev > ? ORDER BY rev DESC LIMIT 500', Number(since))
    : await db.all("SELECT * FROM engine_work WHERE rev > ? OR removed = 1 OR status IN ('Claimed', 'Pending approval') ORDER BY rev DESC LIMIT 500", now - RECENT_MS);
  return rows.map(toWork);
}

/** X ids an Admin took out of the feed, so the engine does not bring them back. */
export async function removedIds(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  return new Set((await db.all('SELECT x_post_id FROM engine_work WHERE removed = 1 AND x_post_id IS NOT NULL')).map((r) => r.x_post_id));
}

// ---------------------------------------------------------------- posting to X

/** Reserve the post before anything is sent to X. Throws when it was already answered or is being sent. */
export async function beginPosting(user, { post: input, inReplyToTweetId, text: finalText }, { ip = '', rootDir = process.cwd(), now } = {}) {
  const db = await getDb(rootDir);
  const post = await withLabel(db, describePost(input || { xPostId: inReplyToTweetId }));
  if (inReplyToTweetId && post.xPostId !== String(inReplyToTweetId)) throw fail(400, 'The reply does not belong to this post.');
  if (post.platform !== 'x') throw fail(400, 'Only replies to posts on X can be posted from here.');
  let before;
  await change(post, { user, ip, now, rootDir }, (row, at) => {
    if (Number(row.removed)) throw fail(409, 'This post was removed from the feed.', 'WORK_REMOVED');
    if (Number(row.posting_until) > at) throw fail(409, 'This reply is already being posted.', 'WORK_BUSY');
    if (row.status === 'Replied') throw fail(409, 'This post has already been replied to.', 'WORK_DONE');
    if (owner(row) && owner(row).id === Number(user.id)) throw fail(403, 'Approval rule: Approver cannot approve and publish their own draft.');
    before = row;
    return { patch: { posting_until: at + POSTING_MS } };
  });
  const edited = Boolean(before.draft_text) && before.draft_text.trim() !== String(finalText || '').trim();
  const ctx = { user, ip, now, rootDir };
  const shared = { approver_id: user.id, draft_text: text(finalText, 4000), posting_until: 0, lock_until: 0 };
  const subject = owner(before) || { id: user.id, name: user.name };
  return {
    posted: (result) => change(post, ctx, (row, at) => ({
      patch: { ...shared, status: 'Replied', reply_account: `@${result.username}`, proof_url: result.tweetUrl, lane: 'API', done_at: new Date(at).toISOString(), intent_url: null, handoff_at: null },
      records: [{ action: 'posted', subject, detail: { text: shared.draft_text, url: result.tweetUrl, account: `@${result.username}`, ...(edited ? { edited } : {}) } }],
    })),
    handedOff: (intentUrl, account) => change(post, ctx, (row, at) => ({
      patch: { ...shared, status: 'Claimed', owner_id: subject.id, owner_name: subject.name, intent_url: intentUrl, handoff_at: new Date(at).toISOString(), handoff_by: user.id, lane: 'X hand-off', reply_account: account || row.reply_account },
      records: [{ action: 'handoff_opened', subject, detail: { text: shared.draft_text, ...(edited ? { edited } : {}) } }],
    })),
    failed: (message) => change(post, ctx, () => ({ patch: { posting_until: 0 }, records: [{ action: 'post_failed', subject, detail: { error: text(message, 300) } }] })),
  };
}

/** A reply opened in X was found live there: credit the writer, and record who had opened it. */
export async function confirmHandoffs(results, account, { rootDir = process.cwd(), now } = {}) {
  const db = await getDb(rootDir);
  for (const r of results) {
    const row = await db.get("SELECT * FROM engine_work WHERE x_post_id = ? AND handoff_at IS NOT NULL AND status <> 'Replied'", String(r.xPostId || ''));
    if (!row) continue;
    await change(rowPost(row), { now, rootDir, silent: true }, (current, at) => (current.status === 'Replied' || !current.handoff_at ? { patch: {} } : {
      patch: { status: 'Replied', proof_url: r.url, reply_account: `@${account}`, lock_until: 0, intent_url: null, handoff_at: null, done_at: new Date(at).toISOString() },
      records: [{ action: 'reply_verified', subject: owner(current), detail: { text: current.draft_text, url: r.url, account: `@${account}`, openedBy: current.handoff_by === null ? null : Number(current.handoff_by) } }],
    }));
  }
}
