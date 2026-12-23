import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { CURRENCIES, PAYMENT_METHODS, toCents, todayISO } from './src/shared/types.ts';
import {
  appendAuditLog,
  DEFAULT_USER_PREFERENCES,
  enrichBudget,
  enrichCategory,
  enrichExpense,
  generateId,
  getDb,
  RECEIPTS_DIR,
  saveDb,
  toPublicUser,
} from './server/db.ts';
import {
  bootstrapAdminFromEnv,
  createEmailVerificationToken,
  createPasswordResetToken,
  createSession,
  hashPassword,
  hashTokenStable,
  isEnvAdminConfigured,
  requireAdmin,
  requireAuth,
  resolveReceiptPath,
  revokeAllUserSessions,
  revokeSession,
  verifyPassword,
  type AuthRequest,
} from './server/security.ts';
import {
  computeAdminOverview,
  computeDailyReport,
  computeDashboardSummary,
  computeMonthlyReport,
  computeWeeklyReport,
  computeYearlyReport,
} from './server/reports.ts';
import { buildCsvExport, buildExcelWorkbook, type ExportFilter } from './server/exports.ts';

dotenv.config();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Security headers suitable for iFrame preview
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Initialize DB and optional env-configured admin
getDb();
bootstrapAdminFromEnv();

// Receipt upload config with strict allowlist & path confinement
const ALLOWED_RECEIPT_MIMES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

const receiptUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_RECEIPT_MIMES[file.mimetype]) {
      cb(null, true);
    } else {
      cb(new Error('Only JPG, PNG, WebP, or PDF receipts are allowed.'));
    }
  },
});

// Lightweight server-side change version tracker for live synchronization
let dataRevision = 1;
function bumpRevision(): number {
  dataRevision += 1;
  return dataRevision;
}

// Zod Validation Schemas
const currencyCodes = Object.keys(CURRENCIES) as [keyof typeof CURRENCIES, ...(keyof typeof CURRENCIES)[]];
const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
const timeRegex = /^\d{2}:\d{2}$/;

const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(128),
});

const expenseCreateSchema = z.object({
  title: z.string().trim().min(1).max(140),
  categoryId: z.string().trim().min(1).max(80),
  amount: z.coerce.number().positive().max(1_000_000_000),
  expenseDate: z.string().regex(dateRegex),
  expenseTime: z.string().regex(timeRegex).nullable().optional().or(z.literal('')),
  paymentMethod: z.enum(PAYMENT_METHODS as [typeof PAYMENT_METHODS[number], ...typeof PAYMENT_METHODS[number][]]),
  comment: z.string().trim().max(1000).nullable().optional().or(z.literal('')),
  userId: z.string().trim().optional(), // Only admins may specify userId
});

const categoryCreateSchema = z.object({
  name: z.string().trim().min(1).max(60),
  icon: z.string().trim().min(1).max(40).default('tag'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#4F46E5'),
  isSystem: z.boolean().optional(),
});

const budgetUpsertSchema = z.object({
  categoryId: z.string().trim().nullable().optional(),
  amount: z.coerce.number().positive().max(1_000_000_000),
  month: z.coerce.number().int().min(1).max(12),
  year: z.coerce.number().int().min(2000).max(2100),
});

const preferencesSchema = z.object({
  currency: z.enum(currencyCodes).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  dateFormat: z.enum(['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY']).optional(),
  alertThresholds: z
    .object({
      warning: z.coerce.number().min(10).max(99),
      critical: z.coerce.number().min(15).max(100),
      exceeded: z.coerce.number().min(50).max(200),
    })
    .optional(),
});

function formatZodError(err: z.ZodError): string {
  const first = err.issues[0];
  if (!first) return 'Invalid input.';
  return `${first.path.join('.') || 'Field'}: ${first.message}`;
}

function getEffectiveUserId(req: AuthRequest, requestedUserId?: string): string {
  if (req.currentUser?.role === 'admin' && requestedUserId) {
    return requestedUserId;
  }
  return req.currentUser!.id;
}

// =========================================================
// PUBLIC STATUS & BOOTSTRAP ROUTES
// =========================================================

app.get('/api/bootstrap/status', (_req: Request, res: Response) => {
  const db = getDb();
  const hasAdmin = db.users.some((u) => u.role === 'admin');
  const envAdminConfigured = isEnvAdminConfigured();
  res.json({
    hasAdmin,
    adminClaimAvailable: !hasAdmin && !envAdminConfigured,
    allowPublicRegistration: db.settings.allowPublicRegistration,
    defaultCurrency: db.settings.defaultCurrency,
    appName: db.settings.appName,
  });
});

// One-time first-run admin claim endpoint (locks itself once an admin exists or env admin is set)
app.post('/api/bootstrap/claim-admin', async (req: Request, res: Response) => {
  const db = getDb();
  if (isEnvAdminConfigured() || db.users.some((u) => u.role === 'admin')) {
    res.status(409).json({ error: 'An administrator account is already configured.' });
    return;
  }
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: formatZodError(parsed.error) });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  if (db.users.some((u) => u.email === email)) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }
  const now = new Date().toISOString();
  const adminUser = {
    id: generateId('usr'),
    fullName: parsed.data.fullName,
    email,
    passwordHash: hashPassword(parsed.data.password),
    role: 'admin' as const,
    status: 'active' as const,
    emailVerified: true,
    preferences: { ...DEFAULT_USER_PREFERENCES, currency: db.settings.defaultCurrency },
    createdAt: now,
    updatedAt: now,
    lastLoginAt: now,
  };
  db.users.push(adminUser);
  appendAuditLog(adminUser, 'ADMIN_INITIALIZED', `Initial administrator account claimed by ${email}.`, adminUser, adminUser.id);
  const session = await createSession(adminUser.id);
  bumpRevision();
  res.status(201).json({ token: session.token, user: toPublicUser(adminUser), revision: dataRevision });
});

// =========================================================
// AUTHENTICATION ROUTES
// =========================================================

