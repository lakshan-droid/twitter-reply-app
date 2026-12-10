import React, { useState } from 'react';
import { ArrowRight, Lock, Mail, User } from 'lucide-react';
import { TeamMember } from '../types';
import { loginWithEmail, signupMember } from '../utils/authClient';

interface AuthScreenProps {
  needsSetup?: boolean;
  onLogin: (payload: { user: TeamMember; members: TeamMember[] }) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ needsSetup = false, onLogin }) => {
  const [mode, setMode] = useState<'login' | 'signup'>(needsSetup ? 'signup' : 'login');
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
          {needsSetup
            ? 'Set up Primary Admin'
            : mode === 'login'
            ? 'Sign in to Echo'
            : 'Create team account'}
        </h1>
        <p style={{ margin: '0 0 18px', fontSize: 13, color: 'var(--muted)' }}>
          {needsSetup
            ? 'First-time setup: create the initial Admin account with your own password (8+ characters).'
            : mode === 'login'
            ? 'Enter your work email and password to access your team workspace.'
            : 'Register an invited team account (8+ character password).'}
        </p>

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
              placeholder="name@company.io"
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
        </div>
      </div>
    </div>
  );
};
