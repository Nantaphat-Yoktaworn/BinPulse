import mqtt from 'mqtt';
import pg from 'pg';
import {
  AS923_THAILAND_CHANNELS_HZ,
  bytesToBase64,
  bytesToHex,
  encodeBinPayloadBytes,
  evaluateLoRaLinks,
  fillPctToDistanceMm,
  getProfileHourlyRate,
  type ChirpStackUplinkEvent,
  type EnvProfile,
  type Gateway,
  type LoRaMsgType,
  type SimulationState,
  type ZoneType,
} from '@binpulse/shared';

const { Pool } = pg;
const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://binpulse:binpulse_secret@localhost:5432/binpulse';
const MQTT_URL = process.env.MQTT_URL ?? 'mqtt://localhost:1883';

const pool = new Pool({ connectionString: DATABASE_URL, max: 5 });

interface SimNode {
  id: string;
  siteId: string;
  code: string;
  nameEn: string;
  devEui: string;
  lat: number;
  lng: number;
  zoneType: ZoneType;
  binHeightMm: number;
  fillFloat: number;
  tempC: number;
  vbatMv: number;
  fCnt: number;
  missedDeadZoneCount: number;
}

const nodesById = new Map<string, SimNode>();
const gatewaysBySite = new Map<string, Gateway[]>();

const simState: SimulationState = {
  running: true,
  speedMultiplier: 1,
  virtualTimeIso: new Date().toISOString(),
  totalPacketsPublished: 0,
  activeLunchRushUntilIso: null,
};

let virtualClockMs = Date.now();
let roundRobinCursor = 0;

async function waitForDbAndSeed(): Promise<void> {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await pool.query(`SELECT COUNT(*)::int AS cnt FROM bins`);
      if ((r.rows[0]?.cnt ?? 0) > 0) return;
    } catch {
      // Wait for backend migration & seed
    }
    console.log('[sim] Waiting for backend schema & initial seed...');
    await new Promise((res) => setTimeout(res, 2000));
  }
}

async function syncTopologyFromDb(forceResetValues = false): Promise<void> {
  const [gwRes, binRes] = await Promise.all([
    pool.query(`SELECT * FROM gateways`),
    pool.query(`SELECT * FROM bins WHERE is_active = TRUE ORDER BY created_at ASC`),
  ]);

  gatewaysBySite.clear();
  for (const r of gwRes.rows) {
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
      envProfile: r.env_profile as EnvProfile,
      backhaulType: r.backhaul_type,
      isOnline: Boolean(r.is_online),
    };
    const arr = gatewaysBySite.get(gw.siteId) ?? [];
    arr.push(gw);
    gatewaysBySite.set(gw.siteId, arr);
  }

  const seenIds = new Set<string>();
  for (const b of binRes.rows) {
    seenIds.add(b.id);
    const existing = nodesById.get(b.id);
    if (!existing || forceResetValues) {
      nodesById.set(b.id, {
        id: b.id,
        siteId: b.site_id,
        code: b.code,
        nameEn: b.name_en,
        devEui: b.dev_eui,
        lat: Number(b.lat),
        lng: Number(b.lng),
        zoneType: b.zone_type as ZoneType,
        binHeightMm: Number(b.bin_height_mm),
        fillFloat: Number(b.fill_pct),
        tempC: Number(b.temp_c ?? 31.5),
        vbatMv: Number(b.vbat_mv ?? 3590),
        fCnt: existing?.fCnt ?? Math.floor(10 + Math.random() * 200),
        missedDeadZoneCount: 0,
      });
    } else {
      existing.lat = Number(b.lat);
      existing.lng = Number(b.lng);
      existing.zoneType = b.zone_type as ZoneType;
      existing.binHeightMm = Number(b.bin_height_mm);
    }
  }

  for (const id of Array.from(nodesById.keys())) {
    if (!seenIds.has(id)) nodesById.delete(id);
  }
  console.log(`[sim] Synced ${nodesById.size} active virtual RAK3172 nodes across ${gatewaysBySite.size} sites.`);
}

function ambientTempForDate(d: Date): number {
  const bkkHour = (d.getUTCHours() + 7) % 24;
  // Smooth sinusoidal Thai daily cycle: ~27.5°C at 05:00 -> ~36.5°C at 14:30
  const rad = ((bkkHour - 5) / 24) * 2 * Math.PI;
  return Number((31.5 - 4.0 * Math.cos(rad) + (Math.random() - 0.5) * 1.2).toFixed(1));
}

