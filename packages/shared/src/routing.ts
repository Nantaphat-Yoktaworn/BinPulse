import type { Bin, LatLng, SelectionReason } from './types.js';
import { computeBinForecast } from './forecast.js';

export const DEFAULT_FULL_THRESHOLD = 80;
export const DEFAULT_OVERFLOW_GUARD = 85;
export const DEFAULT_ROAD_FACTOR = 1.3;
export const TWO_OPT_MAX_ITER = 1000;
const EPSILON = 1e-9;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle distance in km using the Haversine formula (Route.md Section 4.1)
 */
export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinDLng * sinDLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function roadKm(a: LatLng, b: LatLng, roadFactor = DEFAULT_ROAD_FACTOR): number {
  return haversineKm(a, b) * roadFactor;
}

/**
 * Builds symmetric distance matrix for [depot, ...points] using Haversine * roadFactor
 */
export function buildHaversineMatrix(points: LatLng[], roadFactor = DEFAULT_ROAD_FACTOR): number[][] {
  const n = points.length;
  const m: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dist = roadKm(points[i], points[j], roadFactor);
      m[i][j] = dist;
      m[j][i] = dist;
    }
  }
  return m;
}

/**
 * Nearest Neighbor heuristic starting at index 0 (depot) (Route.md Section 4.4)
 */
export function nearestNeighbor(matrix: number[][]): number[] {
  const totalNodes = matrix.length;
  const tour: number[] = [0];
  const visited = new Set<number>([0]);
  let current = 0;

  while (visited.size < totalNodes) {
    let bestNext = -1;
    let bestDist = Infinity;
    for (let j = 1; j < totalNodes; j++) {
      if (!visited.has(j) && matrix[current][j] < bestDist) {
        bestDist = matrix[current][j];
        bestNext = j;
      }
    }
    if (bestNext === -1) break;
    tour.push(bestNext);
    visited.add(bestNext);
    current = bestNext;
  }
  return tour;
}

function reverseSubarray(arr: number[], i: number, k: number): void {
  let left = i;
  let right = k;
  while (left < right) {
    const tmp = arr[left];
    arr[left] = arr[right];
    arr[right] = tmp;
    left++;
    right--;
  }
}

/**
 * 2-opt tour improvement heuristic (Route.md Section 4.4)
 * Works safely on both symmetric and asymmetric (OSRM street) matrices by checking full tour delta when needed.
 */
export function twoOpt(
  initialTour: number[],
  matrix: number[][],
  returnToDepot = true,
  maxIter = TWO_OPT_MAX_ITER
): number[] {
  const tour = [...initialTour];
  if (tour.length < 4) return tour; // depot + <= 2 stops: 2-opt cannot improve

  let currentBestLen = tourLength(tour, matrix, returnToDepot);
  let improved = true;
  let iter = 0;

  while (improved && iter < maxIter) {
    improved = false;
    iter++;
    for (let i = 1; i <= tour.length - 2; i++) {
      for (let k = i + 1; k <= tour.length - 1; k++) {
        reverseSubarray(tour, i, k);
        const candidateLen = tourLength(tour, matrix, returnToDepot);
        if (candidateLen < currentBestLen - EPSILON) {
          currentBestLen = candidateLen;
          improved = true;
        } else {
          // Revert swap
          reverseSubarray(tour, i, k);
        }
      }
    }
  }
  return tour;
}

export function tourLength(tour: number[], matrix: number[][], returnToDepot = true): number {
  if (tour.length <= 1) return 0;
  let sum = 0;
  for (let i = 0; i < tour.length - 1; i++) {
    sum += matrix[tour[i]][tour[i + 1]];
  }
  if (returnToDepot) {
    sum += matrix[tour[tour.length - 1]][tour[0]];
  }
  return sum;
}

export interface CandidateStop {
  bin: Bin;
  selectionReason: SelectionReason;
  predictedFillPct: number;
  estLiters: number;
}

/**
 * Selects bins that are full now (>= fullThresholdPct) OR predicted to hit overflowGuardPct within shiftWindowHours.
 */
