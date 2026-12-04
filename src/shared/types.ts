export type VehicleType = 'standard' | 'ev' | 'accessible' | 'two_wheeler';

export type SlotStatus = 'available' | 'reserved' | 'occupied' | 'maintenance';

export type FacilityStatus = 'open' | 'restricted' | 'full';

export type BookingStatus = 'confirmed' | 'checked_in' | 'completed' | 'cancelled';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface ParkingSlot {
  id: string;
  code: string; // e.g. G-01, EV-02
  floor: string; // e.g. Level G, Level B1
  rowLabel: string; // e.g. Row A, Row B
  slotType: VehicleType;
  status: SlotStatus;
  activeBookingCode?: string;
}

export interface ParkingFacility {
  id: string;
  code: string;
  name: string;
  address: string;
  district: string;
  position: LatLngPoint;
  hourlyRateInr: number;
  openHours: string;
  maxHeightMeters: number;
  status: FacilityStatus;
  floors: string[];
  slots: ParkingSlot[];
}

export interface BookingCreateInput {
  facilityId: string;
  slotId: string;
  driverName: string;
  vehiclePlate: string;
  vehicleType: VehicleType;
  arrivalTime: string;
  durationHours: number;
}

export interface ParkingBooking {
  id: string;
  bookingCode: string; // e.g. PKP-482910
  facilityId: string;
  facilityName: string;
  facilityAddress: string;
  slotId: string;
  slotCode: string;
  floor: string;
  driverName: string;
  vehiclePlate: string;
  vehicleType: VehicleType;
  arrivalTime: string;
  durationHours: number;
  hourlyRateInr: number;
  totalAmountInr: number;
  status: BookingStatus;
  qrPayload: string; // Server-signed PKP1.<bookingCode>.<facilityId>.<slotId>.<sig>
  createdAt: string;
  checkedInAt?: string;
  checkedOutAt?: string;
  cancelledAt?: string;
}

export interface QrVerificationResult {
  signatureVerified: boolean;
  validForEntry: boolean;
  reason: string;
  booking: ParkingBooking | null;
  facilityName?: string;
  slotCode?: string;
  floor?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  eventType:
    | 'auth_success'
    | 'auth_failure'
    | 'operator_claimed'
    | 'operator_signup'
    | 'passcode_reset'
    | 'recovery_key_rotated'
    | 'recovery_requested'
    | 'recovery_failed'
    | 'booking_created'
    | 'booking_cancelled'
    | 'qr_verified'
    | 'qr_rejected'
    | 'gate_check_in'
    | 'gate_check_out'
    | 'slot_updated'
    | 'facility_updated'
    | 'rate_limit_blocked'
    | 'validation_rejected'
    | 'unauthorized_probe';
  actor: string;
  outcome: 'allowed' | 'blocked' | 'flagged';
  summary: string;
  prevHash: string;
  hash: string;
}

export interface SecurityPosture {
  authMode: 'env_passcode' | 'claimed_hash' | 'recovered_override' | 'unclaimed';
  operatorAuthenticated: boolean;
  recoveryKeyConfigured: boolean;
  adminEmailRecoveryConfigured: boolean;
  adminEmailSetWithoutMailer: boolean;
  cspEnforced: boolean;
  qrSignatureAlgorithm: 'HMAC-SHA256';
  rateLimiterActive: boolean;
  rateLimitWindowSeconds: number;
  writeLimitPerWindow: number;
  readLimitPerWindow: number;
  blockedRequestsCount: number;
  auditChainLength: number;
  auditChainVerified: boolean;
  bearerMemoryOnly: boolean;
}