function emitNodeUplink(
  mqttClient: mqtt.MqttClient,
  node: SimNode,
  msgType: LoRaMsgType = 0
): void {
  const siteGateways = gatewaysBySite.get(node.siteId) ?? [];
  const link = evaluateLoRaLinks({ lat: node.lat, lng: node.lng }, siteGateways, 1.8);

  node.fCnt += 1;

  if (!link.reachable) {
    node.missedDeadZoneCount += 1;
    if (node.missedDeadZoneCount >= 1) {
      mqttClient.publish(
        'binpulse/sim/deadzone',
        JSON.stringify({
          binId: node.id,
          siteId: node.siteId,
          code: node.code,
          nameEn: node.nameEn,
          devEui: node.devEui,
        })
      );
    }
    return;
  }

  node.missedDeadZoneCount = 0;
  const fillPct = Math.max(0, Math.min(100, Math.round(node.fillFloat)));
  const distanceMm = fillPctToDistanceMm(fillPct, node.binHeightMm);
  const echoSpreadMm = Math.floor(4 + Math.random() * 14);

  const bytes = encodeBinPayloadBytes({
    msgType,
    flags: {
      lowBattery: node.vbatMv <= 3200,
      unstableEcho: echoSpreadMm > 180,
      highTemp: node.tempC >= 60,
      rapidDrop: msgType === 3,
    },
    fillPct,
    distanceMm,
    tempC: node.tempC,
    vbatMv: node.vbatMv,
    echoSpreadMm,
  });

  const dataHex = bytesToHex(bytes);
  const dataBase64 = bytesToBase64(bytes);
  const freq =
    AS923_THAILAND_CHANNELS_HZ[node.fCnt % AS923_THAILAND_CHANNELS_HZ.length];

  const event: ChirpStackUplinkEvent = {
    deduplicationId: `${node.devEui}-${node.fCnt}-${Date.now()}`,
    time: new Date(virtualClockMs).toISOString(),
    deviceInfo: {
      siteId: node.siteId,
      devEui: node.devEui,
      deviceName: node.code,
    },
    fPort: 10,
    fCnt: node.fCnt,
    dataHex,
    dataBase64,
    txInfo: {
      frequency: freq,
      spreadingFactor: link.assignedSf,
      bandwidth: 125000,
    },
    rxInfo: link.rxInfo,
  };

  mqttClient.publish(
    `application/${node.siteId}/device/${node.devEui}/event/up`,
    JSON.stringify(event),
    { qos: 1 }
  );
  simState.totalPacketsPublished += 1;
}

function publishStatus(mqttClient: mqtt.MqttClient): void {
  simState.virtualTimeIso = new Date(virtualClockMs).toISOString();
  mqttClient.publish('binpulse/sim/status', JSON.stringify(simState));
}

