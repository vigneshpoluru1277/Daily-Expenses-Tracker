export type UserRole = 'admin' | 'user';
export type UserStatus = 'active' | 'inactive';

export type PaymentMethod =
  | 'UPI'
  | 'Cash'
  | 'Credit Card'
  | 'Debit Card'
  | 'Net Banking'
  | 'Wallet'
  | 'Bank Transfer'
  | 'Other';

export const PAYMENT_METHODS: PaymentMethod[] = [
  'UPI',
  'Cash',
  'Credit Card',
  'Debit Card',
  'Net Banking',
  'Wallet',
  'Bank Transfer',
  'Other',
];

export const UPI_APPS = ['GPay', 'PhonePe', 'Paytm', 'SuperMoney', 'Other'] as const;
export type UpiAppOption = (typeof UPI_APPS)[number];
export type CreditSourceMethod = 'UPI' | 'Cash';

export function splitUpiAppValue(stored?: string | null): { choice: string; custom: string } {
  const val = (stored ?? '').trim();
  if (!val) return { choice: '', custom: '' };
  if (val === 'GPay' || val === 'PhonePe' || val === 'Paytm' || val === 'SuperMoney') {
    return { choice: val, custom: '' };
  }
  return { choice: 'Other', custom: val };
}

export function resolveUpiAppValue(choice: string, customName: string): string | null {
  if (!choice) return null;
  if (choice === 'Other') {
    const trimmed = customName.trim();
    return trimmed ? trimmed : 'Other';
  }
  return choice;
}

export type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP' | 'JPY' | 'AUD' | 'CAD' | 'SGD';

export interface CurrencyConfig {
  code: CurrencyCode;
  symbol: string;
  label: string;
  locale: string;
}

export const CURRENCIES: Record<CurrencyCode, CurrencyConfig> = {
  INR: { code: 'INR', symbol: '₹', label: 'Indian Rupee (₹)', locale: 'en-IN' },
  USD: { code: 'USD', symbol: '$', label: 'US Dollar ($)', locale: 'en-US' },
  EUR: { code: 'EUR', symbol: '€', label: 'Euro (€)', locale: 'de-DE' },
  GBP: { code: 'GBP', symbol: '£', label: 'British Pound (£)', locale: 'en-GB' },
  JPY: { code: 'JPY', symbol: '¥', label: 'Japanese Yen (¥)', locale: 'ja-JP' },
  AUD: { code: 'AUD', symbol: 'A$', label: 'Australian Dollar (A$)', locale: 'en-AU' },
  CAD: { code: 'CAD', symbol: 'C$', label: 'Canadian Dollar (C$)', locale: 'en-CA' },
  SGD: { code: 'SGD', symbol: 'S$', label: 'Singapore Dollar (S$)', locale: 'en-SG' },
};

export interface AlertThresholds {
  warning: number; // default 75
  critical: number; // default 90
  exceeded: number; // default 100
}

export interface UserPreferences {
  currency: CurrencyCode;
  theme: 'light' | 'dark' | 'system';
  timezone: string;
  dateFormat: 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY';
  alertThresholds: AlertThresholds;
}

