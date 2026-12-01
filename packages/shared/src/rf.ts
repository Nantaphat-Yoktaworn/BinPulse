import type { ChirpStackRxInfo, EnvProfile, Gateway, GatewayCoverageRings, LatLng } from './types.js';
import { haversineKm } from './routing.js';

export const PATH_LOSS_EXPONENTS: Record<EnvProfile, number> = {
  open: 2.6,
  campus: 2.9,
  urban: 3.3,
};

// Reference path loss at 1m for 923 MHz: 20*log10(4*pi*1*923e6 / 3e8) = 31.73 dB
export const PL_1M_923MHZ_DB = 31.73;

// Node TX (+14 dBm) + Node Ant (+2 dBi) - Bin Lid Attenuation (-6 dB) - Coax/Arrestor Loss (-0.8 dB) = +9.2 dB + GwGain
export function effectiveSystemOffsetDb(gatewayGainDbi = 5.8, antennaHeightM = 20): number {
  const heightBonusDb = 2.8 * Math.log10(Math.max(3, antennaHeightM) / 10);
  return 9.2 + gatewayGainDbi + heightBonusDb;
}

/**
 * Solves RSSI(d) = Offset - (31.73 + 10 * n * log10(d)) for distance d (meters)
 * Thresholds include 10 dB fade margin over RAK7289V2 SX1303 sensitivity:
 *  - SF7..SF8:   RSSI >= -112 dBm
 *  - SF9..SF10:  RSSI >= -120 dBm
 *  - SF11..SF12: RSSI >= -129 dBm (max reliable link edge)
 */
export function computeGatewayCoverageRings(gw: Pick<Gateway, 'envProfile' | 'txGainDbi' | 'antennaHeightM'>): GatewayCoverageRings {
  const n = PATH_LOSS_EXPONENTS[gw.envProfile] ?? 2.9;
  const offset = effectiveSystemOffsetDb(gw.txGainDbi, gw.antennaHeightM);

  const solveMeters = (targetRssiDbm: number): number => {
    const maxPl = offset - targetRssiDbm;
    const log10d = (maxPl - PL_1M_923MHZ_DB) / (10 * n);
    return Math.round(Math.pow(10, log10d));
  };

  return {
    sf7To8Meters: solveMeters(-112),
    sf9To10Meters: solveMeters(-120),
    sf11To12Meters: solveMeters(-129),
  };
}

export function rssiToSpreadingFactor(rssiDbm: number): number {
  if (rssiDbm >= -107) return 7;
  if (rssiDbm >= -112) return 8;
  if (rssiDbm >= -117) return 9;
  if (rssiDbm >= -121) return 10;
  if (rssiDbm >= -125) return 11;
  return 12;
}

export interface SimulatedLinkResult {
  reachable: boolean;
  rxInfo: ChirpStackRxInfo[];
  bestRssi: number | null;
  bestSnr: number | null;
  assignedSf: number;
}

/**
 * Evaluates RF reception from a bin position against all online gateways in the site.
 */
export function evaluateLoRaLinks(
  binPos: LatLng,
  gateways: Gateway[],
  shadowFadingSigmaDb = 2.0
): SimulatedLinkResult {
  const onlineGateways = gateways.filter((g) => g.isOnline);
  const rxInfo: ChirpStackRxInfo[] = [];

  for (const gw of onlineGateways) {
    const distMeters = Math.max(5, haversineKm(binPos, gw) * 1000);
    const n = PATH_LOSS_EXPONENTS[gw.envProfile] ?? 2.9;
    const offset = effectiveSystemOffsetDb(gw.txGainDbi, gw.antennaHeightM);

    // Box-Muller Gaussian fading if sigma > 0
    let fading = 0;
    if (shadowFadingSigmaDb > 0) {
      const u1 = Math.max(1e-6, Math.random());
      const u2 = Math.random();
      fading = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2) * shadowFadingSigmaDb;
    }

    const pl = PL_1M_923MHZ_DB + 10 * n * Math.log10(distMeters) + fading;
    const rssi = Math.round(offset - pl);

    // Receiver sensitivity cutoff (-131 dBm hard edge in urban/campus noise floor)
    if (rssi >= -130) {
      // SNR ranges roughly from +10.5 dB (strong) down to -18.5 dB (SF12 sensitivity limit)
      const rawSnr = (rssi + 115) * 0.65 + (Math.random() - 0.5) * 1.6;
      const snr = Number(Math.max(-19.5, Math.min(12.0, rawSnr)).toFixed(1));
      rxInfo.push({
        gatewayId: gw.gatewayEui,
        gatewayName: gw.name,
        rssi,
        snr,
        location: { lat: gw.lat, lng: gw.lng },
      });
    }
  }

  rxInfo.sort((a, b) => b.rssi - a.rssi);
  if (rxInfo.length === 0) {
    return {
      reachable: false,
      rxInfo: [],
      bestRssi: null,
      bestSnr: null,
      assignedSf: 12,
    };
  }

  const best = rxInfo[0];
  return {
    reachable: true,
    rxInfo,
    bestRssi: best.rssi,
    bestSnr: best.snr,
    assignedSf: rssiToSpreadingFactor(best.rssi),
  };
}
