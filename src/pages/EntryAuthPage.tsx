import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Eye,
  EyeOff,
  FileDown,
  Lock,
  Mail,
  Shield,
  Tag,
  User as UserIcon,
  XCircle,
} from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api.ts';
import { useApp } from '../lib/authContext.tsx';
import type { PublicUser } from '../shared/types.ts';

export type AuthMode = 'login' | 'register' | 'forgot' | 'reset' | 'setup-admin';

const PREVIEW_BARS = [
  { day: 'Mon', h: 38 },
  { day: 'Tue', h: 64 },
  { day: 'Wed', h: 48 },
  { day: 'Thu', h: 82 },
  { day: 'Fri', h: 58 },
  { day: 'Sat', h: 96 },
  { day: 'Sun', h: 44 },
];

const PREVIEW_CATEGORIES = [
  { name: 'Rent & Bills', pct: 41, color: '#172554' },
  { name: 'Food & Dining', pct: 34, color: '#4F46E5' },
  { name: 'Transport', pct: 15, color: '#0284C7' },
  { name: 'Shopping', pct: 10, color: '#16A34A' },
];

function getPasswordStrength(pw: string): { score: number; label: string; color: string } {
  if (!pw) return { score: 0, label: '', color: 'bg-slate-200' };
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;
  if (score <= 1) return { score: 1, label: 'Weak', color: 'bg-red-500' };
  if (score === 2) return { score: 2, label: 'Fair', color: 'bg-amber-500' };
  if (score === 3) return { score: 3, label: 'Good', color: 'bg-sky-500' };
  return { score: 4, label: 'Strong', color: 'bg-emerald-500' };
}

function BrandMark() {
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="shrink-0">
      <rect width="32" height="32" rx="9" fill="#172554" />
      <path d="M8 12.5H20.5M8 16.5H17.5M8 20.5H24" stroke="white" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="22.5" cy="12.5" r="2.2" fill="#818CF8" />
    </svg>
  );
}

const inputBaseClass =
  'w-full h-11 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 transition-all duration-150 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10';

