import React, { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  PawPrint,
  ShieldCheck,
} from 'lucide-react';
import {
  resetPassword,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
} from '../lib/firebase';
import { ensureUserProfile, updateUserProfile } from '../lib/firestoreService';
import { stockPhotos } from '../lib/seedData';
import type { UserRole } from '../types';

interface SignInPageProps {
  onSuccess: (message: string) => void;
  onBack?: () => void;
}

export function SignInPage({ onSuccess, onBack }: SignInPageProps) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [role, setRole] = useState<UserRole>('member');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const handleGoogle = async () => {
    setError('');
    setInfo('');
    setBusy(true);
    try {
      await signInWithGoogle();
      onSuccess('Signed in with Google');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setBusy(true);
    try {
      if (mode === 'reset') {
        await resetPassword(email);
        setInfo('Password reset email sent. Check your inbox and then sign in.');
        setMode('signin');
        return;
      }
      if (mode === 'signin') {
        await signInWithEmail(email, password);
        onSuccess('Welcome back!');
        return;
      }
      const user = await signUpWithEmail(name, email, password);
      await ensureUserProfile(user);
      if (city.trim() || role !== 'member') {
        await updateUserProfile(user.uid, {
          ...(name.trim() ? { displayName: name.trim() } : {}),
          ...(city.trim() ? { city: city.trim() } : {}),
          role,
        });
      }
      onSuccess('Account created! Welcome to I Am a Pet.');
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/email-already-in-use') {
        setError(
          'An account with this email already exists. Multiple signups with the same email are not allowed — please sign in instead.'
        );
      } else {
        setError(err instanceof Error ? err.message : 'Authentication failed');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="signin-page">
      {onBack && (
        <button type="button" className="textlink signin-back" onClick={onBack}>
          <ArrowLeft size={16} /> Back to community feed
        </button>
      )}

      <div className="signin-shell">
        <section className="signin-hero">
          <div className="signin-brand">
            <span className="brandmark">
              <PawPrint size={26} />
            </span>
            <div>
              <b>
                I Am a <em>Pet</em>
              </b>
              <small>Every Life Deserves a Voice.</small>
            </div>
          </div>

          <h1>
            Join the rescue network in <em>real time.</em>
          </h1>
          <p>
            Sign in to report animals in need, connect with local rescuers, adopt pets, and
            coordinate community care across your city.
          </p>

          <ul className="signin-perks">
            <li>
              <CheckCircle2 size={17} /> Submit &amp; track live Rescue SOS cases
            </li>
            <li>
              <CheckCircle2 size={17} /> Share community stories, likes &amp; comments
            </li>
            <li>
              <CheckCircle2 size={17} /> Connect with nearby vets &amp; rescue NGOs
            </li>
          </ul>

          <div className="signin-photo-card">
            <img src={stockPhotos.buddy} alt="Rescued dog Buddy" />
            <div>
              <b>Every paw deserves a chance.</b>
              <span>One voice, one rescue, one community caring together.</span>
            </div>
          </div>
        </section>

        <section className="signin-card">
          <div className="signin-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signin'}
              className={mode === 'signin' ? 'active' : ''}
              onClick={() => {
                setMode('signin');
                setError('');
                setInfo('');
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              className={mode === 'signup' ? 'active' : ''}
              onClick={() => {
                setMode('signup');
                setError('');
                setInfo('');
              }}
            >
              Create account
            </button>
          </div>

          <h2>
            {mode === 'signin'
              ? 'Welcome back'
              : mode === 'signup'
                ? 'Create your account'
                : 'Reset your password'}
          </h2>
          <p className="muted">
            {mode === 'signin'
              ? 'Sign in with Google or your email and password to unlock the app.'
              : mode === 'signup'
                ? 'Set up your community or responder account in seconds.'
                : 'Enter your email and we will send you a password reset link.'}
          </p>

          {mode !== 'reset' && (
            <>
              <button
                type="button"
                className="secondary full auth-google"
                disabled={busy}
                onClick={handleGoogle}
              >
                <img
                  className="google-logo"
                  src="/google-logo.png"
                  alt=""
                  width={18}
                  height={18}
                />
                Continue with Google
              </button>

              <div className="auth-divider">
                <span>or with email</span>
              </div>
            </>
          )}

          <form onSubmit={handleSubmit}>
            {mode === 'signup' && (
              <>
                <label className="field">
                  Full name
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Ananya Rao"
                  />
                </label>
                <div className="field-grid">
                  <label className="field">
                    City (optional)
                    <input
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="e.g. Bengaluru"
                    />
                  </label>
                  <label className="field">
                    Role
                    <select value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
                      <option value="member">Community member</option>
                      <option value="responder">Volunteer / Responder</option>
                    </select>
                  </label>
                </div>
              </>
            )}

            <label className="field">
              Email address
              <div className="input-icon-wrap">
                <Mail size={16} />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </div>
            </label>

            {mode !== 'reset' && (
              <label className="field">
                Password
                <div className="input-icon-wrap">
                  <Lock size={16} />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                  />
                  <button
                    type="button"
                    className="iconbtn"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </label>
            )}

            {info && <div className="notice">{info}</div>}
            {error && <div className="error">{error}</div>}

            <button className="primary full" type="submit" disabled={busy}>
              {busy
                ? 'Please wait...'
                : mode === 'signin'
                  ? 'Sign in'
                  : mode === 'signup'
                    ? 'Create account'
                    : 'Send reset link'}
            </button>
          </form>

          <div className="auth-footer">
            {mode === 'signin' ? (
              <>
                <button
                  type="button"
                  className="textlink muted-link"
                  onClick={() => {
                    setMode('reset');
                    setError('');
                    setInfo('');
                  }}
                >
                  Forgot password?
                </button>
                <button
                  type="button"
                  className="textlink"
                  onClick={() => {
                    setMode('signup');
                    setError('');
                    setInfo('');
                  }}
                >
                  New here? Create account
                </button>
              </>
            ) : (
              <button
                type="button"
                className="textlink muted-link"
                onClick={() => {
                  setMode('signin');
                  setError('');
                  setInfo('');
                }}
              >
                Back to sign in
              </button>
            )}
          </div>

          <div className="notice compact-notice">
            <ShieldCheck size={16} /> One account per email · Community rescue network.
          </div>
        </section>
      </div>
    </div>
  );
}
