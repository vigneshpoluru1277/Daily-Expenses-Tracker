import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AppSettings,
  AuditLog,
  Budget,
  Category,
  Expense,
  PublicUser,
  UserPreferences,
  UserRole,
  UserStatus,
} from '../src/shared/types.ts';
import { fromCents } from '../src/shared/types.ts';

export interface StoredUser {
  id: string;
  fullName: string;
  email: string; // normalized lowercase
  passwordHash: string; // scrypt:salt:hash
  role: UserRole;
  status: UserStatus;
  emailVerified: boolean;
  preferences: UserPreferences;
  hiddenSystemCategoryIds?: string[];
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface StoredSession {
  id: string;
  tokenHash: string; // SHA-256 of bearer token
  userId: string;
  expiresAt: string;
  createdAt: string;
}

export interface StoredPasswordReset {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  used: boolean;
  createdAt: string;
}

export interface StoredEmailVerification {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  used: boolean;
  createdAt: string;
}

export interface StoredCategory {
  id: string;
  userId: string | null;
  name: string;
  icon: string;
  color: string;
  isArchived: boolean;
  replacesSystemCategoryId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredExpense {
  id: string;
  userId: string;
  categoryId: string;
  title: string;
  amountCents: number;
  expenseDate: string; // YYYY-MM-DD
  expenseTime: string | null;
  paymentMethod: Expense['paymentMethod'];
  comment: string | null;
  receiptFileName: string | null;
  receiptStoredName: string | null;
  receiptMimeType: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredBudget {
  id: string;
  userId: string;
  categoryId: string | null;
  amountCents: number;
  month: number;
  year: number;
  createdAt: string;
  updatedAt: string;
}

export interface DatabaseSchema {
  schemaVersion: number;
  users: StoredUser[];
  sessions: StoredSession[];
  passwordResets: StoredPasswordReset[];
  emailVerifications: StoredEmailVerification[];
  categories: StoredCategory[];
  expenses: StoredExpense[];
  budgets: StoredBudget[];
  auditLogs: AuditLog[];
  settings: AppSettings;
}

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const RECEIPTS_DIR = path.resolve(DATA_DIR, 'receipts');
const DB_FILE = path.resolve(DATA_DIR, 'expenseflow-db.json');

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  currency: 'INR',
  theme: 'light',
  timezone: 'Asia/Kolkata',
  dateFormat: 'DD/MM/YYYY',
  alertThresholds: { warning: 75, critical: 90, exceeded: 100 },
};

const DEFAULT_SYSTEM_CATEGORIES: Array<{ name: string; icon: string; color: string }> = [
  { name: 'Food & Dining', icon: 'utensils', color: '#4F46E5' },
  { name: 'Transportation', icon: 'car', color: '#0284C7' },
  { name: 'Shopping', icon: 'shopping-bag', color: '#DB2777' },
  { name: 'Groceries', icon: 'shopping-cart', color: '#16A34A' },
  { name: 'Rent', icon: 'home', color: '#172554' },
  { name: 'Electricity & Utilities', icon: 'zap', color: '#D97706' },
  { name: 'Entertainment', icon: 'film', color: '#7C3AED' },
  { name: 'Healthcare', icon: 'heart-pulse', color: '#DC2626' },
  { name: 'Education', icon: 'graduation-cap', color: '#2563EB' },
  { name: 'Travel', icon: 'plane', color: '#0D9488' },
  { name: 'Subscriptions', icon: 'repeat', color: '#9333EA' },
  { name: 'Personal Care', icon: 'sparkles', color: '#EA580C' },
  { name: 'Investments', icon: 'trending-up', color: '#65A30D' },
  { name: 'Miscellaneous', icon: 'tag', color: '#475569' },
];

function createInitialDb(): DatabaseSchema {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    users: [],
    sessions: [],
    passwordResets: [],
    emailVerifications: [],
    categories: DEFAULT_SYSTEM_CATEGORIES.map((c, idx) => ({
      id: `sys-cat-${String(idx + 1).padStart(2, '0')}`,
      userId: null,
      name: c.name,
      icon: c.icon,
      color: c.color,
      isArchived: false,
      createdAt: now,
      updatedAt: now,
    })),
    expenses: [],
    budgets: [],
    auditLogs: [],
    settings: {
      appName: 'ExpenseFlow',
      defaultCurrency: 'INR',
      allowPublicRegistration: true,
      defaultMonthlyReportDay: 1,
      fiscalYearStartMonth: 4,
      defaultAlertThresholds: { warning: 75, critical: 90, exceeded: 100 },
      enforceEmailVerificationNotice: true,
      maxReceiptSizeMb: 5,
      updatedAt: now,
    },
  };
}

let cachedDb: DatabaseSchema | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function ensureDirs(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(RECEIPTS_DIR)) fs.mkdirSync(RECEIPTS_DIR, { recursive: true });
}