export function EntryAuthPage({
  onAuthenticated,
}: {
  onAuthenticated: (user: PublicUser) => void;
}) {
  const {
    signInSuccess,
    notify,
    adminClaimAvailable,
    allowPublicRegistration,
    passwordRecoveryMode,
    clearPasswordRecovery,
  } = useApp();

  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [resetToken, setResetToken] = useState('');
  const [issuedResetToken, setIssuedResetToken] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const pwStrength = useMemo(() => getPasswordStrength(password), [password]);
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && password !== confirmPassword;
  const pwRules = useMemo(
    () => [
      { label: '8+ chars', ok: password.length >= 8 },
      { label: 'Upper & lower', ok: /[A-Z]/.test(password) && /[a-z]/.test(password) },
      { label: 'Number', ok: /\d/.test(password) },
      { label: 'Symbol', ok: /[^A-Za-z0-9]/.test(password) },
    ],
    [password]
  );

  useEffect(() => {
    if (passwordRecoveryMode) {
      setMode('reset');
      setInfoMessage('Enter your new password below to finish resetting your account.');
    }
  }, [passwordRecoveryMode]);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setInfoMessage(null);
    if (next !== 'reset' && passwordRecoveryMode) {
      clearPasswordRecovery();
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: PublicUser; revision: number }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      signInSuccess(res.token, res.user, res.revision);
      notify('success', `Welcome back, ${res.user.fullName}.`);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: PublicUser; revision: number }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ fullName, email, password }),
      });
      signInSuccess(res.token, res.user, res.revision);
      notify('success', 'Account created.');
      onAuthenticated(res.user);
    } catch (err) {
      if (err instanceof ApiError && err.status === 202) {
        setInfoMessage(err.message);
      } else {
        setError(err instanceof ApiError ? err.message : 'Unable to create account.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: PublicUser; revision: number }>(
        '/api/bootstrap/claim-admin',
        {
          method: 'POST',
          body: JSON.stringify({ fullName, email, password }),
        }
      );
      signInSuccess(res.token, res.user, res.revision);
      notify('success', 'Admin account created.');
      onAuthenticated(res.user);
    } catch (err) {
      if (err instanceof ApiError && err.status === 202) {
        setInfoMessage(err.message);
      } else {
        setError(err instanceof ApiError ? err.message : 'Unable to create admin account.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ message: string; resetToken: string | null }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setInfoMessage(res.message);
      if (res.resetToken) {
        setIssuedResetToken(res.resetToken);
        setResetToken(res.resetToken);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token: resetToken, newPassword: password }),
      });
      notify('success', res.message);
      setPassword('');
      setConfirmPassword('');
      setIssuedResetToken(null);
      clearPasswordRecovery();
      switchMode('login');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Password reset failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-white text-slate-900 flex flex-col">
      {/* Clean Pure White Header */}
      <header className="bg-white">
        <div className="max-w-7xl w-full mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 shrink-0">
            <BrandMark />
            <span className="font-display text-xl font-bold tracking-tight text-[#172554]">
              ExpenseFlow
            </span>
          </div>
          <div className="hidden sm:flex items-center gap-4 text-xs text-slate-500">
            <span>Multi-currency · INR default</span>
            <span aria-hidden="true">·</span>
            <span>Admin &amp; User access</span>
          </div>
        </div>
      </header>

      {/* Main Seamless Single-Page White Layout */}
      <main className="flex-1 flex items-center justify-center px-6 py-6 sm:py-8 bg-white">
        <div className="max-w-7xl w-full grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* LEFT PANEL: Crisp White Editorial Intro + Horizontal UI Preview */}
          <section className="lg:col-span-7 flex flex-col justify-between gap-7">
            <div className="space-y-3 max-w-xl">
              <h1
                className="font-display text-3xl sm:text-4xl xl:text-5xl font-bold tracking-tight text-[#172554] leading-[1.08]"
                style={{ textWrap: 'balance' }}
              >
                Track expenses. Stay on budget.
              </h1>
              <p className="text-sm sm:text-base text-slate-500 leading-relaxed">
                Daily expense logs, custom categories, budget alerts, and automated reports in one workspace.
              </p>
            </div>

            {/* Horizontal White Preview Card */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6">
              <div className="grid sm:grid-cols-12 gap-6 items-stretch">
                {/* Bar visual */}
                <div className="sm:col-span-7 flex flex-col justify-between gap-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">Weekly Spending View</span>
                    <span className="font-mono text-indigo-600 tabular-nums">Mon – Sun</span>
                  </div>
                  <div className="h-32 grid grid-cols-7 gap-2.5 items-end pb-2 border-b border-slate-100">
                    {PREVIEW_BARS.map((bar, idx) => (
                      <div key={bar.day} className="flex flex-col items-center justify-end gap-1.5 h-full">
                        <div
                          className="w-full rounded-t-md transition-all duration-300"
                          style={{
                            height: `${bar.h}%`,
                            background:
                              idx === 5
                                ? 'linear-gradient(180deg, #4F46E5 0%, #172554 100%)'
                                : '#E2E8F0',
                          }}
                        />
                        <span className="text-[10px] font-mono text-slate-500">{bar.day}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Category split visual */}
                <div className="sm:col-span-5 flex flex-col justify-between gap-3 sm:border-l sm:border-slate-100 sm:pl-6">
                  <span className="text-xs font-semibold text-slate-800">Category Split</span>
                  <div className="space-y-3 my-auto">
                    {PREVIEW_CATEGORIES.map((cat) => (
                      <div key={cat.name} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-600 truncate">{cat.name}</span>
                          <span className="font-mono text-slate-500 tabular-nums">{cat.pct}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${cat.pct}%`, backgroundColor: cat.color }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Budget Threshold Bar */}
              <div className="mt-5 pt-4 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">Budget Alert Thresholds</span>
                  <span className="font-mono text-slate-400 tabular-nums">75% · 90% · 100%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden flex">
                  <div className="h-full bg-emerald-500" style={{ width: '58%' }} />
                  <div className="h-full bg-amber-400" style={{ width: '16%' }} />
                </div>
              </div>
            </div>

            {/* Bottom Horizontal 3-Column Feature Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center text-[#172554] shrink-0">
                  <Tag className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 truncate">Custom Categories</p>
                  <p className="text-[11px] text-slate-500 truncate">Edit &amp; manage freely</p>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center text-indigo-600 shrink-0">
                  <BarChart3 className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 truncate">6 Chart Views</p>
                  <p className="text-[11px] text-slate-500 truncate">Auto-updated live</p>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center text-emerald-600 shrink-0">
                  <FileDown className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 truncate">Instant Exports</p>
                  <p className="text-[11px] text-slate-500 truncate">Excel, PDF &amp; CSV</p>
                </div>
              </div>
            </div>
          </section>

          {/* RIGHT PANEL: Pure White Auth Box */}
          <section className="lg:col-span-5 flex items-center justify-center lg:justify-end">
            <div className="w-full max-w-[430px] rounded-2xl border border-slate-200/80 bg-white p-6 sm:p-8 shadow-[0_12px_40px_rgba(15,23,42,0.05)] space-y-6">
              {/* Heading + Segmented Mode Switch */}
              {(mode === 'login' || mode === 'register') && (
                <div className="space-y-5">
                  <div className="space-y-1">
                    <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                      {mode === 'login' ? 'Welcome back' : 'Create your account'}
                    </h2>
                    <p className="text-sm text-slate-500">
                      {mode === 'login'
                        ? 'Enter your credentials to open your workspace.'
                        : 'Start tracking expenses and budgets in seconds.'}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 border border-slate-200/70">
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className={`py-2 text-xs font-semibold rounded-lg transition-all duration-150 cursor-pointer ${
                        mode === 'login'
                          ? 'bg-white text-[#172554] shadow-sm'
                          : 'text-slate-500 hover:text-slate-900'
                      }`}
                    >
                      Sign in
                    </button>
                    <button
                      type="button"
                      onClick={() => switchMode('register')}
                      className={`py-2 text-xs font-semibold rounded-lg transition-all duration-150 cursor-pointer ${
                        mode === 'register'
                          ? 'bg-white text-[#172554] shadow-sm'
                          : 'text-slate-500 hover:text-slate-900'
                      }`}
                    >
                      Register
                    </button>
                  </div>
                </div>
              )}

              {mode === 'forgot' && (
                <div className="space-y-1">
                  <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                    Forgot password
                  </h2>
                  <p className="text-sm text-slate-500">Enter your email to receive a password reset link.</p>
                </div>
              )}

              {mode === 'reset' && (
                <div className="space-y-1">
                  <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                    Reset password
                  </h2>
                  <p className="text-sm text-slate-500">Choose a new password for your account.</p>
                </div>
              )}

              {mode === 'setup-admin' && (
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-2 text-indigo-600 text-xs font-semibold">
                    <Shield className="w-4 h-4" />
                    One-time setup
                  </div>
                  <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                    Initial Admin Setup
                  </h2>
                  <p className="text-sm text-slate-500">
                    Create the primary administrator account. This locks once saved.
                  </p>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700"
                >
                  {error}
                </div>
              )}

              {infoMessage && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 space-y-2">
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{infoMessage}</span>
                  </div>
                  {issuedResetToken && (
                    <div className="pt-2 border-t border-emerald-200 space-y-2">
                      <p className="font-mono break-all bg-white rounded-lg p-2.5 border border-emerald-200">
                        {issuedResetToken}
                      </p>
                      <button
                        type="button"
                        onClick={() => switchMode('reset')}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 underline cursor-pointer"
                      >
                        Continue to reset password
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {mode === 'login' && (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700">Email address</label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="name@company.com"
                        autoComplete="email"
                        className={`${inputBaseClass} pl-10 pr-3.5`}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-semibold text-slate-700">Password</label>
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="text-xs font-medium text-indigo-600 hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        autoComplete="current-password"
                        className={`${inputBaseClass} pl-10 pr-11`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 mt-1 rounded-xl bg-[#172554] hover:bg-[#1E3A8A] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors duration-150 cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Signing in…' : 'Sign in'}
                    {!submitting && <ArrowRight className="w-4 h-4" />}
                  </button>
                </form>
              )}

              {mode === 'register' && (
                allowPublicRegistration ? (
                  <form onSubmit={handleRegister} className="space-y-5">
                    {/* Profile Details Section */}
                    <div className="space-y-3.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Account Details
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor="reg-full-name" className="block text-xs font-semibold text-slate-700">
                          Full name
                        </label>
                        <div className="relative">
                          <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-full-name"
                            required
                            minLength={2}
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            placeholder="Enter your full name"
                            autoComplete="name"
                            className={`${inputBaseClass} pl-10 pr-10`}
                          />
                          {fullName.trim().length >= 2 && (
                            <CheckCircle2
                              aria-hidden="true"
                              className="w-4 h-4 text-emerald-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            />
                          )}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor="reg-email" className="block text-xs font-semibold text-slate-700">
                          Email address
                        </label>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-email"
                            type="email"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="you@example.com"
                            autoComplete="email"
                            className={`${inputBaseClass} pl-10 pr-3.5`}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Security / Password Section */}
                    <div className="space-y-3.5 pt-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Security
                        </span>
                        {password.length > 0 && (
                          <span
                            className={`text-[11px] font-semibold ${
                              pwStrength.score <= 1
                                ? 'text-red-500'
                                : pwStrength.score === 2
                                ? 'text-amber-600'
                                : pwStrength.score === 3
                                ? 'text-sky-600'
                                : 'text-emerald-600'
                            }`}
                          >
                            {pwStrength.label}
                          </span>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor="reg-password" className="block text-xs font-semibold text-slate-700">
                          Password
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-password"
                            type={showPassword ? 'text' : 'password'}
                            required
                            minLength={8}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Create a strong password"
                            autoComplete="new-password"
                            className={`${inputBaseClass} pl-10 pr-11`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>

                        {/* Strength bar + compact rules */}
                        {password.length > 0 && (
                          <div className="pt-1 space-y-2">
                            <div className="grid grid-cols-4 gap-1.5">
                              {[1, 2, 3, 4].map((step) => (
                                <div
                                  key={step}
                                  className={`h-1 rounded-full transition-colors duration-200 ${
                                    step <= pwStrength.score ? pwStrength.color : 'bg-slate-200'
                                  }`}
                                />
                              ))}
                            </div>
                            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                              {pwRules.map((rule) => (
                                <div
                                  key={rule.label}
                                  className={`flex items-center gap-1.5 text-[11px] transition-colors ${
                                    rule.ok ? 'text-emerald-600' : 'text-slate-400'
                                  }`}
                                >
                                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                                  <span>{rule.label}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor="reg-confirm-password" className="block text-xs font-semibold text-slate-700">
                          Confirm password
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-confirm-password"
                            type={showConfirmPassword ? 'text' : 'password'}
                            required
                            minLength={8}
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="Re-enter your password"
                            autoComplete="new-password"
                            className={`${inputBaseClass} pl-10 pr-11 ${
                              passwordsMismatch
                                ? 'border-red-300 focus:border-red-500 focus:ring-red-500/10'
                                : passwordsMatch
                                ? 'border-emerald-300 focus:border-emerald-500 focus:ring-emerald-500/10'
                                : ''
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowConfirmPassword((v) => !v)}
                            aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                          >
                            {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>

                        {passwordsMatch && (
                          <p className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-600">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            Passwords match
                          </p>
                        )}
                        {passwordsMismatch && (
                          <p className="flex items-center gap-1.5 text-[11px] font-medium text-red-500">
                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                            Passwords do not match
                          </p>
                        )}
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submitting || passwordsMismatch}
                      className="w-full h-11 rounded-xl bg-[#172554] hover:bg-[#1E3A8A] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors duration-150 cursor-pointer disabled:opacity-60"
                    >
                      {submitting ? 'Creating account…' : 'Create account'}
                      {!submitting && <ArrowRight className="w-4 h-4" />}
                    </button>
                  </form>
                ) : (
                  <p className="text-sm text-slate-600">
                    Public registration is currently disabled by an administrator.
                  </p>
                )
              )}

              {mode === 'setup-admin' && (
                <form onSubmit={handleClaimAdmin} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700">Full name</label>
                    <input
                      required
                      minLength={2}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Admin name"
                      className={`${inputBaseClass} px-3.5`}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700">Admin email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@company.com"
                      className={`${inputBaseClass} px-3.5`}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">Password</label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="8+ chars"
                        className={`${inputBaseClass} px-3.5`}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">Confirm</label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Repeat"
                        className={`${inputBaseClass} px-3.5`}
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 rounded-xl bg-[#172554] hover:bg-[#1E3A8A] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Creating…' : 'Create Admin Account'}
                    {!submitting && <ArrowRight className="w-4 h-4" />}
                  </button>
                </form>
              )}

              {mode === 'forgot' && (
                <form onSubmit={handleForgotPassword} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700">Registered email</label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        className={`${inputBaseClass} pl-10 pr-3.5`}
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 rounded-xl bg-[#172554] hover:bg-[#1E3A8A] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Sending…' : 'Send reset link'}
                  </button>
                </form>
              )}

              {mode === 'reset' && (
                <form onSubmit={handleResetPassword} className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">New password</label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="8+ chars"
                        className={`${inputBaseClass} px-3.5`}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">Confirm</label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Repeat"
                        className={`${inputBaseClass} px-3.5`}
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 rounded-xl bg-[#172554] hover:bg-[#1E3A8A] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Updating…' : 'Update password'}
                  </button>
                </form>
              )}

              {/* Bottom Links */}
              <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                {mode !== 'login' ? (
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-semibold text-indigo-600 hover:underline cursor-pointer"
                  >
                    Back to sign in
                  </button>
                ) : (
                  <span>Protected Admin &amp; User access</span>
                )}

                {adminClaimAvailable && mode !== 'setup-admin' && (
                  <button
                    type="button"
                    onClick={() => switchMode('setup-admin')}
                    className="font-semibold text-[#172554] hover:underline cursor-pointer"
                  >
                    Initial Admin Setup
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Pure White Footer Strip */}
      <footer className="bg-white">
        <div className="max-w-7xl mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>Daily tracking</span>
            <span aria-hidden="true">·</span>
            <span>Private ledgers</span>
            <span aria-hidden="true">·</span>
            <span>Automated reports</span>
          </div>
          <span>ExpenseFlow</span>
        </div>
      </footer>
    </div>
  );
}
