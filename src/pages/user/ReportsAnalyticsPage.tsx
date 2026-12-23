import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FileDown } from 'lucide-react';
import { apiFetch, ApiError, buildQuery } from '../../lib/api.ts';
import { useApp } from '../../lib/authContext.tsx';
import { generateFinancialPdf } from '../../lib/pdfExport.ts';
import {
  formatCurrency,
  formatDateDisplay,
  todayISO,
  type Category,
  type DailyReport,
  type DashboardSummary,
  type MonthlyReport,
  type WeeklyReport,
  type YearlyReport,
} from '../../shared/types.ts';
import { Button, Card, Input, ProgressBar, Select, StatCard } from '../../components/ui/Primitives.tsx';

type ReportTab = 'analytics' | 'daily' | 'weekly' | 'monthly' | 'yearly';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function ReportsAnalyticsPage({
  isAdminGlobal = false,
  fixedUserId,
  initialTab = 'analytics',
  title = 'Reports & Analytics',
  subtitle = 'Automatically calculated from your live database records.',
}: {
  isAdminGlobal?: boolean;
  fixedUserId?: string;
  initialTab?: ReportTab;
  title?: string;
  subtitle?: string;
}) {
  const { user, currency, syncVersion, notify, theme } = useApp();
  const today = todayISO(user?.preferences.timezone);

  const [tab, setTab] = useState<ReportTab>(initialTab);
  const [selectedDate, setSelectedDate] = useState(today);
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [categoryId, setCategoryId] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [daily, setDaily] = useState<DailyReport | null>(null);
  const [weekly, setWeekly] = useState<WeeklyReport | null>(null);
  const [monthly, setMonthly] = useState<MonthlyReport | null>(null);
  const [yearly, setYearly] = useState<YearlyReport | null>(null);
  const [loading, setLoading] = useState(false);

  const axisColor = theme === 'dark' ? '#94A3B8' : '#64748B';
  const gridColor = theme === 'dark' ? '#1E293B' : '#F1F5F9';
  const tooltipStyle = {
    backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
    borderColor: theme === 'dark' ? '#334155' : '#E2E8F0',
    borderRadius: '8px',
    fontSize: '12px',
  };

  const userScopeParam = fixedUserId ?? (isAdminGlobal ? 'all' : undefined);

  useEffect(() => {
    const qs = buildQuery({ userId: isAdminGlobal ? 'all' : fixedUserId });
    apiFetch<{ categories: Category[] }>(`/api/categories${qs}`)
      .then((r) => setCategories(r.categories))
      .catch(() => {});
  }, [isAdminGlobal, fixedUserId, syncVersion]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const base = { userId: userScopeParam, categoryId: categoryId || undefined };

    const load = async () => {
      try {
        if (tab === 'analytics') {
          const [sRes, yRes] = await Promise.all([
            apiFetch<{ summary: DashboardSummary }>(`/api/dashboard${buildQuery(base)}`),
            apiFetch<{ report: YearlyReport }>(`/api/reports/yearly${buildQuery({ ...base, year })}`),
          ]);
          if (active) {
            setSummary(sRes.summary);
            setYearly(yRes.report);
          }
        } else if (tab === 'daily') {
          const r = await apiFetch<{ report: DailyReport }>(`/api/reports/daily${buildQuery({ ...base, date: selectedDate })}`);
          if (active) setDaily(r.report);
        } else if (tab === 'weekly') {
          const r = await apiFetch<{ report: WeeklyReport }>(`/api/reports/weekly${buildQuery({ ...base, date: selectedDate })}`);
          if (active) setWeekly(r.report);
        } else if (tab === 'monthly') {
          const r = await apiFetch<{ report: MonthlyReport }>(`/api/reports/monthly${buildQuery({ ...base, month, year })}`);
          if (active) setMonthly(r.report);
        } else if (tab === 'yearly') {
          const r = await apiFetch<{ report: YearlyReport }>(`/api/reports/yearly${buildQuery({ ...base, year })}`);
          if (active) setYearly(r.report);
        }
      } catch (err) {
        if (active) notify('error', err instanceof ApiError ? err.message : 'Unable to load report.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [tab, selectedDate, month, year, categoryId, userScopeParam, syncVersion, notify]);

  const handleQuickPdf = () => {
    if (tab === 'daily' && daily) {
      generateFinancialPdf({
        title: 'Daily Expense Report',
        periodLabel: daily.date,
        user: isAdminGlobal ? null : user,
        scopeLabel: isAdminGlobal ? 'All Users (Consolidated)' : 'Personal Ledger',
        currency,
        totalAmount: daily.total,
        categoryBreakdown: daily.categoryBreakdown,
        expenses: daily.expenses,
      });
    } else if (tab === 'weekly' && weekly) {
      generateFinancialPdf({
        title: 'Weekly Expense Report',
        periodLabel: `${weekly.weekStart} to ${weekly.weekEnd}`,
        user: isAdminGlobal ? null : user,
        scopeLabel: isAdminGlobal ? 'All Users (Consolidated)' : 'Personal Ledger',
        currency,
        totalAmount: weekly.total,
        categoryBreakdown: weekly.categoryBreakdown,
        expenses: weekly.expenses,
      });
    } else if (tab === 'monthly' && monthly) {
      generateFinancialPdf({
        title: 'Monthly Financial Report',
        periodLabel: monthly.label,
        user: isAdminGlobal ? null : user,
        scopeLabel: isAdminGlobal ? 'All Users (Consolidated)' : 'Personal Ledger',
        currency,
        totalAmount: monthly.total,
        budgetAmount: monthly.budgetAmount,
        remainingBudget: monthly.remainingBudget,
        categoryBreakdown: monthly.categoryBreakdown,
        expenses: monthly.expenses,
        monthlyReport: monthly,
      });
    } else {
      notify('info', 'Switch to Daily, Weekly, or Monthly tab to download that statement PDF.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{title}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{subtitle}</p>
        </div>
        {(tab === 'daily' || tab === 'weekly' || tab === 'monthly') && (
          <Button variant="outline" onClick={handleQuickPdf}>
            <FileDown className="w-4 h-4" />
            Export PDF
          </Button>
        )}
      </div>

      {/* Segmented Tabs + Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 overflow-x-auto max-w-full">
          {(
            [
              ['analytics', 'Analytics (6 Charts)'],
              ['daily', 'Daily'],
              ['weekly', 'Weekly'],
              ['monthly', 'Monthly'],
              ['yearly', 'Yearly'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="w-44">
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>

          {(tab === 'daily' || tab === 'weekly') && (
            <Input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="w-40"
            />
          )}

          {tab === 'monthly' && (
            <Select value={String(month)} onChange={(e) => setMonth(Number(e.target.value))} className="w-36">
              {MONTHS.map((m, idx) => (
                <option key={m} value={idx + 1}>
                  {m}
                </option>
              ))}
            </Select>
          )}

          {(tab === 'monthly' || tab === 'yearly' || tab === 'analytics') && (
            <Input
              type="number"
              min={2020}
              max={2035}
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="w-24 font-mono"
            />
          )}
        </div>
      </div>

      {loading && (
        <p className="text-xs text-slate-500 dark:text-slate-400">Refreshing report calculations…</p>
      )}

      {/* ANALYTICS TAB: ALL 6 INTERACTIVE CHART TYPES */}
      {tab === 'analytics' && summary && yearly && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* 1. Pie Chart */}
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">1. Category Share (Pie Chart)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">Percentage of expenses by category ({year})</p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={yearly.categoryBreakdown}
                    dataKey="total"
                    nameKey="categoryName"
                    cx="50%"
                    cy="50%"
                    outerRadius={86}
                    label={({ name, percent }) => `${String(name).slice(0, 12)} ${((percent ?? 0) * 100).toFixed(0)}%`}
                    labelLine={false}
                  >
                    {yearly.categoryBreakdown.map((c) => (
                      <Cell key={c.categoryId} fill={c.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Spent']}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </Card>

          {/* 2. Donut Chart */}
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">2. Spending Distribution (Donut Chart)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">Current month category breakdown</p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={summary.categoryBreakdown}
                    dataKey="total"
                    nameKey="categoryName"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={88}
                    paddingAngle={2}
                  >
                    {summary.categoryBreakdown.map((c) => (
                      <Cell key={c.categoryId} fill={c.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Spent']}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </Card>

          {/* 3. Bar Chart */}
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">3. Daily Expense Comparison (Bar Chart)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">Day-by-day totals for the current month</p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={summary.dailySeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={56} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Spent']} />
                  <Bar dataKey="total" fill="#4F46E5" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          {/* 4. Line Chart */}
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">4. Monthly Spending Trends (Line Chart)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">12-month progression in {year}</p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={yearly.monthlyBreakdown}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={56} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Spent']} />
                  <Line type="monotone" dataKey="total" stroke="#172554" strokeWidth={2.5} dot={{ r: 3.5, fill: '#4F46E5' }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>

          {/* 5. Area Chart */}
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">5. Cumulative Progression (Area Chart)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">Running cumulative spending this month</p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={summary.dailySeries}>
                  <defs>
                    <linearGradient id="cumArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#4F46E5" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={60} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Cumulative']} />
                  <Area type="monotone" dataKey="cumulative" stroke="#4F46E5" strokeWidth={2} fill="url(#cumArea)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>

          {/* 6. Stacked Bar Chart */}
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">6. Monthly Category Comparison (Stacked Bar)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">Top categories across months in {year}</p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={yearly.monthlyCategoryStack}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={56} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: unknown) => formatCurrency(Number(val ?? 0), currency)} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  {yearly.stackCategories.map((cat) => (
                    <Bar key={cat.name} dataKey={cat.name} stackId="a" fill={cat.color} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>
      )}

      {/* DAILY REPORT */}
      {tab === 'daily' && daily && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatCard
              label={`Total on ${formatDateDisplay(daily.date, user?.preferences.dateFormat)}`}
              value={formatCurrency(daily.total, currency)}
              trend={
                daily.previousDayTotal > 0
                  ? {
                      label: `${daily.changePct > 0 ? '+' : ''}${daily.changePct}% vs previous day`,
                      negative: daily.changePct > 0,
                      positive: daily.changePct < 0,
                    }
                  : undefined
              }
            />
            <StatCard label="Transactions" value={String(daily.count)} subtext="Recorded entries" />
            <StatCard
              label="Previous Day"
              value={formatCurrency(daily.previousDayTotal, currency)}
              subtext="Comparison baseline"
            />
          </div>

          <div className="grid lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-7 p-5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">7-Day Spending Context</h2>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={daily.previous7Days}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={56} />
                    <Tooltip contentStyle={tooltipStyle} formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Spent']} />
                    <Bar dataKey="total" radius={[4, 4, 0, 0]}>
                      {daily.previous7Days.map((d) => (
                        <Cell key={d.date} fill={d.date === daily.date ? '#4F46E5' : '#94A3B8'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card className="lg:col-span-5 p-5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Category Breakdown</h2>
              {daily.categoryBreakdown.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">No expenses recorded on this day.</p>
              ) : (
                <div className="space-y-3">
                  {daily.categoryBreakdown.map((c) => (
                    <div key={c.categoryId} className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="font-medium text-slate-800 dark:text-slate-200">{c.categoryName}</span>
                        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {formatCurrency(c.total, currency)} ({c.percentage}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className="h-full rounded-full" style={{ width: `${c.percentage}%`, backgroundColor: c.color }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <Card className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold text-slate-900 dark:text-white">
              Transactions ({daily.expenses.length})
            </div>
            {daily.expenses.length === 0 ? (
              <p className="p-6 text-xs text-slate-500 text-center">No entries for {daily.date}.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {daily.expenses.map((e) => (
                      <tr key={e.id}>
                        <td className="px-5 py-3">
                          <p className="font-medium text-slate-900 dark:text-white">{e.title}</p>
                          <p className="text-xs text-slate-500">{e.categoryName}{e.comment ? ` · ${e.comment}` : ''}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500 font-mono">{e.expenseTime || '—'}</td>
                        <td className="px-4 py-3 text-xs text-slate-500">{e.paymentMethod}</td>
                        <td className="px-5 py-3 text-right font-mono font-semibold tabular-nums">{formatCurrency(e.amount, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* WEEKLY REPORT */}
      {tab === 'weekly' && weekly && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label="Weekly Total"
              value={formatCurrency(weekly.total, currency)}
              subtext={`${weekly.weekStart} to ${weekly.weekEnd}`}
              trend={
                weekly.previousWeekTotal > 0
                  ? { label: `${weekly.changePct > 0 ? '+' : ''}${weekly.changePct}% vs last wk`, negative: weekly.changePct > 0, positive: weekly.changePct < 0 }
                  : undefined
              }
            />
            <StatCard label="Previous Week" value={formatCurrency(weekly.previousWeekTotal, currency)} subtext={`${weekly.count} tx this week`} />
            <StatCard
              label="Highest Day"
              value={weekly.highestDay ? formatCurrency(weekly.highestDay.total, currency) : '—'}
              subtext={weekly.highestDay?.label ?? 'No spending'}
            />
            <StatCard
              label="Lowest Active Day"
              value={weekly.lowestDay ? formatCurrency(weekly.lowestDay.total, currency) : '—'}
              subtext={weekly.lowestDay?.label ?? 'No spending'}
            />
          </div>

          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Daily Breakdown (Mon – Sun)</h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={weekly.dailyBreakdown}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={56} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Spent']} />
                  <Bar dataKey="total" fill="#172554" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>
      )}

      {/* MONTHLY REPORT */}
      {tab === 'monthly' && monthly && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label={`Total (${monthly.label})`}
              value={formatCurrency(monthly.total, currency)}
              subtext={`${monthly.count} transactions`}
              trend={
                monthly.previousMonthTotal > 0
                  ? { label: `${monthly.changePct > 0 ? '+' : ''}${monthly.changePct}% vs prev mo`, negative: monthly.changePct > 0, positive: monthly.changePct < 0 }
                  : undefined
              }
            />
            <StatCard label="Avg. Daily Spending" value={formatCurrency(monthly.averageDailySpending, currency)} subtext="Across month days" />
            <StatCard
              label="Highest Expense"
              value={monthly.highestExpense ? formatCurrency(monthly.highestExpense.amount, currency) : '—'}
              subtext={monthly.highestExpense?.title ?? 'None'}
            />
            <StatCard
              label="Lowest Expense"
              value={monthly.lowestExpense ? formatCurrency(monthly.lowestExpense.amount, currency) : '—'}
              subtext={monthly.lowestExpense?.title ?? 'None'}
            />
          </div>

          {monthly.budgetAmount > 0 && (
            <Card className="p-5 space-y-2.5">
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold text-slate-900 dark:text-white">Budget Utilization ({monthly.label})</span>
                <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                  {formatCurrency(monthly.total, currency)} / {formatCurrency(monthly.budgetAmount, currency)} ({monthly.utilizationPct}%)
                </span>
              </div>
              <ProgressBar percent={monthly.utilizationPct} status={monthly.budgetStatus} />
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Remaining: {formatCurrency(monthly.remainingBudget, currency)} · Top category: {monthly.highestCategory?.categoryName ?? 'None'}
              </p>
            </Card>
          )}

          <div className="grid lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-8 p-5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Daily Expense Trends</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={monthly.dailyTrends}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={56} />
                    <Tooltip contentStyle={tooltipStyle} formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Spent']} />
                    <Area type="monotone" dataKey="total" stroke="#4F46E5" fill="#4F46E5" fillOpacity={0.18} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="lg:col-span-4 p-5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Category Summary</h2>
              <div className="space-y-3">
                {monthly.categoryBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-500 py-8 text-center">No entries for {monthly.label}.</p>
                ) : (
                  monthly.categoryBreakdown.map((c) => (
                    <div key={c.categoryId} className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-2 truncate text-slate-700 dark:text-slate-300">
                        <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: c.color }} />
                        {c.categoryName}
                      </span>
                      <span className="font-mono tabular-nums shrink-0 text-slate-900 dark:text-white">
                        {formatCurrency(c.total, currency)} ({c.percentage}%)
                      </span>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* YEARLY REPORT */}
      {tab === 'yearly' && yearly && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label={`Total (${yearly.year})`}
              value={formatCurrency(yearly.total, currency)}
              subtext={`${yearly.count} transactions`}
              trend={
                yearly.previousYearTotal > 0
                  ? { label: `${yearly.yoyChangePct > 0 ? '+' : ''}${yearly.yoyChangePct}% YoY`, negative: yearly.yoyChangePct > 0, positive: yearly.yoyChangePct < 0 }
                  : undefined
              }
            />
            <StatCard label="Avg. Monthly" value={formatCurrency(yearly.averageMonthlySpending, currency)} subtext="Active months avg" />
            <StatCard
              label="Highest Month"
              value={yearly.highestMonth ? formatCurrency(yearly.highestMonth.total, currency) : '—'}
              subtext={yearly.highestMonth?.label ?? 'No data'}
            />
            <StatCard
              label="Lowest Month"
              value={yearly.lowestMonth ? formatCurrency(yearly.lowestMonth.total, currency) : '—'}
              subtext={yearly.lowestMonth?.label ?? 'No data'}
            />
          </div>

          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Month-wise Spending ({yearly.year})</h2>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={yearly.monthlyBreakdown}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={60} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Spent']} />
                  <Bar dataKey="total" fill="#4F46E5" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
