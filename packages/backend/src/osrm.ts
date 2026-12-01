import {
  buildHaversineMatrix,
  nearestNeighbor,
  twoOpt,
  tourLength,
  DEFAULT_ROAD_FACTOR,
  type CandidateStop,
  type LatLng,
} from '@binpulse/shared';

const OSRM_BASE_URL = process.env.OSRM_BASE_URL ?? 'https://router.project-osrm.org';
const OSRM_TIMEOUT_MS = 3200;

async function fetchWithTimeout(url: string, timeoutMs = OSRM_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export interface OptimizedTripResult {
  orderedStops: CandidateStop[];
  distanceKm: number;
  durationMin: number;
  polylineCoords: [number, number][]; // [lat, lng][]
  source: 'osrm' | 'haversine_fallback';
}

/**
 * Optimizes a single trip starting at depot using:
 * 1) OSRM /table street distance matrix (fallback: Haversine * 1.3)
 * 2) Nearest Neighbor + 2-opt TSP uncrossing
 * 3) OSRM /route GeoJSON street-following polyline (fallback: straight segments)
 */
export async function optimizeTripWithOsrm(
  depot: LatLng,
  stops: CandidateStop[],
  avgSpeedKmh = 25,
  serviceMinPerStop = 2.5,
  returnToDepot = true
): Promise<OptimizedTripResult> {
  if (stops.length === 0) {
    return {
      orderedStops: [],
      distanceKm: 0,
      durationMin: 0,
      polylineCoords: [],
      source: 'osrm',
    };
  }

  const allPoints: LatLng[] = [depot, ...stops.map((s) => ({ lat: s.bin.lat, lng: s.bin.lng }))];
  let matrixKm: number[][] | null = null;
  let usedOsrmMatrix = false;

  // OSRM public demo server supports up to ~100 coords on /table
  if (allPoints.length <= 85) {
    try {
      const coordStr = allPoints.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
      const res = await fetchWithTimeout(`${OSRM_BASE_URL}/table/v1/driving/${coordStr}?annotations=distance`);
      if (res.ok) {
        const json = (await res.json()) as { code?: string; distances?: (number | null)[][] };
        if (json.code === 'Ok' && Array.isArray(json.distances) && json.distances.length === allPoints.length) {
          const fallback = buildHaversineMatrix(allPoints, DEFAULT_ROAD_FACTOR);
          matrixKm = json.distances.map((row, i) =>
            row.map((meters, j) => (meters != null && Number.isFinite(meters) ? meters / 1000 : fallback[i][j]))
          );
          usedOsrmMatrix = true;
        }
      }
    } catch {
      // Fallback transparently to Haversine * 1.3
    }
  }

  if (!matrixKm) {
    matrixKm = buildHaversineMatrix(allPoints, DEFAULT_ROAD_FACTOR);
  }

  const nnTour = nearestNeighbor(matrixKm);
  const optTour = stops.length >= 3 ? twoOpt(nnTour, matrixKm, returnToDepot) : nnTour;
  let distanceKm = tourLength(optTour, matrixKm, returnToDepot);
  const orderedStops = optTour.slice(1).map((idx) => stops[idx - 1]);

  const orderedWaypoints: LatLng[] = [
    depot,
    ...orderedStops.map((s) => ({ lat: s.bin.lat, lng: s.bin.lng })),
  ];
  if (returnToDepot) {
    orderedWaypoints.push(depot);
  }

  // Fetch smooth street-following polyline from OSRM /route
  let polylineCoords: [number, number][] = orderedWaypoints.map((p) => [p.lat, p.lng]);
  let driveMinutes = (distanceKm / Math.max(5, avgSpeedKmh)) * 60;
  let usedOsrmRoute = false;

  if (orderedWaypoints.length <= 85) {
    try {
      const routeCoordStr = orderedWaypoints.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
      const res = await fetchWithTimeout(
        `${OSRM_BASE_URL}/route/v1/driving/${routeCoordStr}?overview=full&geometries=geojson`
      );
      if (res.ok) {
        const json = (await res.json()) as {
          code?: string;
          routes?: Array<{
            distance: number;
            duration: number;
            geometry?: { coordinates: [number, number][] };
          }>;
        };
        if (json.code === 'Ok' && json.routes && json.routes[0]?.geometry?.coordinates?.length) {
          const r = json.routes[0];
          // GeoJSON is [lng, lat] -> convert to Leaflet [lat, lng]
          polylineCoords = r.geometry!.coordinates.map(([lng, lat]) => [lat, lng]);
          distanceKm = r.distance / 1000;
          driveMinutes = r.duration / 60;
          usedOsrmRoute = true;
        }
      }
    } catch {
      // Keep Haversine straight-segment polyline fallback
    }
  }

  const totalDurationMin = Math.max(
    1,
    Math.round(driveMinutes + orderedStops.length * serviceMinPerStop)
  );

  return {
    orderedStops,
    distanceKm: Number(distanceKm.toFixed(2)),
    durationMin: totalDurationMin,
    polylineCoords,
    source: usedOsrmMatrix || usedOsrmRoute ? 'osrm' : 'haversine_fallback',
  };
}
