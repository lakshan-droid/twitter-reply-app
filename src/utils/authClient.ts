import { TeamMember, UserRole } from '../types';

export interface AuthResponse {
  authenticated: boolean;
  needsSetup?: boolean;
  user: TeamMember | null;
  members: TeamMember[];
}

export async function getSession(): Promise<AuthResponse> {
  const res = await fetch('/api/auth/me', { credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to check session');
  }
  return data as AuthResponse;
}

export async function loginWithEmail(params: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Invalid email or password');
  }
  return data as AuthResponse;
}

export async function signupMember(params: {
  name: string;
  email: string;
  password: string;
  roleTitle?: string;
}): Promise<AuthResponse> {
  const res = await fetch('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to create account');
  }
  return data as AuthResponse;
}

export async function startGoogleLogin(): Promise<{ authUrl: string }> {
  const res = await fetch('/api/auth/google/start', { credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.authUrl) {
    throw new Error(data?.error || 'Google Login is not configured.');
  }
  return data;
}

export async function logoutSession(): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
  });
}

export async function createTeamMember(params: {
  name: string;
  email: string;
  password: string;
  roleTitle: string;
  role: UserRole;
}): Promise<{ member: TeamMember; members: TeamMember[] }> {
  const res = await fetch('/api/members', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to add team member');
  }
  return data;
}

export async function updateTeamMember(
  id: number,
  patch: { role?: UserRole; active?: boolean; roleTitle?: string }
): Promise<{ member: TeamMember; members: TeamMember[] }> {
  const res = await fetch(`/api/members/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to update member');
  }
  return data;
}

export async function deleteTeamMember(id: number): Promise<{ members: TeamMember[] }> {
  const res = await fetch(`/api/members/${id}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to remove member');
  }
  return data;
}
