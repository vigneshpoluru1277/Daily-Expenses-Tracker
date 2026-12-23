import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { apiDownload, apiFetch, ApiError } from '../../lib/api.ts';
import { useApp } from '../../lib/authContext.tsx';
import { CURRENCIES, type AppSettings, type CurrencyCode } from '../../shared/types.ts';
import { Button, Card, Field, Input, Select } from '../../components/ui/Primitives.tsx';

export function AdminSettingsPage() {
  const { notify, bumpSync } = useApp();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiFetch<{ settings: AppSettings }>('/api/admin/settings')
      .then((res) => setSettings(res.settings))
      .catch((err) => notify('error', err instanceof ApiError ? err.message : 'Unable to load settings.'));
  }, [notify]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ settings: AppSettings; revision: number }>('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          appName: settings.appName,
          defaultCurrency: settings.defaultCurrency,
          allowPublicRegistration: settings.allowPublicRegistration,
          defaultMonthlyReportDay: settings.defaultMonthlyReportDay,
          fiscalYearStartMonth: settings.fiscalYearStartMonth,
          enforceEmailVerificationNotice: settings.enforceEmailVerificationNotice,
          defaultAlertThresholds: settings.defaultAlertThresholds,
        }),
      });
      setSettings(res.settings);
      bumpSync(res.revision);
      notify('success', 'System settings updated.');
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleBackup = async () => {
    try {
      await apiDownload('/api/admin/backup', 'expenseflow-backup.json');
      notify('success', 'Sanitized database backup downloaded.');
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Backup export failed.');
    }
  };

  if (!settings) {
    return <div className="h-64 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse max-w-3xl" />;
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          System Settings
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Configure global currency, registration permissions, report defaults, alert thresholds, and database backups.
        </p>
      </div>

      <Card className="p-6">
        <form onSubmit={handleSave} className="space-y-5">
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Application name">
              <Input
                required
                value={settings.appName}
                onChange={(e) => setSettings({ ...settings, appName: e.target.value })}
              />
            </Field>
            <Field label="Default currency">
              <Select
                value={settings.defaultCurrency}
                onChange={(e) => setSettings({ ...settings, defaultCurrency: e.target.value as CurrencyCode })}
              >
                {Object.values(CURRENCIES).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Monthly report cycle day">
              <Input
                type="number"
                min={1}
                max={28}
                value={settings.defaultMonthlyReportDay}
                onChange={(e) => setSettings({ ...settings, defaultMonthlyReportDay: Number(e.target.value) })}
                className="font-mono"
              />
            </Field>
            <Field label="Fiscal year start month (1–12)">
              <Input
                type="number"
                min={1}
                max={12}
                value={settings.fiscalYearStartMonth}
                onChange={(e) => setSettings({ ...settings, fiscalYearStartMonth: Number(e.target.value) })}
                className="font-mono"
              />
            </Field>
          </div>

          <div className="grid sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <Field label="Default warning threshold (%)">
              <Input
                type="number"
                min={10}
                max={99}
                value={settings.defaultAlertThresholds.warning}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultAlertThresholds: {
                      ...settings.defaultAlertThresholds,
                      warning: Number(e.target.value),
                    },
                  })
                }
                className="font-mono"
              />
            </Field>
            <Field label="Default critical threshold (%)">
              <Input
                type="number"
                min={15}
                max={100}
                value={settings.defaultAlertThresholds.critical}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultAlertThresholds: {
                      ...settings.defaultAlertThresholds,
                      critical: Number(e.target.value),
                    },
                  })
                }
                className="font-mono"
              />
            </Field>
            <Field label="Default exceeded threshold (%)">
              <Input
                type="number"
                min={50}
                max={200}
                value={settings.defaultAlertThresholds.exceeded}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultAlertThresholds: {
                      ...settings.defaultAlertThresholds,
                      exceeded: Number(e.target.value),
                    },
                  })
                }
                className="font-mono"
              />
            </Field>
          </div>

          <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.allowPublicRegistration}
                onChange={(e) => setSettings({ ...settings, allowPublicRegistration: e.target.checked })}
                className="rounded border-slate-300"
              />
              Allow public self-registration for new users
            </label>
            <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.enforceEmailVerificationNotice}
                onChange={(e) => setSettings({ ...settings, enforceEmailVerificationNotice: e.target.checked })}
                className="rounded border-slate-300"
              />
              Show email verification reminders for unverified accounts
            </label>
          </div>

          <div className="flex justify-end pt-2">
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save system settings'}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Database Backup &amp; Export</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Download a full JSON snapshot of users (without credentials), categories, expenses, budgets, and audit logs.
          </p>
        </div>
        <Button variant="outline" onClick={handleBackup}>
          <Download className="w-4 h-4" />
          Download backup
        </Button>
      </Card>
    </div>
  );
}
