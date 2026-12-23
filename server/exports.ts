import ExcelJS from 'exceljs';
import type { CurrencyCode } from '../src/shared/types.ts';
import { CURRENCIES, fromCents } from '../src/shared/types.ts';
import { enrichBudget, enrichExpense, getDb, type StoredExpense } from './db.ts';
import { computeMonthlyReport, computeYearlyReport } from './reports.ts';
import { sanitizeCsvCell } from './security.ts';

export interface ExportFilter {
  userId: string | null; // null = all users (admin consolidated export)
  startDate?: string;
  endDate?: string;
  month?: number;
  year?: number;
  categoryId?: string;
  expenseIds?: string[];
  currency?: CurrencyCode;
}

export function filterExpensesForExport(filter: ExportFilter): StoredExpense[] {
  const db = getDb();
  return db.expenses
    .filter((e) => {
      if (filter.userId !== null && e.userId !== filter.userId) return false;
      if (filter.categoryId && e.categoryId !== filter.categoryId) return false;
      if (filter.expenseIds && filter.expenseIds.length > 0 && !filter.expenseIds.includes(e.id)) return false;
      if (filter.startDate && e.expenseDate < filter.startDate) return false;
      if (filter.endDate && e.expenseDate > filter.endDate) return false;
      if (filter.year && filter.month) {
        const prefix = `${filter.year}-${String(filter.month).padStart(2, '0')}`;
        if (!e.expenseDate.startsWith(prefix)) return false;
      } else if (filter.year) {
        if (!e.expenseDate.startsWith(`${filter.year}-`)) return false;
      }
      return true;
    })
    .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate) || b.createdAt.localeCompare(a.createdAt));
}

export function buildCsvExport(filter: ExportFilter): string {
  const db = getDb();
  const rows = filterExpensesForExport(filter).map((e) => enrichExpense(e, db));
  const includeUser = filter.userId === null;
  const headers = [
    ...(includeUser ? ['User Name', 'User Email'] : []),
    'Date',
    'Time',
    'Title',
    'Category',
    'Amount',
    'Payment Method',
    'Comment',
  ];
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const r of rows) {
    const vals = [
      ...(includeUser ? [r.userName ?? '', r.userEmail ?? ''] : []),
      r.expenseDate,
      r.expenseTime ?? '',
      r.title,
      r.categoryName ?? 'Uncategorized',
      r.amount.toFixed(2),
      r.paymentMethod,
      r.comment ?? '',
    ];
    lines.push(vals.map(sanitizeCsvCell).join(','));
  }
  return lines.join('\r\n');
}

function styleHeaderRow(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF172554' },
  };
  row.alignment = { vertical: 'middle', horizontal: 'left' };
  row.height = 24;
}

