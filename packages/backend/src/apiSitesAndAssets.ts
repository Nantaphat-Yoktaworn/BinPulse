import type { FastifyInstance } from 'fastify';
import {
  computeBinForecast,
  DEFAULT_AS923_JOIN_EUI,
  evaluateLoRaLinks,
  fillPctToDistanceMm,
  generateLoRaAppKey,
  generateRakDevEui,
  generateRakGatewayEui,
  type BackhaulType,
  type EnvProfile,
  type ZoneType,
} from '@binpulse/shared';
import { pool } from './db.js';
import { assertSiteAccess, extractBearerUser, requireRoles } from './auth.js';
import {
  loadHydratedRoutePlan,
  mapAlertRow,
  mapBinRow,
  mapGatewayRow,
  mapInventoryRow,
  mapSiteRow,
  mapTruckRow,
} from './mappers.js';
import {
  broadcastToSite,
  getLiveTruckPositionsForSite,
  getRecentPacketsForSite,
  removeLiveTruckPosition,
} from './wsHub.js';
import { reconcileActiveRouteAfterAssetChange } from './apiRoutingAndSim.js';
import {
  isValidLatLng,
  postSafeExternalWebhook,
  validateWebhookUrlFormat,
} from './webhookSecurity.js';

/**
 * Re-evaluates RF link connectivity for all active bins in a site whenever gateways are added, edited, toggled, or deleted.
 */
export async function refreshSiteRfLinks(siteId: string): Promise<void> {
  const gwRes = await pool.query(`SELECT * FROM gateways WHERE site_id = $1`, [siteId]);
  const gateways = gwRes.rows.map(mapGatewayRow);
  const binRes = await pool.query(`SELECT id, lat, lng FROM bins WHERE site_id = $1 AND is_active = TRUE`, [siteId]);

  for (const b of binRes.rows) {
    const link = evaluateLoRaLinks({ lat: Number(b.lat), lng: Number(b.lng) }, gateways, 1.0);
    const netStatus = !link.reachable
      ? 'dead_zone'
      : (link.bestRssi ?? -125) < -121
      ? 'marginal'
      : 'online';
    await pool.query(
      `UPDATE bins SET
         last_rssi = $1,
         last_snr = $2,
         last_sf = $3,
         receiving_gateway_ids = $4,
         network_status = $5
       WHERE id = $6`,
      [
        link.bestRssi,
        link.bestSnr,
        link.assignedSf,
        link.rxInfo.map((r) => r.gatewayId),
        netStatus,
        b.id,
      ]
    );
  }
}

