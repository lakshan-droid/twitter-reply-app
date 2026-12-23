import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getRuntimeDataDir, isServerlessRuntime, loadEnvFile } from './xApi.mjs';

const AVATAR_COLORS = ['#14161a', '#ff5a26', '#0f766e', '#2563eb', '#7c3aed', '#db2777', '#d97706'];
const SESSION_COOKIE = 'echo_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const HARDCODED_ADMIN_EMAILS = new Set([
  'lakshan@company.io',
  'lakapple05@gmail.com',
]);

export function isHardcodedAdminEmail(email) {
  return HARDCODED_ADMIN_EMAILS.has(String(email || '').trim().toLowerCase());
}

function enforceHardcodedAdminAccess(db) {
  let changed = false;
  for (const user of db.users) {
    if (isHardcodedAdminEmail(user.email)) {
      if (user.role !== 'Admin') {
        user.role = 'Admin';
        changed = true;
      }
      if (user.active === false) {
        user.active = true;
        changed = true;
      }
    }
  }
  const hasPrimary = db.users.some((u) => String(u.email || '').toLowerCase() === 'lakshan@company.io');
  if (!hasPrimary) {
    const id = db.nextId++;
    db.users.unshift({
      id,
      name: 'Lakshan',
      roleTitle: 'Admin & Approver',
      role: 'Admin',
      department: 'Executive',
      email: 'lakshan@company.io',
      avatarColor: '#14161a',
      initials: 'LA',
      twoFactorEnabled: false,
      active: true,
      passwordHash: hashPassword('echo1234'),
      createdAt: new Date().toISOString(),
    });
    changed = true;
  }
  const hasGoogleAdmin = db.users.some((u) => String(u.email || '').toLowerCase() === 'lakapple05@gmail.com');
  if (!hasGoogleAdmin) {
    const id = db.nextId++;
    db.users.push({
      id,
      name: 'Lakshan',
      roleTitle: 'Admin & Approver',
      role: 'Admin',
      department: 'Executive',
      email: 'lakapple05@gmail.com',
      avatarColor: '#14161a',
      initials: 'LA',
      twoFactorEnabled: false,
      active: true,
      passwordHash: hashPassword('echo1234'),
      createdAt: new Date().toISOString(),
    });
    changed = true;
  }
  return changed;
}

function getDbPath(rootDir = process.cwd()) {
  return path.join(getRuntimeDataDir(rootDir), 'auth-db.json');
}