export function getDb(): DatabaseSchema {
  if (cachedDb) return cachedDb;
  ensureDirs();
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
      const initial = createInitialDb();
      cachedDb = {
        schemaVersion: parsed.schemaVersion ?? 1,
        users: Array.isArray(parsed.users) ? parsed.users : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        passwordResets: Array.isArray(parsed.passwordResets) ? parsed.passwordResets : [],
        emailVerifications: Array.isArray(parsed.emailVerifications) ? parsed.emailVerifications : [],
        categories: Array.isArray(parsed.categories) && parsed.categories.length > 0 ? parsed.categories : initial.categories,
        expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
        budgets: Array.isArray(parsed.budgets) ? parsed.budgets : [],
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
        settings: parsed.settings ? { ...initial.settings, ...parsed.settings } : initial.settings,
      };
      // Ensure expired sessions are pruned on load
      const nowMs = Date.now();
      cachedDb.sessions = cachedDb.sessions.filter((s) => new Date(s.expiresAt).getTime() > nowMs);
      return cachedDb;
    } catch (err) {
      console.error('Failed to read database file, starting fresh backup:', err);
      const backupPath = path.resolve(DATA_DIR, `expenseflow-db.corrupt-${Date.now()}.json`);
      try {
        fs.copyFileSync(DB_FILE, backupPath);
      } catch {
        // ignore backup failure
      }
    }
  }
  cachedDb = createInitialDb();
  persistDbSync(cachedDb);
  return cachedDb;
}

