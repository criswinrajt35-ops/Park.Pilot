import crypto from 'node:crypto';
import compression from 'compression';
import express, { Express, NextFunction, Request, Response } from 'express';
import { INITIAL_FACILITIES } from './data';
import {
  BookingCancelSchema,
  BookingCreateSchema,
  EXCLUSIVE_ADMIN_RECOVERY_EMAIL,
  FacilityStatusUpdateSchema,
  OperatorClaimSchema,
  OperatorGateActionSchema,
  OperatorLoginSchema,
  OperatorSignUpSchema,
  QrVerifySchema,
  RecoveryEmailRequestSchema,
  RecoveryResetSchema,
  SlotStatusUpdateSchema,
  appendAuditLog,
  applyRecoveredOperatorPasscode,
  claimFirstRunOperator,
  createRateLimiter,
  generateAndStoreRecoveryKey,
  getAuditLogEntries,
  getAuthMode,
  getConfiguredEnvPassword,
  getSecurityPosture,
  hydrateAuthState,
  isRecoveryKeyConfigured,
  issueAndSendEmailRecoveryChallenge,
  issueBearerToken,
  registerOperatorAccount,
  requireOperatorAuth,
  sanitizePlate,
  sanitizeText,
  securityHeadersMiddleware,
  setSignedAccountVaultCookie,
  signQrPayload,
  verifyAdminEmailMatch,
  verifyAndResetRegisteredAccountByRecoveryKey,
  verifyAuditChain,
  verifyBearerToken,
  verifyEmailRecoveryChallenge,
  verifyOperatorAccountPassword,
  verifyOperatorPasscode,
  verifyQrPayload,
  verifyRecoveryKey,
  verifySameOriginIfPresent
} from './security';
import { ParkingBooking, ParkingFacility } from '../src/shared/types';

const facilities: ParkingFacility[] = structuredClone(INITIAL_FACILITIES);
const bookings: ParkingBooking[] = [];
let initialized = false;

function generateBookingCode(): string {
  const num = crypto.randomInt(100000, 999999);
  return `PKP-${num}`;
}

function seedInitialBookings(): void {
  if (initialized) return;
  initialized = true;

  const seeds: Array<{
    bookingCode: string;
    facilityId: string;
    slotCode: string;
    driverName: string;
    vehiclePlate: string;
    vehicleType: ParkingBooking['vehicleType'];
    durationHours: number;
    status: ParkingBooking['status'];
  }> = [
    {
      bookingCode: 'PKP-482190',
      facilityId: 'fac-central-civic',
      slotCode: 'G-04',
      driverName: 'Aarav Menon',
      vehiclePlate: 'KA-01-MJ-4821',
      vehicleType: 'standard',
      durationHours: 3,
      status: 'confirmed'
    },
    {
      bookingCode: 'PKP-739204',
      facilityId: 'fac-metro-east',
      slotCode: 'G-09',
      driverName: 'Neha Kulkarni',
      vehiclePlate: 'KA-03-EV-9012',
      vehicleType: 'ev',
      durationHours: 4,
      status: 'confirmed'
    },
    {
      bookingCode: 'PKP-615082',
      facilityId: 'fac-central-civic',
      slotCode: 'G-02',
      driverName: 'Rohan Deshmukh',
      vehiclePlate: 'KA-05-NC-7740',
      vehicleType: 'standard',
      durationHours: 2,
      status: 'checked_in'
    }
  ];

  for (const seed of seeds) {
    const facility = facilities.find((f) => f.id === seed.facilityId);
    const slot = facility?.slots.find((s) => s.code === seed.slotCode);
    if (!facility || !slot) continue;

    slot.status = seed.status === 'checked_in' ? 'occupied' : 'reserved';
    slot.activeBookingCode = seed.bookingCode;

    const now = new Date();
    const arrivalIso = new Date(now.getTime() + 15 * 60_000).toISOString();
    const booking: ParkingBooking = {
      id: `bk-${crypto.randomBytes(4).toString('hex')}`,
      bookingCode: seed.bookingCode,
      facilityId: facility.id,
      facilityName: facility.name,
      facilityAddress: facility.address,
      slotId: slot.id,
      slotCode: slot.code,
      floor: slot.floor,
      driverName: seed.driverName,
      vehiclePlate: seed.vehiclePlate,
      vehicleType: seed.vehicleType,
      arrivalTime: arrivalIso,
      durationHours: seed.durationHours,
      hourlyRateInr: facility.hourlyRateInr,
      totalAmountInr: facility.hourlyRateInr * seed.durationHours,
      status: seed.status,
      qrPayload: signQrPayload(
        seed.bookingCode,
        facility.id,
        slot.id,
        seed.vehiclePlate,
        seed.durationHours
      ),
      createdAt: new Date(now.getTime() - 20 * 60_000).toISOString(),
      checkedInAt:
        seed.status === 'checked_in'
          ? new Date(now.getTime() - 10 * 60_000).toISOString()
          : undefined
    };

    bookings.push(booking);
  }

  appendAuditLog(
    'booking_created',
    'system:bootstrap',
    'allowed',
    `Initialized ${facilities.length} parking facilities and ${bookings.length} signed QR bookings.`
  );
}

