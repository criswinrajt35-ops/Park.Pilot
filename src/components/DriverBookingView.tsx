import React, { useEffect, useMemo, useState } from 'react';
import {
  Accessibility,
  Bike,
  Car,
  CheckCircle2,
  MapPin,
  QrCode,
  RefreshCw,
  Zap
} from 'lucide-react';
import {
  BookingCreateInput,
  ParkingBooking,
  ParkingFacility,
  ParkingSlot,
  VehicleType
} from '../shared/types';
import { QrCodeDisplay } from './QrCodeDisplay';

interface DriverBookingViewProps {
  facilities: ParkingFacility[];
  recentPasses: ParkingBooking[];
  onBookSlot: (payload: BookingCreateInput) => Promise<ParkingBooking>;
  onRefreshPass: (bookingCode: string) => Promise<ParkingBooking | null>;
  onOpenPasses: () => void;
  onOpenLocationMap: (facility: ParkingFacility) => void;
}

const VEHICLE_LABELS: Record<VehicleType, string> = {
  standard: 'Standard Car',
  ev: 'Electric Vehicle',
  accessible: 'Accessible (ADA)',
  two_wheeler: 'Two-Wheeler'
};

const SHORT_TYPE_LABELS: Record<VehicleType, string> = {
  standard: 'STD',
  ev: 'EV',
  accessible: 'ADA',
  two_wheeler: '2W'
};

const STATUS_DISPLAY: Record<
  ParkingBooking['status'],
  { label: string; className: string }
> = {
  confirmed: {
    label: 'Confirmed · Present QR at Gate',
    className: 'bg-blue-50 text-blue-800 border-blue-200'
  },
  checked_in: {
    label: 'Checked In · Vehicle Parked',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200'
  },
  completed: {
    label: 'Completed · Exited Gate',
    className: 'bg-slate-100 text-slate-700 border-slate-200'
  },
  cancelled: {
    label: 'Cancelled',
    className: 'bg-red-50 text-red-700 border-red-200'
  }
};

