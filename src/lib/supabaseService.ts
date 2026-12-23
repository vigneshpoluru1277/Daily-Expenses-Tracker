import {
  addDays,
  endOfWeek,
  format,
  getDaysInMonth,
  parseISO,
  startOfWeek,
  subMonths,
} from 'date-fns';
import { supabase } from './supabase.js';
import type {
  AdminOverviewData,
  AlertThresholds,
  AppSettings,
  AuditLog,
  Budget,
  Category,
  CategoryBreakdownItem,
  Credit,
  CreditSourceMethod,
  CurrencyCode,
  DailyReport,
  DashboardSummary,
  Expense,
  MonthlyReport,
  PaymentMethod,
  PublicUser,
  UserPreferences,
  UserRole,
  UserStatus,
  WeeklyReport,
  YearlyReport,
} from '../shared/types.ts';
import { fromCents, todayISO } from '../shared/types.ts';
import {
  buildBrowserCsv,
  buildBrowserExcelBlob,
  downloadBlob,
  type SupabaseExportFilter,
} from './supabaseExports.ts';

// Raw row shapes matching our Supabase PostgreSQL schema
interface DbUserRow {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  email_verified: boolean;
  preferences: UserPreferences | null;
  hidden_system_category_ids: string[] | null;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

interface DbCategoryRow {
  id: string;
  user_id: string | null;
  name: string;
  icon: string;
  color: string;
  is_archived: boolean;
  replaces_system_category_id: string | null;
  created_at: string;
  updated_at: string;
}

interface DbExpenseRow {
  id: string;
  user_id: string;
  category_id: string;
  title: string;
  amount_cents: number | string;
  expense_date: string;
  expense_time: string | null;
  payment_method: PaymentMethod;
  upi_app?: string | null;
  comment: string | null;
  receipt_file_name: string | null;
  receipt_stored_name: string | null;
  receipt_mime_type: string | null;
  created_at: string;
  updated_at: string;
}

interface DbCreditRow {
  id: string;
  user_id: string;
  title: string;
  amount_cents: number | string;
  credit_date: string;
  credit_time: string | null;
  received_via: CreditSourceMethod;
  upi_app: string | null;
  comment: string | null;
  created_at: string;
  updated_at: string;
}

interface DbBudgetRow {
  id: string;
  user_id: string;
  category_id: string | null;
  amount_cents: number | string;
  month: number;
  year: number;
  created_at: string;
  updated_at: string;
}

interface DbAuditLogRow {
  id: string;
  admin_id: string | null;
  admin_name: string;
  admin_email: string;
  action: string;
  affected_user_id: string | null;
  affected_user_email: string | null;
  affected_record_id: string | null;
  details: string;
  created_at: string;
}

interface DbAppSettingsRow {
  id: number;
  app_name: string;
  default_currency: CurrencyCode;
  allow_public_registration: boolean;
  default_monthly_report_day: number;
  fiscal_year_start_month: number;
  default_alert_thresholds: AlertThresholds | null;
  enforce_email_verification_notice: boolean;
  max_receipt_size_mb: number;
  updated_at: string;
}

export class ServiceError extends Error {
  status: number;
  data?: unknown;

  constructor(message: string, status = 400, data?: unknown) {
    super(message);
    this.name = 'ServiceError';
    this.status = status;
    this.data = data;
  }
}

const DEFAULT_PREFERENCES: UserPreferences = {
  currency: 'INR',
  theme: 'light',
  timezone: 'Asia/Kolkata',
  dateFormat: 'DD/MM/YYYY',
  alertThresholds: { warning: 75, critical: 90, exceeded: 100 },
};

const DEFAULT_SETTINGS: AppSettings = {
  appName: 'ExpenseFlow',
  defaultCurrency: 'INR',
  allowPublicRegistration: true,
  defaultMonthlyReportDay: 1,
  fiscalYearStartMonth: 4,
  defaultAlertThresholds: { warning: 75, critical: 90, exceeded: 100 },
  enforceEmailVerificationNotice: true,
  maxReceiptSizeMb: 5,
  updatedAt: new Date().toISOString(),
};

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

let localRevision = 1;
function bumpLocalRevision(): number {
  localRevision += 1;
  return localRevision;
}

function normalizeError(err: { code?: string; message?: string } | null | undefined, fallback: string): ServiceError {
  if (!err) return new ServiceError(fallback, 400);
  const code = err.code ?? '';
  const msg = err.message ?? fallback;
  if (code === '42501' || /row-level security/i.test(msg)) {
    return new ServiceError(
      'Supabase Row Level Security blocked this action. Please run the Supabase RLS & Auth setup SQL script in your Supabase SQL Editor.',
      403
    );
  }
  if (code === '23505') {
    return new ServiceError('A record with that value already exists.', 409);
  }
  if (code === '23503') {
    return new ServiceError('Referenced record does not exist or is still in use.', 409);
  }
  if (code === 'PGRST301' || /jwt expired/i.test(msg)) {
    return new ServiceError('Your session expired. Please sign in again.', 401);
  }
  if (
    code === 'over_email_send_rate_limit' ||
    /email rate limit exceeded|over_email_send_rate_limit|rate limit/i.test(msg)
  ) {
    return new ServiceError(
      'Supabase email sending limit reached (free tier allows only a few emails/hour). To fix this immediately, open Supabase Dashboard → Authentication → Sign In / Providers → Email, turn OFF "Confirm email", and click Save (or connect a Custom SMTP provider).',
      429
    );
  }
  if (code === 'PGRST205' || code === '42P01' || /relation ".*credits" does not exist|could not find the table.*credits/i.test(msg)) {
    return new ServiceError(
      'The "credits" table is not created in Supabase yet. Run the Credits & UPI App SQL script in your Supabase SQL Editor to enable credited amount entries.',
      400
    );
  }
  if (code === 'PGRST204' || /upi_app/i.test(msg)) {
    return new ServiceError(
      'The "upi_app" column is not added to the "expenses" table in Supabase yet. Run the Credits & UPI App SQL script in your Supabase SQL Editor.',
      400
    );
  }
  return new ServiceError(msg || fallback, 400);
}

function mapUser(row: DbUserRow): PublicUser {
  const prefs = row.preferences
    ? {
        ...DEFAULT_PREFERENCES,
        ...row.preferences,
        alertThresholds: {
          ...DEFAULT_PREFERENCES.alertThresholds,
          ...(row.preferences.alertThresholds ?? {}),
        },
      }
    : { ...DEFAULT_PREFERENCES };

  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    status: row.status,
    emailVerified: Boolean(row.email_verified),
    preferences: prefs,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastLoginAt: row.last_login_at ?? undefined,
  };
}

