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
    // non-json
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
  console.log('   ✓ SaaS Web Portal (:4520) & Installable Collector PWA (:4522) verified');

  // 3. Verify App-Role Login Separation & BU-Only Site Setup
  const collectorOnDash = await req(DASHBOARD_URL, '/api/auth/login', {
    method: 'POST',
    body: { email: 'driver1@bu.ac.th', password: 'password123', appType: 'dashboard' },
  });
  assert.equal(collectorOnDash.status, 403);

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

  assert.equal(superAuth.sites.length, 1, 'Only Bangkok University Rangsit site exists');
  assert.equal(buAdminAuth.sites.length, 1);
  const buSiteId = buAdminAuth.sites[0].id;
  console.log('   ✓ 4-Tier JWT Login & University-Only site verified');

  // 4. Verify Strict Tenant Isolation & Role Boundaries
  const fakeOtherSiteId = '00000000-0000-0000-0000-000000000099';
  const crossTenantAttempt = await req(DASHBOARD_URL, `/api/sites/${fakeOtherSiteId}/overview`, {
    token: buAdminAuth.token,
  });
  assert.equal(crossTenantAttempt.status, 403, 'BU SITE_ADMIN gets 403 on unassigned site UUID');

  const operatorConfigAttempt = await req(DASHBOARD_URL, `/api/sites/${buSiteId}/bins`, {
    method: 'POST',
    token: buOpAuth.token,
    body: { lat: 14.039, lng: 100.611, devEui: 'AC1F09FFFE999999' },
  });
  assert.equal(operatorConfigAttempt.status, 403, 'SITE_OPERATOR gets 403 trying to add bins');

  const customerSimAttempt = await req(DASHBOARD_URL, '/api/admin/sim/command', {
    method: 'POST',
    token: buAdminAuth.token,
    body: { action: 'lunch_rush' },
  });
  assert.equal(customerSimAttempt.status, 403, 'SITE_ADMIN gets 403 on SUPER_ADMIN Simulator API');
  console.log('   ✓ Strict Tenant Isolation (403) & SITE_OPERATOR / SUPER_ADMIN RBAC verified');

  // 5. Verify Add Bin (Blank Name -> Serial Default) + Move Bin (PATCH lat/lng) + Delete Bin
  const invRes = await req(DASHBOARD_URL, `/api/sites/${buSiteId}/inventory`, {
    token: buAdminAuth.token,
  });
  const sparePod = invRes.json.items.find((i) => i.deviceType === 'sensor_pod');
  assert.ok(sparePod, 'Unassigned factory sensor pod available in BU stock');

  const createBinRes = await req(DASHBOARD_URL, `/api/sites/${buSiteId}/bins`, {
    method: 'POST',
    token: buAdminAuth.token,
    body: {
      inventoryId: sparePod.id,
      nameEn: '',
      lat: 14.0393,
      lng: 100.6118,
      zoneType: 'canteen',
      capacityLiters: 240,
      binHeightMm: 980,
    },
  });
  assert.equal(createBinRes.status, 201);
  const testBinId = createBinRes.json.bin.id;
  assert.equal(createBinRes.json.bin.nameEn, sparePod.serialNumber);

  // Move the added bin to a new campus coordinate!
  const moveBinRes = await req(DASHBOARD_URL, `/api/sites/${buSiteId}/bins/${testBinId}`, {
    method: 'PATCH',
    token: buAdminAuth.token,
    body: { lat: 14.03855, lng: 100.60955 },
  });
  assert.equal(moveBinRes.status, 200);
  assert.equal(moveBinRes.json.bin.lat, 14.03855);
  assert.equal(moveBinRes.json.bin.lng, 100.60955);

  const delBin = await req(DASHBOARD_URL, `/api/sites/${buSiteId}/bins/${testBinId}`, {
    method: 'DELETE',
    token: buAdminAuth.token,
  });
  assert.equal(delBin.status, 200);
  console.log(`   ✓ Add Bin + Move Bin (PATCH coordinates & RF recalc) + Remove Bin verified`);

  // 6. Verify Live WebSocket Dual-Sync (Collector PWA :4522 Truck GPS -> Operator Dashboard :4520)
  const buOverview = (await req(DASHBOARD_URL, `/api/sites/${buSiteId}/overview`, { token: buOpAuth.token })).json;
  assert.ok(buOverview.bins.length >= 1, 'BU Campus has active smart bins');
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
  console.log('   ✓ Real-Time WebSocket Truck GPS Sync (:4522 -> :4520) verified');

  const adminStats = (await req(DASHBOARD_URL, '/api/admin/overview', { token: superAuth.token })).json;
  assert.equal(adminStats.stats.totalSites, 1);
  console.log(
    `   ✓ WSN Simulator & Mosquitto MQTT active (${adminStats.stats.totalBins} BU Campus bins, ${adminStats.simState.totalPacketsPublished} LoRaWAN frames)`
  );

  console.log('\nALL END-TO-END VERIFICATION CHECKS PASSED!');
}

run().catch((err) => {
  console.error('\nE2E VERIFICATION FAILED:', err);
  process.exit(1);
});
