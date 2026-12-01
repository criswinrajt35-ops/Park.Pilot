import React from 'react';
import {
  APILoadingStatus,
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useApiLoadingStatus
} from '@vis.gl/react-google-maps';
import { X } from 'lucide-react';
import { ParkingFacility } from '../shared/types';

interface FacilityLocationModalProps {
  facility: ParkingFacility | null;
  mapsApiKey: string;
  onClose: () => void;
}

const FacilityMapViewport: React.FC<{ facility: ParkingFacility }> = ({ facility }) => {
  const apiStatus = useApiLoadingStatus();

  if (apiStatus === APILoadingStatus.FAILED || apiStatus === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-xs text-slate-600">
        Unable to load map preview right now. Address: {facility.address}.
      </div>
    );
  }

  if (apiStatus !== APILoadingStatus.LOADED) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-slate-500">
        Loading facility location...
      </div>
    );
  }

  return (
    <GoogleMap
      defaultCenter={facility.position}
      defaultZoom={15}
      mapId="DEMO_MAP_ID"
      gestureHandling="cooperative"
      streetViewControl={false}
      mapTypeControl={false}
      internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
      className="h-full w-full"
    >
      <AdvancedMarker position={facility.position} title={facility.name}>
        <Pin background="#1d4ed8" glyphColor="#ffffff" borderColor="#1e3a8a" />
      </AdvancedMarker>
    </GoogleMap>
  );
};

export const FacilityLocationModal: React.FC<FacilityLocationModalProps> = ({
  facility,
  mapsApiKey,
  onClose
}) => {
  if (!facility) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="facility-map-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="w-full max-w-2xl overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 id="facility-map-title" className="text-base font-semibold text-slate-900">
              {facility.name}
            </h2>
            <p className="text-xs text-slate-500">
              {facility.address} · {facility.openHours}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close location map"
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="h-80 w-full bg-slate-100">
          {!mapsApiKey ? (
            <div className="flex h-full items-center justify-center px-6 text-center text-xs text-slate-600">
              Location coordinates: {facility.position.lat.toFixed(4)},{' '}
              {facility.position.lng.toFixed(4)} ({facility.address}).
            </div>
          ) : (
            <APIProvider
              apiKey={mapsApiKey}
              libraries={['marker', 'maps']}
              language="en"
              region="IN"
            >
              <FacilityMapViewport facility={facility} />
            </APIProvider>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3 text-xs text-slate-600">
          <span className="font-mono tabular-nums">
            Height Limit {facility.maxHeightMeters}m · ₹{facility.hourlyRateInr}/hr
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            Back to Booking
          </button>
        </div>
      </div>
    </div>
  );
};
