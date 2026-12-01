import type { ZoneType } from './types.js';

/**
 * Empirical hourly fill-rate curves (% per hour, index 0..23 local time UTC+7)
 * for each campus / municipal zone type on weekdays vs weekends.
 */
const WEEKDAY_HOURLY_RATES: Record<ZoneType, number[]> = {
  // Canteen: quiet night, breakfast spike 07-09, huge lunch rush 11-13, afternoon snacks, dinner 17-19
  canteen: [0.1, 0.0, 0.0, 0.0, 0.1, 0.5, 2.5, 6.5, 5.5, 3.0, 4.5, 13.5, 15.0, 8.5, 3.5, 2.8, 4.5, 8.0, 6.5, 2.0, 0.8, 0.3, 0.1, 0.1],
  // Academic / Faculty buildings: active 08:30 - 17:00 Mon-Fri
  academic: [0.0, 0.0, 0.0, 0.0, 0.0, 0.1, 0.4, 1.5, 3.8, 4.5, 4.8, 3.5, 3.2, 4.6, 4.4, 3.8, 2.8, 1.4, 0.6, 0.2, 0.1, 0.0, 0.0, 0.0],
  // Dormitory: morning routine + evening/late-night student activity
  dorm: [1.4, 0.6, 0.2, 0.1, 0.1, 0.3, 1.8, 3.5, 3.0, 1.5, 1.2, 1.6, 2.0, 1.5, 1.6, 2.0, 3.2, 4.8, 6.2, 6.8, 5.8, 4.5, 3.0, 2.0],
  // Fresh Market / Night Market: early morning + evening surges
  market: [0.4, 0.2, 0.2, 0.5, 2.5, 7.5, 10.5, 8.5, 5.0, 3.0, 2.8, 3.5, 3.5, 2.8, 3.2, 5.5, 9.5, 12.0, 10.5, 6.0, 2.5, 1.0, 0.5, 0.4],
  // Residential neighborhood: steady morning & dinner disposal
  residential: [0.1, 0.0, 0.0, 0.0, 0.1, 0.8, 3.2, 4.2, 2.5, 1.2, 1.0, 1.4, 1.6, 1.2, 1.2, 1.6, 2.8, 4.5, 5.0, 3.5, 2.0, 0.8, 0.3, 0.1],
  // Park / Walkway: morning joggers + late afternoon chill
  park: [0.0, 0.0, 0.0, 0.0, 0.1, 1.2, 3.0, 2.8, 1.5, 1.0, 1.0, 1.2, 1.2, 1.0, 1.2, 2.2, 4.2, 5.5, 4.2, 2.0, 0.8, 0.2, 0.0, 0.0],
};

const WEEKEND_SCALE: Record<ZoneType, number> = {
  canteen: 0.45,     // University canteens much quieter on weekends
  academic: 0.12,    // Almost zero classes on weekends!
  dorm: 1.25,        // Students stay in dorms on weekends
  market: 1.30,      // Markets busier on weekends
  residential: 1.20, // Families at home
  park: 1.45,        // Parks busiest on weekends
};

export function getProfileHourlyRate(zoneType: ZoneType, dateUtc: Date): number {
  // Convert to Asia/Bangkok local hour & day-of-week (UTC+7)
  const bkkMs = dateUtc.getTime() + 7 * 3600 * 1000;
  const bkk = new Date(bkkMs);
  const hour = bkk.getUTCHours();
  const day = bkk.getUTCDay(); // 0=Sun, 6=Sat
  const isWeekend = day === 0 || day === 6;

  const curve = WEEKDAY_HOURLY_RATES[zoneType] ?? WEEKDAY_HOURLY_RATES.residential;
  const baseRate = curve[hour] ?? 1.5;
  return Number((baseRate * (isWeekend ? WEEKEND_SCALE[zoneType] : 1.0)).toFixed(2));
}

export interface ForecastOutput {
  currentFillRatePctHr: number;
  estFullAtIso: string | null;
  estOverflowAtIso: string | null;
  predictFillAfterHours: (hoursAhead: number) => number;
}

/**
 * Hybrid Diurnal + EWMA Time-to-Full Forecaster (Spec 03 Section 1.2)
 * Blends observed short-term slope (recentVelocityPctHr) with hourly/day-of-week profile.
 */
export function computeBinForecast(params: {
  currentFillPct: number;
  zoneType: ZoneType;
  now?: Date;
  recentVelocityPctHr?: number | null;
  fullThresholdPct?: number;
}): ForecastOutput {
  const now = params.now ?? new Date();
  const fullThreshold = params.fullThresholdPct ?? 80;
  const profileNow = getProfileHourlyRate(params.zoneType, now);
  const recentVel =
    params.recentVelocityPctHr != null && Number.isFinite(params.recentVelocityPctHr) && params.recentVelocityPctHr >= 0
      ? params.recentVelocityPctHr
      : profileNow;

  const currentBlended = Number((0.45 * recentVel + 0.55 * profileNow).toFixed(2));

  // Precompute hourly curve out to 168 hours (7 days)
  const MAX_HOURS = 168;
  const hourlyTrajectory: number[] = [Math.max(0, Math.min(100, params.currentFillPct))];
  let estFullAtIso: string | null = params.currentFillPct >= fullThreshold ? now.toISOString() : null;
  let estOverflowAtIso: string | null = params.currentFillPct >= 100 ? now.toISOString() : null;

  for (let k = 0; k < MAX_HOURS; k++) {
    const stepTime = new Date(now.getTime() + k * 3600 * 1000);
    const profRate = getProfileHourlyRate(params.zoneType, stepTime);
    const weight = 0.45 * Math.pow(0.8, k);
    const stepRate = Math.max(0.05, weight * recentVel + (1 - weight) * profRate);

    const prevFill = hourlyTrajectory[k];
    const nextFill = Math.min(100, prevFill + stepRate);
    hourlyTrajectory.push(nextFill);

    if (!estFullAtIso && nextFill >= fullThreshold) {
      const frac = stepRate > 0 ? (fullThreshold - prevFill) / stepRate : 0;
      estFullAtIso = new Date(stepTime.getTime() + Math.max(0, frac) * 3600 * 1000).toISOString();
    }
    if (!estOverflowAtIso && nextFill >= 100) {
      const frac = stepRate > 0 ? (100 - prevFill) / stepRate : 0;
      estOverflowAtIso = new Date(stepTime.getTime() + Math.max(0, frac) * 3600 * 1000).toISOString();
    }
  }

  const predictFillAfterHours = (hoursAhead: number): number => {
    if (hoursAhead <= 0) return Math.round(hourlyTrajectory[0]);
    if (hoursAhead >= MAX_HOURS) return Math.round(hourlyTrajectory[MAX_HOURS]);
    const idx = Math.floor(hoursAhead);
    const rem = hoursAhead - idx;
    const interpolated = hourlyTrajectory[idx] + rem * (hourlyTrajectory[idx + 1] - hourlyTrajectory[idx]);
    return Math.min(100, Math.round(interpolated));
  };

  return {
    currentFillRatePctHr: currentBlended,
    estFullAtIso,
    estOverflowAtIso,
    predictFillAfterHours,
  };
}