export async function registerSitesAndAssetsRoutes(app: FastifyInstance): Promise<void> {
  // List accessible sites
  app.get('/api/sites', async (req, reply) => {
    const user = extractBearerUser(req, reply);
    if (!user) return;

    const res =
      user.role === 'SUPER_ADMIN'
        ? await pool.query(`SELECT * FROM sites ORDER BY created_at ASC`)
        : user.assignedSiteIds.length > 0
        ? await pool.query(`SELECT * FROM sites WHERE id = ANY($1::uuid[]) ORDER BY created_at ASC`, [
            user.assignedSiteIds,
          ])
        : { rows: [] };

    return { sites: res.rows.map(mapSiteRow) };
  });

  // SUPER_ADMIN: Create a brand-new tenant Site (+ default truck + unassigned starter inventory)
  app.post('/api/sites', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN']);
    if (!actor) return;

    const body = (req.body ?? {}) as {
      slug?: string;
      nameEn?: string;
      nameTh?: string;
      centerLat?: number;
      centerLng?: number;
      defaultZoom?: number;
      depotLat?: number;
      depotLng?: number;
      depotNameEn?: string;
      depotNameTh?: string;
      defaultEnvProfile?: EnvProfile;
    };

    const nameEn = (body.nameEn ?? '').trim();
    const nameTh = (body.nameTh ?? nameEn).trim();
    const centerLat = Number(body.centerLat ?? 13.7563);
    const centerLng = Number(body.centerLng ?? 100.5018);
    if (!nameEn || !isValidLatLng(centerLat, centerLng)) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Site name and valid coordinates required' });
    }

    const baseSlug =
      (body.slug ?? nameEn)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '') || `site-${Date.now()}`;

    const envProfile: EnvProfile = body.defaultEnvProfile ?? 'campus';
    const depotLat = Number(body.depotLat ?? centerLat);
    const depotLng = Number(body.depotLng ?? centerLng);
    if (!isValidLatLng(depotLat, depotLng)) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Valid depot coordinates required' });
    }

    const ins = await pool.query(
      `INSERT INTO sites (
        slug, name_en, name_th, center_lat, center_lng, default_zoom,
        depot_lat, depot_lng, depot_name_en, depot_name_th, default_env_profile
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [
        `${baseSlug}-${Math.floor(100 + Math.random() * 900)}`,
        nameEn,
        nameTh,
        centerLat,
        centerLng,
        body.defaultZoom ?? 15,
        depotLat,
        depotLng,
        body.depotNameEn || `${nameEn} Depot`,
        body.depotNameTh || `จุดจอดรถ ${nameTh}`,
        envProfile,
      ]
    );
    const site = mapSiteRow(ins.rows[0]);

    // Seed 1 default truck + 5 unassigned sensor pods + 2 unassigned gateways for immediate onboarding
    await pool.query(
      `INSERT INTO trucks (site_id, name, license_plate, capacity_liters, cost_per_km_thb, co2_kg_per_km, avg_speed_kmh, last_lat, last_lng)
       VALUES ($1,$2,'NEW-01',2000,3.8,0.25,24,$3,$4)`,
      [site.id, `${nameEn} Truck #1`, depotLat, depotLng]
    );

    const shortTag = baseSlug.slice(0, 4).toUpperCase();
    for (let i = 1; i <= 5; i++) {
      const sn = `BP-POD-${shortTag}${String(Date.now() % 1000)}${i}`;
      await pool.query(
        `INSERT INTO hardware_inventory (site_id, device_type, serial_number, eui, join_eui, app_key, model, status)
         VALUES ($1,'sensor_pod',$2,$3,$4,$5,'BinPulse Pod v1 (RAK3172 + A02YYUW)','unassigned')`,
        [site.id, sn, generateRakDevEui('09'), DEFAULT_AS923_JOIN_EUI, generateLoRaAppKey()]
      );
    }
    for (let i = 1; i <= 2; i++) {
      const sn = `BP-GW-${shortTag}${String(Date.now() % 1000)}${i}`;
      await pool.query(
        `INSERT INTO hardware_inventory (site_id, device_type, serial_number, eui, model, status)
         VALUES ($1,'gateway',$2,$3,'RAK7289V2 WisGate Edge Pro','unassigned')`,
        [site.id, sn, generateRakGatewayEui()]
      );
    }

    return reply.code(201).send({ site });
  });

  // Update Site Settings (SUPER_ADMIN or SITE_ADMIN only — SITE_OPERATOR forbidden)
  app.patch('/api/sites/:siteId', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN']);
    if (!actor) return;
    const { siteId } = req.params as { siteId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const body = (req.body ?? {}) as Partial<{
      nameEn: string;
      nameTh: string;
      depotLat: number;
      depotLng: number;
      depotNameEn: string;
      depotNameTh: string;
      fullThresholdPct: number;
      overflowGuardPct: number;
      allowDriverSelfDispatch: boolean;
      webhookUrl: string | null;
    }>;

    if (body.depotLat != null || body.depotLng != null) {
      if (!isValidLatLng(body.depotLat, body.depotLng)) {
        return reply.code(400).send({ error: 'INVALID_COORDS', message: 'Valid depot latitude and longitude required' });
      }
    }

    let normalizedWebhook: string | null = null;
    const hasWebhookField = 'webhookUrl' in body;
    if (hasWebhookField && body.webhookUrl && body.webhookUrl.trim()) {
      const check = validateWebhookUrlFormat(body.webhookUrl);
      if (!check.ok || !check.normalizedUrl) {
        return reply.code(400).send({
          error: 'INVALID_WEBHOOK_URL',
          message: check.reason ?? 'Invalid external HTTPS webhook URL',
        });
      }
      normalizedWebhook = check.normalizedUrl;
    }

    const clampedThreshold =
      body.fullThresholdPct != null && Number.isFinite(Number(body.fullThresholdPct))
        ? Math.max(20, Math.min(100, Math.round(Number(body.fullThresholdPct))))
        : null;
    const clampedGuard =
      body.overflowGuardPct != null && Number.isFinite(Number(body.overflowGuardPct))
        ? Math.max(20, Math.min(100, Math.round(Number(body.overflowGuardPct))))
        : null;

    const upd = await pool.query(
      `UPDATE sites SET
         name_en = COALESCE($1, name_en),
         name_th = COALESCE($2, name_th),
         depot_lat = COALESCE($3, depot_lat),
         depot_lng = COALESCE($4, depot_lng),
         depot_name_en = COALESCE($5, depot_name_en),
         depot_name_th = COALESCE($6, depot_name_th),
         full_threshold_pct = COALESCE($7, full_threshold_pct),
         overflow_guard_pct = COALESCE($8, overflow_guard_pct),
         allow_driver_self_dispatch = COALESCE($9, allow_driver_self_dispatch),
         webhook_url = CASE WHEN $10::boolean THEN $11 ELSE webhook_url END
       WHERE id = $12 RETURNING *`,
      [
        body.nameEn?.trim() || null,
        body.nameTh?.trim() || null,
        body.depotLat ?? null,
        body.depotLng ?? null,
        body.depotNameEn?.trim() || null,
        body.depotNameTh?.trim() || null,
        clampedThreshold,
        clampedGuard,
        body.allowDriverSelfDispatch ?? null,
        hasWebhookField,
        normalizedWebhook,
        siteId,
      ]
    );
    if (upd.rowCount === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    const site = mapSiteRow(upd.rows[0]);
    broadcastToSite(siteId, { type: 'site:updated', data: site });
    return { site };
  });

  // Test Outbound Discord / Slack / HTTPS Webhook (SSRF-hardened)
  app.post('/api/sites/:siteId/test-webhook', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN']);
    if (!actor) return;
    const { siteId } = req.params as { siteId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const body = (req.body ?? {}) as { webhookUrl?: string };
    const siteRes = await pool.query(`SELECT name_en, webhook_url FROM sites WHERE id = $1`, [siteId]);
    if (siteRes.rowCount === 0) return reply.code(404).send({ error: 'SITE_NOT_FOUND' });

    const targetUrl = (body.webhookUrl ?? siteRes.rows[0].webhook_url ?? '').trim();
    if (!targetUrl) {
      return reply.code(400).send({ error: 'NO_WEBHOOK_URL', message: 'Please configure an https:// webhook URL first' });
    }

    const check = validateWebhookUrlFormat(targetUrl);
    if (!check.ok || !check.normalizedUrl) {
      return reply.code(400).send({
        error: 'INVALID_WEBHOOK_URL',
        message: check.reason ?? 'Invalid external HTTPS webhook URL',
      });
    }

    const msg = `✅ **[BinPulse Webhook Test]** Connected to **${siteRes.rows[0].name_en}**! Critical LoRaWAN Fire (>60°C) & Overflow (≥95%) alerts will be delivered here in real time.`;
    try {
      const resp = await postSafeExternalWebhook(check.normalizedUrl, { content: msg, text: msg });
      return { ok: resp.ok, status: resp.status };
    } catch (err: any) {
      const errMsg = String(err?.message ?? 'Webhook delivery failed');
      if (errMsg.includes('restricted internal IP') || errMsg.includes('Blocked unsafe')) {
        return reply.code(400).send({ error: 'INVALID_WEBHOOK_URL', message: errMsg });
      }
      return reply.code(502).send({ error: 'WEBHOOK_FAILED', message: errMsg });
    }
  });

  // Full Site Operational Snapshot (accessible by all 4 roles scoped to their site)
  app.get('/api/sites/:siteId/overview', async (req, reply) => {
    const user = extractBearerUser(req, reply);
    if (!user) return;
    const { siteId } = req.params as { siteId: string };
    if (!assertSiteAccess(user, siteId, reply)) return;

    const siteRes = await pool.query(`SELECT * FROM sites WHERE id = $1`, [siteId]);
    if (siteRes.rowCount === 0) return reply.code(404).send({ error: 'SITE_NOT_FOUND' });
    const site = mapSiteRow(siteRes.rows[0]);

    const [binsRes, gwRes, trucksRes, activeRouteRes, alertsRes, collectorsRes] = await Promise.all([
      pool.query(`SELECT * FROM bins WHERE site_id = $1 AND is_active = TRUE ORDER BY code ASC`, [siteId]),
      pool.query(`SELECT * FROM gateways WHERE site_id = $1 ORDER BY name ASC`, [siteId]),
      pool.query(`SELECT * FROM trucks WHERE site_id = $1 AND is_active = TRUE ORDER BY name ASC`, [siteId]),
      pool.query(`SELECT id FROM routes WHERE site_id = $1 AND status = 'active' ORDER BY started_at DESC LIMIT 1`, [siteId]),
      pool.query(
        `SELECT a.*, b.code AS bin_code
         FROM alerts a
         LEFT JOIN bins b ON b.id = a.bin_id
         WHERE a.site_id = $1
         ORDER BY CASE WHEN a.status = 'open' THEN 0 WHEN a.status = 'acknowledged' THEN 1 ELSE 2 END, a.created_at DESC
         LIMIT 40`,
        [siteId]
      ),
      pool.query(
        `SELECT u.id, u.full_name, u.email, u.assigned_truck_id
         FROM users u
         JOIN user_sites us ON us.user_id = u.id
         WHERE us.site_id = $1 AND u.role = 'COLLECTOR' AND u.is_active = TRUE
         ORDER BY u.full_name ASC`,
        [siteId]
      ),
    ]);

    const activeRoute =
      (activeRouteRes.rowCount ?? 0) > 0
        ? await loadHydratedRoutePlan(activeRouteRes.rows[0].id)
        : null;

    return {
      site,
      bins: binsRes.rows.map(mapBinRow),
      gateways: gwRes.rows.map(mapGatewayRow),
      trucks: trucksRes.rows.map(mapTruckRow),
      activeRoute,
      alerts: alertsRes.rows.map(mapAlertRow),
      collectors: collectorsRes.rows.map((c) => ({
        id: c.id,
        fullName: c.full_name,
        email: c.email,
        assignedTruckId: c.assigned_truck_id ?? null,
      })),
      recentPackets: getRecentPacketsForSite(siteId).slice(0, 30),
      truckPositions: getLiveTruckPositionsForSite(siteId),
    };
  });

  // Unassigned Factory Hardware Inventory for a Site (SUPER_ADMIN & SITE_ADMIN)
  app.get('/api/sites/:siteId/inventory', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN']);
    if (!actor) return;
    const { siteId } = req.params as { siteId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const query =
      actor.role === 'SUPER_ADMIN'
        ? await pool.query(
            `SELECT * FROM hardware_inventory
             WHERE status = 'unassigned' AND (site_id = $1 OR site_id IS NULL)
             ORDER BY device_type ASC, serial_number ASC`,
            [siteId]
          )
        : await pool.query(
            `SELECT * FROM hardware_inventory
             WHERE status = 'unassigned' AND site_id = $1
             ORDER BY device_type ASC, serial_number ASC`,
            [siteId]
          );

    return { items: query.rows.map(mapInventoryRow) };
  });

  // SUPER_ADMIN: Manufacture / Allocate new batch of Sensor Pods or Gateways into a Site's Inventory
  app.post('/api/admin/inventory/batch', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN']);
    if (!actor) return;

    const body = (req.body ?? {}) as {
      siteId?: string | null;
      deviceType?: 'sensor_pod' | 'gateway';
      quantity?: number;
      prefix?: string;
    };
    const deviceType = body.deviceType ?? 'sensor_pod';
    const qty = Math.max(1, Math.min(25, Number(body.quantity ?? 5)));
    const prefix = (body.prefix ?? (deviceType === 'sensor_pod' ? 'BP-POD' : 'BP-GW')).toUpperCase();

    const created = [];
    for (let i = 0; i < qty; i++) {
      const randSuffix = `${Math.floor(1000 + Math.random() * 9000)}`;
      const sn = `${prefix}-${randSuffix}`;
      const eui = deviceType === 'sensor_pod' ? generateRakDevEui('0A') : generateRakGatewayEui();
      const model =
        deviceType === 'sensor_pod' ? 'BinPulse Pod v1 (RAK3172 + A02YYUW)' : 'RAK7289V2 WisGate Edge Pro';
      const ins = await pool.query(
        `INSERT INTO hardware_inventory (site_id, device_type, serial_number, eui, join_eui, app_key, model, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'unassigned') RETURNING *`,
        [
          body.siteId || null,
          deviceType,
          sn,
          eui,
          deviceType === 'sensor_pod' ? DEFAULT_AS923_JOIN_EUI : null,
          deviceType === 'sensor_pod' ? generateLoRaAppKey() : null,
          model,
        ]
      );
      created.push(mapInventoryRow(ins.rows[0]));
    }
    return reply.code(201).send({ items: created });
  });

  // Add Trash Can (SUPER_ADMIN or SITE_ADMIN only)
  // Supports:
  //  - Mode A: inventoryId (claims unassigned factory pod)
  //  - Mode B: manual LoRaWAN OTAA (devEui + appKey + optional serialNumber)
  //  - If nameEn is omitted/blank, defaults automatically to serialNumber!
  app.post('/api/sites/:siteId/bins', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN']);
    if (!actor) return;
    const { siteId } = req.params as { siteId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const body = (req.body ?? {}) as {
      inventoryId?: string;
      serialNumber?: string;
      devEui?: string;
      appKey?: string;
      nameEn?: string;
      nameTh?: string;
      code?: string;
      lat?: number;
      lng?: number;
      zoneType?: ZoneType;
      capacityLiters?: number;
      binHeightMm?: number;
      initialFillPct?: number;
    };

    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!isValidLatLng(lat, lng)) {
      return reply.code(400).send({ error: 'INVALID_COORDS', message: 'Valid map coordinates are required' });
    }

    let serialNumber = (body.serialNumber ?? '').trim();
    let devEui = (body.devEui ?? '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
    let joinEui = DEFAULT_AS923_JOIN_EUI;
    let appKey = (body.appKey ?? '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      if (body.inventoryId) {
        const invRes = await client.query(
          `SELECT * FROM hardware_inventory WHERE id = $1 AND device_type = 'sensor_pod' AND status = 'unassigned' FOR UPDATE`,
          [body.inventoryId]
        );
        if (invRes.rowCount === 0) {
          await client.query('ROLLBACK');
          return reply.code(400).send({ error: 'INVENTORY_UNAVAILABLE', message: 'Selected sensor pod is no longer unassigned' });
        }
        const inv = invRes.rows[0];
        if (actor.role !== 'SUPER_ADMIN' && inv.site_id !== siteId) {
          await client.query('ROLLBACK');
          return reply.code(403).send({ error: 'FORBIDDEN_INVENTORY', message: 'Pod belongs to another site' });
        }
        serialNumber = inv.serial_number;
        devEui = inv.eui;
        joinEui = inv.join_eui || DEFAULT_AS923_JOIN_EUI;
        appKey = inv.app_key || generateLoRaAppKey();

        await client.query(
          `UPDATE hardware_inventory SET status = 'deployed', site_id = $1 WHERE id = $2`,
          [siteId, inv.id]
        );
      } else {
        if (devEui.length !== 16) {
          await client.query('ROLLBACK');
          return reply.code(400).send({
            error: 'INVALID_DEVEUI',
            message: 'LoRaWAN DevEUI must be exactly 16 hexadecimal characters (64-bit IEEE EUI)',
          });
        }
        if (!appKey || appKey.length !== 32) {
          appKey = generateLoRaAppKey();
        }
        if (!serialNumber) {
          serialNumber = `BP-POD-${devEui.slice(-6)}`;
        }
        await client.query(
          `INSERT INTO hardware_inventory (site_id, device_type, serial_number, eui, join_eui, app_key, model, status)
           VALUES ($1,'sensor_pod',$2,$3,$4,$5,'Custom OTAA LoRaWAN Pod','deployed')
           ON CONFLICT (eui) DO UPDATE SET status = 'deployed', site_id = EXCLUDED.site_id`,
          [siteId, serialNumber, devEui, joinEui, appKey]
        );
      }

      // Per requirement: if user leaves trash can name blank, automatically use the pod serial number!
      const displayNameEn = (body.nameEn ?? '').trim() || serialNumber;
      const displayNameTh = (body.nameTh ?? '').trim() || displayNameEn;
      const code = (body.code ?? '').trim() || serialNumber;
      const zoneType: ZoneType = body.zoneType ?? 'academic';
      const rawCap = Number(body.capacityLiters ?? 240);
      const rawHeight = Number(body.binHeightMm ?? 980);
      const capacityLiters = Number.isFinite(rawCap) ? Math.max(20, Math.min(20000, Math.round(rawCap))) : 240;
      const binHeightMm = Number.isFinite(rawHeight) ? Math.max(200, Math.min(5000, Math.round(rawHeight))) : 980;
      const rawInitFill = Number(body.initialFillPct ?? 15);
      const fillPct = Number.isFinite(rawInitFill) ? Math.max(0, Math.min(100, Math.round(rawInitFill))) : 15;
      const distMm = fillPctToDistanceMm(fillPct, binHeightMm);

      const gwRes = await client.query(`SELECT * FROM gateways WHERE site_id = $1`, [siteId]);
      const gateways = gwRes.rows.map(mapGatewayRow);
      const link = evaluateLoRaLinks({ lat, lng }, gateways, 0.8);
      const netStatus = !link.reachable
        ? 'dead_zone'
        : (link.bestRssi ?? -125) < -121
        ? 'marginal'
        : 'online';

      const forecast = computeBinForecast({
        currentFillPct: fillPct,
        zoneType,
        fullThresholdPct: 80,
      });

      const ins = await client.query(
        `INSERT INTO bins (
          site_id, serial_number, dev_eui, join_eui, app_key, code, name_en, name_th,
          lat, lng, zone_type, capacity_liters, bin_height_mm, fill_pct, distance_mm,
          temp_c, vbat_mv, last_rssi, last_snr, last_sf, receiving_gateway_ids,
          network_status, fill_rate_pct_hr, est_full_at, est_overflow_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,31.2,3600,$16,$17,$18,$19,$20,$21,$22,$23
        ) RETURNING *`,
        [
          siteId,
          serialNumber,
          devEui,
          joinEui,
          appKey,
          code,
          displayNameEn,
          displayNameTh,
          lat,
          lng,
          zoneType,
          capacityLiters,
          binHeightMm,
          fillPct,
          distMm,
          link.bestRssi,
          link.bestSnr,
          link.assignedSf,
          link.rxInfo.map((r) => r.gatewayId),
          netStatus,
          forecast.currentFillRatePctHr,
          forecast.estFullAtIso,
          forecast.estOverflowAtIso,
        ]
      );

      await client.query('COMMIT');
      const createdBin = mapBinRow(ins.rows[0]);
      broadcastToSite(siteId, { type: 'bin:created', data: createdBin });
      return reply.code(201).send({ bin: createdBin });
    } catch (err: any) {
      await client.query('ROLLBACK');
      return reply.code(400).send({ error: 'BIN_CREATE_FAILED', message: err.message });
    } finally {
      client.release();
    }
  });

  // Move / Update Trash Can (SUPER_ADMIN or SITE_ADMIN only) — recalculates LoRaWAN RF link!
  app.patch('/api/sites/:siteId/bins/:binId', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN']);
    if (!actor) return;
    const { siteId, binId } = req.params as { siteId: string; binId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const body = (req.body ?? {}) as Partial<{
      lat: number;
      lng: number;
      nameEn: string;
      nameTh: string;
      zoneType: ZoneType;
    }>;

    const existingRes = await pool.query(`SELECT * FROM bins WHERE id = $1 AND site_id = $2`, [binId, siteId]);
    if (existingRes.rowCount === 0) return reply.code(404).send({ error: 'BIN_NOT_FOUND' });
    const cur = existingRes.rows[0];

    if (body.lat != null || body.lng != null) {
      if (!isValidLatLng(body.lat ?? cur.lat, body.lng ?? cur.lng)) {
        return reply.code(400).send({ error: 'INVALID_COORDS', message: 'Valid bin coordinates are required' });
      }
    }
    const nextLat = body.lat != null ? Number(body.lat) : Number(cur.lat);
    const nextLng = body.lng != null ? Number(body.lng) : Number(cur.lng);

    const gwRes = await pool.query(`SELECT * FROM gateways WHERE site_id = $1`, [siteId]);
    const gateways = gwRes.rows.map(mapGatewayRow);
    const link = evaluateLoRaLinks({ lat: nextLat, lng: nextLng }, gateways, 0.8);
    const netStatus = !link.reachable
      ? 'dead_zone'
      : (link.bestRssi ?? -125) < -121
      ? 'marginal'
      : 'online';

    const upd = await pool.query(
      `UPDATE bins SET
         lat = $1,
         lng = $2,
         name_en = COALESCE($3, name_en),
         name_th = COALESCE($4, name_th),
         zone_type = COALESCE($5, zone_type),
         last_rssi = $6,
         last_snr = $7,
         last_sf = $8,
         receiving_gateway_ids = $9,
         network_status = $10
       WHERE id = $11 AND site_id = $12
       RETURNING *`,
      [
        nextLat,
        nextLng,
        body.nameEn?.trim() || null,
        body.nameTh?.trim() || null,
        body.zoneType ?? null,
        link.bestRssi,
        link.bestSnr,
        link.assignedSf,
        link.rxInfo.map((r) => r.gatewayId),
        netStatus,
        binId,
        siteId,
      ]
    );

    const updatedBin = mapBinRow(upd.rows[0]);
    broadcastToSite(siteId, { type: 'bin:updated', data: updatedBin });
    return { bin: updatedBin };
  });

  // Delete Trash Can (releases sensor pod back to unassigned inventory!)
  app.delete('/api/sites/:siteId/bins/:binId', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN']);
    if (!actor) return;
    const { siteId, binId } = req.params as { siteId: string; binId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const del = await pool.query(
      `DELETE FROM bins WHERE id = $1 AND site_id = $2 RETURNING dev_eui`,
      [binId, siteId]
    );
    if (del.rowCount === 0) return reply.code(404).send({ error: 'BIN_NOT_FOUND' });

    await pool.query(
      `UPDATE hardware_inventory SET status = 'unassigned' WHERE eui = $1`,
      [del.rows[0].dev_eui]
    );
    broadcastToSite(siteId, { type: 'bin:deleted', data: { binId } });
    await reconcileActiveRouteAfterAssetChange(siteId);
    return { ok: true };
  });

  // Bin Historical Time-Series Telemetry (TimescaleDB query)
  app.get('/api/sites/:siteId/bins/:binId/telemetry', async (req, reply) => {
    const user = extractBearerUser(req, reply);
    if (!user) return;
    const { siteId, binId } = req.params as { siteId: string; binId: string };
    if (!assertSiteAccess(user, siteId, reply)) return;

    const res = await pool.query(
      `SELECT recorded_at, msg_type, fill_pct, distance_mm, temp_c, vbat_mv, rssi, snr, sf, gateway_count, raw_payload_hex
       FROM sensor_telemetry
       WHERE site_id = $1 AND bin_id = $2
       ORDER BY recorded_at DESC
       LIMIT 36`,
      [siteId, binId]
    );
    return {
      telemetry: res.rows.reverse().map((r) => ({
        recordedAt: new Date(r.recorded_at).toISOString(),
        msgType: Number(r.msg_type),
        fillPct: Number(r.fill_pct),
        distanceMm: Number(r.distance_mm),
        tempC: Number(r.temp_c),
        vbatMv: Number(r.vbat_mv),
        rssi: r.rssi != null ? Number(r.rssi) : null,
        snr: r.snr != null ? Number(r.snr) : null,
        sf: r.sf != null ? Number(r.sf) : null,
        gatewayCount: Number(r.gateway_count),
        rawPayloadHex: r.raw_payload_hex,
      })),
    };
  });

  // Add LoRaWAN Gateway (SUPER_ADMIN or SITE_ADMIN only)
  app.post('/api/sites/:siteId/gateways', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN']);
    if (!actor) return;
    const { siteId } = req.params as { siteId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const body = (req.body ?? {}) as {
      inventoryId?: string;
      serialNumber?: string;
      gatewayEui?: string;
      name?: string;
      lat?: number;
      lng?: number;
      antennaHeightM?: number;
      txGainDbi?: number;
      envProfile?: EnvProfile;
      backhaulType?: BackhaulType;
    };

    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!isValidLatLng(lat, lng)) {
      return reply.code(400).send({ error: 'INVALID_COORDS', message: 'Valid gateway coordinates required' });
    }

    let serialNumber = (body.serialNumber ?? '').trim();
    let gatewayEui = (body.gatewayEui ?? '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (body.inventoryId) {
        const invRes = await client.query(
          `SELECT * FROM hardware_inventory WHERE id = $1 AND device_type = 'gateway' AND status = 'unassigned' FOR UPDATE`,
          [body.inventoryId]
        );
        if (invRes.rowCount === 0) {
          await client.query('ROLLBACK');
          return reply.code(400).send({ error: 'INVENTORY_UNAVAILABLE', message: 'Gateway item unavailable' });
        }
        const inv = invRes.rows[0];
        if (actor.role !== 'SUPER_ADMIN' && inv.site_id !== siteId) {
          await client.query('ROLLBACK');
          return reply.code(403).send({ error: 'FORBIDDEN_INVENTORY' });
        }
        serialNumber = inv.serial_number;
        gatewayEui = inv.eui;
        await client.query(`UPDATE hardware_inventory SET status = 'deployed', site_id = $1 WHERE id = $2`, [
          siteId,
          inv.id,
        ]);
      } else {
        if (gatewayEui.length !== 16) {
          await client.query('ROLLBACK');
          return reply.code(400).send({
            error: 'INVALID_GWEUI',
            message: 'Gateway EUI must be 16 hexadecimal characters',
          });
        }
        if (!serialNumber) serialNumber = `BP-GW-${gatewayEui.slice(-6)}`;
        await client.query(
          `INSERT INTO hardware_inventory (site_id, device_type, serial_number, eui, model, status)
           VALUES ($1,'gateway',$2,$3,'RAK7289V2 WisGate Edge Pro','deployed')
           ON CONFLICT (eui) DO UPDATE SET status = 'deployed', site_id = EXCLUDED.site_id`,
          [siteId, serialNumber, gatewayEui]
        );
      }

      const name = (body.name ?? '').trim() || serialNumber;
      const rawAntHeight = Number(body.antennaHeightM ?? 25);
      const rawTxGain = Number(body.txGainDbi ?? 5.8);
      const antennaHeightM = Number.isFinite(rawAntHeight) ? Math.max(1, Math.min(300, rawAntHeight)) : 25;
      const txGainDbi = Number.isFinite(rawTxGain) ? Math.max(0, Math.min(30, rawTxGain)) : 5.8;
      const ins = await client.query(
        `INSERT INTO gateways (
          site_id, serial_number, gateway_eui, name, lat, lng, antenna_height_m, tx_gain_dbi, env_profile, backhaul_type, is_online
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE) RETURNING *`,
        [
          siteId,
          serialNumber,
          gatewayEui,
          name,
          lat,
          lng,
          antennaHeightM,
          txGainDbi,
          body.envProfile ?? 'campus',
          body.backhaulType ?? 'ethernet_poe',
        ]
      );
      await client.query('COMMIT');

      await refreshSiteRfLinks(siteId);
      const gw = mapGatewayRow(ins.rows[0]);
      broadcastToSite(siteId, { type: 'gateway:updated', data: gw });
      return reply.code(201).send({ gateway: gw });
    } catch (err: any) {
      await client.query('ROLLBACK');
      return reply.code(400).send({ error: 'GATEWAY_CREATE_FAILED', message: err.message });
    } finally {
      client.release();
    }
  });

  // Toggle / Update LoRaWAN Gateway
  app.patch('/api/sites/:siteId/gateways/:gatewayId', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN']);
    if (!actor) return;
    const { siteId, gatewayId } = req.params as { siteId: string; gatewayId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const body = (req.body ?? {}) as Partial<{
      name: string;
      antennaHeightM: number;
      envProfile: EnvProfile;
      isOnline: boolean;
    }>;

    const upd = await pool.query(
      `UPDATE gateways SET
         name = COALESCE($1, name),
         antenna_height_m = COALESCE($2, antenna_height_m),
         env_profile = COALESCE($3, env_profile),
         is_online = COALESCE($4, is_online)
       WHERE id = $5 AND site_id = $6 RETURNING *`,
      [body.name ?? null, body.antennaHeightM ?? null, body.envProfile ?? null, body.isOnline ?? null, gatewayId, siteId]
    );
    if (upd.rowCount === 0) return reply.code(404).send({ error: 'GATEWAY_NOT_FOUND' });

    await refreshSiteRfLinks(siteId);
    const gw = mapGatewayRow(upd.rows[0]);
    broadcastToSite(siteId, { type: 'gateway:updated', data: gw });
    return { gateway: gw };
  });

  app.delete('/api/sites/:siteId/gateways/:gatewayId', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN']);
    if (!actor) return;
    const { siteId, gatewayId } = req.params as { siteId: string; gatewayId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const del = await pool.query(
      `DELETE FROM gateways WHERE id = $1 AND site_id = $2 RETURNING gateway_eui`,
      [gatewayId, siteId]
    );
    if (del.rowCount === 0) return reply.code(404).send({ error: 'GATEWAY_NOT_FOUND' });

    await pool.query(`UPDATE hardware_inventory SET status = 'unassigned' WHERE eui = $1`, [del.rows[0].gateway_eui]);
    await refreshSiteRfLinks(siteId);
    broadcastToSite(siteId, { type: 'gateway:deleted', data: { gatewayId } });
    return { ok: true };
  });

  // Add / Delete Trucks (SUPER_ADMIN or SITE_ADMIN only)
  app.post('/api/sites/:siteId/trucks', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN']);
    if (!actor) return;
    const { siteId } = req.params as { siteId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const body = (req.body ?? {}) as {
      name?: string;
      licensePlate?: string;
      capacityLiters?: number;
      costPerKmThb?: number;
      co2KgPerKm?: number;
      avgSpeedKmh?: number;
    };
    const name = (body.name ?? '').trim();
    if (!name) return reply.code(400).send({ error: 'NAME_REQUIRED', message: 'Truck name required' });

    const siteRes = await pool.query(`SELECT depot_lat, depot_lng FROM sites WHERE id = $1`, [siteId]);
    const depotLat = siteRes.rows[0]?.depot_lat ?? 14.039;
    const depotLng = siteRes.rows[0]?.depot_lng ?? 100.615;

    const ins = await pool.query(
      `INSERT INTO trucks (site_id, name, license_plate, capacity_liters, cost_per_km_thb, co2_kg_per_km, avg_speed_kmh, last_lat, last_lng)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        siteId,
        name,
        (body.licensePlate ?? 'NEW-TRK').trim() || 'NEW-TRK',
        Math.max(50, Math.min(50000, Math.round(Number(body.capacityLiters ?? 2400) || 2400))),
        Number(body.costPerKmThb ?? 4.2),
        Number(body.co2KgPerKm ?? 0.27),
        Math.max(5, Math.min(120, Number(body.avgSpeedKmh ?? 24) || 24)),
        depotLat,
        depotLng,
      ]
    );
    const truck = mapTruckRow(ins.rows[0]);
    broadcastToSite(siteId, { type: 'truck:created', data: truck });
    return reply.code(201).send({ truck });
  });

  app.delete('/api/sites/:siteId/trucks/:truckId', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN']);
    if (!actor) return;
    const { siteId, truckId } = req.params as { siteId: string; truckId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    await pool.query(`DELETE FROM trucks WHERE id = $1 AND site_id = $2`, [truckId, siteId]);
    removeLiveTruckPosition(truckId);
    broadcastToSite(siteId, { type: 'truck:deleted', data: { truckId } });
    return { ok: true };
  });

  // Acknowledge / Resolve Alert (SUPER_ADMIN, SITE_ADMIN, SITE_OPERATOR)
  app.patch('/api/sites/:siteId/alerts/:alertId', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN', 'SITE_OPERATOR']);
    if (!actor) return;
    const { siteId, alertId } = req.params as { siteId: string; alertId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const body = (req.body ?? {}) as { status?: 'acknowledged' | 'resolved' };
    const nextStatus = body.status ?? 'resolved';

    const upd = await pool.query(
      `UPDATE alerts SET
         status = $1,
         resolved_at = CASE WHEN $1 = 'resolved' THEN NOW() ELSE resolved_at END
       WHERE id = $2 AND site_id = $3
       RETURNING *`,
      [nextStatus, alertId, siteId]
    );
    if (upd.rowCount === 0) return reply.code(404).send({ error: 'ALERT_NOT_FOUND' });
    const alert = mapAlertRow(upd.rows[0]);
    broadcastToSite(siteId, { type: 'alert:updated', data: alert });
    return { alert };
  });
}
