// LinkedIn, Instagram, TikTok and other sites, through zernio.com (ZERNIO_API_KEY): connect the
// company's accounts, upload pictures and videos, and send posts that an Admin approved.
//
// The company signs in on the site's own page, so no password reaches this app. A Bluesky app
// password is passed on once and never stored. X does not go through here (backend/xApi.mjs).
import crypto from 'node:crypto';
import { loadEnvFile } from '../xApi.mjs';
import { getDb, getState, setState } from './db.mjs';

const BASE = 'https://api.zernio.com/v2';
const MB = 1024 * 1024;
const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

/** What each site accepts. The same rules are in src/utils/sites.ts. `images`: most in one post. */
export const SITES = {
  linkedin: { name: 'LinkedIn', limit: 3000, images: 20, imageMb: 8, videoMb: 500 },
  instagram: { name: 'Instagram', limit: 2200, images: 20, imageMb: 8, videoMb: 300, media: true },
  facebook: { name: 'Facebook', limit: 10000, images: 10, imageMb: 4, videoMb: 500 },
  threads: { name: 'Threads', limit: 500, images: 20, imageMb: 8, videoMb: 500 },
  tiktok: { name: 'TikTok', limit: 2200, images: 35, imageMb: 8, videoMb: 500, media: true },
  youtube: { name: 'YouTube', limit: 5000, images: 0, imageMb: 0, videoMb: 500, media: true, title: true },
  bluesky: { name: 'Bluesky', limit: 300, images: 4, imageMb: 8, videoMb: 50 },
};
export const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'video/mp4': 'mp4', 'video/quicktime': 'mov' };

/** Bluesky counts what a reader sees as one character. The others count like the browser does. */
const lengthOn = (platform, text) => (platform === 'bluesky' ? [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)].length : text.length);

/** Why this cannot go to that site, or null. */
export function siteProblem(platform, text, { media = [], title = '' } = {}) {
  const site = SITES[platform];
  const over = lengthOn(platform, text) - site.limit;
  if (over > 0) return `This is ${over} characters too long for ${site.name}. The limit is ${site.limit}.`;
  if (!text && !media.length) return 'Write the post first.';
  const videos = media.filter((m) => m.type === 'video');
  const images = media.filter((m) => m.type === 'image');
  if (site.media && !media.length) return `${site.name} needs ${site.images ? 'a picture or a video' : 'a video'}.`;
  if (videos.length > 1 || (videos.length && images.length)) return 'Use either pictures or one video.';
  if (images.length > site.images) return site.images ? `${site.name} takes up to ${site.images} pictures.` : `${site.name} needs a video.`;
  if (images.some((m) => m.size > site.imageMb * MB)) return `${site.name} takes pictures up to ${site.imageMb} MB.`;
  if (videos.some((m) => m.size > site.videoMb * MB)) return `${site.name} takes videos up to ${site.videoMb} MB.`;
  if (site.title && !title) return `${site.name} needs a title.`;
  return null;
}

export const zernioKey = (rootDir) => loadEnvFile(rootDir).ZERNIO_API_KEY || '';

/** `sure` on an error: Zernio refused, so nothing was created. Otherwise it is unknown. */
async function zapi(rootDir, method, path, { body, raw, headers = {}, once, timeoutMs = 20_000 } = {}) {
  const key = zernioKey(rootDir);
  if (!key) throw fail(503, 'Zernio is not set up. Add ZERNIO_API_KEY to the environment variables first.', { sure: true });
  let res;
  let data;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(once ? { 'Idempotency-Key': once } : {}), ...headers },
      body: raw || (body ? JSON.stringify(body) : undefined),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  } catch {
    throw fail(502, 'Zernio did not answer. Please try again.');
  }
  if (res.ok) return data;
  const e = data?.error && typeof data.error === 'object' ? data.error : { message: data?.error };
  const sure = res.status >= 400 && res.status < 500 && res.status !== 408 && e.code !== 'idempotency_conflict';
  const said = String(e.message || '').slice(0, 300);
  const message = res.status === 401 ? 'Zernio did not accept ZERNIO_API_KEY. Check it in the environment variables.'
    : res.status === 402 ? `Zernio needs billing set up on your Zernio account first.${said ? ` ${said}` : ''}`
      : e.code === 'duplicate_content' ? 'The same post already went to this account in the last 24 hours.'
        : said || `Zernio answered with an error (${res.status}).`;
  // Its 401 is about our key, not about the person signed in here.
  throw fail(res.status === 401 || res.status >= 500 ? 502 : res.status, message, { code: e.code, sure });
}

