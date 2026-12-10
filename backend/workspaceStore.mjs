import fs from 'node:fs';
import path from 'node:path';
import {
  encryptJson,
  isSupabaseReady,
  resetSupabaseReadyCache,
  sbRequest,
} from './supabase.mjs';

export async function getWorkspaceState(rootDir = process.cwd()) {
  const ready = await isSupabaseReady(rootDir);
  if (!ready) {
    return { storage: 'local', hydrated: false };
  }

  const [postRows, wlRows, fetchRows, auditRows, kvRows] = await Promise.all([
    sbRequest('echo_posts?select=payload&order=updated_at.desc&limit=250', { rootDir }),
    sbRequest('echo_watchlist?select=*&order=name.asc', { rootDir }),
    sbRequest('echo_fetch_logs?select=*&order=created_at.desc&limit=50', { rootDir }),
    sbRequest('echo_audit_logs?select=*&order=created_at.desc&limit=100', { rootDir }),
    sbRequest('echo_kv_state?select=key,value', { rootDir }),
  ]);

  const kvMap = Object.fromEntries((kvRows || []).map((r) => [r.key, r.value]));

  return {
    storage: 'supabase',
    hydrated: (postRows?.length || 0) > 0 || (wlRows?.length || 0) > 0,
    posts: (postRows || []).map((r) => r.payload),
    watchlist: (wlRows || []).map((w) => ({
      id: w.id,
      name: w.name,
      handle: w.handle,
      category: w.category,
      followers: w.followers,
      lastChecked: w.last_checked,
      postsToday: w.posts_today,
      enabled: w.enabled,
    })),
    fetchLogs: (fetchRows || []).map((f) => ({
      id: f.id,
      time: f.time,
      trigger: f.trigger,
      topic: f.topic,
      mode: f.mode,
      fetchedCount: f.fetched_count,
      addedCount: f.added_count,
      creditsUsedUsd: Number(f.credits_used_usd || 0),
      durationMs: f.duration_ms,
    })),
    auditEvents: (auditRows || []).map((a) => ({
      id: a.id,
      who: a.who,
      role: a.role,
      action: a.action,
      target: a.target,
      account: a.account,
      ip: a.ip,
      time: a.time,
    })),
    adminSettings: kvMap.admin_settings || null,
    thresholds: kvMap.thresholds || null,
    cursors: kvMap.sync_cursors || null,
  };
}

export async function syncWorkspaceState(body, rootDir = process.cwd(), actor = null) {
  const ready = await isSupabaseReady(rootDir);
  if (!ready) {
    return { storage: 'local', synced: false };
  }

  const isAdmin = actor?.role === 'Admin';
  const tasks = [];

  if (Array.isArray(body.posts) && body.posts.length > 0) {
    const seenUrls = new Set();
    const postPayload = [];
    for (const p of body.posts.slice(0, 250)) {
      if (!isAdmin && actor) {
        if (p.ownerId !== actor.id || !['Claimed', 'Pending approval'].includes(p.status)) {
          continue;
        }
      }
      const urlKey = String(p.tweetUrl || '').toLowerCase();
      if (!urlKey || seenUrls.has(urlKey)) continue;
      seenUrls.add(urlKey);
      postPayload.push({
        id: p.id,
        tweet_url: p.tweetUrl,
        x_post_id: p.xPostId || null,
        status: p.status || 'New',
        source: p.source || 'Keyword Search',
        owner_id: p.ownerId ?? null,
        payload: p,
        updated_at: new Date().toISOString(),
      });
    }
    if (postPayload.length > 0) {
      for (let i = 0; i < postPayload.length; i += 25) {
        const chunk = postPayload.slice(i, i + 25);
        tasks.push(
          sbRequest('echo_posts?on_conflict=tweet_url', {
            method: 'POST',
            prefer: 'resolution=merge-duplicates',
            body: chunk,
            rootDir,
          })
        );
      }
    }
  }

  if (isAdmin && Array.isArray(body.watchlist) && body.watchlist.length > 0) {
    const wlPayload = body.watchlist.map((w) => ({
      id: w.id,
      handle: w.handle,
      name: w.name,
      category: w.category,
      followers: w.followers || '100K',
      last_checked: w.lastChecked || 'Just now',
      posts_today: w.postsToday || 0,
      enabled: w.enabled !== false,
    }));
    tasks.push(
      sbRequest('echo_watchlist?on_conflict=handle', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates',
        body: wlPayload,
        rootDir,
      })
    );
  }

  if (Array.isArray(body.fetchLogs) && body.fetchLogs.length > 0) {
    const logPayload = body.fetchLogs.slice(0, 50).map((f) => ({
      id: f.id,
      time: f.time,
      trigger: f.trigger,
      topic: f.topic,
      mode: f.mode,
      fetched_count: f.fetchedCount || 0,
      added_count: f.addedCount || 0,
      credits_used_usd: f.creditsUsedUsd || 0,
      duration_ms: f.durationMs || 0,
    }));
    tasks.push(
      sbRequest('echo_fetch_logs?on_conflict=id', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates',
        body: logPayload,
        rootDir,
      })
    );
  }

  if (Array.isArray(body.auditEvents) && body.auditEvents.length > 0) {
    const auditPayload = body.auditEvents.slice(0, 100).map((a) => ({
      id: a.id,
      who: a.who,
      role: a.role,
      action: a.action,
      target: a.target,
      account: a.account || '@company_official',
      ip: a.ip || '127.0.0.1',
      time: a.time,
    }));
    tasks.push(
      sbRequest('echo_audit_logs?on_conflict=id', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates',
        body: auditPayload,
        rootDir,
      })
    );
  }

  const kvEntries = [];
  if (isAdmin && body.adminSettings) {
    kvEntries.push({
      key: 'admin_settings',
      value: body.adminSettings,
      updated_at: new Date().toISOString(),
    });
  }
  if (isAdmin && body.thresholds) {
    kvEntries.push({
      key: 'thresholds',
      value: body.thresholds,
      updated_at: new Date().toISOString(),
    });
  }
  if (isAdmin && body.cursors) {
    // Browser sync must not erase the server's per-query X cursors or slot guard.
    const rows = await sbRequest('echo_kv_state?key=eq.sync_cursors&select=value', { rootDir });
    const existing = rows?.[0]?.value || {};
    kvEntries.push({
      key: 'sync_cursors',
      value: { ...existing, ...body.cursors, keywordCursors: existing.keywordCursors || {},
        lastUtcSlot: existing.lastUtcSlot, lastFetchedAtMs: existing.lastFetchedAtMs },
      updated_at: new Date().toISOString(),
    });
  }
  if (kvEntries.length > 0) {
    tasks.push(
      sbRequest('echo_kv_state?on_conflict=key', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates',
        body: kvEntries,
        rootDir,
      })
    );
  }

  await Promise.all(tasks);
  return { storage: 'supabase', synced: true };
}

