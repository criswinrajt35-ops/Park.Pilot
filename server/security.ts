import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { AuditLogEntry, SecurityPosture } from '../src/shared/types';

// Derive consistent signing keys from configured secrets so serverless instances verify tokens reliably;
// falls back to ephemeral in-memory random bytes when no env secret is set yet.
function resolveSigningKey(explicitEnv: string | undefined, purpose: string): string {
  const trimmedExplicit = explicitEnv?.trim();
  if (trimmedExplicit) return trimmedExplicit;
  const envSecret = process.env.OPERATOR_PASSWORD?.trim() || process.env.OPERATOR_PASSCODE?.trim();
  if (envSecret) {
    return crypto.createHmac('sha256', envSecret).update(purpose).digest('hex');
  }
  const envRecovery = process.env.OPERATOR_RECOVERY_KEY?.trim();
  if (envRecovery) {
    return crypto.createHmac('sha256', envRecovery).update(purpose).digest('hex');
  }
  return crypto.randomBytes(32).toString('hex');
}

const SESSION_SECRET = resolveSigningKey(process.env.SESSION_SECRET, 'park-pilot-session-v1');
const QR_SIGNING_SECRET = process.env.QR_SIGNING_SECRET?.trim() || resolveSigningKey(process.env.SESSION_SECRET, 'park-pilot-qr-v1');

interface OperatorCredential {
  salt: string;
  hash: string;
  claimedAt: string;
}

interface OperatorAccount {
  email: string;
  fullName: string;
  salt: string;
  hash: string;
  recoveryKeySalt: string;
  recoveryKeyHash: string;
  createdAt: string;
}

let claimedOperatorCredential: OperatorCredential | null = null;
let recoveredOperatorCredential: OperatorCredential | null = null;
let claimedRecoveryKeyCredential: OperatorCredential | null = null;
const operatorAccounts = new Map<string, OperatorAccount>();
const usedRecoveryChallenges = new Map<string, number>();
const failedChallengeAttempts = new Map<string, number>();
let blockedRequestsCount = 0;

// Tamper-evident SHA-256 hash-chained audit log
const auditLog: AuditLogEntry[] = [];
const GENESIS_HASH = '0'.repeat(64);

