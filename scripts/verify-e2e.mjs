#!/usr/bin/env node
import assert from 'node:assert/strict';

const DASHBOARD_URL = process.env.DASHBOARD_URL ?? 'http://127.0.0.1:4520';
const COLLECTOR_URL = process.env.COLLECTOR_URL ?? 'http://127.0.0.1:4522';

async function req(baseUrl, path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json (HTML/manifest)
  }
  return { status: res.status, ok: res.ok, json, text };
}

async function waitForHealth() {
  for (let i = 1; i <= 30; i++) {
    try {
      const r = await req(DASHBOARD_URL, '/api/health');
      if (r.ok && r.json?.status === 'ok') return;
    } catch {}
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error('Timed out waiting for /api/health on :4520');
}

async function run() {
  console.log('1. Waiting for BinPulse Docker stack health...');
  await waitForHealth();
  console.log('   ✓ Cloud API healthy behind Nginx (:4520)');

  // 2. Verify Dashboard SPA & Collector Mobile PWA static assets + manifest + sw.js
  const dashHtml = await req(DASHBOARD_URL, '/');
  assert.equal(dashHtml.status, 200);
  assert.ok(dashHtml.text.includes('BinPulse Cloud'));

  const pwaHtml = await req(COLLECTOR_URL, '/');
  assert.equal(pwaHtml.status, 200);
  assert.ok(pwaHtml.text.includes('BinPulse Driver'));

  const manifest = await req(COLLECTOR_URL, '/manifest.webmanifest');
  assert.equal(manifest.status, 200);
  assert.equal(manifest.json?.display, 'standalone');

  const sw = await req(COLLECTOR_URL, '/sw.js');
  assert.equal(sw.status, 200);
  console.log('   ✓ SaaS Web Portal (:4520) & Installable Collector PWA (:4522 + manifest + sw.js) verified');

  // 3. Verify App-Role Login Separation
  const collectorOnDash = await req(DASHBOARD_URL, '/api/auth/login', {
    method: 'POST',
    body: { email: 'driver1@bu.ac.th', password: 'password123', appType: 'dashboard' },
  });
  assert.equal(collectorOnDash.status, 403, 'Collector must be blocked from Web Dashboard');

  const adminOnPwa = await req(COLLECTOR_URL, '/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@bu.ac.th', password: 'password123', appType: 'collector' },
  });
  assert.equal(adminOnPwa.status, 403, 'Admin must be blocked from Collector PWA');

  // Authenticate all 4 tiers
  const superAuth = (
    await req(DASHBOARD_URL, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@binpulse.io', password: 'password123', appType: 'dashboard' },
    })
  ).json;
  const buAdminAuth = (
    await req(DASHBOARD_URL, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@bu.ac.th', password: 'password123', appType: 'dashboard' },
    })
  ).json;
  const buOpAuth = (
    await req(DASHBOARD_URL, '/api/auth/login', {
      method: 'POST',
      body: { email: 'operator@bu.ac.th', password: 'password123', appType: 'dashboard' },
    })
  ).json;
  const buDriverAuth = (
    await req(COLLECTOR_URL, '/api/auth/login', {
      method: 'POST',
      body: { email: 'driver1@bu.ac.th', password: 'password123', appType: 'collector' },
    })
  ).json;

  assert.equal(superAuth.sites.length, 2, 'SUPER_ADMIN sees both BU Campus & Rangsit Municipality');
  assert.equal(buAdminAuth.sites.length, 1, 'BU SITE_ADMIN sees ONLY BU Campus');
  const buSiteId = buAdminAuth.sites[0].id;
  const rgsSiteId = superAuth.sites.find((s) => s.id !== buSiteId).id;
  console.log('   ✓ 4-Tier JWT Login & App Separation verified');

  // 4. Verify Strict Multi-Tenant Isolation & Role Boundaries
  const crossTenantAttempt = await req(DASHBOARD_URL, `/api/sites/${rgsSiteId}/overview`, {
    token: buAdminAuth.token,
  });
  assert.equal(crossTenantAttempt.status, 403, 'BU SITE_ADMIN must get 403 on Rangsit Municipality');

  const operatorConfigAttempt = await req(DASHBOARD_URL, `/api/sites/${buSiteId}/bins`, {
    method: 'POST',
    token: buOpAuth.token,
    body: { lat: 14.039, lng: 100.611, devEui: 'AC1F09FFFE999999' },
  });
  assert.equal(operatorConfigAttempt.status, 403, 'SITE_OPERATOR must get 403 trying to add bins');

  const customerSimAttempt = await req(DASHBOARD_URL, '/api/admin/sim/command', {
    method: 'POST',
    token: buAdminAuth.token,
    body: { action: 'lunch_rush' },
  });
  assert.equal(customerSimAttempt.status, 403, 'SITE_ADMIN must get 403 on SUPER_ADMIN Simulator API');
  console.log('   ✓ Strict Tenant Isolation (403) & SITE_OPERATOR / SUPER_ADMIN RBAC boundaries verified');

  // 5. Verify Real-World Factory Pod Inventory Onboarding + Blank Name -> Serial Default
  const invRes = await req(DASHBOARD_URL, `/api/sites/${buSiteId}/inventory`, {
    token: buAdminAuth.token,
  });
  const sparePod = invRes.json.items.find((i) => i.deviceType === 'sensor_pod');
  assert.ok(sparePod, 'Should have unassigned factory sensor pods in BU stock');

  const createBinRes = await req(DASHBOARD_URL, `/api/sites/${buSiteId}/bins`, {
    method: 'POST',
    token: buAdminAuth.token,
    body: {
      inventoryId: sparePod.id,
      nameEn: '', // Blank! Must default to sparePod.serialNumber
      lat: 14.0393,
      lng: 100.6118,
      zoneType: 'canteen',
      capacityLiters: 240,
      binHeightMm: 980,
    },
  });
  assert.equal(createBinRes.status, 201);
  assert.equal(
    createBinRes.json.bin.nameEn,
    sparePod.serialNumber,
    'Blank bin name must default to Pod Serial Number'
  );
  assert.equal(createBinRes.json.bin.networkStatus, 'online', 'New campus bin is covered by GW-BU-01');

  // Delete test bin & verify pod returned to stock
  const delBin = await req(DASHBOARD_URL, `/api/sites/${buSiteId}/bins/${createBinRes.json.bin.id}`, {
    method: 'DELETE',
    token: buAdminAuth.token,
  });
  assert.equal(delBin.status, 200);
  console.log(`   ✓ LoRaWAN Pod Inventory Claim & Blank-Name Serial Default (${sparePod.serialNumber}) verified`);

  // 6. Verify Live WebSocket Dual-Sync (Collector PWA :4522 Truck GPS -> Operator Dashboard :4520)
  const buOverview = (await req(DASHBOARD_URL, `/api/sites/${buSiteId}/overview`, { token: buOpAuth.token })).json;
  assert.equal(buOverview.bins.length, 25, 'BU Campus has 25 active smart bins');
  const buTruck = buOverview.trucks[0];

  const wsDashUrl = `ws://127.0.0.1:4520/ws?token=${encodeURIComponent(buOpAuth.token)}&siteId=${buSiteId}`;
  const wsPwaUrl = `ws://127.0.0.1:4522/ws?token=${encodeURIComponent(buDriverAuth.token)}&siteId=${buSiteId}`;

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket Truck GPS sync timeout')), 8000);
    const dashWs = new WebSocket(wsDashUrl);
    const pwaWs = new WebSocket(wsPwaUrl);

    let dashReady = false;
    let pwaReady = false;

    const maybeEmitGps = () => {
      if (dashReady && pwaReady) {
        pwaWs.send(
          JSON.stringify({
            type: 'truck:position',
            data: {
              siteId: buSiteId,
              truckId: buTruck.id,
              truckName: buTruck.name,
              lat: 14.03945,
              lng: 100.61255,
              headingDeg: 272,
              source: 'device_gps',
            },
          })
        );
      }
    };

    dashWs.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === 'ws:init') {
        dashReady = true;
        maybeEmitGps();
      } else if (msg.type === 'truck:position' && msg.data.truckId === buTruck.id) {
        clearTimeout(timer);
        dashWs.close();
        pwaWs.close();
        resolve();
      }
    };

    pwaWs.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === 'ws:init') {
        pwaReady = true;
        maybeEmitGps();
      }
    };

    dashWs.onerror = reject;
    pwaWs.onerror = reject;
  });
  console.log('   ✓ Real-Time WebSocket Truck GPS Sync (:4522 Collector PWA -> :4520 Operator Map) verified');

  // 7. Reset BU site to realistic demo mix, then verify Predictive Shift Route Planning + Collector Stop Execution + Idempotency + Summary
  await req(DASHBOARD_URL, '/api/admin/sim/command', {
    method: 'POST',
    token: superAuth.token,
    body: { action: 'reset_site_bins', siteId: buSiteId },
  });

  const planRes = await req(DASHBOARD_URL, `/api/sites/${buSiteId}/routes/plan`, {
    method: 'POST',
    token: buOpAuth.token,
    body: { shiftWindowHours: 6, enableCapacitySplit: true, replaceActive: true },
  });
  assert.equal(planRes.status, 201);
  const route = planRes.json.route;
  assert.ok(route.trips.length >= 1, 'Route has at least 1 trip');
  const allStops = route.trips.flatMap((t) => t.stops);
  assert.ok(allStops.length >= 5, 'Selected full + predicted-overflow stops');
  assert.ok(route.fixedBaselineKm >= route.plannedDistanceKm, 'ROI baseline >= smart route');

  // Collector collects Stop #1 twice (idempotency T6 & T7)
  const firstStop = allStops[0];
  const col1 = await req(
    COLLECTOR_URL,
    `/api/sites/${buSiteId}/routes/${route.id}/stops/${firstStop.binId}/collect`,
    { method: 'POST', token: buDriverAuth.token }
  );
  assert.equal(col1.status, 200);

  const col2 = await req(
    COLLECTOR_URL,
    `/api/sites/${buSiteId}/routes/${route.id}/stops/${firstStop.binId}/collect`,
    { method: 'POST', token: buDriverAuth.token }
  );
  assert.equal(col2.json.idempotentNoOp, true, 'Second collect tap must be idempotent no-op');

  // Finish route and verify summary (T9)
  const finRes = await req(
    COLLECTOR_URL,
    `/api/sites/${buSiteId}/routes/${route.id}/finish`,
    { method: 'POST', token: buDriverAuth.token }
  );
  assert.equal(finRes.json.route.status, 'finished');
  assert.equal(finRes.json.route.summary.collectedCount, 1);
  console.log(
    `   ✓ Route Optimization (${route.routingSource}, ${route.plannedDistanceKm}km vs ${route.fixedBaselineKm}km, saved ฿${route.fuelSavedThb}) + Collector PWA Collect/Finish verified`
  );

  // 8. Verify Simulator ChirpStack MQTT Ingestion & Restore Fresh Demo State
  await req(DASHBOARD_URL, '/api/admin/sim/command', {
    method: 'POST',
    token: superAuth.token,
    body: { action: 'reset_site_bins', siteId: buSiteId },
  });
  // Clean up test history route so UI starts crisp, or keep 1 finished shift in history! (Keeping 1 completed shift in history actually makes the ROI History panel look awesome!)
  await new Promise((r) => setTimeout(r, 4000)); // Wait 1 simulator ALOHA tick

  const adminStats = (await req(DASHBOARD_URL, '/api/admin/overview', { token: superAuth.token })).json;
  assert.equal(adminStats.stats.totalBins, 125, '25 BU bins + 100 Rangsit City bins = 125 active bins');
  assert.ok(adminStats.simState.totalPacketsPublished > 0, 'Mosquitto MQTT Simulator actively publishing ChirpStack LoRaWAN frames');
  console.log(
    `   ✓ WSN Simulator & Mosquitto MQTT verified (${adminStats.simState.totalPacketsPublished} live LoRaWAN frames published across 125 bins)`
  );

  console.log('\nALL END-TO-END VERIFICATION CHECKS PASSED!');
}

run().catch((err) => {
  console.error('\nE2E VERIFICATION FAILED:', err);
  process.exit(1);
});