export async function migrateLocalFilesToSupabase(rootDir = process.cwd()) {
  resetSupabaseReadyCache();
  const ready = await isSupabaseReady(rootDir);
  if (!ready) {
    const err = new Error(
      'Supabase tables are not created yet. Run backend/supabase_schema.sql in Supabase SQL Editor first.'
    );
    err.status = 400;
    throw err;
  }

  const summary = { membersMigrated: 0, xAccountsMigrated: 0 };

  // 1. Migrate backend/auth-db.json
  const authPath = path.join(rootDir, 'backend', 'auth-db.json');
  if (fs.existsSync(authPath)) {
    const authDb = JSON.parse(fs.readFileSync(authPath, 'utf8'));
    const users = Array.isArray(authDb?.users) ? authDb.users : [];
    if (users.length > 0) {
      const payload = users.map((u) => ({
        id: u.id,
        name: u.name,
        email: String(u.email).toLowerCase(),
        role: u.role || 'Member',
        role_title: u.roleTitle || 'Team Member',
        department: u.department || 'Operations',
        avatar_color: u.avatarColor || '#14161a',
        initials: u.initials || 'TM',
        two_factor_enabled: Boolean(u.twoFactorEnabled),
        google_linked: Boolean(u.googleLinked),
        active: u.active !== false,
        password_hash: u.passwordHash,
      }));
      await sbRequest('echo_members?on_conflict=email', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates',
        body: payload,
        rootDir,
      });
      summary.membersMigrated = payload.length;
    }
  }

  // 2. Migrate backend/x-accounts.json (encrypted at rest)
  const xAccPath = path.join(rootDir, 'backend', 'x-accounts.json');
  if (fs.existsSync(xAccPath)) {
    const xDb = JSON.parse(fs.readFileSync(xAccPath, 'utf8'));
    const accounts = Array.isArray(xDb?.accounts) ? xDb.accounts : [];
    if (accounts.length > 0) {
      const payload = accounts.map((a) => ({
        username: a.username,
        name: a.name || a.username,
        label: a.label || 'Company Account',
        auth_type: a.authType || 'oauth2',
        encrypted_tokens: encryptJson(
          {
            accessToken: a.accessToken,
            refreshToken: a.refreshToken || '',
            accessTokenSecret: a.accessTokenSecret || '',
          },
          rootDir
        ),
        connected_at: a.connectedAt || new Date().toISOString(),
      }));
      await sbRequest('echo_x_accounts?on_conflict=username', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates',
        body: payload,
        rootDir,
      });
      summary.xAccountsMigrated = payload.length;
    }
  }

  return { ok: true, ...summary };
}
