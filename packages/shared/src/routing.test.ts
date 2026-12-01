import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  haversineKm,
  buildHaversineMatrix,
  nearestNeighbor,
  twoOpt,
  tourLength,
  selectCandidateStops,
  partitionStopsByCapacity,
  solveOfflineTspCluster,
  encodeBinPayloadBytes,
  decodeBinPayloadBytes,
  bytesToHex,
  hexToBytes,
  distanceMmToFillPct,
  fillPctToDistanceMm,
  computeGatewayCoverageRings,
  evaluateLoRaLinks,
  computeBinForecast,
  type Bin,
  type Gateway,
} from './index.js';

function makeBin(id: string, lat: number, lng: number, fillPct: number, zoneType: Bin['zoneType'] = 'academic'): Bin {
  return {
    id,
    siteId: 'site-1',
    serialNumber: `BP-POD-${id}`,
    devEui: `AC1F09FFFE0000${id.padStart(2, '0')}`,
    joinEui: 'AC1F09FFFEC45200',
    code: `BIN-${id}`,
    nameEn: `Bin ${id}`,
    nameTh: `ถัง ${id}`,
    lat,
    lng,
    zoneType,
    capacityLiters: 240,
    binHeightMm: 980,
    fillPct,
    distanceMm: fillPctToDistanceMm(fillPct, 980),
    tempC: 32.5,
    vbatMv: 3580,
    receivingGatewayIds: [],
    networkStatus: 'online',
    fillRatePctHr: 2.0,
    isActive: true,
  };
}