app.post('/api/auth/register', async (req: Request, res: Response) => {
  const db = getDb();
  if (!db.settings.allowPublicRegistration) {
    res.status(403).json({ error: 'Public registration is currently disabled by an administrator.' });
    return;
  }
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: formatZodError(parsed.error) });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  if (db.users.some((u) => u.email === email)) {
    res.status(409).json({ error: 'An account with this email is already registered.' });
    return;
  }
  const now = new Date().toISOString();
  const newUser = {
    id: generateId('usr'),
    fullName: parsed.data.fullName,
    email,
    passwordHash: hashPassword(parsed.data.password),
    role: 'user' as const,
    status: 'active' as const,
    emailVerified: false,
    preferences: {
      ...DEFAULT_USER_PREFERENCES,
      currency: db.settings.defaultCurrency,
      alertThresholds: { ...db.settings.defaultAlertThresholds },
    },
    createdAt: now,
    updatedAt: now,
    lastLoginAt: now,
  };
  db.users.push(newUser);
  const verify = await createEmailVerificationToken(newUser.id);
  const session = await createSession(newUser.id);
  bumpRevision();

  res.status(201).json({
    token: session.token,
    user: toPublicUser(newUser),
    verificationToken: verify.token, // Returned in local preview since SMTP is not configured
    revision: dataRevision,
  });
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: formatZodError(parsed.error) });
    return;
  }
  const db = getDb();
  const email = parsed.data.email.toLowerCase();
  const user = db.users.find((u) => u.email === email);
  if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  if (user.status !== 'active') {
    res.status(403).json({ error: 'This account is currently deactivated. Please contact an administrator.' });
    return;
  }
  user.lastLoginAt = new Date().toISOString();
  user.updatedAt = user.lastLoginAt;
  const session = await createSession(user.id);
  res.json({ token: session.token, user: toPublicUser(user), revision: dataRevision });
});

app.post('/api/auth/logout', requireAuth, async (req: AuthRequest, res: Response) => {
  if (req.sessionToken) {
    await revokeSession(req.sessionToken);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthRequest, res: Response) => {
  const db = getDb();
  res.json({
    user: toPublicUser(req.currentUser!),
    settings: {
      appName: db.settings.appName,
      defaultCurrency: db.settings.defaultCurrency,
      enforceEmailVerificationNotice: db.settings.enforceEmailVerificationNotice,
      maxReceiptSizeMb: db.settings.maxReceiptSizeMb,
    },
    revision: dataRevision,
  });
});

app.get('/api/sync/revision', requireAuth, (_req: AuthRequest, res: Response) => {
  res.json({ revision: dataRevision });
});

app.post('/api/auth/forgot-password', async (req: Request, res: Response) => {
  const schema = z.object({ email: z.string().trim().email() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  const db = getDb();
  const user = db.users.find((u) => u.email === parsed.data.email.toLowerCase());
  if (!user) {
    res.json({
      message: 'If an account matches that email, a password reset link has been generated.',
      resetToken: null,
    });
    return;
  }
  const reset = await createPasswordResetToken(user.id);
  res.json({
    message: 'Password reset token generated. No SMTP server is configured, so use the reset token below to complete your reset.',
    resetToken: reset.token,
    expiresAt: reset.expiresAt,
  });
});

app.post('/api/auth/reset-password', async (req: Request, res: Response) => {
  const schema = z.object({
    token: z.string().trim().min(10),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: formatZodError(parsed.error) });
    return;
  }
  const db = getDb();
  const tokenHash = hashTokenStable(parsed.data.token);
  const now = Date.now();
  const record = db.passwordResets.find((r) => r.tokenHash === tokenHash && !r.used && new Date(r.expiresAt).getTime() > now);
  if (!record) {
    res.status(400).json({ error: 'This password reset token is invalid or has expired.' });
    return;
  }
  const user = db.users.find((u) => u.id === record.userId);
  if (!user) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  user.passwordHash = hashPassword(parsed.data.newPassword);
  user.updatedAt = new Date().toISOString();
  record.used = true;
  await revokeAllUserSessions(user.id);
  await saveDb();
  res.json({ message: 'Password updated successfully. You can now sign in with your new password.' });
});

app.post('/api/auth/request-verification', requireAuth, async (req: AuthRequest, res: Response) => {
  const user = req.currentUser!;
  if (user.emailVerified) {
    res.json({ message: 'Email is already verified.', verificationToken: null });
    return;
  }
  const token = await createEmailVerificationToken(user.id);
  res.json({
    message: 'Verification token generated. Confirm below to verify your email address.',
    verificationToken: token.token,
  });
});

app.post('/api/auth/verify-email', async (req: Request, res: Response) => {
  const schema = z.object({ token: z.string().trim().min(10) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Verification token is required.' });
    return;
  }
  const db = getDb();
  const tokenHash = hashTokenStable(parsed.data.token);
  const now = Date.now();
  const record = db.emailVerifications.find(
    (v) => v.tokenHash === tokenHash && !v.used && new Date(v.expiresAt).getTime() > now
  );
  if (!record) {
    res.status(400).json({ error: 'Invalid or expired verification token.' });
    return;
  }
  const user = db.users.find((u) => u.id === record.userId);
  if (!user) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  user.emailVerified = true;
  user.updatedAt = new Date().toISOString();
  record.used = true;
  await saveDb();
  bumpRevision();
  res.json({ message: 'Email verified successfully.', user: toPublicUser(user) });
});

// Profile & Preferences
app.patch('/api/profile', requireAuth, async (req: AuthRequest, res: Response) => {
  const schema = z.object({
    fullName: z.string().trim().min(2).max(100).optional(),
    preferences: preferencesSchema.optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: formatZodError(parsed.error) });
    return;
  }
  const user = req.currentUser!;
  if (parsed.data.fullName) user.fullName = parsed.data.fullName;
  if (parsed.data.preferences) {
    user.preferences = {
      ...user.preferences,
      ...parsed.data.preferences,
      alertThresholds: parsed.data.preferences.alertThresholds
        ? { ...user.preferences.alertThresholds, ...parsed.data.preferences.alertThresholds }
        : user.preferences.alertThresholds,
    };
  }
  user.updatedAt = new Date().toISOString();
  await saveDb();
  bumpRevision();
  res.json({ user: toPublicUser(user), revision: dataRevision });
});

app.post('/api/profile/change-password', requireAuth, async (req: AuthRequest, res: Response) => {
  const schema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: formatZodError(parsed.error) });
    return;
  }
  const user = req.currentUser!;
  if (!verifyPassword(parsed.data.currentPassword, user.passwordHash)) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }
  user.passwordHash = hashPassword(parsed.data.newPassword);
  user.updatedAt = new Date().toISOString();
  await saveDb();
  res.json({ message: 'Password updated successfully.' });
});