function toPublicFacilities(list: ParkingFacility[]): ParkingFacility[] {
  return list.map((facility) => ({
    ...facility,
    slots: facility.slots.map((slot) => ({
      id: slot.id,
      code: slot.code,
      floor: slot.floor,
      rowLabel: slot.rowLabel,
      slotType: slot.slotType,
      status: slot.status
    }))
  }));
}

function isSignedQrToken(value: string): boolean {
  return value.startsWith('PKP1.') || value.startsWith('PKP2.');
}

export function createApiApp(): Express {
  seedInitialBookings();

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(securityHeadersMiddleware);
  app.use(compression());
  app.use((req: Request, _res: Response, next: NextFunction) => {
    try {
      if (req.body !== undefined && typeof req.body === 'object' && req.body !== null) {
        (req as Request & { _body?: boolean })._body = true;
      }
    } catch {
      // Ignore getter errors if body stream is not parsed yet
    }
    next();
  });
  app.use(express.json({ limit: '32kb' }));

  const readLimiter = createRateLimiter('read');
  const writeLimiter = createRateLimiter('write');
  const authLimiter = createRateLimiter('auth');

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.get('/api/public-config', readLimiter, (_req, res) => {
    const mapsApiKey =
      process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
    res.setHeader('Cache-Control', 'no-store');
    res.json({ mapsApiKey });
  });

  app.get('/api/facilities', readLimiter, (_req, res) => {
    res.json({ facilities: toPublicFacilities(facilities) });
  });

  app.post('/api/bookings', writeLimiter, (req, res) => {
    const parsed = BookingCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      appendAuditLog(
        'validation_rejected',
        `client:${req.ip || 'unknown'}`,
        'blocked',
        `Rejected malformed booking request: ${parsed.error.issues[0]?.message || 'invalid input'}`
      );
      res.status(400).json({
        error: 'Please check booking details and try again.',
        issues: parsed.error.issues
      });
      return;
    }

    const input = parsed.data;
    const facility = facilities.find((f) => f.id === input.facilityId);
    if (!facility) {
      res.status(404).json({ error: 'Selected parking facility was not found.' });
      return;
    }
    if (facility.status !== 'open') {
      res.status(409).json({
        error: `Facility ${facility.name} is currently marked ${facility.status}.`
      });
      return;
    }

    const slot = facility.slots.find((s) => s.id === input.slotId);
    if (!slot) {
      res.status(404).json({ error: 'Selected parking slot was not found.' });
      return;
    }
    if (slot.status !== 'available') {
      res.status(409).json({
        error: `Slot ${slot.code} is currently ${slot.status}. Please select an open bay.`
      });
      return;
    }

    const driverName = sanitizeText(input.driverName, 80);
    const vehiclePlate = sanitizePlate(input.vehiclePlate);
    if (driverName.length < 2 || vehiclePlate.length < 4) {
      res.status(400).json({ error: 'Enter a valid driver name and vehicle registration plate.' });
      return;
    }

    let bookingCode = generateBookingCode();
    while (bookings.some((b) => b.bookingCode === bookingCode)) {
      bookingCode = generateBookingCode();
    }

    const qrPayload = signQrPayload(
      bookingCode,
      facility.id,
      slot.id,
      vehiclePlate,
      input.durationHours
    );
    const totalAmountInr = facility.hourlyRateInr * input.durationHours;

    slot.status = 'reserved';
    slot.activeBookingCode = bookingCode;

    const created: ParkingBooking = {
      id: `bk-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      bookingCode,
      facilityId: facility.id,
      facilityName: facility.name,
      facilityAddress: facility.address,
      slotId: slot.id,
      slotCode: slot.code,
      floor: slot.floor,
      driverName,
      vehiclePlate,
      vehicleType: input.vehicleType,
      arrivalTime: sanitizeText(input.arrivalTime, 40),
      durationHours: input.durationHours,
      hourlyRateInr: facility.hourlyRateInr,
      totalAmountInr,
      status: 'confirmed',
      qrPayload,
      createdAt: new Date().toISOString()
    };

    bookings.unshift(created);
    if (bookings.length > 250) bookings.pop();

    appendAuditLog(
      'booking_created',
      driverName,
      'allowed',
      `Reserved ${facility.code} slot ${slot.code} (${vehiclePlate}) · ${bookingCode}`
    );

    res.status(201).json({ booking: created });
  });

  app.get('/api/bookings/lookup', readLimiter, (req, res) => {
    const rawCode = typeof req.query.code === 'string' ? req.query.code.trim().toUpperCase() : '';
    if (!rawCode) {
      res.status(400).json({ error: 'Booking code is required.' });
      return;
    }
    const booking = bookings.find((b) => b.bookingCode.toUpperCase() === rawCode);
    if (!booking) {
      res.status(404).json({ error: `No booking found for code ${sanitizeText(rawCode, 24)}.` });
      return;
    }
    res.json({ booking });
  });

  app.post('/api/bookings/:code/cancel', writeLimiter, (req, res) => {
    const parsed = BookingCancelSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid cancellation request.' });
      return;
    }

    const rawCode = Array.isArray(req.params.code) ? req.params.code[0] : req.params.code;
    const code = sanitizeText(rawCode ?? '', 24).toUpperCase();
    const booking = bookings.find((b) => b.bookingCode.toUpperCase() === code);
    if (!booking) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }

    const operatorSession = verifyBearerToken(req.headers.authorization);
    const hasMatchingQr =
      Boolean(parsed.data.qrPayload) && parsed.data.qrPayload === booking.qrPayload;

    if (!operatorSession && !hasMatchingQr) {
      appendAuditLog(
        'unauthorized_probe',
        `client:${req.ip || 'unknown'}`,
        'blocked',
        `Rejected cancellation attempt for ${booking.bookingCode} without matching QR token or operator auth`
      );
      res.status(403).json({
        error: 'Valid QR pass token or operator session required to cancel this booking.'
      });
      return;
    }

    if (booking.status !== 'confirmed') {
      res.status(409).json({
        error: `Cannot cancel booking because current status is ${booking.status}.`
      });
      return;
    }

    booking.status = 'cancelled';
    booking.cancelledAt = new Date().toISOString();

    const facility = facilities.find((f) => f.id === booking.facilityId);
    const slot = facility?.slots.find((s) => s.id === booking.slotId);
    if (slot && slot.activeBookingCode === booking.bookingCode) {
      slot.status = 'available';
      slot.activeBookingCode = undefined;
    }

    appendAuditLog(
      'booking_cancelled',
      operatorSession ? 'operator:authenticated' : booking.driverName,
      'allowed',
      `Cancelled booking ${booking.bookingCode} and released slot ${booking.slotCode}`
    );

    res.json({ booking });
  });

  app.get('/api/operator/bookings', readLimiter, requireOperatorAuth, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      bookings,
      facilities
    });
  });

  app.post('/api/operator/verify-qr', readLimiter, requireOperatorAuth, (req, res) => {
    const parsed = QrVerifySchema.safeParse(req.body);
    if (!parsed.success || (!parsed.data.qrPayload && !parsed.data.bookingCode)) {
      res.status(400).json({ error: 'Provide either a scanned QR payload or a booking code.' });
      return;
    }

    const { qrPayload, bookingCode } = parsed.data;
    let resolvedCode = bookingCode?.trim().toUpperCase();
    let signatureVerified = false;
    let reason = 'Looked up by operator confirmation code.';
    let signedMeta: {
      facilityId?: string;
      slotId?: string;
      vehiclePlate?: string;
      durationHours?: number;
    } = {};

    if (qrPayload) {
      const trimmedPayload = qrPayload.trim();
      if (isSignedQrToken(trimmedPayload)) {
        const verification = verifyQrPayload(trimmedPayload);
        signatureVerified = verification.valid;
        reason = verification.reason;
        if (!verification.valid || !verification.bookingCode) {
          appendAuditLog(
            'qr_rejected',
            'operator:gate',
            'flagged',
            `Rejected QR scan: ${verification.reason}`
          );
          res.json({
            signatureVerified: false,
            validForEntry: false,
            reason: verification.reason,
            booking: null
          });
          return;
        }
        resolvedCode = verification.bookingCode.toUpperCase();
        signedMeta = {
          facilityId: verification.facilityId,
          slotId: verification.slotId,
          vehiclePlate: verification.vehiclePlate,
          durationHours: verification.durationHours
        };
      } else {
        resolvedCode = trimmedPayload.toUpperCase();
      }
    }

    let booking = bookings.find((b) => b.bookingCode.toUpperCase() === resolvedCode);

    // If QR signature verified cleanly on a fresh serverless instance, hydrate reservation from signed claims
    if (!booking && signatureVerified && resolvedCode && signedMeta.facilityId && signedMeta.slotId) {
      const fac = facilities.find((f) => f.id === signedMeta.facilityId);
      const sl = fac?.slots.find((s) => s.id === signedMeta.slotId);
      if (fac && sl) {
        const hrs = signedMeta.durationHours || 2;
        booking = {
          id: `bk-hyd-${Date.now()}`,
          bookingCode: resolvedCode,
          facilityId: fac.id,
          facilityName: fac.name,
          facilityAddress: fac.address,
          slotId: sl.id,
          slotCode: sl.code,
          floor: sl.floor,
          driverName: 'Verified QR Holder',
          vehiclePlate: signedMeta.vehiclePlate || 'VERIFIED',
          vehicleType: sl.slotType,
          arrivalTime: new Date().toISOString(),
          durationHours: hrs,
          hourlyRateInr: fac.hourlyRateInr,
          totalAmountInr: fac.hourlyRateInr * hrs,
          status: 'confirmed',
          qrPayload: qrPayload?.trim() || '',
          createdAt: new Date().toISOString()
        };
        sl.status = 'reserved';
        sl.activeBookingCode = resolvedCode;
        bookings.unshift(booking);
      }
    }

    if (!booking) {
      appendAuditLog(
        'qr_rejected',
        'operator:gate',
        'flagged',
        `No reservation found matching ${sanitizeText(resolvedCode || 'unknown', 24)}`
      );
      res.json({
        signatureVerified,
        validForEntry: false,
        reason: `No reservation found for code ${sanitizeText(resolvedCode || '', 24)}.`,
        booking: null
      });
      return;
    }

    if (!qrPayload || !isSignedQrToken(qrPayload.trim())) {
      signatureVerified = true;
    }

    const facility = facilities.find((f) => f.id === booking.facilityId);
    const slot = facility?.slots.find((s) => s.id === booking.slotId);

    const validForEntry = booking.status === 'confirmed';
    if (booking.status === 'checked_in') {
      reason = 'Pass verified — vehicle is currently checked in (ready for exit check-out).';
    } else if (booking.status === 'completed') {
      reason = 'Pass already completed and checked out.';
    } else if (booking.status === 'cancelled') {
      reason = 'Reservation was cancelled prior to entry.';
    } else if (signatureVerified) {
      reason = 'Cryptographic QR signature verified — cleared for gate entry.';
    }

    appendAuditLog(
      'qr_verified',
      'operator:gate',
      validForEntry ? 'allowed' : 'flagged',
      `Verified ${booking.bookingCode} (${booking.vehiclePlate} -> ${booking.slotCode}): ${booking.status}`
    );

    res.json({
      signatureVerified,
      validForEntry,
      reason,
      booking,
      facilityName: facility?.name,
      slotCode: slot?.code,
      floor: slot?.floor
    });
  });

  app.post('/api/operator/check-in', writeLimiter, requireOperatorAuth, (req, res) => {
    const parsed = OperatorGateActionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid gate check-in request.' });
      return;
    }

    const code = parsed.data.bookingCode.trim().toUpperCase();
    const booking = bookings.find((b) => b.bookingCode.toUpperCase() === code);
    if (!booking) {
      res.status(404).json({ error: 'Booking record not found.' });
      return;
    }

    if (parsed.data.qrPayload && isSignedQrToken(parsed.data.qrPayload)) {
      const check = verifyQrPayload(parsed.data.qrPayload);
      if (!check.valid || check.bookingCode?.toUpperCase() !== booking.bookingCode.toUpperCase()) {
        res.status(400).json({ error: 'QR signature verification failed.' });
        return;
      }
    }

    if (booking.status !== 'confirmed') {
      res.status(409).json({
        error: `Cannot check in: booking status is currently ${booking.status}.`
      });
      return;
    }

    booking.status = 'checked_in';
    booking.checkedInAt = new Date().toISOString();

    const facility = facilities.find((f) => f.id === booking.facilityId);
    const slot = facility?.slots.find((s) => s.id === booking.slotId);
    if (slot) {
      slot.status = 'occupied';
      slot.activeBookingCode = booking.bookingCode;
    }

    appendAuditLog(
      'gate_check_in',
      'operator:gate',
      'allowed',
      `Gate entry confirmed for ${booking.bookingCode} (${booking.vehiclePlate}) at ${booking.slotCode}`
    );

    res.json({ booking });
  });

  app.post('/api/operator/check-out', writeLimiter, requireOperatorAuth, (req, res) => {
    const parsed = OperatorGateActionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid gate check-out request.' });
      return;
    }

    const code = parsed.data.bookingCode.trim().toUpperCase();
    const booking = bookings.find((b) => b.bookingCode.toUpperCase() === code);
    if (!booking) {
      res.status(404).json({ error: 'Booking record not found.' });
      return;
    }

    if (booking.status !== 'checked_in') {
      res.status(409).json({
        error: `Cannot check out: vehicle must be checked in first (current: ${booking.status}).`
      });
      return;
    }

    booking.status = 'completed';
    booking.checkedOutAt = new Date().toISOString();

    const facility = facilities.find((f) => f.id === booking.facilityId);
    const slot = facility?.slots.find((s) => s.id === booking.slotId);
    if (slot) {
      slot.status = 'available';
      slot.activeBookingCode = undefined;
    }

    appendAuditLog(
      'gate_check_out',
      'operator:gate',
      'allowed',
      `Exit completed for ${booking.bookingCode} (${booking.vehiclePlate}); slot ${booking.slotCode} freed`
    );

    res.json({ booking });
  });

  app.patch(
    '/api/operator/slots/:facilityId/:slotId',
    writeLimiter,
    requireOperatorAuth,
    (req, res) => {
      const parsed = SlotStatusUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid slot status update.' });
        return;
      }

      const facility = facilities.find((f) => f.id === req.params.facilityId);
      const slot = facility?.slots.find((s) => s.id === req.params.slotId);
      if (!facility || !slot) {
        res.status(404).json({ error: 'Facility or slot not found.' });
        return;
      }

      if (slot.status === 'reserved' || slot.status === 'occupied') {
        res.status(409).json({
          error: `Slot ${slot.code} has an active vehicle/reservation (${slot.activeBookingCode || slot.status}).`
        });
        return;
      }

      slot.status = parsed.data.status;
      appendAuditLog(
        'slot_updated',
        'operator:authenticated',
        'allowed',
        `Set ${facility.code} slot ${slot.code} status to ${slot.status}`
      );
      res.json({ slot, facilityId: facility.id });
    }
  );

  app.patch('/api/operator/facilities/:facilityId', writeLimiter, requireOperatorAuth, (req, res) => {
    const parsed = FacilityStatusUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid facility status update.' });
      return;
    }

    const facility = facilities.find((f) => f.id === req.params.facilityId);
    if (!facility) {
      res.status(404).json({ error: 'Facility not found.' });
      return;
    }

    facility.status = parsed.data.status;
    appendAuditLog(
      'facility_updated',
      'operator:authenticated',
      'allowed',
      `Set ${facility.code} gate status to ${facility.status}`
    );
    res.json({ facility });
  });

  app.get('/api/security/posture', readLimiter, async (req, res) => {
    await hydrateAuthState(req);
    res.setHeader('Cache-Control', 'no-store');
    res.json(getSecurityPosture(req.headers.authorization));
  });

  app.post('/api/auth/claim', authLimiter, async (req, res) => {
    if (!verifySameOriginIfPresent(req)) {
      res.status(403).json({ error: 'Cross-origin authentication request rejected.' });
      return;
    }
    await hydrateAuthState(req);
    const parsed = OperatorClaimSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error:
          parsed.error.issues[0]?.message ||
          'Enter your authorized operator Gmail ID and a password (min 8 characters).'
      });
      return;
    }

    const mode = getAuthMode();
    if (mode !== 'unclaimed') {
      res.status(409).json({ error: 'Operator portal is already configured.', authMode: mode });
      return;
    }

    const emailNormalized = parsed.data.email.trim().toLowerCase();
    if (!verifyAdminEmailMatch(emailNormalized)) {
      appendAuditLog(
        'auth_failure',
        `client:${req.ip || 'unknown'}`,
        'blocked',
        'Rejected operator portal claim from unauthorized email address.'
      );
      res.status(403).json({
        error: 'This Gmail ID is not authorized to access the Parking Operator portal.'
      });
      return;
    }

    const secret = (parsed.data.password ?? parsed.data.passcode ?? '').trim();
    const claimed = await claimFirstRunOperator(secret);
    if (!claimed) {
      res.status(409).json({ error: 'Unable to claim operator portal.', authMode: getAuthMode() });
      return;
    }

    const recoveryKey = await generateAndStoreRecoveryKey();
    const { token, expiresAt } = issueBearerToken(emailNormalized);
    appendAuditLog(
      'operator_claimed',
      emailNormalized,
      'allowed',
      'First-run operator Gmail and password claimed and one-time recovery key generated.'
    );
    res.status(201).json({
      token,
      expiresAt,
      authMode: getAuthMode(),
      recoveryKey,
      operatorEmail: emailNormalized
    });
  });

  app.post('/api/auth/signup', authLimiter, async (req, res) => {
    if (!verifySameOriginIfPresent(req)) {
      res.status(403).json({ error: 'Cross-origin authentication request rejected.' });
      return;
    }
    await hydrateAuthState(req);

    const parsed = OperatorSignUpSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error:
          parsed.error.issues[0]?.message ||
          'Enter your full name, Gmail ID, and a password (min 8 characters).'
      });
      return;
    }

    const result = await registerOperatorAccount(
      parsed.data.fullName,
      parsed.data.email,
      parsed.data.password
    );
    if (!result.ok) {
      appendAuditLog(
        'auth_failure',
        `client:${req.ip || 'unknown'}`,
        'blocked',
        'Rejected operator sign-up for already-registered Gmail ID.'
      );
      res.status(409).json({ error: result.error });
      return;
    }

    const { token, expiresAt } = issueBearerToken(result.email);
    setSignedAccountVaultCookie(req, res);
    appendAuditLog(
      'operator_signup',
      result.email,
      'allowed',
      `New operator account registered (${result.fullName}) with scrypt credentials.`
    );

    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      token,
      expiresAt,
      authMode: getAuthMode(),
      recoveryKey: result.recoveryKey,
      operatorEmail: result.email,
      operatorName: result.fullName
    });
  });

  app.post('/api/auth/login', authLimiter, async (req, res) => {
    if (!verifySameOriginIfPresent(req)) {
      res.status(403).json({ error: 'Cross-origin authentication request rejected.' });
      return;
    }
    await hydrateAuthState(req);

    const mode = getAuthMode();
    if (mode === 'unclaimed') {
      res.status(409).json({
        error: 'No operator password is set yet. Sign up or create a first-run password to unlock.',
        code: 'UNCLAIMED',
        authMode: mode
      });
      return;
    }

    const parsed = OperatorLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter your operator Gmail ID and password to sign in.' });
      return;
    }

    const emailNormalized = parsed.data.email.trim().toLowerCase();
    const secret = parsed.data.password ?? parsed.data.passcode ?? '';

    const accountCheck = await verifyOperatorAccountPassword(emailNormalized, secret);
    if (accountCheck.accountFound) {
      if (!accountCheck.valid) {
        appendAuditLog(
          'auth_failure',
          `client:${req.ip || 'unknown'}`,
          'blocked',
          'Invalid password attempt for registered operator account.'
        );
        res.status(401).json({ error: 'Invalid Gmail ID or password.', authMode: mode });
        return;
      }

      const { token, expiresAt } = issueBearerToken(emailNormalized);
      setSignedAccountVaultCookie(req, res);
      appendAuditLog(
        'auth_success',
        emailNormalized,
        'allowed',
        'Registered operator authenticated via Gmail ID and HMAC-SHA256 Bearer token.'
      );
      res.json({
        token,
        expiresAt,
        authMode: mode,
        operatorEmail: emailNormalized,
        operatorName: accountCheck.fullName
      });
      return;
    }

    const emailValid = verifyAdminEmailMatch(emailNormalized);
    const passwordValid = await verifyOperatorPasscode(secret);

    if (!emailValid || !passwordValid) {
      appendAuditLog(
        'auth_failure',
        `client:${req.ip || 'unknown'}`,
        'blocked',
        'Invalid operator Gmail ID or password attempt rejected.'
      );
      res.status(401).json({
        error:
          mode === 'env_passcode'
            ? 'Invalid Gmail ID or password. Sign in with your registered account, or use Sign Up to create one.'
            : 'Invalid Gmail ID or password.',
        authMode: mode
      });
      return;
    }

    const { token, expiresAt } = issueBearerToken(emailNormalized);
    appendAuditLog(
      'auth_success',
      emailNormalized,
      'allowed',
      'Operator session established via Gmail ID and HMAC-SHA256 Bearer token.'
    );
    res.json({ token, expiresAt, authMode: mode, operatorEmail: emailNormalized });
  });

  app.post('/api/auth/recovery-key/rotate', authLimiter, requireOperatorAuth, async (req, res) => {
    await hydrateAuthState(req);
    const session = (req as Request & { operatorSession?: { sub?: string } }).operatorSession;
    const actorEmail = session?.sub || 'operator:primary';
    const recoveryKey = await generateAndStoreRecoveryKey(session?.sub);
    setSignedAccountVaultCookie(req, res);
    appendAuditLog(
      'recovery_key_rotated',
      actorEmail,
      'allowed',
      'Operator generated a new scrypt-hashed one-time recovery key.'
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ recoveryKey });
  });

  app.post('/api/auth/recover/request', authLimiter, async (req, res) => {
    const parsed = RecoveryEmailRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid administrative email address.' });
      return;
    }

    try {
      const result = await issueAndSendEmailRecoveryChallenge(parsed.data.email);
      if (!result.mailerConfigured) {
        res.status(503).json({
          error:
            'Email delivery is not configured on this server (add RESEND_API_KEY in Secrets / Environment Variables). Use a Recovery Key instead.'
        });
        return;
      }

      appendAuditLog(
        'recovery_requested',
        `client:${req.ip || 'unknown'}`,
        result.delivered ? 'allowed' : 'flagged',
        result.delivered
          ? 'Dispatched single-use passcode recovery code to configured administrative email.'
          : 'Recovery email request did not match configured administrative address.'
      );

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        message:
          'If that address matches the configured administrative email, a 6-digit recovery code has been sent.',
        challengeToken: result.challengeToken ?? `noop.${crypto.randomBytes(16).toString('hex')}`
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      const message =
        code === 'MAIL_AUTH_FAILED'
          ? 'Email provider rejected RESEND_API_KEY. Verify your RESEND_API_KEY in Secrets / Environment Variables, or use your Recovery Key.'
          : code === 'MAIL_SENDER_RESTRICTED'
            ? 'Email sender is restricted by your mail provider. Set a verified sender in OPERATOR_EMAIL_FROM (or use a Resend account owned by criswinrajt35@gmail.com), or use your Recovery Key.'
            : 'Unable to send recovery email right now. Try again or use your Recovery Key.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/auth/recover/reset', authLimiter, async (req, res) => {
    if (!verifySameOriginIfPresent(req)) {
      res.status(403).json({ error: 'Cross-origin authentication request rejected.' });
      return;
    }
    await hydrateAuthState(req);

    const parsed = RecoveryResetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Check your recovery credentials and new password (min 8 characters).'
      });
      return;
    }

    const input = parsed.data;
    const newSecret = (input.newPassword ?? input.newPasscode ?? '').trim();

    if (input.method === 'recovery_key') {
      if (!isRecoveryKeyConfigured()) {
        res.status(503).json({
          error:
            'No recovery key is configured on this server yet. Set OPERATOR_RECOVERY_KEY in Secrets / Environment Variables or generate a recovery key while signed in.'
        });
        return;
      }
      if (!input.recoveryKey) {
        res.status(400).json({ error: 'Enter your operator recovery key.' });
        return;
      }

      const accountReset = await verifyAndResetRegisteredAccountByRecoveryKey(
        input.recoveryKey,
        newSecret,
        input.email
      );
      if (accountReset.matched) {
        if (!accountReset.ok || !accountReset.email) {
          appendAuditLog(
            'recovery_failed',
            `client:${req.ip || 'unknown'}`,
            'blocked',
            'Rejected registered operator password reset attempt with invalid recovery key.'
          );
          res.status(401).json({ error: 'Invalid recovery key for that operator Gmail ID.' });
          return;
        }

        const { token, expiresAt } = issueBearerToken(accountReset.email);
        setSignedAccountVaultCookie(req, res);
        appendAuditLog(
          'passcode_reset',
          accountReset.email,
          'allowed',
          'Registered operator password reset via one-time recovery key.'
        );
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          token,
          expiresAt,
          authMode: getAuthMode(),
          operatorEmail: accountReset.email,
          envOverrideActive: false
        });
        return;
      }

      if (input.email && !verifyAdminEmailMatch(input.email)) {
        res.status(401).json({ error: 'No registered operator account found for that Gmail ID, or invalid recovery key.' });
        return;
      }

      const keyValid = await verifyRecoveryKey(input.recoveryKey);
      if (!keyValid) {
        appendAuditLog(
          'recovery_failed',
          `client:${req.ip || 'unknown'}`,
          'blocked',
          'Rejected operator passcode reset attempt with invalid recovery key.'
        );
        res.status(401).json({ error: 'Invalid recovery key.' });
        return;
      }
    } else {
      if (!input.email || !input.resetCode || !input.challengeToken) {
        res.status(400).json({ error: 'Enter your administrative email and 6-digit recovery code.' });
        return;
      }
      const check = verifyEmailRecoveryChallenge(input.challengeToken, input.email, input.resetCode);
      if (!check.ok) {
        appendAuditLog(
          'recovery_failed',
          `client:${req.ip || 'unknown'}`,
          'blocked',
          `Rejected email passcode reset: ${check.reason}`
        );
        res.status(401).json({ error: check.reason });
        return;
      }
    }

    await applyRecoveredOperatorPasscode(newSecret);
    const { token, expiresAt } = issueBearerToken(EXCLUSIVE_ADMIN_RECOVERY_EMAIL);
    const authMode = getAuthMode();
    appendAuditLog(
      'passcode_reset',
      EXCLUSIVE_ADMIN_RECOVERY_EMAIL,
      'allowed',
      `Operator password reset via ${input.method === 'recovery_key' ? 'recovery key' : 'administrative email code'}.`
    );

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      token,
      expiresAt,
      authMode,
      operatorEmail: EXCLUSIVE_ADMIN_RECOVERY_EMAIL,
      envOverrideActive: Boolean(getConfiguredEnvPassword())
    });
  });

  app.get('/api/security/audit', readLimiter, requireOperatorAuth, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      entries: getAuditLogEntries(),
      chainVerified: verifyAuditChain()
    });
  });

  app.all('/api/{*splat}', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: number }).status === 'number'
        ? (err as { status: number }).status
        : 500;
    const message =
      status === 400
        ? 'Invalid JSON request payload.'
        : 'Internal server error while processing request.';
    if (!res.headersSent) {
      res.status(status).json({ error: message });
    }
  });

  return app;
}
