export type UserRole = 'SUPER_ADMIN' | 'SITE_ADMIN' | 'SITE_OPERATOR' | 'COLLECTOR';

export type ZoneType = 'canteen' | 'academic' | 'dorm' | 'market' | 'residential' | 'park';

export type EnvProfile = 'open' | 'campus' | 'urban';

export type BackhaulType = 'ethernet_poe' | 'cellular_4g';

export type NetworkStatus = 'online' | 'marginal' | 'dead_zone';

export type RouteStatus = 'active' | 'finished' | 'cancelled';

export type StopStatus = 'pending' | 'collected' | 'skipped';

export type SelectionReason = 'FULL_NOW' | 'PREDICTED_OVERFLOW';

export type AlertSeverity = 'critical' | 'warning' | 'info';

export type AlertType = 'FIRE_RISK' | 'OVERFLOW' | 'LOW_BATTERY' | 'DEAD_ZONE' | 'FIELD_ISSUE';

export type AlertStatus = 'open' | 'acknowledged' | 'resolved';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface BinSizePreset {
  id: string;
  labelEn: string;
  labelTh: string;
  capacityLiters: number;
  binHeightMm: number;
}

export const BIN_SIZE_PRESETS: BinSizePreset[] = [
  { id: '120L', labelEn: '120L Wheelie Bin (85 cm)', labelTh: 'ถังล้อเลื่อน 120 ลิตร (85 ซม.)', capacityLiters: 120, binHeightMm: 850 },
  { id: '240L', labelEn: '240L Standard Bin (98 cm)', labelTh: 'ถังมาตรฐาน 240 ลิตร (98 ซม.)', capacityLiters: 240, binHeightMm: 980 },
  { id: '660L', labelEn: '660L Dumpster (115 cm)', labelTh: 'ถังขยะใหญ่ 660 ลิตร (115 ซม.)', capacityLiters: 660, binHeightMm: 1150 },
  { id: '1100L', labelEn: '1,100L Municipal Bin (128 cm)', labelTh: 'ถังเทศบาล 1,100 ลิตร (128 ซม.)', capacityLiters: 1100, binHeightMm: 1280 },
];

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  assignedSiteIds: string[];
  assignedTruckId?: string | null;
}

