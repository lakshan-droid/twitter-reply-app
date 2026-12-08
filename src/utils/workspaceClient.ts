import {
  AdminSettings,
  AuditEvent,
  CategoryThreshold,
  FetchLogEntry,
  TweetPost,
  WatchlistAccount,
} from '../types';

export interface WorkspaceStateResponse {
  storage: 'supabase' | 'local';
  hydrated: boolean;
  posts?: TweetPost[];
  watchlist?: WatchlistAccount[];
  fetchLogs?: FetchLogEntry[];
  auditEvents?: AuditEvent[];
  adminSettings?: AdminSettings | null;
  thresholds?: CategoryThreshold[] | null;
  cursors?: {
    watchlistSinceId?: string;
    keywordSinceId?: string;
    apiReadsCount?: number;
    apiSpendUsd?: number;
  } | null;
}

export async function fetchWorkspaceState(): Promise<WorkspaceStateResponse> {
  const res = await fetch('/api/workspace/state', { credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to load workspace state');
  }
  return data as WorkspaceStateResponse;
}

export async function pushWorkspaceSync(payload: {
  posts?: TweetPost[];
  watchlist?: WatchlistAccount[];
  fetchLogs?: FetchLogEntry[];
  auditEvents?: AuditEvent[];
  adminSettings?: AdminSettings;
  thresholds?: CategoryThreshold[];
  cursors?: {
    watchlistSinceId?: string;
    keywordSinceId?: string;
    apiReadsCount?: number;
    apiSpendUsd?: number;
  };
}): Promise<{ storage: 'supabase' | 'local'; synced: boolean }> {
  const res = await fetch('/api/workspace/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to sync workspace state');
  }
  return data;
}

export async function runLocalToSupabaseMigration(): Promise<{
  ok: boolean;
  membersMigrated: number;
  xAccountsMigrated: number;
}> {
  const res = await fetch('/api/migrate/local-to-supabase', {
    method: 'POST',
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Migration failed');
  }
  return data;
}
