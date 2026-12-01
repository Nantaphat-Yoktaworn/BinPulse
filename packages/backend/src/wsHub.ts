import type { WebSocket } from '@fastify/websocket';
import type {
  AuthUser,
  LiveMqttPacketView,
  LiveTruckPosition,
  SimulationState,
} from '@binpulse/shared';

interface ConnectedClient {
  socket: WebSocket;
  user: AuthUser;
  subscribedSiteId?: string | null;
}

const clients = new Set<ConnectedClient>();

// Recent MQTT packet ring buffer per site (max 50 packets per site)
const recentPacketsBySite = new Map<string, LiveMqttPacketView[]>();
const recentGlobalPackets: LiveMqttPacketView[] = [];

// Live truck positions keyed by truckId
const liveTruckPositions = new Map<string, LiveTruckPosition>();

let latestSimState: SimulationState = {
  running: true,
  speedMultiplier: 1,
  virtualTimeIso: new Date().toISOString(),
  totalPacketsPublished: 0,
  activeLunchRushUntilIso: null,
};

export function getLatestSimState(): SimulationState {
  return latestSimState;
}

export function updateSimState(state: Partial<SimulationState>): SimulationState {
  latestSimState = { ...latestSimState, ...state };
  broadcastToSuperAdmins({ type: 'sim:state', data: latestSimState });
  return latestSimState;
}

export function recordRecentPacket(pkt: LiveMqttPacketView): void {
  const siteList = recentPacketsBySite.get(pkt.siteId) ?? [];
  siteList.unshift(pkt);
  if (siteList.length > 50) siteList.length = 50;
  recentPacketsBySite.set(pkt.siteId, siteList);

  recentGlobalPackets.unshift(pkt);
  if (recentGlobalPackets.length > 80) recentGlobalPackets.length = 80;
}

export function getRecentPacketsForSite(siteId: string): LiveMqttPacketView[] {
  return recentPacketsBySite.get(siteId) ?? [];
}

export function setLiveTruckPosition(pos: LiveTruckPosition): void {
  liveTruckPositions.set(pos.truckId, pos);
  broadcastToSite(pos.siteId, { type: 'truck:position', data: pos });
}

export function getLiveTruckPositionsForSite(siteId: string): LiveTruckPosition[] {
  return Array.from(liveTruckPositions.values()).filter((p) => p.siteId === siteId);
}

function safeSend(socket: WebSocket, payload: unknown): void {
  if (socket.readyState === 1) {
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      // Ignore closed socket errors
    }
  }
}

export function registerWsClient(
  socket: WebSocket,
  user: AuthUser,
  initialSiteId?: string | null
): ConnectedClient {
  const allowedSite =
    initialSiteId && (user.role === 'SUPER_ADMIN' || user.assignedSiteIds.includes(initialSiteId))
      ? initialSiteId
      : user.assignedSiteIds[0] ?? null;

  const client: ConnectedClient = {
    socket,
    user,
    subscribedSiteId: allowedSite,
  };
  clients.add(client);

  // Send initial snapshot
  if (allowedSite) {
    safeSend(socket, {
      type: 'ws:init',
      data: {
        siteId: allowedSite,
        recentPackets: getRecentPacketsForSite(allowedSite).slice(0, 25),
        truckPositions: getLiveTruckPositionsForSite(allowedSite),
        simState: user.role === 'SUPER_ADMIN' ? latestSimState : undefined,
      },
    });
  } else if (user.role === 'SUPER_ADMIN') {
    safeSend(socket, {
      type: 'ws:init',
      data: {
        siteId: null,
        recentPackets: recentGlobalPackets.slice(0, 25),
        truckPositions: Array.from(liveTruckPositions.values()),
        simState: latestSimState,
      },
    });
  }

  socket.on('close', () => {
    clients.delete(client);
  });

  return client;
}

export function updateClientSubscribedSite(client: ConnectedClient, siteId: string): void {
  if (client.user.role === 'SUPER_ADMIN' || client.user.assignedSiteIds.includes(siteId)) {
    client.subscribedSiteId = siteId;
    safeSend(client.socket, {
      type: 'ws:site_switched',
      data: {
        siteId,
        recentPackets: getRecentPacketsForSite(siteId).slice(0, 25),
        truckPositions: getLiveTruckPositionsForSite(siteId),
      },
    });
  }
}

export function broadcastToSite(siteId: string, event: { type: string; data: unknown }): void {
  for (const client of clients) {
    const canReceive =
      client.user.role === 'SUPER_ADMIN'
        ? !client.subscribedSiteId || client.subscribedSiteId === siteId
        : client.user.assignedSiteIds.includes(siteId) &&
          (!client.subscribedSiteId || client.subscribedSiteId === siteId);

    if (canReceive) {
      safeSend(client.socket, event);
    }
  }
}

export function broadcastToSuperAdmins(event: { type: string; data: unknown }): void {
  for (const client of clients) {
    if (client.user.role === 'SUPER_ADMIN') {
      safeSend(client.socket, event);
    }
  }
}
