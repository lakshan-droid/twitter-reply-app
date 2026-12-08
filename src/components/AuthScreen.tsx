import React, { useState } from 'react';
import { ArrowRight, Lock, Mail, User } from 'lucide-react';
import { TeamMember } from '../types';
import { loginWithEmail, signupMember, startGoogleLogin } from '../utils/authClient';

interface AuthScreenProps {
  onLogin: (payload: { user: TeamMember; members: TeamMember[] }) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onLogin }) => {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Email and password are required.');
      return;
    }
    if (mode === 'signup' && !name.trim()) {
      setError('Full name is required.');
      return;
    }

    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await loginWithEmail({ email: email.trim(), password })
          : await signupMember({
              name: name.trim(),
              email: email.trim(),
              password,
              roleTitle: roleTitle.trim() || 'Team Member',
            });

      if (!res.user) {
        setError('Authentication failed.');
        return;
      }
      onLogin({ user: res.user, members: res.members });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'var(--bg)',
        display: 'grid',
        placeItems: 'center',
        padding: 20,
      }}
    >
      <div
        className="atlas-card page-transition"
        style={{
          width: '100%',
          maxWidth: 430,
          padding: '28px 30px',
          borderRadius: 24,
          boxShadow: 'var(--shadow-lg)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
          <img
            src="/echo-logo.jpg"
            alt="Echo logo"
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              objectFit: 'cover',
              boxShadow: '0 6px 14px rgba(255, 90, 38, 0.25)',
            }}
          />
          <div>
            <div style={{ fontWeight: 800, fontSize: 18, letterSpacing: '-0.3px' }}>Echo</div>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              Internal X Viral Reply Workspace
            </div>
          </div>
        </div>

        <h1 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 750, letterSpacing: '-0.4px' }}>
          {mode === 'login' ? 'Sign in to Echo' : 'Create team account'}
        </h1>
        <p style={{ margin: '0 0 18px', fontSize: 13, color: 'var(--muted)' }}>
          {mode === 'login'
            ? 'Enter your work email and password to access your team workspace.'
            : 'Register a real team member account.'}
        </p>

        <button
          type="button"
          className="btn"
          disabled={loading}
          onClick={async () => {
            setError('');
            try {
              const { authUrl } = await startGoogleLogin();
              window.location.href = authUrl;
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Google Login failed.');
            }
          }}
          style={{
            width: '100%',
            justifyContent: 'center',
            padding: '10px 14px',
            borderRadius: 12,
            marginBottom: 14,
            fontWeight: 650,
            gap: 9,
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.23 1.16-3.25 0-6-2.19-6.98-5.14H1.01v3.14C3.03 21.17 7.19 24 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.02 14.01c-.25-.73-.39-1.51-.39-2.31s.14-1.58.39-2.31V6.25H1.01C.37 7.53 0 8.98 0 10.5s.37 2.97 1.01 4.25l4.01-3.14Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.85c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.19 0 3.03 2.83 1.01 6.85l4.01 3.14C6 7.04 8.75 4.85 12 4.85Z"
            />
          </svg>
          Continue with Google
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <span style={{ flex: 1, height: 1, background: 'var(--line)' }} />
          <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>or with email</span>
          <span style={{ flex: 1, height: 1, background: 'var(--line)' }} />
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {mode === 'signup' && (
            <>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                  <User size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                  Full name
                </label>
                <input
                  className="reply-textarea"
                  style={{ minHeight: 40 }}
                  placeholder="Alex Morgan"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                  Role / Title
                </label>
                <input
                  className="reply-textarea"
                  style={{ minHeight: 40 }}
                  placeholder="Growth Lead"
                  value={roleTitle}
                  onChange={(e) => setRoleTitle(e.target.value)}
                />
              </div>
            </>
          )}

          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
              <Mail size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
              Work Email
            </label>
            <input
              type="email"
              className="reply-textarea"
              style={{ minHeight: 40 }}
              placeholder="lakshan@company.io"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
              <Lock size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
              Password
            </label>
            <input
              type="password"
              className="reply-textarea"
              style={{ minHeight: 40 }}
              placeholder="At least 6 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          {error && (
            <div style={{ fontSize: 12, color: 'var(--red)', fontWeight: 600 }}>{error}</div>
          )}

          <button
            type="submit"
            className="btn dark"
            disabled={loading}
            style={{
              width: '100%',
              justifyContent: 'center',
              padding: '10px 14px',
              borderRadius: 12,
              marginTop: 4,
            }}
          >
            {loading
              ? mode === 'login'
                ? 'Signing in...'
                : 'Creating account...'
              : mode === 'login'
              ? 'Sign in'
              : 'Create Account'}{' '}
            <ArrowRight size={14} />
          </button>
        </form>

        <div
          style={{
            marginTop: 16,
            paddingTop: 14,
            borderTop: '1px solid var(--line)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: 12,
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            className="atlas-link-btn"
            style={{ color: 'var(--coral)' }}
            onClick={() => {
              setError('');
              setMode((m) => (m === 'login' ? 'signup' : 'login'));
            }}
          >
            {mode === 'login' ? 'Need an account? Sign up' : 'Already have an account? Sign in'}
          </button>
          <span style={{ fontSize: 11, color: 'var(--muted)' }}>
            Default seed: <code>lakshan@company.io</code> / <code>echo1234</code>
          </span>
        </div>
      </div>
    </div>
  );
};