async function main(): Promise<void> {
  await waitForDbAndSeed();
  await syncTopologyFromDb();

  const client = mqtt.connect(MQTT_URL, {
    clientId: `binpulse-wsn-simulator-${Math.random().toString(16).slice(2, 8)}`,
    reconnectPeriod: 2000,
  });

  client.on('connect', () => {
    console.log(`[sim] Connected to Mosquitto MQTT at ${MQTT_URL}`);
    client.subscribe('binpulse/sim/command', { qos: 1 });
    publishStatus(client);
  });

  client.on('message', async (topic, raw) => {
    if (topic !== 'binpulse/sim/command') return;
    try {
      const cmd = JSON.parse(raw.toString('utf8')) as {
        action?: string;
        speedMultiplier?: 1 | 60 | 360;
        hours?: number;
        siteId?: string;
        binId?: string;
      };

      if (cmd.action === 'reload_topology') {
        await syncTopologyFromDb(false);
        // Immediately transmit once for any newly added nodes
        for (const n of nodesById.values()) {
          if (n.fCnt <= 215 && Math.random() < 0.25) emitNodeUplink(client, n, 0);
        }
        return;
      }

      if (cmd.action === 'reset_bin' && cmd.binId) {
        const node = nodesById.get(cmd.binId);
        if (node) {
          node.fillFloat = 0;
          if (node.tempC >= 55) node.tempC = ambientTempForDate(new Date(virtualClockMs));
        }
        return;
      }

      if (cmd.action === 'reset_site_bins') {
        await syncTopologyFromDb(true);
        publishStatus(client);
        return;
      }

      if (cmd.action === 'set_speed' && cmd.speedMultiplier) {
        simState.speedMultiplier = cmd.speedMultiplier;
        simState.running = true;
        publishStatus(client);
        return;
      }

      if (cmd.action === 'toggle_pause') {
        simState.running = !simState.running;
        publishStatus(client);
        return;
      }

      if (cmd.action === 'time_jump') {
        const jumpHours = Math.max(1, Math.min(24, Number(cmd.hours ?? 4)));
        const targetNodes = Array.from(nodesById.values()).filter(
          (n) => !cmd.siteId || n.siteId === cmd.siteId
        );
        for (let h = 0; h < jumpHours; h++) {
          const stepDate = new Date(virtualClockMs + h * 3600000);
          for (const n of targetNodes) {
            const rate = getProfileHourlyRate(n.zoneType, stepDate);
            const jitter = 0.75 + Math.random() * 0.5;
            n.fillFloat = Math.min(100, n.fillFloat + rate * jitter);
            if (n.tempC < 58) n.tempC = ambientTempForDate(stepDate);
          }
        }
        virtualClockMs += jumpHours * 3600000;
        // Stagger uplinks across jumped nodes so dashboard updates smoothly
        targetNodes.forEach((n, idx) => {
          setTimeout(() => emitNodeUplink(client, n, n.fillFloat >= 95 ? 2 : 0), idx * 35);
        });
        publishStatus(client);
        return;
      }

      if (cmd.action === 'lunch_rush') {
        const targetNodes = Array.from(nodesById.values()).filter(
          (n) =>
            (!cmd.siteId || n.siteId === cmd.siteId) &&
            (n.zoneType === 'canteen' || n.zoneType === 'market' || n.zoneType === 'dorm')
        );
        simState.activeLunchRushUntilIso = new Date(Date.now() + 20000).toISOString();
        targetNodes.forEach((n, idx) => {
          const surge = n.zoneType === 'canteen' ? 24 + Math.random() * 18 : 14 + Math.random() * 12;
          n.fillFloat = Math.min(100, n.fillFloat + surge);
          setTimeout(() => emitNodeUplink(client, n, n.fillFloat >= 95 ? 2 : 0), idx * 60);
        });
        publishStatus(client);
        return;
      }

      if (cmd.action === 'inject_fire') {
        const candidates = Array.from(nodesById.values()).filter(
          (n) => (!cmd.siteId || n.siteId === cmd.siteId) && (!cmd.binId || n.id === cmd.binId)
        );
        if (candidates.length > 0) {
          const victim = cmd.binId
            ? candidates[0]
            : candidates[Math.floor(Math.random() * candidates.length)];
          victim.tempC = Number((66.5 + Math.random() * 7.5).toFixed(1));
          emitNodeUplink(client, victim, 1);
          publishStatus(client);
        }
        return;
      }

      if (cmd.action === 'inject_low_battery') {
        const candidates = Array.from(nodesById.values()).filter(
          (n) => (!cmd.siteId || n.siteId === cmd.siteId) && (!cmd.binId || n.id === cmd.binId)
        );
        if (candidates.length > 0) {
          const victim = cmd.binId
            ? candidates[0]
            : candidates[Math.floor(Math.random() * candidates.length)];
          victim.vbatMv = 3115;
          emitNodeUplink(client, victim, 0);
          publishStatus(client);
        }
      }
    } catch (err) {
      console.error('[sim] Command handler error:', err);
    }
  });

  // Periodic background WSN tick every 3.5s
  const TICK_MS = 3500;
  setInterval(() => {
    if (!simState.running) return;
    const allNodes = Array.from(nodesById.values());
    if (allNodes.length === 0) return;

    const advanceMs = TICK_MS * simState.speedMultiplier;
    virtualClockMs += advanceMs;
    const virtDate = new Date(virtualClockMs);
    const dtHours = advanceMs / 3600000;

    // Advance physical fill on all virtual bins smoothly
    for (const n of allNodes) {
      const rate = getProfileHourlyRate(n.zoneType, virtDate);
      const bagNoise = Math.random() < 0.08 * Math.min(10, simState.speedMultiplier) ? Math.random() * 1.8 : 0;
      n.fillFloat = Math.min(100, n.fillFloat + rate * dtHours + bagNoise * dtHours * 4);
      if (n.tempC < 58) {
        n.tempC = ambientTempForDate(virtDate);
      }
    }

    // Transmit a rotating slice of nodes per tick (simulates unsynchronized LoRaWAN ALOHA heartbeats)
    const batchSize = simState.speedMultiplier >= 360 ? 8 : simState.speedMultiplier >= 60 ? 5 : 2;
    for (let k = 0; k < Math.min(batchSize, allNodes.length); k++) {
      const node = allNodes[roundRobinCursor % allNodes.length];
      roundRobinCursor = (roundRobinCursor + 1) % allNodes.length;
      emitNodeUplink(client, node, node.tempC >= 60 ? 1 : node.fillFloat >= 95 ? 2 : 0);
    }

    publishStatus(client);
  }, TICK_MS);

  // Periodic safety re-sync every 60s
  setInterval(() => {
    syncTopologyFromDb(false).catch(() => {});
  }, 60000);
}

main().catch((err) => {
  console.error('[sim] Fatal error:', err);
  process.exit(1);
});
