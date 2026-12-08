import crypto from 'node:crypto';
import { loadEnvFile } from './xApi.mjs';

export function getSupabaseConfig(rootDir = process.cwd()) {
  const env = loadEnvFile(rootDir);
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = String(env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '');
  return {
    configured: Boolean(url && key),
    url,
    key,
    encryptionKey: env.TOKEN_ENCRYPTION_KEY || '',
  };
}

function deriveAesKey(secret) {
  return crypto.createHash('sha256').update(String(secret || 'echo-local-fallback')).digest();
}

export function encryptJson(obj, rootDir = process.cwd()) {
  const { encryptionKey, key } = getSupabaseConfig(rootDir);
  const aesKey = deriveAesKey(encryptionKey || key);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
  const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptJson(tokenStr, rootDir = process.cwd()) {
  const parts = String(tokenStr || '').split('.');
  if (parts.length !== 3) return null;
  const { encryptionKey, key } = getSupabaseConfig(rootDir);
  const aesKey = deriveAesKey(encryptionKey || key);
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    aesKey,
    Buffer.from(ivB64, 'base64url')
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString('utf8'));
}

export async function sbRequest(
  tablePath,
  { method = 'GET', body = undefined, prefer = '', rootDir = process.cwd() } = {}
) {
  const { configured, url, key } = getSupabaseConfig(rootDir);
  if (!configured) {
    throw new Error('Supabase is not configured in .env');
  }
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };
  if (prefer) {
    headers.Prefer = prefer;
  }
  const serializedBody =
    body !== undefined
      ? typeof JSON.stringify(body).toWellFormed === 'function'
        ? JSON.stringify(body).toWellFormed()
        : JSON.stringify(body)
      : undefined;
  const res = await fetch(`${url}/rest/v1/${tablePath}`, {
    method,
    headers,
    body: serializedBody,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const err = new Error(data?.message || data?.hint || `Supabase error (${res.status})`);
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }
  return data;
}

let cachedReady = null;
let cachedAt = 0;

export async function isSupabaseReady(rootDir = process.cwd()) {
  const { configured } = getSupabaseConfig(rootDir);
  if (!configured) return false;
  if (cachedReady === true && Date.now() - cachedAt < 30_000) return true;
  try {
    await sbRequest('echo_members?select=id&limit=1', { rootDir });
    cachedReady = true;
    cachedAt = Date.now();
    return true;
  } catch {
    cachedReady = false;
    cachedAt = Date.now();
    return false;
  }
}

export function resetSupabaseReadyCache() {
  cachedReady = null;
  cachedAt = 0;
}
