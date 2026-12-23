import { addDays, format, parseISO, startOfWeek, endOfWeek, getDaysInMonth, subMonths } from 'date-fns';
import type {
  AdminOverviewData,
  CategoryBreakdownItem,
  DailyReport,
  DashboardSummary,
  MonthlyReport,
  WeeklyReport,
  YearlyReport,
} from '../src/shared/types.ts';
import { fromCents, todayISO } from '../src/shared/types.ts';
import { enrichExpense, getDb, toPublicUser, type StoredExpense } from './db.ts';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function pctChange(current: number, previous: number): number {
  if (previous === 0) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function buildCategoryBreakdown(expenses: StoredExpense[]): CategoryBreakdownItem[] {
  const db = getDb();
  const totalCents = expenses.reduce((sum, e) => sum + e.amountCents, 0);
  const map = new Map<string, { cents: number; count: number }>();

  for (const e of expenses) {
    const entry = map.get(e.categoryId) ?? { cents: 0, count: 0 };
    entry.cents += e.amountCents;
    entry.count += 1;
    map.set(e.categoryId, entry);
  }

  return Array.from(map.entries())
    .map(([categoryId, agg]) => {
      const cat = db.categories.find((c) => c.id === categoryId);
      return {
        categoryId,
        categoryName: cat?.name ?? 'Uncategorized',
        color: cat?.color ?? '#475569',
        icon: cat?.icon ?? 'tag',
        totalCents: agg.cents,
        total: fromCents(agg.cents),
        count: agg.count,
        percentage: totalCents > 0 ? Math.round((agg.cents / totalCents) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.totalCents - a.totalCents);
}

export function computeDashboardSummary(userId: string | null, timezone?: string, filterCategoryId?: string): DashboardSummary {
  const db = getDb();
  const today = todayISO(timezone);
  const todayDate = parseISO(today);
  const year = todayDate.getFullYear();
  const month = todayDate.getMonth() + 1;
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
  const prevDate = subMonths(todayDate, 1);
  const prevMonthPrefix = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
  const yearPrefix = `${year}-`;
  const weekStartStr = format(startOfWeek(todayDate, { weekStartsOn: 1 }), 'yyyy-MM-dd');
  const weekEndStr = format(endOfWeek(todayDate, { weekStartsOn: 1 }), 'yyyy-MM-dd');

  const userExpenses = db.expenses.filter(
    (e) =>
      (userId === null || e.userId === userId) &&
      (!filterCategoryId || e.categoryId === filterCategoryId)
  );

  const todayCents = userExpenses
    .filter((e) => e.expenseDate === today)
    .reduce((sum, e) => sum + e.amountCents, 0);

  const weekCents = userExpenses
    .filter((e) => e.expenseDate >= weekStartStr && e.expenseDate <= weekEndStr)
    .reduce((sum, e) => sum + e.amountCents, 0);

  const monthExpenses = userExpenses.filter((e) => e.expenseDate.startsWith(monthPrefix));
  const monthCents = monthExpenses.reduce((sum, e) => sum + e.amountCents, 0);

  const prevMonthCents = userExpenses
    .filter((e) => e.expenseDate.startsWith(prevMonthPrefix))
    .reduce((sum, e) => sum + e.amountCents, 0);

  const yearCents = userExpenses
    .filter((e) => e.expenseDate.startsWith(yearPrefix))
    .reduce((sum, e) => sum + e.amountCents, 0);

  const owner = userId ? db.users.find((u) => u.id === userId) : null;
  const thresholds = owner?.preferences.alertThresholds ?? db.settings.defaultAlertThresholds;

  // Overall budget
  const overallBudget = userId
    ? db.budgets.find((b) => b.userId === userId && b.categoryId === null && b.month === month && b.year === year)
    : undefined;
  const budgetCents = overallBudget?.amountCents ?? 0;
  const remainingCents = budgetCents - monthCents;
  const utilizationPct = budgetCents > 0 ? Math.round((monthCents / budgetCents) * 1000) / 10 : 0;

  let budgetStatus: DashboardSummary['budgetStatus'] = 'unset';
  if (budgetCents > 0) {
    if (utilizationPct >= thresholds.exceeded) budgetStatus = 'exceeded';
    else if (utilizationPct >= thresholds.critical) budgetStatus = 'critical';
    else if (utilizationPct >= thresholds.warning) budgetStatus = 'warning';
    else budgetStatus = 'ok';
  }

  // Budget alerts for overall + category budgets
  const budgetAlerts: DashboardSummary['budgetAlerts'] = [];
  if (userId) {
    const activeBudgets = db.budgets.filter((b) => b.userId === userId && b.month === month && b.year === year);
    for (const b of activeBudgets) {
      const scopeExpenses = monthExpenses.filter((e) => b.categoryId === null || e.categoryId === b.categoryId);
      const spentCents = scopeExpenses.reduce((s, e) => s + e.amountCents, 0);
      if (b.amountCents <= 0) continue;
      const pct = Math.round((spentCents / b.amountCents) * 1000) / 10;
      const scopeName =
        b.categoryId === null
          ? 'Overall monthly budget'
          : db.categories.find((c) => c.id === b.categoryId)?.name ?? 'Category budget';
      if (pct >= thresholds.exceeded) {
        budgetAlerts.push({
          id: b.id,
          scope: scopeName,
          level: 'exceeded',
          utilizationPct: pct,
          spent: fromCents(spentCents),
          limit: fromCents(b.amountCents),
          message: `${scopeName} exceeded (${pct}% used).`,
        });
      } else if (pct >= thresholds.critical) {
        budgetAlerts.push({
          id: b.id,
          scope: scopeName,
          level: 'critical',
          utilizationPct: pct,
          spent: fromCents(spentCents),
          limit: fromCents(b.amountCents),
          message: `${scopeName} has reached ${pct}% of its limit.`,
        });
      } else if (pct >= thresholds.warning) {
        budgetAlerts.push({
          id: b.id,
          scope: scopeName,
          level: 'warning',
          utilizationPct: pct,
          spent: fromCents(spentCents),
          limit: fromCents(b.amountCents),
          message: `${scopeName} is at ${pct}% utilization.`,
        });
      }
    }
  }

  // Daily series for current month
  const daysElapsed = Math.max(1, todayDate.getDate());
  const daysInCurrentMonth = getDaysInMonth(todayDate);
  const dailySeries: DashboardSummary['dailySeries'] = [];
  let runningCents = 0;
  for (let d = 1; d <= daysInCurrentMonth; d++) {
    const dateStr = `${monthPrefix}-${String(d).padStart(2, '0')}`;
    const dayMatches = monthExpenses.filter((e) => e.expenseDate === dateStr);
    const dayCents = dayMatches.reduce((s, e) => s + e.amountCents, 0);
    runningCents += dayCents;
    dailySeries.push({
      date: dateStr,
      label: String(d),
      total: fromCents(dayCents),
      count: dayMatches.length,
      cumulative: fromCents(runningCents),
    });
  }

  // Category breakdown for current month (fall back to all-time only? No — keep strictly current month accurate!)
  const categoryBreakdown = buildCategoryBreakdown(monthExpenses);
  const topCatTotals = buildCategoryBreakdown(userExpenses.filter((e) => e.expenseDate.startsWith(yearPrefix))).slice(0, 5);
  const topCategoriesForStack = topCatTotals.map((c) => ({ name: c.categoryName, color: c.color }));

  // 12-month series for current year with stacked top categories
  const monthlySeries: DashboardSummary['monthlySeries'] = MONTH_NAMES.map((label, idx) => {
    const mStr = `${year}-${String(idx + 1).padStart(2, '0')}`;
    const mExpenses = userExpenses.filter((e) => e.expenseDate.startsWith(mStr));
    const totalCents = mExpenses.reduce((s, e) => s + e.amountCents, 0);
    const row: DashboardSummary['monthlySeries'][number] = {
      month: mStr,
      label,
      total: fromCents(totalCents),
      count: mExpenses.length,
    };
    for (const tc of topCatTotals) {
      const cCents = mExpenses
        .filter((e) => e.categoryId === tc.categoryId)
        .reduce((s, e) => s + e.amountCents, 0);
      row[tc.categoryName] = fromCents(cCents);
    }
    return row;
  });

  const recentTransactions = [...userExpenses]
    .sort((a, b) => {
      if (b.expenseDate !== a.expenseDate) return b.expenseDate.localeCompare(a.expenseDate);
      return b.createdAt.localeCompare(a.createdAt);
    })
    .slice(0, 8)
    .map((e) => enrichExpense(e, db));

  return {
    todayTotal: fromCents(todayCents),
    weekTotal: fromCents(weekCents),
    monthTotal: fromCents(monthCents),
    yearTotal: fromCents(yearCents),
    previousMonthTotal: fromCents(prevMonthCents),
    monthChangePct: pctChange(monthCents, prevMonthCents),
    monthlyBudget: fromCents(budgetCents),
    remainingBudget: fromCents(remainingCents),
    budgetUtilizationPct: utilizationPct,
    budgetStatus,
    transactionCount: userExpenses.length,
    monthTransactionCount: monthExpenses.length,
    averageDailySpending: fromCents(Math.round(monthCents / daysElapsed)),
    highestCategory: categoryBreakdown[0] ?? null,
    categoryBreakdown,
    dailySeries,
    monthlySeries,
    topCategoriesForStack,
    recentTransactions,
    budgetAlerts,
    activeDate: { today, month, year },
  };
}

export function computeDailyReport(userId: string | null, dateStr: string, categoryId?: string): DailyReport {
  const db = getDb();
  const baseDate = parseISO(dateStr);
  const prevDateStr = format(addDays(baseDate, -1), 'yyyy-MM-dd');

  const scoped = db.expenses.filter(
    (e) => (userId === null || e.userId === userId) && (!categoryId || e.categoryId === categoryId)
  );
  const dayExpenses = scoped
    .filter((e) => e.expenseDate === dateStr)
    .sort((a, b) => (b.expenseTime ?? '').localeCompare(a.expenseTime ?? '') || b.createdAt.localeCompare(a.createdAt));
  const totalCents = dayExpenses.reduce((s, e) => s + e.amountCents, 0);
  const prevDayCents = scoped
    .filter((e) => e.expenseDate === prevDateStr)
    .reduce((s, e) => s + e.amountCents, 0);

  const previous7Days: DailyReport['previous7Days'] = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(baseDate, -i);
    const dStr = format(d, 'yyyy-MM-dd');
    const matches = scoped.filter((e) => e.expenseDate === dStr);
    previous7Days.push({
      date: dStr,
      label: format(d, 'EEE d'),
      total: fromCents(matches.reduce((s, e) => s + e.amountCents, 0)),
      count: matches.length,
    });
  }

  return {
    date: dateStr,
    total: fromCents(totalCents),
    count: dayExpenses.length,
    previousDayTotal: fromCents(prevDayCents),
    changePct: pctChange(totalCents, prevDayCents),
    categoryBreakdown: buildCategoryBreakdown(dayExpenses),
    expenses: dayExpenses.map((e) => enrichExpense(e, db)),
    previous7Days,
  };
}

export function computeWeeklyReport(userId: string | null, anchorDateStr: string, categoryId?: string): WeeklyReport {
  const db = getDb();
  const anchor = parseISO(anchorDateStr);
  const wStart = startOfWeek(anchor, { weekStartsOn: 1 });
  const wEnd = endOfWeek(anchor, { weekStartsOn: 1 });
  const weekStartStr = format(wStart, 'yyyy-MM-dd');
  const weekEndStr = format(wEnd, 'yyyy-MM-dd');

  const prevStartStr = format(addDays(wStart, -7), 'yyyy-MM-dd');
  const prevEndStr = format(addDays(wEnd, -7), 'yyyy-MM-dd');

  const scoped = db.expenses.filter(
    (e) => (userId === null || e.userId === userId) && (!categoryId || e.categoryId === categoryId)
  );
  const weekExpenses = scoped
    .filter((e) => e.expenseDate >= weekStartStr && e.expenseDate <= weekEndStr)
    .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));
  const totalCents = weekExpenses.reduce((s, e) => s + e.amountCents, 0);
  const prevWeekCents = scoped
    .filter((e) => e.expenseDate >= prevStartStr && e.expenseDate <= prevEndStr)
    .reduce((s, e) => s + e.amountCents, 0);

  let cumulativeCents = 0;
  const dailyBreakdown: WeeklyReport['dailyBreakdown'] = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(wStart, i);
    const dStr = format(d, 'yyyy-MM-dd');
    const dayMatches = weekExpenses.filter((e) => e.expenseDate === dStr);
    const dayCents = dayMatches.reduce((s, e) => s + e.amountCents, 0);
    cumulativeCents += dayCents;
    dailyBreakdown.push({
      date: dStr,
      label: format(d, 'EEE d'),
      total: fromCents(dayCents),
      count: dayMatches.length,
      cumulative: fromCents(cumulativeCents),
    });
  }

  const withTotals = dailyBreakdown.filter((d) => d.total > 0);
  const highestDay = withTotals.length ? [...withTotals].sort((a, b) => b.total - a.total)[0] : null;
  const lowestDay = withTotals.length ? [...withTotals].sort((a, b) => a.total - b.total)[0] : null;

  return {
    weekStart: weekStartStr,
    weekEnd: weekEndStr,
    total: fromCents(totalCents),
    count: weekExpenses.length,
    previousWeekTotal: fromCents(prevWeekCents),
    changePct: pctChange(totalCents, prevWeekCents),
    highestDay: highestDay ? { date: highestDay.date, label: highestDay.label, total: highestDay.total } : null,
    lowestDay: lowestDay ? { date: lowestDay.date, label: lowestDay.label, total: lowestDay.total } : null,
    dailyBreakdown,
    categoryBreakdown: buildCategoryBreakdown(weekExpenses),
    expenses: weekExpenses.map((e) => enrichExpense(e, db)),
  };
}

