import type { FastifyInstance } from 'fastify';
import {
  calculateRoiComparison,
  partitionStopsByCapacity,
  selectCandidateStops,
  type LiveTruckPosition,
} from '@binpulse/shared';
import { pool } from './db.js';
import { assertSiteAccess, extractBearerUser, requireRoles } from './auth.js';
import {
  buildRouteSummaryFromPlan,
  loadHydratedRoutePlan,
  mapAlertRow,
  mapBinRow,
  mapSiteRow,
  mapTruckRow,
} from './mappers.js';
import { optimizeTripWithOsrm } from './osrm.js';
import {
  broadcastToSite,
  setLiveTruckPosition,
} from './wsHub.js';
import { dispatchAlertAndWebhook } from './mqttWorker.js';
import { isValidLatLng } from './webhookSecurity.js';

async function finalizeRouteRecord(routeId: string): Promise<void> {
  // Mark any remaining pending stops as skipped (Route.md Section 4.7)
  await pool.query(
    `UPDATE route_stops SET status = 'skipped', skip_reason = COALESCE(skip_reason, 'early_finish')
     WHERE route_id = $1 AND status = 'pending'`,
    [routeId]
  );
  await pool.query(
    `UPDATE route_trips SET status = 'completed', completed_at = COALESCE(completed_at, NOW())
     WHERE route_id = $1`,
    [routeId]
  );
  await pool.query(
    `UPDATE routes SET status = 'finished', finished_at = NOW() WHERE id = $1`,
    [routeId]
  );

  const plan = await loadHydratedRoutePlan(routeId);
  if (plan) {
    const summary = buildRouteSummaryFromPlan(plan);
    await pool.query(
      `UPDATE routes SET actual_distance_km = $1, summary_json = $2::jsonb WHERE id = $3`,
      [summary.actualDistanceKm, JSON.stringify(summary), routeId]
    );
  }
}

/**
 * Reconciles any active route for a site when a bin is deleted so routes/trips
 * never stay stuck in 'active' with zero remaining or zero pending stops.
 */
export async function reconcileActiveRouteAfterAssetChange(siteId: string): Promise<void> {
  const activeRes = await pool.query<{ id: string }>(
    `SELECT id FROM routes WHERE site_id = $1 AND status = 'active' ORDER BY started_at DESC LIMIT 1`,
    [siteId]
  );
  if ((activeRes.rowCount ?? 0) === 0) return;
  const routeId = activeRes.rows[0].id;

  // Remove trips whose stops were all cascade-deleted
  await pool.query(
    `DELETE FROM route_trips rt
     WHERE rt.route_id = $1
       AND NOT EXISTS (SELECT 1 FROM route_stops rs WHERE rs.trip_id = rt.id)`,
    [routeId]
  );

  // Complete any remaining trips that now have 0 pending stops
  await pool.query(
    `UPDATE route_trips rt
     SET status = 'completed', completed_at = COALESCE(completed_at, NOW())
     WHERE rt.route_id = $1
       AND rt.status != 'completed'
       AND NOT EXISTS (
         SELECT 1 FROM route_stops rs WHERE rs.trip_id = rt.id AND rs.status = 'pending'
       )`,
    [routeId]
  );

  const countsRes = await pool.query<{ total_cnt: number; pending_cnt: number }>(
    `SELECT COUNT(*)::int AS total_cnt,
            COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_cnt
     FROM route_stops
     WHERE route_id = $1`,
    [routeId]
  );
  const totalCnt = countsRes.rows[0]?.total_cnt ?? 0;
  const pendingCnt = countsRes.rows[0]?.pending_cnt ?? 0;

  if (totalCnt === 0) {
    await pool.query(
      `UPDATE routes SET status = 'cancelled', finished_at = NOW() WHERE id = $1`,
      [routeId]
    );
    broadcastToSite(siteId, { type: 'route:updated', data: null });
    return;
  }

  if (pendingCnt === 0) {
    await finalizeRouteRecord(routeId);
  }

  const hydrated = await loadHydratedRoutePlan(routeId);
  broadcastToSite(siteId, { type: 'route:updated', data: hydrated });
}