export function selectCandidateStops(
  bins: Bin[],
  options?: {
    fullThresholdPct?: number;
    shiftWindowHours?: number;
    overflowGuardPct?: number;
    now?: Date;
  }
): CandidateStop[] {
  const fullThreshold = options?.fullThresholdPct ?? DEFAULT_FULL_THRESHOLD;
  const shiftHours = options?.shiftWindowHours ?? 0;
  const overflowGuard = options?.overflowGuardPct ?? DEFAULT_OVERFLOW_GUARD;
  const now = options?.now ?? new Date();

  const candidates: CandidateStop[] = [];
  for (const bin of bins) {
    if (!bin.isActive) continue;
    const forecast = computeBinForecast({
      currentFillPct: bin.fillPct,
      zoneType: bin.zoneType,
      now,
      recentVelocityPctHr: bin.fillRatePctHr,
      fullThresholdPct: fullThreshold,
    });

    const predFill = shiftHours > 0 ? forecast.predictFillAfterHours(shiftHours) : bin.fillPct;

    if (bin.fillPct >= fullThreshold) {
      const effectivePct = Math.max(bin.fillPct, predFill);
      candidates.push({
        bin,
        selectionReason: 'FULL_NOW',
        predictedFillPct: effectivePct,
        estLiters: Math.round((bin.fillPct / 100) * bin.capacityLiters),
      });
    } else if (shiftHours > 0 && predFill >= overflowGuard) {
      candidates.push({
        bin,
        selectionReason: 'PREDICTED_OVERFLOW',
        predictedFillPct: predFill,
        estLiters: Math.round((Math.max(bin.fillPct, Math.min(90, predFill)) / 100) * bin.capacityLiters),
      });
    }
  }
  return candidates;
}

/**
 * Angular Sweep CVRP Partitioning:
 * Splits candidate stops into 1 or more trips when total liters exceed 90% of truck capacity.
 */
export function partitionStopsByCapacity(
  depot: LatLng,
  candidates: CandidateStop[],
  truckCapacityLiters: number,
  enableCapacitySplit = true
): CandidateStop[][] {
  if (candidates.length === 0) return [];
  if (!enableCapacitySplit || truckCapacityLiters <= 0) {
    return [candidates];
  }

  const effectiveLimit = Math.max(120, Math.round(truckCapacityLiters * 0.9));
  const totalLiters = candidates.reduce((acc, c) => acc + c.estLiters, 0);
  if (totalLiters <= effectiveLimit) {
    return [candidates];
  }

  // Sort stops by polar angle around depot for spatially compact clusters
  const sorted = [...candidates].sort((a, b) => {
    const angA = Math.atan2(a.bin.lat - depot.lat, a.bin.lng - depot.lng);
    const angB = Math.atan2(b.bin.lat - depot.lat, b.bin.lng - depot.lng);
    return angA - angB;
  });

  const clusters: CandidateStop[][] = [];
  let currentCluster: CandidateStop[] = [];
  let currentLoad = 0;

  for (const item of sorted) {
    const itemLoad = Math.min(item.estLiters, effectiveLimit);
    if (currentCluster.length > 0 && currentLoad + itemLoad > effectiveLimit) {
      clusters.push(currentCluster);
      currentCluster = [item];
      currentLoad = itemLoad;
    } else {
      currentCluster.push(item);
      currentLoad += itemLoad;
    }
  }
  if (currentCluster.length > 0) {
    clusters.push(currentCluster);
  }
  return clusters;
}

/**
 * Offline baseline TSP solver (matches Route.md planRoute directly for unit tests & fallback)
 */
export function solveOfflineTspCluster(
  depot: LatLng,
  stops: CandidateStop[],
  returnToDepot = true,
  roadFactor = DEFAULT_ROAD_FACTOR
): {
  orderedStops: CandidateStop[];
  distanceKm: number;
  nnDistanceKm: number;
  polylineCoords: [number, number][];
} {
  if (stops.length === 0) {
    return { orderedStops: [], distanceKm: 0, nnDistanceKm: 0, polylineCoords: [] };
  }
  const points: LatLng[] = [depot, ...stops.map((s) => ({ lat: s.bin.lat, lng: s.bin.lng }))];
  const matrix = buildHaversineMatrix(points, roadFactor);
  const nnTour = nearestNeighbor(matrix);
  const nnDist = tourLength(nnTour, matrix, returnToDepot);
  const optTour = stops.length >= 3 ? twoOpt(nnTour, matrix, returnToDepot) : nnTour;
  const optDist = tourLength(optTour, matrix, returnToDepot);

  const orderedStops = optTour.slice(1).map((idx) => stops[idx - 1]);
  const polylineCoords: [number, number][] = [
    [depot.lat, depot.lng],
    ...orderedStops.map((s): [number, number] => [s.bin.lat, s.bin.lng]),
  ];
  if (returnToDepot) {
    polylineCoords.push([depot.lat, depot.lng]);
  }

  return {
    orderedStops,
    distanceKm: Number(optDist.toFixed(2)),
    nnDistanceKm: Number(nnDist.toFixed(2)),
    polylineCoords,
  };
}

