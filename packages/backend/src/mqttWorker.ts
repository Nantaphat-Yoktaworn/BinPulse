import mqtt, { type MqttClient } from 'mqtt';
import {
  computeBinForecast,
  decodeBinPayloadBytes,
  hexToBytes,
  type AlertItem,
  type AlertSeverity,
  type AlertType,
  type ChirpStackUplinkEvent,
  type LiveMqttPacketView,
  type SimulationState,
  type ZoneType,
} from '@binpulse/shared';
import { pool } from './db.js';
import { broadcastToSite, recordRecentPacket, updateSimState } from './wsHub.js';

const MQTT_URL = process.env.MQTT_URL ?? 'mqtt://localhost:1883';
let mqttClient: MqttClient | null = null;

export function publishSimulatorCommand(cmd: Record<string, unknown>): void {
  if (!mqttClient) return;
  mqttClient.publish('binpulse/sim/command', JSON.stringify(cmd), { qos: 1 });
}

export async function dispatchAlertAndWebhook(params: {
  siteId: string;
  binId?: string | null;
  binCode?: string | null;
  gatewayId?: string | null;
  severity: AlertSeverity;
  alertType: AlertType;
  titleEn: string;
  titleTh: string;
  detail: string;
}): Promise<AlertItem | null> {
  // Deduplicate: skip if an open/acknowledged alert of same type for same bin/gateway already exists
  const existing = await pool.query(
    `SELECT id FROM alerts
     WHERE site_id = $1 AND alert_type = $2
       AND COALESCE(bin_id::text, '') = COALESCE($3::text, '')
       AND COALESCE(gateway_id::text, '') = COALESCE($4::text, '')
       AND status IN ('open', 'acknowledged')
     LIMIT 1`,
    [params.siteId, params.alertType, params.binId ?? null, params.gatewayId ?? null]
  );
  if ((existing.rowCount ?? 0) > 0) {
    return null;
  }

  const siteRes = await pool.query<{ webhook_url: string | null; name_en: string }>(
    `SELECT webhook_url, name_en FROM sites WHERE id = $1`,
    [params.siteId]
  );
  const webhookUrl = siteRes.rows[0]?.webhook_url;
  const siteName = siteRes.rows[0]?.name_en ?? 'BinPulse Site';
  let webhookSent = false;

  if (webhookUrl && webhookUrl.startsWith('http')) {
    try {
      const emoji = params.severity === 'critical' ? '🚨🔥' : '⚠️';
      // Compatible with both Discord Webhooks (`content`) and generic Slack/HTTP webhooks (`text`)
      const message = `${emoji} **[BinPulse ${params.severity.toUpperCase()}]** (${siteName}) — **${params.titleEn}**\n${params.detail}`;
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: message,
          text: message,
          event: params.alertType,
          severity: params.severity,
          site: siteName,
          binCode: params.binCode,
          timestamp: new Date().toISOString(),
        }),
      });
      webhookSent = resp.ok;
    } catch (err) {
      console.warn('[webhook] Failed sending outbound alert webhook:', err);
    }
  }

  const ins = await pool.query(
    `INSERT INTO alerts (site_id, bin_id, gateway_id, severity, alert_type, title_en, title_th, detail, webhook_sent)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING id, site_id, bin_id, gateway_id, severity, alert_type, title_en, title_th, detail, status, webhook_sent, created_at, resolved_at`,
    [
      params.siteId,
      params.binId ?? null,
      params.gatewayId ?? null,
      params.severity,
      params.alertType,
      params.titleEn,
      params.titleTh,
      params.detail,
      webhookSent,
    ]
  );

  const row = ins.rows[0];
  const alertItem: AlertItem = {
    id: row.id,
    siteId: row.site_id,
    binId: row.bin_id,
    binCode: params.binCode ?? null,
    gatewayId: row.gateway_id,
    severity: row.severity,
    alertType: row.alert_type,
    titleEn: row.title_en,
    titleTh: row.title_th,
    detail: row.detail,
    status: row.status,
    webhookSent: row.webhook_sent,
    createdAt: new Date(row.created_at).toISOString(),
    resolvedAt: null,
  };

  broadcastToSite(params.siteId, { type: 'alert:created', data: alertItem });
  return alertItem;
}