// =========================================================
// CATEGORIES
// =========================================================

function getVisibleCategoriesForUser(db: ReturnType<typeof getDb>, targetUserId: string, includeArchived: boolean) {
  const owner = db.users.find((u) => u.id === targetUserId);
  const hiddenIds = new Set(owner?.hiddenSystemCategoryIds ?? []);
  const replacedIds = new Set(
    db.categories
      .filter((c) => c.userId === targetUserId && c.replacesSystemCategoryId)
      .map((c) => c.replacesSystemCategoryId!)
  );
  return db.categories.filter((c) => {
    if (!includeArchived && c.isArchived) return false;
    if (c.userId === null) {
      if (hiddenIds.has(c.id) || replacedIds.has(c.id)) return false;
      return true;
    }
    return c.userId === targetUserId;
  });
}

app.get('/api/categories', requireAuth, (req: AuthRequest, res: Response) => {
  const db = getDb();
  const user = req.currentUser!;
  const includeArchived = req.query.includeArchived === 'true';
  const requestedUserId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
  const scopeAll = user.role === 'admin' && requestedUserId === 'all';
  const targetUserId = scopeAll ? undefined : getEffectiveUserId(req, requestedUserId);

  const visible = scopeAll
    ? db.categories.filter((c) => includeArchived || !c.isArchived)
    : getVisibleCategoriesForUser(db, targetUserId!, includeArchived);

  res.json({
    categories: visible.map((c) => enrichCategory(c, db, targetUserId)),
    revision: dataRevision,
  });
});

app.post('/api/categories', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = categoryCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: formatZodError(parsed.error) });
    return;
  }
  const db = getDb();
  const user = req.currentUser!;
  const makeSystem = user.role === 'admin' && Boolean(parsed.data.isSystem);
  const ownerId = makeSystem ? null : user.id;

  const checkList = makeSystem
    ? db.categories.filter((c) => c.userId === null && !c.isArchived)
    : getVisibleCategoriesForUser(db, user.id, false);
  const duplicate = checkList.find((c) => c.name.toLowerCase() === parsed.data.name.toLowerCase());
  if (duplicate) {
    res.status(409).json({ error: 'A category with this name already exists.' });
    return;
  }

  const now = new Date().toISOString();
  const cat = {
    id: generateId('cat'),
    userId: ownerId,
    name: parsed.data.name,
    icon: parsed.data.icon,
    color: parsed.data.color,
    isArchived: false,
    createdAt: now,
    updatedAt: now,
  };
  db.categories.push(cat);
  if (makeSystem) {
    appendAuditLog(user, 'SYSTEM_CATEGORY_CREATED', `Created global category "${cat.name}".`, null, cat.id);
  }
  await saveDb();
  bumpRevision();
  res.status(201).json({ category: enrichCategory(cat, db, user.id), revision: dataRevision });
});

app.patch('/api/categories/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(60).optional(),
    icon: z.string().trim().min(1).max(40).optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    isArchived: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: formatZodError(parsed.error) });
    return;
  }
  const db = getDb();
  const user = req.currentUser!;
  const cat = db.categories.find((c) => c.id === req.params.id);
  if (!cat) {
    res.status(404).json({ error: 'Category not found.' });
    return;
  }
  if (cat.userId !== null && cat.userId !== user.id && user.role !== 'admin') {
    res.status(403).json({ error: 'You do not have permission to edit this category.' });
    return;
  }

  const now = new Date().toISOString();

  // Copy-on-write when a regular user edits a default system category so other users stay unaffected
  if (cat.userId === null && user.role !== 'admin') {
    const cloned = {
      id: generateId('cat'),
      userId: user.id,
      name: parsed.data.name ?? cat.name,
      icon: parsed.data.icon ?? cat.icon,
      color: parsed.data.color ?? cat.color,
      isArchived: parsed.data.isArchived ?? cat.isArchived,
      replacesSystemCategoryId: cat.id,
      createdAt: now,
      updatedAt: now,
    };
    db.categories.push(cloned);
    for (const exp of db.expenses) {
      if (exp.userId === user.id && exp.categoryId === cat.id) {
        exp.categoryId = cloned.id;
        exp.updatedAt = now;
      }
    }
    for (const b of db.budgets) {
      if (b.userId === user.id && b.categoryId === cat.id) {
        b.categoryId = cloned.id;
        b.updatedAt = now;
      }
    }
    if (Array.isArray(user.hiddenSystemCategoryIds)) {
      user.hiddenSystemCategoryIds = user.hiddenSystemCategoryIds.filter((id) => id !== cat.id);
    }
    await saveDb();
    bumpRevision();
    res.json({ category: enrichCategory(cloned, db, user.id), revision: dataRevision });
    return;
  }

  if (parsed.data.name !== undefined) cat.name = parsed.data.name;
  if (parsed.data.icon !== undefined) cat.icon = parsed.data.icon;
  if (parsed.data.color !== undefined) cat.color = parsed.data.color;
  if (parsed.data.isArchived !== undefined) cat.isArchived = parsed.data.isArchived;
  cat.updatedAt = now;

  if (user.role === 'admin' && (cat.userId === null || cat.userId !== user.id)) {
    appendAuditLog(user, 'CATEGORY_UPDATED', `Updated category "${cat.name}".`, null, cat.id);
  }
  await saveDb();
  bumpRevision();
  res.json({ category: enrichCategory(cat, db, user.role === 'admin' ? undefined : user.id), revision: dataRevision });
});