export async function buildExcelWorkbook(filter: ExportFilter): Promise<Buffer> {
  const db = getDb();
  const rawExpenses = filterExpensesForExport(filter);
  const enriched = rawExpenses.map((e) => enrichExpense(e, db));
  const currency = filter.currency ?? db.settings.defaultCurrency;
  const currencySymbol = CURRENCIES[currency]?.symbol ?? '₹';
  const numFmt = `"${currencySymbol}"#,##0.00`;
  const includeUser = filter.userId === null;

  const targetDate = new Date();
  const reportYear = filter.year ?? targetDate.getFullYear();
  const reportMonth = filter.month ?? targetDate.getMonth() + 1;
  const monthlyReport = computeMonthlyReport(filter.userId, reportMonth, reportYear, filter.categoryId);
  const yearlyReport = computeYearlyReport(filter.userId, reportYear, filter.categoryId);

  const owner = filter.userId ? db.users.find((u) => u.id === filter.userId) : null;
  const totalAmount = fromCents(rawExpenses.reduce((s, e) => s + e.amountCents, 0));

  const wb = new ExcelJS.Workbook();
  wb.creator = 'ExpenseFlow';
  wb.created = new Date();

  // 1. Dashboard Summary
  const wsSummary = wb.addWorksheet('Dashboard Summary');
  wsSummary.columns = [{ width: 32 }, { width: 28 }];
  const titleRow = wsSummary.addRow(['ExpenseFlow Financial Report', new Date().toISOString().slice(0, 10)]);
  titleRow.font = { bold: true, size: 14, color: { argb: 'FF172554' } };
  wsSummary.addRow(['Report Scope', owner ? `${owner.fullName} (${owner.email})` : 'Consolidated All Users']);
  wsSummary.addRow(['Filter Period', filter.startDate || filter.endDate ? `${filter.startDate ?? 'Start'} to ${filter.endDate ?? 'Present'}` : `${monthlyReport.label} / Year ${reportYear}`]);
  wsSummary.addRow(['Currency', `${currency} (${currencySymbol})`]);
  wsSummary.addRow([]);
  styleHeaderRow(wsSummary.addRow(['Key Metric', 'Value']));
  const addMetric = (label: string, val: number | string, isMoney = false) => {
    const r = wsSummary.addRow([label, val]);
    if (isMoney) r.getCell(2).numFmt = numFmt;
  };
  addMetric('Filtered Total Expenses', totalAmount, true);
  addMetric('Filtered Transaction Count', rawExpenses.length);
  addMetric('Monthly Report Total', monthlyReport.total, true);
  addMetric('Monthly Average Daily Spending', monthlyReport.averageDailySpending, true);
  addMetric('Monthly Budget', monthlyReport.budgetAmount, true);
  addMetric('Monthly Remaining Budget', monthlyReport.remainingBudget, true);
  addMetric('Yearly Report Total', yearlyReport.total, true);
  addMetric('Highest Category (Monthly)', monthlyReport.highestCategory?.categoryName ?? 'None');

  // 2. All Transactions
  const wsTx = wb.addWorksheet('All Transactions');
  const txCols = [
    ...(includeUser ? [{ header: 'User', key: 'userName', width: 22 }, { header: 'Email', key: 'userEmail', width: 26 }] : []),
    { header: 'Date', key: 'expenseDate', width: 14 },
    { header: 'Time', key: 'expenseTime', width: 10 },
    { header: 'Title', key: 'title', width: 28 },
    { header: 'Category', key: 'categoryName', width: 22 },
    { header: 'Amount', key: 'amount', width: 15 },
    { header: 'Payment Method', key: 'paymentMethod', width: 18 },
    { header: 'Comment', key: 'comment', width: 34 },
  ];
  wsTx.columns = txCols;
  styleHeaderRow(wsTx.getRow(1));
  for (const r of enriched) {
    const row = wsTx.addRow({
      userName: r.userName ?? '',
      userEmail: r.userEmail ?? '',
      expenseDate: r.expenseDate,
      expenseTime: r.expenseTime ?? '',
      title: r.title,
      categoryName: r.categoryName ?? 'Uncategorized',
      amount: r.amount,
      paymentMethod: r.paymentMethod,
      comment: r.comment ?? '',
    });
    row.getCell('amount').numFmt = numFmt;
  }

  // 3. Category Summary
  const wsCat = wb.addWorksheet('Category Summary');
  wsCat.columns = [
    { header: 'Category', key: 'name', width: 26 },
    { header: 'Transactions', key: 'count', width: 14 },
    { header: 'Total Amount', key: 'total', width: 16 },
    { header: 'Share (%)', key: 'pct', width: 12 },
  ];
  styleHeaderRow(wsCat.getRow(1));
  const catMap = new Map<string, { name: string; count: number; cents: number }>();
  for (const e of enriched) {
    const key = e.categoryId;
    const prev = catMap.get(key) ?? { name: e.categoryName ?? 'Uncategorized', count: 0, cents: 0 };
    prev.count += 1;
    prev.cents += e.amountCents;
    catMap.set(key, prev);
  }
  const totalCentsFiltered = rawExpenses.reduce((s, e) => s + e.amountCents, 0);
  const catSorted = Array.from(catMap.values()).sort((a, b) => b.cents - a.cents);
  for (const c of catSorted) {
    const r = wsCat.addRow({
      name: c.name,
      count: c.count,
      total: fromCents(c.cents),
      pct: totalCentsFiltered > 0 ? Math.round((c.cents / totalCentsFiltered) * 1000) / 10 : 0,
    });
    r.getCell('total').numFmt = numFmt;
  }

  // 4. Daily Summary
  const wsDaily = wb.addWorksheet('Daily Summary');
  wsDaily.columns = [
    { header: 'Date', key: 'date', width: 16 },
    { header: 'Transactions', key: 'count', width: 14 },
    { header: 'Daily Total', key: 'total', width: 16 },
    { header: 'Cumulative', key: 'cumulative', width: 16 },
  ];
  styleHeaderRow(wsDaily.getRow(1));
  for (const d of monthlyReport.dailyTrends) {
    const r = wsDaily.addRow({ date: d.date, count: d.count, total: d.total, cumulative: d.cumulative });
    r.getCell('total').numFmt = numFmt;
    r.getCell('cumulative').numFmt = numFmt;
  }

  // 5. Monthly Summary
  const wsMonthly = wb.addWorksheet('Monthly Summary');
  wsMonthly.columns = [
    { header: 'Month', key: 'label', width: 16 },
    { header: 'Transactions', key: 'count', width: 14 },
    { header: 'Monthly Total', key: 'total', width: 16 },
    { header: 'Cumulative YTD', key: 'cumulative', width: 18 },
  ];
  styleHeaderRow(wsMonthly.getRow(1));
  for (const m of yearlyReport.monthlyBreakdown) {
    const r = wsMonthly.addRow({ label: `${m.label} ${reportYear}`, count: m.count, total: m.total, cumulative: m.cumulative });
    r.getCell('total').numFmt = numFmt;
    r.getCell('cumulative').numFmt = numFmt;
  }

  // 6. Yearly Summary
  const wsYearly = wb.addWorksheet('Yearly Summary');
  wsYearly.columns = [
    { header: 'Metric', key: 'metric', width: 28 },
    { header: 'Value', key: 'value', width: 20 },
  ];
  styleHeaderRow(wsYearly.getRow(1));
  const yRows: Array<[string, number | string, boolean]> = [
    ['Year', yearlyReport.year, false],
    ['Total Yearly Spending', yearlyReport.total, true],
    ['Previous Year Total', yearlyReport.previousYearTotal, true],
    ['Year-over-Year Change (%)', `${yearlyReport.yoyChangePct}%`, false],
    ['Average Monthly Spending', yearlyReport.averageMonthlySpending, true],
    ['Highest Spending Month', yearlyReport.highestMonth ? `${yearlyReport.highestMonth.label} (${currencySymbol}${yearlyReport.highestMonth.total})` : 'None', false],
    ['Lowest Spending Month', yearlyReport.lowestMonth ? `${yearlyReport.lowestMonth.label} (${currencySymbol}${yearlyReport.lowestMonth.total})` : 'None', false],
    ['Total Transactions', yearlyReport.count, false],
  ];
  for (const [m, v, isMoney] of yRows) {
    const r = wsYearly.addRow({ metric: m, value: v });
    if (isMoney) r.getCell('value').numFmt = numFmt;
  }

  // 7. Budget Report
  const wsBudget = wb.addWorksheet('Budget Report');
  wsBudget.columns = [
    ...(includeUser ? [{ header: 'User Email', key: 'userEmail', width: 26 }] : []),
    { header: 'Scope', key: 'scope', width: 26 },
    { header: 'Month/Year', key: 'period', width: 14 },
    { header: 'Budget Limit', key: 'limit', width: 16 },
    { header: 'Spent', key: 'spent', width: 16 },
    { header: 'Remaining', key: 'remaining', width: 16 },
    { header: 'Utilization (%)', key: 'pct', width: 15 },
    { header: 'Status', key: 'status', width: 14 },
  ];
  styleHeaderRow(wsBudget.getRow(1));
  const relevantBudgets = db.budgets
    .filter((b) => (filter.userId === null || b.userId === filter.userId) && b.year === reportYear)
    .map((b) => {
      const bOwner = db.users.find((u) => u.id === b.userId);
      const t = bOwner?.preferences.alertThresholds ?? db.settings.defaultAlertThresholds;
      return { enriched: enrichBudget(b, db, t.warning, t.critical), userEmail: bOwner?.email ?? '' };
    });
  for (const item of relevantBudgets) {
    const b = item.enriched;
    const r = wsBudget.addRow({
      userEmail: item.userEmail,
      scope: b.categoryName ?? 'Overall',
      period: `${b.month}/${b.year}`,
      limit: b.amount,
      spent: b.spent ?? 0,
      remaining: b.remaining ?? 0,
      pct: b.utilizationPct ?? 0,
      status: (b.status ?? 'ok').toUpperCase(),
    });
    r.getCell('limit').numFmt = numFmt;
    r.getCell('spent').numFmt = numFmt;
    r.getCell('remaining').numFmt = numFmt;
  }

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
