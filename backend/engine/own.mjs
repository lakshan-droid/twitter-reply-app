// New posts written by the team (not replies): draft, approval, then sent from the chosen account,
// straight to X or through Zernio to the other sites. One entry per account, so each is approved on its own.
//
// Every change is saved only if nobody changed the post in the meantime (`rev`), together with its
// activity record. A post that went live also becomes an entry in the Team Feed.
import crypto from 'node:crypto';
import { recordActivity } from './activity.mjs';
import { getDb, parseJson } from './db.mjs';
import { referenceFor } from './reference.mjs';
import { FORMATS } from './style.mjs';
import { createSitePost, findSite, readSitePost, siteProblem, SITES } from './zernio.mjs';

const POSTING_MS = 90_000;
const MAX = 280;
const DAY = 86_400_000;
/** While an Admin waits after pressing Approve: how often to ask, and how many times. */
export const WAIT = { ms: 1500, times: 12 };
const fail = (status, message) => Object.assign(new Error(message), { status });

/** Length the way X counts it: a link is 23, an emoji 2, and so is a letter outside the Latin-like scripts. Same as postLength() in the app. */
export function postLength(text) {
  let n = 0;
  const rest = String(text).normalize('NFC').replace(/https?:\/\/\S+/gi, () => { n += 23; return ''; });
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(rest)) {
    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment)) n += 2;
    else for (const ch of segment) { const c = ch.codePointAt(0); n += c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247) ? 1 : 2; }
  }
  return n;
}

const extraOf = (r) => parseJson(r.extra, {}) || {};
const siteName = (platform) => SITES[platform]?.name || 'X';
const toOwn = (r) => ({
  id: r.id, text: r.body, account: r.account, status: r.status, reason: r.reason, authorId: Number(r.author_id), authorName: r.author_name,
  platform: r.platform || 'x', accountId: r.account_id || null, media: extraOf(r).media || [], title: extraOf(r).title || '', from: extraOf(r).from || null, at: new Date(Number(r.updated_ms)).toISOString(),
});
const named = (r) => ({ key: r.id, platform: r.platform || 'x', label: `New post on ${siteName(r.platform)}`, url: r.url || null });
const authorOf = (r) => ({ id: Number(r.author_id), name: r.author_name });