// ---------------------------------------------------------------- accounts

const cache = new Map();
const REMOVED = 'zernio:removed';

/** Connected accounts, kept for 30 seconds. `ready` is false when someone has to sign in again. */
export async function siteAccounts(rootDir = process.cwd(), { fresh = false } = {}) {
  const key = zernioKey(rootDir);
  if (!key) return [];
  const kept = cache.get(key);
  if (!fresh && kept && Date.now() - kept.at < 30_000) return kept.accounts;
  const rows = [];
  let cursor = '';
  for (let page = 0; page < 5; page += 1) {
    const data = await zapi(rootDir, 'GET', `/accounts?limit=100&platforms=${Object.keys(SITES).join(',')}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    rows.push(...(data.data || []));
    cursor = data.pagination?.hasMore ? data.pagination.nextCursor : '';
    if (!cursor) break;
  }
  const removed = await getState(await getDb(rootDir), REMOVED, []);
  const accounts = rows
    // Zernio still lists a removed account for a while. One that was connected again is shown.
    .filter((a) => SITES[a.platform] && a.isEnabled !== false && (a.status === 'connected' || !removed.includes(a.id)))
    .map((a) => ({
      id: a.id, platform: a.platform, name: nameOf(a), url: /^https:\/\//.test(a.profileUrl || '') ? a.profileUrl : null,
      ready: a.status === 'connected' && a.isActive !== false && !a.needsReconnection,
    }));
  cache.set(key, { at: Date.now(), accounts });
  return accounts;
}
// A LinkedIn page or Facebook Page is known by its name, the others by their handle.
const nameOf = (a) => (['linkedin', 'facebook', 'youtube'].includes(a.platform) ? a.displayName || a.username : `@${String(a.username || a.displayName).replace(/^@/, '')}`) || a.id;

/** The account a post goes out from. Never falls back to another one. */
export async function findSite(rootDir, accountId) {
  const pick = async (fresh) => (await siteAccounts(rootDir, { fresh })).find((a) => a.id === accountId);
  const account = (await pick(false)) || (await pick(true));
  if (!account) throw fail(409, 'This account is not connected any more. Choose another one.');
  return account;
}

async function profileId(rootDir) {
  const { data = [] } = await zapi(rootDir, 'GET', '/profiles?limit=100');
  const found = data.find((p) => p.isDefault) || data[0];
  return found ? found.id : (await zapi(rootDir, 'POST', '/profiles', { body: { name: 'Echo' }, once: crypto.randomUUID() })).id;
}

/** Answers with the site's own sign-in page, or connects at once (Bluesky). */
export async function connectSite({ platform, handle, appPassword, accountId }, origin, rootDir = process.cwd()) {
  if (!SITES[platform]) throw fail(400, 'Choose a site.');
  const bluesky = platform === 'bluesky';
  const identifier = String(handle || '').trim().replace(/^@/, '');
  if (bluesky && (!identifier || !appPassword)) throw fail(400, 'Write the Bluesky handle and an app password.');
  const data = await zapi(rootDir, 'POST', '/connections', {
    body: {
      platform, profileId: await profileId(rootDir), ...(accountId ? { reconnectAccountId: String(accountId) } : {}),
      ...(bluesky ? { identifier, appPassword: String(appPassword).trim() } : { redirectUrl: `${origin}/`, hostedSelection: true, singleSelection: true }),
    },
  });
  cache.clear();
  if (data.status === 'failed') throw fail(400, data.error?.message || 'The account could not be connected.');
  if (data.status === 'connected') return { connected: true };
  if (!/^https:\/\//.test(data.authUrl || '')) throw fail(502, 'Zernio did not send a sign-in page.');
  return { authUrl: data.authUrl };
}

export async function removeSite(accountId, rootDir = process.cwd()) {
  const account = await findSite(rootDir, accountId);
  await zapi(rootDir, 'DELETE', `/accounts/${encodeURIComponent(accountId)}`, { once: crypto.randomUUID() });
  const db = await getDb(rootDir);
  await setState(db, REMOVED, [...(await getState(db, REMOVED, [])).filter((id) => id !== accountId), accountId].slice(-200));
  cache.clear();
  return account;
}

// ---------------------------------------------------------------- pictures and videos

const typeOf = (contentType) => {
  if (!TYPES[contentType]) throw fail(400, 'Use a JPG or PNG picture, or an MP4 or MOV video.');
  return contentType.startsWith('video/') ? 'video' : 'image';
};
const mediaItem = (type, url, size) => {
  if (!/^https:\/\//.test(url || '')) throw fail(502, 'The file could not be saved. Please try again.');
  return { type, url, size, at: Date.now() };
};

/** A small file goes through this server. */
export async function uploadSmall(bytes, contentType, rootDir = process.cwd()) {
  const type = typeOf(contentType);
  if (!bytes?.length) throw fail(400, 'This file is empty.');
  const data = await zapi(rootDir, 'POST', '/media/uploads', {
    raw: bytes, timeoutMs: 60_000, once: crypto.randomUUID(), headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': `upload.${TYPES[contentType]}` },
  });
  return mediaItem(type, data.url, bytes.length);
}
/** A large one goes from the browser straight to Zernio's storage, then `finishUpload`. */
export async function startUpload({ contentType, size }, rootDir = process.cwd()) {
  typeOf(contentType);
  if (!(Number(size) > 0) || Number(size) > 500 * MB) throw fail(400, 'Videos can be up to 500 MB.');
  const data = await zapi(rootDir, 'POST', '/media/uploads', { body: { filename: `upload.${TYPES[contentType]}`, contentType, size: Number(size) }, once: crypto.randomUUID() });
  return { id: data.id, uploadUrl: data.uploadUrl };
}
export async function finishUpload({ id, contentType, size }, rootDir = process.cwd()) {
  const data = await zapi(rootDir, 'POST', `/media/uploads/${encodeURIComponent(String(id || ''))}/complete`, { body: {} });
  return mediaItem(typeOf(contentType), data.url, Number(size) || 0);
}

// ---------------------------------------------------------------- posts

/** What happened to a post so far: { id } while it is being sent, plus `done` or `failed` at the end. */
function progress(post, accountId) {
  const leg = (post.platforms || []).find((p) => p.accountId === accountId) || post.platforms?.[0] || {};
  if (leg.status === 'published') return { id: post.id, done: true, url: /^https?:\/\//.test(leg.platformPostUrl || '') ? leg.platformPostUrl : null };
  if (leg.status === 'failed' || leg.status === 'cancelled') return { id: post.id, failed: String(leg.error?.message || leg.platformError?.message || 'The site refused this post.').slice(0, 300) };
  return { id: post.id };
}

/** `once` makes this safe to repeat: the same key never creates a second post. */
export async function createSitePost({ platform, accountId, text, media = [], title, once }, rootDir = process.cwd()) {
  const photos = platform === 'tiktok' && media[0]?.type === 'image';
  const options = {
    // An Admin saw the post and agreed to send it before this runs (own.mjs asks for it).
    tiktok: { privacyLevel: 'PUBLIC_TO_EVERYONE', contentPreviewConfirmed: true, expressConsentGiven: true, ...(photos ? { description: text } : {}) },
    youtube: { title, visibility: 'public', madeForKids: false },
  }[platform];
  const post = await zapi(rootDir, 'POST', '/posts', {
    once, timeoutMs: 30_000,
    body: {
      content: photos ? text.slice(0, 90) : text, publishNow: true,
      ...(media.length ? { mediaItems: media.map((m) => ({ type: m.type, url: m.url })) } : {}),
      platforms: [{ platform, accountId, ...(options ? { platformOptions: options } : {}) }],
    },
  });
  if (!post.id) throw fail(502, 'Zernio did not answer clearly.');
  return progress(post, accountId);
}

export async function readSitePost(id, accountId, rootDir = process.cwd()) {
  return progress(await zapi(rootDir, 'GET', `/posts/${encodeURIComponent(id)}`), accountId);
}
