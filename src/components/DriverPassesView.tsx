import React, { useState } from 'react';
import { QrCode, RefreshCw, Search, Trash2 } from 'lucide-react';
import { ParkingBooking } from '../shared/types';
import { QrCodeDisplay } from './QrCodeDisplay';

interface DriverPassesViewProps {
  passes: ParkingBooking[];
  onRefreshPass: (bookingCode: string) => Promise<ParkingBooking | null>;
  onCancelPass: (bookingCode: string, qrPayload: string) => Promise<void>;
  onGoToBook: () => void;
}

const STATUS_BADGE: Record<ParkingBooking['status'], { label: string; style: string }> = {
  confirmed: {
    label: 'Confirmed · Ready for Gate Scan',
    style: 'text-blue-700'
  },
  checked_in: {
    label: 'Checked In · Vehicle Parked',
    style: 'text-emerald-700'
  },
  completed: {
    label: 'Completed · Exited',
    style: 'text-slate-600'
  },
  cancelled: {
    label: 'Cancelled',
    style: 'text-red-700'
  }
};

export const DriverPassesView: React.FC<DriverPassesViewProps> = ({
  passes,
  onRefreshPass,
  onCancelPass,
  onGoToBook
}) => {
  const [selectedCode, setSelectedCode] = useState<string>(passes[0]?.bookingCode || '');
  const [lookupCode, setLookupCode] = useState('');
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [busyCode, setBusyCode] = useState<string | null>(null);

  const selectedPass =
    passes.find((p) => p.bookingCode === selectedCode) ?? passes[0] ?? null;

  async function handleLookup(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const cleaned = lookupCode.trim().toUpperCase();
    if (!cleaned) return;
    setLookupError(null);
    const found = await onRefreshPass(cleaned);
    if (!found) {
      setLookupError(`No reservation found with code ${cleaned}.`);
      return;
    }
    setSelectedCode(found.bookingCode);
    setLookupCode('');
  }

  async function handleCancel(pass: ParkingBooking): Promise<void> {
    setBusyCode(pass.bookingCode);
    try {
      await onCancelPass(pass.bookingCode, pass.qrPayload);
    } finally {
      setBusyCode(null);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 space-y-6">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            My QR Parking Passes
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Show your QR code to the parking operator at entry, download the PNG ticket, or track live check-in status.
          </p>
        </div>

        <form onSubmit={(e) => void handleLookup(e)} className="flex items-center gap-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={lookupCode}
              onChange={(e) => setLookupCode(e.target.value.toUpperCase())}
              placeholder="Find code (e.g. PKP-482190)"
              className="h-9 w-56 rounded-lg border border-slate-300 bg-white pl-8 pr-3 font-mono text-xs uppercase text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="whitespace-nowrap shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Find Pass
          </button>
        </form>
      </div>

      {lookupError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
          {lookupError}
        </div>
      )}

      {passes.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-12 text-center space-y-3">
          <QrCode className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-900">No Active QR Passes Yet</h2>
          <p className="mx-auto max-w-md text-xs text-slate-500">
            Reserve a parking slot to generate your signed QR confirmation pass, or enter an existing booking code above.
          </p>
          <button
            type="button"
            onClick={onGoToBook}
            className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800"
          >
            Book a Parking Slot
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Pass List */}
          <div className="lg:col-span-7 space-y-3">
            {passes.map((pass) => {
              const active = pass.bookingCode === selectedPass?.bookingCode;
              const badge = STATUS_BADGE[pass.status];

              return (
                <button
                  key={pass.bookingCode}
                  type="button"
                  onClick={() => setSelectedCode(pass.bookingCode)}
                  className={`w-full rounded-lg border p-4 text-left transition-colors ${
                    active
                      ? 'border-blue-700 bg-white ring-1 ring-blue-700'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-slate-900">
                      {pass.bookingCode}
                    </span>
                    <span className={`text-xs font-semibold ${badge.style}`}>
                      {badge.label}
                    </span>
                  </div>

                  <p className="mt-1 text-sm font-medium text-slate-800">
                    {pass.facilityName}
                  </p>

                  <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500 font-mono tabular-nums">
                    <span>
                      {pass.floor} · Bay {pass.slotCode}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{pass.vehiclePlate}</span>
                    <span aria-hidden="true">·</span>
                    <span>{pass.durationHours}h</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-slate-800">₹{pass.totalAmountInr}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected QR Ticket */}
          {selectedPass && (
            <aside className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <span className="text-xs text-slate-500">Digital Gate Pass</span>
                  <h2 className="font-mono text-xl font-bold text-slate-900">
                    {selectedPass.bookingCode}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => void onRefreshPass(selectedPass.bookingCode)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Sync Status
                </button>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <QrCodeDisplay booking={selectedPass} />
              </div>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                <div>
                  <dt className="text-slate-500">Facility</dt>
                  <dd className="font-medium text-slate-900">{selectedPass.facilityName}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Parking Bay</dt>
                  <dd className="font-mono font-semibold text-blue-700">
                    {selectedPass.floor} · {selectedPass.slotCode}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Driver</dt>
                  <dd className="font-medium text-slate-900">{selectedPass.driverName}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Vehicle Plate</dt>
                  <dd className="font-mono font-semibold text-slate-900">
                    {selectedPass.vehiclePlate}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Status</dt>
                  <dd className={`font-semibold ${STATUS_BADGE[selectedPass.status].style}`}>
                    {STATUS_BADGE[selectedPass.status].label}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Total Amount</dt>
                  <dd className="font-mono tabular-nums font-semibold text-slate-900">
                    ₹{selectedPass.totalAmountInr}
                  </dd>
                </div>
              </dl>

              {selectedPass.status === 'confirmed' && (
                <div className="border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    disabled={busyCode === selectedPass.bookingCode}
                    onClick={() => void handleCancel(selectedPass)}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {busyCode === selectedPass.bookingCode
                      ? 'Cancelling...'
                      : 'Cancel Reservation & Release Slot'}
                  </button>
                </div>
              )}
            </aside>
          )}
        </div>
      )}
    </div>
  );
};
