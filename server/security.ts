import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { AuditLogEntry, SecurityPosture } from '../src/shared/types';

// Derive consistent signing keys from configured secrets so serverless instances verify tokens reliably;
// falls back to ephemeral in-memory random bytes when no env secret is set yet.
function resolveSigningKey(explicitEnv: string | undefined, purpose: string): string {
  const trimmedExplicit = explicitEnv?.trim();
  if (trimmedExplicit) return trimmedExplicit;
  const envPasscode = process.env.OPERATOR_PASSCODE?.trim();
  if (envPasscode) {
    return crypto.createHmac('sha256', envPasscode).update(purpose).digest('hex');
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

let claimedOperatorCredential: OperatorCredential | null = null;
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

export const OperatorAuthSchema = z.object({
  passcode: z.string().min(8).max(128)
});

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
const AUTH_LIMIT = 12;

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
        error: 'Rate limit exceeded. Please wait before retrying.',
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

export function getAuthMode(): SecurityPosture['authMode'] {
  const envPasscode = process.env.OPERATOR_PASSCODE?.trim();
  if (envPasscode) return 'env_passcode';
  if (claimedOperatorCredential) return 'claimed_hash';
  return 'unclaimed';
}

export async function claimFirstRunOperator(passcode: string): Promise<boolean> {
  if (process.env.OPERATOR_PASSCODE?.trim()) {
    return false;
  }
  if (claimedOperatorCredential) {
    return false;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await hashPasscode(passcode, salt);
  claimedOperatorCredential = {
    salt,
    hash,
    claimedAt: new Date().toISOString()
  };
  return true;
}

export async function verifyOperatorPasscode(passcode: string): Promise<boolean> {
  const normalized = passcode.trim();
  const envPasscode = process.env.OPERATOR_PASSCODE?.trim();
  if (envPasscode) {
    return timingSafeEqualStr(normalized, envPasscode) || timingSafeEqualStr(passcode, envPasscode);
  }
  if (!claimedOperatorCredential) {
    return false;
  }
  const candidateHash = await hashPasscode(normalized, claimedOperatorCredential.salt);
  if (timingSafeEqualStr(candidateHash, claimedOperatorCredential.hash)) {
    return true;
  }
  const exactHash = await hashPasscode(passcode, claimedOperatorCredential.salt);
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