export interface Site {
  id: string;
  slug: string;
  nameEn: string;
  nameTh: string;
  centerLat: number;
  centerLng: number;
  defaultZoom: number;
  depotLat: number;
  depotLng: number;
  depotNameEn: string;
  depotNameTh: string;
  fullThresholdPct: number;
  overflowGuardPct: number;
  defaultEnvProfile: EnvProfile;
  allowDriverSelfDispatch: boolean;
  webhookUrl?: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface GatewayCoverageRings {
  sf7To8Meters: number;
  sf9To10Meters: number;
  sf11To12Meters: number;
}

export interface Gateway {
  id: string;
  siteId: string;
  serialNumber: string;
  gatewayEui: string;
  name: string;
  lat: number;
  lng: number;
  antennaHeightM: number;
  txGainDbi: number;
  envProfile: EnvProfile;
  backhaulType: BackhaulType;
  isOnline: boolean;
  lastSeenAt?: string | null;
  coverage?: GatewayCoverageRings;
}

export interface Truck {
  id: string;
  siteId: string;
  name: string;
  licensePlate: string;
  capacityLiters: number;
  costPerKmThb: number;
  co2KgPerKm: number;
  avgSpeedKmh: number;
  serviceMinPerStop: number;
  isActive: boolean;
  lastLat?: number | null;
  lastLng?: number | null;
  lastHeadingDeg?: number | null;
  gpsSource?: 'device_gps' | 'simulated' | 'depot' | null;
  lastLocationAt?: string | null;
}

export interface HardwareInventoryItem {
  id: string;
  siteId?: string | null;
  deviceType: 'sensor_pod' | 'gateway';
  serialNumber: string;
  eui: string;
  joinEui?: string | null;
  appKey?: string | null;
  model: string;
  status: 'unassigned' | 'deployed' | 'retired';
  createdAt: string;
}

export interface Bin {
  id: string;
  siteId: string;
  serialNumber: string;
  devEui: string;
  joinEui: string;
  appKey?: string;
  code: string;
  nameEn: string;
  nameTh: string;
  lat: number;
  lng: number;
  zoneType: ZoneType;
  capacityLiters: number;
  binHeightMm: number;
  fillPct: number;
  distanceMm: number;
  tempC: number;
  vbatMv: number;
  lastRssi?: number | null;
  lastSnr?: number | null;
  lastSf?: number | null;
  receivingGatewayIds: string[];
  networkStatus: NetworkStatus;
  fillRatePctHr: number;
  estFullAt?: string | null;
  estOverflowAt?: string | null;
  lastTelemetryAt?: string | null;
  lastCollectedAt?: string | null;
  isActive: boolean;
}

export type LoRaMsgType = 0 | 1 | 2 | 3; // 0=Periodic, 1=FireAlert, 2=OverflowAlert, 3=CollectionReset

export interface DecodedBinPayload {
  msgType: LoRaMsgType;
  flags: {
    lowBattery: boolean;
    unstableEcho: boolean;
    highTemp: boolean;
    rapidDrop: boolean;
  };
  fillPct: number;
  distanceMm: number;
  tempC: number;
  vbatMv: number;
  echoSpreadMm: number;
}

export interface ChirpStackRxInfo {
  gatewayId: string;
  gatewayName?: string;
  rssi: number;
  snr: number;
  location?: LatLng;
}

export interface ChirpStackUplinkEvent {
  deduplicationId: string;
  time: string;
  deviceInfo: {
    siteId: string;
    devEui: string;
    deviceName: string;
  };
  fPort: number;
  fCnt: number;
  dataHex: string;
  dataBase64: string;
  txInfo: {
    frequency: number;
    spreadingFactor: number;
    bandwidth: number;
  };
  rxInfo: ChirpStackRxInfo[];
}

export interface LiveMqttPacketView {
  id: string;
  receivedAt: string;
  siteId: string;
  binId: string;
  binCode: string;
  devEui: string;
  dataHex: string;
  decoded: DecodedBinPayload;
  frequencyMhz: number;
  sf: number;
  bestRssi: number;
  bestSnr: number;
  gatewayCount: number;
  gatewayNames: string[];
}

export interface RouteStop {
  id: string;
  routeId: string;
  tripId: string;
  binId: string;
  binCode?: string;
  binNameEn?: string;
  binNameTh?: string;
  lat?: number;
  lng?: number;
  capacityLiters?: number;
  stopOrder: number;
  selectionReason: SelectionReason;
  fillAtStart: number;
  predictedFillAtWindow: number;
  estLiters: number;
  status: StopStatus;
  skipReason?: string | null;
  collectedAt?: string | null;
}

export interface RouteTrip {
  id: string;
  routeId: string;
  tripNumber: number;
  truckId?: string | null;
  truckName?: string | null;
  assignedCollectorId?: string | null;
  assignedCollectorName?: string | null;
  status: 'assigned' | 'in_progress' | 'completed';
  plannedLoadLiters: number;
  truckCapacityLiters: number;
  plannedDistanceKm: number;
  plannedDurationMin: number;
  polylineCoords: [number, number][]; // [lat, lng][]
  stops: RouteStop[];
}

export interface RouteSummary {
  plannedCount: number;
  collectedCount: number;
  skippedCount: number;
  plannedDistanceKm: number;
  actualDistanceKm: number;
  fixedBaselineKm: number;
  distanceSavedKm: number;
  timeSavedMin: number;
  fuelSavedThb: number;
  co2SavedKg: number;
  durationMin: number;
  wasteCollectedLiters: number;
}

export interface RoutePlan {
  id: string;
  siteId: string;
  status: RouteStatus;
  shiftWindowHours: number;
  routingSource: 'osrm' | 'haversine_fallback';
  plannedDistanceKm: number;
  actualDistanceKm?: number | null;
  fixedBaselineKm: number;
  distanceSavedKm: number;
  timeSavedMin: number;
  fuelSavedThb: number;
  co2SavedKg: number;
  startedAt: string;
  finishedAt?: string | null;
  depot: LatLng & { nameEn: string; nameTh: string };
  trips: RouteTrip[];
  summary?: RouteSummary | null;
}

export interface AlertItem {
  id: string;
  siteId: string;
  binId?: string | null;
  binCode?: string | null;
  gatewayId?: string | null;
  severity: AlertSeverity;
  alertType: AlertType;
  titleEn: string;
  titleTh: string;
  detail: string;
  status: AlertStatus;
  webhookSent: boolean;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface LiveTruckPosition {
  siteId: string;
  truckId: string;
  truckName: string;
  tripId?: string | null;
  collectorId?: string | null;
  collectorName?: string | null;
  lat: number;
  lng: number;
  headingDeg: number;
  source: 'device_gps' | 'simulated' | 'depot';
  updatedAt: string;
}

export interface SimulationState {
  running: boolean;
  speedMultiplier: 1 | 60 | 360;
  virtualTimeIso: string;
  totalPacketsPublished: number;
  activeLunchRushUntilIso?: string | null;
}
