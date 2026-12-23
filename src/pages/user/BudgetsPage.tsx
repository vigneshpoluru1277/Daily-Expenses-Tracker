import React, { useEffect, useState } from 'react';
import { AlertTriangle, Plus, Trash2 } from 'lucide-react';
import { apiFetch, ApiError, buildQuery } from '../../lib/api.ts';
import { useApp } from '../../lib/authContext.tsx';
import {
  formatCurrency,
  todayISO,
  type Budget,
  type Category,
  type PublicUser,
} from '../../shared/types.ts';
import { Button, Card, EmptyState, Field, Input, Modal, ProgressBar, Select } from '../../components/ui/Primitives.tsx';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function BudgetsPage() {
  const { user, setUser, currency, syncVersion, bumpSync, notify } = useApp();
  const today = todayISO(user?.preferences.timezone);
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [categoryId, setCategoryId] = useState<string>(''); // '' = overall
  const [amount, setAmount] = useState('');
  const [saving, setSaving] = useState(false);

  // Alert thresholds
  const [warnPct, setWarnPct] = useState(String(user?.preferences.alertThresholds.warning ?? 75));
  const [critPct, setCritPct] = useState(String(user?.preferences.alertThresholds.critical ?? 90));
  const [excPct, setExcPct] = useState(String(user?.preferences.alertThresholds.exceeded ?? 100));
  const [savingThresholds, setSavingThresholds] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiFetch<{ budgets: Budget[] }>(`/api/budgets${buildQuery({ month, year })}`),
      apiFetch<{ categories: Category[] }>('/api/categories'),
    ])
      .then(([bRes, cRes]) => {
        if (!active) return;
        setBudgets(bRes.budgets);
        setCategories(cRes.categories.filter((c) => !c.isArchived));
      })
      .catch((err) => notify('error', err instanceof ApiError ? err.message : 'Unable to load budgets.'))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [month, year, syncVersion, notify]);

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number.parseFloat(amount);
    if (!Number.isFinite(num) || num <= 0) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ revision: number }>('/api/budgets', {
        method: 'POST',
        body: JSON.stringify({
          categoryId: categoryId || null,
          amount: num,
          month,
          year,
        }),
      });
      notify('success', 'Budget saved.');
      setModalOpen(false);
      setAmount('');
      bumpSync(res.revision);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Failed to save budget.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await apiFetch<{ revision: number }>(`/api/budgets/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      notify('success', 'Budget removed.');
      bumpSync(res.revision);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Unable to remove budget.');
    }
  };

  const handleSaveThresholds = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingThresholds(true);
    try {
      const res = await apiFetch<{ user: PublicUser; revision: number }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          preferences: {
            alertThresholds: {
              warning: Number(warnPct),
              critical: Number(critPct),
              exceeded: Number(excPct),
            },
          },
        }),
      });
      setUser(res.user);
      bumpSync(res.revision);
      notify('success', 'Alert thresholds updated.');
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Failed to update thresholds.');
    } finally {
      setSavingThresholds(false);
    }
  };

  const overall = budgets.find((b) => b.categoryId === null);
  const categoryBudgets = budgets.filter((b) => b.categoryId !== null);

  const statusText = (s?: Budget['status']) => {
    if (s === 'exceeded') return { label: 'Exceeded', cls: 'text-red-600 dark:text-red-400' };
    if (s === 'critical') return { label: 'Critical', cls: 'text-orange-600 dark:text-orange-400' };
    if (s === 'warning') return { label: 'Approaching limit', cls: 'text-amber-600 dark:text-amber-400' };
    return { label: 'On track', cls: 'text-emerald-600 dark:text-emerald-400' };
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Budget Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Set overall and category spending caps for {MONTHS[month - 1]} {year} with live alert thresholds.
          </p>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap">
          <Select value={String(month)} onChange={(e) => setMonth(Number(e.target.value))} className="w-36">
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </Select>
          <Input
            type="number"
            min={2020}
            max={2035}
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="w-24 font-mono"
          />
          <Button
            onClick={() => {
              setCategoryId('');
              setAmount(overall ? String(overall.amount) : '');
              setModalOpen(true);
            }}
          >
            <Plus className="w-4 h-4" />
            Set budget
          </Button>
        </div>
      </div>

      {/* Overall Monthly Budget */}
      <Card className="p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Overall Monthly Budget</p>
            <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
              {overall ? formatCurrency(overall.amount, currency) : 'Not configured'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setCategoryId('');
                setAmount(overall ? String(overall.amount) : '');
                setModalOpen(true);
              }}
            >
              {overall ? 'Edit limit' : 'Set overall limit'}
            </Button>
            {overall && (
              <Button variant="ghost" size="sm" onClick={() => handleDelete(overall.id)}>
                <Trash2 className="w-4 h-4 text-red-500" />
              </Button>
            )}
          </div>
        </div>
        {overall ? (
          <div className="space-y-2.5">
            <ProgressBar percent={overall.utilizationPct ?? 0} status={overall.status} />
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
              <span className="text-slate-600 dark:text-slate-300">
                Spent {formatCurrency(overall.spent ?? 0, currency)} ·{' '}
                <span className={`font-semibold ${statusText(overall.status).cls}`}>
                  {statusText(overall.status).label} ({overall.utilizationPct?.toFixed(1)}%)
                </span>
              </span>
              <span className={(overall.remaining ?? 0) < 0 ? 'font-semibold text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}>
                {(overall.remaining ?? 0) >= 0
                  ? `${formatCurrency(overall.remaining ?? 0, currency)} remaining`
                  : `${formatCurrency(Math.abs(overall.remaining ?? 0), currency)} exceeded`}
              </span>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure an overall cap to monitor monthly remaining balance on your dashboard and reports.
          </p>
        )}
      </Card>

      {/* Category Budgets Grid */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Category Budgets</h2>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setCategoryId(categories[0]?.id ?? '');
              setAmount('');
              setModalOpen(true);
            }}
          >
            <Plus className="w-3.5 h-3.5" />
            Add category cap
          </Button>
        </div>

        {loading && budgets.length === 0 ? (
          <div className="h-32 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
        ) : categoryBudgets.length === 0 ? (
          <Card>
            <EmptyState
              icon={<AlertTriangle className="w-8 h-8" />}
              title="No category budgets yet"
              description="Set spending limits for individual categories like Food & Dining, Groceries, or Shopping."
            />
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {categoryBudgets.map((b) => {
              const st = statusText(b.status);
              return (
                <Card key={b.id} className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: b.categoryColor }} />
                      <p className="font-semibold text-sm text-slate-900 dark:text-white">{b.categoryName}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setCategoryId(b.categoryId ?? '');
                          setAmount(String(b.amount));
                          setModalOpen(true);
                        }}
                      >
                        Edit
                      </Button>
                      <button
                        type="button"
                        onClick={() => handleDelete(b.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                        aria-label="Delete budget"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-baseline justify-between text-xs font-mono tabular-nums">
                    <span className="text-slate-600 dark:text-slate-300">
                      {formatCurrency(b.spent ?? 0, currency)} / {formatCurrency(b.amount, currency)}
                    </span>
                    <span className={`font-semibold font-sans ${st.cls}`}>
                      {st.label} · {b.utilizationPct?.toFixed(1)}%
                    </span>
                  </div>
                  <ProgressBar percent={b.utilizationPct ?? 0} status={b.status} />
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Alert Threshold Preferences */}
      <Card className="p-6">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">Alert Threshold Preferences</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
          Customize the budget utilization percentages that trigger warning, critical, and exceeded alerts.
        </p>
        <form onSubmit={handleSaveThresholds} className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
          <Field label="Warning (%)">
            <Input type="number" min={10} max={99} value={warnPct} onChange={(e) => setWarnPct(e.target.value)} className="font-mono" />
          </Field>
          <Field label="Critical (%)">
            <Input type="number" min={15} max={100} value={critPct} onChange={(e) => setCritPct(e.target.value)} className="font-mono" />
          </Field>
          <Field label="Exceeded (%)">
            <Input type="number" min={50} max={200} value={excPct} onChange={(e) => setExcPct(e.target.value)} className="font-mono" />
          </Field>
          <Button type="submit" variant="outline" disabled={savingThresholds}>
            {savingThresholds ? 'Saving…' : 'Save thresholds'}
          </Button>
        </form>
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={`Set budget for ${MONTHS[month - 1]} ${year}`} maxWidth="max-w-md">
        <form onSubmit={handleSaveBudget} className="space-y-4">
          <Field label="Budget scope">
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Overall Monthly Budget</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Budget limit amount">
            <Input
              required
              type="number"
              step="0.01"
              min="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="50000"
              className="font-mono"
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save budget'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