app.delete('/api/categories/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const db = getDb();
  const user = req.currentUser!;
  const cat = db.categories.find((c) => c.id === req.params.id);
  if (!cat) {
    res.status(404).json({ error: 'Category not found.' });
    return;
  }
  if (cat.userId !== null && cat.userId !== user.id && user.role !== 'admin') {
    res.status(403).json({ error: 'You do not have permission to delete this category.' });
    return;
  }

  const reassignToId = typeof req.query.reassignToId === 'string' ? req.query.reassignToId : undefined;
  const archiveOnly = req.query.archive === 'true';
  const isUserDeletingSystemCat = cat.userId === null && user.role !== 'admin';
  const linkedExpenses = db.expenses.filter(
    (e) => e.categoryId === cat.id && (!isUserDeletingSystemCat || e.userId === user.id)
  );
  const now = new Date().toISOString();

  if (linkedExpenses.length > 0) {
    if (archiveOnly) {
      if (isUserDeletingSystemCat) {
        const cloned = {
          id: generateId('cat'),
          userId: user.id,
          name: cat.name,
          icon: cat.icon,
          color: cat.color,
          isArchived: true,
          replacesSystemCategoryId: cat.id,
          createdAt: now,
          updatedAt: now,
        };
        db.categories.push(cloned);
        for (const exp of linkedExpenses) {
          exp.categoryId = cloned.id;
          exp.updatedAt = now;
        }
        for (const b of db.budgets) {
          if (b.userId === user.id && b.categoryId === cat.id) {
            b.categoryId = cloned.id;
            b.updatedAt = now;
          }
        }
      } else {
        cat.isArchived = true;
        cat.updatedAt = now;
      }
      await saveDb();
      bumpRevision();
      res.json({ ok: true, archived: true, revision: dataRevision });
      return;
    }
    if (!reassignToId) {
      res.status(409).json({
        error: `Cannot delete "${cat.name}" because ${linkedExpenses.length} expense(s) use it. Reassign those expenses or archive the category.`,
        expenseCount: linkedExpenses.length,
      });
      return;
    }
    const target = db.categories.find(
      (c) =>
        c.id === reassignToId &&
        c.id !== cat.id &&
        !c.isArchived &&
        (user.role === 'admin' || c.userId === null || c.userId === user.id)
    );
    if (!target) {
      res.status(400).json({ error: 'Selected replacement category does not exist.' });
      return;
    }
    for (const exp of linkedExpenses) {
      exp.categoryId = target.id;
      exp.updatedAt = now;
    }
    for (const b of db.budgets) {
      if (b.categoryId === cat.id && (!isUserDeletingSystemCat || b.userId === user.id)) {
        b.categoryId = target.id;
        b.updatedAt = now;
      }
    }
  }

  if (isUserDeletingSystemCat) {
    const hidden = new Set(user.hiddenSystemCategoryIds ?? []);
    hidden.add(cat.id);
    user.hiddenSystemCategoryIds = Array.from(hidden);
    user.updatedAt = now;
    await saveDb();
    bumpRevision();
    res.json({ ok: true, reassignedCount: linkedExpenses.length, revision: dataRevision });
    return;
  }

  db.categories = db.categories.filter((c) => c.id !== cat.id);
  if (user.role === 'admin') {
    appendAuditLog(user, 'CATEGORY_DELETED', `Deleted category "${cat.name}"${reassignToId ? ` (reassigned ${linkedExpenses.length} expenses)` : ''}.`, null, cat.id);
  }
  await saveDb();
  bumpRevision();
  res.json({ ok: true, reassignedCount: linkedExpenses.length, revision: dataRevision });
});

// =========================================================
// EXPENSES
// =========================================================