function getStableSessionSecret(rootDir = process.cwd()) {
  const env = loadEnvFile(rootDir);
  const seed =
    env.SESSION_SECRET ||
    env.SUPABASE_SECRET_KEY ||
    env.TOKEN_ENCRYPTION_KEY ||
    env.X_OAUTH_CLIENT_SECRET ||
    env.X_API_BEARER_TOKEN ||
    'xreply-vercel-session-fallback';
  return crypto.createHash('sha256').update(`xreply-session:${seed}`).digest('hex');
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  const parts = String(storedHash || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function makeInitials(name) {
  return (
    String(name || '')
      .trim()
      .split(/\s+/)
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'TM'
  );
}

function ensureAuthDb(rootDir = process.cwd()) {
  const dbPath = getDbPath(rootDir);
  if (fs.existsSync(dbPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
      if (parsed && Array.isArray(parsed.users) && parsed.sessionSecret) {
        let dirty = enforceHardcodedAdminAccess(parsed);
        if (isServerlessRuntime()) {
          const stable = getStableSessionSecret(rootDir);
          if (parsed.sessionSecret !== stable) {
            parsed.sessionSecret = stable;
            dirty = true;
          }
        }
        if (dirty) {
          fs.writeFileSync(dbPath, JSON.stringify(parsed, null, 2), 'utf8');
        }
        return parsed;
      }
    } catch {
      // fall through and re-seed if corrupted
    }
  }

  const defaultPasswordHash = hashPassword('echo1234');
  const seeded = {
    sessionSecret: isServerlessRuntime()
      ? getStableSessionSecret(rootDir)
      : crypto.randomBytes(32).toString('hex'),
    nextId: 6,
    users: [
      {
        id: 0,
        name: 'Lakshan',
        roleTitle: 'Admin & Approver',
        role: 'Admin',
        department: 'Executive',
        email: 'lakshan@company.io',
        avatarColor: '#14161a',
        initials: 'LA',
        twoFactorEnabled: false,
        active: true,
        passwordHash: defaultPasswordHash,
        createdAt: new Date().toISOString(),
      },
      {
        id: 5,
        name: 'Lakshan',
        roleTitle: 'Admin & Approver',
        role: 'Admin',
        department: 'Executive',
        email: 'lakapple05@gmail.com',
        avatarColor: '#14161a',
        initials: 'LA',
        twoFactorEnabled: false,
        active: true,
        passwordHash: defaultPasswordHash,
        createdAt: new Date().toISOString(),
      },
      {
        id: 1,
        name: 'Arun',
        roleTitle: 'Growth & X Lead',
        role: 'Member',
        department: 'Growth',
        email: 'arun@company.io',
        avatarColor: '#ff5a26',
        initials: 'AR',
        twoFactorEnabled: false,
        active: true,
        passwordHash: defaultPasswordHash,
        createdAt: new Date().toISOString(),
      },
      {
        id: 2,
        name: 'Saroj',
        roleTitle: 'AI Researcher',
        role: 'Member',
        department: 'Research',
        email: 'saroj@company.io',
        avatarColor: '#0f766e',
        initials: 'SA',
        twoFactorEnabled: false,
        active: true,
        passwordHash: defaultPasswordHash,
        createdAt: new Date().toISOString(),
      },
      {
        id: 3,
        name: 'Varun',
        roleTitle: 'Marketing Lead',
        role: 'Member',
        department: 'Marketing',
        email: 'varun@company.io',
        avatarColor: '#2563eb',
        initials: 'VA',
        twoFactorEnabled: false,
        active: true,
        passwordHash: defaultPasswordHash,
        createdAt: new Date().toISOString(),
      },
      {
        id: 4,
        name: 'Elon',
        roleTitle: 'Strategy Lead',
        role: 'Member',
        department: 'Strategy',
        email: 'elon@company.io',
        avatarColor: '#7c3aed',
        initials: 'EL',
        twoFactorEnabled: false,
        active: true,
        passwordHash: defaultPasswordHash,
        createdAt: new Date().toISOString(),
      },
    ],
  };

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.writeFileSync(dbPath, JSON.stringify(seeded, null, 2), 'utf8');
  return seeded;
}

function saveAuthDb(db, rootDir = process.cwd()) {
  const dbPath = getDbPath(rootDir);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.writeFileSync(dbPath, JSON.stringify(db, null, 2), 'utf8');
}

function sanitizeUser(u) {
  const { passwordHash: _ph, ...safe } = u;
  return safe;
}

function signSessionToken(userId, secret) {
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, exp: Date.now() + SESSION_TTL_MS })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token, secret) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.uid !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed.uid;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers?.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function getSessionUser(req, db) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  const uid = verifySessionToken(token, db.sessionSecret);
  if (uid === null) return null;
  const user = db.users.find((u) => u.id === uid && u.active !== false);
  return user || null;
}

const rateBuckets = new Map();

export function checkRateLimit(key, maxRequests = 60, windowMs = 60_000) {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: maxRequests - 1 };
  }
  if (entry.count >= maxRequests) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  entry.count += 1;
  return { allowed: true, remaining: maxRequests - entry.count };
}

export function getClientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || '127.0.0.1';
}

export function authenticateRequest(req, rootDir = process.cwd()) {
  const db = ensureAuthDb(rootDir);
  const user = getSessionUser(req, db);
  return user ? sanitizeUser(user) : null;
}

/** Sign-ins and team changes, for the Activity Manager. Loaded late: the engine imports this app's modules. */
async function track(req, rootDir, action, user, subject = null, detail = {}) {
  const { recordSafely } = await import('./engine/activity.mjs');
  await recordSafely({ user: { id: user.id, name: user.name, role: user.role }, kind: 'team', action, subject: subject && { id: subject.id, name: subject.name }, detail, ip: getClientIp(req) }, rootDir);
}

function sendJsonWithCookie(res, status, data, cookieValue = null) {
  const headers = {
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  };
  if (isServerlessRuntime()) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  if (cookieValue !== null) {
    headers['Set-Cookie'] = cookieValue;
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(data));
}

function makeSessionCookie(token) {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  const secureFlag = isServerlessRuntime() ? '; Secure' : '';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secureFlag}`;
}

const pendingGoogleStates = new Map();

function clearSessionCookie() {
  const secureFlag = isServerlessRuntime() ? '; Secure' : '';
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureFlag}`;
}