export async function registerRoutingAndSimRoutes(app: FastifyInstance): Promise<void> {
  // Plan & Start Collection Route
  app.post('/api/sites/:siteId/routes/plan', async (req, reply) => {
    const user = extractBearerUser(req, reply);
    if (!user) return;
    const { siteId } = req.params as { siteId: string };
    if (!assertSiteAccess(user, siteId, reply)) return;

    const siteRes = await pool.query(`SELECT * FROM sites WHERE id = $1`, [siteId]);
    if (siteRes.rowCount === 0) return reply.code(404).send({ error: 'SITE_NOT_FOUND' });
    const site = mapSiteRow(siteRes.rows[0]);

    if (user.role === 'COLLECTOR' && !site.allowDriverSelfDispatch) {
      return reply.code(403).send({
        error: 'SELF_DISPATCH_DISABLED',
        message: 'Self-dispatch is disabled for this site. Please wait for Dispatcher assignment.',
      });
    }

    const body = (req.body ?? {}) as {
      shiftWindowHours?: number;
      enableCapacitySplit?: boolean;
      truckId?: string;
      replaceActive?: boolean;
    };

    const existingActive = await pool.query(
      `SELECT id FROM routes WHERE site_id = $1 AND status = 'active' LIMIT 1`,
      [siteId]
    );
    if ((existingActive.rowCount ?? 0) > 0) {
      if (body.replaceActive) {
        await pool.query(`UPDATE routes SET status = 'cancelled', finished_at = NOW() WHERE site_id = $1 AND status = 'active'`, [
          siteId,
        ]);
      } else {
        const existingPlan = await loadHydratedRoutePlan(existingActive.rows[0].id);
        return reply.code(409).send({
          error: 'ACTIVE_ROUTE_EXISTS',
          message: 'An active collection route already exists for this site',
          activeRoute: existingPlan,
        });
      }
    }

    const [binsRes, trucksRes, collectorsRes] = await Promise.all([
      pool.query(`SELECT * FROM bins WHERE site_id = $1 AND is_active = TRUE`, [siteId]),
      pool.query(`SELECT * FROM trucks WHERE site_id = $1 AND is_active = TRUE ORDER BY created_at ASC`, [siteId]),
      pool.query(
        `SELECT u.id, u.full_name, u.assigned_truck_id
         FROM users u
         JOIN user_sites us ON us.user_id = u.id
         WHERE us.site_id = $1 AND u.role = 'COLLECTOR' AND u.is_active = TRUE
         ORDER BY u.created_at ASC`,
        [siteId]
      ),
    ]);

    const allBins = binsRes.rows.map(mapBinRow);
    const trucks = trucksRes.rows.map(mapTruckRow);
    const collectors = collectorsRes.rows;

    const shiftWindowHours = Math.max(0, Math.min(48, Number(body.shiftWindowHours ?? 6)));
    const enableCapacitySplit = body.enableCapacitySplit !== false;

    const candidates = selectCandidateStops(allBins, {
      fullThresholdPct: site.fullThresholdPct,
      shiftWindowHours,
      overflowGuardPct: site.overflowGuardPct,
    });

    if (candidates.length === 0) {
      return reply.code(422).send({
        error: 'NO_FULL_BINS',
        message: 'No bins are currently full or predicted to overflow within the selected shift window.',
      });
    }

    const primaryTruck =
      (body.truckId ? trucks.find((t) => t.id === body.truckId) : null) ??
      (user.assignedTruckId ? trucks.find((t) => t.id === user.assignedTruckId) : null) ??
      trucks[0];

    const truckCap = primaryTruck?.capacityLiters ?? 2400;
    const depot = { lat: site.depotLat, lng: site.depotLng };
    const clusters = partitionStopsByCapacity(depot, candidates, truckCap, enableCapacitySplit);

    const optimizedTrips = [];
    for (let idx = 0; idx < clusters.length; idx++) {
      const assignedTruck = trucks[idx % Math.max(1, trucks.length)] ?? primaryTruck;
      const opt = await optimizeTripWithOsrm(
        depot,
        clusters[idx],
        assignedTruck?.avgSpeedKmh ?? 24,
        assignedTruck?.serviceMinPerStop ?? 2.5,
        true
      );
      optimizedTrips.push({ opt, assignedTruck });
    }

    const totalPlannedKm = Number(
      optimizedTrips.reduce((sum, t) => sum + t.opt.distanceKm, 0).toFixed(2)
    );
    const routingSource = optimizedTrips.every((t) => t.opt.source === 'osrm') ? 'osrm' : 'haversine_fallback';

    const roi = calculateRoiComparison({
      depot,
      allActiveBins: allBins,
      selectedCandidates: candidates,
      truckCapacityLiters: truckCap,
      enableCapacitySplit,
      smartPlannedKm: totalPlannedKm,
      smartStopCount: candidates.length,
      avgSpeedKmh: primaryTruck?.avgSpeedKmh ?? 24,
      serviceMinPerStop: primaryTruck?.serviceMinPerStop ?? 2.5,
      costPerKmThb: primaryTruck?.costPerKmThb ?? 4.2,
      co2KgPerKm: primaryTruck?.co2KgPerKm ?? 0.27,
    });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const routeIns = await client.query<{ id: string }>(
        `INSERT INTO routes (
          site_id, status, shift_window_hours, routing_source,
          planned_distance_km, fixed_baseline_km, distance_saved_km,
          time_saved_min, fuel_saved_thb, co2_saved_kg
        ) VALUES ($1,'active',$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [
          siteId,
          shiftWindowHours,
          routingSource,
          totalPlannedKm,
          roi.fixedBaselineKm,
          roi.distanceSavedKm,
          roi.timeSavedMin,
          roi.fuelSavedThb,
          roi.co2SavedKg,
        ]
      );
      const routeId = routeIns.rows[0].id;

      let globalOrder = 1;
      for (let tIdx = 0; tIdx < optimizedTrips.length; tIdx++) {
        const { opt, assignedTruck } = optimizedTrips[tIdx];
        const matchingCollector =
          user.role === 'COLLECTOR' && tIdx === 0
            ? { id: user.id }
            : collectors.find((c) => c.assigned_truck_id === assignedTruck?.id) ??
              collectors[tIdx % Math.max(1, collectors.length)] ??
              null;

        const tripLoad = opt.orderedStops.reduce((s, st) => s + st.estLiters, 0);
        const tripIns = await client.query<{ id: string }>(
          `INSERT INTO route_trips (
            route_id, trip_number, truck_id, assigned_collector_id, status,
            planned_load_liters, truck_capacity_liters, planned_distance_km,
            planned_duration_min, polyline_coords
          ) VALUES ($1,$2,$3,$4,'assigned',$5,$6,$7,$8,$9::jsonb) RETURNING id`,
          [
            routeId,
            tIdx + 1,
            assignedTruck?.id ?? null,
            matchingCollector?.id ?? null,
            tripLoad,
            assignedTruck?.capacityLiters ?? truckCap,
            opt.distanceKm,
            opt.durationMin,
            JSON.stringify(opt.polylineCoords),
          ]
        );
        const tripId = tripIns.rows[0].id;

        for (const st of opt.orderedStops) {
          await client.query(
            `INSERT INTO route_stops (
              route_id, trip_id, bin_id, stop_order, selection_reason,
              fill_at_start, predicted_fill_at_window, est_liters, status
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending')`,
            [
              routeId,
              tripId,
              st.bin.id,
              globalOrder++,
              st.selectionReason,
              st.bin.fillPct,
              st.predictedFillPct,
              st.estLiters,
            ]
          );
        }
      }

      await client.query('COMMIT');
      const hydrated = await loadHydratedRoutePlan(routeId);
      broadcastToSite(siteId, { type: 'route:updated', data: hydrated });
      return reply.code(201).send({ route: hydrated });
    } catch (err: any) {
      await client.query('ROLLBACK');
      return reply.code(500).send({ error: 'ROUTE_PLAN_FAILED', message: err.message });
    } finally {
      client.release();
    }
  });

  // Route History for ROI & Shift Audit
  app.get('/api/sites/:siteId/routes/history', async (req, reply) => {
    const user = extractBearerUser(req, reply);
    if (!user) return;
    const { siteId } = req.params as { siteId: string };
    if (!assertSiteAccess(user, siteId, reply)) return;

    const res = await pool.query(
      `SELECT id FROM routes WHERE site_id = $1 AND status = 'finished' ORDER BY finished_at DESC LIMIT 15`,
      [siteId]
    );
    const routes = [];
    for (const r of res.rows) {
      const plan = await loadHydratedRoutePlan(r.id);
      if (plan) routes.push(plan);
    }
    return { routes };
  });

  // Assign/Reassign Trip to Collector & Truck (Dispatcher / Admin)
  app.patch('/api/sites/:siteId/routes/:routeId/trips/:tripId/assign', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN', 'SITE_OPERATOR']);
    if (!actor) return;
    const { siteId, routeId, tripId } = req.params as { siteId: string; routeId: string; tripId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const body = (req.body ?? {}) as { collectorId?: string | null; truckId?: string | null };
    const upd = await pool.query(
      `UPDATE route_trips rt SET
         assigned_collector_id = $1,
         truck_id = COALESCE($2, rt.truck_id)
       FROM routes r
       WHERE rt.id = $3 AND rt.route_id = $4 AND r.id = rt.route_id AND r.site_id = $5`,
      [body.collectorId ?? null, body.truckId ?? null, tripId, routeId, siteId]
    );
    if ((upd.rowCount ?? 0) === 0) {
      return reply.code(404).send({ error: 'TRIP_NOT_FOUND' });
    }
    const updated = await loadHydratedRoutePlan(routeId);
    broadcastToSite(siteId, { type: 'route:updated', data: updated });
    return { route: updated };
  });

  // Idempotent Collect Stop (resets bin fillLevel = 0%, Route.md Section 4.6)
  app.post('/api/sites/:siteId/routes/:routeId/stops/:binId/collect', async (req, reply) => {
    const user = extractBearerUser(req, reply);
    if (!user) return;
    const { siteId, routeId, binId } = req.params as { siteId: string; routeId: string; binId: string };
    if (!assertSiteAccess(user, siteId, reply)) return;

    const stopRes = await pool.query(
      `SELECT rs.id, rs.status, rs.trip_id, r.status AS route_status, b.bin_height_mm
       FROM route_stops rs
       JOIN routes r ON r.id = rs.route_id
       JOIN bins b ON b.id = rs.bin_id
       WHERE rs.route_id = $1 AND rs.bin_id = $2 AND r.site_id = $3
       LIMIT 1`,
      [routeId, binId, siteId]
    );
    if (stopRes.rowCount === 0) {
      return reply.code(404).send({ error: 'STOP_NOT_FOUND' });
    }
    const stop = stopRes.rows[0];

    // Idempotency check (T7): if route not active or stop already collected/skipped, return current state cleanly
    if (stop.route_status !== 'active' || stop.status !== 'pending') {
      const currentPlan = await loadHydratedRoutePlan(routeId);
      return { route: currentPlan, idempotentNoOp: true };
    }

    const emptyDistMm = Number(stop.bin_height_mm ?? 980);
    await pool.query(
      `UPDATE route_stops SET status = 'collected', collected_at = NOW() WHERE id = $1`,
      [stop.id]
    );
    await pool.query(
      `UPDATE route_trips SET status = 'in_progress', started_at = COALESCE(started_at, NOW()) WHERE id = $1 AND status = 'assigned'`,
      [stop.trip_id]
    );
    await pool.query(
      `UPDATE bins SET
         fill_pct = 0,
         distance_mm = $1,
         last_collected_at = NOW(),
         est_full_at = NOW() + INTERVAL '18 hours',
         est_overflow_at = NOW() + INTERVAL '26 hours'
       WHERE id = $2`,
      [emptyDistMm, binId]
    );

    // Auto-resolve any open overflow alerts for this emptied bin
    const resolvedAlertsRes = await pool.query(
      `UPDATE alerts SET status = 'resolved', resolved_at = NOW()
       WHERE bin_id = $1 AND alert_type = 'OVERFLOW' AND status != 'resolved'
       RETURNING *`,
      [binId]
    );

    const updatedBinRes = await pool.query(`SELECT * FROM bins WHERE id = $1`, [binId]);
    if ((updatedBinRes.rowCount ?? 0) > 0) {
      const binDto = mapBinRow(updatedBinRes.rows[0]);
      broadcastToSite(siteId, { type: 'bin:collected', data: binDto });
      for (const alRow of resolvedAlertsRes.rows) {
        broadcastToSite(siteId, {
          type: 'alert:updated',
          data: mapAlertRow({ ...alRow, bin_code: binDto.code }),
        });
      }
    }

    // Check if trip or entire route is finished (T8)
    const pendingTripRes = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM route_stops WHERE trip_id = $1 AND status = 'pending'`,
      [stop.trip_id]
    );
    if ((pendingTripRes.rows[0]?.cnt ?? 0) === 0) {
      await pool.query(`UPDATE route_trips SET status = 'completed', completed_at = NOW() WHERE id = $1`, [stop.trip_id]);
    }

    const pendingRouteRes = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM route_stops WHERE route_id = $1 AND status = 'pending'`,
      [routeId]
    );
    if ((pendingRouteRes.rows[0]?.cnt ?? 0) === 0) {
      await finalizeRouteRecord(routeId);
    }

    const hydrated = await loadHydratedRoutePlan(routeId);
    broadcastToSite(siteId, { type: 'route:updated', data: hydrated });
    return { route: hydrated };
  });

  // Skip Stop (does NOT reset bin fillLevel, Route.md Section 4.6 & T9)
  app.post('/api/sites/:siteId/routes/:routeId/stops/:binId/skip', async (req, reply) => {
    const user = extractBearerUser(req, reply);
    if (!user) return;
    const { siteId, routeId, binId } = req.params as { siteId: string; routeId: string; binId: string };
    if (!assertSiteAccess(user, siteId, reply)) return;

    const body = (req.body ?? {}) as { reason?: string };
    const reason = (body.reason ?? 'blocked_access').trim();

    const stopRes = await pool.query(
      `SELECT rs.id, rs.status, rs.trip_id, r.status AS route_status, b.code, b.name_en
       FROM route_stops rs
       JOIN routes r ON r.id = rs.route_id
       JOIN bins b ON b.id = rs.bin_id
       WHERE rs.route_id = $1 AND rs.bin_id = $2 AND r.site_id = $3
       LIMIT 1`,
      [routeId, binId, siteId]
    );
    if (stopRes.rowCount === 0) return reply.code(404).send({ error: 'STOP_NOT_FOUND' });
    const stop = stopRes.rows[0];

    if (stop.route_status !== 'active' || stop.status !== 'pending') {
      const currentPlan = await loadHydratedRoutePlan(routeId);
      return { route: currentPlan, idempotentNoOp: true };
    }

    await pool.query(`UPDATE route_stops SET status = 'skipped', skip_reason = $1 WHERE id = $2`, [reason, stop.id]);
    await pool.query(
      `UPDATE route_trips SET status = 'in_progress', started_at = COALESCE(started_at, NOW()) WHERE id = $1 AND status = 'assigned'`,
      [stop.trip_id]
    );

    if (reason === 'damaged_bin' || reason === 'blocked_access') {
      await dispatchAlertAndWebhook({
        siteId,
        binId,
        binCode: stop.code,
        severity: 'info',
        alertType: 'FIELD_ISSUE',
        titleEn: `Collector Skipped ${stop.code} (${reason.replace('_', ' ')})`,
        titleTh: `พนักงานข้ามจุดเก็บ ${stop.code} (${reason === 'damaged_bin' ? 'ถังชำรุด' : 'รถเข้าไม่ได้'})`,
        detail: `Field driver ${user.fullName} skipped ${stop.name_en} with reason: ${reason}.`,
      });
    }

    const pendingTripRes = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM route_stops WHERE trip_id = $1 AND status = 'pending'`,
      [stop.trip_id]
    );
    if ((pendingTripRes.rows[0]?.cnt ?? 0) === 0) {
      await pool.query(`UPDATE route_trips SET status = 'completed', completed_at = NOW() WHERE id = $1`, [stop.trip_id]);
    }

    const pendingRouteRes = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM route_stops WHERE route_id = $1 AND status = 'pending'`,
      [routeId]
    );
    if ((pendingRouteRes.rows[0]?.cnt ?? 0) === 0) {
      await finalizeRouteRecord(routeId);
    }

    const hydrated = await loadHydratedRoutePlan(routeId);
    broadcastToSite(siteId, { type: 'route:updated', data: hydrated });
    return { route: hydrated };
  });

  // Finish Route Early (T9)
  app.post('/api/sites/:siteId/routes/:routeId/finish', async (req, reply) => {
    const user = extractBearerUser(req, reply);
    if (!user) return;
    const { siteId, routeId } = req.params as { siteId: string; routeId: string };
    if (!assertSiteAccess(user, siteId, reply)) return;

    const existing = await pool.query<{ status: string }>(
      `SELECT status FROM routes WHERE id = $1 AND site_id = $2`,
      [routeId, siteId]
    );
    if ((existing.rowCount ?? 0) === 0) {
      return reply.code(404).send({ error: 'ROUTE_NOT_FOUND' });
    }
    if (existing.rows[0].status !== 'active') {
      const currentPlan = await loadHydratedRoutePlan(routeId);
      return { route: currentPlan, idempotentNoOp: true };
    }

    await finalizeRouteRecord(routeId);
    const hydrated = await loadHydratedRoutePlan(routeId);
    broadcastToSite(siteId, { type: 'route:updated', data: hydrated });
    return { route: hydrated };
  });

  // Cancel Route
  app.post('/api/sites/:siteId/routes/:routeId/cancel', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN', 'SITE_OPERATOR']);
    if (!actor) return;
    const { siteId, routeId } = req.params as { siteId: string; routeId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const upd = await pool.query(
      `UPDATE routes SET status = 'cancelled', finished_at = COALESCE(finished_at, NOW()) WHERE id = $1 AND site_id = $2`,
      [routeId, siteId]
    );
    if ((upd.rowCount ?? 0) === 0) {
      return reply.code(404).send({ error: 'ROUTE_NOT_FOUND' });
    }
    const hydrated = await loadHydratedRoutePlan(routeId);
    broadcastToSite(siteId, { type: 'route:updated', data: hydrated });
    return { route: hydrated };
  });

  // Live Truck GPS Location Update (from Collector Mobile PWA)
  app.post('/api/sites/:siteId/trucks/:truckId/location', async (req, reply) => {
    const user = extractBearerUser(req, reply);
    if (!user) return;
    const { siteId, truckId } = req.params as { siteId: string; truckId: string };
    if (!assertSiteAccess(user, siteId, reply)) return;

    const body = (req.body ?? {}) as {
      lat?: number;
      lng?: number;
      headingDeg?: number;
      tripId?: string | null;
      source?: 'device_gps' | 'simulated';
    };
    if (!isValidLatLng(body.lat, body.lng)) {
      return reply.code(400).send({ error: 'INVALID_COORDS', message: 'Valid GPS latitude and longitude required' });
    }
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const headingDeg = Number.isFinite(Number(body.headingDeg)) ? Number(body.headingDeg) : 0;
    const source = body.source === 'simulated' ? 'simulated' : 'device_gps';

    const trkRes = await pool.query(
      `UPDATE trucks SET
         last_lat = $1,
         last_lng = $2,
         last_heading_deg = $3,
         gps_source = $4,
         last_location_at = NOW()
       WHERE id = $5 AND site_id = $6
       RETURNING id, name`,
      [lat, lng, headingDeg, source, truckId, siteId]
    );
    if (trkRes.rowCount === 0) return reply.code(404).send({ error: 'TRUCK_NOT_FOUND' });

    const pos: LiveTruckPosition = {
      siteId,
      truckId,
      truckName: trkRes.rows[0].name,
      tripId: body.tripId ?? null,
      collectorId: user.id,
      collectorName: user.fullName,
      lat,
      lng,
      headingDeg,
      source,
      updatedAt: new Date().toISOString(),
    };
    setLiveTruckPosition(pos);
    return { position: pos };
  });

  // SUPER_ADMIN Global Platform Overview & Simulator Controls (100% hidden from customer roles!)
  app.get('/api/admin/overview', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN']);
    if (!actor) return;

    const [sitesCnt, binsCnt, gwCnt, usersCnt, telemetryCnt, invCnt] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS cnt FROM sites`),
      pool.query(`SELECT COUNT(*)::int AS cnt, COUNT(*) FILTER (WHERE fill_pct >= 80)::int AS full_cnt FROM bins WHERE is_active = TRUE`),
      pool.query(`SELECT COUNT(*)::int AS cnt, COUNT(*) FILTER (WHERE is_online = TRUE)::int AS online_cnt FROM gateways`),
      pool.query(`SELECT COUNT(*)::int AS cnt FROM users WHERE is_active = TRUE`),
      pool.query(`SELECT COUNT(*)::int AS cnt FROM sensor_telemetry`),
      pool.query(`SELECT COUNT(*)::int AS cnt FROM hardware_inventory WHERE status = 'unassigned'`),
    ]);

    return {
      stats: {
        totalSites: sitesCnt.rows[0].cnt,
        totalBins: binsCnt.rows[0].cnt,
        fullBins: binsCnt.rows[0].full_cnt,
        totalGateways: gwCnt.rows[0].cnt,
        onlineGateways: gwCnt.rows[0].online_cnt,
        totalUsers: usersCnt.rows[0].cnt,
        totalTelemetryRows: telemetryCnt.rows[0].cnt,
        unassignedInventory: invCnt.rows[0].cnt,
      },
    };
  });
}