export interface PublicUser {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  emailVerified: boolean;
  preferences: UserPreferences;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface Category {
  id: string;
  userId: string | null; // null = system-wide default category
  name: string;
  icon: string;
  color: string;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
  // Computed fields returned by API
  expenseCount?: number;
  totalSpentCents?: number;
}

export interface Expense {
  id: string;
  userId: string;
  categoryId: string;
  title: string;
  amountCents: number; // Exact integer minor units (no floating point drift)
  amount: number; // Derived display number (amountCents / 100)
  expenseDate: string; // YYYY-MM-DD
  expenseTime: string | null; // HH:mm
  paymentMethod: PaymentMethod;
  upiApp?: string | null;
  comment: string | null;
  receiptFileName: string | null;
  receiptUrl: string | null;
  receiptMimeType: string | null;
  createdAt: string;
  updatedAt: string;
  // Enriched join fields
  categoryName?: string;
  categoryColor?: string;
  categoryIcon?: string;
  userName?: string;
  userEmail?: string;
}

export interface Credit {
  id: string;
  userId: string;
  title: string;
  amountCents: number;
  amount: number;
  creditDate: string; // YYYY-MM-DD
  creditTime: string | null; // HH:mm
  receivedVia: CreditSourceMethod;
  upiApp: string | null;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
  userName?: string;
  userEmail?: string;
}

export interface Budget {
  id: string;
  userId: string;
  categoryId: string | null; // null = overall monthly budget
  amountCents: number;
  amount: number;
  month: number; // 1-12
  year: number;
  createdAt: string;
  updatedAt: string;
  // Enriched
  categoryName?: string;
  categoryColor?: string;
  spentCents?: number;
  spent?: number;
  remainingCents?: number;
  remaining?: number;
  utilizationPct?: number;
  status?: 'ok' | 'warning' | 'critical' | 'exceeded';
}

export interface AuditLog {
  id: string;
  adminId: string;
  adminName: string;
  adminEmail: string;
  action: string;
  affectedUserId: string | null;
  affectedUserEmail: string | null;
  affectedRecordId: string | null;
  details: string;
  createdAt: string;
}

export interface AppSettings {
  appName: string;
  defaultCurrency: CurrencyCode;
  allowPublicRegistration: boolean;
  defaultMonthlyReportDay: number;
  fiscalYearStartMonth: number;
  defaultAlertThresholds: AlertThresholds;
  enforceEmailVerificationNotice: boolean;
  maxReceiptSizeMb: number;
  updatedAt: string;
}

export interface CategoryBreakdownItem {
  categoryId: string;
  categoryName: string;
  color: string;
  icon: string;
  totalCents: number;
  total: number;
  count: number;
  percentage: number;
}

export interface DashboardSummary {
  todayTotal: number;
  weekTotal: number;
  monthTotal: number;
  yearTotal: number;
  previousMonthTotal: number;
  monthChangePct: number;
  monthlyBudget: number;
  remainingBudget: number;
  budgetUtilizationPct: number;
  budgetStatus: 'ok' | 'warning' | 'critical' | 'exceeded' | 'unset';
  transactionCount: number;
  monthTransactionCount: number;
  averageDailySpending: number;
  highestCategory: CategoryBreakdownItem | null;
  categoryBreakdown: CategoryBreakdownItem[];
  dailySeries: { date: string; label: string; total: number; count: number; cumulative: number }[];
  monthlySeries: { month: string; label: string; total: number; count: number; [category: string]: string | number }[];
  topCategoriesForStack: { name: string; color: string }[];
  recentTransactions: Expense[];
  budgetAlerts: {
    id: string;
    scope: string;
    level: 'warning' | 'critical' | 'exceeded';
    utilizationPct: number;
    spent: number;
    limit: number;
    message: string;
  }[];
  activeDate: { today: string; month: number; year: number };
  totalCredited?: number;
  totalSpentAllTime?: number;
  availableBalance?: number;
  creditCount?: number;
}

export interface DailyReport {
  date: string;
  total: number;
  count: number;
  previousDayTotal: number;
  changePct: number;
  categoryBreakdown: CategoryBreakdownItem[];
  expenses: Expense[];
  previous7Days: { date: string; label: string; total: number; count: number }[];
}

export interface WeeklyReport {
  weekStart: string;
  weekEnd: string;
  total: number;
  count: number;
  previousWeekTotal: number;
  changePct: number;
  highestDay: { date: string; label: string; total: number } | null;
  lowestDay: { date: string; label: string; total: number } | null;
  dailyBreakdown: { date: string; label: string; total: number; count: number; cumulative: number }[];
  categoryBreakdown: CategoryBreakdownItem[];
  expenses: Expense[];
}

export interface MonthlyReport {
  month: number;
  year: number;
  label: string;
  total: number;
  count: number;
  previousMonthTotal: number;
  changePct: number;
  averageDailySpending: number;
  highestExpense: Expense | null;
  lowestExpense: Expense | null;
  highestCategory: CategoryBreakdownItem | null;
  budgetAmount: number;
  remainingBudget: number;
  utilizationPct: number;
  budgetStatus: 'ok' | 'warning' | 'critical' | 'exceeded' | 'unset';
  categoryBreakdown: CategoryBreakdownItem[];
  dailyTrends: { date: string; label: string; total: number; count: number; cumulative: number }[];
  expenses: Expense[];
}

export interface YearlyReport {
  year: number;
  total: number;
  count: number;
  previousYearTotal: number;
  yoyChangePct: number;
  averageMonthlySpending: number;
  highestMonth: { month: number; label: string; total: number } | null;
  lowestMonth: { month: number; label: string; total: number } | null;
  monthlyBreakdown: { month: number; label: string; total: number; count: number; cumulative: number }[];
  monthlyCategoryStack: { month: string; label: string; [category: string]: string | number }[];
  stackCategories: { name: string; color: string }[];
  categoryBreakdown: CategoryBreakdownItem[];
}

export interface AdminOverviewData {
  totalUsers: number;
  activeUsers: number;
  inactiveUsers: number;
  totalExpensesCount: number;
  totalMoneySpent: number;
  todayTotal: number;
  currentMonthTotal: number;
  avgMonthlyPerUser: number;
  topCategories: CategoryBreakdownItem[];
  recentRegistrations: PublicUser[];
  recentTransactions: Expense[];
  monthlyTrends: { month: string; label: string; total: number; count: number }[];
}

export function formatCurrency(amount: number, currency: CurrencyCode = 'INR'): string {
  const cfg = CURRENCIES[currency] || CURRENCIES.INR;
  const isNegative = amount < 0;
  const abs = Math.abs(amount);
  const formatted = new Intl.NumberFormat(cfg.locale, {
    style: 'currency',
    currency: cfg.code,
    minimumFractionDigits: cfg.code === 'JPY' ? 0 : abs % 1 === 0 ? 0 : 2,
    maximumFractionDigits: cfg.code === 'JPY' ? 0 : 2,
  }).format(abs);
  return isNegative ? `-${formatted}` : formatted;
}

export function toCents(amount: number | string): number {
  const parsed = typeof amount === 'string' ? Number.parseFloat(amount) : amount;
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

export function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

export function formatDateDisplay(isoDate: string, format: 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY' = 'DD/MM/YYYY'): string {
  if (!isoDate) return '';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const [y, m, d] = parts;
  if (format === 'DD/MM/YYYY') return `${d}/${m}/${y}`;
  if (format === 'MM/DD/YYYY') return `${m}/${d}/${y}`;
  return isoDate;
}

export function todayISO(timezone?: string): string {
  try {
    if (timezone) {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      return formatter.format(new Date());
    }
  } catch {
    // fall through to local date
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const CATEGORY_COLOR_PALETTE = [
  '#4F46E5',
  '#16A34A',
  '#D97706',
  '#DC2626',
  '#0284C7',
  '#7C3AED',
  '#DB2777',
  '#0D9488',
  '#EA580C',
  '#475569',
  '#2563EB',
  '#65A30D',
  '#9333EA',
  '#BE123C',
];

export const CATEGORY_ICONS = [
  'utensils',
  'car',
  'shopping-bag',
  'shopping-cart',
  'home',
  'zap',
  'film',
  'heart-pulse',
  'graduation-cap',
  'plane',
  'repeat',
  'sparkles',
  'trending-up',
  'tag',
  'briefcase',
  'coffee',
  'smartphone',
  'gift',
  'shield',
  'wrench',
];
