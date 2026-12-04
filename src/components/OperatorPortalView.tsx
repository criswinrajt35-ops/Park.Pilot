import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LogIn,
  LogOut,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  Upload,
  UserPlus,
  Wrench,
  XCircle
} from 'lucide-react';
import {
  BookingStatus,
  FacilityStatus,
  ParkingBooking,
  ParkingFacility,
  ParkingSlot,
  QrVerificationResult,
  SecurityPosture
} from '../shared/types';
import { OperatorRecoveryPanel } from './OperatorRecoveryPanel';
import { SecurityAuditView } from './SecurityAuditView';

export type OperatorTab = 'gate' | 'bays' | 'ledger' | 'security';

interface OperatorPortalViewProps {
  activeTab: OperatorTab;
  operatorToken: string | null;
  operatorEmail: string | null;
  onTokenChange: (token: string | null, email?: string | null) => void;
  onFacilitiesChanged: () => Promise<void>;
}

const BOOKING_STATUS_TEXT: Record<BookingStatus, { label: string; className: string }> = {
  confirmed: { label: 'Confirmed', className: 'text-blue-700' },
  checked_in: { label: 'Checked In', className: 'text-emerald-700' },
  completed: { label: 'Completed', className: 'text-slate-600' },
  cancelled: { label: 'Cancelled', className: 'text-red-700' }
};