export function appendAuditLog(
  eventType: AuditLogEntry['eventType'],
  actor: string,
  outcome: AuditLogEntry['outcome'],
  summary: string
): AuditLogEntry {
  const prevHash = auditLog.length > 0 ? auditLog[auditLog.length - 1].hash : GENESIS_HASH;
  const id = `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const timestamp = new Date().toISOString();
  const safeSummary = sanitizeText(summary, 240);
  const safeActor = sanitizeText(actor, 80);

  const payload = `${prevHash}|${id}|${timestamp}|${eventType}|${safeActor}|${outcome}|${safeSummary}`;
  const hash = crypto.createHash('sha256').update(payload).digest('hex');

  const entry: AuditLogEntry = {
    id,
    timestamp,
    eventType,
    actor: safeActor,
    outcome,
    summary: safeSummary,
    prevHash,
    hash
  };

  auditLog.push(entry);
  if (auditLog.length > 300) {
    auditLog.shift();
  }
  return entry;
}

export function verifyAuditChain(): boolean {
  for (let i = 0; i < auditLog.length; i++) {
    const entry = auditLog[i];
    const expectedPrev = i === 0 ? GENESIS_HASH : auditLog[i - 1].hash;
    if (entry.prevHash !== expectedPrev) return false;
    const payload = `${entry.prevHash}|${entry.id}|${entry.timestamp}|${entry.eventType}|${entry.actor}|${entry.outcome}|${entry.summary}`;
    const expectedHash = crypto.createHash('sha256').update(payload).digest('hex');
    if (entry.hash !== expectedHash) return false;
  }
  return true;
}

export function getAuditLogEntries(): AuditLogEntry[] {
  return [...auditLog].reverse();
}

export function sanitizeText(input: string, maxLength = 200): string {
  return input
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLength);
}

export function sanitizePlate(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9- ]/g, '')
    .replace(/\s+/g, '-')
    .trim()
    .slice(0, 18);
}

// Cryptographic HMAC-SHA256 QR Pass Token Signing & Verification
export function signQrPayload(
  bookingCode: string,
  facilityId: string,
  slotId: string,
  vehiclePlate = 'UNSPECIFIED',
  durationHours = 1
): string {
  const plateB64 = Buffer.from(vehiclePlate, 'utf8').toString('base64url');
  const core = `PKP2.${bookingCode}.${facilityId}.${slotId}.${plateB64}.${durationHours}`;
  const sig = crypto
    .createHmac('sha256', QR_SIGNING_SECRET)
    .update(core)
    .digest('base64url')
    .slice(0, 24);
  return `${core}.${sig}`;
}

export function verifyQrPayload(rawPayload: string): {
  valid: boolean;
  bookingCode?: string;
  facilityId?: string;
  slotId?: string;
  vehiclePlate?: string;
  durationHours?: number;
  reason: string;
} {
  const trimmed = rawPayload.trim();
  const parts = trimmed.split('.');

  if (parts[0] === 'PKP2' && parts.length === 7) {
    const [, bookingCode, facilityId, slotId, plateB64, durationStr, providedSig] = parts;
    const durationHours = Number(durationStr);
    if (!bookingCode || !facilityId || !slotId || !plateB64 || !Number.isFinite(durationHours) || !providedSig) {
      return { valid: false, reason: 'Incomplete QR pass payload.' };
    }

    const core = `PKP2.${bookingCode}.${facilityId}.${slotId}.${plateB64}.${durationStr}`;
    const expectedSig = crypto
      .createHmac('sha256', QR_SIGNING_SECRET)
      .update(core)
      .digest('base64url')
      .slice(0, 24);

    if (!timingSafeEqualStr(providedSig, expectedSig)) {
      return { valid: false, reason: 'QR cryptographic signature mismatch (tampered or invalid pass).' };
    }

    let vehiclePlate = '';
    try {
      vehiclePlate = sanitizePlate(Buffer.from(plateB64, 'base64url').toString('utf8'));
    } catch {
      vehiclePlate = '';
    }

    return {
      valid: true,
      bookingCode,
      facilityId,
      slotId,
      vehiclePlate,
      durationHours,
      reason: 'HMAC-SHA256 QR pass signature verified.'
    };
  }

  if (parts[0] === 'PKP1' && parts.length === 5) {
    const [, bookingCode, facilityId, slotId, providedSig] = parts;
    if (!bookingCode || !facilityId || !slotId || !providedSig) {
      return { valid: false, reason: 'Incomplete QR pass payload.' };
    }

    const core = `PKP1.${bookingCode}.${facilityId}.${slotId}`;
    const expectedSig = crypto
      .createHmac('sha256', QR_SIGNING_SECRET)
      .update(core)
      .digest('base64url')
      .slice(0, 24);

    if (!timingSafeEqualStr(providedSig, expectedSig)) {
      return { valid: false, reason: 'QR cryptographic signature mismatch (tampered or invalid pass).' };
    }

    return {
      valid: true,
      bookingCode,
      facilityId,
      slotId,
      reason: 'HMAC-SHA256 QR pass signature verified.'
    };
  }

  return { valid: false, reason: 'Unrecognized QR pass format.' };
}

// Strict Zod schemas for untrusted API payloads
export const BookingCreateSchema = z.object({
  facilityId: z.string().min(2).max(64),
  slotId: z.string().min(2).max(64),
  driverName: z.string().min(2).max(80),
  vehiclePlate: z.string().min(4).max(20),
  vehicleType: z.enum(['standard', 'ev', 'accessible', 'two_wheeler']),
  arrivalTime: z.string().min(4).max(40),
  durationHours: z.number().int().min(1).max(24)
});

export const BookingCancelSchema = z.object({
  qrPayload: z.string().min(10).max(200).optional()
});

export const QrVerifySchema = z.object({
  qrPayload: z.string().min(4).max(240).optional(),
  bookingCode: z.string().min(4).max(40).optional()
});

export const OperatorGateActionSchema = z.object({
  bookingCode: z.string().min(4).max(40),
  qrPayload: z.string().max(240).optional()
});

export const SlotStatusUpdateSchema = z.object({
  status: z.enum(['available', 'maintenance'])
});

export const FacilityStatusUpdateSchema = z.object({
  status: z.enum(['open', 'restricted', 'full'])
});

export const OperatorClaimSchema = z
  .object({
    email: z.string().trim().email().max(160),
    password: z.string().max(128).optional(),
    passcode: z.string().max(128).optional()
  })
  .refine(
    (data) => {
      const secret = (data.password ?? data.passcode ?? '').trim();
      return secret.length >= 8 && secret.length <= 128;
    },
    { message: 'Portal password must be at least 8 characters.' }
  );

export const OperatorSignUpSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Enter your full name (at least 2 characters).').max(80),
    email: z.string().trim().email('Enter a valid Gmail ID (e.g. name@gmail.com).').max(160),
    password: z.string().max(128)
  })
  .refine(
    (data) => {
      const secret = data.password.trim();
      return secret.length >= 8 && secret.length <= 128;
    },
    { message: 'Password must be at least 8 characters.' }
  );

export const OperatorLoginSchema = z
  .object({
    email: z.string().trim().email().max(160),
    password: z.string().max(128).optional(),
    passcode: z.string().max(128).optional()
  })
  .refine(
    (data) => {
      const secret = (data.password ?? data.passcode ?? '').trim();
      return secret.length >= 1 && secret.length <= 128;
    },
    { message: 'Enter your operator Gmail ID and password.' }
  );

export const RecoveryEmailRequestSchema = z.object({
  email: z.string().trim().email().max(160)
});

export const RecoveryResetSchema = z
  .object({
    method: z.enum(['recovery_key', 'email_code']),
    recoveryKey: z.string().min(6).max(160).optional(),
    email: z.string().trim().email().max(160).optional(),
    resetCode: z.string().trim().min(6).max(32).optional(),
    challengeToken: z.string().min(16).max(1024).optional(),
    newPassword: z.string().max(128).optional(),
    newPasscode: z.string().max(128).optional()
  })
  .refine(
    (data) => {
      const secret = (data.newPassword ?? data.newPasscode ?? '').trim();
      return secret.length >= 8 && secret.length <= 128;
    },
    { message: 'New portal password must be at least 8 characters.' }
  );

// HTTP Security Headers Middleware (AI Studio iframe-compatible CSP, camera allowed for operator QR scan)
export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://maps.googleapis.com https://maps.gstatic.com https://vercel.live",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob: https://*.googleapis.com https://*.gstatic.com",
      "connect-src 'self' https://*.googleapis.com https://*.gstatic.com https://vercel.live wss://*.vercel.live",
      "media-src 'self' blob:",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'"
    ].join('; ')
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(self)');
  next();
}

// Sliding-Window Rate Limiter
interface RateBucket {
  timestamps: number[];
}

const rateBuckets = new Map<string, RateBucket>();
const WINDOW_MS = 60_000;
const READ_LIMIT = 200;
const WRITE_LIMIT = 45;
const AUTH_LIMIT = 25;

export function createRateLimiter(kind: 'read' | 'write' | 'auth') {
  const limit = kind === 'auth' ? AUTH_LIMIT : kind === 'write' ? WRITE_LIMIT : READ_LIMIT;

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${kind}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key) ?? { timestamps: [] };

    bucket.timestamps = bucket.timestamps.filter((t) => now - t < WINDOW_MS);
    if (bucket.timestamps.length >= limit) {
      blockedRequestsCount += 1;
      const retryAfterSec = Math.max(1, Math.ceil((WINDOW_MS - (now - bucket.timestamps[0])) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.setHeader('X-RateLimit-Limit', String(limit));
      res.setHeader('X-RateLimit-Remaining', '0');

      appendAuditLog(
        'rate_limit_blocked',
        `client:${ip}`,
        'blocked',
        `Rate limit exceeded on ${kind} endpoint ${req.path}`
      );

      res.status(429).json({
        error: `Too many attempts. Please wait ${retryAfterSec}s before retrying.`,
        retryAfterSeconds: retryAfterSec
      });
      return;
    }

    bucket.timestamps.push(now);
    rateBuckets.set(key, bucket);
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, limit - bucket.timestamps.length)));
    next();
  };
}

// Scrypt password hashing and constant-time comparison
function hashPasscode(passcode: string, salt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(passcode, salt, 64, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey.toString('hex'));
    });
  });
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getConfiguredEnvPassword(): string {
  return process.env.OPERATOR_PASSWORD?.trim() || process.env.OPERATOR_PASSCODE?.trim() || '';
}

export function getAuthMode(): SecurityPosture['authMode'] {
  if (recoveredOperatorCredential) return 'recovered_override';
  if (getConfiguredEnvPassword()) return 'env_passcode';
  if (claimedOperatorCredential || operatorAccounts.size > 0) return 'claimed_hash';
  return 'unclaimed';
}

export function isRecoveryKeyConfigured(): boolean {
  return Boolean(
    process.env.OPERATOR_RECOVERY_KEY?.trim() ||
      claimedRecoveryKeyCredential ||
      operatorAccounts.size > 0
  );
}

export const EXCLUSIVE_ADMIN_RECOVERY_EMAIL = 'criswinrajt35@gmail.com';

export function isAdminEmailRecoveryConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export function isAdminEmailSetWithoutMailer(): boolean {
  return !process.env.RESEND_API_KEY?.trim();
}

function formatNewRecoveryKey(): string {
  const hex = crypto.randomBytes(12).toString('hex').toUpperCase();
  return `PKP-REC-${hex.slice(0, 6)}-${hex.slice(6, 12)}-${hex.slice(12, 18)}-${hex.slice(18, 24)}`;
}

export async function generateAndStoreRecoveryKey(subjectEmail?: string): Promise<string> {
  const formatted = formatNewRecoveryKey();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await hashPasscode(formatted, salt);

  const normalized = subjectEmail?.trim().toLowerCase();
  if (normalized && operatorAccounts.has(normalized)) {
    const account = operatorAccounts.get(normalized)!;
    account.recoveryKeySalt = salt;
    account.recoveryKeyHash = hash;
    return formatted;
  }

  claimedRecoveryKeyCredential = {
    salt,
    hash,
    claimedAt: new Date().toISOString()
  };
  return formatted;
}

export async function verifyRecoveryKey(candidateKey: string): Promise<boolean> {
  const normalized = candidateKey.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!normalized) return false;

  const envRecoveryKey = process.env.OPERATOR_RECOVERY_KEY?.trim();
  if (envRecoveryKey && timingSafeEqualStr(normalized, envRecoveryKey)) {
    return true;
  }

  if (claimedRecoveryKeyCredential) {
    const candidateHash = await hashPasscode(normalized, claimedRecoveryKeyCredential.salt);
    if (timingSafeEqualStr(candidateHash, claimedRecoveryKeyCredential.hash)) {
      return true;
    }
    const upperHash = await hashPasscode(normalized.toUpperCase(), claimedRecoveryKeyCredential.salt);
    if (timingSafeEqualStr(upperHash, claimedRecoveryKeyCredential.hash)) {
      return true;
    }
  }

  return false;
}

export function verifyAdminEmailMatch(submittedEmail: string): boolean {
  return timingSafeEqualStr(submittedEmail.trim().toLowerCase(), EXCLUSIVE_ADMIN_RECOVERY_EMAIL);
}

interface RecoveryChallengePayload {
  typ: 'op_reset';
  jti: string;
  codeMac: string;
  exp: number;
}

function cleanupExpiredChallenges(): void {
  const now = Date.now();
  for (const [jti, exp] of usedRecoveryChallenges.entries()) {
    if (now > exp) {
      usedRecoveryChallenges.delete(jti);
      failedChallengeAttempts.delete(jti);
    }
  }
}

export async function issueAndSendEmailRecoveryChallenge(
  submittedEmail: string
): Promise<{ mailerConfigured: boolean; delivered: boolean; challengeToken: string | null }> {
  const adminEmail = EXCLUSIVE_ADMIN_RECOVERY_EMAIL;
  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (!resendApiKey) {
    return { mailerConfigured: false, delivered: false, challengeToken: null };
  }

  if (!verifyAdminEmailMatch(submittedEmail)) {
    return { mailerConfigured: true, delivered: false, challengeToken: null };
  }

  cleanupExpiredChallenges();
  const otp = String(crypto.randomInt(100000, 999999));
  const jti = crypto.randomBytes(12).toString('hex');
  const exp = Date.now() + 10 * 60 * 1000;
  const codeMac = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${jti}|${adminEmail}|${otp}`)
    .digest('hex');

  const payloadObj: RecoveryChallengePayload = {
    typ: 'op_reset',
    jti,
    codeMac,
    exp
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const fromAddress =
    process.env.OPERATOR_EMAIL_FROM?.trim() || 'Park Pilot Security <onboarding@resend.dev>';

  const mailRes = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: fromAddress,
      to: [adminEmail],
      subject: 'Park Pilot Operator Password Recovery Code',
      text: [
        'A password reset was requested for the Park Pilot Operator Portal.',
        '',
        `One-time recovery code: ${otp}`,
        '',
        'This code expires in 10 minutes and can only be used once.',
        'If you did not request this reset, you can safely ignore this message.'
      ].join('\n')
    })
  });

  if (!mailRes.ok) {
    if (mailRes.status === 401) {
      throw new Error('MAIL_AUTH_FAILED');
    }
    if (mailRes.status === 403 || mailRes.status === 422) {
      throw new Error('MAIL_SENDER_RESTRICTED');
    }
    throw new Error(`MAIL_DELIVERY_${mailRes.status}`);
  }

  return {
    mailerConfigured: true,
    delivered: true,
    challengeToken: `${payloadB64}.${sigB64}`
  };
}

