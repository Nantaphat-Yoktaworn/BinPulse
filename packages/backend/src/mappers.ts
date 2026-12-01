import {
  computeGatewayCoverageRings,
  roadKm,
  type AlertItem,
  type Bin,
  type Gateway,
  type HardwareInventoryItem,
  type RoutePlan,
  type RouteStop,
  type RouteSummary,
  type RouteTrip,
  type Site,
  type Truck,
} from '@binpulse/shared';
import { pool } from './db.js';

export function mapSiteRow(r: Record<string, any>): Site {
  return {
    id: r.id,
    slug: r.slug,
    nameEn: r.name_en,
    nameTh: r.name_th,
    centerLat: Number(r.center_lat),
    centerLng: Number(r.center_lng),
    defaultZoom: Number(r.default_zoom),
    depotLat: Number(r.depot_lat),
    depotLng: Number(r.depot_lng),
    depotNameEn: r.depot_name_en,
    depotNameTh: r.depot_name_th,
    fullThresholdPct: Number(r.full_threshold_pct),
    overflowGuardPct: Number(r.overflow_guard_pct),
    defaultEnvProfile: r.default_env_profile,
    allowDriverSelfDispatch: Boolean(r.allow_driver_self_dispatch),
    webhookUrl: r.webhook_url ?? null,
    isActive: Boolean(r.is_active),
    createdAt: new Date(r.created_at).toISOString(),
  };
}

export function mapGatewayRow(r: Record<string, any>): Gateway {
  const gw: Gateway = {
    id: r.id,
    siteId: r.site_id,
    serialNumber: r.serial_number,
    gatewayEui: r.gateway_eui,
    name: r.name,
    lat: Number(r.lat),
    lng: Number(r.lng),
    antennaHeightM: Number(r.antenna_height_m),
    txGainDbi: Number(r.tx_gain_dbi),
    envProfile: r.env_profile,
    backhaulType: r.backhaul_type,
    isOnline: Boolean(r.is_online),
    lastSeenAt: r.last_seen_at ? new Date(r.last_seen_at).toISOString() : null,
  };
  gw.coverage = computeGatewayCoverageRings(gw);
  return gw;
}

export function mapTruckRow(r: Record<string, any>): Truck {
  return {
    id: r.id,
    siteId: r.site_id,
    name: r.name,
    licensePlate: r.license_plate,
    capacityLiters: Number(r.capacity_liters),
    costPerKmThb: Number(r.cost_per_km_thb),
    co2KgPerKm: Number(r.co2_kg_per_km),
    avgSpeedKmh: Number(r.avg_speed_kmh),
    serviceMinPerStop: Number(r.service_min_per_stop),
    isActive: Boolean(r.is_active),
    lastLat: r.last_lat != null ? Number(r.last_lat) : null,
    lastLng: r.last_lng != null ? Number(r.last_lng) : null,
    lastHeadingDeg: r.last_heading_deg != null ? Number(r.last_heading_deg) : 0,
    gpsSource: r.gps_source ?? 'depot',
    lastLocationAt: r.last_location_at ? new Date(r.last_location_at).toISOString() : null,
  };
}

export function mapBinRow(r: Record<string, any>): Bin {
  return {
    id: r.id,
    siteId: r.site_id,
    serialNumber: r.serial_number,
    devEui: r.dev_eui,
    joinEui: r.join_eui,
    code: r.code,
    nameEn: r.name_en,
    nameTh: r.name_th,
    lat: Number(r.lat),
    lng: Number(r.lng),
    zoneType: r.zone_type,
    capacityLiters: Number(r.capacity_liters),
    binHeightMm: Number(r.bin_height_mm),
    fillPct: Number(r.fill_pct),
    distanceMm: Number(r.distance_mm),
    tempC: Number(r.temp_c),
    vbatMv: Number(r.vbat_mv),
    lastRssi: r.last_rssi != null ? Number(r.last_rssi) : null,
    lastSnr: r.last_snr != null ? Number(r.last_snr) : null,
    lastSf: r.last_sf != null ? Number(r.last_sf) : null,
    receivingGatewayIds: Array.isArray(r.receiving_gateway_ids) ? r.receiving_gateway_ids : [],
    networkStatus: r.network_status ?? 'online',
    fillRatePctHr: Number(r.fill_rate_pct_hr ?? 1.5),
    estFullAt: r.est_full_at ? new Date(r.est_full_at).toISOString() : null,
    estOverflowAt: r.est_overflow_at ? new Date(r.est_overflow_at).toISOString() : null,
    lastTelemetryAt: r.last_telemetry_at ? new Date(r.last_telemetry_at).toISOString() : null,
    lastCollectedAt: r.last_collected_at ? new Date(r.last_collected_at).toISOString() : null,
    isActive: Boolean(r.is_active),
  };
}

