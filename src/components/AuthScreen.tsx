import React, { useState } from 'react';
import { ArrowRight, Lock, Mail, ShieldCheck } from 'lucide-react';
import { TEAM_MEMBERS } from '../data/mockData';

interface AuthScreenProps {
  onLogin: (actorId: number) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onLogin }) => {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('elena@company.io');
  const [password, setPassword] = useState('••••••••••••');
  const [name, setName] = useState('');
  const [twoFactorStep, setTwoFactorStep] = useState(false);
  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');

  const handleEmailSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password.trim()) {
      setError('Email and password are required.');
      return;
    }
    if (!twoFactorStep) {
      setTwoFactorStep(true);
      return;
    }
    if (otp.trim().length < 4) {
      setError('Enter any 4–6 digit 2FA code to continue (demo).');
      return;
    }
    const matchedIdx = TEAM_MEMBERS.findIndex(
      (m) => m.email.toLowerCase() === email.trim().toLowerCase()
    );
    onLogin(matchedIdx >= 0 ? matchedIdx : 0);
  };

  const handleGoogleLogin = () => {
    onLogin(0);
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
            style={{ width: 40, height: 40, borderRadius: 12, objectFit: 'cover', boxShadow: '0 6px 14px rgba(255, 90, 38, 0.25)' }}
          />
          <div>
            <div style={{ fontWeight: 800, fontSize: 18, letterSpacing: '-0.3px' }}>
              Echo
            </div>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              Internal X Viral Reply Workspace
            </div>
          </div>
        </div>

        <h1 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 750, letterSpacing: '-0.4px' }}>
          {twoFactorStep
            ? 'Two-factor verification'
            : mode === 'login'
            ? 'Sign in to Echo'
            : 'Create team account'}
        </h1>
        <p style={{ margin: '0 0 18px', fontSize: 13, color: 'var(--muted)' }}>
          {twoFactorStep
            ? 'Approvers and team members require 2FA before accessing company X workflows.'
            : 'Use your company Google account or work email to continue.'}
        </p>

        {!twoFactorStep && (
          <>
            <button
              type="button"
              className="btn"
              style={{
                width: '100%',
                justifyContent: 'center',
                padding: '10px 14px',
                borderRadius: 12,
                fontWeight: 650,
                marginBottom: 14,
              }}
              onClick={handleGoogleLogin}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5c-.3 1.5-1.1 2.8-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.8-5H1.2v3.1C3.2 21.4 7.3 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.2 14.3c-.2-.7-.4-1.5-.4-2.3s.1-1.6.4-2.3V6.6H1.2C.4 8.2 0 10.1 0 12s.4 3.8 1.2 5.4l4-3.1z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4C18 1.2 15.2 0 12 0 7.3 0 3.2 2.6 1.2 6.6l4 3.1c1-2.9 3.7-4.9 6.8-4.9z"
                />
              </svg>
              Continue with Google
            </button>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                margin: '12px 0',
                fontSize: 11.5,
                color: 'var(--muted)',
              }}
            >
              <span style={{ flex: 1, height: 1, background: 'var(--line)' }} />
              <span>or with email</span>
              <span style={{ flex: 1, height: 1, background: 'var(--line)' }} />
            </div>
          </>
        )}

        <form onSubmit={handleEmailSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {twoFactorStep ? (
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                6-digit authenticator code (enter any 4+ digits for demo)
              </label>
              <input
                autoFocus
                className="reply-textarea"
                style={{ minHeight: 40, letterSpacing: '0.2em', textAlign: 'center', fontWeight: 700 }}
                placeholder="123456"
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
              />
            </div>
          ) : (
            <>
              {mode === 'signup' && (
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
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
                  placeholder="••••••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
            </>
          )}

          {error && (
            <div style={{ fontSize: 12, color: 'var(--red)', fontWeight: 600 }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            className="btn dark"
            style={{ width: '100%', justifyContent: 'center', padding: '10px 14px', borderRadius: 12, marginTop: 4 }}
          >
            {twoFactorStep
              ? 'Verify & Enter Workspace'
              : mode === 'login'
              ? 'Sign in with Email'
              : 'Create Account'}{' '}
            <ArrowRight size={14} />
          </button>

          {twoFactorStep && (
            <button
              type="button"
              className="btn"
              style={{ width: '100%', justifyContent: 'center', borderRadius: 12 }}
              onClick={() => setTwoFactorStep(false)}
            >
              Back
            </button>
          )}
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
          }}
        >
          <button
            type="button"
            className="atlas-link-btn"
            style={{ color: 'var(--coral)' }}
            onClick={() => setMode((m) => (m === 'login' ? 'signup' : 'login'))}
          >
            {mode === 'login' ? 'Need an account? Sign up' : 'Already have an account? Sign in'}
          </button>
          <button
            type="button"
            className="atlas-link-btn"
            onClick={() => onLogin(0)}
          >
            <ShieldCheck size={13} /> Skip to Demo
          </button>
        </div>
      </div>
    </div>
  );
};
