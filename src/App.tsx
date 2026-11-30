import { useCallback, useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  BookingCreateInput,
  ParkingBooking,
  ParkingFacility
} from './shared/types';
import { DriverBookingView } from './components/DriverBookingView';
import { DriverPassesView } from './components/DriverPassesView';
import { FacilityLocationModal } from './components/FacilityLocationModal';
import { OperatorPortalView, OperatorTab } from './components/OperatorPortalView';

type InterfaceRole = 'driver' | 'operator';
type DriverTab = 'book' | 'passes';

export default function App() {
  const [interfaceRole, setInterfaceRole] = useState<InterfaceRole>('driver');
  const [driverTab, setDriverTab] = useState<DriverTab>('book');
  const [operatorTab, setOperatorTab] = useState<OperatorTab>('gate');

  const [facilities, setFacilities] = useState<ParkingFacility[]>([]);
  const [loadingFacilities, setLoadingFacilities] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Driver's booked passes kept in memory during session
  const [driverPasses, setDriverPasses] = useState<ParkingBooking[]>([]);

  // Operator Bearer Token kept strictly in React memory (never localStorage/sessionStorage)
  const [operatorToken, setOperatorToken] = useState<string | null>(null);

  // Secondary optional facility map modal
  const [mapFacility, setMapFacility] = useState<ParkingFacility | null>(null);
  const [mapsApiKey, setMapsApiKey] = useState<string>(
    import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''
  );
  const [quotaExceeded, setQuotaExceeded] = useState<boolean>(false);

  useEffect(() => {
    const handleQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  useEffect(() => {
    if (mapsApiKey) return;
    fetch('/api/public-config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { mapsApiKey?: string } | null) => {
        if (data?.mapsApiKey) {
          setMapsApiKey(data.mapsApiKey);
        }
      })
      .catch(() => {
        // Optional map config fallback
      });
  }, [mapsApiKey]);

  const fetchFacilities = useCallback(async () => {
    try {
      setLoadError(null);
      const res = await fetch('/api/facilities');
      if (!res.ok) throw new Error('Unable to load parking facilities.');
      const data = (await res.json()) as { facilities: ParkingFacility[] };
      setFacilities(data.facilities);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load facilities.');
    } finally {
      setLoadingFacilities(false);
    }
  }, []);

  useEffect(() => {
    void fetchFacilities();
  }, [fetchFacilities]);

  const handleBookSlot = useCallback(
    async (payload: BookingCreateInput): Promise<ParkingBooking> => {
      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = (await res.json()) as { booking?: ParkingBooking; error?: string };
      if (!res.ok || !data.booking) {
        throw new Error(data.error || 'Unable to confirm slot reservation.');
      }
      setDriverPasses((prev) => [
        data.booking!,
        ...prev.filter((p) => p.bookingCode !== data.booking!.bookingCode)
      ]);
      await fetchFacilities();
      return data.booking;
    },
    [fetchFacilities]
  );

  const handleRefreshPass = useCallback(
    async (bookingCode: string): Promise<ParkingBooking | null> => {
      try {
        const res = await fetch(
          `/api/bookings/lookup?code=${encodeURIComponent(bookingCode.trim().toUpperCase())}`
        );
        if (!res.ok) return null;
        const data = (await res.json()) as { booking: ParkingBooking };
        setDriverPasses((prev) => {
          const exists = prev.some((p) => p.bookingCode === data.booking.bookingCode);
          return exists
            ? prev.map((p) => (p.bookingCode === data.booking.bookingCode ? data.booking : p))
            : [data.booking, ...prev];
        });
        await fetchFacilities();
        return data.booking;
      } catch {
        return null;
      }
    },
    [fetchFacilities]
  );

  const handleCancelPass = useCallback(
    async (bookingCode: string, qrPayload: string): Promise<void> => {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingCode)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qrPayload })
      });
      if (res.ok) {
        const data = (await res.json()) as { booking: ParkingBooking };
        setDriverPasses((prev) =>
          prev.map((p) => (p.bookingCode === bookingCode ? data.booking : p))
        );
        await fetchFacilities();
      }
    },
    [fetchFacilities]
  );

  const navItems =
    interfaceRole === 'driver'
      ? [
          { id: 'book', label: 'Book Slot' },
          { id: 'passes', label: `My QR Passes${driverPasses.length ? ` (${driverPasses.length})` : ''}` }
        ]
      : [
          { id: 'gate', label: 'QR Gate Terminal' },
          { id: 'bays', label: 'Bay Control' },
          { id: 'ledger', label: 'Bookings Ledger' },
          { id: 'security', label: 'Security & Audit' }
        ];

  const activeNavId = interfaceRole === 'driver' ? driverTab : operatorTab;

  const shell = (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Three-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between gap-8 border-b border-slate-200 bg-white px-4 sm:px-6">
        <a
          href="#home"
          onClick={(e) => {
            e.preventDefault();
            if (interfaceRole === 'driver') setDriverTab('book');
            else setOperatorTab('gate');
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Park Pilot
        </a>

        <nav
          aria-label="Primary workspace navigation"
          className="flex items-center gap-5 sm:gap-7 overflow-x-auto"
        >
          {navItems.map((item) => {
            const active = activeNavId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (interfaceRole === 'driver') {
                    setDriverTab(item.id as DriverTab);
                  } else {
                    setOperatorTab(item.id as OperatorTab);
                  }
                }}
                className={`whitespace-nowrap shrink-0 border-b-2 py-4 text-xs sm:text-sm font-medium transition-colors focus-visible:outline-none ${
                  active
                    ? 'border-blue-700 text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="hidden sm:flex items-center shrink-0">
          <button
            type="button"
            onClick={() =>
              setInterfaceRole((prev) => (prev === 'driver' ? 'operator' : 'driver'))
            }
            className="whitespace-nowrap shrink-0 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 transition-colors"
          >
            {interfaceRole === 'driver' ? 'Operator Console' : 'Driver Booking'}
          </button>
        </div>
      </header>

      {/* Workspace Role Switcher Toolbar */}
      <div className="border-b border-slate-200 bg-slate-100/80 px-4 py-2 sm:px-6">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span className="font-semibold text-slate-900">
              {interfaceRole === 'driver' ? 'Driver Interface' : 'Parking Operator Interface'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {interfaceRole === 'driver'
                ? 'Select a parking slot and receive a cryptographically signed QR entry pass'
                : 'Scan driver QR passes to confirm gate entry, check-out, and bay availability'}
            </span>
          </div>

          <div
            role="tablist"
            aria-label="Switch interface"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={interfaceRole === 'driver'}
              onClick={() => setInterfaceRole('driver')}
              className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                interfaceRole === 'driver'
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Driver Booking
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={interfaceRole === 'operator'}
              onClick={() => setInterfaceRole('operator')}
              className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                interfaceRole === 'operator'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Parking Operator
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 flex flex-col">
        {loadError && (
          <div className="mx-auto mt-4 max-w-2xl rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {loadError}
          </div>
        )}

        {loadingFacilities ? (
          <div className="flex flex-1 items-center justify-center p-8 text-sm text-slate-500">
            Loading parking facilities and slot inventory...
          </div>
        ) : interfaceRole === 'driver' ? (
          driverTab === 'book' ? (
            <DriverBookingView
              facilities={facilities}
              recentPasses={driverPasses}
              onBookSlot={handleBookSlot}
              onRefreshPass={handleRefreshPass}
              onOpenPasses={() => setDriverTab('passes')}
              onOpenLocationMap={(facility) => setMapFacility(facility)}
            />
          ) : (
            <DriverPassesView
              passes={driverPasses}
              onRefreshPass={handleRefreshPass}
              onCancelPass={handleCancelPass}
              onGoToBook={() => setDriverTab('book')}
            />
          )
        ) : (
          <OperatorPortalView
            activeTab={operatorTab}
            operatorToken={operatorToken}
            onTokenChange={setOperatorToken}
            onFacilitiesChanged={fetchFacilities}
          />
        )}
      </main>

      {mapFacility && (
        <FacilityLocationModal
          facility={mapFacility}
          mapsApiKey={mapsApiKey}
          onClose={() => setMapFacility(null)}
        />
      )}
    </div>
  );

  if (mapsApiKey) {
    return (
      <APIProvider
        apiKey={mapsApiKey}
        libraries={['marker', 'maps']}
        language="en"
        region="IN"
      >
        {shell}
      </APIProvider>
    );
  }

  return shell;
}
