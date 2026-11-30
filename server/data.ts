import { ParkingFacility, ParkingSlot, VehicleType } from '../src/shared/types.ts';

function buildSlotsForFacility(
  facilityCode: string,
  floors: string[],
  occupiedSeeds: Set<string>,
  maintenanceSeeds: Set<string>
): ParkingSlot[] {
  const slots: ParkingSlot[] = [];

  floors.forEach((floor, floorIdx) => {
    const floorPrefix = floor.replace('Level ', '').trim();
    const rows = ['Row A', 'Row B'];

    rows.forEach((rowLabel, rowIdx) => {
      for (let num = 1; num <= 6; num++) {
        const index = rowIdx * 6 + num;
        const slotNumber = String(index).padStart(2, '0');
        const code = `${floorPrefix}-${slotNumber}`;
        const id = `${facilityCode.toLowerCase()}-${code.toLowerCase()}`;

        let slotType: VehicleType = 'standard';
        if (floorIdx === 0 && index >= 11) {
          slotType = 'accessible';
        } else if (index >= 9 && index <= 10) {
          slotType = 'ev';
        } else if (floorIdx === floors.length - 1 && rowIdx === 1 && index >= 7) {
          slotType = 'two_wheeler';
        }

        const status = maintenanceSeeds.has(code)
          ? 'maintenance'
          : occupiedSeeds.has(code)
            ? 'occupied'
            : 'available';

        slots.push({
          id,
          code,
          floor,
          rowLabel,
          slotType,
          status
        });
      }
    });
  });

  return slots;
}

export const INITIAL_FACILITIES: ParkingFacility[] = [
  {
    id: 'fac-central-civic',
    code: 'PK-CIVIC',
    name: 'Central Civic Multi-Level Garage',
    address: '14 Kasturba Civic Plaza, Central District',
    district: 'Central Civic',
    position: { lat: 12.9742, lng: 77.5968 },
    hourlyRateInr: 40,
    openHours: '24/7 Automated QR Gate',
    maxHeightMeters: 2.4,
    status: 'open',
    floors: ['Level G', 'Level B1'],
    slots: buildSlotsForFacility(
      'PK-CIVIC',
      ['Level G', 'Level B1'],
      new Set(['G-02', 'G-05', 'G-09', 'B1-01', 'B1-04', 'B1-08']),
      new Set(['B1-12'])
    )
  },
  {
    id: 'fac-metro-east',
    code: 'PK-METRO',
    name: 'Metro East Smart Parking Deck',
    address: '100 Feet Road, Indiranagar Metro Gate 2',
    district: 'East Metro',
    position: { lat: 12.9784, lng: 77.6408 },
    hourlyRateInr: 50,
    openHours: '05:30 – 23:30',
    maxHeightMeters: 2.6,
    status: 'open',
    floors: ['Level G', 'Level L2'],
    slots: buildSlotsForFacility(
      'PK-METRO',
      ['Level G', 'Level L2'],
      new Set(['G-01', 'G-03', 'G-06', 'G-10', 'L2-02', 'L2-05']),
      new Set(['L2-11'])
    )
  },
  {
    id: 'fac-tech-hub',
    code: 'PK-TECH',
    name: 'South Tech Corridor Parkade',
    address: 'Outer Ring Transit Hub, Koramangala Sector 4',
    district: 'South Hub',
    position: { lat: 12.9352, lng: 77.6245 },
    hourlyRateInr: 35,
    openHours: '24/7 Automated QR Gate',
    maxHeightMeters: 2.8,
    status: 'open',
    floors: ['Level G', 'Level B1', 'Level B2'],
    slots: buildSlotsForFacility(
      'PK-TECH',
      ['Level G', 'Level B1', 'Level B2'],
      new Set(['G-04', 'G-07', 'B1-03', 'B1-09', 'B2-01', 'B2-06']),
      new Set(['B2-10'])
    )
  },
  {
    id: 'fac-express-terminal',
    code: 'PK-EXPR',
    name: 'North Expressway Park & Ride',
    address: 'Hebbal Transit Terminal, Gate B',
    district: 'North Terminal',
    position: { lat: 13.0358, lng: 77.5916 },
    hourlyRateInr: 25,
    openHours: '24/7 Express Entry',
    maxHeightMeters: 3.4,
    status: 'open',
    floors: ['Level G', 'Level L2'],
    slots: buildSlotsForFacility(
      'PK-EXPR',
      ['Level G', 'Level L2'],
      new Set(['G-02', 'G-08', 'L2-03', 'L2-07']),
      new Set(['G-12'])
    )
  }
];
