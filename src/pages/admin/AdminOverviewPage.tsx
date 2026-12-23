import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, Receipt, Users, Wallet } from 'lucide-react';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { useApp } from '../../lib/authContext.tsx';
import { formatCurrency, formatDateDisplay, type AdminOverviewData } from '../../shared/types.ts';
import { Button, Card, StatCard } from '../../components/ui/Primitives.tsx';

export function AdminOverviewPage({ onNavigate }: { onNavigate: (page: string) => void }) {
  const { currency, user, syncVersion, theme } = useApp();
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const axisColor = theme === 'dark' ? '#94A3B8' : '#64748B';
  const gridColor = theme === 'dark' ? '#1E293B' : '#F1F5F9';

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<{ overview: AdminOverviewData }>('/api/admin/overview')
      .then((res) => {
        if (active) {
          setOverview(res.overview);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiError ? err.message : 'Unable to load admin overview.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [syncVersion]);

  if (loading && !overview) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-28 rounded-xl bg-slate-200 dark:bg-slate-800" />
          ))}
        </div>
        <div className="h-72 rounded-xl bg-slate-200 dark:bg-slate-800" />
      </div>
    );
  }

  if (error || !overview) {
    return (
      <Card className="p-8 text-center text-sm text-red-600 dark:text-red-400">
        {error || 'Unable to load overview.'}
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Admin Overview
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Global metrics across all registered users and transactions.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => onNavigate('admin-users')}>
            Manage users
          </Button>
          <Button size="sm" onClick={() => onNavigate('admin-reports')}>
            Global reports
          </Button>
        </div>
      </div>

      {/* Top KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Registered Users"
          value={String(overview.totalUsers)}
          subtext={`${overview.activeUsers} active · ${overview.inactiveUsers} inactive`}
          icon={<Users className="w-4 h-4" />}
        />
        <StatCard
          label="Total Recorded Expenses"
          value={String(overview.totalExpensesCount)}
          subtext="Across all accounts"
          icon={<Receipt className="w-4 h-4" />}
        />
        <StatCard
          label="Total Money Spent"
          value={formatCurrency(overview.totalMoneySpent, currency)}
          subtext="All-time cumulative"
          icon={<Wallet className="w-4 h-4" />}
        />
        <StatCard
          label="Avg. Monthly / User"
          value={formatCurrency(overview.avgMonthlyPerUser, currency)}
          subtext="Active users baseline"
          icon={<Activity className="w-4 h-4" />}
        />
      </div>

      {/* Secondary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <StatCard
          label="Today's Total Expenses (Global)"
          value={formatCurrency(overview.todayTotal, currency)}
          subtext="Combined daily spend across users"
        />
        <StatCard
          label="Current Month Expenses (Global)"
          value={formatCurrency(overview.currentMonthTotal, currency)}
          subtext="Combined month-to-date spend"
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7 p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Monthly Expense Trends (All Users)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">Aggregate monthly spending trajectory</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={overview.monthlyTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={60} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
                    borderColor: theme === 'dark' ? '#334155' : '#E2E8F0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                  formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Total']}
                />
                <Line type="monotone" dataKey="total" stroke="#4F46E5" strokeWidth={2.5} dot={{ r: 3.5, fill: '#172554' }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="lg:col-span-5 p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Top Used Categories</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">Highest aggregate spend categories</p>
          {overview.topCategories.length === 0 ? (
            <p className="text-xs text-slate-500 py-12 text-center">No global expenses recorded yet.</p>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={overview.topCategories} layout="vertical" margin={{ left: 10, right: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} horizontal={false} />
                  <XAxis type="number" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis
                    type="category"
                    dataKey="categoryName"
                    width={110}
                    tick={{ fill: axisColor, fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
                      borderColor: theme === 'dark' ? '#334155' : '#E2E8F0',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                    formatter={(val: unknown) => [formatCurrency(Number(val ?? 0), currency), 'Spent']}
                  />
                  <Bar dataKey="total" radius={[0, 4, 4, 0]}>
                    {overview.topCategories.map((c) => (
                      <Cell key={c.categoryId} fill={c.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/* Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-5 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recent Registrations</h2>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('admin-users')}>
              View all
            </Button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {overview.recentRegistrations.map((u) => (
              <div key={u.id} className="px-5 py-3 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-white truncate">{u.fullName}</p>
                  <p className="text-slate-500 dark:text-slate-400 truncate">{u.email}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-medium text-slate-700 dark:text-slate-300">{u.role} · {u.status}</p>
                  <p className="font-mono text-[11px] text-slate-400">{u.createdAt.slice(0, 10)}</p>
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="lg:col-span-7 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recent Global Transactions</h2>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('admin-expenses')}>
              View all
            </Button>
          </div>
          {overview.recentTransactions.length === 0 ? (
            <p className="p-8 text-xs text-slate-500 text-center">No transactions recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {overview.recentTransactions.map((tx) => (
                    <tr key={tx.id}>
                      <td className="px-5 py-3">
                        <p className="font-medium text-slate-900 dark:text-white truncate max-w-[180px]">{tx.title}</p>
                        <p className="text-xs text-slate-500">{tx.userName} · {tx.categoryName}</p>
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-500 whitespace-nowrap">
                        {formatDateDisplay(tx.expenseDate, user?.preferences.dateFormat)}
                      </td>
                      <td className="px-5 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                        {formatCurrency(tx.amount, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