export function verifyEmailRecoveryChallenge(
  challengeToken: string,
  submittedEmail: string,
  resetCode: string
): { ok: boolean; reason: string } {
  cleanupExpiredChallenges();
  const parts = challengeToken.trim().split('.');
  if (parts.length !== 2) {
    return { ok: false, reason: 'Invalid recovery session token. Request a new code.' };
  }

  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  if (!timingSafeEqualStr(sigB64, expectedSig)) {
    return { ok: false, reason: 'Invalid or expired recovery session.' };
  }

  let parsed: RecoveryChallengePayload;
  try {
    parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as RecoveryChallengePayload;
  } catch {
    return { ok: false, reason: 'Malformed recovery challenge.' };
  }

  if (parsed.typ !== 'op_reset' || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
    return { ok: false, reason: 'Recovery code has expired. Request a new code.' };
  }

  if (usedRecoveryChallenges.has(parsed.jti)) {
    return { ok: false, reason: 'Recovery code has already been used. Request a new code.' };
  }

  const attempts = failedChallengeAttempts.get(parsed.jti) ?? 0;
  if (attempts >= 5) {
    return { ok: false, reason: 'Too many incorrect codes entered. Request a new recovery code.' };
  }

  if (!verifyAdminEmailMatch(submittedEmail)) {
    failedChallengeAttempts.set(parsed.jti, attempts + 1);
    return { ok: false, reason: 'Invalid email address or recovery code.' };
  }

  const cleanCode = resetCode.replace(/[\s-]/g, '').trim();
  const candidateMac = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${parsed.jti}|${submittedEmail.trim().toLowerCase()}|${cleanCode}`)
    .digest('hex');

  if (!timingSafeEqualStr(candidateMac, parsed.codeMac)) {
    failedChallengeAttempts.set(parsed.jti, attempts + 1);
    return { ok: false, reason: 'Invalid email address or recovery code.' };
  }

  usedRecoveryChallenges.set(parsed.jti, parsed.exp);
  failedChallengeAttempts.delete(parsed.jti);
  return { ok: true, reason: 'Email recovery code verified.' };
}

export async function registerOperatorAccount(
  fullName: string,
  email: string,
  password: string
): Promise<
  | { ok: true; email: string; fullName: string; recoveryKey: string }
  | { ok: false; error: string }
> {
  const emailNormalized = email.trim().toLowerCase();
  if (operatorAccounts.has(emailNormalized)) {
    return {
      ok: false,
      error: 'An operator account with this Gmail ID already exists. Please Sign In instead.'
    };
  }
  if (
    verifyAdminEmailMatch(emailNormalized) &&
    (getConfiguredEnvPassword() || recoveredOperatorCredential || claimedOperatorCredential)
  ) {
    return {
      ok: false,
      error: 'This Gmail ID is already registered as the primary operator. Sign In or use Forgot password?.'
    };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await hashPasscode(password.trim(), salt);
  const recoveryKey = formatNewRecoveryKey();
  const recoveryKeySalt = crypto.randomBytes(16).toString('hex');
  const recoveryKeyHash = await hashPasscode(recoveryKey, recoveryKeySalt);

  const safeName = sanitizeText(fullName, 80);
  operatorAccounts.set(emailNormalized, {
    email: emailNormalized,
    fullName: safeName,
    salt,
    hash,
    recoveryKeySalt,
    recoveryKeyHash,
    createdAt: new Date().toISOString()
  });

  return {
    ok: true,
    email: emailNormalized,
    fullName: safeName,
    recoveryKey
  };
}

export function hasRegisteredOperatorAccount(email: string): boolean {
  return operatorAccounts.has(email.trim().toLowerCase());
}

export async function verifyOperatorAccountPassword(
  email: string,
  password: string
): Promise<{ valid: boolean; accountFound: boolean; fullName?: string }> {
  const emailNormalized = email.trim().toLowerCase();
  const account = operatorAccounts.get(emailNormalized);
  if (!account) {
    return { valid: false, accountFound: false };
  }

  const normalized = password.trim();
  const candidateHash = await hashPasscode(normalized, account.salt);
  if (timingSafeEqualStr(candidateHash, account.hash)) {
    return { valid: true, accountFound: true, fullName: account.fullName };
  }
  const exactHash = await hashPasscode(password, account.salt);
  return {
    valid: timingSafeEqualStr(exactHash, account.hash),
    accountFound: true,
    fullName: account.fullName
  };
}

export async function verifyAndResetRegisteredAccountByRecoveryKey(
  candidateKey: string,
  newPassword: string,
  targetEmail?: string
): Promise<{ matched: boolean; ok: boolean; email?: string }> {
  const normalizedKey = candidateKey.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!normalizedKey) return { matched: false, ok: false };

  const normalizedEmail = targetEmail?.trim().toLowerCase();
  if (normalizedEmail) {
    const account = operatorAccounts.get(normalizedEmail);
    if (!account) return { matched: false, ok: false };

    const keyHash = await hashPasscode(normalizedKey, account.recoveryKeySalt);
    const upperKeyHash = await hashPasscode(normalizedKey.toUpperCase(), account.recoveryKeySalt);
    if (
      !timingSafeEqualStr(keyHash, account.recoveryKeyHash) &&
      !timingSafeEqualStr(upperKeyHash, account.recoveryKeyHash)
    ) {
      return { matched: true, ok: false, email: account.email };
    }

    const newSalt = crypto.randomBytes(16).toString('hex');
    account.salt = newSalt;
    account.hash = await hashPasscode(newPassword.trim(), newSalt);
    return { matched: true, ok: true, email: account.email };
  }

  for (const account of operatorAccounts.values()) {
    const keyHash = await hashPasscode(normalizedKey, account.recoveryKeySalt);
    const upperKeyHash = await hashPasscode(normalizedKey.toUpperCase(), account.recoveryKeySalt);
    if (
      timingSafeEqualStr(keyHash, account.recoveryKeyHash) ||
      timingSafeEqualStr(upperKeyHash, account.recoveryKeyHash)
    ) {
      const newSalt = crypto.randomBytes(16).toString('hex');
      account.salt = newSalt;
      account.hash = await hashPasscode(newPassword.trim(), newSalt);
      return { matched: true, ok: true, email: account.email };
    }
  }

  return { matched: false, ok: false };
}

export async function claimFirstRunOperator(password: string): Promise<boolean> {
  if (getConfiguredEnvPassword() || recoveredOperatorCredential) {
    return false;
  }
  if (claimedOperatorCredential) {
    return false;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await hashPasscode(password, salt);
  claimedOperatorCredential = {
    salt,
    hash,
    claimedAt: new Date().toISOString()
  };
  return true;
}

export async function applyRecoveredOperatorPasscode(newPassword: string): Promise<void> {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await hashPasscode(newPassword, salt);
  const credential: OperatorCredential = {
    salt,
    hash,
    claimedAt: new Date().toISOString()
  };

  if (getConfiguredEnvPassword()) {
    recoveredOperatorCredential = credential;
  } else {
    recoveredOperatorCredential = null;
    claimedOperatorCredential = credential;
  }
}

export async function verifyOperatorPasscode(password: string): Promise<boolean> {
  const normalized = password.trim();

  if (recoveredOperatorCredential) {
    const candidateHash = await hashPasscode(normalized, recoveredOperatorCredential.salt);
    if (timingSafeEqualStr(candidateHash, recoveredOperatorCredential.hash)) return true;
    const exactHash = await hashPasscode(password, recoveredOperatorCredential.salt);
    return timingSafeEqualStr(exactHash, recoveredOperatorCredential.hash);
  }

  const envSecret = getConfiguredEnvPassword();
  if (envSecret) {
    return timingSafeEqualStr(normalized, envSecret) || timingSafeEqualStr(password, envSecret);
  }

  if (!claimedOperatorCredential) {
    return false;
  }
  const candidateHash = await hashPasscode(normalized, claimedOperatorCredential.salt);
  if (timingSafeEqualStr(candidateHash, claimedOperatorCredential.hash)) {
    return true;
  }
  const exactHash = await hashPasscode(password, claimedOperatorCredential.salt);
  return timingSafeEqualStr(exactHash, claimedOperatorCredential.hash);
}

// Signed HMAC-SHA256 Bearer token issuance & verification
interface SessionPayload {
  sub: string;
  role: 'operator';
  iat: number;
  exp: number;
}

export function issueBearerToken(subject: string): { token: string; expiresAt: string } {
  const iat = Date.now();
  const exp = iat + 4 * 60 * 60 * 1000; // 4 hours
  const payloadObj: SessionPayload = {
    sub: subject,
    role: 'operator',
    iat,
    exp
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return {
    token: `${payloadB64}.${signature}`,
    expiresAt: new Date(exp).toISOString()
  };
}

export function verifyBearerToken(authHeader?: string): SessionPayload | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const rawToken = authHeader.slice('Bearer '.length).trim();
  const parts = rawToken.split('.');
  if (parts.length !== 2) return null;

  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  if (!timingSafeEqualStr(sigB64, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as SessionPayload;
    if (parsed.role !== 'operator' || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function requireOperatorAuth(req: Request, res: Response, next: NextFunction): void {
  const session = verifyBearerToken(req.headers.authorization);
  if (!session) {
    appendAuditLog(
      'unauthorized_probe',
      `client:${req.ip || 'unknown'}`,
      'blocked',
      `Unauthorized attempt to access protected operator route ${req.method} ${req.path}`
    );
    res.status(401).json({
      error: 'Operator sign-in required for this action.'
    });
    return;
  }
  (req as Request & { operatorSession?: SessionPayload }).operatorSession = session;
  next();
}

export function getSecurityPosture(authHeader?: string): SecurityPosture {
  const session = verifyBearerToken(authHeader);
  return {
    authMode: getAuthMode(),
    operatorAuthenticated: Boolean(session),
    recoveryKeyConfigured: isRecoveryKeyConfigured(),
    adminEmailRecoveryConfigured: isAdminEmailRecoveryConfigured(),
    adminEmailSetWithoutMailer: isAdminEmailSetWithoutMailer(),
    cspEnforced: true,
    qrSignatureAlgorithm: 'HMAC-SHA256',
    rateLimiterActive: true,
    rateLimitWindowSeconds: WINDOW_MS / 1000,
    writeLimitPerWindow: WRITE_LIMIT,
    readLimitPerWindow: READ_LIMIT,
    blockedRequestsCount,
    auditChainLength: auditLog.length,
    auditChainVerified: verifyAuditChain(),
    bearerMemoryOnly: true
  };
}