function defaultArrivalTimeLocal(): string {
  const d = new Date(Date.now() + 15 * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const DriverBookingView: React.FC<DriverBookingViewProps> = ({
  facilities,
  recentPasses,
  onBookSlot,
  onRefreshPass,
  onOpenPasses,
  onOpenLocationMap
}) => {
  const [selectedFacilityId, setSelectedFacilityId] = useState<string>(facilities[0]?.id || '');
  const [selectedFloor, setSelectedFloor] = useState<string>(facilities[0]?.floors[0] || 'Level G');
  const [typeFilter, setTypeFilter] = useState<'all' | VehicleType>('all');
  const [selectedSlotId, setSelectedSlotId] = useState<string>('');

  const [driverName, setDriverName] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [vehicleType, setVehicleType] = useState<VehicleType>('standard');
  const [arrivalTime, setArrivalTime] = useState<string>(defaultArrivalTimeLocal);
  const [durationHours, setDurationHours] = useState<number>(2);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [activePassCode, setActivePassCode] = useState<string | null>(null);
  const [refreshingPass, setRefreshingPass] = useState(false);

  const selectedFacility = useMemo(
    () => facilities.find((f) => f.id === selectedFacilityId) ?? facilities[0] ?? null,
    [facilities, selectedFacilityId]
  );

  useEffect(() => {
    if (!selectedFacility) return;
    if (!selectedFacility.floors.includes(selectedFloor)) {
      setSelectedFloor(selectedFacility.floors[0] || 'Level G');
    }
    const existingSlot = selectedFacility.slots.find((s) => s.id === selectedSlotId);
    if (!existingSlot || existingSlot.status !== 'available') {
      const firstOpen = selectedFacility.slots.find(
        (s) => s.floor === (selectedFacility.floors.includes(selectedFloor) ? selectedFloor : selectedFacility.floors[0]) && s.status === 'available'
      ) ?? selectedFacility.slots.find((s) => s.status === 'available');
      setSelectedSlotId(firstOpen?.id || '');
    }
  }, [selectedFacility, selectedFloor, selectedSlotId]);

  const floorSlots = useMemo(() => {
    if (!selectedFacility) return [];
    return selectedFacility.slots.filter((slot) => {
      if (slot.floor !== selectedFloor) return false;
      if (typeFilter !== 'all' && slot.slotType !== typeFilter) return false;
      return true;
    });
  }, [selectedFacility, selectedFloor, typeFilter]);

  const rowASlots = useMemo(
    () => floorSlots.filter((s) => s.rowLabel === 'Row A'),
    [floorSlots]
  );
  const rowBSlots = useMemo(
    () => floorSlots.filter((s) => s.rowLabel === 'Row B'),
    [floorSlots]
  );

  const selectedSlot = useMemo(
    () => selectedFacility?.slots.find((s) => s.id === selectedSlotId) ?? null,
    [selectedFacility, selectedSlotId]
  );

  const activePass = useMemo(
    () => (activePassCode ? recentPasses.find((p) => p.bookingCode === activePassCode) ?? null : null),
    [activePassCode, recentPasses]
  );

  function handleSelectSlot(slot: ParkingSlot): void {
    if (slot.status !== 'available') return;
    setSelectedSlotId(slot.id);
    setVehicleType(slot.slotType);
    setActivePassCode(null);
    setFormError(null);
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!selectedFacility || !selectedSlot) {
      setFormError('Please select an available parking slot from the floor grid.');
      return;
    }
    if (driverName.trim().length < 2) {
      setFormError('Enter your name (at least 2 characters).');
      return;
    }
    if (vehiclePlate.trim().length < 4) {
      setFormError('Enter a valid vehicle plate number (e.g. KA-01-MJ-4821).');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      const booking = await onBookSlot({
        facilityId: selectedFacility.id,
        slotId: selectedSlot.id,
        driverName: driverName.trim(),
        vehiclePlate: vehiclePlate.trim().toUpperCase(),
        vehicleType,
        arrivalTime,
        durationHours
      });
      setActivePassCode(booking.bookingCode);
      setDriverName('');
      setVehiclePlate('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to confirm booking.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRefreshActivePass(): Promise<void> {
    if (!activePass) return;
    setRefreshingPass(true);
    try {
      await onRefreshPass(activePass.bookingCode);
    } finally {
      setRefreshingPass(false);
    }
  }

  function renderSlotButton(slot: ParkingSlot) {
    const isSelected = slot.id === selectedSlotId && slot.status === 'available';
    const isAvailable = slot.status === 'available';

    let styleClass =
      'border-slate-200 bg-white text-slate-800 hover:border-blue-600 hover:bg-blue-50/40';
    let statusText = 'Open';

    if (isSelected) {
      styleClass = 'border-blue-700 bg-blue-700 text-white shadow-sm';
      statusText = 'Selected';
    } else if (slot.status === 'reserved') {
      styleClass = 'border-amber-200 bg-amber-50/70 text-amber-900 cursor-not-allowed';
      statusText = 'Reserved';
    } else if (slot.status === 'occupied') {
      styleClass = 'border-slate-200 bg-slate-100 text-slate-500 cursor-not-allowed';
      statusText = 'Occupied';
    } else if (slot.status === 'maintenance') {
      styleClass = 'border-red-200 bg-red-50/60 text-red-700 cursor-not-allowed';
      statusText = 'Maint.';
    }

    const TypeIcon =
      slot.slotType === 'ev'
        ? Zap
        : slot.slotType === 'accessible'
          ? Accessibility
          : slot.slotType === 'two_wheeler'
            ? Bike
            : Car;

    return (
      <button
        key={slot.id}
        type="button"
        disabled={!isAvailable}
        onClick={() => handleSelectSlot(slot)}
        aria-pressed={isSelected}
        className={`flex flex-col items-start justify-between rounded-lg border p-3 text-left transition-colors min-h-[78px] ${styleClass}`}
      >
        <div className="flex w-full items-center justify-between gap-1">
          <span className="font-mono text-xs font-semibold tabular-nums">{slot.code}</span>
          <span
            className={`font-mono text-[10px] font-medium ${
              isSelected ? 'text-blue-100' : 'text-slate-500'
            }`}
          >
            {SHORT_TYPE_LABELS[slot.slotType]}
          </span>
        </div>

        <div className="mt-2 flex w-full items-center justify-between">
          <TypeIcon
            className={`h-3.5 w-3.5 ${isSelected ? 'text-white' : 'text-slate-400'}`}
            aria-hidden="true"
          />
          <span
            className={`text-[11px] font-medium ${
              isSelected
                ? 'text-white'
                : isAvailable
                  ? 'text-emerald-700'
                  : 'text-current'
            }`}
          >
            {statusText}
          </span>
        </div>
      </button>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 space-y-6">
      {/* Facility Selector Strip */}
      <section aria-labelledby="facility-heading" className="space-y-3">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 id="facility-heading" className="text-2xl font-bold tracking-tight text-slate-900">
              Book a Parking Slot
            </h1>
            <p className="text-sm text-slate-600">
              Choose a parking facility, select your exact floor bay, and receive a signed QR entry pass.
            </p>
          </div>
          {recentPasses.length > 0 && (
            <button
              type="button"
              onClick={onOpenPasses}
              className="inline-flex items-center gap-1.5 self-start whitespace-nowrap shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <QrCode className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
              My QR Passes ({recentPasses.length})
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {facilities.map((facility) => {
            const openCount = facility.slots.filter((s) => s.status === 'available').length;
            const totalCount = facility.slots.length;
            const isSelected = facility.id === selectedFacility?.id;

            return (
              <div
                key={facility.id}
                className={`rounded-lg border p-4 transition-colors ${
                  isSelected
                    ? 'border-blue-700 bg-white ring-1 ring-blue-700'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFacilityId(facility.id);
                      setActivePassCode(null);
                    }}
                    className="text-left flex-1 focus-visible:outline-none"
                  >
                    <p className="text-xs font-medium text-slate-500">
                      {facility.district} · {facility.code}
                    </p>
                    <h2 className="mt-0.5 text-sm font-semibold text-slate-900">
                      {facility.name}
                    </h2>
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenLocationMap(facility)}
                    title="View facility location"
                    className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  >
                    <MapPin className="h-3 w-3" aria-hidden="true" />
                    Map
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedFacilityId(facility.id);
                    setActivePassCode(null);
                  }}
                  className="mt-3 flex w-full items-center justify-between border-t border-slate-100 pt-2.5 text-xs"
                >
                  <span className="font-mono tabular-nums font-semibold text-emerald-700">
                    {openCount}/{totalCount} open
                  </span>
                  <span className="font-mono tabular-nums text-slate-700 font-medium">
                    ₹{facility.hourlyRateInr}/hr
                  </span>
                  <span
                    className={`font-medium ${
                      facility.status === 'open'
                        ? 'text-slate-600'
                        : facility.status === 'restricted'
                          ? 'text-amber-700'
                          : 'text-red-700'
                    }`}
                  >
                    {facility.status === 'open'
                      ? 'Gate Open'
                      : facility.status === 'restricted'
                        ? 'Restricted'
                        : 'Full'}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Main Workspace: Slot Floor Grid + Booking Checkout / QR Pass */}
      {selectedFacility && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Interactive Parking Floor Grid */}
          <section className="lg:col-span-7 xl:col-span-8 rounded-lg border border-slate-200 bg-white p-5 space-y-5">
            <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {selectedFacility.name} — Bay Map
                </h2>
                <p className="text-xs text-slate-500">
                  {selectedFacility.address} · Max height {selectedFacility.maxHeightMeters}m
                </p>
              </div>

              {/* Floor Tabs */}
              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 self-start">
                {selectedFacility.floors.map((floor) => {
                  const active = floor === selectedFloor;
                  return (
                    <button
                      key={floor}
                      type="button"
                      onClick={() => setSelectedFloor(floor)}
                      className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {floor}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bay Type Filter & Legend */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(
                  [
                    { id: 'all', label: 'All Bays' },
                    { id: 'standard', label: 'Standard' },
                    { id: 'ev', label: 'EV Charging' },
                    { id: 'accessible', label: 'Accessible' },
                    { id: 'two_wheeler', label: 'Two-Wheeler' }
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTypeFilter(item.id)}
                    className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      typeFilter === item.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                <span>
                  <strong className="text-emerald-700 font-semibold">Open</strong> · Available
                </span>
                <span>
                  <strong className="text-blue-700 font-semibold">Selected</strong> · Your Choice
                </span>
                <span>
                  <strong className="text-amber-800 font-semibold">Reserved</strong> · Booked
                </span>
                <span>
                  <strong className="text-slate-500 font-semibold">Occupied</strong> · In Use
                </span>
              </div>
            </div>

            {/* Parking Rows + Central Drive Aisle */}
            {floorSlots.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                No {typeFilter === 'all' ? '' : VEHICLE_LABELS[typeFilter]} bays on {selectedFloor}.
                Switch floor or select &ldquo;All Bays&rdquo;.
              </div>
            ) : (
              <div className="space-y-3">
                {rowASlots.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span className="font-medium text-slate-700">Row A — North Bay Line</span>
                      <span className="font-mono tabular-nums">
                        {rowASlots.filter((s) => s.status === 'available').length} open
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-6">
                      {rowASlots.map(renderSlotButton)}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between rounded-md border border-dashed border-slate-200 bg-slate-50 px-4 py-2 text-[11px] font-medium text-slate-500">
                  <span>QR Entry Gate Approach</span>
                  <span>Drive Aisle · One-Way Traffic →</span>
                  <span>Exit Boom Gate</span>
                </div>

                {rowBSlots.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span className="font-medium text-slate-700">Row B — South Bay Line</span>
                      <span className="font-mono tabular-nums">
                        {rowBSlots.filter((s) => s.status === 'available').length} open
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-6">
                      {rowBSlots.map(renderSlotButton)}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Right Panel: Either Confirmed QR Pass OR Reservation Form */}
          <aside className="lg:col-span-5 xl:col-span-4 rounded-lg border border-slate-200 bg-white p-5">
            {activePass ? (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <div className="flex items-center gap-1.5 text-emerald-700">
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span className="text-xs font-semibold">QR Parking Pass Issued</span>
                    </div>
                    <h2 className="mt-1 font-mono text-xl font-bold tracking-tight text-slate-900">
                      {activePass.bookingCode}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRefreshActivePass()}
                    disabled={refreshingPass}
                    className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${refreshingPass ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    Refresh
                  </button>
                </div>

                <div
                  className={`rounded-md border px-3 py-2 text-xs font-medium ${
                    STATUS_DISPLAY[activePass.status].className
                  }`}
                >
                  {STATUS_DISPLAY[activePass.status].label}
                </div>

                <div className="rounded-lg bg-slate-50 p-4 border border-slate-200">
                  <QrCodeDisplay booking={activePass} />
                  <p className="mt-2 text-center text-[11px] text-slate-500">
                    Present this QR code to the Parking Operator scanner at the entry gate.
                  </p>
                </div>

                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-slate-100 pt-3 text-xs">
                  <div>
                    <dt className="text-slate-500">Facility</dt>
                    <dd className="font-medium text-slate-900">{activePass.facilityName}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Assigned Bay</dt>
                    <dd className="font-mono font-semibold text-blue-700">
                      {activePass.floor} · {activePass.slotCode}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Driver</dt>
                    <dd className="font-medium text-slate-900">{activePass.driverName}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Vehicle Plate</dt>
                    <dd className="font-mono font-semibold text-slate-900">
                      {activePass.vehiclePlate}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Duration</dt>
                    <dd className="font-mono tabular-nums text-slate-900">
                      {activePass.durationHours} hrs
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Total Fee</dt>
                    <dd className="font-mono tabular-nums font-semibold text-slate-900">
                      ₹{activePass.totalAmountInr}
                    </dd>
                  </div>
                </dl>

                <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setActivePassCode(null)}
                    className="flex-1 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    Book Another Slot
                  </button>
                  <button
                    type="button"
                    onClick={onOpenPasses}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    All Passes
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <h2 className="text-base font-semibold text-slate-900">
                    Reserve Selected Bay
                  </h2>
                  {selectedSlot ? (
                    <p className="mt-1 text-xs text-slate-600">
                      <span className="font-mono font-semibold text-blue-700">
                        {selectedSlot.floor} · Bay {selectedSlot.code}
                      </span>{' '}
                      · {VEHICLE_LABELS[selectedSlot.slotType]} · ₹{selectedFacility.hourlyRateInr}/hr
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-amber-700">
                      Select an open bay from the floor map to reserve.
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="driver-name" className="block text-xs font-medium text-slate-700">
                    Driver Full Name
                  </label>
                  <input
                    id="driver-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    placeholder="e.g. Priya Sharma"
                    className="mt-1 h-9 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="vehicle-plate"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Vehicle Plate Number
                    </label>
                    <input
                      id="vehicle-plate"
                      type="text"
                      required
                      minLength={4}
                      maxLength={20}
                      value={vehiclePlate}
                      onChange={(e) => setVehiclePlate(e.target.value.toUpperCase())}
                      placeholder="KA-01-MJ-4821"
                      className="mt-1 h-9 w-full rounded-md border border-slate-300 px-3 font-mono text-sm uppercase text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="vehicle-type"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Vehicle Category
                    </label>
                    <select
                      id="vehicle-type"
                      value={vehicleType}
                      onChange={(e) => setVehicleType(e.target.value as VehicleType)}
                      className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      <option value="standard">Standard Car</option>
                      <option value="ev">Electric Vehicle</option>
                      <option value="accessible">Accessible (ADA)</option>
                      <option value="two_wheeler">Two-Wheeler</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="arrival-time" className="block text-xs font-medium text-slate-700">
                    Arrival Time
                  </label>
                  <input
                    id="arrival-time"
                    type="datetime-local"
                    required
                    value={arrivalTime}
                    onChange={(e) => setArrivalTime(e.target.value)}
                    className="mt-1 h-9 w-full rounded-md border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-700">
                    Parking Duration
                  </span>
                  <div className="mt-1.5 grid grid-cols-5 gap-1.5">
                    {[1, 2, 4, 8, 12].map((hrs) => (
                      <button
                        key={hrs}
                        type="button"
                        onClick={() => setDurationHours(hrs)}
                        className={`rounded-md border py-1.5 font-mono text-xs font-medium tabular-nums transition-colors ${
                          durationHours === hrs
                            ? 'border-blue-700 bg-blue-700 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {hrs}h
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between text-slate-600">
                    <span>
                      Rate ({durationHours} hrs × ₹{selectedFacility.hourlyRateInr}/hr)
                    </span>
                    <span className="font-mono tabular-nums text-slate-900">
                      ₹{selectedFacility.hourlyRateInr * durationHours}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-200 pt-1.5 font-semibold text-slate-900">
                    <span>Total Booking Fee</span>
                    <span className="font-mono text-sm tabular-nums text-blue-700">
                      ₹{selectedFacility.hourlyRateInr * durationHours}
                    </span>
                  </div>
                </div>

                {formError && (
                  <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    {formError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting || !selectedSlot || selectedFacility.status !== 'open'}
                  className="w-full rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50 transition-colors"
                >
                  {submitting
                    ? 'Generating QR Pass...'
                    : 'Confirm Slot & Generate QR Pass'}
                </button>
              </form>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};