app.get('/api/expenses', requireAuth, (req: AuthRequest, res: Response) => {
  const db = getDb();
  const user = req.currentUser!;
  const isAdmin = user.role === 'admin';
  const requestedUserId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
  const scopeAll = isAdmin && requestedUserId === 'all';
  const targetUserId = scopeAll ? null : getEffectiveUserId(req, requestedUserId);

  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId : '';
  const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : '';
  const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : '';
  const minAmount = typeof req.query.minAmount === 'string' && req.query.minAmount !== '' ? Number(req.query.minAmount) : null;
  const maxAmount = typeof req.query.maxAmount === 'string' && req.query.maxAmount !== '' ? Number(req.query.maxAmount) : null;
  const paymentMethod = typeof req.query.paymentMethod === 'string' ? req.query.paymentMethod : '';
  const sort = typeof req.query.sort === 'string' ? req.query.sort : 'newest';
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1);
  const pageSize = Math.min(200, Math.max(1, Number.parseInt(String(req.query.pageSize ?? '15'), 10) || 15));

  let filtered = db.expenses.filter((e) => {
    if (targetUserId !== null && e.userId !== targetUserId) return false;
    if (categoryId && e.categoryId !== categoryId) return false;
    if (paymentMethod && e.paymentMethod !== paymentMethod) return false;
    if (startDate && e.expenseDate < startDate) return false;
    if (endDate && e.expenseDate > endDate) return false;
    if (minAmount !== null && Number.isFinite(minAmount) && e.amountCents < toCents(minAmount)) return false;
    if (maxAmount !== null && Number.isFinite(maxAmount) && e.amountCents > toCents(maxAmount)) return false;
    if (search) {
      const cat = db.categories.find((c) => c.id === e.categoryId);
      const owner = db.users.find((u) => u.id === e.userId);
      const hay = `${e.title} ${e.comment ?? ''} ${e.paymentMethod} ${cat?.name ?? ''} ${owner?.fullName ?? ''} ${owner?.email ?? ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  if (sort === 'oldest') {
    filtered.sort((a, b) => a.expenseDate.localeCompare(b.expenseDate) || a.createdAt.localeCompare(b.createdAt));
  } else if (sort === 'highest') {
    filtered.sort((a, b) => b.amountCents - a.amountCents || b.expenseDate.localeCompare(a.expenseDate));
  } else if (sort === 'lowest') {
    filtered.sort((a, b) => a.amountCents - b.amountCents || b.expenseDate.localeCompare(a.expenseDate));
  } else {
    filtered.sort((a, b) => b.expenseDate.localeCompare(a.expenseDate) || (b.expenseTime ?? '').localeCompare(a.expenseTime ?? '') || b.createdAt.localeCompare(a.createdAt));
  }

  const totalCount = filtered.length;
  const totalAmountCents = filtered.reduce((s, e) => s + e.amountCents, 0);
  const startIdx = (page - 1) * pageSize;
  const items = filtered.slice(startIdx, startIdx + pageSize).map((e) => enrichExpense(e, db));

  res.json({
    expenses: items,
    totalCount,
    totalAmount: Math.round(totalAmountCents) / 100,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
    revision: dataRevision,
  });
});

app.get('/api/expenses/:id', requireAuth, (req: AuthRequest, res: Response) => {
  const db = getDb();
  const exp = db.expenses.find((e) => e.id === req.params.id);
  if (!exp) {
    res.status(404).json({ error: 'Expense not found.' });
    return;
  }
  if (exp.userId !== req.currentUser!.id && req.currentUser!.role !== 'admin') {
    res.status(403).json({ error: 'You do not have permission to view this expense.' });
    return;
  }
  res.json({ expense: enrichExpense(exp, db) });
});

app.post('/api/expenses', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = expenseCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: formatZodError(parsed.error) });
    return;
  }
  const db = getDb();
  const actor = req.currentUser!;
  const targetUserId = getEffectiveUserId(req, parsed.data.userId);
  const targetUser = db.users.find((u) => u.id === targetUserId);
  if (!targetUser) {
    res.status(404).json({ error: 'Target user not found.' });
    return;
  }
  const cat = db.categories.find(
    (c) => c.id === parsed.data.categoryId && !c.isArchived && (c.userId === null || c.userId === targetUserId || actor.role === 'admin')
  );
  if (!cat) {
    res.status(400).json({ error: 'Invalid expense category selected.' });
    return;
  }
  const now = new Date().toISOString();
  const expense = {
    id: generateId('exp'),
    userId: targetUserId,
    categoryId: cat.id,
    title: parsed.data.title,
    amountCents: toCents(parsed.data.amount),
    expenseDate: parsed.data.expenseDate,
    expenseTime: parsed.data.expenseTime || null,
    paymentMethod: parsed.data.paymentMethod,
    comment: parsed.data.comment || null,
    receiptFileName: null,
    receiptStoredName: null,
    receiptMimeType: null,
    createdAt: now,
    updatedAt: now,
  };
  db.expenses.push(expense);
  if (actor.role === 'admin' && targetUserId !== actor.id) {
    appendAuditLog(
      actor,
      'ADMIN_EXPENSE_CREATED',
      `Added expense "${expense.title}" (${parsed.data.amount}) for ${targetUser.email}.`,
      targetUser,
      expense.id
    );
  }
  await saveDb();
  bumpRevision();
  res.status(201).json({ expense: enrichExpense(expense, db), revision: dataRevision });
});

app.patch('/api/expenses/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const schema = expenseCreateSchema.partial();
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: formatZodError(parsed.error) });
    return;
  }
  const db = getDb();
  const actor = req.currentUser!;
  const exp = db.expenses.find((e) => e.id === req.params.id);
  if (!exp) {
    res.status(404).json({ error: 'Expense not found.' });
    return;
  }
  if (exp.userId !== actor.id && actor.role !== 'admin') {
    res.status(403).json({ error: 'You do not have permission to edit this expense.' });
    return;
  }
  if (parsed.data.categoryId) {
    const cat = db.categories.find((c) => c.id === parsed.data.categoryId);
    if (!cat) {
      res.status(400).json({ error: 'Selected category does not exist.' });
      return;
    }
    exp.categoryId = cat.id;
  }
  if (parsed.data.title !== undefined) exp.title = parsed.data.title;
  if (parsed.data.amount !== undefined) exp.amountCents = toCents(parsed.data.amount);
  if (parsed.data.expenseDate !== undefined) exp.expenseDate = parsed.data.expenseDate;
  if (parsed.data.expenseTime !== undefined) exp.expenseTime = parsed.data.expenseTime || null;
  if (parsed.data.paymentMethod !== undefined) exp.paymentMethod = parsed.data.paymentMethod;
  if (parsed.data.comment !== undefined) exp.comment = parsed.data.comment || null;
  exp.updatedAt = new Date().toISOString();

  if (actor.role === 'admin' && exp.userId !== actor.id) {
    const owner = db.users.find((u) => u.id === exp.userId);
    appendAuditLog(actor, 'ADMIN_EXPENSE_UPDATED', `Updated expense "${exp.title}" (${exp.id}).`, owner, exp.id);
  }
  await saveDb();
  bumpRevision();
  res.json({ expense: enrichExpense(exp, db), revision: dataRevision });
});

app.delete('/api/expenses/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const db = getDb();
  const actor = req.currentUser!;
  const exp = db.expenses.find((e) => e.id === req.params.id);
  if (!exp) {
    res.status(404).json({ error: 'Expense not found.' });
    return;
  }
  if (exp.userId !== actor.id && actor.role !== 'admin') {
    res.status(403).json({ error: 'You do not have permission to delete this expense.' });
    return;
  }
  if (exp.receiptStoredName) {
    const p = resolveReceiptPath(exp.receiptStoredName);
    if (p && fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore missing file
      }
    }
  }
  db.expenses = db.expenses.filter((e) => e.id !== exp.id);
  if (actor.role === 'admin' && exp.userId !== actor.id) {
    const owner = db.users.find((u) => u.id === exp.userId);
    appendAuditLog(actor, 'ADMIN_EXPENSE_DELETED', `Deleted expense "${exp.title}".`, owner, exp.id);
  }
  await saveDb();
  bumpRevision();
  res.json({ ok: true, revision: dataRevision });
});

// Receipt upload / download / delete with strict path confinement
app.post('/api/expenses/:id/receipt', requireAuth, (req: AuthRequest, res: Response) => {
  receiptUpload.single('receipt')(req, res, async (err: unknown) => {
    if (err) {
      const msg = err instanceof Error ? err.message : 'Receipt upload failed.';
      res.status(400).json({ error: msg });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please select a receipt file to upload.' });
      return;
    }
    const db = getDb();
    const exp = db.expenses.find((e) => e.id === req.params.id);
    if (!exp) {
      res.status(404).json({ error: 'Expense not found.' });
      return;
    }
    if (exp.userId !== req.currentUser!.id && req.currentUser!.role !== 'admin') {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const ext = ALLOWED_RECEIPT_MIMES[file.mimetype];
    if (!ext) {
      res.status(400).json({ error: 'Unsupported file format.' });
      return;
    }
    if (!fs.existsSync(RECEIPTS_DIR)) fs.mkdirSync(RECEIPTS_DIR, { recursive: true });
    // Remove previous receipt if present
    if (exp.receiptStoredName) {
      const oldPath = resolveReceiptPath(exp.receiptStoredName);
      if (oldPath && fs.existsSync(oldPath)) {
        try {
          fs.unlinkSync(oldPath);
        } catch {
          // ignore
        }
      }
    }
    const storedName = `${crypto.randomUUID()}${ext}`;
    const targetPath = resolveReceiptPath(storedName);
    if (!targetPath) {
      res.status(400).json({ error: 'Invalid receipt path.' });
      return;
    }
    await fs.promises.writeFile(targetPath, file.buffer);
    exp.receiptFileName = path.basename(file.originalname).slice(0, 120);
    exp.receiptStoredName = storedName;
    exp.receiptMimeType = file.mimetype;
    exp.updatedAt = new Date().toISOString();
    await saveDb();
    bumpRevision();
    res.json({ expense: enrichExpense(exp, db), revision: dataRevision });
  });
});

app.get('/api/expenses/:id/receipt', requireAuth, (req: AuthRequest, res: Response) => {
  const db = getDb();
  const exp = db.expenses.find((e) => e.id === req.params.id);
  if (!exp || !exp.receiptStoredName) {
    res.status(404).json({ error: 'Receipt not found.' });
    return;
  }
  if (exp.userId !== req.currentUser!.id && req.currentUser!.role !== 'admin') {
    res.status(403).json({ error: 'Forbidden.' });
    return;
  }
  const filePath = resolveReceiptPath(exp.receiptStoredName);
  if (!filePath || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Receipt file is unavailable.' });
    return;
  }
  res.setHeader('Content-Type', exp.receiptMimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(exp.receiptFileName || 'receipt')}"`);
  res.sendFile(filePath);
});

// =========================================================
// BUDGETS
// =========================================================

app.get('/api/budgets', requireAuth, (req: AuthRequest, res: Response) => {
  const db = getDb();
  const user = req.currentUser!;
  const requestedUserId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
  const targetUserId = getEffectiveUserId(req, requestedUserId);
  const owner = db.users.find((u) => u.id === targetUserId);
  const thresholds = owner?.preferences.alertThresholds ?? db.settings.defaultAlertThresholds;

  const today = todayISO(owner?.preferences.timezone);
  const month = Number.parseInt(String(req.query.month ?? today.slice(5, 7)), 10) || Number(today.slice(5, 7));
  const year = Number.parseInt(String(req.query.year ?? today.slice(0, 4)), 10) || Number(today.slice(0, 4));

  const rows = db.budgets
    .filter((b) => b.userId === targetUserId && b.month === month && b.year === year)
    .map((b) => enrichBudget(b, db, thresholds.warning, thresholds.critical))
    .sort((a, b) => (a.categoryId === null ? -1 : b.categoryId === null ? 1 : (a.categoryName ?? '').localeCompare(b.categoryName ?? '')));

  res.json({ budgets: rows, month, year, thresholds, revision: dataRevision });
});

app.post('/api/budgets', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = budgetUpsertSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: formatZodError(parsed.error) });
    return;
  }
  const db = getDb();
  const user = req.currentUser!;
  const categoryId = parsed.data.categoryId ? parsed.data.categoryId : null;
  if (categoryId && !db.categories.some((c) => c.id === categoryId)) {
    res.status(400).json({ error: 'Selected category does not exist.' });
    return;
  }
  const existing = db.budgets.find(
    (b) =>
      b.userId === user.id &&
      b.categoryId === categoryId &&
      b.month === parsed.data.month &&
      b.year === parsed.data.year
  );
  const now = new Date().toISOString();
  let saved = existing;
  if (existing) {
    existing.amountCents = toCents(parsed.data.amount);
    existing.updatedAt = now;
  } else {
    saved = {
      id: generateId('bdg'),
      userId: user.id,
      categoryId,
      amountCents: toCents(parsed.data.amount),
      month: parsed.data.month,
      year: parsed.data.year,
      createdAt: now,
      updatedAt: now,
    };
    db.budgets.push(saved);
  }
  await saveDb();
  bumpRevision();
  const t = user.preferences.alertThresholds;
  res.json({ budget: enrichBudget(saved!, db, t.warning, t.critical), revision: dataRevision });
});

