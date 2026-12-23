import React, { useState } from 'react';
import { CheckCircle2, MailCheck } from 'lucide-react';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { useApp } from '../../lib/authContext.tsx';
import { CURRENCIES, type CurrencyCode, type PublicUser } from '../../shared/types.ts';
import { Button, Card, Field, Input, Select } from '../../components/ui/Primitives.tsx';

export function ProfileSettingsPage({ mode = 'profile' }: { mode?: 'profile' | 'settings' }) {
  const { user, setUser, theme, setThemeMode, bumpSync, notify } = useApp();

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [currency, setCurrency] = useState<CurrencyCode>(user?.preferences.currency ?? 'INR');
  const [dateFormat, setDateFormat] = useState(user?.preferences.dateFormat ?? 'DD/MM/YYYY');
  const [timezone, setTimezone] = useState(user?.preferences.timezone ?? 'Asia/Kolkata');
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPw, setChangingPw] = useState(false);

  const [verifyTokenIssued, setVerifyTokenIssued] = useState<string | null>(null);
  const [verifyInput, setVerifyInput] = useState('');
  const [verifying, setVerifying] = useState(false);

  if (!user) return null;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await apiFetch<{ user: PublicUser; revision: number }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: fullName.trim(),
          preferences: { currency, dateFormat, timezone, theme },
        }),
      });
      setUser(res.user);
      bumpSync(res.revision);
      notify('success', 'Profile and preferences saved.');
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Unable to save profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      notify('error', 'New passwords do not match.');
      return;
    }
    setChangingPw(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/profile/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      notify('success', res.message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Password change failed.');
    } finally {
      setChangingPw(false);
    }
  };

  const handleRequestVerify = async () => {
    setVerifying(true);
    try {
      const res = await apiFetch<{ message: string; verificationToken: string | null }>(
        '/api/auth/request-verification',
        { method: 'POST' }
      );
      if (res.verificationToken) {
        setVerifyTokenIssued(res.verificationToken);
        setVerifyInput(res.verificationToken);
      }
      notify('info', res.message);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Could not issue token.');
    } finally {
      setVerifying(false);
    }
  };

  const handleConfirmVerify = async () => {
    if (!verifyInput.trim()) return;
    setVerifying(true);
    try {
      const res = await apiFetch<{ message: string; user: PublicUser }>('/api/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ token: verifyInput.trim() }),
      });
      setUser(res.user);
      setVerifyTokenIssued(null);
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {mode === 'settings' ? 'Settings & Preferences' : 'Profile'}
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          {user.email} · Role: {user.role} · Account status: {user.status}
        </p>
      </div>

      {/* Email Verification */}
      <Card className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          {user.emailVerified ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <MailCheck className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              {user.emailVerified ? 'Email verified' : 'Email verification pending'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {user.emailVerified
                ? `${user.email} has been verified.`
                : 'Generate a verification token to confirm ownership of your account email.'}
            </p>
          </div>
        </div>
        {!user.emailVerified && !verifyTokenIssued && (
          <Button variant="outline" size="sm" disabled={verifying} onClick={handleRequestVerify}>
            Send verification token
          </Button>
        )}
      </Card>

      {verifyTokenIssued && !user.emailVerified && (
        <Card className="p-5 space-y-3">
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
            No SMTP service is connected in this environment. Use this generated token to complete verification:
          </p>
          <p className="font-mono text-xs break-all p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
            {verifyTokenIssued}
          </p>
          <div className="flex items-center gap-2">
            <Input value={verifyInput} onChange={(e) => setVerifyInput(e.target.value)} placeholder="Verification token" />
            <Button size="sm" onClick={handleConfirmVerify} disabled={verifying}>
              Verify email
            </Button>
          </div>
        </Card>
      )}

      {/* Account & Regional Preferences */}
      <Card className="p-6">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">Account &amp; Regional Preferences</h2>
        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Full name">
              <Input required value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </Field>
            <Field label="Email address">
              <Input disabled value={user.email} className="opacity-70" />
            </Field>
            <Field label="Display currency">
              <Select value={currency} onChange={(e) => setCurrency(e.target.value as CurrencyCode)}>
                {Object.values(CURRENCIES).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Date format">
              <Select value={dateFormat} onChange={(e) => setDateFormat(e.target.value as typeof dateFormat)}>
                <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                <option value="YYYY-MM-DD">YYYY-MM-DD</option>
              </Select>
            </Field>
            <Field label="Timezone">
              <Select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                <option value="UTC">UTC</option>
                <option value="America/New_York">America/New_York (EST/EDT)</option>
                <option value="America/Los_Angeles">America/Los_Angeles (PST/PDT)</option>
                <option value="Europe/London">Europe/London (GMT/BST)</option>
                <option value="Europe/Berlin">Europe/Berlin (CET/CEST)</option>
                <option value="Asia/Singapore">Asia/Singapore (SGT)</option>
                <option value="Asia/Tokyo">Asia/Tokyo (JST)</option>
              </Select>
            </Field>
            <Field label="Appearance">
              <Select value={theme} onChange={(e) => setThemeMode(e.target.value as 'light' | 'dark')}>
                <option value="light">Light mode</option>
                <option value="dark">Dark mode</option>
              </Select>
            </Field>
          </div>
          <div className="flex justify-end pt-2">
            <Button type="submit" disabled={savingProfile}>
              {savingProfile ? 'Saving…' : 'Save preferences'}
            </Button>
          </div>
        </form>
      </Card>

      {/* Change Password */}
      <Card className="p-6">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">Change Password</h2>
        <form onSubmit={handleChangePassword} className="space-y-4">
          <Field label="Current password">
            <Input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="New password" hint="Minimum 8 characters">
              <Input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </Field>
            <Field label="Confirm new password">
              <Input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </Field>
          </div>
          <div className="flex justify-end">
            <Button type="submit" variant="outline" disabled={changingPw}>
              {changingPw ? 'Updating…' : 'Update password'}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
