import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, ArrowDownLeft, Calendar, Plus, Receipt, TrendingUp, Wallet } from 'lucide-react';
import { apiFetch, ApiError, buildQuery } from '../../lib/api.ts';
import { useApp } from '../../lib/authContext.tsx';
import { formatCurrency, formatDateDisplay, type DashboardSummary } from '../../shared/types.ts';
import { Button, Card, EmptyState, ProgressBar, StatCard } from '../../components/ui/Primitives.tsx';
import { CreditFormModal } from '../../components/CreditFormModal.tsx';

export function UserDashboardPage({
  onOpenAddExpense,
  onNavigate,
}: {
  onOpenAddExpense: () => void;
  onNavigate: (page: string) => void;
}) {
  const { user, currency, syncVersion, bumpSync, theme } = useApp();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creditModalOpen, setCreditModalOpen] = useState(false);

  const axisColor = theme === 'dark' ? '#94A3B8' : '#64748B';
  const gridColor = theme === 'dark' ? '#1E293B' : '#F1F5F9';

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<{ summary: DashboardSummary }>(`/api/dashboard${buildQuery({})}`)
      .then((res) => {
        if (active) {
          setSummary(res.summary);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiError ? err.message : 'Unable to load dashboard.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [syncVersion]);

  if (loading && !summary) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-28 rounded-xl bg-slate-200 dark:bg-slate-800" />
          ))}
        </div>
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 h-80 rounded-xl bg-slate-200 dark:bg-slate-800" />
          <div className="lg:col-span-4 h-80 rounded-xl bg-slate-200 dark:bg-slate-800" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <Card className="p-8 text-center space-y-3">
        <p className="text-sm font-medium text-red-600 dark:text-red-400">{error}</p>
        <Button variant="outline" onClick={() => bumpSync()}>
          Retry
        </Button>
      </Card>
    );
  }

  if (!summary) return null;

  const hasTransactions = summary.transactionCount > 0;
  const monthTrend =
    summary.previousMonthTotal > 0
      ? {
          label: `${summary.monthChangePct > 0 ? '+' : ''}${summary.monthChangePct}% vs last mo`,
          negative: summary.monthChangePct > 0,
          positive: summary.monthChangePct < 0,
        }
      : undefined;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Overview
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {user?.fullName} · {formatDateDisplay(summary.activeDate.today, user?.preferences.dateFormat)}
          </p>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap">
          <Button variant="outline" onClick={() => setCreditModalOpen(true)}>
            <ArrowDownLeft className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Add credited
          </Button>
          <Button onClick={onOpenAddExpense}>
            <Plus className="w-4 h-4" />
            Add expense
          </Button>
        </div>
      </div>

      {/* Budget Alert Banner */}
      {summary.budgetAlerts.length > 0 && (
        <div className="space-y-2">
          {summary.budgetAlerts.map((alert) => {
            const cls =
              alert.level === 'exceeded'
                ? 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300'
                : alert.level === 'critical'
                ? 'border-orange-200 dark:border-orange-900 bg-orange-50 dark:bg-orange-950/40 text-orange-800 dark:text-orange-300'
                : 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300';
            return (
              <div key={alert.id} className={`flex items-center justify-between gap-4 rounded-lg border px-4 py-2.5 text-sm ${cls}`}>
                <div className="flex items-center gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    <strong className="font-semibold">{alert.message}</strong>{' '}
                    ({formatCurrency(alert.spent, currency)} of {formatCurrency(alert.limit, currency)})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('budgets')}
                  className="text-xs font-semibold underline whitespace-nowrap cursor-pointer"
                >
                  Adjust budget
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Live Balance & Credited Funds Strip */}
      <Card className="p-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 items-center">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Available Balance</p>
              <button
                type="button"
                onClick={() => onNavigate('credits')}
                className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                Manage credits
              </button>
            </div>
            <p
              className={`font-mono text-2xl font-bold tabular-nums ${
                (summary.availableBalance ?? 0) >= 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {formatCurrency(summary.availableBalance ?? 0, currency)}
            </p>
            <p className="text-[11px] text-slate-400 dark:text-slate-500">
              Credited minus all recorded expenses
            </p>
          </div>

          <div className="sm:border-l sm:border-slate-200 dark:sm:border-slate-800 sm:pl-5 space-y-1">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Credited</p>
            <p className="font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {formatCurrency(summary.totalCredited ?? 0, currency)}
            </p>
            <p className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
              {summary.creditCount ?? 0} credited entr{(summary.creditCount ?? 0) === 1 ? 'y' : 'ies'}
            </p>
          </div>

          <div className="sm:border-l sm:border-slate-200 dark:sm:border-slate-800 sm:pl-5 space-y-1">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Spent (All Time)</p>
            <p className="font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {formatCurrency(summary.totalSpentAllTime ?? 0, currency)}
            </p>
            <p className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
              {summary.transactionCount} expense entr{summary.transactionCount === 1 ? 'y' : 'ies'}
            </p>
          </div>
        </div>
      </Card>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Today's Expenses"
          value={formatCurrency(summary.todayTotal, currency)}
          subtext="Daily ledger total"
          icon={<Calendar className="w-4 h-4" />}
        />
        <StatCard
          label="This Week"
          value={formatCurrency(summary.weekTotal, currency)}
          subtext="Monday – Sunday"
          icon={<TrendingUp className="w-4 h-4" />}
        />
        <StatCard
          label="This Month"
          value={formatCurrency(summary.monthTotal, currency)}
          trend={monthTrend}
          subtext={`${summary.monthTransactionCount} transactions`}
          icon={<Receipt className="w-4 h-4" />}
        />
        <StatCard
          label="This Year"
          value={formatCurrency(summary.yearTotal, currency)}
          subtext={`${summary.transactionCount} total entries`}
          icon={<Wallet className="w-4 h-4" />}
        />
      </div>

      {/* Budget & Secondary Metrics Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-6 p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Monthly Budget Utilization</p>
              <p className="font-mono text-xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                {summary.monthlyBudget > 0
                  ? `${formatCurrency(summary.monthTotal, currency)} / ${formatCurrency(summary.monthlyBudget, currency)}`
                  : 'No monthly budget set'}
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('budgets')}>
              Manage
            </Button>
          </div>
          {summary.monthlyBudget > 0 ? (
            <div className="space-y-2">
              <ProgressBar percent={summary.budgetUtilizationPct} status={summary.budgetStatus} />
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                <span>{summary.budgetUtilizationPct.toFixed(1)}% utilized</span>
                <span className={summary.remainingBudget < 0 ? 'text-red-600 dark:text-red-400 font-medium' : ''}>
                  {summary.remainingBudget >= 0
                    ? `${formatCurrency(summary.remainingBudget, currency)} remaining`
                    : `${formatCurrency(Math.abs(summary.remainingBudget), currency)} over budget`}
                </span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Set an overall monthly limit in Budgets to track remaining balance and trigger threshold alerts.
            </p>
          )}
        </Card>

        <div className="lg:col-span-3">
          <StatCard
            label="Avg. Daily Spend"
            value={formatCurrency(summary.averageDailySpending, currency)}
            subtext="Current month pace"
          />
        </div>

        <div className="lg:col-span-3">
          <StatCard
            label="Highest Category"
            value={summary.highestCategory ? formatCurrency(summary.highestCategory.total, currency) : '—'}
            subtext={
              summary.highestCategory
                ? `${summary.highestCategory.categoryName} · ${summary.highestCategory.percentage}%`
                : 'No spending yet'
            }
          />
        </div>
      </div>

      {/* Main Charts Row */}
      {!hasTransactions ? (
        <Card>
          <EmptyState
            icon={<Receipt className="w-10 h-10" />}
            title="Your financial dashboard is ready"
            description="Add your first expense to see live daily trends, monthly comparisons, and category breakdowns."
            action={
              <Button onClick={onOpenAddExpense}>
                <Plus className="w-4 h-4" />
                Add first expense
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Daily Expense Summary Bar Chart */}
            <Card className="lg:col-span-8 p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Daily Spending (This Month)</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Day-by-day recorded expense totals</p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => onNavigate('reports')}>
                  Full reports
                </Button>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary.dailySeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={56} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
                        borderColor: theme === 'dark' ? '#334155' : '#E2E8F0',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                      formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Spent']}
                      labelFormatter={(label) => `Day ${label}`}
                    />
                    <Bar dataKey="total" fill="#4F46E5" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* Category Donut Chart */}
            <Card className="lg:col-span-4 p-5 flex flex-col">
              <div className="mb-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Category Mix</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">Current month share</p>
              </div>
              {summary.categoryBreakdown.length === 0 ? (
                <p className="text-xs text-slate-500 my-auto text-center py-8">No expenses recorded this month.</p>
              ) : (
                <>
                  <div className="h-44 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={summary.categoryBreakdown}
                          dataKey="total"
                          nameKey="categoryName"
                          cx="50%"
                          cy="50%"
                          innerRadius={48}
                          outerRadius={72}
                          paddingAngle={2}
                        >
                          {summary.categoryBreakdown.map((entry) => (
                            <Cell key={entry.categoryId} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={{
                            backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
                            borderColor: theme === 'dark' ? '#334155' : '#E2E8F0',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                          formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Amount']}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-3 space-y-2 text-xs">
                    {summary.categoryBreakdown.slice(0, 5).map((item) => (
                      <div key={item.categoryId} className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: item.color }} />
                          <span className="truncate text-slate-700 dark:text-slate-300">{item.categoryName}</span>
                        </div>
                        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400 shrink-0">
                          {item.percentage.toFixed(1)}%
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </Card>
          </div>

          {/* Monthly Overview Line + Recent Transactions */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-5 p-5">
              <div className="mb-4">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Monthly Spending Overview</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">{summary.activeDate.year} month-over-month trend</p>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={summary.monthlySeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={56} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
                        borderColor: theme === 'dark' ? '#334155' : '#E2E8F0',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                      formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Total']}
                    />
                    <Line
                      type="monotone"
                      dataKey="total"
                      stroke="#172554"
                      strokeWidth={2.2}
                      dot={{ r: 3, fill: '#4F46E5' }}
                      activeDot={{ r: 5 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="lg:col-span-7 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recent Transactions</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Latest entries in your ledger</p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => onNavigate('expenses')}>
                  View all
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="text-left font-medium px-5 py-2.5">Expense</th>
                      <th className="text-left font-medium px-4 py-2.5">Date</th>
                      <th className="text-left font-medium px-4 py-2.5">Method</th>
                      <th className="text-right font-medium px-5 py-2.5">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {summary.recentTransactions.map((tx) => (
                      <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                        <td className="px-5 py-3">
                          <p className="font-medium text-slate-900 dark:text-white truncate max-w-[200px]">{tx.title}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">{tx.categoryName}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums whitespace-nowrap">
                          {formatDateDisplay(tx.expenseDate, user?.preferences.dateFormat)}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          <span>{tx.paymentMethod}</span>
                          {tx.upiApp && (
                            <span className="block text-[11px] text-slate-400 dark:text-slate-500">{tx.upiApp}</span>
                          )}
                        </td>
                        <td className="px-5 py-3 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                          {formatCurrency(tx.amount, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        </>
      )}

      <CreditFormModal open={creditModalOpen} onClose={() => setCreditModalOpen(false)} />
    </div>
  );
}