app.delete('/api/budgets/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const db = getDb();
  const b = db.budgets.find((x) => x.id === req.params.id);
  if (!b) {
    res.status(404).json({ error: 'Budget not found.' });
    return;
  }
  if (b.userId !== req.currentUser!.id && req.currentUser!.role !== 'admin') {
    res.status(403).json({ error: 'Forbidden.' });
    return;
  }
  db.budgets = db.budgets.filter((x) => x.id !== b.id);
  await saveDb();
  bumpRevision();
  res.json({ ok: true, revision: dataRevision });
});

// =========================================================
// DASHBOARD & AUTOMATED REPORTS
// =========================================================

app.get('/api/dashboard', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.currentUser!;
  const requestedUserId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
  const scopeAll = user.role === 'admin' && requestedUserId === 'all';
  const targetUserId = scopeAll ? null : getEffectiveUserId(req, requestedUserId);
  const categoryId = typeof req.query.categoryId === 'string' && req.query.categoryId ? req.query.categoryId : undefined;
  const db = getDb();
  const owner = targetUserId ? db.users.find((u) => u.id === targetUserId) : null;
  const summary = computeDashboardSummary(targetUserId, owner?.preferences.timezone, categoryId);
  res.json({ summary, revision: dataRevision });
});

app.get('/api/reports/daily', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.currentUser!;
  const requestedUserId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
  const scopeAll = user.role === 'admin' && requestedUserId === 'all';
  const targetUserId = scopeAll ? null : getEffectiveUserId(req, requestedUserId);
  const dateStr =
    typeof req.query.date === 'string' && dateRegex.test(req.query.date)
      ? req.query.date
      : todayISO(user.preferences.timezone);
  const categoryId = typeof req.query.categoryId === 'string' && req.query.categoryId ? req.query.categoryId : undefined;
  res.json({ report: computeDailyReport(targetUserId, dateStr, categoryId), revision: dataRevision });
});

app.get('/api/reports/weekly', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.currentUser!;
  const requestedUserId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
  const scopeAll = user.role === 'admin' && requestedUserId === 'all';
  const targetUserId = scopeAll ? null : getEffectiveUserId(req, requestedUserId);
  const dateStr =
    typeof req.query.date === 'string' && dateRegex.test(req.query.date)
      ? req.query.date
      : todayISO(user.preferences.timezone);
  const categoryId = typeof req.query.categoryId === 'string' && req.query.categoryId ? req.query.categoryId : undefined;
  res.json({ report: computeWeeklyReport(targetUserId, dateStr, categoryId), revision: dataRevision });
});