async function handleLoRaUplink(event: ChirpStackUplinkEvent): Promise<void> {
  const devEui = event.deviceInfo?.devEui?.toUpperCase();
  if (!devEui || !event.dataHex) return;

  const decoded = decodeBinPayloadBytes(hexToBytes(event.dataHex));

  const binRes = await pool.query<{
    id: string;
    site_id: string;
    code: string;
    name_en: string;
    name_th: string;
    zone_type: ZoneType;
    fill_pct: number;
    fill_rate_pct_hr: number;
    last_telemetry_at: Date | null;
    full_threshold_pct: number;
  }>(
    `SELECT b.id, b.site_id, b.code, b.name_en, b.name_th, b.zone_type, b.fill_pct,
            b.fill_rate_pct_hr, b.last_telemetry_at, s.full_threshold_pct
     FROM bins b
     JOIN sites s ON s.id = b.site_id
     WHERE b.dev_eui = $1 AND b.is_active = TRUE
     LIMIT 1`,
    [devEui]
  );

  if (binRes.rowCount === 0) return;
  const bin = binRes.rows[0];

  const rxSorted = [...(event.rxInfo ?? [])].sort((a, b) => b.rssi - a.rssi);
  const bestRx = rxSorted[0] ?? null;
  const bestRssi = bestRx ? bestRx.rssi : null;
  const bestSnr = bestRx ? bestRx.snr : null;
  const sf = event.txInfo?.spreadingFactor ?? 7;
  const gatewayIds = rxSorted.map((r) => r.gatewayId);
  const gatewayNames = rxSorted.map((r) => r.gatewayName ?? r.gatewayId);

  const uplinkTime = event.time ? new Date(event.time) : new Date();
  let updatedVelocity = bin.fill_rate_pct_hr;
  if (bin.last_telemetry_at && decoded.fillPct >= bin.fill_pct) {
    const dtHours = Math.max(0.05, (uplinkTime.getTime() - new Date(bin.last_telemetry_at).getTime()) / 3600000);
    const observedRate = Math.min(45, (decoded.fillPct - bin.fill_pct) / dtHours);
    updatedVelocity = Number((0.35 * observedRate + 0.65 * bin.fill_rate_pct_hr).toFixed(2));
  }

  const forecast = computeBinForecast({
    currentFillPct: decoded.fillPct,
    zoneType: bin.zone_type,
    now: uplinkTime,
    recentVelocityPctHr: updatedVelocity,
    fullThresholdPct: bin.full_threshold_pct ?? 80,
  });

  const networkStatus =
    bestRssi == null ? 'dead_zone' : bestRssi < -121 ? 'marginal' : 'online';

  await pool.query(
    `UPDATE bins SET
       fill_pct = $1,
       distance_mm = $2,
       temp_c = $3,
       vbat_mv = $4,
       last_rssi = $5,
       last_snr = $6,
       last_sf = $7,
       receiving_gateway_ids = $8,
       network_status = $9,
       fill_rate_pct_hr = $10,
       est_full_at = $11,
       est_overflow_at = $12,
       last_telemetry_at = NOW()
     WHERE id = $13`,
    [
      decoded.fillPct,
      decoded.distanceMm,
      decoded.tempC,
      decoded.vbatMv,
      bestRssi,
      bestSnr,
      sf,
      gatewayIds,
      networkStatus,
      forecast.currentFillRatePctHr,
      forecast.estFullAtIso,
      forecast.estOverflowAtIso,
      bin.id,
    ]
  );

  await pool.query(
    `INSERT INTO sensor_telemetry (
      recorded_at, bin_id, site_id, msg_type, fill_pct, distance_mm, temp_c, vbat_mv,
      echo_spread_mm, rssi, snr, sf, gateway_count, raw_payload_hex
    ) VALUES (NOW(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      bin.id,
      bin.site_id,
      decoded.msgType,
      decoded.fillPct,
      decoded.distanceMm,
      decoded.tempC,
      decoded.vbatMv,
      decoded.echoSpreadMm,
      bestRssi,
      bestSnr,
      sf,
      gatewayIds.length,
      event.dataHex,
    ]
  );

  // Update last_seen_at for receiving gateways
  if (gatewayIds.length > 0) {
    await pool.query(
      `UPDATE gateways SET last_seen_at = NOW() WHERE gateway_eui = ANY($1::text[])`,
      [gatewayIds]
    );
  }

  const pktView: LiveMqttPacketView = {
    id: event.deduplicationId || `${devEui}-${Date.now()}`,
    receivedAt: new Date().toISOString(),
    siteId: bin.site_id,
    binId: bin.id,
    binCode: bin.code,
    devEui,
    dataHex: event.dataHex,
    decoded,
    frequencyMhz: Number(((event.txInfo?.frequency ?? 923200000) / 1e6).toFixed(2)),
    sf,
    bestRssi: bestRssi ?? -135,
    bestSnr: bestSnr ?? -20,
    gatewayCount: gatewayIds.length,
    gatewayNames,
  };

  recordRecentPacket(pktView);

  broadcastToSite(bin.site_id, {
    type: 'bin:telemetry',
    data: {
      binId: bin.id,
      fillPct: decoded.fillPct,
      distanceMm: decoded.distanceMm,
      tempC: decoded.tempC,
      vbatMv: decoded.vbatMv,
      lastRssi: bestRssi,
      lastSnr: bestSnr,
      lastSf: sf,
      receivingGatewayIds: gatewayIds,
      networkStatus,
      fillRatePctHr: forecast.currentFillRatePctHr,
      estFullAt: forecast.estFullAtIso,
      estOverflowAt: forecast.estOverflowAtIso,
      lastTelemetryAt: pktView.receivedAt,
      packet: pktView,
    },
  });

  // Real-time Anomaly & Threshold Alerting
  if (decoded.tempC >= 60 || decoded.msgType === 1 || decoded.flags.highTemp) {
    await dispatchAlertAndWebhook({
      siteId: bin.site_id,
      binId: bin.id,
      binCode: bin.code,
      severity: 'critical',
      alertType: 'FIRE_RISK',
      titleEn: `Thermal Fire Alarm at ${bin.code} (${decoded.tempC}°C)`,
      titleTh: `แจ้งเตือนความร้อนสูงเสี่ยงไฟไหม้ ${bin.code} (${decoded.tempC}°C)`,
      detail: `${bin.name_en} reported internal lid temperature of ${decoded.tempC}°C via LoRaWAN emergency uplink (DevEUI: ${devEui}). Immediate inspection required.`,
    });
  }

  if (decoded.fillPct >= 95) {
    await dispatchAlertAndWebhook({
      siteId: bin.site_id,
      binId: bin.id,
      binCode: bin.code,
      severity: 'warning',
      alertType: 'OVERFLOW',
      titleEn: `Critical Overflow at ${bin.code} (${decoded.fillPct}%)`,
      titleTh: `ถังขยะเต็มวิกฤต ${bin.code} (${decoded.fillPct}%)`,
      detail: `${bin.name_en} has reached ${decoded.fillPct}% capacity (${decoded.distanceMm} mm to lid). Prioritize pickup.`,
    });
  }

  if (decoded.vbatMv <= 3200 || decoded.flags.lowBattery) {
    await dispatchAlertAndWebhook({
      siteId: bin.site_id,
      binId: bin.id,
      binCode: bin.code,
      severity: 'warning',
      alertType: 'LOW_BATTERY',
      titleEn: `Low Sensor Battery on ${bin.code} (${(decoded.vbatMv / 1000).toFixed(2)}V)`,
      titleTh: `แบตเตอรี่เซนเซอร์ต่ำ ${bin.code} (${(decoded.vbatMv / 1000).toFixed(2)}V)`,
      detail: `ER26500 battery voltage dropped to ${decoded.vbatMv} mV on ${bin.name_en} (${devEui}). Schedule replacement.`,
    });
  }
}

export function startMqttWorker(): MqttClient {
  const client = mqtt.connect(MQTT_URL, {
    clientId: `binpulse-cloud-worker-${Math.random().toString(16).slice(2, 8)}`,
    reconnectPeriod: 2000,
  });
  mqttClient = client;

  client.on('connect', () => {
    console.log(`[mqtt] Connected to broker at ${MQTT_URL}`);
    client.subscribe('application/+/device/+/event/up', { qos: 1 });
    client.subscribe('binpulse/sim/status', { qos: 0 });
    client.subscribe('binpulse/sim/deadzone', { qos: 0 });
  });

  client.on('message', (topic, message) => {
    try {
      const payloadStr = message.toString('utf8');
      if (topic === 'binpulse/sim/status') {
        const status = JSON.parse(payloadStr) as Partial<SimulationState>;
        updateSimState(status);
        return;
      }
      if (topic === 'binpulse/sim/deadzone') {
        const info = JSON.parse(payloadStr) as { binId: string; siteId: string; code: string; nameEn: string; devEui: string };
        pool
          .query(
            `UPDATE bins SET network_status = 'dead_zone', last_rssi = NULL, last_snr = NULL, receiving_gateway_ids = '{}' WHERE id = $1`,
            [info.binId]
          )
          .then(() => {
            broadcastToSite(info.siteId, {
              type: 'bin:deadzone',
              data: { binId: info.binId, networkStatus: 'dead_zone' },
            });
            return dispatchAlertAndWebhook({
              siteId: info.siteId,
              binId: info.binId,
              binCode: info.code,
              severity: 'warning',
              alertType: 'DEAD_ZONE',
              titleEn: `RF Dead Zone: ${info.code} Out of Gateway Coverage`,
              titleTh: `จุดอับสัญญาณ LoRaWAN: ${info.code} อยู่นอกรัศมีเกตเวย์`,
              detail: `No active LoRaWAN Gateway could demodulate uplinks from ${info.nameEn} (${info.devEui}, RSSI < -130 dBm). Add a gateway nearby or check gateway power.`,
            });
          })
          .catch((e) => console.error('[mqtt] deadzone update error:', e));
        return;
      }

      if (topic.startsWith('application/') && topic.endsWith('/event/up')) {
        const event = JSON.parse(payloadStr) as ChirpStackUplinkEvent;
        handleLoRaUplink(event).catch((err) => console.error('[mqtt] Uplink handling error:', err));
      }
    } catch (err) {
      console.error('[mqtt] Failed parsing MQTT message:', err);
    }
  });

  client.on('error', (err) => {
    console.warn('[mqtt] Broker error:', err.message);
  });

  return client;
}