function persistDbSync(db: DatabaseSchema): void {
  ensureDirs();
  const tmpFile = path.resolve(DATA_DIR, `.expenseflow-db.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

export function saveDb(): Promise<void> {
  const db = getDb();
  const snapshot = JSON.stringify(db, null, 2);
  writeQueue = writeQueue
    .then(async () => {
      ensureDirs();
      const tmpFile = path.resolve(DATA_DIR, `.expenseflow-db.${process.pid}.${Date.now()}-${crypto.randomBytes(3).toString('hex')}.tmp`);
      await fs.promises.writeFile(tmpFile, snapshot, 'utf8');
      await fs.promises.rename(tmpFile, DB_FILE);
    })
    .catch((err) => {
      console.error('Error persisting database:', err);
    });
  return writeQueue;
}

export function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    role: user.role,
    status: user.status,
    emailVerified: user.emailVerified,
    preferences: user.preferences,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastLoginAt: user.lastLoginAt,
  };
}

export function enrichExpense(exp: StoredExpense, db: DatabaseSchema): Expense {
  const cat = db.categories.find((c) => c.id === exp.categoryId);
  const owner = db.users.find((u) => u.id === exp.userId);
  return {
    id: exp.id,
    userId: exp.userId,
    categoryId: exp.categoryId,
    title: exp.title,
    amountCents: exp.amountCents,
    amount: fromCents(exp.amountCents),
    expenseDate: exp.expenseDate,
    expenseTime: exp.expenseTime,
    paymentMethod: exp.paymentMethod,
    comment: exp.comment,
    receiptFileName: exp.receiptFileName,
    receiptUrl: exp.receiptStoredName ? `/api/expenses/${encodeURIComponent(exp.id)}/receipt` : null,
    receiptMimeType: exp.receiptMimeType,
    createdAt: exp.createdAt,
    updatedAt: exp.updatedAt,
    categoryName: cat?.name ?? 'Uncategorized',
    categoryColor: cat?.color ?? '#475569',
    categoryIcon: cat?.icon ?? 'tag',
    userName: owner?.fullName ?? 'Unknown User',
    userEmail: owner?.email ?? '',
  };
}

export function enrichCategory(cat: StoredCategory, db: DatabaseSchema, scopeUserId?: string): Category {
  const matching = db.expenses.filter(
    (e) => e.categoryId === cat.id && (scopeUserId ? e.userId === scopeUserId : true)
  );
  const totalSpentCents = matching.reduce((sum, e) => sum + e.amountCents, 0);
  return {
    id: cat.id,
    userId: cat.userId,
    name: cat.name,
    icon: cat.icon,
    color: cat.color,
    isArchived: cat.isArchived,
    createdAt: cat.createdAt,
    updatedAt: cat.updatedAt,
    expenseCount: matching.length,
    totalSpentCents,
  };
}

export function enrichBudget(budget: StoredBudget, db: DatabaseSchema, warningPct = 75, criticalPct = 90): Budget {
  const cat = budget.categoryId ? db.categories.find((c) => c.id === budget.categoryId) : null;
  const monthPrefix = `${budget.year}-${String(budget.month).padStart(2, '0')}`;
  const spentCents = db.expenses
    .filter(
      (e) =>
        e.userId === budget.userId &&
        e.expenseDate.startsWith(monthPrefix) &&
        (budget.categoryId === null || e.categoryId === budget.categoryId)
    )
    .reduce((sum, e) => sum + e.amountCents, 0);
  const remainingCents = budget.amountCents - spentCents;
  const utilizationPct = budget.amountCents > 0 ? Math.round((spentCents / budget.amountCents) * 1000) / 10 : 0;
  let status: Budget['status'] = 'ok';
  if (utilizationPct >= 100) status = 'exceeded';
  else if (utilizationPct >= criticalPct) status = 'critical';
  else if (utilizationPct >= warningPct) status = 'warning';

  return {
    id: budget.id,
    userId: budget.userId,
    categoryId: budget.categoryId,
    amountCents: budget.amountCents,
    amount: fromCents(budget.amountCents),
    month: budget.month,
    year: budget.year,
    createdAt: budget.createdAt,
    updatedAt: budget.updatedAt,
    categoryName: budget.categoryId === null ? 'Overall Monthly Budget' : cat?.name ?? 'Unknown Category',
    categoryColor: budget.categoryId === null ? '#4F46E5' : cat?.color ?? '#475569',
    spentCents,
    spent: fromCents(spentCents),
    remainingCents,
    remaining: fromCents(remainingCents),
    utilizationPct,
    status,
  };
}

export function appendAuditLog(
  admin: StoredUser,
  action: string,
  details: string,
  affectedUser?: StoredUser | null,
  affectedRecordId?: string | null
): AuditLog {
  const db = getDb();
  const entry: AuditLog = {
    id: `aud-${crypto.randomUUID()}`,
    adminId: admin.id,
    adminName: admin.fullName,
    adminEmail: admin.email,
    action,
    affectedUserId: affectedUser?.id ?? null,
    affectedUserEmail: affectedUser?.email ?? null,
    affectedRecordId: affectedRecordId ?? null,
    details,
    createdAt: new Date().toISOString(),
  };
  db.auditLogs.unshift(entry);
  if (db.auditLogs.length > 2000) db.auditLogs.length = 2000;
  return entry;
}

export function generateId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}