export function mapInventoryRow(r: Record<string, any>): HardwareInventoryItem {
  return {
    id: r.id,
    siteId: r.site_id ?? null,
    deviceType: r.device_type,
    serialNumber: r.serial_number,
    eui: r.eui,
    joinEui: r.join_eui ?? null,
    appKey: r.app_key ?? null,
    model: r.model,
    status: r.status,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

export function mapAlertRow(r: Record<string, any>): AlertItem {
  return {
    id: r.id,
    siteId: r.site_id,
    binId: r.bin_id ?? null,
    binCode: r.bin_code ?? null,
    gatewayId: r.gateway_id ?? null,
    severity: r.severity,
    alertType: r.alert_type,
    titleEn: r.title_en,
    titleTh: r.title_th,
    detail: r.detail,
    status: r.status,
    webhookSent: Boolean(r.webhook_sent),
    createdAt: new Date(r.created_at).toISOString(),
    resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null,
  };
}

export async function loadHydratedRoutePlan(routeId: string): Promise<RoutePlan | null> {
  const routeRes = await pool.query(
    `SELECT r.*, s.depot_lat, s.depot_lng, s.depot_name_en, s.depot_name_th
     FROM routes r
     JOIN sites s ON s.id = r.site_id
     WHERE r.id = $1`,
    [routeId]
  );
  if (routeRes.rowCount === 0) return null;
  const r = routeRes.rows[0];

  const tripsRes = await pool.query(
    `SELECT rt.*, t.name AS truck_name, u.full_name AS collector_name
     FROM route_trips rt
     LEFT JOIN trucks t ON t.id = rt.truck_id
     LEFT JOIN users u ON u.id = rt.assigned_collector_id
     WHERE rt.route_id = $1
     ORDER BY rt.trip_number ASC`,
    [routeId]
  );

  const stopsRes = await pool.query(
    `SELECT rs.*, b.code AS bin_code, b.name_en AS bin_name_en, b.name_th AS bin_name_th,
            b.lat, b.lng, b.capacity_liters
     FROM route_stops rs
     JOIN bins b ON b.id = rs.bin_id
     WHERE rs.route_id = $1
     ORDER BY rs.stop_order ASC`,
    [routeId]
  );

  const stopsByTrip = new Map<string, RouteStop[]>();
  for (const sr of stopsRes.rows) {
    const stop: RouteStop = {
      id: sr.id,
      routeId: sr.route_id,
      tripId: sr.trip_id,
      binId: sr.bin_id,
      binCode: sr.bin_code,
      binNameEn: sr.bin_name_en,
      binNameTh: sr.bin_name_th,
      lat: Number(sr.lat),
      lng: Number(sr.lng),
      capacityLiters: Number(sr.capacity_liters),
      stopOrder: Number(sr.stop_order),
      selectionReason: sr.selection_reason,
      fillAtStart: Number(sr.fill_at_start),
      predictedFillAtWindow: Number(sr.predicted_fill_at_window),
      estLiters: Number(sr.est_liters),
      status: sr.status,
      skipReason: sr.skip_reason ?? null,
      collectedAt: sr.collected_at ? new Date(sr.collected_at).toISOString() : null,
    };
    const arr = stopsByTrip.get(stop.tripId) ?? [];
    arr.push(stop);
    stopsByTrip.set(stop.tripId, arr);
  }

  const trips: RouteTrip[] = tripsRes.rows.map((tr) => ({
    id: tr.id,
    routeId: tr.route_id,
    tripNumber: Number(tr.trip_number),
    truckId: tr.truck_id ?? null,
    truckName: tr.truck_name ?? null,
    assignedCollectorId: tr.assigned_collector_id ?? null,
    assignedCollectorName: tr.collector_name ?? null,
    status: tr.status,
    plannedLoadLiters: Number(tr.planned_load_liters),
    truckCapacityLiters: Number(tr.truck_capacity_liters),
    plannedDistanceKm: Number(tr.planned_distance_km),
    plannedDurationMin: Number(tr.planned_duration_min),
    polylineCoords: Array.isArray(tr.polyline_coords) ? tr.polyline_coords : [],
    stops: stopsByTrip.get(tr.id) ?? [],
  }));

  return {
    id: r.id,
    siteId: r.site_id,
    status: r.status,
    shiftWindowHours: Number(r.shift_window_hours),
    routingSource: r.routing_source,
    plannedDistanceKm: Number(r.planned_distance_km),
    actualDistanceKm: r.actual_distance_km != null ? Number(r.actual_distance_km) : null,
    fixedBaselineKm: Number(r.fixed_baseline_km),
    distanceSavedKm: Number(r.distance_saved_km),
    timeSavedMin: Number(r.time_saved_min),
    fuelSavedThb: Number(r.fuel_saved_thb),
    co2SavedKg: Number(r.co2_saved_kg),
    startedAt: new Date(r.started_at).toISOString(),
    finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
    depot: {
      lat: Number(r.depot_lat),
      lng: Number(r.depot_lng),
      nameEn: r.depot_name_en,
      nameTh: r.depot_name_th,
    },
    trips,
    summary: (r.summary_json as RouteSummary | null) ?? null,
  };
}

/**
 * Builds end-of-route summary matching Route.md Section 4.7 + ROI metrics
 */
export function buildRouteSummaryFromPlan(plan: RoutePlan): RouteSummary {
  const allStops = plan.trips.flatMap((t) => t.stops);
  const collected = allStops
    .filter((s) => s.status === 'collected')
    .sort((a, b) => new Date(a.collectedAt ?? 0).getTime() - new Date(b.collectedAt ?? 0).getTime());
  const skippedCount = allStops.filter((s) => s.status === 'skipped').length;

  // Actual distance ordered by collection timestamp per trip
  let actualKm = 0;
  for (const trip of plan.trips) {
    const tripCollected = trip.stops
      .filter((s) => s.status === 'collected' && s.lat != null && s.lng != null)
      .sort((a, b) => new Date(a.collectedAt ?? 0).getTime() - new Date(b.collectedAt ?? 0).getTime());
    if (tripCollected.length > 0) {
      const path = [
        { lat: plan.depot.lat, lng: plan.depot.lng },
        ...tripCollected.map((s) => ({ lat: s.lat!, lng: s.lng! })),
        { lat: plan.depot.lat, lng: plan.depot.lng },
      ];
      for (let i = 0; i < path.length - 1; i++) {
        actualKm += roadKm(path[i], path[i + 1], 1.3);
      }
    }
  }

  const endMs = plan.finishedAt ? new Date(plan.finishedAt).getTime() : Date.now();
  const durationMin = Math.max(1, Math.round((endMs - new Date(plan.startedAt).getTime()) / 60000));
  const wasteCollectedLiters = collected.reduce(
    (sum, s) => sum + Math.round((s.fillAtStart / 100) * (s.capacityLiters ?? 240)),
    0
  );

  return {
    plannedCount: allStops.length,
    collectedCount: collected.length,
    skippedCount,
    plannedDistanceKm: Number(plan.plannedDistanceKm.toFixed(2)),
    actualDistanceKm: Number(actualKm.toFixed(2)),
    fixedBaselineKm: plan.fixedBaselineKm,
    distanceSavedKm: plan.distanceSavedKm,
    timeSavedMin: plan.timeSavedMin,
    fuelSavedThb: plan.fuelSavedThb,
    co2SavedKg: plan.co2SavedKg,
    durationMin,
    wasteCollectedLiters,
  };
}