export function computeMonthlyReport(
  userId: string | null,
  month: number,
  year: number,
  categoryId?: string
): MonthlyReport {
  const db = getDb();
  const safeMonth = Math.min(12, Math.max(1, month));
  const prefix = `${year}-${String(safeMonth).padStart(2, '0')}`;
  const prevDate = subMonths(new Date(year, safeMonth - 1, 1), 1);
  const prevPrefix = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;

  const scoped = db.expenses.filter(
    (e) => (userId === null || e.userId === userId) && (!categoryId || e.categoryId === categoryId)
  );
  const monthExpenses = scoped
    .filter((e) => e.expenseDate.startsWith(prefix))
    .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));
  const totalCents = monthExpenses.reduce((s, e) => s + e.amountCents, 0);
  const prevCents = scoped
    .filter((e) => e.expenseDate.startsWith(prevPrefix))
    .reduce((s, e) => s + e.amountCents, 0);

  const daysInMonth = getDaysInMonth(new Date(year, safeMonth - 1, 1));
  const dailyTrends: MonthlyReport['dailyTrends'] = [];
  let runningCents = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const dStr = `${prefix}-${String(d).padStart(2, '0')}`;
    const dayMatches = monthExpenses.filter((e) => e.expenseDate === dStr);
    const dayCents = dayMatches.reduce((s, e) => s + e.amountCents, 0);
    runningCents += dayCents;
    dailyTrends.push({
      date: dStr,
      label: String(d),
      total: fromCents(dayCents),
      count: dayMatches.length,
      cumulative: fromCents(runningCents),
    });
  }

  const byAmountDesc = [...monthExpenses].sort((a, b) => b.amountCents - a.amountCents);
  const highestExpense = byAmountDesc[0] ? enrichExpense(byAmountDesc[0], db) : null;
  const lowestExpense = byAmountDesc.length > 0 ? enrichExpense(byAmountDesc[byAmountDesc.length - 1], db) : null;

  const overallBudget = userId
    ? db.budgets.find((b) => b.userId === userId && b.categoryId === null && b.month === safeMonth && b.year === year)
    : undefined;
  const budgetCents = overallBudget?.amountCents ?? 0;
  const remainingCents = budgetCents - totalCents;
  const utilizationPct = budgetCents > 0 ? Math.round((totalCents / budgetCents) * 1000) / 10 : 0;

  const owner = userId ? db.users.find((u) => u.id === userId) : null;
  const thresholds = owner?.preferences.alertThresholds ?? db.settings.defaultAlertThresholds;
  let budgetStatus: MonthlyReport['budgetStatus'] = 'unset';
  if (budgetCents > 0) {
    if (utilizationPct >= thresholds.exceeded) budgetStatus = 'exceeded';
    else if (utilizationPct >= thresholds.critical) budgetStatus = 'critical';
    else if (utilizationPct >= thresholds.warning) budgetStatus = 'warning';
    else budgetStatus = 'ok';
  }

  const categoryBreakdown = buildCategoryBreakdown(monthExpenses);

  return {
    month: safeMonth,
    year,
    label: `${FULL_MONTH_NAMES[safeMonth - 1]} ${year}`,
    total: fromCents(totalCents),
    count: monthExpenses.length,
    previousMonthTotal: fromCents(prevCents),
    changePct: pctChange(totalCents, prevCents),
    averageDailySpending: fromCents(Math.round(totalCents / Math.max(1, daysInMonth))),
    highestExpense,
    lowestExpense,
    highestCategory: categoryBreakdown[0] ?? null,
    budgetAmount: fromCents(budgetCents),
    remainingBudget: fromCents(remainingCents),
    utilizationPct,
    budgetStatus,
    categoryBreakdown,
    dailyTrends,
    expenses: monthExpenses.map((e) => enrichExpense(e, db)),
  };
}