/** Why this cannot be sent there, or null. */
function problem(platform, text, extra = {}) {
  if (platform !== 'x') return siteProblem(platform, text, extra);
  if (extra.media?.length) return 'Pictures and videos cannot go to X from here yet. Remove them or leave X out.';
  if (!text) return 'Write the post first.';
  return postLength(text) > MAX ? `This is too long for X. Keep it under ${MAX} characters.` : null;
}
function readExtra(body) {
  const media = (Array.isArray(body.media) ? body.media : []).slice(0, 40).map((m) => ({ type: m?.type === 'video' ? 'video' : 'image', url: String(m?.url || ''), size: Number(m?.size) || 0, at: Number(m?.at) || 0 }));
  if (media.some((m) => !/^https:\/\/[^\s"'<>]+$/.test(m.url))) throw fail(400, 'One of the files could not be read. Add it again.');
  // The post this is our own version of, and what the AI first wrote, so the engine can compare later.
  const url = String(body.from?.url || '');
  const from = /^https?:\/\/[^\s"'<>]{1,500}$/i.test(url) ? { url, author: String(body.from.author || '').slice(0, 80), draft: String(body.from.draft || '').slice(0, 600),
    // idea: the idea in today's plan it started from, when the draft was replaced on the way.
    ...(body.from.borrowed ? { borrowed: String(body.from.borrowed).slice(0, 160) } : {}), ...(Object.hasOwn(FORMATS, String(body.from.format)) ? { format: body.from.format } : {}), ...(body.from.concept ? { concept: String(body.from.concept).slice(0, 900) } : {}), ...(body.from.idea ? { idea: String(body.from.idea).slice(0, 600) } : {}) } : null;
  return { media, title: String(body.title || '').trim().slice(0, 100), ...(from ? { from } : {}) };
}
/** The accounts chosen for this post, as they are really connected. */
async function readTargets(body, rootDir) {
  const wanted = Array.isArray(body.targets) && body.targets.length ? body.targets : [{ account: body.account }];
  if (wanted.length > 20) throw fail(400, 'Choose up to 20 accounts.');
  const targets = [];
  for (const w of wanted) {
    if (!w?.accountId) { targets.push({ platform: 'x', account: String(w?.account || '').trim().slice(0, 80) || null, account_id: null }); continue; }
    const site = await findSite(rootDir, String(w.accountId));
    targets.push({ platform: site.platform, account: site.name, account_id: site.id });
  }
  return targets;
}

/** Everyone sees what waits for approval. A draft is only for the person writing it. */
export async function listOwn(user, rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  return (await db.all("SELECT * FROM engine_own_posts WHERE deleted = 0 AND (status IN ('pending', 'sending') OR (status = 'draft' AND author_id = ?)) ORDER BY updated_ms DESC LIMIT 200", user.id)).map(toOwn);
}

/** `decide` returns the columns to change and the record to keep; it runs again if someone else was faster. */
async function change(id, { user, ip = '', rootDir, now }, decide) {
  const db = await getDb(rootDir);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const at = now ?? Date.now();
    const saved = await db.tx(async (t) => {
      const row = await t.get('SELECT * FROM engine_own_posts WHERE id = ? AND deleted = 0', String(id || ''));
      if (!row) throw fail(404, 'This post was deleted.');
      const plan = decide(row, at);
      if (!plan) return row;
      const { patch, record, also } = plan;
      const next = { ...patch, updated_ms: at };
      const cols = Object.keys(next);
      const res = await t.run(`UPDATE engine_own_posts SET ${cols.map((c) => `${c} = ?`).join(', ')}, rev = rev + 1 WHERE id = ? AND rev = ?`, ...cols.map((c) => next[c]), row.id, row.rev);
      if (!Number(res.changes)) return null;
      const after = { ...row, ...next };
      if (record) await recordActivity(t, { user, ip, post: named(after), now: at, ...record });
      if (also) await also(t, after, at);
      return after;
    });
    if (saved) return saved;
  }
  throw fail(409, 'Someone else is changing this post right now. Please try again.');
}

export async function ownAction(user, body, { ip = '', rootDir = process.cwd(), now } = {}) {
  const { action, id } = body;
  const ctx = { user, ip, rootDir, now };
  const mine = (row) => Number(row.author_id) === Number(user.id);
  const notSending = (row, at) => { if (Number(row.posting_until) > at) throw fail(409, 'This post is being sent to X right now.'); };

  if (action === 'save' || action === 'submit') {
    const submit = action === 'submit';
    const text = String(body.text ?? '').trim();
    const extra = readExtra(body);
    if (!text && !extra.media.length) throw fail(400, 'Write the post first.');
    if (text.length > 10_000) throw fail(400, 'This is too long.');
    const targets = await readTargets(body, rootDir);
    // The proof is read here, never taken from the browser.
    const ref = extra.from && await referenceFor(extra.from.url, rootDir);
    if (ref) extra.from.ref = ref;
    if (submit) for (const t of targets) { const why = problem(t.platform, text, extra); if (why) throw fail(400, why); }
    const status = submit ? 'pending' : 'draft';
    const record = (t) => (submit ? { action: 'submitted', detail: { text, account: t.account } } : null);
    const make = async (t, target, at) => {
      // The key of a Team Feed entry, which is what it becomes once it is live.
      const row = { id: `note:own-${crypto.randomUUID()}`, body: text, status, reason: null, author_id: user.id, author_name: user.name, updated_ms: at, extra: JSON.stringify(extra), ...target };
      const cols = Object.keys(row);
      await t.run(`INSERT INTO engine_own_posts (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => row[c]));
      if (submit) await recordActivity(t, { user, ip, post: named(row), now: at, ...record(target) });
      return row;
    };
    if (id) {
      return toOwn(await change(id, ctx, (row) => {
        if (!mine(row)) throw fail(403, 'Only the person who wrote this can change it.');
        if (row.status !== 'draft') throw fail(409, 'This post was already sent for approval.');
        return {
          patch: { body: text, status, extra: JSON.stringify(extra), ...targets[0], ...(submit ? { reason: null } : {}) }, record: record(targets[0]),
          also: async (t, after, at) => { for (const target of targets.slice(1)) await make(t, target, at); },
        };
      }));
    }
    const db = await getDb(rootDir);
    const at = now ?? Date.now();
    return db.tx(async (t) => {
      const rows = [];
      for (const target of targets) rows.push(await make(t, target, at));
      return toOwn(rows[0]);
    });
  }
  if (action === 'withdraw') {
    return toOwn(await change(id, ctx, (row, at) => {
      if (!mine(row)) throw fail(403, 'Only the person who wrote this can take it back.');
      if (row.status !== 'pending') throw fail(409, 'This post is no longer waiting for approval.');
      notSending(row, at);
      return { patch: { status: 'draft' }, record: { action: 'post_withdrawn', detail: { text: row.body } } };
    }));
  }
  if (action === 'back') {
    if (user.role !== 'Admin') throw fail(403, 'Only Admins can do this.');
    return toOwn(await change(id, ctx, (row, at) => {
      if (row.status !== 'pending') throw fail(409, 'This post is no longer waiting for approval.');
      notSending(row, at);
      const reason = String(body.reason || '').trim().slice(0, 500) || 'Needs changes';
      return { patch: { status: 'draft', reason }, record: { action: 'rejected', subject: authorOf(row), detail: { reason, text: row.body } } };
    }));
  }
  if (action === 'delete') {
    await change(id, ctx, (row) => {
      if (!mine(row)) throw fail(403, 'Only the person who wrote this can delete it.');
      if (row.status !== 'draft') throw fail(409, 'Take this post back before deleting it.');
      return { patch: { deleted: 1 }, record: { action: 'draft_deleted', detail: { text: row.body } } };
    });
    return null;
  }
  throw fail(400, 'Unknown action.');
}

/** Approval rules, the same on every site. */
function mayApprove(row, user, at) {
  if (row.status === 'posted') throw fail(409, 'This post is already live.');
  if (row.status === 'sending' || (row.status === 'pending' && Number(row.posting_until) > at)) throw fail(409, 'This post is already being sent.');
  if (row.status !== 'pending') throw fail(409, 'This post is no longer waiting for approval.');
  if (Number(row.author_id) === Number(user.id)) throw fail(403, 'Approval rule: another Admin has to approve your own post.');
}
/** The Team Feed entry of a post that went live. */
const feedEntry = (t, row, text, url, at) => t.run("INSERT INTO engine_notes (thread_key, kind, body, link, platform, user_id, user_name, at_ms) VALUES (?, 'shared', ?, ?, ?, ?, ?, ?)", row.id, text, url, row.platform || 'x', Number(row.author_id), row.author_name, at);

/** Reserve the post before anything is sent, so two Admins can never send it twice. */
export async function beginOwnPost(user, { id, text: input, account: picked }, { ip = '', rootDir = process.cwd(), now } = {}) {
  if (user.role !== 'Admin') throw fail(403, 'Only Admins can do this.');
  const text = String(input ?? '').trim();
  const why = problem('x', text);
  if (why) throw fail(400, why);
  const ctx = { user, ip, rootDir, now };
  let before;
  await change(id, ctx, (row, at) => {
    if ((row.platform || 'x') !== 'x') throw fail(400, 'This post is not for X.');
    mayApprove(row, user, at);
    before = row;
    return { patch: { posting_until: at + POSTING_MS } };
  });
  const subject = authorOf(before);
  const edited = before.body !== text;
  return {
    text,
    account: String(picked || before.account || ''),
    posted: (result) => change(id, ctx, () => ({
      patch: { status: 'posted', body: text, account: `@${result.username}`, url: result.tweetUrl, approver_id: user.id, posting_until: 0, reason: null },
      record: { action: 'posted', subject, detail: { text, url: result.tweetUrl, account: `@${result.username}`, ...(edited ? { edited } : {}) } },
      also: (t, row, at) => feedEntry(t, row, text, result.tweetUrl, at),
    })),
    failed: (message) => change(id, ctx, () => ({ patch: { posting_until: 0 }, record: { action: 'post_failed', subject, detail: { error: String(message || '').slice(0, 300) } } })),
  };
}

// ---------------------------------------------------------------- the other sites
//
// Zernio sends in the background, so an approved post is 'sending' until the site answered. If this
// server stops or Zernio does not answer, checkSending() carries on with the same key, which can
// never create a second post.

/** An Admin approves a post for another site. Waits a moment for the result. */
export async function sendOwnPost(user, body, { ip = '', rootDir = process.cwd(), now } = {}) {
  if (user.role !== 'Admin') throw fail(403, 'Only Admins can do this.');
  const text = String(body.text ?? '').trim();
  const site = await findSite(rootDir, String(body.accountId || ''));
  if (!site.ready) throw fail(409, `Connect ${site.name} again first. Nothing was posted.`);
  let row = await change(body.id, { user, ip, rootDir, now }, (r, at) => {
    mayApprove(r, user, at);
    if (r.platform !== site.platform) throw fail(400, `This post is for ${siteName(r.platform)}.`);
    const extra = extraOf(r);
    const why = problem(r.platform, text, extra);
    if (why) throw fail(400, why);
    // Files that were never posted are deleted after 7 days.
    if ((extra.media || []).some((m) => m.at && at - m.at > 7 * DAY - 3_600_000)) throw fail(409, 'The picture or video is over a week old and was deleted. Send the post back so it can be added again.');
    if (r.platform === 'tiktok' && body.agreed !== true) throw fail(400, 'Confirm that you checked this post and agree to publish it on TikTok.');
    return {
      patch: {
        status: 'sending', body: text, account: site.name, account_id: site.id, approver_id: user.id, approver_name: user.name, reason: null, extra: JSON.stringify({ ...extra, edited: r.body !== text }),
        send_key: r.send_key || crypto.randomUUID(), sending_id: null, sending_ms: at, posting_until: at + POSTING_MS,
      },
    };
  });
  for (let i = 0; row.status === 'sending' && i < WAIT.times; i += 1) {
    if (i) await new Promise((r) => setTimeout(r, WAIT.ms));
    row = await advance(row, { ip, rootDir, now });
  }
  if (row.status === 'pending') throw fail(502, row.reason || 'The post could not be sent.');
  // Done waiting here: checkSending() may carry on in a few seconds.
  if (row.status === 'sending') await (await getDb(rootDir)).run("UPDATE engine_own_posts SET posting_until = ? WHERE id = ? AND status = 'sending' AND send_key = ?", (now ?? Date.now()) + 5_000, row.id, row.send_key);
  return toOwn(row);
}

/** One step: hand the post over, or ask how far it is. */
async function advance(row, { ip = '', rootDir, now }) {
  const at = now ?? Date.now();
  const old = at - Number(row.sending_ms) > 30 * 60_000;
  let result;
  let gone = false;
  try {
    result = row.sending_id ? await readSitePost(row.sending_id, row.account_id, rootDir)
      : await createSitePost({ platform: row.platform, accountId: row.account_id, text: row.body, ...extraOf(row), once: row.send_key }, rootDir);
  } catch (err) {
    if (row.sending_id) {
      if (err.status !== 404) return row;
      result = { failed: 'This post was deleted at Zernio before it went out.' };
    } else if (err.code === 'idempotency_key_reused') {
      // Only possible after a try whose answer was lost: that one did arrive.
      gone = true;
      result = { failed: `An earlier version may already be live on ${siteName(row.platform)}. Check the account, then take this post back.` };
    } else if (err.sure) result = { failed: err.message };
    else if (old) { gone = true; result = { failed: `It is not clear whether this went out. Check ${row.account} on ${siteName(row.platform)} before approving it again.` }; } else return row;
  }
  const ctx = { user: { id: Number(row.approver_id), name: row.approver_name, role: 'Admin' }, ip, rootDir, now };
  return change(row.id, ctx, (r) => {
    if (r.status !== 'sending' || r.send_key !== row.send_key) return null;
    if (result.done) {
      return {
        patch: { status: 'posted', url: result.url, sending_id: result.id, posting_until: 0 },
        record: { action: 'posted', subject: authorOf(r), detail: { text: r.body, url: result.url, account: r.account, approverId: Number(r.approver_id), ...(extraOf(r).edited ? { edited: true } : {}) } },
        also: (t, after, ms) => feedEntry(t, after, r.body, result.url, ms),
      };
    }
    if (result.failed) {
      return {
        // An unclear result keeps the key, so approving it again still cannot post it twice.
        patch: { status: 'pending', reason: result.failed, sending_id: null, posting_until: 0, ...(gone ? {} : { send_key: null }) },
        record: { action: 'post_failed', subject: authorOf(r), detail: { error: result.failed } },
      };
    }
    return result.id === r.sending_id ? null : { patch: { sending_id: result.id } };
  });
}

/** Posts still being sent, from the worker and from any open app. Each is asked about by one of them at a time. */
export async function checkSending(rootDir = process.cwd(), now = Date.now()) {
  const db = await getDb(rootDir);
  const rows = await db.all("SELECT * FROM engine_own_posts WHERE status = 'sending' AND deleted = 0 AND posting_until < ? ORDER BY posting_until LIMIT 5", now);
  let finished = 0;
  for (const row of rows) {
    const next = now + (now - Number(row.sending_ms) > 600_000 ? 300_000 : 10_000);
    const mine = await db.run('UPDATE engine_own_posts SET posting_until = ? WHERE id = ? AND posting_until = ?', next, row.id, row.posting_until);
    if (Number(mine.changes) && (await advance(row, { rootDir, now })).status !== 'sending') finished += 1;
  }
  return { finished };
}