describe('Route.md Core Test Cases (T1–T10) & WSN Shared Library', () => {
  const depot = { lat: 14.0395, lng: 100.6154 };

  it('T1: All bins < 80% with 0h window returns empty selection (NO_FULL_BINS)', () => {
    const bins = [makeBin('1', 14.04, 100.61, 40), makeBin('2', 14.041, 100.612, 79)];
    const selected = selectCandidateStops(bins, { fullThresholdPct: 80, shiftWindowHours: 0 });
    assert.equal(selected.length, 0);
  });

  it('T2: Single full bin creates 1-stop round-trip depot -> bin -> depot', () => {
    const bin = makeBin('1', 14.045, 100.62, 88);
    const selected = selectCandidateStops([bin], { fullThresholdPct: 80, shiftWindowHours: 0 });
    assert.equal(selected.length, 1);
    const res = solveOfflineTspCluster(depot, selected, true, 1.3);
    const expectedRoundTrip = Number((haversineKm(depot, bin) * 1.3 * 2).toFixed(2));
    assert.equal(res.orderedStops.length, 1);
    assert.equal(res.distanceKm, expectedRoundTrip);
  });

  it('T3 & T4 & T5: 4-corner & crossed tour is uncrossed by 2-opt and distance <= NN', () => {
    // Construct a square around depot where an initial crossed order [0, 1, 3, 2, 4] has crossing diagonals
    const points = [
      { lat: 14.03, lng: 100.60 }, // depot
      { lat: 14.03, lng: 100.61 }, // 1: bottom-right
      { lat: 14.04, lng: 100.61 }, // 2: top-right
      { lat: 14.04, lng: 100.60 }, // 3: top-left
      { lat: 14.035, lng: 100.60 }, // 4: mid-left
    ];
    const m = buildHaversineMatrix(points, 1.3);
    const crossedTour = [0, 1, 3, 2, 4]; // crosses diagonal 1->3 and 2->4
    const crossedLen = tourLength(crossedTour, m, true);
    const uncrossed = twoOpt(crossedTour, m, true);
    const uncrossedLen = tourLength(uncrossed, m, true);
    assert.ok(uncrossedLen < crossedLen, `Expected 2-opt (${uncrossedLen}) < crossed (${crossedLen})`);

    const nnTour = nearestNeighbor(m);
    const nnLen = tourLength(nnTour, m, true);
    const optFromNn = twoOpt(nnTour, m, true);
    const optLen = tourLength(optFromNn, m, true);
    assert.ok(optLen <= nnLen + 1e-9, 'T5: 2-opt distance must always be <= Nearest Neighbor');
  });

  it('T10: haversineKm Bangkok (13.7563, 100.5018) -> Chiang Mai (18.7883, 98.9853) is ~580 km (±5 km)', () => {
    const bkk = { lat: 13.7563, lng: 100.5018 };
    const cnx = { lat: 18.7883, lng: 98.9853 };
    const dist = haversineKm(bkk, cnx);
    assert.ok(Math.abs(dist - 582) <= 5, `Expected ~580±5 km, got ${dist.toFixed(2)} km`);
  });

  it('Predictive Shift-Window includes 68% Canteen bin before lunch rush', () => {
    // 10:00 AM Bangkok time (03:00 UTC) on a Tuesday -> Canteen spikes +13.5% & +15% at 11:00-13:00!
    const tue10amBkk = new Date('2026-12-01T03:00:00Z');
    const canteenBin = makeBin('C1', 14.0398, 100.615, 68, 'canteen');
    canteenBin.fillRatePctHr = 8.0;

    const forecast = computeBinForecast({
      currentFillPct: 68,
      zoneType: 'canteen',
      now: tue10amBkk,
      recentVelocityPctHr: 8.0,
    });
    assert.ok(forecast.predictFillAfterHours(6) >= 85, 'Canteen bin should exceed 85% over 6h lunch shift');

    const selected = selectCandidateStops([canteenBin], {
      fullThresholdPct: 80,
      shiftWindowHours: 6,
      overflowGuardPct: 85,
      now: tue10amBkk,
    });
    assert.equal(selected.length, 1);
    assert.equal(selected[0].selectionReason, 'PREDICTED_OVERFLOW');
  });

  it('CVRP Truck Capacity partitions 6 full 240L bins across two 600L trips', () => {
    const bins = Array.from({ length: 6 }, (_, i) => makeBin(String(i + 1), 14.038 + i * 0.001, 100.614 + i * 0.001, 90));
    const candidates = selectCandidateStops(bins, { fullThresholdPct: 80 });
    // Each bin ~216L, 6 bins = 1296L; truck capacity 600L (90% = 540L -> max 2 bins per trip -> 3 trips)
    const clusters = partitionStopsByCapacity(depot, candidates, 600, true);
    assert.equal(clusters.length, 3);
  });

  it('LoRaWAN 10-byte Binary Codec encodes and decodes losslessly', () => {
    const original = {
      msgType: 1 as const,
      flags: { lowBattery: false, unstableEcho: false, highTemp: true, rapidDrop: false },
      fillPct: 87,
      distanceMm: fillPctToDistanceMm(87, 980),
      tempC: 66.4,
      vbatMv: 3542,
      echoSpreadMm: 14,
    };
    const encoded = encodeBinPayloadBytes(original);
    assert.equal(encoded.byteLength, 10);
    const hex = bytesToHex(encoded);
    assert.equal(hex.length, 20);
    const decoded = decodeBinPayloadBytes(hexToBytes(hex));
    assert.deepEqual(decoded, original);
    assert.equal(distanceMmToFillPct(original.distanceMm, 980), 87);
  });

  it('923 MHz RF Coverage & Multi-Gateway Link Budget detects campus range vs dead zone', () => {
    const gw: Gateway = {
      id: 'gw-1',
      siteId: 'site-1',
      serialNumber: 'BP-GW-0001',
      gatewayEui: 'AC1F09FFFE900001',
      name: 'BU Engineering Roof GW',
      lat: 14.0395,
      lng: 100.6154,
      antennaHeightM: 25,
      txGainDbi: 5.8,
      envProfile: 'campus',
      backhaulType: 'ethernet_poe',
      isOnline: true,
    };
    const rings = computeGatewayCoverageRings(gw);
    assert.ok(rings.sf7To8Meters > 600 && rings.sf11To12Meters > 2000);

    const nearbyLink = evaluateLoRaLinks({ lat: 14.0405, lng: 100.616 }, [gw], 0);
    assert.equal(nearbyLink.reachable, true);
    assert.equal(nearbyLink.assignedSf, 7);

    // 15 km away should be unreachable dead-zone
    const farLink = evaluateLoRaLinks({ lat: 14.18, lng: 100.616 }, [gw], 0);
    assert.equal(farLink.reachable, false);
  });
});