export function computeYearlyReport(userId: string | null, year: number, categoryId?: string): YearlyReport {
  const db = getDb();
  const prefix = `${year}-`;
  const prevPrefix = `${year - 1}-`;

  const scoped = db.expenses.filter(
    (e) => (userId === null || e.userId === userId) && (!categoryId || e.categoryId === categoryId)
  );
  const yearExpenses = scoped.filter((e) => e.expenseDate.startsWith(prefix));
  const totalCents = yearExpenses.reduce((s, e) => s + e.amountCents, 0);
  const prevYearCents = scoped
    .filter((e) => e.expenseDate.startsWith(prevPrefix))
    .reduce((s, e) => s + e.amountCents, 0);

  const categoryBreakdown = buildCategoryBreakdown(yearExpenses);
  const topCats = categoryBreakdown.slice(0, 6);

  let cumulativeCents = 0;
  const monthlyBreakdown: YearlyReport['monthlyBreakdown'] = [];
  const monthlyCategoryStack: YearlyReport['monthlyCategoryStack'] = [];

  for (let m = 1; m <= 12; m++) {
    const mPrefix = `${year}-${String(m).padStart(2, '0')}`;
    const mExpenses = yearExpenses.filter((e) => e.expenseDate.startsWith(mPrefix));
    const mCents = mExpenses.reduce((s, e) => s + e.amountCents, 0);
    cumulativeCents += mCents;
    monthlyBreakdown.push({
      month: m,
      label: MONTH_NAMES[m - 1],
      total: fromCents(mCents),
      count: mExpenses.length,
      cumulative: fromCents(cumulativeCents),
    });

    const stackRow: YearlyReport['monthlyCategoryStack'][number] = {
      month: mPrefix,
      label: MONTH_NAMES[m - 1],
    };
    for (const tc of topCats) {
      const cCents = mExpenses
        .filter((e) => e.categoryId === tc.categoryId)
        .reduce((s, e) => s + e.amountCents, 0);
      stackRow[tc.categoryName] = fromCents(cCents);
    }
    monthlyCategoryStack.push(stackRow);
  }

  const activeMonths = monthlyBreakdown.filter((m) => m.total > 0);
  const highestMonth = activeMonths.length ? [...activeMonths].sort((a, b) => b.total - a.total)[0] : null;
  const lowestMonth = activeMonths.length ? [...activeMonths].sort((a, b) => a.total - b.total)[0] : null;

  return {
    year,
    total: fromCents(totalCents),
    count: yearExpenses.length,
    previousYearTotal: fromCents(prevYearCents),
    yoyChangePct: pctChange(totalCents, prevYearCents),
    averageMonthlySpending: fromCents(Math.round(totalCents / Math.max(1, activeMonths.length || 12))),
    highestMonth: highestMonth ? { month: highestMonth.month, label: FULL_MONTH_NAMES[highestMonth.month - 1], total: highestMonth.total } : null,
    lowestMonth: lowestMonth ? { month: lowestMonth.month, label: FULL_MONTH_NAMES[lowestMonth.month - 1], total: lowestMonth.total } : null,
    monthlyBreakdown,
    monthlyCategoryStack,
    stackCategories: topCats.map((c) => ({ name: c.categoryName, color: c.color })),
    categoryBreakdown,
  };
}

