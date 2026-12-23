import ExcelJS from 'exceljs';
import type { Budget, CurrencyCode, Expense, MonthlyReport, YearlyReport } from '../shared/types.ts';
import { CURRENCIES, fromCents } from '../shared/types.ts';

export interface SupabaseExportFilter {
  userId: string | null;
  startDate?: string;
  endDate?: string;
  month?: number;
  year?: number;
  categoryId?: string;
  currency?: CurrencyCode;
}

function sanitizeCsvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}

export function buildBrowserCsv(rows: Expense[], includeUser: boolean): string {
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

function styleHeaderRow(row: ExcelJS.Row): void {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF172554' },
  };
  row.alignment = { vertical: 'middle', horizontal: 'left' };
  row.height = 24;
}

export async function buildBrowserExcelBlob(args: {
  filter: SupabaseExportFilter;
  ownerLabel: string;
  expenses: Expense[];
  monthlyReport: MonthlyReport;
  yearlyReport: YearlyReport;
  budgets: Array<{ budget: Budget; userEmail: string }>;
}): Promise<Blob> {
  const { filter, ownerLabel, expenses, monthlyReport, yearlyReport, budgets } = args;
  const currency = filter.currency ?? 'INR';
  const currencySymbol = CURRENCIES[currency]?.symbol ?? '₹';
  const numFmt = `"${currencySymbol}"#,##0.00`;
  const includeUser = filter.userId === null;
  const totalAmount = fromCents(expenses.reduce((s, e) => s + e.amountCents, 0));

  const wb = new ExcelJS.Workbook();
  wb.creator = 'ExpenseFlow';
  wb.created = new Date();

  // 1. Dashboard Summary
  const wsSummary = wb.addWorksheet('Dashboard Summary');
  wsSummary.columns = [{ width: 32 }, { width: 28 }];
  const titleRow = wsSummary.addRow(['ExpenseFlow Financial Report', new Date().toISOString().slice(0, 10)]);
  titleRow.font = { bold: true, size: 14, color: { argb: 'FF172554' } };
  wsSummary.addRow(['Report Scope', ownerLabel]);
  wsSummary.addRow([
    'Filter Period',
    filter.startDate || filter.endDate
      ? `${filter.startDate ?? 'Start'} to ${filter.endDate ?? 'Present'}`
      : `${monthlyReport.label} / Year ${yearlyReport.year}`,
  ]);
  wsSummary.addRow(['Currency', `${currency} (${currencySymbol})`]);
  wsSummary.addRow([]);
  styleHeaderRow(wsSummary.addRow(['Key Metric', 'Value']));
  const addMetric = (label: string, val: number | string, isMoney = false) => {
    const r = wsSummary.addRow([label, val]);
    if (isMoney) r.getCell(2).numFmt = numFmt;
  };
  addMetric('Filtered Total Expenses', totalAmount, true);
  addMetric('Filtered Transaction Count', expenses.length);
  addMetric('Monthly Report Total', monthlyReport.total, true);
  addMetric('Monthly Average Daily Spending', monthlyReport.averageDailySpending, true);
  addMetric('Monthly Budget', monthlyReport.budgetAmount, true);
  addMetric('Monthly Remaining Budget', monthlyReport.remainingBudget, true);
  addMetric('Yearly Report Total', yearlyReport.total, true);
  addMetric('Highest Category (Monthly)', monthlyReport.highestCategory?.categoryName ?? 'None');

  // 2. All Transactions
  const wsTx = wb.addWorksheet('All Transactions');
  wsTx.columns = [
    ...(includeUser ? [{ header: 'User', key: 'userName', width: 22 }, { header: 'Email', key: 'userEmail', width: 26 }] : []),
    { header: 'Date', key: 'expenseDate', width: 14 },
    { header: 'Time', key: 'expenseTime', width: 10 },
    { header: 'Title', key: 'title', width: 28 },
    { header: 'Category', key: 'categoryName', width: 22 },
    { header: 'Amount', key: 'amount', width: 15 },
    { header: 'Payment Method', key: 'paymentMethod', width: 18 },
    { header: 'Comment', key: 'comment', width: 34 },
  ];
  styleHeaderRow(wsTx.getRow(1));
  for (const r of expenses) {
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
  for (const e of expenses) {
    const prev = catMap.get(e.categoryId) ?? { name: e.categoryName ?? 'Uncategorized', count: 0, cents: 0 };
    prev.count += 1;
    prev.cents += e.amountCents;
    catMap.set(e.categoryId, prev);
  }
  const totalCentsFiltered = expenses.reduce((s, e) => s + e.amountCents, 0);
  for (const c of Array.from(catMap.values()).sort((a, b) => b.cents - a.cents)) {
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
    const r = wsMonthly.addRow({ label: `${m.label} ${yearlyReport.year}`, count: m.count, total: m.total, cumulative: m.cumulative });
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
  for (const item of budgets) {
    const b = item.budget;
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
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