function mapSettings(row: DbAppSettingsRow | null): AppSettings {
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    appName: row.app_name || 'ExpenseFlow',
    defaultCurrency: row.default_currency || 'INR',
    allowPublicRegistration: Boolean(row.allow_public_registration),
    defaultMonthlyReportDay: row.default_monthly_report_day || 1,
    fiscalYearStartMonth: row.fiscal_year_start_month || 4,
    defaultAlertThresholds: {
      ...DEFAULT_SETTINGS.defaultAlertThresholds,
      ...(row.default_alert_thresholds ?? {}),
    },
    enforceEmailVerificationNotice: Boolean(row.enforce_email_verification_notice),
    maxReceiptSizeMb: row.max_receipt_size_mb || 5,
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

function mapAuditLog(row: DbAuditLogRow): AuditLog {
  return {
    id: row.id,
    adminId: row.admin_id ?? '',
    adminName: row.admin_name,
    adminEmail: row.admin_email,
    action: row.action,
    affectedUserId: row.affected_user_id,
    affectedUserEmail: row.affected_user_email,
    affectedRecordId: row.affected_record_id,
    details: row.details,
    createdAt: row.created_at,
  };
}

// Supabase stores exact rupee amounts (e.g., 500 or 150.50).
// Internally we convert to integer paise in memory only to avoid floating-point drift in sums.
function toIntCents(val: number | string | null | undefined): number {
  const n = typeof val === 'string' ? Number(val) : Number(val ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

function toDbRupees(val: unknown): number {
  const n = typeof val === 'string' ? Number.parseFloat(val) : Number(val ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function pctChange(current: number, previous: number): number {
  if (previous === 0) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

async function getCurrentAuthUserRow(): Promise<DbUserRow> {
  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  if (sessionErr || !sessionData.session?.user) {
    throw new ServiceError('Authentication required. Please sign in.', 401);
  }
  const authUser = sessionData.session.user;
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .eq('id', authUser.id)
    .maybeSingle<DbUserRow>();

  if (error) throw normalizeError(error, 'Unable to load user profile.');
  if (data) {
    if (data.status === 'inactive') {
      await supabase.auth.signOut();
      throw new ServiceError('Your account has been deactivated. Contact an administrator.', 403);
    }
    return data;
  }

  // Fallback: auto-create profile row if trigger hasn't created it yet
  const fallbackName =
    String(authUser.user_metadata?.full_name ?? authUser.email?.split('@')[0] ?? 'User').trim() || 'User';
  const insertRow = {
    id: authUser.id,
    full_name: fallbackName.length >= 2 ? fallbackName : 'User',
    email: (authUser.email ?? '').toLowerCase(),
    password_hash: 'supabase-auth',
    role: 'user' as UserRole,
    status: 'active' as UserStatus,
    email_verified: Boolean(authUser.email_confirmed_at),
    preferences: DEFAULT_PREFERENCES,
  };
  const { data: created, error: createErr } = await supabase
    .from('users')
    .insert(insertRow)
    .select('*')
    .single<DbUserRow>();

  if (createErr || !created) {
    throw normalizeError(createErr, 'Unable to initialize your user profile in Supabase.');
  }
  return created;
}

async function fetchSettings(): Promise<AppSettings> {
  const { data } = await supabase
    .from('app_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle<DbAppSettingsRow>();
  return mapSettings(data ?? null);
}

async function fetchAllVisibleCategories(userId: string | null, includeArchived = true): Promise<{
  all: DbCategoryRow[];
  visible: DbCategoryRow[];
}> {
  const { data, error } = await supabase.from('categories').select('*').order('name', { ascending: true });
  if (error) throw normalizeError(error, 'Unable to load categories.');
  const all = (data ?? []) as DbCategoryRow[];

  if (userId === null) {
    return {
      all,
      visible: includeArchived ? all : all.filter((c) => !c.is_archived),
    };
  }

  const { data: ownerRow } = await supabase
    .from('users')
    .select('hidden_system_category_ids')
    .eq('id', userId)
    .maybeSingle<{ hidden_system_category_ids: string[] | null }>();

  const hiddenIds = new Set(ownerRow?.hidden_system_category_ids ?? []);
  const replacedIds = new Set(
    all
      .filter((c) => c.user_id === userId && c.replaces_system_category_id)
      .map((c) => c.replaces_system_category_id!)
  );

  const visible = all.filter((c) => {
    if (!includeArchived && c.is_archived) return false;
    if (c.user_id === null) {
      if (hiddenIds.has(c.id) || replacedIds.has(c.id)) return false;
      return true;
    }
    return c.user_id === userId;
  });

  return { all, visible };
}

async function fetchScopedExpenses(userId: string | null): Promise<DbExpenseRow[]> {
  let query = supabase.from('expenses').select('*').order('expense_date', { ascending: false }).order('created_at', { ascending: false });
  if (userId !== null) query = query.eq('user_id', userId);
  const { data, error } = await query;
  if (error) throw normalizeError(error, 'Unable to load expenses.');
  return (data ?? []) as DbExpenseRow[];
}

async function fetchScopedCredits(userId: string | null, strict = false): Promise<DbCreditRow[]> {
  let query = supabase.from('credits').select('*').order('credit_date', { ascending: false }).order('created_at', { ascending: false });
  if (userId !== null) query = query.eq('user_id', userId);
  const { data, error } = await query;
  if (error) {
    if (strict) throw normalizeError(error, 'Unable to load credited amounts.');
    return [];
  }
  return (data ?? []) as DbCreditRow[];
}

async function fetchScopedBudgets(userId: string | null): Promise<DbBudgetRow[]> {
  let query = supabase.from('budgets').select('*');
  if (userId !== null) query = query.eq('user_id', userId);
  const { data, error } = await query;
  if (error) throw normalizeError(error, 'Unable to load budgets.');
  return (data ?? []) as DbBudgetRow[];
}

async function fetchUsersMap(adminAccess: boolean, selfUser: DbUserRow): Promise<Map<string, DbUserRow>> {
  const map = new Map<string, DbUserRow>();
  map.set(selfUser.id, selfUser);
  if (!adminAccess) return map;
  const { data } = await supabase.from('users').select('*');
  for (const row of (data ?? []) as DbUserRow[]) {
    map.set(row.id, row);
  }
  return map;
}

function enrichExpenseRow(
  exp: DbExpenseRow,
  catMap: Map<string, DbCategoryRow>,
  userMap: Map<string, DbUserRow>
): Expense {
  const cat = catMap.get(exp.category_id);
  const owner = userMap.get(exp.user_id);
  const cents = toIntCents(exp.amount_cents);
  return {
    id: exp.id,
    userId: exp.user_id,
    categoryId: exp.category_id,
    title: exp.title,
    amountCents: cents,
    amount: fromCents(cents),
    expenseDate: exp.expense_date,
    expenseTime: exp.expense_time ? exp.expense_time.slice(0, 5) : null,
    paymentMethod: exp.payment_method,
    upiApp: exp.upi_app ?? null,
    comment: exp.comment,
    receiptFileName: exp.receipt_file_name,
    receiptUrl: exp.receipt_stored_name ? `/api/expenses/${encodeURIComponent(exp.id)}/receipt` : null,
    receiptMimeType: exp.receipt_mime_type,
    createdAt: exp.created_at,
    updatedAt: exp.updated_at,
    categoryName: cat?.name ?? 'Uncategorized',
    categoryColor: cat?.color ?? '#475569',
    categoryIcon: cat?.icon ?? 'tag',
    userName: owner?.full_name ?? 'Unknown User',
    userEmail: owner?.email ?? '',
  };
}

function enrichCreditRow(credit: DbCreditRow, userMap: Map<string, DbUserRow>): Credit {
  const owner = userMap.get(credit.user_id);
  const cents = toIntCents(credit.amount_cents);
  return {
    id: credit.id,
    userId: credit.user_id,
    title: credit.title,
    amountCents: cents,
    amount: fromCents(cents),
    creditDate: credit.credit_date,
    creditTime: credit.credit_time ? credit.credit_time.slice(0, 5) : null,
    receivedVia: credit.received_via,
    upiApp: credit.upi_app ?? null,
    comment: credit.comment,
    createdAt: credit.created_at,
    updatedAt: credit.updated_at,
    userName: owner?.full_name ?? 'Unknown User',
    userEmail: owner?.email ?? '',
  };
}

function buildCategoryBreakdown(expenses: DbExpenseRow[], catMap: Map<string, DbCategoryRow>): CategoryBreakdownItem[] {
  const totalCents = expenses.reduce((sum, e) => sum + toIntCents(e.amount_cents), 0);
  const map = new Map<string, { cents: number; count: number }>();
  for (const e of expenses) {
    const entry = map.get(e.category_id) ?? { cents: 0, count: 0 };
    entry.cents += toIntCents(e.amount_cents);
    entry.count += 1;
    map.set(e.category_id, entry);
  }
  return Array.from(map.entries())
    .map(([categoryId, agg]) => {
      const cat = catMap.get(categoryId);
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

function enrichBudgetRow(
  b: DbBudgetRow,
  expenses: DbExpenseRow[],
  catMap: Map<string, DbCategoryRow>,
  warningPct = 75,
  criticalPct = 90
): Budget {
  const cat = b.category_id ? catMap.get(b.category_id) : null;
  const monthPrefix = `${b.year}-${String(b.month).padStart(2, '0')}`;
  const spentCents = expenses
    .filter(
      (e) =>
        e.user_id === b.user_id &&
        e.expense_date.startsWith(monthPrefix) &&
        (b.category_id === null || e.category_id === b.category_id)
    )
    .reduce((sum, e) => sum + toIntCents(e.amount_cents), 0);
  const amountCents = toIntCents(b.amount_cents);
  const remainingCents = amountCents - spentCents;
  const utilizationPct = amountCents > 0 ? Math.round((spentCents / amountCents) * 1000) / 10 : 0;
  let status: Budget['status'] = 'ok';
  if (utilizationPct >= 100) status = 'exceeded';
  else if (utilizationPct >= criticalPct) status = 'critical';
  else if (utilizationPct >= warningPct) status = 'warning';

  return {
    id: b.id,
    userId: b.user_id,
    categoryId: b.category_id,
    amountCents,
    amount: fromCents(amountCents),
    month: b.month,
    year: b.year,
    createdAt: b.created_at,
    updatedAt: b.updated_at,
    categoryName: b.category_id === null ? 'Overall Monthly Budget' : cat?.name ?? 'Unknown Category',
    categoryColor: b.category_id === null ? '#4F46E5' : cat?.color ?? '#475569',
    spentCents,
    spent: fromCents(spentCents),
    remainingCents,
    remaining: fromCents(remainingCents),
    utilizationPct,
    status,
  };
}

async function appendAuditLog(
  admin: DbUserRow,
  action: string,
  details: string,
  affectedUser?: { id?: string | null; email?: string | null } | null,
  affectedRecordId?: string | null
): Promise<void> {
  await supabase.from('audit_logs').insert({
    admin_id: admin.id,
    admin_name: admin.full_name,
    admin_email: admin.email,
    action,
    affected_user_id: affectedUser?.id ?? null,
    affected_user_email: affectedUser?.email ?? null,
    affected_record_id: affectedRecordId ?? null,
    details,
  });
}

function buildDashboardFromData(
  targetUserId: string | null,
  expenses: DbExpenseRow[],
  budgets: DbBudgetRow[],
  categories: DbCategoryRow[],
  userMap: Map<string, DbUserRow>,
  settings: AppSettings,
  timezone?: string,
  filterCategoryId?: string,
  credits: DbCreditRow[] = []
): DashboardSummary {
  const catMap = new Map(categories.map((c) => [c.id, c]));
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

  const userExpenses = expenses.filter(
    (e) =>
      (targetUserId === null || e.user_id === targetUserId) &&
      (!filterCategoryId || e.category_id === filterCategoryId)
  );

  const todayCents = userExpenses
    .filter((e) => e.expense_date === today)
    .reduce((sum, e) => sum + toIntCents(e.amount_cents), 0);
  const weekCents = userExpenses
    .filter((e) => e.expense_date >= weekStartStr && e.expense_date <= weekEndStr)
    .reduce((sum, e) => sum + toIntCents(e.amount_cents), 0);
  const monthExpenses = userExpenses.filter((e) => e.expense_date.startsWith(monthPrefix));
  const monthCents = monthExpenses.reduce((sum, e) => sum + toIntCents(e.amount_cents), 0);
  const prevMonthCents = userExpenses
    .filter((e) => e.expense_date.startsWith(prevMonthPrefix))
    .reduce((sum, e) => sum + toIntCents(e.amount_cents), 0);
  const yearCents = userExpenses
    .filter((e) => e.expense_date.startsWith(yearPrefix))
    .reduce((sum, e) => sum + toIntCents(e.amount_cents), 0);

  const owner = targetUserId ? userMap.get(targetUserId) : null;
  const thresholds = owner?.preferences?.alertThresholds ?? settings.defaultAlertThresholds;

  const overallBudget = targetUserId
    ? budgets.find((b) => b.user_id === targetUserId && b.category_id === null && b.month === month && b.year === year)
    : undefined;
  const budgetCents = overallBudget ? toIntCents(overallBudget.amount_cents) : 0;
  const remainingCents = budgetCents - monthCents;
  const utilizationPct = budgetCents > 0 ? Math.round((monthCents / budgetCents) * 1000) / 10 : 0;

  let budgetStatus: DashboardSummary['budgetStatus'] = 'unset';
  if (budgetCents > 0) {
    if (utilizationPct >= thresholds.exceeded) budgetStatus = 'exceeded';
    else if (utilizationPct >= thresholds.critical) budgetStatus = 'critical';
    else if (utilizationPct >= thresholds.warning) budgetStatus = 'warning';
    else budgetStatus = 'ok';
  }

  const budgetAlerts: DashboardSummary['budgetAlerts'] = [];
  if (targetUserId) {
    const activeBudgets = budgets.filter((b) => b.user_id === targetUserId && b.month === month && b.year === year);
    for (const b of activeBudgets) {
      const limitCents = toIntCents(b.amount_cents);
      if (limitCents <= 0) continue;
      const scopeExpenses = monthExpenses.filter((e) => b.category_id === null || e.category_id === b.category_id);
      const spentCents = scopeExpenses.reduce((s, e) => s + toIntCents(e.amount_cents), 0);
      const pct = Math.round((spentCents / limitCents) * 1000) / 10;
      const scopeName =
        b.category_id === null
          ? 'Overall monthly budget'
          : catMap.get(b.category_id)?.name ?? 'Category budget';
      if (pct >= thresholds.exceeded) {
        budgetAlerts.push({
          id: b.id, scope: scopeName, level: 'exceeded', utilizationPct: pct,
          spent: fromCents(spentCents), limit: fromCents(limitCents),
          message: `${scopeName} exceeded (${pct}% used).`,
        });
      } else if (pct >= thresholds.critical) {
        budgetAlerts.push({
          id: b.id, scope: scopeName, level: 'critical', utilizationPct: pct,
          spent: fromCents(spentCents), limit: fromCents(limitCents),
          message: `${scopeName} has reached ${pct}% of its limit.`,
        });
      } else if (pct >= thresholds.warning) {
        budgetAlerts.push({
          id: b.id, scope: scopeName, level: 'warning', utilizationPct: pct,
          spent: fromCents(spentCents), limit: fromCents(limitCents),
          message: `${scopeName} is at ${pct}% utilization.`,
        });
      }
    }
  }

  const daysElapsed = Math.max(1, todayDate.getDate());
  const daysInCurrentMonth = getDaysInMonth(todayDate);
  const dailySeries: DashboardSummary['dailySeries'] = [];
  let runningCents = 0;
  for (let d = 1; d <= daysInCurrentMonth; d++) {
    const dateStr = `${monthPrefix}-${String(d).padStart(2, '0')}`;
    const dayMatches = monthExpenses.filter((e) => e.expense_date === dateStr);
    const dayCents = dayMatches.reduce((s, e) => s + toIntCents(e.amount_cents), 0);
    runningCents += dayCents;
    dailySeries.push({
      date: dateStr,
      label: String(d),
      total: fromCents(dayCents),
      count: dayMatches.length,
      cumulative: fromCents(runningCents),
    });
  }

  const categoryBreakdown = buildCategoryBreakdown(monthExpenses, catMap);
  const topCatTotals = buildCategoryBreakdown(userExpenses.filter((e) => e.expense_date.startsWith(yearPrefix)), catMap).slice(0, 5);
  const topCategoriesForStack = topCatTotals.map((c) => ({ name: c.categoryName, color: c.color }));

  const monthlySeries: DashboardSummary['monthlySeries'] = MONTH_NAMES.map((label, idx) => {
    const mStr = `${year}-${String(idx + 1).padStart(2, '0')}`;
    const mExpenses = userExpenses.filter((e) => e.expense_date.startsWith(mStr));
    const totalCents = mExpenses.reduce((s, e) => s + toIntCents(e.amount_cents), 0);
    const row: DashboardSummary['monthlySeries'][number] = {
      month: mStr,
      label,
      total: fromCents(totalCents),
      count: mExpenses.length,
    };
    for (const tc of topCatTotals) {
      const cCents = mExpenses
        .filter((e) => e.category_id === tc.categoryId)
        .reduce((s, e) => s + toIntCents(e.amount_cents), 0);
      row[tc.categoryName] = fromCents(cCents);
    }
    return row;
  });

  const recentTransactions = [...userExpenses]
    .sort((a, b) => b.expense_date.localeCompare(a.expense_date) || b.created_at.localeCompare(a.created_at))
    .slice(0, 8)
    .map((e) => enrichExpenseRow(e, catMap, userMap));

  const scopedCredits = credits.filter((c) => targetUserId === null || c.user_id === targetUserId);
  const totalCreditedCents = scopedCredits.reduce((sum, c) => sum + toIntCents(c.amount_cents), 0);
  const totalSpentAllTimeCents = expenses
    .filter((e) => targetUserId === null || e.user_id === targetUserId)
    .reduce((sum, e) => sum + toIntCents(e.amount_cents), 0);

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
    totalCredited: fromCents(totalCreditedCents),
    totalSpentAllTime: fromCents(totalSpentAllTimeCents),
    availableBalance: fromCents(totalCreditedCents - totalSpentAllTimeCents),
    creditCount: scopedCredits.length,
  };
}

function buildDailyFromData(
  expenses: DbExpenseRow[],
  catMap: Map<string, DbCategoryRow>,
  userMap: Map<string, DbUserRow>,
  dateStr: string,
  categoryId?: string
): DailyReport {
  const baseDate = parseISO(dateStr);
  const prevDateStr = format(addDays(baseDate, -1), 'yyyy-MM-dd');
  const scoped = expenses.filter((e) => !categoryId || e.category_id === categoryId);
  const dayExpenses = scoped
    .filter((e) => e.expense_date === dateStr)
    .sort((a, b) => (b.expense_time ?? '').localeCompare(a.expense_time ?? '') || b.created_at.localeCompare(a.created_at));
  const totalCents = dayExpenses.reduce((s, e) => s + toIntCents(e.amount_cents), 0);
  const prevDayCents = scoped
    .filter((e) => e.expense_date === prevDateStr)
    .reduce((s, e) => s + toIntCents(e.amount_cents), 0);

  const previous7Days: DailyReport['previous7Days'] = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(baseDate, -i);
    const dStr = format(d, 'yyyy-MM-dd');
    const matches = scoped.filter((e) => e.expense_date === dStr);
    previous7Days.push({
      date: dStr,
      label: format(d, 'EEE d'),
      total: fromCents(matches.reduce((s, e) => s + toIntCents(e.amount_cents), 0)),
      count: matches.length,
    });
  }

  return {
    date: dateStr,
    total: fromCents(totalCents),
    count: dayExpenses.length,
    previousDayTotal: fromCents(prevDayCents),
    changePct: pctChange(totalCents, prevDayCents),
    categoryBreakdown: buildCategoryBreakdown(dayExpenses, catMap),
    expenses: dayExpenses.map((e) => enrichExpenseRow(e, catMap, userMap)),
    previous7Days,
  };
}

function buildWeeklyFromData(
  expenses: DbExpenseRow[],
  catMap: Map<string, DbCategoryRow>,
  userMap: Map<string, DbUserRow>,
  anchorDateStr: string,
  categoryId?: string
): WeeklyReport {
  const anchor = parseISO(anchorDateStr);
  const wStart = startOfWeek(anchor, { weekStartsOn: 1 });
  const wEnd = endOfWeek(anchor, { weekStartsOn: 1 });
  const weekStartStr = format(wStart, 'yyyy-MM-dd');
  const weekEndStr = format(wEnd, 'yyyy-MM-dd');
  const prevStartStr = format(addDays(wStart, -7), 'yyyy-MM-dd');
  const prevEndStr = format(addDays(wEnd, -7), 'yyyy-MM-dd');

  const scoped = expenses.filter((e) => !categoryId || e.category_id === categoryId);
  const weekExpenses = scoped
    .filter((e) => e.expense_date >= weekStartStr && e.expense_date <= weekEndStr)
    .sort((a, b) => b.expense_date.localeCompare(a.expense_date));
  const totalCents = weekExpenses.reduce((s, e) => s + toIntCents(e.amount_cents), 0);
  const prevWeekCents = scoped
    .filter((e) => e.expense_date >= prevStartStr && e.expense_date <= prevEndStr)
    .reduce((s, e) => s + toIntCents(e.amount_cents), 0);

  let cumulativeCents = 0;
  const dailyBreakdown: WeeklyReport['dailyBreakdown'] = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(wStart, i);
    const dStr = format(d, 'yyyy-MM-dd');
    const dayMatches = weekExpenses.filter((e) => e.expense_date === dStr);
    const dayCents = dayMatches.reduce((s, e) => s + toIntCents(e.amount_cents), 0);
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
    categoryBreakdown: buildCategoryBreakdown(weekExpenses, catMap),
    expenses: weekExpenses.map((e) => enrichExpenseRow(e, catMap, userMap)),
  };
}

function buildMonthlyFromData(
  targetUserId: string | null,
  expenses: DbExpenseRow[],
  budgets: DbBudgetRow[],
  catMap: Map<string, DbCategoryRow>,
  userMap: Map<string, DbUserRow>,
  settings: AppSettings,
  month: number,
  year: number,
  categoryId?: string
): MonthlyReport {
  const safeMonth = Math.min(12, Math.max(1, month));
  const prefix = `${year}-${String(safeMonth).padStart(2, '0')}`;
  const prevDate = subMonths(new Date(year, safeMonth - 1, 1), 1);
  const prevPrefix = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;

  const scoped = expenses.filter((e) => !categoryId || e.category_id === categoryId);
  const monthExpenses = scoped
    .filter((e) => e.expense_date.startsWith(prefix))
    .sort((a, b) => b.expense_date.localeCompare(a.expense_date));
  const totalCents = monthExpenses.reduce((s, e) => s + toIntCents(e.amount_cents), 0);
  const prevCents = scoped
    .filter((e) => e.expense_date.startsWith(prevPrefix))
    .reduce((s, e) => s + toIntCents(e.amount_cents), 0);

  const daysInMonth = getDaysInMonth(new Date(year, safeMonth - 1, 1));
  const dailyTrends: MonthlyReport['dailyTrends'] = [];
  let runningCents = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const dStr = `${prefix}-${String(d).padStart(2, '0')}`;
    const dayMatches = monthExpenses.filter((e) => e.expense_date === dStr);
    const dayCents = dayMatches.reduce((s, e) => s + toIntCents(e.amount_cents), 0);
    runningCents += dayCents;
    dailyTrends.push({
      date: dStr,
      label: String(d),
      total: fromCents(dayCents),
      count: dayMatches.length,
      cumulative: fromCents(runningCents),
    });
  }

  const byAmountDesc = [...monthExpenses].sort((a, b) => toIntCents(b.amount_cents) - toIntCents(a.amount_cents));
  const highestExpense = byAmountDesc[0] ? enrichExpenseRow(byAmountDesc[0], catMap, userMap) : null;
  const lowestExpense = byAmountDesc.length > 0 ? enrichExpenseRow(byAmountDesc[byAmountDesc.length - 1], catMap, userMap) : null;

  const overallBudget = targetUserId
    ? budgets.find((b) => b.user_id === targetUserId && b.category_id === null && b.month === safeMonth && b.year === year)
    : undefined;
  const budgetCents = overallBudget ? toIntCents(overallBudget.amount_cents) : 0;
  const remainingCents = budgetCents - totalCents;
  const utilizationPct = budgetCents > 0 ? Math.round((totalCents / budgetCents) * 1000) / 10 : 0;

  const owner = targetUserId ? userMap.get(targetUserId) : null;
  const thresholds = owner?.preferences?.alertThresholds ?? settings.defaultAlertThresholds;
  let budgetStatus: MonthlyReport['budgetStatus'] = 'unset';
  if (budgetCents > 0) {
    if (utilizationPct >= thresholds.exceeded) budgetStatus = 'exceeded';
    else if (utilizationPct >= thresholds.critical) budgetStatus = 'critical';
    else if (utilizationPct >= thresholds.warning) budgetStatus = 'warning';
    else budgetStatus = 'ok';
  }

  const categoryBreakdown = buildCategoryBreakdown(monthExpenses, catMap);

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
    expenses: monthExpenses.map((e) => enrichExpenseRow(e, catMap, userMap)),
  };
}

function buildYearlyFromData(
  expenses: DbExpenseRow[],
  catMap: Map<string, DbCategoryRow>,
  year: number,
  categoryId?: string
): YearlyReport {
  const prefix = `${year}-`;
  const prevPrefix = `${year - 1}-`;
  const scoped = expenses.filter((e) => !categoryId || e.category_id === categoryId);
  const yearExpenses = scoped.filter((e) => e.expense_date.startsWith(prefix));
  const totalCents = yearExpenses.reduce((s, e) => s + toIntCents(e.amount_cents), 0);
  const prevYearCents = scoped
    .filter((e) => e.expense_date.startsWith(prevPrefix))
    .reduce((s, e) => s + toIntCents(e.amount_cents), 0);

  const categoryBreakdown = buildCategoryBreakdown(yearExpenses, catMap);
  const topCats = categoryBreakdown.slice(0, 6);

  let cumulativeCents = 0;
  const monthlyBreakdown: YearlyReport['monthlyBreakdown'] = [];
  const monthlyCategoryStack: YearlyReport['monthlyCategoryStack'] = [];

  for (let m = 1; m <= 12; m++) {
    const mPrefix = `${year}-${String(m).padStart(2, '0')}`;
    const mExpenses = yearExpenses.filter((e) => e.expense_date.startsWith(mPrefix));
    const mCents = mExpenses.reduce((s, e) => s + toIntCents(e.amount_cents), 0);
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
        .filter((e) => e.category_id === tc.categoryId)
        .reduce((s, e) => s + toIntCents(e.amount_cents), 0);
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

function parseUrl(rawUrl: string): { path: string; query: URLSearchParams } {
  const [pathPart, queryPart] = rawUrl.split('?');
  return {
    path: pathPart.replace(/\/+$/, '') || '/',
    query: new URLSearchParams(queryPart ?? ''),
  };
}

function parseJsonBody(body: BodyInit | null | undefined): Record<string, unknown> {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      return JSON.parse(body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

export async function restoreSupabaseProfile(): Promise<{ token: string; user: PublicUser } | null> {
  const { data } = await supabase.auth.getSession();
  if (!data.session?.user) return null;
  try {
    const userRow = await getCurrentAuthUserRow();
    return { token: data.session.access_token, user: mapUser(userRow) };
  } catch {
    return null;
  }
}

export async function handleSupabaseRequest<T>(rawUrl: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const { path, query } = parseUrl(rawUrl);

  // =========================================================
  // BOOTSTRAP & AUTH
  // =========================================================
  if (path === '/api/bootstrap/status' && method === 'GET') {
    let hasAdmin = false;
    let allowPublicRegistration = true;
    let defaultCurrency: CurrencyCode = 'INR';
    let appName = 'ExpenseFlow';

    try {
      const { data: rpcAdmin, error: rpcErr } = await supabase.rpc('has_any_admin');
      if (!rpcErr && typeof rpcAdmin === 'boolean') {
        hasAdmin = rpcAdmin;
      }
    } catch {
      // RPC not yet added
    }

    try {
      const settings = await fetchSettings();
      allowPublicRegistration = settings.allowPublicRegistration;
      defaultCurrency = settings.defaultCurrency;
      appName = settings.appName;
    } catch {
      // default settings
    }

    return {
      hasAdmin,
      adminClaimAvailable: !hasAdmin,
      allowPublicRegistration,
      defaultCurrency,
      appName,
    } as T;
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const body = parseJsonBody(init.body);
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    if (!email || !password) throw new ServiceError('Email and password are required.', 400);

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.session || !data.user) {
      throw new ServiceError(error?.message || 'Invalid email or password.', 401);
    }

    const userRow = await getCurrentAuthUserRow();
    await supabase
      .from('users')
      .update({ last_login_at: new Date().toISOString() })
      .eq('id', userRow.id);

    return {
      token: data.session.access_token,
      user: mapUser({ ...userRow, last_login_at: new Date().toISOString() }),
      revision: bumpLocalRevision(),
    } as T;
  }

  if ((path === '/api/auth/register' || path === '/api/bootstrap/claim-admin') && method === 'POST') {
    const isAdminClaim = path === '/api/bootstrap/claim-admin';
    const body = parseJsonBody(init.body);
    const fullName = String(body.fullName ?? '').trim();
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');

    if (fullName.length < 2) throw new ServiceError('Full name must be at least 2 characters.', 400);
    if (!email.includes('@')) throw new ServiceError('Enter a valid email address.', 400);
    if (password.length < 8) throw new ServiceError('Password must be at least 8 characters.', 400);

    if (isAdminClaim) {
      const { data: rpcAdmin } = await supabase.rpc('has_any_admin');
      if (rpcAdmin === true) {
        throw new ServiceError('An admin account already exists. Initial setup is locked.', 403);
      }
    } else {
      const settings = await fetchSettings();
      if (!settings.allowPublicRegistration) {
        throw new ServiceError('Public registration is currently disabled by an administrator.', 403);
      }
    }

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          claim_admin: isAdminClaim,
        },
        emailRedirectTo: window.location.origin,
      },
    });

    if (error || !data.user) {
      throw normalizeError(error, 'Unable to create account.');
    }

    if (!data.session) {
      // Email confirmation enabled in Supabase Auth
      throw new ServiceError(
        'Account created! Please check your email inbox to confirm your address before signing in.',
        202,
        { confirmationRequired: true }
      );
    }

    // Ensure profile row exists (in case trigger hasn't been installed yet)
    const { data: existing } = await supabase
      .from('users')
      .select('*')
      .eq('id', data.user.id)
      .maybeSingle<DbUserRow>();

    let userRow = existing;
    if (!userRow) {
      const { data: inserted, error: insErr } = await supabase
        .from('users')
        .insert({
          id: data.user.id,
          full_name: fullName,
          email,
          password_hash: 'supabase-auth',
          role: isAdminClaim ? 'admin' : 'user',
          status: 'active',
          email_verified: Boolean(data.user.email_confirmed_at),
          preferences: DEFAULT_PREFERENCES,
        })
        .select('*')
        .single<DbUserRow>();
      if (insErr || !inserted) throw normalizeError(insErr, 'Unable to create user profile.');
      userRow = inserted;
    }

    return {
      token: data.session.access_token,
      user: mapUser(userRow),
      revision: bumpLocalRevision(),
    } as T;
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    await supabase.auth.signOut();
    return { message: 'Signed out.' } as T;
  }

  if (path === '/api/auth/forgot-password' && method === 'POST') {
    const body = parseJsonBody(init.body);
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!email) throw new ServiceError('Please enter your email address.', 400);
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin,
    });
    if (error) throw normalizeError(error, 'Unable to send password reset email.');
    return {
      message: 'Password reset link sent to your email address.',
      resetToken: null,
    } as T;
  }

  if (path === '/api/auth/reset-password' && method === 'POST') {
    const body = parseJsonBody(init.body);
    const newPassword = String(body.newPassword ?? '');
    if (newPassword.length < 8) throw new ServiceError('Password must be at least 8 characters.', 400);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw new ServiceError(error.message, 400);
    return { message: 'Password updated successfully.' } as T;
  }

  if (path === '/api/auth/request-verification' && method === 'POST') {
    const me = await getCurrentAuthUserRow();
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: me.email,
      options: { emailRedirectTo: window.location.origin },
    });
    if (error) throw normalizeError(error, 'Unable to send verification email.');
    return {
      message: 'Verification email sent. Please check your inbox.',
      verificationToken: null,
    } as T;
  }

  if (path === '/api/auth/verify-email' && method === 'POST') {
    const me = await getCurrentAuthUserRow();
    const { data: authData } = await supabase.auth.getUser();
    const verified = Boolean(authData.user?.email_confirmed_at);
    if (verified) {
      await supabase.from('users').update({ email_verified: true }).eq('id', me.id);
    }
    return {
      message: verified ? 'Email verified successfully.' : 'Please click the verification link in your email first.',
      user: mapUser({ ...me, email_verified: verified }),
    } as T;
  }

  if (path === '/api/sync/revision' && method === 'GET') {
    return { revision: localRevision } as T;
  }

  // All remaining routes require an authenticated user
  const me = await getCurrentAuthUserRow();
  const isAdmin = me.role === 'admin';

  if (path === '/api/auth/me' && method === 'GET') {
    return { user: mapUser(me), revision: localRevision } as T;
  }

  // =========================================================
  // PROFILE
  // =========================================================
  if (path === '/api/profile' && method === 'PATCH') {
    const body = parseJsonBody(init.body);
    const updates: Record<string, unknown> = {};
    if (typeof body.fullName === 'string' && body.fullName.trim().length >= 2) {
      updates.full_name = body.fullName.trim();
    }
    if (body.preferences && typeof body.preferences === 'object') {
      const currentPrefs = me.preferences ?? DEFAULT_PREFERENCES;
      const incoming = body.preferences as Partial<UserPreferences>;
      updates.preferences = {
        ...currentPrefs,
        ...incoming,
        alertThresholds: {
          ...DEFAULT_PREFERENCES.alertThresholds,
          ...(currentPrefs.alertThresholds ?? {}),
          ...(incoming.alertThresholds ?? {}),
        },
      };
    }
    const { data, error } = await supabase
      .from('users')
      .update(updates)
      .eq('id', me.id)
      .select('*')
      .single<DbUserRow>();
    if (error || !data) throw normalizeError(error, 'Unable to update profile.');
    return { user: mapUser(data), revision: bumpLocalRevision() } as T;
  }

  if (path === '/api/profile/change-password' && method === 'POST') {
    const body = parseJsonBody(init.body);
    const currentPassword = String(body.currentPassword ?? '');
    const newPassword = String(body.newPassword ?? '');
    if (newPassword.length < 8) throw new ServiceError('New password must be at least 8 characters.', 400);
    if (currentPassword) {
      const { error: verifyErr } = await supabase.auth.signInWithPassword({
        email: me.email,
        password: currentPassword,
      });
      if (verifyErr) throw new ServiceError('Current password is incorrect.', 400);
    }
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw new ServiceError(error.message, 400);
    return { message: 'Password updated successfully.' } as T;
  }

  // =========================================================
  // CATEGORIES (with per-user copy-on-write / hide for defaults)
  // =========================================================
  if (path === '/api/categories' && method === 'GET') {
    const includeArchived = query.get('includeArchived') === 'true';
    const userIdParam = query.get('userId');
    const targetUserId = isAdmin && userIdParam === 'all' ? null : isAdmin && userIdParam ? userIdParam : me.id;

    const [{ visible }, expenses] = await Promise.all([
      fetchAllVisibleCategories(targetUserId, includeArchived),
      fetchScopedExpenses(targetUserId),
    ]);

    const enriched: Category[] = visible.map((c) => {
      const matching = expenses.filter((e) => e.category_id === c.id);
      return {
        id: c.id,
        userId: c.user_id,
        name: c.name,
        icon: c.icon,
        color: c.color,
        isArchived: c.is_archived,
        createdAt: c.created_at,
        updatedAt: c.updated_at,
        expenseCount: matching.length,
        totalSpentCents: matching.reduce((s, e) => s + toIntCents(e.amount_cents), 0),
      };
    });

    return { categories: enriched, revision: localRevision } as T;
  }

  if (path === '/api/categories' && method === 'POST') {
    const body = parseJsonBody(init.body);
    const name = String(body.name ?? '').trim();
    if (!name) throw new ServiceError('Category name is required.', 400);
    const icon = String(body.icon ?? 'tag');
    const color = String(body.color ?? '#4F46E5');
    const ownerId = isAdmin && body.isSystemDefault ? null : isAdmin && typeof body.userId === 'string' ? body.userId : me.id;

    const { data, error } = await supabase
      .from('categories')
      .insert({
        user_id: ownerId,
        name,
        icon,
        color,
        is_archived: false,
      })
      .select('*')
      .single<DbCategoryRow>();
    if (error || !data) throw normalizeError(error, 'Unable to create category.');
    if (isAdmin && ownerId === null) {
      await appendAuditLog(me, 'CREATE_SYSTEM_CATEGORY', `Created global category "${name}".`, null, data.id);
    }
    return {
      category: {
        id: data.id,
        userId: data.user_id,
        name: data.name,
        icon: data.icon,
        color: data.color,
        isArchived: data.is_archived,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
        expenseCount: 0,
        totalSpentCents: 0,
      } satisfies Category,
      revision: bumpLocalRevision(),
    } as T;
  }

  const catMatch = path.match(/^\/api\/categories\/([^/]+)$/);
  if (catMatch) {
    const catId = decodeURIComponent(catMatch[1]);
    const { data: cat, error: catErr } = await supabase
      .from('categories')
      .select('*')
      .eq('id', catId)
      .maybeSingle<DbCategoryRow>();
    if (catErr) throw normalizeError(catErr, 'Unable to load category.');
    if (!cat) throw new ServiceError('Category not found.', 404);

    if (method === 'PATCH') {
      const body = parseJsonBody(init.body);
      const nextName = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : cat.name;
      const nextIcon = typeof body.icon === 'string' ? body.icon : cat.icon;
      const nextColor = typeof body.color === 'string' ? body.color : cat.color;
      const nextArchived = typeof body.isArchived === 'boolean' ? body.isArchived : cat.is_archived;

      if (cat.user_id === null && !isAdmin) {
        // Per-user copy-on-write override for default system category
        const { data: cloned, error: cloneErr } = await supabase
          .from('categories')
          .insert({
            user_id: me.id,
            name: nextName,
            icon: nextIcon,
            color: nextColor,
            is_archived: nextArchived,
            replaces_system_category_id: cat.id,
          })
          .select('*')
          .single<DbCategoryRow>();
        if (cloneErr || !cloned) throw normalizeError(cloneErr, 'Unable to update category.');

        // Move user's own expenses and budgets pointing at old system category
        await supabase.from('expenses').update({ category_id: cloned.id }).eq('user_id', me.id).eq('category_id', cat.id);
        await supabase.from('budgets').update({ category_id: cloned.id }).eq('user_id', me.id).eq('category_id', cat.id);

        return {
          category: {
            id: cloned.id,
            userId: cloned.user_id,
            name: cloned.name,
            icon: cloned.icon,
            color: cloned.color,
            isArchived: cloned.is_archived,
            createdAt: cloned.created_at,
            updatedAt: cloned.updated_at,
          } satisfies Category,
          revision: bumpLocalRevision(),
        } as T;
      }

      if (!isAdmin && cat.user_id !== me.id) {
        throw new ServiceError('You do not have permission to edit this category.', 403);
      }

      const { data: updated, error: updErr } = await supabase
        .from('categories')
        .update({ name: nextName, icon: nextIcon, color: nextColor, is_archived: nextArchived })
        .eq('id', cat.id)
        .select('*')
        .single<DbCategoryRow>();
      if (updErr || !updated) throw normalizeError(updErr, 'Unable to update category.');
      return {
        category: {
          id: updated.id,
          userId: updated.user_id,
          name: updated.name,
          icon: updated.icon,
          color: updated.color,
          isArchived: updated.is_archived,
          createdAt: updated.created_at,
          updatedAt: updated.updated_at,
        } satisfies Category,
        revision: bumpLocalRevision(),
      } as T;
    }

    if (method === 'DELETE') {
      const reassignToId = query.get('reassignToId');
      if (!isAdmin && cat.user_id !== null && cat.user_id !== me.id) {
        throw new ServiceError('You do not have permission to delete this category.', 403);
      }

      // Check linked expenses
      let expCheck = supabase.from('expenses').select('id', { count: 'exact', head: true }).eq('category_id', cat.id);
      if (!isAdmin && cat.user_id === null) expCheck = expCheck.eq('user_id', me.id);
      const { count } = await expCheck;

      if ((count ?? 0) > 0) {
        if (!reassignToId) {
          throw new ServiceError(
            `This category has ${count} expense(s). Choose a replacement category to reassign them before deleting.`,
            409
          );
        }
        if (reassignToId === cat.id) {
          throw new ServiceError('Replacement category must be different.', 400);
        }
        let updExp = supabase.from('expenses').update({ category_id: reassignToId }).eq('category_id', cat.id);
        if (!isAdmin) updExp = updExp.eq('user_id', me.id);
        const { error: reassignErr } = await updExp;
        if (reassignErr) throw normalizeError(reassignErr, 'Unable to reassign expenses.');
      }

      if (cat.user_id === null && !isAdmin) {
        // Hide default system category for this user only
        const currentHidden = me.hidden_system_category_ids ?? [];
        if (!currentHidden.includes(cat.id)) {
          await supabase
            .from('users')
            .update({ hidden_system_category_ids: [...currentHidden, cat.id] })
            .eq('id', me.id);
        }
        return { message: 'Category removed from your workspace.', revision: bumpLocalRevision() } as T;
      }

      const { error: delErr } = await supabase.from('categories').delete().eq('id', cat.id);
      if (delErr) throw normalizeError(delErr, 'Unable to delete category.');
      return { message: 'Category deleted.', revision: bumpLocalRevision() } as T;
    }
  }

  // =========================================================
  // EXPENSES & RECEIPTS
  // =========================================================
  if (path === '/api/expenses' && method === 'GET') {
    const userIdParam = query.get('userId');
    const targetUserId = isAdmin && userIdParam === 'all' ? null : isAdmin && userIdParam ? userIdParam : me.id;
    const search = (query.get('search') ?? '').trim().toLowerCase();
    const categoryId = query.get('categoryId') ?? '';
    const startDate = query.get('startDate') ?? '';
    const endDate = query.get('endDate') ?? '';
    const minAmount = query.get('minAmount');
    const maxAmount = query.get('maxAmount');
    const sortBy = query.get('sortBy') ?? 'newest';
    const page = Math.max(1, Number(query.get('page') ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(query.get('pageSize') ?? 20)));

    const [{ all: allCats }, rawExpenses, userMap] = await Promise.all([
      fetchAllVisibleCategories(targetUserId, true),
      fetchScopedExpenses(targetUserId),
      fetchUsersMap(isAdmin, me),
    ]);
    const catMap = new Map(allCats.map((c) => [c.id, c]));

    let filtered = rawExpenses.filter((e) => {
      if (categoryId && e.category_id !== categoryId) return false;
      if (startDate && e.expense_date < startDate) return false;
      if (endDate && e.expense_date > endDate) return false;
      const amt = fromCents(toIntCents(e.amount_cents));
      if (minAmount && amt < Number(minAmount)) return false;
      if (maxAmount && amt > Number(maxAmount)) return false;
      if (search) {
        const catName = catMap.get(e.category_id)?.name ?? '';
        const ownerName = userMap.get(e.user_id)?.full_name ?? '';
        const hay = `${e.title} ${e.comment ?? ''} ${catName} ${ownerName} ${e.payment_method}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    filtered = [...filtered].sort((a, b) => {
      if (sortBy === 'oldest') return a.expense_date.localeCompare(b.expense_date) || a.created_at.localeCompare(b.created_at);
      if (sortBy === 'highest') return toIntCents(b.amount_cents) - toIntCents(a.amount_cents);
      if (sortBy === 'lowest') return toIntCents(a.amount_cents) - toIntCents(b.amount_cents);
      return b.expense_date.localeCompare(a.expense_date) || b.created_at.localeCompare(a.created_at);
    });

    const totalCount = filtered.length;
    const totalAmountCents = filtered.reduce((s, e) => s + toIntCents(e.amount_cents), 0);
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const slice = filtered.slice((page - 1) * pageSize, page * pageSize);

    return {
      expenses: slice.map((e) => enrichExpenseRow(e, catMap, userMap)),
      totalCount,
      totalPages,
      page,
      pageSize,
      totalAmount: fromCents(totalAmountCents),
      revision: localRevision,
    } as T;
  }

  if (path === '/api/expenses' && method === 'POST') {
    const body = parseJsonBody(init.body);
    const title = String(body.title ?? '').trim();
    const categoryId = String(body.categoryId ?? '').trim();
    const dbAmount = toDbRupees(body.amount);
    const expenseDate = String(body.expenseDate ?? todayISO(me.preferences?.timezone));
    const expenseTime = body.expenseTime ? String(body.expenseTime) : null;
    const paymentMethod = (String(body.paymentMethod ?? 'UPI') as PaymentMethod);
    const upiApp = paymentMethod === 'UPI' && body.upiApp ? String(body.upiApp).trim() || null : null;
    const comment = body.comment ? String(body.comment).trim() : null;
    const ownerId = isAdmin && typeof body.userId === 'string' && body.userId ? body.userId : me.id;

    if (!title) throw new ServiceError('Expense title is required.', 400);
    if (!categoryId) throw new ServiceError('Expense category is required.', 400);
    if (dbAmount <= 0) throw new ServiceError('Amount must be greater than zero.', 400);

    const insertPayload: Record<string, unknown> = {
      user_id: ownerId,
      category_id: categoryId,
      title,
      amount_cents: dbAmount,
      expense_date: expenseDate,
      expense_time: expenseTime || null,
      payment_method: paymentMethod,
      comment: comment || null,
    };
    if (upiApp) insertPayload.upi_app = upiApp;

    const { data, error } = await supabase
      .from('expenses')
      .insert(insertPayload)
      .select('*')
      .single<DbExpenseRow>();
    if (error || !data) throw normalizeError(error, 'Unable to save expense.');

    const [{ all: allCats }, userMap] = await Promise.all([
      fetchAllVisibleCategories(null, true),
      fetchUsersMap(isAdmin, me),
    ]);
    const catMap = new Map(allCats.map((c) => [c.id, c]));
    return {
      expense: enrichExpenseRow(data, catMap, userMap),
      revision: bumpLocalRevision(),
    } as T;
  }

  const receiptMatch = path.match(/^\/api\/expenses\/([^/]+)\/receipt$/);
  if (receiptMatch) {
    const expId = decodeURIComponent(receiptMatch[1]);
    const { data: exp, error: expErr } = await supabase
      .from('expenses')
      .select('*')
      .eq('id', expId)
      .maybeSingle<DbExpenseRow>();
    if (expErr) throw normalizeError(expErr, 'Unable to load expense.');
    if (!exp) throw new ServiceError('Expense not found.', 404);
    if (!isAdmin && exp.user_id !== me.id) throw new ServiceError('Forbidden.', 403);

    if (method === 'POST') {
      const formData = init.body instanceof FormData ? init.body : null;
      const file = formData?.get('receipt');
      if (!(file instanceof File)) throw new ServiceError('Receipt file is required.', 400);
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storedName = `${exp.user_id}/${exp.id}/${Date.now()}-${safeName}`;

      const { error: uploadErr } = await supabase.storage
        .from('receipts')
        .upload(storedName, file, { upsert: true, contentType: file.type || 'application/octet-stream' });
      if (uploadErr) {
        throw new ServiceError(
          `Unable to upload receipt to Supabase Storage bucket "receipts": ${uploadErr.message}`,
          400
        );
      }

      const { data: updated, error: updErr } = await supabase
        .from('expenses')
        .update({
          receipt_file_name: file.name,
          receipt_stored_name: storedName,
          receipt_mime_type: file.type || 'application/octet-stream',
        })
        .eq('id', exp.id)
        .select('*')
        .single<DbExpenseRow>();
      if (updErr || !updated) throw normalizeError(updErr, 'Unable to attach receipt.');

      const [{ all: allCats }, userMap] = await Promise.all([
        fetchAllVisibleCategories(null, true),
        fetchUsersMap(isAdmin, me),
      ]);
      return {
        expense: enrichExpenseRow(updated, new Map(allCats.map((c) => [c.id, c])), userMap),
        revision: bumpLocalRevision(),
      } as T;
    }

    if (method === 'DELETE') {
      if (exp.receipt_stored_name) {
        await supabase.storage.from('receipts').remove([exp.receipt_stored_name]);
      }
      await supabase
        .from('expenses')
        .update({ receipt_file_name: null, receipt_stored_name: null, receipt_mime_type: null })
        .eq('id', exp.id);
      return { message: 'Receipt removed.', revision: bumpLocalRevision() } as T;
    }
  }

  const expMatch = path.match(/^\/api\/expenses\/([^/]+)$/);
  if (expMatch) {
    const expId = decodeURIComponent(expMatch[1]);
    const { data: existing, error: loadErr } = await supabase
      .from('expenses')
      .select('*')
      .eq('id', expId)
      .maybeSingle<DbExpenseRow>();
    if (loadErr) throw normalizeError(loadErr, 'Unable to load expense.');
    if (!existing) throw new ServiceError('Expense not found.', 404);
    if (!isAdmin && existing.user_id !== me.id) throw new ServiceError('Forbidden.', 403);

    if (method === 'PATCH') {
      const body = parseJsonBody(init.body);
      const updates: Record<string, unknown> = {};
      if (typeof body.title === 'string' && body.title.trim()) updates.title = body.title.trim();
      if (typeof body.categoryId === 'string' && body.categoryId.trim()) updates.category_id = body.categoryId.trim();
      if (body.amount !== undefined) {
        const dbAmount = toDbRupees(body.amount);
        if (dbAmount <= 0) throw new ServiceError('Amount must be greater than zero.', 400);
        updates.amount_cents = dbAmount;
      }
      if (typeof body.expenseDate === 'string' && body.expenseDate) updates.expense_date = body.expenseDate;
      if (body.expenseTime !== undefined) updates.expense_time = body.expenseTime || null;
      if (typeof body.paymentMethod === 'string') updates.payment_method = body.paymentMethod;
      if (body.upiApp !== undefined) {
        const effectivePm = typeof body.paymentMethod === 'string' ? body.paymentMethod : existing.payment_method;
        updates.upi_app = effectivePm === 'UPI' && body.upiApp ? String(body.upiApp).trim() || null : null;
      }
      if (body.comment !== undefined) updates.comment = body.comment ? String(body.comment).trim() : null;

      const { data: updated, error: updErr } = await supabase
        .from('expenses')
        .update(updates)
        .eq('id', expId)
        .select('*')
        .single<DbExpenseRow>();
      if (updErr || !updated) throw normalizeError(updErr, 'Unable to update expense.');

      const [{ all: allCats }, userMap] = await Promise.all([
        fetchAllVisibleCategories(null, true),
        fetchUsersMap(isAdmin, me),
      ]);
      return {
        expense: enrichExpenseRow(updated, new Map(allCats.map((c) => [c.id, c])), userMap),
        revision: bumpLocalRevision(),
      } as T;
    }

    if (method === 'DELETE') {
      if (existing.receipt_stored_name) {
        await supabase.storage.from('receipts').remove([existing.receipt_stored_name]);
      }
      const { error: delErr } = await supabase.from('expenses').delete().eq('id', expId);
      if (delErr) throw normalizeError(delErr, 'Unable to delete expense.');
      return { message: 'Expense deleted.', revision: bumpLocalRevision() } as T;
    }
  }

  // =========================================================
  // CREDITS / INCOME
  // =========================================================
  if (path === '/api/credits' && method === 'GET') {
    const userIdParam = query.get('userId');
    const targetUserId = isAdmin && userIdParam === 'all' ? null : isAdmin && userIdParam ? userIdParam : me.id;
    const search = (query.get('search') ?? '').trim().toLowerCase();
    const receivedVia = query.get('receivedVia') ?? '';
    const startDate = query.get('startDate') ?? '';
    const endDate = query.get('endDate') ?? '';
    const sortBy = query.get('sortBy') ?? 'newest';

    const [rawCredits, rawExpenses, userMap] = await Promise.all([
      fetchScopedCredits(targetUserId, true),
      fetchScopedExpenses(targetUserId),
      fetchUsersMap(isAdmin, me),
    ]);

    const totalCreditedCents = rawCredits.reduce((s, c) => s + toIntCents(c.amount_cents), 0);
    const totalSpentCents = rawExpenses.reduce((s, e) => s + toIntCents(e.amount_cents), 0);

    let filtered = rawCredits.filter((c) => {
      if (receivedVia && c.received_via !== receivedVia) return false;
      if (startDate && c.credit_date < startDate) return false;
      if (endDate && c.credit_date > endDate) return false;
      if (search) {
        const hay = `${c.title} ${c.comment ?? ''} ${c.received_via} ${c.upi_app ?? ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    filtered = [...filtered].sort((a, b) => {
      if (sortBy === 'oldest') return a.credit_date.localeCompare(b.credit_date) || a.created_at.localeCompare(b.created_at);
      if (sortBy === 'highest') return toIntCents(b.amount_cents) - toIntCents(a.amount_cents);
      if (sortBy === 'lowest') return toIntCents(a.amount_cents) - toIntCents(b.amount_cents);
      return b.credit_date.localeCompare(a.credit_date) || b.created_at.localeCompare(a.created_at);
    });

    return {
      credits: filtered.map((c) => enrichCreditRow(c, userMap)),
      totalCount: filtered.length,
      filteredTotal: fromCents(filtered.reduce((s, c) => s + toIntCents(c.amount_cents), 0)),
      totalCredited: fromCents(totalCreditedCents),
      totalSpent: fromCents(totalSpentCents),
      availableBalance: fromCents(totalCreditedCents - totalSpentCents),
      revision: localRevision,
    } as T;
  }

  if (path === '/api/credits' && method === 'POST') {
    const body = parseJsonBody(init.body);
    const title = String(body.title ?? '').trim();
    const dbAmount = toDbRupees(body.amount);
    const creditDate = String(body.creditDate ?? todayISO(me.preferences?.timezone));
    const creditTime = body.creditTime ? String(body.creditTime) : null;
    const receivedVia: CreditSourceMethod = body.receivedVia === 'Cash' ? 'Cash' : 'UPI';
    const upiApp = receivedVia === 'UPI' && body.upiApp ? String(body.upiApp).trim() || null : null;
    const comment = body.comment ? String(body.comment).trim() : null;

    if (!title) throw new ServiceError('Source / title is required.', 400);
    if (dbAmount <= 0) throw new ServiceError('Amount must be greater than zero.', 400);

    const { data, error } = await supabase
      .from('credits')
      .insert({
        user_id: me.id,
        title,
        amount_cents: dbAmount,
        credit_date: creditDate,
        credit_time: creditTime || null,
        received_via: receivedVia,
        upi_app: upiApp,
        comment: comment || null,
      })
      .select('*')
      .single<DbCreditRow>();
    if (error || !data) throw normalizeError(error, 'Unable to save credited amount.');

    const userMap = await fetchUsersMap(isAdmin, me);
    return {
      credit: enrichCreditRow(data, userMap),
      revision: bumpLocalRevision(),
    } as T;
  }

  const creditMatch = path.match(/^\/api\/credits\/([^/]+)$/);
  if (creditMatch) {
    const creditId = decodeURIComponent(creditMatch[1]);
    const { data: existing, error: loadErr } = await supabase
      .from('credits')
      .select('*')
      .eq('id', creditId)
      .maybeSingle<DbCreditRow>();
    if (loadErr) throw normalizeError(loadErr, 'Unable to load credited entry.');
    if (!existing) throw new ServiceError('Credited entry not found.', 404);
    if (!isAdmin && existing.user_id !== me.id) throw new ServiceError('Forbidden.', 403);

    if (method === 'PATCH') {
      const body = parseJsonBody(init.body);
      const nextVia: CreditSourceMethod =
        body.receivedVia === 'Cash' ? 'Cash' : body.receivedVia === 'UPI' ? 'UPI' : existing.received_via;
      const updates: Record<string, unknown> = { received_via: nextVia };
      if (typeof body.title === 'string' && body.title.trim()) updates.title = body.title.trim();
      if (body.amount !== undefined) {
        const dbAmount = toDbRupees(body.amount);
        if (dbAmount <= 0) throw new ServiceError('Amount must be greater than zero.', 400);
        updates.amount_cents = dbAmount;
      }
      if (typeof body.creditDate === 'string' && body.creditDate) updates.credit_date = body.creditDate;
      if (body.creditTime !== undefined) updates.credit_time = body.creditTime || null;
      if (body.upiApp !== undefined || body.receivedVia !== undefined) {
        updates.upi_app =
          nextVia === 'UPI'
            ? body.upiApp !== undefined
              ? String(body.upiApp ?? '').trim() || null
              : existing.upi_app
            : null;
      }
      if (body.comment !== undefined) updates.comment = body.comment ? String(body.comment).trim() : null;

      const { data: updated, error: updErr } = await supabase
        .from('credits')
        .update(updates)
        .eq('id', creditId)
        .select('*')
        .single<DbCreditRow>();
      if (updErr || !updated) throw normalizeError(updErr, 'Unable to update credited entry.');

      const userMap = await fetchUsersMap(isAdmin, me);
      return {
        credit: enrichCreditRow(updated, userMap),
        revision: bumpLocalRevision(),
      } as T;
    }

    if (method === 'DELETE') {
      const { error: delErr } = await supabase.from('credits').delete().eq('id', creditId);
      if (delErr) throw normalizeError(delErr, 'Unable to delete credited entry.');
      return { message: 'Credited entry deleted.', revision: bumpLocalRevision() } as T;
    }
  }

  // =========================================================
  // BUDGETS
  // =========================================================
  if (path === '/api/budgets' && method === 'GET') {
    const month = Number(query.get('month') ?? 0);
    const year = Number(query.get('year') ?? 0);
    const userIdParam = query.get('userId');
    const targetUserId = isAdmin && userIdParam ? userIdParam : me.id;

    const [budgets, expenses, { all: allCats }] = await Promise.all([
      fetchScopedBudgets(targetUserId),
      fetchScopedExpenses(targetUserId),
      fetchAllVisibleCategories(targetUserId, true),
    ]);
    const catMap = new Map(allCats.map((c) => [c.id, c]));
    const thresholds = me.preferences?.alertThresholds ?? DEFAULT_PREFERENCES.alertThresholds;

    const filtered = budgets.filter(
      (b) => (!month || b.month === month) && (!year || b.year === year)
    );
    return {
      budgets: filtered.map((b) => enrichBudgetRow(b, expenses, catMap, thresholds.warning, thresholds.critical)),
      revision: localRevision,
    } as T;
  }

  if (path === '/api/budgets' && method === 'POST') {
    const body = parseJsonBody(init.body);
    const categoryId = body.categoryId ? String(body.categoryId) : null;
    const dbAmount = toDbRupees(body.amount);
    const month = Math.min(12, Math.max(1, Number(body.month ?? new Date().getMonth() + 1)));
    const year = Number(body.year ?? new Date().getFullYear());
    if (dbAmount <= 0) throw new ServiceError('Budget amount must be greater than zero.', 400);

    let findExisting = supabase
      .from('budgets')
      .select('id')
      .eq('user_id', me.id)
      .eq('month', month)
      .eq('year', year);
    findExisting = categoryId === null ? findExisting.is('category_id', null) : findExisting.eq('category_id', categoryId);
    const { data: existing } = await findExisting.maybeSingle<{ id: string }>();

    if (existing) {
      const { error } = await supabase.from('budgets').update({ amount_cents: dbAmount }).eq('id', existing.id);
      if (error) throw normalizeError(error, 'Unable to update budget.');
    } else {
      const { error } = await supabase.from('budgets').insert({
        user_id: me.id,
        category_id: categoryId,
        amount_cents: dbAmount,
        month,
        year,
      });
      if (error) throw normalizeError(error, 'Unable to save budget.');
    }
    return { revision: bumpLocalRevision() } as T;
  }

  const budgetMatch = path.match(/^\/api\/budgets\/([^/]+)$/);
  if (budgetMatch && method === 'DELETE') {
    const id = decodeURIComponent(budgetMatch[1]);
    let del = supabase.from('budgets').delete().eq('id', id);
    if (!isAdmin) del = del.eq('user_id', me.id);
    const { error } = await del;
    if (error) throw normalizeError(error, 'Unable to delete budget.');
    return { message: 'Budget deleted.', revision: bumpLocalRevision() } as T;
  }

  // =========================================================
  // DASHBOARD & REPORTS
  // =========================================================
  if (path === '/api/dashboard' && method === 'GET') {
    const userIdParam = query.get('userId');
    const targetUserId = isAdmin && userIdParam === 'all' ? null : isAdmin && userIdParam ? userIdParam : me.id;
    const categoryId = query.get('categoryId') || undefined;

    const [expenses, budgets, { all: allCats }, userMap, settings, credits] = await Promise.all([
      fetchScopedExpenses(targetUserId),
      fetchScopedBudgets(targetUserId),
      fetchAllVisibleCategories(null, true),
      fetchUsersMap(isAdmin, me),
      fetchSettings(),
      fetchScopedCredits(targetUserId, false),
    ]);

    return {
      summary: buildDashboardFromData(targetUserId, expenses, budgets, allCats, userMap, settings, me.preferences?.timezone, categoryId, credits),
    } as T;
  }

  if (path.startsWith('/api/reports/') && method === 'GET') {
    const userIdParam = query.get('userId');
    const targetUserId = isAdmin && userIdParam === 'all' ? null : isAdmin && userIdParam ? userIdParam : me.id;
    const categoryId = query.get('categoryId') || undefined;
    const [expenses, budgets, { all: allCats }, userMap, settings] = await Promise.all([
      fetchScopedExpenses(targetUserId),
      fetchScopedBudgets(targetUserId),
      fetchAllVisibleCategories(null, true),
      fetchUsersMap(isAdmin, me),
      fetchSettings(),
    ]);
    const catMap = new Map(allCats.map((c) => [c.id, c]));

    if (path === '/api/reports/daily') {
      const dateStr = query.get('date') || todayISO(me.preferences?.timezone);
      return { report: buildDailyFromData(expenses, catMap, userMap, dateStr, categoryId) } as T;
    }
    if (path === '/api/reports/weekly') {
      const dateStr = query.get('date') || todayISO(me.preferences?.timezone);
      return { report: buildWeeklyFromData(expenses, catMap, userMap, dateStr, categoryId) } as T;
    }
    if (path === '/api/reports/monthly') {
      const now = new Date();
      const month = Number(query.get('month') ?? now.getMonth() + 1);
      const year = Number(query.get('year') ?? now.getFullYear());
      return { report: buildMonthlyFromData(targetUserId, expenses, budgets, catMap, userMap, settings, month, year, categoryId) } as T;
    }
    if (path === '/api/reports/yearly') {
      const year = Number(query.get('year') ?? new Date().getFullYear());
      return { report: buildYearlyFromData(expenses, catMap, year, categoryId) } as T;
    }
  }

  // =========================================================
  // ADMIN CONSOLE
  // =========================================================
  if (path.startsWith('/api/admin/')) {
    if (!isAdmin) throw new ServiceError('Administrator access required.', 403);

    if (path === '/api/admin/overview' && method === 'GET') {
      const [{ data: usersRows }, expenses, { all: allCats }] = await Promise.all([
        supabase.from('users').select('*'),
        fetchScopedExpenses(null),
        fetchAllVisibleCategories(null, true),
      ]);
      const users = (usersRows ?? []) as DbUserRow[];
      const userMap = new Map(users.map((u) => [u.id, u]));
      const catMap = new Map(allCats.map((c) => [c.id, c]));
      const today = todayISO('Asia/Kolkata');
      const year = Number(today.slice(0, 4));
      const monthPrefix = today.slice(0, 7);
      const activeUsers = users.filter((u) => u.status === 'active').length;
      const totalMoneyCents = expenses.reduce((s, e) => s + toIntCents(e.amount_cents), 0);
      const todayCents = expenses.filter((e) => e.expense_date === today).reduce((s, e) => s + toIntCents(e.amount_cents), 0);
      const currentMonthCents = expenses.filter((e) => e.expense_date.startsWith(monthPrefix)).reduce((s, e) => s + toIntCents(e.amount_cents), 0);

      const overview: AdminOverviewData = {
        totalUsers: users.length,
        activeUsers,
        inactiveUsers: users.length - activeUsers,
        totalExpensesCount: expenses.length,
        totalMoneySpent: fromCents(totalMoneyCents),
        todayTotal: fromCents(todayCents),
        currentMonthTotal: fromCents(currentMonthCents),
        avgMonthlyPerUser: activeUsers > 0 ? fromCents(Math.round(currentMonthCents / activeUsers)) : 0,
        topCategories: buildCategoryBreakdown(expenses, catMap).slice(0, 8),
        recentRegistrations: [...users].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6).map(mapUser),
        recentTransactions: [...expenses].slice(0, 10).map((e) => enrichExpenseRow(e, catMap, userMap)),
        monthlyTrends: MONTH_NAMES.map((label, idx) => {
          const mStr = `${year}-${String(idx + 1).padStart(2, '0')}`;
          const mMatches = expenses.filter((e) => e.expense_date.startsWith(mStr));
          return {
            month: mStr,
            label,
            total: fromCents(mMatches.reduce((s, e) => s + toIntCents(e.amount_cents), 0)),
            count: mMatches.length,
          };
        }),
      };
      return { overview } as T;
    }

    if (path === '/api/admin/users' && method === 'GET') {
      const search = (query.get('search') ?? '').trim().toLowerCase();
      const statusFilter = query.get('status') ?? '';
      const page = Math.max(1, Number(query.get('page') ?? 1));
      const pageSize = Math.min(200, Math.max(1, Number(query.get('pageSize') ?? 20)));

      const [{ data: usersRows, error }, expenses] = await Promise.all([
        supabase.from('users').select('*').order('created_at', { ascending: false }),
        fetchScopedExpenses(null),
      ]);
      if (error) throw normalizeError(error, 'Unable to load users.');

      let rows = ((usersRows ?? []) as DbUserRow[]).filter((u) => {
        if (statusFilter && u.status !== statusFilter) return false;
        if (search) {
          const hay = `${u.full_name} ${u.email} ${u.id}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

      const totalCount = rows.length;
      const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
      const slice = rows.slice((page - 1) * pageSize, page * pageSize).map((u) => {
        const uExp = expenses.filter((e) => e.user_id === u.id);
        return {
          ...mapUser(u),
          expenseCount: uExp.length,
          totalSpent: fromCents(uExp.reduce((s, e) => s + toIntCents(e.amount_cents), 0)),
        };
      });

      return { users: slice, totalCount, totalPages, page, pageSize } as T;
    }

    const adminUserResetMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/reset-password$/);
    if (adminUserResetMatch && method === 'POST') {
      const uid = decodeURIComponent(adminUserResetMatch[1]);
      const { data: target } = await supabase.from('users').select('*').eq('id', uid).maybeSingle<DbUserRow>();
      if (!target) throw new ServiceError('User not found.', 404);
      const { error } = await supabase.auth.resetPasswordForEmail(target.email, {
        redirectTo: window.location.origin,
      });
      if (error) throw new ServiceError(error.message, 400);
      await appendAuditLog(me, 'RESET_USER_PASSWORD', `Sent password reset email to ${target.email}.`, target, target.id);
      return { resetToken: 'Email reset link sent via Supabase Auth' } as T;
    }

    const adminUserMatch = path.match(/^\/api\/admin\/users\/([^/]+)$/);
    if (adminUserMatch) {
      const uid = decodeURIComponent(adminUserMatch[1]);
      const { data: target } = await supabase.from('users').select('*').eq('id', uid).maybeSingle<DbUserRow>();
      if (!target) throw new ServiceError('User not found.', 404);

      if (method === 'GET') {
        const [expenses, budgets, { all: allCats }, settings, credits] = await Promise.all([
          fetchScopedExpenses(uid),
          fetchScopedBudgets(uid),
          fetchAllVisibleCategories(null, true),
          fetchSettings(),
          fetchScopedCredits(uid, false),
        ]);
        const userMap = new Map<string, DbUserRow>([[uid, target]]);
        return {
          user: mapUser(target),
          summary: buildDashboardFromData(uid, expenses, budgets, allCats, userMap, settings, target.preferences?.timezone, undefined, credits),
        } as T;
      }

      if (method === 'PATCH') {
        if (target.role === 'admin') {
          throw new ServiceError('Admin accounts are protected and cannot be edited from the website.', 403);
        }
        const body = parseJsonBody(init.body);
        if (body.role !== undefined && body.role !== target.role) {
          throw new ServiceError('User roles cannot be changed from the website.', 403);
        }
        const updates: Record<string, unknown> = {};
        if (typeof body.fullName === 'string' && body.fullName.trim().length >= 2) updates.full_name = body.fullName.trim();
        if (body.status === 'active' || body.status === 'inactive') updates.status = body.status;
        const { data: updated, error } = await supabase.from('users').update(updates).eq('id', uid).select('*').single<DbUserRow>();
        if (error || !updated) throw normalizeError(error, 'Unable to update user.');
        await appendAuditLog(me, 'UPDATE_USER', `Updated user ${target.email}: ${JSON.stringify(updates)}`, target, target.id);
        return { user: mapUser(updated), revision: bumpLocalRevision() } as T;
      }

      if (method === 'DELETE') {
        if (target.role === 'admin') {
          throw new ServiceError('Admin accounts are protected and cannot be deleted from the website.', 403);
        }
        if (uid === me.id) throw new ServiceError('You cannot delete your own admin account.', 400);
        const { error } = await supabase.from('users').delete().eq('id', uid);
        if (error) throw normalizeError(error, 'Unable to delete user.');
        await appendAuditLog(me, 'DELETE_USER', `Deleted user profile ${target.email}.`, null, uid);
        return { message: 'User removed.', revision: bumpLocalRevision() } as T;
      }
    }

    if (path === '/api/admin/settings' && method === 'GET') {
      return { settings: await fetchSettings() } as T;
    }

    if (path === '/api/admin/settings' && method === 'PATCH') {
      const body = parseJsonBody(init.body);
      const current = await fetchSettings();
      const nextThresholds = body.defaultAlertThresholds && typeof body.defaultAlertThresholds === 'object'
        ? { ...current.defaultAlertThresholds, ...(body.defaultAlertThresholds as Partial<AlertThresholds>) }
        : current.defaultAlertThresholds;

      const { data, error } = await supabase
        .from('app_settings')
        .upsert({
          id: 1,
          app_name: typeof body.appName === 'string' ? body.appName.trim() || 'ExpenseFlow' : current.appName,
          default_currency: (body.defaultCurrency as CurrencyCode) ?? current.defaultCurrency,
          allow_public_registration: typeof body.allowPublicRegistration === 'boolean' ? body.allowPublicRegistration : current.allowPublicRegistration,
          default_monthly_report_day: Number(body.defaultMonthlyReportDay ?? current.defaultMonthlyReportDay),
          fiscal_year_start_month: Number(body.fiscalYearStartMonth ?? current.fiscalYearStartMonth),
          default_alert_thresholds: nextThresholds,
          enforce_email_verification_notice: typeof body.enforceEmailVerificationNotice === 'boolean' ? body.enforceEmailVerificationNotice : current.enforceEmailVerificationNotice,
          max_receipt_size_mb: Number(body.maxReceiptSizeMb ?? current.maxReceiptSizeMb),
        })
        .select('*')
        .single<DbAppSettingsRow>();
      if (error) throw normalizeError(error, 'Unable to save settings.');
      await appendAuditLog(me, 'UPDATE_SETTINGS', 'Updated application settings.');
      return { settings: mapSettings(data), revision: bumpLocalRevision() } as T;
    }

    if (path === '/api/admin/audit-logs' && method === 'GET') {
      const page = Math.max(1, Number(query.get('page') ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(query.get('pageSize') ?? 25)));
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;

      const { data, error, count } = await supabase
        .from('audit_logs')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(from, to);
      if (error) throw normalizeError(error, 'Unable to load audit logs.');
      const totalCount = count ?? 0;
      return {
        logs: ((data ?? []) as DbAuditLogRow[]).map(mapAuditLog),
        totalCount,
        totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
        page,
        pageSize,
      } as T;
    }
  }

  throw new ServiceError(`Unsupported endpoint: ${method} ${path}`, 404);
}

export async function handleSupabaseDownload(rawUrl: string, fallbackFileName: string): Promise<void> {
  const { path, query } = parseUrl(rawUrl);
  const me = await getCurrentAuthUserRow();
  const isAdmin = me.role === 'admin';

  if (path === '/api/admin/backup') {
    if (!isAdmin) throw new ServiceError('Administrator access required.', 403);
    const [users, categories, expenses, budgets, auditLogs, settings] = await Promise.all([
      supabase.from('users').select('*'),
      supabase.from('categories').select('*'),
      supabase.from('expenses').select('*'),
      supabase.from('budgets').select('*'),
      supabase.from('audit_logs').select('*'),
      supabase.from('app_settings').select('*'),
    ]);
    const payload = {
      exportedAt: new Date().toISOString(),
      source: 'supabase',
      users: users.data ?? [],
      categories: categories.data ?? [],
      expenses: expenses.data ?? [],
      budgets: budgets.data ?? [],
      auditLogs: auditLogs.data ?? [],
      settings: settings.data ?? [],
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    downloadBlob(blob, fallbackFileName || 'expenseflow-supabase-backup.json');
    return;
  }

  if (path === '/api/exports/csv' || path === '/api/exports/excel') {
    const userIdParam = query.get('userId');
    const targetUserId = isAdmin && userIdParam === 'all' ? null : isAdmin && userIdParam ? userIdParam : me.id;
    const settings = await fetchSettings();
    const filter: SupabaseExportFilter = {
      userId: targetUserId,
      startDate: query.get('startDate') || undefined,
      endDate: query.get('endDate') || undefined,
      month: query.get('month') ? Number(query.get('month')) : undefined,
      year: query.get('year') ? Number(query.get('year')) : undefined,
      categoryId: query.get('categoryId') || undefined,
      currency: (me.preferences?.currency ?? settings.defaultCurrency) as CurrencyCode,
    };

    const [expenses, budgets, { all: allCats }, userMap] = await Promise.all([
      fetchScopedExpenses(targetUserId),
      fetchScopedBudgets(targetUserId),
      fetchAllVisibleCategories(null, true),
      fetchUsersMap(isAdmin, me),
    ]);
    const catMap = new Map(allCats.map((c) => [c.id, c]));

    const filteredRows = expenses.filter((e) => {
      if (filter.categoryId && e.category_id !== filter.categoryId) return false;
      if (filter.startDate && e.expense_date < filter.startDate) return false;
      if (filter.endDate && e.expense_date > filter.endDate) return false;
      if (filter.year && filter.month) {
        if (!e.expense_date.startsWith(`${filter.year}-${String(filter.month).padStart(2, '0')}`)) return false;
      } else if (filter.year && !e.expense_date.startsWith(`${filter.year}-`)) {
        return false;
      }
      return true;
    });

    const enrichedExpenses = filteredRows.map((e) => enrichExpenseRow(e, catMap, userMap));

    if (path === '/api/exports/csv') {
      const csv = buildBrowserCsv(enrichedExpenses, targetUserId === null);
      downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), fallbackFileName);
      return;
    }

    const now = new Date();
    const rYear = filter.year ?? now.getFullYear();
    const rMonth = filter.month ?? now.getMonth() + 1;
    const monthlyReport = buildMonthlyFromData(targetUserId, expenses, budgets, catMap, userMap, settings, rMonth, rYear, filter.categoryId);
    const yearlyReport = buildYearlyFromData(expenses, catMap, rYear, filter.categoryId);
    const thresholds = me.preferences?.alertThresholds ?? settings.defaultAlertThresholds;
    const enrichedBudgets = budgets
      .filter((b) => b.year === rYear)
      .map((b) => ({
        budget: enrichBudgetRow(b, expenses, catMap, thresholds.warning, thresholds.critical),
        userEmail: userMap.get(b.user_id)?.email ?? '',
      }));

    const blob = await buildBrowserExcelBlob({
      filter,
      ownerLabel: targetUserId ? `${userMap.get(targetUserId)?.full_name ?? 'User'} (${userMap.get(targetUserId)?.email ?? ''})` : 'Consolidated All Users',
      expenses: enrichedExpenses,
      monthlyReport,
      yearlyReport,
      budgets: enrichedBudgets,
    });
    downloadBlob(blob, fallbackFileName);
    return;
  }

  throw new ServiceError(`Unsupported download: ${path}`, 404);
}

export async function handleSupabaseBlobUrl(rawUrl: string): Promise<string> {
  const { path } = parseUrl(rawUrl);
  const receiptMatch = path.match(/^\/api\/expenses\/([^/]+)\/receipt$/);
  if (!receiptMatch) throw new ServiceError('Invalid receipt URL.', 400);

  const expId = decodeURIComponent(receiptMatch[1]);
  const { data: exp, error } = await supabase
    .from('expenses')
    .select('receipt_stored_name')
    .eq('id', expId)
    .maybeSingle<{ receipt_stored_name: string | null }>();
  if (error || !exp?.receipt_stored_name) {
    throw new ServiceError('Receipt not found.', 404);
  }

  const { data: fileBlob, error: dlErr } = await supabase.storage
    .from('receipts')
    .download(exp.receipt_stored_name);
  if (dlErr || !fileBlob) {
    throw new ServiceError('Unable to download receipt from Supabase Storage.', 404);
  }
  return URL.createObjectURL(fileBlob);
}