export async function handleAuthRequest(req, res, readJsonBody, rootDir = process.cwd()) {
  const url = new URL(req.url || '/', 'http://localhost');
  const pathname = url.pathname;

  if (!pathname.startsWith('/api/auth/') && !pathname.startsWith('/api/members')) {
    return false;
  }

  if (req.method === 'OPTIONS') {
    sendJsonWithCookie(res, 204, {});
    return true;
  }

  const db = ensureAuthDb(rootDir);

  if (pathname === '/api/auth/google/status' && req.method === 'GET') {
    const env = loadEnvFile(rootDir);
    sendJsonWithCookie(res, 200, {
      configured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    });
    return true;
  }

  if (pathname === '/api/auth/google/start' && req.method === 'GET') {
    const env = loadEnvFile(rootDir);
    const clientId = env.GOOGLE_CLIENT_ID;
    const clientSecret = env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      sendJsonWithCookie(res, 400, {
        error:
          'Google Login is not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env (Callback URI: http://localhost:5173/api/auth/google/callback).',
      });
      return true;
    }

    const host = req.headers?.host || 'localhost:5173';
    const callbackUrl = env.GOOGLE_CALLBACK_URL || `http://${host}/api/auth/google/callback`;
    const state = crypto.randomBytes(16).toString('hex');
    pendingGoogleStates.set(state, { callbackUrl, createdAt: Date.now() });

    for (const [k, v] of pendingGoogleStates.entries()) {
      if (Date.now() - v.createdAt > 10 * 60_000) pendingGoogleStates.delete(k);
    }

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callbackUrl,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });

    sendJsonWithCookie(res, 200, {
      authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    });
    return true;
  }

  if (pathname === '/api/auth/google/callback' && req.method === 'GET') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const errParam = url.searchParams.get('error');

    const redirectErr = (msg) => {
      res.writeHead(302, { Location: `/?google_error=${encodeURIComponent(msg)}` });
      res.end();
    };

    if (errParam || !code || !state) {
      redirectErr(errParam || 'Google sign-in was cancelled.');
      return true;
    }

    const entry = pendingGoogleStates.get(state);
    if (!entry) {
      redirectErr('Invalid or expired Google OAuth state. Please try again.');
      return true;
    }
    pendingGoogleStates.delete(state);

    try {
      const env = loadEnvFile(rootDir);
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID || '',
          client_secret: env.GOOGLE_CLIENT_SECRET || '',
          redirect_uri: entry.callbackUrl,
          grant_type: 'authorization_code',
        }).toString(),
      });
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenData.access_token) {
        redirectErr(tokenData?.error_description || 'Google token exchange failed.');
        return true;
      }

      const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const profile = await infoRes.json().catch(() => ({}));
      const email = String(profile?.email || '').trim().toLowerCase();
      if (!email || !profile?.email_verified) {
        redirectErr('Google account email is not verified.');
        return true;
      }

      let user = db.users.find((u) => u.email.toLowerCase() === email);
      const isLockedAdmin = isHardcodedAdminEmail(email);
      if (!user) {
        const id = db.nextId++;
        const name = String(profile.name || email.split('@')[0]).trim();
        user = {
          id,
          name,
          roleTitle: isLockedAdmin ? 'Admin & Approver' : 'Team Member',
          role: isLockedAdmin ? 'Admin' : 'Member',
          department: isLockedAdmin ? 'Executive' : 'Operations',
          email,
          avatarColor: AVATAR_COLORS[id % AVATAR_COLORS.length],
          initials: makeInitials(name),
          twoFactorEnabled: true,
          googleLinked: true,
          active: true,
          passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
          createdAt: new Date().toISOString(),
        };
        db.users.push(user);
        saveAuthDb(db, rootDir);
      } else if (isLockedAdmin) {
        if (user.role !== 'Admin' || user.active === false || !user.googleLinked) {
          user.role = 'Admin';
          user.active = true;
          user.googleLinked = true;
          saveAuthDb(db, rootDir);
        }
      } else if (user.active === false) {
        redirectErr('This account has been deactivated by an Admin.');
        return true;
      }

      await track(req, rootDir, 'signed_in', user, null, { method: 'Google' });
      const sessionToken = signSessionToken(user.id, db.sessionSecret);
      res.writeHead(302, {
        Location: '/',
        'Set-Cookie': makeSessionCookie(sessionToken),
      });
      res.end();
    } catch (err) {
      redirectErr(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
    return true;
  }

  if (pathname === '/api/auth/me' && req.method === 'GET') {
    const user = getSessionUser(req, db);
    if (!user) {
      sendJsonWithCookie(res, 200, { authenticated: false, user: null, members: [] });
      return true;
    }
    sendJsonWithCookie(res, 200, {
      authenticated: true,
      user: sanitizeUser(user),
      members: db.users.map(sanitizeUser),
    });
    return true;
  }

  if (pathname === '/api/auth/login' && req.method === 'POST') {
    const ip = getClientIp(req);
    const limit = checkRateLimit(`login:${ip}`, 10, 5 * 60_000);
    if (!limit.allowed) {
      sendJsonWithCookie(res, 429, {
        error: `Too many login attempts. Try again in ${limit.retryAfterSec}s.`,
      });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (!email || !password) {
        sendJsonWithCookie(res, 400, { error: 'Email and password are required.' });
        return true;
      }
      const user = db.users.find((u) => u.email.toLowerCase() === email);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        if (user) await track(req, rootDir, 'sign_in_failed', user);
        sendJsonWithCookie(res, 401, { error: 'Invalid email or password.' });
        return true;
      }
      if (user.active === false) {
        sendJsonWithCookie(res, 403, { error: 'This account has been deactivated by an Admin.' });
        return true;
      }
      await track(req, rootDir, 'signed_in', user);
      const token = signSessionToken(user.id, db.sessionSecret);
      sendJsonWithCookie(
        res,
        200,
        { authenticated: true, user: sanitizeUser(user), members: db.users.map(sanitizeUser) },
        makeSessionCookie(token)
      );
    } catch (err) {
      sendJsonWithCookie(res, 400, { error: err?.message || 'Login failed' });
    }
    return true;
  }

  if (pathname === '/api/auth/signup' && req.method === 'POST') {
    const ip = getClientIp(req);
    const limit = checkRateLimit(`signup:${ip}`, 5, 15 * 60_000);
    if (!limit.allowed) {
      sendJsonWithCookie(res, 429, {
        error: `Too many signup attempts. Try again in ${limit.retryAfterSec}s.`,
      });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const roleTitle = String(body.roleTitle || 'Team Member').trim();

      if (!name || !email || !email.includes('@')) {
        sendJsonWithCookie(res, 400, { error: 'Valid full name and email are required.' });
        return true;
      }
      if (password.length < 6) {
        sendJsonWithCookie(res, 400, { error: 'Password must be at least 6 characters.' });
        return true;
      }
      if (db.users.some((u) => u.email.toLowerCase() === email)) {
        sendJsonWithCookie(res, 409, { error: 'An account with this email already exists.' });
        return true;
      }

      const id = db.nextId++;
      const newUser = {
        id,
        name,
        roleTitle: roleTitle || 'Team Member',
        role: db.users.length === 0 || isHardcodedAdminEmail(email) ? 'Admin' : 'Member',
        department: String(body.department || 'Operations').trim(),
        email,
        avatarColor: AVATAR_COLORS[id % AVATAR_COLORS.length],
        initials: makeInitials(name),
        twoFactorEnabled: false,
        active: true,
        passwordHash: hashPassword(password),
        createdAt: new Date().toISOString(),
      };
      db.users.push(newUser);
      saveAuthDb(db, rootDir);

      await track(req, rootDir, 'signed_up', newUser);
      const token = signSessionToken(newUser.id, db.sessionSecret);
      sendJsonWithCookie(
        res,
        201,
        { authenticated: true, user: sanitizeUser(newUser), members: db.users.map(sanitizeUser) },
        makeSessionCookie(token)
      );
    } catch (err) {
      sendJsonWithCookie(res, 400, { error: err?.message || 'Signup failed' });
    }
    return true;
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    const leaving = getSessionUser(req, db);
    if (leaving) await track(req, rootDir, 'signed_out', leaving);
    sendJsonWithCookie(res, 200, { ok: true }, clearSessionCookie());
    return true;
  }

  // Protected member endpoints
  const sessionUser = getSessionUser(req, db);
  if (!sessionUser) {
    sendJsonWithCookie(res, 401, { error: 'Authentication required.' });
    return true;
  }

  if (pathname === '/api/members' && req.method === 'GET') {
    sendJsonWithCookie(res, 200, { members: db.users.map(sanitizeUser) });
    return true;
  }

  if (pathname === '/api/members' && req.method === 'POST') {
    if (sessionUser.role !== 'Admin') {
      sendJsonWithCookie(res, 403, { error: 'Only Admins can add team members.' });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const roleTitle = String(body.roleTitle || 'Team Member').trim();
      const role = ['Member', 'Approver', 'Admin'].includes(body.role) ? body.role : 'Member';

      if (!name || !email || !email.includes('@')) {
        sendJsonWithCookie(res, 400, { error: 'Valid name and email are required.' });
        return true;
      }
      if (password.length < 6) {
        sendJsonWithCookie(res, 400, { error: 'Initial password must be at least 6 characters.' });
        return true;
      }
      if (db.users.some((u) => u.email.toLowerCase() === email)) {
        sendJsonWithCookie(res, 409, { error: 'A member with this email already exists.' });
        return true;
      }

      const id = db.nextId++;
      const created = {
        id,
        name,
        roleTitle,
        role,
        department: String(body.department || 'Operations').trim(),
        email,
        avatarColor: AVATAR_COLORS[id % AVATAR_COLORS.length],
        initials: makeInitials(name),
        twoFactorEnabled: false,
        active: true,
        passwordHash: hashPassword(password),
        createdAt: new Date().toISOString(),
      };
      db.users.push(created);
      saveAuthDb(db, rootDir);
      await track(req, rootDir, 'member_added', sessionUser, created, { role });
      sendJsonWithCookie(res, 201, {
        member: sanitizeUser(created),
        members: db.users.map(sanitizeUser),
      });
    } catch (err) {
      sendJsonWithCookie(res, 400, { error: err?.message || 'Failed to add member' });
    }
    return true;
  }

  const memberMatch = pathname.match(/^\/api\/members\/(\d+)$/);
  if (memberMatch && req.method === 'PATCH') {
    if (sessionUser.role !== 'Admin') {
      sendJsonWithCookie(res, 403, { error: 'Only Admins can update team members.' });
      return true;
    }
    const targetId = Number(memberMatch[1]);
    const target = db.users.find((u) => u.id === targetId);
    if (!target) {
      sendJsonWithCookie(res, 404, { error: 'Member not found.' });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      if (isHardcodedAdminEmail(target.email)) {
        if ((body.role && body.role !== 'Admin') || body.active === false) {
          sendJsonWithCookie(res, 403, {
            error: 'Primary Admin (Lakshan) access is locked and cannot be demoted or deactivated.',
          });
          return true;
        }
      }
      const was = { role: target.role, active: target.active !== false };
      if (['Member', 'Approver', 'Admin'].includes(body.role)) {
        target.role = body.role;
      }
      if (typeof body.active === 'boolean') {
        target.active = body.active;
      }
      if (typeof body.roleTitle === 'string' && body.roleTitle.trim()) {
        target.roleTitle = body.roleTitle.trim();
      }
      saveAuthDb(db, rootDir);
      await track(req, rootDir, 'member_changed', sessionUser, target, {
        ...(was.role !== target.role ? { from: was.role, to: target.role } : {}),
        ...(was.active !== (target.active !== false) ? { active: target.active !== false } : {}),
      });
      sendJsonWithCookie(res, 200, {
        member: sanitizeUser(target),
        members: db.users.map(sanitizeUser),
      });
    } catch (err) {
      sendJsonWithCookie(res, 400, { error: err?.message || 'Failed to update member' });
    }
    return true;
  }

  if (memberMatch && req.method === 'DELETE') {
    if (sessionUser.role !== 'Admin') {
      sendJsonWithCookie(res, 403, { error: 'Only Admins can remove team members.' });
      return true;
    }
    const targetId = Number(memberMatch[1]);
    if (targetId === sessionUser.id) {
      sendJsonWithCookie(res, 400, { error: 'You cannot remove your own active Admin account.' });
      return true;
    }
    const idx = db.users.findIndex((u) => u.id === targetId);
    if (idx === -1) {
      sendJsonWithCookie(res, 404, { error: 'Member not found.' });
      return true;
    }
    if (isHardcodedAdminEmail(db.users[idx].email)) {
      sendJsonWithCookie(res, 403, {
        error: 'Primary Admin (Lakshan) account is locked and cannot be removed.',
      });
      return true;
    }
    const [gone] = db.users.splice(idx, 1);
    saveAuthDb(db, rootDir);
    await track(req, rootDir, 'member_removed', sessionUser, gone);
    sendJsonWithCookie(res, 200, { members: db.users.map(sanitizeUser) });
    return true;
  }

  return false;
}