app.get('/api/reports/monthly', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.currentUser!;
  const requestedUserId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
  const scopeAll = user.role === 'admin' && requestedUserId === 'all';
  const targetUserId = scopeAll ? null : getEffectiveUserId(req, requestedUserId);
  const today = todayISO(user.preferences.timezone);
  const month = Number.parseInt(String(req.query.month ?? today.slice(5, 7)), 10) || Number(today.slice(5, 7));
  const year = Number.parseInt(String(req.query.year ?? today.slice(0, 4)), 10) || Number(today.slice(0, 4));
  const categoryId = typeof req.query.categoryId === 'string' && req.query.categoryId ? req.query.categoryId : undefined;
  res.json({ report: computeMonthlyReport(targetUserId, month, year, categoryId), revision: dataRevision });
});

app.get('/api/reports/yearly', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.currentUser!;
  const requestedUserId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
  const scopeAll = user.role === 'admin' && requestedUserId === 'all';
  const targetUserId = scopeAll ? null : getEffectiveUserId(req, requestedUserId);
  const today = todayISO(user.preferences.timezone);
  const year = Number.parseInt(String(req.query.year ?? today.slice(0, 4)), 10) || Number(today.slice(0, 4));
  const categoryId = typeof req.query.categoryId === 'string' && req.query.categoryId ? req.query.categoryId : undefined;
  res.json({ report: computeYearlyReport(targetUserId, year, categoryId), revision: dataRevision });
});

// =========================================================
// EXPORTS (EXCEL, CSV, PDF DATA)
// =========================================================

function parseExportFilter(req: AuthRequest): ExportFilter {
  const user = req.currentUser!;
  const q = req.query;
  const requestedUserId = typeof q.userId === 'string' ? q.userId : undefined;
  const scopeAll = user.role === 'admin' && requestedUserId === 'all';
  const targetUserId = scopeAll ? null : getEffectiveUserId(req, requestedUserId);
  const startDate = typeof q.startDate === 'string' && dateRegex.test(q.startDate) ? q.startDate : undefined;
  const endDate = typeof q.endDate === 'string' && dateRegex.test(q.endDate) ? q.endDate : undefined;
  const month = typeof q.month === 'string' && q.month ? Number.parseInt(q.month, 10) || undefined : undefined;
  const year = typeof q.year === 'string' && q.year ? Number.parseInt(q.year, 10) || undefined : undefined;
  const categoryId = typeof q.categoryId === 'string' && q.categoryId ? q.categoryId : undefined;
  const expenseIds = typeof q.expenseIds === 'string' && q.expenseIds ? q.expenseIds.split(',').filter(Boolean) : undefined;
  return {
    userId: targetUserId,
    startDate,
    endDate,
    month,
    year,
    categoryId,
    expenseIds,
    currency: user.preferences.currency,
  };
}

app.get('/api/exports/csv', requireAuth, (req: AuthRequest, res: Response) => {
  const filter = parseExportFilter(req);
  const csv = buildCsvExport(filter);
  const scopeLabel = filter.userId === null ? 'all-users' : 'expenses';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="expenseflow-${scopeLabel}-${todayISO()}.csv"`);
  res.send(csv);
});

app.get('/api/exports/excel', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const filter = parseExportFilter(req);
    const buffer = await buildExcelWorkbook(filter);
    const scopeLabel = filter.userId === null ? 'consolidated-report' : 'financial-report';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="expenseflow-${scopeLabel}-${todayISO()}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    console.error('Excel export failed:', err);
    res.status(500).json({ error: 'Failed to generate Excel workbook.' });
  }
});

// =========================================================
// ADMIN ROUTES (STRICT ROLE CHECK)
// =========================================================

app.get('/api/admin/overview', requireAdmin, (_req: AuthRequest, res: Response) => {
  res.json({ overview: computeAdminOverview(), revision: dataRevision });
});

app.get('/api/admin/users', requireAdmin, (req: AuthRequest, res: Response) => {
  const db = getDb();
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const role = typeof req.query.role === 'string' ? req.query.role : '';
  const regFrom = typeof req.query.regFrom === 'string' ? req.query.regFrom : '';
  const regTo = typeof req.query.regTo === 'string' ? req.query.regTo : '';
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(req.query.pageSize ?? '12'), 10) || 12));

  const filtered = db.users
    .filter((u) => {
      if (status && u.status !== status) return false;
      if (role && u.role !== role) return false;
      if (regFrom && u.createdAt.slice(0, 10) < regFrom) return false;
      if (regTo && u.createdAt.slice(0, 10) > regTo) return false;
      if (search) {
        const hay = `${u.fullName} ${u.email} ${u.id}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const totalCount = filtered.length;
  const users = filtered.slice((page - 1) * pageSize, page * pageSize).map((u) => {
    const userExps = db.expenses.filter((e) => e.userId === u.id);
    const totalSpent = Math.round(userExps.reduce((s, e) => s + e.amountCents, 0)) / 100;
    return {
      ...toPublicUser(u),
      expenseCount: userExps.length,
      totalSpent,
    };
  });

  res.json({
    users,
    totalCount,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
    revision: dataRevision,
  });
});

app.get('/api/admin/users/:id', requireAdmin, (req: AuthRequest, res: Response) => {
  const db = getDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const summary = computeDashboardSummary(user.id, user.preferences.timezone);
  const expenses = db.expenses
    .filter((e) => e.userId === user.id)
    .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate))
    .map((e) => enrichExpense(e, db));
  res.json({ user: toPublicUser(user), summary, expenses });
});