export const OperatorPortalView: React.FC<OperatorPortalViewProps> = ({
  activeTab,
  operatorToken,
  operatorEmail,
  onTokenChange,
  onFacilitiesChanged
}) => {
  const [posture, setPosture] = useState<SecurityPosture | null>(null);
  const [authView, setAuthView] = useState<'signin' | 'signup'>('signin');
  const [fullNameInput, setFullNameInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [oneTimeRecoveryKey, setOneTimeRecoveryKey] = useState<string | null>(null);
  const [copiedRecoveryKey, setCopiedRecoveryKey] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [bookings, setBookings] = useState<ParkingBooking[]>([]);
  const [facilities, setFacilities] = useState<ParkingFacility[]>([]);
  const [loadingOps, setLoadingOps] = useState(false);

  // QR Gate Scanner state
  const [scanInput, setScanInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verification, setVerification] = useState<QrVerificationResult | null>(null);
  const [gateActionMessage, setGateActionMessage] = useState<string | null>(null);
  const [gateActionError, setGateActionError] = useState<string | null>(null);

  // Camera QR scan state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanLoopRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Bay control state
  const [bayFacilityId, setBayFacilityId] = useState<string>('');
  const [bayFloor, setBayFloor] = useState<string>('');
  const [selectedBayInfo, setSelectedBayInfo] = useState<{
    slot: ParkingSlot;
    booking: ParkingBooking | null;
  } | null>(null);

  // Ledger state
  const [ledgerQuery, setLedgerQuery] = useState('');
  const [ledgerStatusFilter, setLedgerStatusFilter] = useState<'all' | BookingStatus>('all');

  const loadPosture = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (operatorToken) headers.Authorization = `Bearer ${operatorToken}`;
      const res = await fetch('/api/security/posture', { headers });
      if (res.ok) {
        setPosture((await res.json()) as SecurityPosture);
      }
    } catch {
      // Ignore transient error
    }
  }, [operatorToken]);

  const loadOperatorData = useCallback(async () => {
    if (!operatorToken) return;
    setLoadingOps(true);
    try {
      const res = await fetch('/api/operator/bookings', {
        headers: { Authorization: `Bearer ${operatorToken}` }
      });
      if (res.status === 401) {
        setAuthError('Operator session expired or could not be verified. Please sign in again.');
        onTokenChange(null);
        void loadPosture();
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as {
          bookings: ParkingBooking[];
          facilities: ParkingFacility[];
        };
        setBookings(data.bookings);
        setFacilities(data.facilities);
        if (!bayFacilityId && data.facilities[0]) {
          setBayFacilityId(data.facilities[0].id);
          setBayFloor(data.facilities[0].floors[0] || 'Level G');
        }
      }
    } finally {
      setLoadingOps(false);
    }
  }, [operatorToken, onTokenChange, bayFacilityId]);

  useEffect(() => {
    void loadPosture();
  }, [loadPosture]);

  useEffect(() => {
    if (operatorToken) {
      void loadOperatorData();
    }
  }, [operatorToken, loadOperatorData]);

  const stopCamera = useCallback(() => {
    if (scanLoopRef.current !== null) {
      window.cancelAnimationFrame(scanLoopRef.current);
      scanLoopRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const runVerification = useCallback(
    async (payloadOrCode: string) => {
      if (!operatorToken || !payloadOrCode.trim()) return;
      setVerifying(true);
      setGateActionMessage(null);
      setGateActionError(null);
      try {
        const trimmed = payloadOrCode.trim();
        const body =
          trimmed.startsWith('PKP1.') || trimmed.startsWith('PKP2.')
            ? { qrPayload: trimmed }
            : { bookingCode: trimmed.toUpperCase() };

        const res = await fetch('/api/operator/verify-qr', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${operatorToken}`
          },
          body: JSON.stringify(body)
        });
        if (res.status === 401) {
          onTokenChange(null);
          return;
        }
        const data = (await res.json()) as QrVerificationResult & { error?: string };
        if (!res.ok) {
          setGateActionError(data.error || 'Verification failed.');
          return;
        }
        setVerification(data);
      } catch {
        setGateActionError('Unable to reach QR verification service.');
      } finally {
        setVerifying(false);
      }
    },
    [operatorToken, onTokenChange]
  );

  async function handleStartCamera(): Promise<void> {
    if (cameraActive) {
      stopCamera();
      return;
    }
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access is not supported in this browser. Upload a QR PNG or paste the token instead.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' }
      });
      streamRef.current = stream;
      setCameraActive(true);

      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });

        const tick = () => {
          const video = videoRef.current;
          if (!video || !streamRef.current) return;
          if (video.readyState === video.HAVE_ENOUGH_DATA && ctx) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const decoded = jsQR(imageData.data, imageData.width, imageData.height);
            if (decoded?.data) {
              setScanInput(decoded.data);
              stopCamera();
              void runVerification(decoded.data);
              return;
            }
          }
          scanLoopRef.current = window.requestAnimationFrame(tick);
        };
        scanLoopRef.current = window.requestAnimationFrame(tick);
      });
    } catch {
      setCameraError('Camera permission denied or no camera available. You can upload a QR PNG or paste the pass token.');
      stopCamera();
    }
  }

  function handleUploadQrImage(e: React.ChangeEvent<HTMLInputElement>): void {
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError(null);
    setGateActionError(null);

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imageData.data, imageData.width, imageData.height);
        if (!decoded?.data) {
          setGateActionError('No readable QR code found inside that image.');
          return;
        }
        setScanInput(decoded.data);
        void runVerification(decoded.data);
      };
      if (typeof reader.result === 'string') {
        img.src = reader.result;
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  async function handleGateAction(
    action: 'check-in' | 'check-out' | 'cancel',
    booking: ParkingBooking
  ): Promise<void> {
    if (!operatorToken) return;
    setGateActionMessage(null);
    setGateActionError(null);

    try {
      const url =
        action === 'check-in'
          ? '/api/operator/check-in'
          : action === 'check-out'
            ? '/api/operator/check-out'
            : `/api/bookings/${encodeURIComponent(booking.bookingCode)}/cancel`;

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${operatorToken}`
        },
        body: JSON.stringify({
          bookingCode: booking.bookingCode,
          qrPayload: booking.qrPayload
        })
      });

      const data = (await res.json()) as { booking?: ParkingBooking; error?: string };
      if (!res.ok || !data.booking) {
        setGateActionError(data.error || 'Gate action failed.');
        return;
      }

      setGateActionMessage(
        action === 'check-in'
          ? `Vehicle ${data.booking.vehiclePlate} checked in to ${data.booking.floor} · Bay ${data.booking.slotCode}.`
          : action === 'check-out'
            ? `Vehicle ${data.booking.vehiclePlate} checked out. Bay ${data.booking.slotCode} is open.`
            : `Reservation ${data.booking.bookingCode} cancelled and slot freed.`
      );

      if (verification?.booking?.bookingCode === data.booking.bookingCode) {
        setVerification({
          ...verification,
          validForEntry: data.booking.status === 'confirmed',
          booking: data.booking,
          reason:
            data.booking.status === 'checked_in'
              ? 'Vehicle checked in at gate — bay marked occupied.'
              : data.booking.status === 'completed'
                ? 'Vehicle exited gate — bay returned to open pool.'
                : 'Reservation cancelled.'
        });
      }

      await Promise.all([loadOperatorData(), onFacilitiesChanged()]);
    } catch {
      setGateActionError('Network error while executing gate action.');
    }
  }

  async function handleToggleSlotMaintenance(facilityId: string, slot: ParkingSlot): Promise<void> {
    if (!operatorToken) return;
    if (slot.status === 'reserved' || slot.status === 'occupied') {
      const match = bookings.find((b) => b.bookingCode === slot.activeBookingCode) ?? null;
      setSelectedBayInfo({ slot, booking: match });
      return;
    }
    const nextStatus = slot.status === 'maintenance' ? 'available' : 'maintenance';
    const res = await fetch(
      `/api/operator/slots/${encodeURIComponent(facilityId)}/${encodeURIComponent(slot.id)}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${operatorToken}`
        },
        body: JSON.stringify({ status: nextStatus })
      }
    );
    if (res.ok) {
      await Promise.all([loadOperatorData(), onFacilitiesChanged()]);
    }
  }

  async function handleFacilityStatusChange(
    facilityId: string,
    status: FacilityStatus
  ): Promise<void> {
    if (!operatorToken) return;
    const res = await fetch(`/api/operator/facilities/${encodeURIComponent(facilityId)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${operatorToken}`
      },
      body: JSON.stringify({ status })
    });
    if (res.ok) {
      await Promise.all([loadOperatorData(), onFacilitiesChanged()]);
    }
  }

  async function parseAuthResponse(res: Response): Promise<{
    token?: string;
    operatorEmail?: string;
    error?: string;
    code?: string;
    authMode?: SecurityPosture['authMode'];
    recoveryKey?: string;
  }> {
    const raw = await res.text();
    if (!raw) {
      return { error: `Server returned HTTP ${res.status} (${res.statusText || 'empty response'}).` };
    }
    try {
      return JSON.parse(raw) as {
        token?: string;
        operatorEmail?: string;
        error?: string;
        code?: string;
        authMode?: SecurityPosture['authMode'];
        recoveryKey?: string;
      };
    } catch {
      const trimmed = raw.trim();
      if (trimmed.startsWith('<')) {
        return {
          error: `Received an HTML page instead of API JSON (HTTP ${res.status}). Reload the page to refresh your session, or verify /api routes are deployed.`
        };
      }
      const preview = trimmed.replace(/\s+/g, ' ').slice(0, 90);
      return { error: `Unexpected server response (HTTP ${res.status}): ${preview}` };
    }
  }

  async function handleOperatorSignUp(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setAuthError(null);

    const cleanedName = fullNameInput.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    const cleanedEmail = emailInput.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase();
    const cleanedPassword = password.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    const cleanedConfirm = confirmPassword.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();

    if (cleanedName.length < 2) {
      setAuthError('Enter your full name (at least 2 characters).');
      return;
    }
    if (!cleanedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail)) {
      setAuthError('Enter a valid Operator Gmail ID (e.g. name@gmail.com).');
      return;
    }
    if (cleanedPassword.length < 8) {
      setAuthError('Password must be at least 8 characters.');
      return;
    }
    if (cleanedPassword !== cleanedConfirm) {
      setAuthError('Password and confirmation do not match.');
      return;
    }

    setAuthBusy(true);
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: cleanedName,
          email: cleanedEmail,
          password: cleanedPassword,
          confirmPassword: cleanedConfirm
        })
      });

      const data = await parseAuthResponse(res);
      if (!res.ok || !data.token) {
        setAuthError(data.error || `Sign up failed (HTTP ${res.status}).`);
        return;
      }

      setAuthError(null);
      if (data.recoveryKey) {
        setOneTimeRecoveryKey(data.recoveryKey);
        setCopiedRecoveryKey(false);
      }
      setRecoveryNotice(
        `Operator account created for ${data.operatorEmail ?? cleanedEmail}. Save your recovery key below.`
      );
      onTokenChange(data.token, data.operatorEmail ?? cleanedEmail);
      setFullNameInput('');
      setPassword('');
      setConfirmPassword('');
      void loadPosture();
    } catch {
      setAuthError('Network error while contacting authentication service.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleOperatorLogin(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setAuthError(null);

    const cleanedEmail = emailInput.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase();
    const cleanedPassword = password.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();

    if (!cleanedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail)) {
      setAuthError('Enter your Operator Gmail ID.');
      return;
    }
    if (!cleanedPassword) {
      setAuthError('Enter your operator password.');
      return;
    }

    const isUnclaimed = posture?.authMode === 'unclaimed';
    if (isUnclaimed && cleanedPassword.length < 8) {
      setAuthError('New operator password must be at least 8 characters.');
      return;
    }

    setAuthBusy(true);
    try {
      let endpoint = isUnclaimed ? '/api/auth/claim' : '/api/auth/login';
      let res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanedEmail, password: cleanedPassword })
      });

      // Handle claim/login mode mismatches cleanly if posture changed or had not loaded yet
      if (endpoint === '/api/auth/claim' && res.status === 409) {
        endpoint = '/api/auth/login';
        res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanedEmail, password: cleanedPassword })
        });
      } else if (endpoint === '/api/auth/login' && res.status === 409) {
        const check = await parseAuthResponse(res);
        if (check.code === 'UNCLAIMED') {
          await loadPosture();
          if (cleanedPassword.length < 8) {
            setAuthError('No password is set yet. Create a first-run password (at least 8 characters).');
            return;
          }
          endpoint = '/api/auth/claim';
          res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: cleanedEmail, password: cleanedPassword })
          });
        } else {
          setAuthError(check.error || 'Authentication conflict.');
          return;
        }
      }

      const data = await parseAuthResponse(res);
      if (!res.ok || !data.token) {
        void loadPosture();
        setAuthError(data.error || `Authentication failed (HTTP ${res.status}).`);
        return;
      }
      setAuthError(null);
      if (data.recoveryKey) {
        setOneTimeRecoveryKey(data.recoveryKey);
        setCopiedRecoveryKey(false);
      }
      onTokenChange(data.token, data.operatorEmail ?? cleanedEmail);
      setPassword('');
      void loadPosture();
    } catch {
      setAuthError('Network error while contacting authentication service.');
    } finally {
      setAuthBusy(false);
    }
  }

  // Gate metrics
  const confirmedCount = bookings.filter((b) => b.status === 'confirmed').length;
  const checkedInCount = bookings.filter((b) => b.status === 'checked_in').length;
  const totalOpenSlots = facilities.reduce(
    (sum, f) => sum + f.slots.filter((s) => s.status === 'available').length,
    0
  );
  const totalRevenue = bookings
    .filter((b) => b.status !== 'cancelled')
    .reduce((sum, b) => sum + b.totalAmountInr, 0);

  const incomingQueue = useMemo(
    () => bookings.filter((b) => b.status === 'confirmed' || b.status === 'checked_in'),
    [bookings]
  );

  const filteredLedger = useMemo(() => {
    const q = ledgerQuery.trim().toLowerCase();
    return bookings.filter((b) => {
      if (ledgerStatusFilter !== 'all' && b.status !== ledgerStatusFilter) return false;
      if (!q) return true;
      return (
        b.bookingCode.toLowerCase().includes(q) ||
        b.vehiclePlate.toLowerCase().includes(q) ||
        b.driverName.toLowerCase().includes(q) ||
        b.slotCode.toLowerCase().includes(q)
      );
    });
  }, [bookings, ledgerQuery, ledgerStatusFilter]);

  const activeBayFacility = useMemo(
    () => facilities.find((f) => f.id === bayFacilityId) ?? facilities[0] ?? null,
    [facilities, bayFacilityId]
  );

  useEffect(() => {
    if (activeBayFacility && !activeBayFacility.floors.includes(bayFloor)) {
      setBayFloor(activeBayFacility.floors[0] || 'Level G');
    }
  }, [activeBayFacility, bayFloor]);

  if (activeTab === 'security') {
    return (
      <SecurityAuditView
        operatorToken={operatorToken}
        operatorEmail={operatorEmail}
        onTokenChange={onTokenChange}
      />
    );
  }

  // Inline Operator Authentication Gate
  if (!operatorToken) {
    return (
      <div className="mx-auto flex w-full max-w-lg flex-1 items-center px-4 py-12">
        <div className="w-full rounded-lg border border-slate-200 bg-white p-6 space-y-4">
          {showRecovery ? (
            <OperatorRecoveryPanel
              posture={posture}
              onRecovered={(token, notice, email) => {
                setShowRecovery(false);
                setAuthError(null);
                setRecoveryNotice(notice);
                onTokenChange(token, email);
                void loadPosture();
              }}
              onCancel={() => {
                setShowRecovery(false);
                setAuthError(null);
              }}
            />
          ) : (
            <>
              <div className="flex items-center gap-2.5">
                {authView === 'signup' ? (
                  <UserPlus className="h-5 w-5 text-blue-700" aria-hidden="true" />
                ) : (
                  <KeyRound className="h-5 w-5 text-blue-700" aria-hidden="true" />
                )}
                <div>
                  <h1 className="text-lg font-bold text-slate-900">
                    {authView === 'signup'
                      ? 'Create Operator Account'
                      : 'Parking Operator Portal Sign-In'}
                  </h1>
                  <p className="text-xs text-slate-500">
                    {authView === 'signup'
                      ? 'Register your Operator Gmail ID and password to access the QR gate terminal and bay controls.'
                      : posture?.authMode === 'unclaimed'
                        ? 'Sign in or create an operator account with your Gmail ID and password (min 8 chars) to unlock the gate terminal.'
                        : 'Sign in with your Operator Gmail ID and password to verify driver QR passes and manage facility bays.'}
                  </p>
                </div>
              </div>

              <div
                role="tablist"
                aria-label="Operator authentication mode"
                className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={authView === 'signin'}
                  onClick={() => {
                    setAuthView('signin');
                    setAuthError(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    authView === 'signin'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authView === 'signup'}
                  onClick={() => {
                    setAuthView('signup');
                    setAuthError(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    authView === 'signup'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign Up
                </button>
              </div>

              {authView === 'signup' ? (
                <form noValidate onSubmit={(e) => void handleOperatorSignUp(e)} className="space-y-3">
                  <div>
                    <label htmlFor="op-signup-name" className="block text-xs font-medium text-slate-700">
                      Operator Full Name
                    </label>
                    <input
                      id="op-signup-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      autoComplete="name"
                      value={fullNameInput}
                      onChange={(e) => setFullNameInput(e.target.value)}
                      placeholder="e.g. Aditya Kumar"
                      className="mt-1 h-11 w-full rounded-md border border-slate-300 px-3 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="op-signup-email" className="block text-xs font-medium text-slate-700">
                      Operator Gmail ID
                    </label>
                    <input
                      id="op-signup-email"
                      type="email"
                      inputMode="email"
                      required
                      maxLength={160}
                      autoComplete="email"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="name@gmail.com"
                      className="mt-1 h-11 w-full rounded-md border border-slate-300 px-3 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="op-signup-password" className="block text-xs font-medium text-slate-700">
                      Create Password (min 8 chars)
                    </label>
                    <div className="relative mt-1">
                      <input
                        id="op-signup-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        maxLength={128}
                        autoComplete="new-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Minimum 8 characters..."
                        className="h-11 w-full rounded-md border border-slate-300 pl-3 pr-11 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="op-signup-confirm" className="block text-xs font-medium text-slate-700">
                      Confirm Password
                    </label>
                    <input
                      id="op-signup-confirm"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      maxLength={128}
                      autoComplete="new-password"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password..."
                      className="mt-1 h-11 w-full rounded-md border border-slate-300 px-3 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  {authError && (
                    <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                      {authError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    {authBusy ? 'Creating Account...' : 'Create Operator Account'}
                  </button>

                  <p className="text-center text-xs text-slate-500">
                    Already registered?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setAuthView('signin');
                        setAuthError(null);
                      }}
                      className="font-medium text-blue-700 hover:underline"
                    >
                      Sign in instead
                    </button>
                  </p>
                </form>
              ) : (
                <form noValidate onSubmit={(e) => void handleOperatorLogin(e)} className="space-y-3">
                  <div>
                    <label htmlFor="op-email" className="block text-xs font-medium text-slate-700">
                      Operator Gmail ID
                    </label>
                    <input
                      id="op-email"
                      type="email"
                      inputMode="email"
                      required
                      maxLength={160}
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      enterKeyHint="next"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="operator@gmail.com"
                      className="mt-1 h-11 w-full rounded-md border border-slate-300 px-3 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="op-password" className="block text-xs font-medium text-slate-700">
                        {posture?.authMode === 'unclaimed' ? 'Create Password' : 'Password'}
                      </label>
                      {posture?.authMode !== 'unclaimed' && (
                        <button
                          type="button"
                          onClick={() => {
                            setAuthError(null);
                            setShowRecovery(true);
                          }}
                          className="text-xs font-medium text-blue-700 hover:text-blue-800 hover:underline"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <div className="relative mt-1">
                      <input
                        id="op-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={posture?.authMode === 'unclaimed' ? 8 : 1}
                        maxLength={128}
                        autoComplete={posture?.authMode === 'unclaimed' ? 'new-password' : 'current-password'}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="go"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          posture?.authMode === 'unclaimed'
                            ? 'Minimum 8 characters...'
                            : 'Enter your password...'
                        }
                        className="h-11 w-full rounded-md border border-slate-300 pl-3 pr-11 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  {authError && (
                    <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                      {authError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {authBusy
                      ? 'Authenticating...'
                      : posture?.authMode === 'unclaimed'
                        ? 'Claim Operator Portal'
                        : 'Sign In to Operator Portal'}
                  </button>

                  <p className="text-center text-xs text-slate-500">
                    New operator?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setAuthView('signup');
                        setAuthError(null);
                      }}
                      className="font-medium text-blue-700 hover:underline"
                    >
                      Sign up here
                    </button>
                  </p>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs">
        <div className="flex items-center gap-2 text-slate-600">
          <span className="h-2 w-2 rounded-full bg-emerald-600" aria-hidden="true" />
          <span>
            Signed in:{' '}
            <span className="font-mono font-semibold text-slate-900">
              {operatorEmail || 'Authorized Operator'}
            </span>
          </span>
        </div>
        <button
          type="button"
          onClick={() => onTokenChange(null, null)}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Sign Out
        </button>
      </div>

      {oneTimeRecoveryKey && (
        <div className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1 text-xs text-amber-950">
            <p className="font-semibold">Save your one-time Operator Recovery Key</p>
            <p className="text-amber-900">
              Keep this key somewhere safe in case you forget your password (shown only once):
            </p>
            <p className="inline-block rounded border border-amber-200 bg-white px-2.5 py-1 font-mono text-xs font-bold text-slate-900">
              {oneTimeRecoveryKey}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(oneTimeRecoveryKey);
                setCopiedRecoveryKey(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              {copiedRecoveryKey ? 'Copied' : 'Copy Key'}
            </button>
            <button
              type="button"
              onClick={() => setOneTimeRecoveryKey(null)}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              I Saved It
            </button>
          </div>
        </div>
      )}

      {recoveryNotice && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          <span>{recoveryNotice}</span>
          <button
            type="button"
            onClick={() => setRecoveryNotice(null)}
            className="shrink-0 font-medium text-emerald-800 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Operator KPI Strip */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4 font-mono tabular-nums">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <span className="font-sans text-xs text-slate-500">Confirmed Arrivals</span>
          <p className="mt-1 text-2xl font-bold text-blue-700">{confirmedCount}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <span className="font-sans text-xs text-slate-500">Checked-In Vehicles</span>
          <p className="mt-1 text-2xl font-bold text-emerald-700">{checkedInCount}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <span className="font-sans text-xs text-slate-500">Available Slots Across Lots</span>
          <p className="mt-1 text-2xl font-bold text-slate-900">{totalOpenSlots}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <span className="font-sans text-xs text-slate-500">Active Booking Revenue</span>
          <p className="mt-1 text-2xl font-bold text-slate-900">₹{totalRevenue}</p>
        </div>
      </section>

      {/* TAB 1: QR GATE TERMINAL */}
      {activeTab === 'gate' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Scanner & Verification */}
          <section className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-5 space-y-5">
            <div className="flex flex-col gap-2 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <QrCode className="h-5 w-5 text-blue-700" aria-hidden="true" />
                  QR Gate Verification Terminal
                </h1>
                <p className="text-xs text-slate-500">
                  Scan a driver&apos;s QR code via camera or image upload, or enter a confirmation code to verify entry.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleUploadQrImage}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Scan QR Image
                </button>
                <button
                  type="button"
                  onClick={() => void handleStartCamera()}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    cameraActive
                      ? 'bg-red-700 text-white hover:bg-red-800'
                      : 'bg-slate-900 text-white hover:bg-slate-800'
                  }`}
                >
                  <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                  {cameraActive ? 'Stop Camera' : 'Camera Scan'}
                </button>
              </div>
            </div>

            {cameraActive && (
              <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-950">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className="mx-auto max-h-64 w-full object-cover"
                />
                <p className="bg-slate-900 py-1.5 text-center text-xs text-slate-200">
                  Point camera at driver&apos;s Park Pilot QR pass...
                </p>
              </div>
            )}

            {cameraError && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {cameraError}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runVerification(scanInput);
              }}
              className="flex flex-col gap-2 sm:flex-row"
            >
              <input
                type="text"
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                placeholder="Paste QR token (PKP1....) or enter code (e.g. PKP-482190)"
                className="h-10 flex-1 rounded-md border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <button
                type="submit"
                disabled={verifying || !scanInput.trim()}
                className="whitespace-nowrap shrink-0 rounded-lg bg-blue-700 px-5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {verifying ? 'Verifying...' : 'Verify QR Pass'}
              </button>
            </form>

            {gateActionMessage && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                {gateActionMessage}
              </div>
            )}

            {gateActionError && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {gateActionError}
              </div>
            )}

            {verification ? (
              <div
                className={`rounded-lg border p-4 space-y-4 ${
                  verification.signatureVerified && verification.booking
                    ? 'border-slate-200 bg-slate-50'
                    : 'border-red-200 bg-red-50'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {verification.signatureVerified && verification.booking ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-700 shrink-0" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-5 w-5 text-red-700 shrink-0" aria-hidden="true" />
                    )}
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {verification.signatureVerified && verification.booking
                          ? `Verified Pass · ${verification.booking.bookingCode}`
                          : 'QR Verification Failed'}
                      </p>
                      <p className="text-xs text-slate-600">{verification.reason}</p>
                    </div>
                  </div>
                  {verification.booking && (
                    <span
                      className={`text-xs font-semibold ${
                        BOOKING_STATUS_TEXT[verification.booking.status].className
                      }`}
                    >
                      {BOOKING_STATUS_TEXT[verification.booking.status].label}
                    </span>
                  )}
                </div>

                {verification.booking && (
                  <>
                    <dl className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-3 text-xs sm:grid-cols-3">
                      <div>
                        <dt className="text-slate-500">Driver</dt>
                        <dd className="font-medium text-slate-900">
                          {verification.booking.driverName}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Vehicle Plate</dt>
                        <dd className="font-mono font-semibold text-slate-900">
                          {verification.booking.vehiclePlate}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Assigned Bay</dt>
                        <dd className="font-mono font-semibold text-blue-700">
                          {verification.booking.floor} · {verification.booking.slotCode}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Facility</dt>
                        <dd className="font-medium text-slate-900">
                          {verification.booking.facilityName}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Duration</dt>
                        <dd className="font-mono tabular-nums text-slate-900">
                          {verification.booking.durationHours} hrs
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Fee</dt>
                        <dd className="font-mono tabular-nums font-semibold text-slate-900">
                          ₹{verification.booking.totalAmountInr}
                        </dd>
                      </div>
                    </dl>

                    <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
                      {verification.booking.status === 'confirmed' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleGateAction('check-in', verification.booking!)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800"
                          >
                            <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                            Confirm Entry (Check-In)
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleGateAction('cancel', verification.booking!)}
                            className="rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50"
                          >
                            Cancel Reservation
                          </button>
                        </>
                      )}

                      {verification.booking.status === 'checked_in' && (
                        <button
                          type="button"
                          onClick={() => void handleGateAction('check-out', verification.booking!)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
                        >
                          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                          Process Exit (Check-Out &amp; Free Slot)
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                Scan a QR pass PNG, use the live camera scanner, or click any arrival in the queue on the right to verify signature and admit the vehicle.
              </div>
            )}
          </section>

          {/* Right Panel: Incoming & Parked Queue */}
          <aside className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Gate Arrival &amp; Parked Queue
                </h2>
                <p className="text-xs text-slate-500">
                  Active confirmed arrivals and currently checked-in vehicles.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadOperatorData()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3 w-3 ${loadingOps ? 'animate-spin' : ''}`} aria-hidden="true" />
                Sync
              </button>
            </div>

            {incomingQueue.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No pending arrivals or parked vehicles right now.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {incomingQueue.map((booking) => (
                  <div key={booking.bookingCode} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900">
                          {booking.bookingCode}
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            BOOKING_STATUS_TEXT[booking.status].className
                          }`}
                        >
                          {BOOKING_STATUS_TEXT[booking.status].label}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-700">
                        {booking.driverName} ·{' '}
                        <span className="font-mono font-medium">{booking.vehiclePlate}</span>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {booking.facilityName} · {booking.floor} {booking.slotCode}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setScanInput(booking.qrPayload);
                        void runVerification(booking.qrPayload);
                      }}
                      className="whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Verify QR
                    </button>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      )}

      {/* TAB 2: LIVE BAY & FACILITY CONTROL */}
      {activeTab === 'bays' && activeBayFacility && (
        <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
          <div className="flex flex-col gap-4 border-b border-slate-100 pb-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {facilities.map((fac) => (
                <button
                  key={fac.id}
                  type="button"
                  onClick={() => {
                    setBayFacilityId(fac.id);
                    setSelectedBayInfo(null);
                  }}
                  className={`whitespace-nowrap shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    fac.id === activeBayFacility.id
                      ? 'border-blue-700 bg-blue-700 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {fac.name}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-500">Gate Mode:</span>
              {(['open', 'restricted', 'full'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => void handleFacilityStatusChange(activeBayFacility.id, status)}
                  className={`whitespace-nowrap shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium capitalize ${
                    activeBayFacility.status === status
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5">
              {activeBayFacility.floors.map((floor) => (
                <button
                  key={floor}
                  type="button"
                  onClick={() => setBayFloor(floor)}
                  className={`rounded-md px-3 py-1 text-xs font-medium ${
                    bayFloor === floor
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {floor}
                </button>
              ))}
            </div>

            <p className="text-xs text-slate-500">
              Click any Open/Maintenance bay to toggle maintenance lock, or click a Reserved/Occupied bay to view its booking.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
            {activeBayFacility.slots
              .filter((s) => s.floor === bayFloor)
              .map((slot) => {
                const isOccupiedOrReserved =
                  slot.status === 'occupied' || slot.status === 'reserved';
                return (
                  <button
                    key={slot.id}
                    type="button"
                    onClick={() => void handleToggleSlotMaintenance(activeBayFacility.id, slot)}
                    className={`rounded-lg border p-3 text-left transition-colors ${
                      slot.status === 'available'
                        ? 'border-slate-200 bg-white hover:border-blue-600'
                        : slot.status === 'reserved'
                          ? 'border-amber-300 bg-amber-50'
                          : slot.status === 'occupied'
                            ? 'border-emerald-300 bg-emerald-50'
                            : 'border-red-200 bg-red-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {slot.code}
                      </span>
                      {slot.status === 'maintenance' && (
                        <Wrench className="h-3.5 w-3.5 text-red-700" aria-hidden="true" />
                      )}
                    </div>
                    <p className="mt-1 text-[11px] font-medium capitalize text-slate-700">
                      {slot.status}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-500 truncate">
                      {isOccupiedOrReserved && slot.activeBookingCode
                        ? slot.activeBookingCode
                        : slot.slotType}
                    </p>
                  </button>
                );
              })}
          </div>

          {selectedBayInfo && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="text-xs space-y-0.5">
                <p className="font-semibold text-slate-900">
                  Bay {selectedBayInfo.slot.code} ({selectedBayInfo.slot.status})
                </p>
                {selectedBayInfo.booking ? (
                  <p className="text-slate-600">
                    Booking <span className="font-mono font-semibold">{selectedBayInfo.booking.bookingCode}</span>{' '}
                    · {selectedBayInfo.booking.driverName} ({selectedBayInfo.booking.vehiclePlate})
                  </p>
                ) : (
                  <p className="text-slate-500">Baseline occupied vehicle from lot sensor.</p>
                )}
              </div>

              {selectedBayInfo.booking && (
                <div className="flex items-center gap-2">
                  {selectedBayInfo.booking.status === 'confirmed' && (
                    <button
                      type="button"
                      onClick={() => void handleGateAction('check-in', selectedBayInfo.booking!)}
                      className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                    >
                      Check In
                    </button>
                  )}
                  {selectedBayInfo.booking.status === 'checked_in' && (
                    <button
                      type="button"
                      onClick={() => void handleGateAction('check-out', selectedBayInfo.booking!)}
                      className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                    >
                      Check Out &amp; Free Bay
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: BOOKINGS LEDGER */}
      {activeTab === 'ledger' && (
        <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(['all', 'confirmed', 'checked_in', 'completed', 'cancelled'] as const).map(
                (status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setLedgerStatusFilter(status)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize ${
                      ledgerStatusFilter === status
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {status.replace('_', ' ')}
                  </button>
                )
              )}
            </div>

            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                value={ledgerQuery}
                onChange={(e) => setLedgerQuery(e.target.value)}
                placeholder="Search code, plate, or driver..."
                className="h-9 w-64 rounded-md border border-slate-300 pl-8 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          {filteredLedger.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              <ShieldAlert className="mx-auto mb-2 h-5 w-5 text-slate-400" aria-hidden="true" />
              No bookings match the current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Code</th>
                    <th className="px-4 py-2.5 font-medium">Driver</th>
                    <th className="px-4 py-2.5 font-medium">Plate</th>
                    <th className="px-4 py-2.5 font-medium">Facility &amp; Bay</th>
                    <th className="px-4 py-2.5 font-medium text-right">Duration</th>
                    <th className="px-4 py-2.5 font-medium text-right">Fee</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLedger.map((b) => (
                    <tr key={b.bookingCode} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono font-semibold text-slate-900">
                        {b.bookingCode}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-slate-800">
                        {b.driverName}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-800">
                        {b.vehiclePlate}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">
                        {b.facilityName} · <span className="font-mono">{b.slotCode}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {b.durationHours}h
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono tabular-nums font-medium text-slate-900">
                        ₹{b.totalAmountInr}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <span
                          className={`font-semibold ${BOOKING_STATUS_TEXT[b.status].className}`}
                        >
                          {BOOKING_STATUS_TEXT[b.status].label}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        {b.status === 'confirmed' && (
                          <button
                            type="button"
                            onClick={() => void handleGateAction('check-in', b)}
                            className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                          >
                            Check In
                          </button>
                        )}
                        {b.status === 'checked_in' && (
                          <button
                            type="button"
                            onClick={() => void handleGateAction('check-out', b)}
                            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            Check Out
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