export function computeAdminOverview(): AdminOverviewData {
  const db = getDb();
  const today = todayISO(db.settings.defaultAlertThresholds ? 'Asia/Kolkata' : undefined);
  const year = Number(today.slice(0, 4));
  const monthPrefix = today.slice(0, 7);

  const totalUsers = db.users.length;
  const activeUsers = db.users.filter((u) => u.status === 'active').length;
  const inactiveUsers = totalUsers - activeUsers;

  const totalMoneyCents = db.expenses.reduce((s, e) => s + e.amountCents, 0);
  const todayCents = db.expenses
    .filter((e) => e.expenseDate === today)
    .reduce((s, e) => s + e.amountCents, 0);
  const currentMonthCents = db.expenses
    .filter((e) => e.expenseDate.startsWith(monthPrefix))
    .reduce((s, e) => s + e.amountCents, 0);

  const avgMonthlyPerUser = activeUsers > 0 ? fromCents(Math.round(currentMonthCents / activeUsers)) : 0;

  const topCategories = buildCategoryBreakdown(db.expenses).slice(0, 8);
  const recentRegistrations = [...db.users]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 6)
    .map(toPublicUser);
  const recentTransactions = [...db.expenses]
    .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 10)
    .map((e) => enrichExpense(e, db));

  const monthlyTrends = MONTH_NAMES.map((label, idx) => {
    const mStr = `${year}-${String(idx + 1).padStart(2, '0')}`;
    const mMatches = db.expenses.filter((e) => e.expenseDate.startsWith(mStr));
    return {
      month: mStr,
      label,
      total: fromCents(mMatches.reduce((s, e) => s + e.amountCents, 0)),
      count: mMatches.length,
    };
  });

  return {
    totalUsers,
    activeUsers,
    inactiveUsers,
    totalExpensesCount: db.expenses.length,
    totalMoneySpent: fromCents(totalMoneyCents),
    todayTotal: fromCents(todayCents),
    currentMonthTotal: fromCents(currentMonthCents),
    avgMonthlyPerUser,
    topCategories,
    recentRegistrations,
    recentTransactions,
    monthlyTrends,
  };
}
