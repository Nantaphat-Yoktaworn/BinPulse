import Fastify from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import type { LiveTruckPosition } from '@binpulse/shared';
import { migrateDatabase, pool, waitForDatabase } from './db.js';
import { seedInitialDataIfEmpty } from './seed.js';
import { verifyAuthToken } from './auth.js';
import { registerAuthAndUserRoutes } from './apiAuthAndUsers.js';
import { registerSitesAndAssetsRoutes } from './apiSitesAndAssets.js';
import { registerRoutingAndSimRoutes } from './apiRoutingAndSim.js';
import { startMqttWorker } from './mqttWorker.js';
import {
  registerWsClient,
  setLiveTruckPosition,
  updateClientSubscribedSite,
} from './wsHub.js';
import { isValidLatLng } from './webhookSecurity.js';

const PORT = Number(process.env.PORT ?? 4000);
const HOST = process.env.HOST ?? '0.0.0.0';

async function bootstrap(): Promise<void> {
  await waitForDatabase();
  await migrateDatabase();
  await seedInitialDataIfEmpty();

  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true, credentials: true });
  await app.register(websocket);

  app.get('/api/health', async () => ({
    status: 'ok',
    service: 'binpulse-cloud-api',
    timestamp: new Date().toISOString(),
  }));

  await registerAuthAndUserRoutes(app);
  await registerSitesAndAssetsRoutes(app);
  await registerRoutingAndSimRoutes(app);

  // Authenticated Scoped WebSocket Endpoint (/ws?token=...&siteId=...)
  app.get('/ws', { websocket: true }, (socket, req) => {
    const query = (req.query ?? {}) as { token?: string; siteId?: string };
    if (!query.token) {
      socket.close(4001, 'Missing JWT token');
      return;
    }

    let user;
    try {
      user = verifyAuthToken(query.token);
    } catch {
      socket.close(4002, 'Invalid JWT token');
      return;
    }

    const client = registerWsClient(socket, user, query.siteId ?? null);

    socket.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          siteId?: string;
          data?: Record<string, any>;
        };
        if (msg.type === 'subscribe:site' && msg.siteId) {
          updateClientSubscribedSite(client, msg.siteId);
          return;
        }
        // Live Truck GPS WebSocket Stream from Collector Mobile PWA
        if (msg.type === 'truck:position' && msg.data) {
          const { siteId, truckId, tripId, lat, lng, headingDeg, source } = msg.data;
          if (!siteId || !truckId || !isValidLatLng(lat, lng)) return;
          if (user.role !== 'SUPER_ADMIN' && !user.assignedSiteIds.includes(siteId)) return;

          const nextLat = Number(lat);
          const nextLng = Number(lng);
          const nextHeading = Number.isFinite(Number(headingDeg)) ? Number(headingDeg) : 0;
          const nextSource = source === 'simulated' ? 'simulated' : 'device_gps';

          const trkRes = await pool.query<{ name: string }>(
            `UPDATE trucks
             SET last_lat = $1, last_lng = $2, last_heading_deg = $3, gps_source = $4, last_location_at = NOW()
             WHERE id = $5 AND site_id = $6
             RETURNING name`,
            [nextLat, nextLng, nextHeading, nextSource, truckId, siteId]
          );
          if ((trkRes.rowCount ?? 0) === 0) return;

          const pos: LiveTruckPosition = {
            siteId,
            truckId,
            truckName: trkRes.rows[0].name,
            tripId: tripId ?? null,
            collectorId: user.id,
            collectorName: user.fullName,
            lat: nextLat,
            lng: nextLng,
            headingDeg: nextHeading,
            source: nextSource,
            updatedAt: new Date().toISOString(),
          };
          setLiveTruckPosition(pos);
        }
      } catch {
        // Ignore malformed WS messages
      }
    });
  });

  startMqttWorker();

  await app.listen({ port: PORT, host: HOST });
  console.log(`[api] BinPulse Cloud API & WebSocket Hub listening on http://${HOST}:${PORT}`);
}

bootstrap().catch((err) => {
  console.error('[api] Fatal startup error:', err);
  process.exit(1);
});