export interface RoiMetrics {
  fixedBaselineKm: number;
  distanceSavedKm: number;
  timeSavedMin: number;
  fuelSavedThb: number;
  co2SavedKg: number;
}

/**
 * Computes executive ROI savings comparing Smart Route vs Fixed All-Bin Tour
 */
export function calculateRoiComparison(params: {
  depot: LatLng;
  allActiveBins: Bin[];
  selectedCandidates?: CandidateStop[];
  truckCapacityLiters?: number;
  enableCapacitySplit?: boolean;
  smartPlannedKm: number;
  smartStopCount: number;
  avgSpeedKmh?: number;
  serviceMinPerStop?: number;
  costPerKmThb?: number;
  co2KgPerKm?: number;
}): RoiMetrics {
  const speed = params.avgSpeedKmh ?? 25;
  const serviceMin = params.serviceMinPerStop ?? 2.5;
  const costPerKm = params.costPerKmThb ?? 4.5;
  const co2PerKm = params.co2KgPerKm ?? 0.27;
  const cap = params.truckCapacityLiters ?? 2400;
  const split = params.enableCapacitySplit !== false;

  if (params.allActiveBins.length === 0) {
    return { fixedBaselineKm: 0, distanceSavedKm: 0, timeSavedMin: 0, fuelSavedThb: 0, co2SavedKg: 0 };
  }

  // Compute Haversine distance of selected smart clusters to calibrate real-world OSRM street tortuosity (U-turns/one-ways)
  let tortuosityScale = 1.0;
  if (params.selectedCandidates && params.selectedCandidates.length > 0 && params.smartPlannedKm > 0) {
    const smartClusters = partitionStopsByCapacity(params.depot, params.selectedCandidates, cap, split);
    const smartHavKm = smartClusters.reduce(
      (sum, cl) => sum + solveOfflineTspCluster(params.depot, cl, true, DEFAULT_ROAD_FACTOR).distanceKm,
      0
    );
    if (smartHavKm > 0.15) {
      tortuosityScale = Math.max(1.0, Math.min(4.5, params.smartPlannedKm / smartHavKm));
    }
  }

  // Traditional fixed daily schedule visits ALL active bins (assuming ~65% avg load when sizing trips)
  const allAsCandidates: CandidateStop[] = params.allActiveBins.map((b) => ({
    bin: b,
    selectionReason: 'FULL_NOW',
    predictedFillPct: b.fillPct,
    estLiters: Math.round((Math.max(55, b.fillPct) / 100) * b.capacityLiters),
  }));

  const baselineClusters = partitionStopsByCapacity(params.depot, allAsCandidates, cap, split);
  const rawBaselineKm = baselineClusters.reduce(
    (sum, cl) => sum + solveOfflineTspCluster(params.depot, cl, true, DEFAULT_ROAD_FACTOR).distanceKm,
    0
  );

  const calibratedBaselineKm = rawBaselineKm * tortuosityScale;
  const fixedKm = Number(Math.max(params.smartPlannedKm, calibratedBaselineKm).toFixed(2));
  const savedKm = Number(Math.max(0, fixedKm - params.smartPlannedKm).toFixed(2));

  const driveTimeSavedMin = (savedKm / Math.max(5, speed)) * 60;
  const skippedBins = Math.max(0, params.allActiveBins.length - params.smartStopCount);
  const serviceTimeSavedMin = skippedBins * serviceMin;

  return {
    fixedBaselineKm: fixedKm,
    distanceSavedKm: savedKm,
    timeSavedMin: Math.round(driveTimeSavedMin + serviceTimeSavedMin),
    fuelSavedThb: Number((savedKm * costPerKm).toFixed(2)),
    co2SavedKg: Number((savedKm * co2PerKm).toFixed(2)),
  };
}