app.patch('/api/admin/users/:id', requireAdmin, async (req: AuthRequest, res: Response) => {
  const schema = z.object({
    fullName: z.string().trim().min(2).max(100).optional(),
    email: z.string().trim().email().max(160).optional(),
    status: z.enum(['active', 'inactive']).optional(),
    role: z.enum(['admin', 'user']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: formatZodError(parsed.error) });
    return;
  }
  const db = getDb();
  const admin = req.currentUser!;
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (target.role === 'admin') {
    res.status(403).json({ error: 'Admin accounts are protected and cannot be edited from the website.' });
    return;
  }
  if (parsed.data.role !== undefined && parsed.data.role !== target.role) {
    res.status(403).json({ error: 'User roles cannot be changed from the website.' });
    return;
  }
  const changes: string[] = [];
  if (parsed.data.fullName !== undefined && parsed.data.fullName !== target.fullName) {
    target.fullName = parsed.data.fullName;
    changes.push(`name -> "${target.fullName}"`);
  }
  if (parsed.data.email !== undefined && parsed.data.email.toLowerCase() !== target.email) {
    const lower = parsed.data.email.toLowerCase();
    if (db.users.some((u) => u.email === lower && u.id !== target.id)) {
      res.status(409).json({ error: 'Email is already in use by another account.' });
      return;
    }
    target.email = lower;
    changes.push(`email -> ${lower}`);
  }
  if (parsed.data.status !== undefined && parsed.data.status !== target.status) {
    target.status = parsed.data.status;
    changes.push(`status -> ${target.status}`);
    if (target.status === 'inactive') {
      await revokeAllUserSessions(target.id);
    }
  }
  target.updatedAt = new Date().toISOString();
  if (changes.length > 0) {
    appendAuditLog(admin, 'USER_UPDATED', `Updated ${target.email}: ${changes.join(', ')}.`, target, target.id);
  }
  await saveDb();
  bumpRevision();
  res.json({ user: toPublicUser(target), revision: dataRevision });
});

app.post('/api/admin/users/:id/reset-password', requireAdmin, async (req: AuthRequest, res: Response) => {
  const db = getDb();
  const admin = req.currentUser!;
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const reset = await createPasswordResetToken(target.id);
  appendAuditLog(admin, 'USER_PASSWORD_RESET_ISSUED', `Issued password reset token for ${target.email}.`, target, target.id);
  await saveDb();
  res.json({
    message: `Password reset token generated for ${target.email}.`,
    resetToken: reset.token,
    expiresAt: reset.expiresAt,
  });
});

app.delete('/api/admin/users/:id', requireAdmin, async (req: AuthRequest, res: Response) => {
  const db = getDb();
  const admin = req.currentUser!;
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (target.role === 'admin') {
    res.status(403).json({ error: 'Admin accounts are protected and cannot be deleted from the website.' });
    return;
  }
  if (target.id === admin.id) {
    res.status(400).json({ error: 'You cannot delete your own administrator account.' });
    return;
  }
  const removedExpenses = db.expenses.filter((e) => e.userId === target.id);
  for (const exp of removedExpenses) {
    if (exp.receiptStoredName) {
      const p = resolveReceiptPath(exp.receiptStoredName);
      if (p && fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore
        }
      }
    }
  }
  db.expenses = db.expenses.filter((e) => e.userId !== target.id);
  db.budgets = db.budgets.filter((b) => b.userId !== target.id);
  db.categories = db.categories.filter((c) => c.userId !== target.id);
  await revokeAllUserSessions(target.id);
  db.users = db.users.filter((u) => u.id !== target.id);

  appendAuditLog(
    admin,
    'USER_DELETED',
    `Deleted user ${target.email} and ${removedExpenses.length} associated expense(s).`,
    target,
    target.id
  );
  await saveDb();
  bumpRevision();
  res.json({ ok: true, revision: dataRevision });
});

app.get('/api/admin/settings', requireAdmin, (_req: AuthRequest, res: Response) => {
  res.json({ settings: getDb().settings });
});

app.patch('/api/admin/settings', requireAdmin, async (req: AuthRequest, res: Response) => {
  const schema = z.object({
    appName: z.string().trim().min(2).max(60).optional(),
    defaultCurrency: z.enum(currencyCodes).optional(),
    allowPublicRegistration: z.boolean().optional(),
    defaultMonthlyReportDay: z.coerce.number().int().min(1).max(28).optional(),
    fiscalYearStartMonth: z.coerce.number().int().min(1).max(12).optional(),
    enforceEmailVerificationNotice: z.boolean().optional(),
    defaultAlertThresholds: z
      .object({
        warning: z.coerce.number().min(10).max(99),
        critical: z.coerce.number().min(15).max(100),
        exceeded: z.coerce.number().min(50).max(200),
      })
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: formatZodError(parsed.error) });
    return;
  }
  const db = getDb();
  db.settings = {
    ...db.settings,
    ...parsed.data,
    defaultAlertThresholds: parsed.data.defaultAlertThresholds
      ? { ...db.settings.defaultAlertThresholds, ...parsed.data.defaultAlertThresholds }
      : db.settings.defaultAlertThresholds,
    updatedAt: new Date().toISOString(),
  };
  appendAuditLog(req.currentUser!, 'SETTINGS_UPDATED', `Updated system settings (${Object.keys(parsed.data).join(', ')}).`);
  await saveDb();
  bumpRevision();
  res.json({ settings: db.settings, revision: dataRevision });
});

app.get('/api/admin/audit-logs', requireAdmin, (req: AuthRequest, res: Response) => {
  const db = getDb();
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(req.query.pageSize ?? '25'), 10) || 25));
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const filtered = search
    ? db.auditLogs.filter((l) =>
        `${l.action} ${l.details} ${l.adminEmail} ${l.affectedUserEmail ?? ''}`.toLowerCase().includes(search)
      )
    : db.auditLogs;
  const totalCount = filtered.length;
  res.json({
    logs: filtered.slice((page - 1) * pageSize, page * pageSize),
    totalCount,
    page,
    totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
  });
});

app.get('/api/admin/backup', requireAdmin, (req: AuthRequest, res: Response) => {
  const db = getDb();
  appendAuditLog(req.currentUser!, 'DATABASE_BACKUP_EXPORTED', 'Downloaded sanitized database backup JSON.');
  void saveDb();
  const backup = {
    exportedAt: new Date().toISOString(),
    schemaVersion: db.schemaVersion,
    settings: db.settings,
    users: db.users.map(toPublicUser), // Never export password hashes or session tokens
    categories: db.categories,
    expenses: db.expenses,
    budgets: db.budgets,
    auditLogs: db.auditLogs,
  };
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="expenseflow-backup-${todayISO()}.json"`);
  res.send(JSON.stringify(backup, null, 2));
});

// Error fallback for unknown /api routes
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Mount Vite middleware in dev or serve dist/ in production
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env['PORT'] || 3000);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`ExpenseFlow server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ExpenseFlow server:', err);
  process.exit(1);
});
