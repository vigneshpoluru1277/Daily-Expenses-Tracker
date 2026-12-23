import { useEffect, useState } from 'react';
import { FileDown, FileSpreadsheet, FileText } from 'lucide-react';
import { apiDownload, apiFetch, ApiError, buildQuery } from '../../lib/api.ts';
import { useApp } from '../../lib/authContext.tsx';
import { generateFinancialPdf } from '../../lib/pdfExport.ts';
import {
  todayISO,
  type Category,
  type Expense,
  type MonthlyReport,
  type PublicUser,
} from '../../shared/types.ts';
import { Button, Card, Field, Input, Select } from '../../components/ui/Primitives.tsx';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function ExportCenterPage({ isAdminScope = false }: { isAdminScope?: boolean }) {
  const { user, currency, notify } = useApp();
  const isAdmin = user?.role === 'admin' && isAdminScope;
  const today = todayISO(user?.preferences.timezone);

  const [scopeUserId, setScopeUserId] = useState(isAdmin ? 'all' : user?.id ?? '');
  const [filterMode, setFilterMode] = useState<'all' | 'range' | 'month' | 'year'>('month');
  const [startDate, setStartDate] = useState(`${today.slice(0, 7)}-01`);
  const [endDate, setEndDate] = useState(today);
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [categoryId, setCategoryId] = useState('');

  const [categories, setCategories] = useState<Category[]>([]);
  const [usersList, setUsersList] = useState<PublicUser[]>([]);
  const [busy, setBusy] = useState<'excel' | 'pdf' | 'csv' | null>(null);

  useEffect(() => {
    apiFetch<{ categories: Category[] }>(`/api/categories${buildQuery({ userId: isAdmin ? 'all' : undefined })}`)
      .then((r) => setCategories(r.categories))
      .catch(() => {});
    if (isAdmin) {
      apiFetch<{ users: PublicUser[] }>('/api/admin/users?pageSize=100')
        .then((r) => setUsersList(r.users))
        .catch(() => {});
    }
  }, [isAdmin]);

  const exportParams = () => ({
    userId: isAdmin ? scopeUserId : undefined,
    categoryId: categoryId || undefined,
    startDate: filterMode === 'range' ? startDate : undefined,
    endDate: filterMode === 'range' ? endDate : undefined,
    month: filterMode === 'month' ? month : undefined,
    year: filterMode === 'month' || filterMode === 'year' ? year : undefined,
  });

  const handleExcel = async () => {
    setBusy('excel');
    try {
      await apiDownload(`/api/exports/excel${buildQuery(exportParams())}`, `expenseflow-report-${today}.xlsx`);
      notify('success', '7-sheet Excel workbook downloaded.');
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Excel export failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleCsv = async () => {
    setBusy('csv');
    try {
      await apiDownload(`/api/exports/csv${buildQuery(exportParams())}`, `expenseflow-transactions-${today}.csv`);
      notify('success', 'CSV export downloaded.');
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'CSV export failed.');
    } finally {
      setBusy(null);
    }
  };

  const handlePdf = async () => {
    setBusy('pdf');
    try {
      const params = exportParams();
      const [expRes, monthlyRes] = await Promise.all([
        apiFetch<{ expenses: Expense[]; totalAmount: number }>(
          `/api/expenses${buildQuery({ ...params, pageSize: 200 })}`
        ),
        apiFetch<{ report: MonthlyReport }>(
          `/api/reports/monthly${buildQuery({ userId: params.userId, month, year, categoryId: params.categoryId })}`
        ),
      ]);

      const catTotals = new Map<string, { name: string; color: string; icon: string; cents: number; count: number }>();
      for (const e of expRes.expenses) {
        const cur = catTotals.get(e.categoryId) ?? {
          name: e.categoryName ?? 'Uncategorized',
          color: e.categoryColor ?? '#475569',
          icon: e.categoryIcon ?? 'tag',
          cents: 0,
          count: 0,
        };
        cur.cents += e.amountCents;
        cur.count += 1;
        catTotals.set(e.categoryId, cur);
      }
      const totalCents = expRes.expenses.reduce((s, e) => s + e.amountCents, 0);
      const breakdown = Array.from(catTotals.entries())
        .map(([id, agg]) => ({
          categoryId: id,
          categoryName: agg.name,
          color: agg.color,
          icon: agg.icon,
          totalCents: agg.cents,
          total: Math.round(agg.cents) / 100,
          count: agg.count,
          percentage: totalCents > 0 ? Math.round((agg.cents / totalCents) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.totalCents - a.totalCents);

      const selectedUser = isAdmin && scopeUserId !== 'all' ? usersList.find((u) => u.id === scopeUserId) ?? null : user;
      const periodLabel =
        filterMode === 'range'
          ? `${startDate} to ${endDate}`
          : filterMode === 'month'
          ? `${MONTHS[month - 1]} ${year}`
          : filterMode === 'year'
          ? `Year ${year}`
          : 'All Time';

      generateFinancialPdf({
        title: isAdmin && scopeUserId === 'all' ? 'Consolidated Organization Report' : 'Financial Expense Statement',
        periodLabel,
        user: isAdmin && scopeUserId === 'all' ? null : selectedUser,
        scopeLabel: isAdmin && scopeUserId === 'all' ? 'All Users (Consolidated)' : selectedUser?.email ?? 'Personal Ledger',
        currency,
        totalAmount: expRes.totalAmount,
        budgetAmount: filterMode === 'month' ? monthlyRes.report.budgetAmount : undefined,
        remainingBudget: filterMode === 'month' ? monthlyRes.report.remainingBudget : undefined,
        categoryBreakdown: breakdown,
        expenses: expRes.expenses,
        monthlyReport: filterMode === 'month' ? monthlyRes.report : undefined,
      });
      notify('success', 'PDF report generated and downloaded.');
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'PDF generation failed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {isAdmin ? 'Consolidated Export Center' : 'Export Reports'}
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Download structured Excel workbooks, formatted PDF financial statements, or formula-safe CSV files filtered to your selection.
        </p>
      </div>

      {/* Filters */}
      <Card className="p-6 space-y-5">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Export Filters</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {isAdmin && (
            <Field label="Account scope">
              <Select value={scopeUserId} onChange={(e) => setScopeUserId(e.target.value)}>
                <option value="all">Consolidated (All Users)</option>
                {usersList.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName} ({u.email})
                  </option>
                ))}
              </Select>
            </Field>
          )}

          <Field label="Period filter">
            <Select value={filterMode} onChange={(e) => setFilterMode(e.target.value as typeof filterMode)}>
              <option value="month">Selected Month &amp; Year</option>
              <option value="year">Full Year</option>
              <option value="range">Custom Date Range</option>
              <option value="all">All Recorded Data</option>
            </Select>
          </Field>

          <Field label="Category filter">
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>

          {filterMode === 'month' && (
            <>
              <Field label="Month">
                <Select value={String(month)} onChange={(e) => setMonth(Number(e.target.value))}>
                  {MONTHS.map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Year">
                <Input type="number" min={2020} max={2035} value={year} onChange={(e) => setYear(Number(e.target.value))} className="font-mono" />
              </Field>
            </>
          )}

          {filterMode === 'year' && (
            <Field label="Year">
              <Input type="number" min={2020} max={2035} value={year} onChange={(e) => setYear(Number(e.target.value))} className="font-mono" />
            </Field>
          )}

          {filterMode === 'range' && (
            <>
              <Field label="Start date">
                <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </Field>
              <Field label="End date">
                <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </Field>
            </>
          )}
        </div>
      </Card>

      {/* Format Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <Card className="p-6 flex flex-col justify-between gap-5">
          <div className="space-y-2.5">
            <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">Excel Workbook (.xlsx)</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Seven organized worksheets: Dashboard Summary, All Transactions, Category Summary, Daily Summary, Monthly Summary, Yearly Summary, and Budget Report.
            </p>
          </div>
          <Button onClick={handleExcel} disabled={busy !== null} className="w-full">
            <FileDown className="w-4 h-4" />
            {busy === 'excel' ? 'Building Excel…' : 'Download Excel (.xlsx)'}
          </Button>
        </Card>

        <Card className="p-6 flex flex-col justify-between gap-5">
          <div className="space-y-2.5">
            <div className="w-10 h-10 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-400 flex items-center justify-center">
              <FileText className="w-5 h-5" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">PDF Statement (.pdf)</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Print-ready financial report with account header, KPI boxes, vector category bar chart, daily spending chart, budget summary, and transaction ledger.
            </p>
          </div>
          <Button variant="secondary" onClick={handlePdf} disabled={busy !== null} className="w-full">
            <FileDown className="w-4 h-4" />
            {busy === 'pdf' ? 'Rendering PDF…' : 'Download PDF (.pdf)'}
          </Button>
        </Card>

        <Card className="p-6 flex flex-col justify-between gap-5">
          <div className="space-y-2.5">
            <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center">
              <FileDown className="w-5 h-5" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">Raw CSV (.csv)</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Clean RFC 4180 spreadsheet export with formula-injection protection for pivot tables, accounting software, or external analysis.
            </p>
          </div>
          <Button variant="outline" onClick={handleCsv} disabled={busy !== null} className="w-full">
            <FileDown className="w-4 h-4" />
            {busy === 'csv' ? 'Preparing CSV…' : 'Download CSV (.csv)'}
          </Button>
        </Card>
      </div>
    </div>
  );
}
