import crypto from 'node:crypto';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { getDb, RECEIPTS_DIR, saveDb, type StoredUser } from './db.ts';

const SESSION_DURATION_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const RESET_DURATION_MS = 1000 * 60 * 30; // 30 minutes
const VERIFY_DURATION_MS = 1000 * 60 * 60 * 24; // 24 hours

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
function getSessionSecret(): string {
  return process.env['SESSION_SECRET'] || EPHEMERAL_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, expected.length);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(token).digest('hex');
}

export function hashTokenStable(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function createSession(userId: string): Promise<{ token: string; expiresAt: string }> {
  const db = getDb();
  const token = generateOpaqueToken();
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();
  db.sessions.push({
    id: `ses-${crypto.randomUUID()}`,
    tokenHash: hashToken(token),
    userId,
    expiresAt,
    createdAt: new Date().toISOString(),
  });
  await saveDb();
  return { token, expiresAt };
}

export async function revokeSession(token: string): Promise<void> {
  const db = getDb();
  const hashed = hashToken(token);
  db.sessions = db.sessions.filter((s) => s.tokenHash !== hashed);
  await saveDb();
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  const db = getDb();
  db.sessions = db.sessions.filter((s) => s.userId !== userId);
  await saveDb();
}

export async function createPasswordResetToken(userId: string): Promise<{ token: string; expiresAt: string }> {
  const db = getDb();
  const token = generateOpaqueToken();
  const expiresAt = new Date(Date.now() + RESET_DURATION_MS).toISOString();
  db.passwordResets = db.passwordResets.filter((r) => r.userId !== userId && !r.used);
  db.passwordResets.push({
    id: `rst-${crypto.randomUUID()}`,
    userId,
    tokenHash: hashTokenStable(token),
    expiresAt,
    used: false,
    createdAt: new Date().toISOString(),
  });
  await saveDb();
  return { token, expiresAt };
}

export async function createEmailVerificationToken(userId: string): Promise<{ token: string; expiresAt: string }> {
  const db = getDb();
  const token = generateOpaqueToken();
  const expiresAt = new Date(Date.now() + VERIFY_DURATION_MS).toISOString();
  db.emailVerifications = db.emailVerifications.filter((v) => v.userId !== userId && !v.used);
  db.emailVerifications.push({
    id: `ev-${crypto.randomUUID()}`,
    userId,
    tokenHash: hashTokenStable(token),
    expiresAt,
    used: false,
    createdAt: new Date().toISOString(),
  });
  await saveDb();
  return { token, expiresAt };
}

export function resolveReceiptPath(storedName: string): string | null {
  if (!storedName || storedName.includes('/') || storedName.includes('\\') || storedName.includes('..')) {
    return null;
  }
  const resolved = path.resolve(RECEIPTS_DIR, storedName);
  if (!resolved.startsWith(RECEIPTS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const trimmedStart = str.replace(/^\s+/, '');
  const safe =
    trimmedStart.startsWith('=') ||
    trimmedStart.startsWith('+') ||
    trimmedStart.startsWith('-') ||
    trimmedStart.startsWith('@') ||
    trimmedStart.startsWith('\t') ||
    trimmedStart.startsWith('\r')
      ? `'${str}`
      : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export interface AuthRequest extends Request {
  currentUser?: StoredUser;
  sessionToken?: string;
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }
  const db = getDb();
  const hashed = hashToken(token);
  const now = Date.now();
  const session = db.sessions.find((s) => s.tokenHash === hashed && new Date(s.expiresAt).getTime() > now);
  if (!session) {
    res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
    return;
  }
  const user = db.users.find((u) => u.id === session.userId);
  if (!user) {
    res.status(401).json({ error: 'Account not found.' });
    return;
  }
  if (user.status !== 'active') {
    res.status(403).json({ error: 'Your account has been deactivated. Contact an administrator.' });
    return;
  }
  req.currentUser = user;
  req.sessionToken = token;
  next();
}

export function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (!req.currentUser || req.currentUser.role !== 'admin') {
      res.status(403).json({ error: 'Administrator access required.' });
      return;
    }
    next();
  });
}

function cleanEnvValue(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function getEnvAdminCredentials(): { email: string; password: string } | null {
  const email = cleanEnvValue(process.env['ADMIN_INITIAL_EMAIL']).toLowerCase();
  const password = cleanEnvValue(process.env['ADMIN_INITIAL_PASSWORD']);
  if (!email || !email.includes('@') || !password || password.length < 8) {
    return null;
  }
  if (/^(MY_|YOUR_)/i.test(password)) {
    return null;
  }
  return { email, password };
}

export function isEnvAdminConfigured(): boolean {
  return getEnvAdminCredentials() !== null;
}

export function bootstrapAdminFromEnv(): void {
  const creds = getEnvAdminCredentials();
  if (!creds) return;
  const { email: envEmail, password: envPassword } = creds;

  const db = getDb();
  const existing = db.users.find((u) => u.email === envEmail);
  const now = new Date().toISOString();
  if (existing) {
    if (existing.role !== 'admin' || !verifyPassword(envPassword, existing.passwordHash)) {
      existing.role = 'admin';
      existing.status = 'active';
      existing.passwordHash = hashPassword(envPassword);
      existing.updatedAt = now;
      void saveDb();
    }
    return;
  }
  db.users.push({
    id: `usr-${crypto.randomUUID()}`,
    fullName: 'System Administrator',
    email: envEmail,
    passwordHash: hashPassword(envPassword),
    role: 'admin',
    status: 'active',
    emailVerified: true,
    preferences: {
      currency: db.settings.defaultCurrency,
      theme: 'light',
      timezone: 'Asia/Kolkata',
      dateFormat: 'DD/MM/YYYY',
      alertThresholds: { ...db.settings.defaultAlertThresholds },
    },
    createdAt: now,
    updatedAt: now,
  });
  void saveDb();
}
