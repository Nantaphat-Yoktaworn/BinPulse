# HANDOFF.md — Developer & AI Agent Handoff Guide

> **Project:** **BinPulse** — LoRaWAN Smart Waste Sensing & Predictive Collection Cloud  
> **Course:** CE452 — Cloud and Sensor Network (Final Project, Bangkok University)  
> **Purpose of this file:** Everything a groupmate or AI coding agent needs to understand, test, and extend this codebase without breaking existing product decisions. *(For step-by-step installation on Windows/macOS/Linux, also see **[`SETUP.md`](./SETUP.md)**.)*

---

## 1. Quick Start (Get Running in 60 Seconds)

### Prerequisites
- **Docker** & **Docker Compose v2** (recommended — runs everything in 1 command)
- *(Optional for local non-Docker dev)* **Node.js ≥ 22** and **npm ≥ 10**

### Run Full Stack in Docker
```bash
git clone https://github.com/Nantaphat-Yoktaworn/BinPulse.git
cd BinPulse

# Build & start all 5 containers (Mosquitto MQTT, TimescaleDB, API, Dashboard, Collector PWA)
docker compose up -d --build

# Run automated end-to-end health, RBAC, CRUD & WebSocket verification
node scripts/verify-e2e.mjs
```

### Live Local URLs
| Service | Container | URL / Port | Who Uses It |
|---|---|---|---|
| **SaaS Management Portal** | `binpulse-dashboard` | `http://localhost:4520` | `SUPER_ADMIN`, `SITE_ADMIN`, `SITE_OPERATOR` |
| **Collector Mobile PWA** | `binpulse-collector` | `http://localhost:4522` | `COLLECTOR` *(Truck Driver mobile app)* |
| **Cloud REST + WS API** | `binpulse-api` | Internal `:4000` *(proxied at `/api` & `/ws`)* | Both frontend apps |
| **Eclipse Mosquitto MQTT** | `binpulse-mosquitto` | `127.0.0.1:4523` → `:1883` | LoRaWAN ChirpStack uplink ingestion |
| **TimescaleDB (PG 16)** | `binpulse-db` | Internal `:5432` | Relational + Time-Series Hypertable |

---

## 2. Seeded Login Accounts (Password for all: `password123`)

Both login screens (`:4520` and `:4522`) feature a **1-click Quick-Fill** drawer for demos:

| Role | Email | Permissions Summary | App |
|---|---|---|---|
| **`SUPER_ADMIN`** | `admin@binpulse.io` | Platform owner: sees site switcher, creates new tenant sites (`+ New Site`), assigns `SITE_ADMIN`s | `:4520` |
| **`SITE_ADMIN`** | `admin@bu.ac.th` | BU Campus admin: adds/moves/removes Bins, LoRaWAN Gateways & Trucks, edits thresholds/webhooks, creates `SITE_OPERATOR` & `COLLECTOR` accounts | `:4520` |
| **`SITE_OPERATOR`** | `operator@bu.ac.th` | BU Control Room: views live map/RF rings, acknowledges alerts, calculates & assigns collection routes *(cannot edit site config/assets/users)* | `:4520` |
| **`COLLECTOR`** | `driver1@bu.ac.th` | BU EV Cart Driver #1: full-screen route map, live GPS broadcast, tap trash can icon → `Collected ✓` / `Skip` | `:4522` |
| **`COLLECTOR`** | `driver2@bu.ac.th` | BU Mini Rear-Loader Driver #2 | `:4522` |

---

## 3. Important Product Decisions & Guardrails (Do NOT Break These!)

If you are a teammate or an AI agent making changes, **preserve these intentional design choices**:

1. **Bangkok University Rangsit Only (Default Seed):**
   - `packages/backend/src/seed.ts` seeds **only** `Bangkok University — Rangsit Campus` with **17 custom-placed campus bins**, **1 rooftop LoRaWAN Gateway (`GW-BU-01` on Engineering B4)**, **2 trucks**, and custom **Depot (`14.039274, 100.613734`)**. Do not re-add dummy city sites to the default seed.
2. **Static / Real-Event Bin Levels (No Background Auto-Fill Simulator):**
   - There is intentionally **no** background auto-filling simulator service. Trash fill `%` values stay exactly where they are until:
     - A real MQTT LoRaWAN uplink arrives on `application/{siteId}/device/{devEui}/event/up`, **OR**
     - A driver/dispatcher marks a route stop as **`Collected ✓`** (which resets that bin to `0%`).
3. **No Money / Currency (`฿` / `THB`) Metrics in UI:**
   - Keep efficiency metrics focused strictly on **Distance Saved (`km`)**, **Time Saved (`min`)**, **Shift Duration (`min`)**, **Waste Collected (`L`)**, and **`CO₂` (`kg`)**.
4. **UI Role & Layout Rules:**
   - **Site Selector Dropdown** in `:4520` header is shown **only** to `SUPER_ADMIN`. Users below `SUPER_ADMIN` see a static campus badge.
   - **Stock Menu Tab** and **Map Style Switcher** were intentionally removed to keep the UI clean and reliable.
   - **Collector Mobile PWA (`:4522`)** displays **only** the centered phone screen on desktop (no side QR card) and runs full-screen edge-to-edge on mobile.
5. **Critical Leaflet + React Technical Rule:**
   - In `packages/dashboard-web/src/components/InteractiveMap.tsx` and `packages/collector-pwa/src/App.tsx`, **never** put a dynamic React `className` expression on `<div ref={containerRef} className="w-full h-full" />`.
   - *Why:* Leaflet adds `leaflet-container` directly to that DOM node on mount; if React updates `className`, it strips `leaflet-container` and causes `.leaflet-tile` images to turn invisible! Always change cursor/styles imperatively via `mapRef.current?.getContainer().style`.

---

## 4. Monorepo Architecture & File Map

```text
BinPulse/
├── docs/
│   ├── 01-SYSTEM-ARCHITECTURE.md                   # End-to-end cloud, DB schema & CE452 rubric mapping
│   ├── 02-WSN-HARDWARE-AND-BOM.md                  # RAK3172 + A02YYUW circuit, NBTC AS923 RF/power math & BOM tables
│   ├── 03-CLOUD-ANALYTICS-ROUTING-AND-SIMULATOR.md # Diurnal+EWMA Time-to-Full math & OSRM + 2-opt + CVRP routing
│   └── 04-MULTI-TENANT-RBAC-AND-MOBILE-PWA.md      # 4-tier RBAC matrix, LoRaWAN OTAA onboarding & Mobile PWA spec
├── Route.md                                        # Original Thai routing algorithm & state-machine spec
├── packages/
│   ├── shared/                                     # @binpulse/shared (used by backend + both frontends)
│   │   └── src/
│   │       ├── types.ts        # Shared TypeScript interfaces & Bin Size Calibration presets
│   │       ├── codec.ts        # 10-byte LoRaWAN binary encoder/decoder (FPort=10) & ultrasonic mm->% math
│   │       ├── rf.ts           # 923 MHz Log-Distance Path Loss & SF7-SF12 coverage ring calculator
│   │       ├── forecast.ts     # Hybrid Diurnal + EWMA Time-to-Full forecaster
│   │       ├── routing.ts      # Haversine, Nearest Neighbor, 2-opt, Angular Sweep CVRP & efficiency math
│   │       └── routing.test.ts # Automated unit tests (Route.md T1-T10 + codec + RF + forecast)
│   ├── backend/                                    # @binpulse/backend (Fastify + PG/TimescaleDB + MQTT + WS)
│   │   └── src/
│   │       ├── index.ts              # Fastify bootstrap & authenticated /ws WebSocket hub (Truck GPS sync)
│   │       ├── db.ts                 # PostgreSQL + TimescaleDB schema migrations
│   │       ├── seed.ts               # BU Rangsit Campus seed (17 bins, 1 GW, 2 trucks, 5 RBAC users, spare pods)
│   │       ├── auth.ts               # JWT signing + 4-tier RBAC & strict site_id tenant isolation guards
│   │       ├── apiAuthAndUsers.ts    # /api/auth/* and /api/sites/:siteId/users endpoints
│   │       ├── apiSitesAndAssets.ts  # CRUD for Sites, Bins (incl. PATCH move), Gateways, Trucks, Alerts & Webhooks
│   │       ├── apiRoutingAndSim.ts   # /routes/plan, /collect, /skip, /finish, /cancel, and /trucks/:id/location
│   │       ├── osrm.ts               # OSRM /table & /route street routing with automatic Haversine*1.3 fallback
│   │       ├── mqttWorker.ts         # Subscribes to application/+/device/+/event/up, decodes 10B hex, fires alerts
│   │       └── wsHub.ts              # Tenant-scoped WebSocket broadcast rooms
│   ├── dashboard-web/                              # @binpulse/dashboard-web (:4520 React + Vite + Tailwind + Leaflet)
│   │   └── src/
│   │       ├── App.tsx                       # Main SaaS layout, WebSocket live state & Selected Bin Inspector
│   │       ├── components/LoginScreen.tsx    # Portal login + Quick-Fill accounts
│   │       ├── components/InteractiveMap.tsx # Leaflet map, SF7-SF12 RF rings, Move/Drag bin, live Truck icons
│   │       ├── components/ProvisioningModals.tsx # Add Bin (Pod Inventory / OTAA), Add Gateway, Create Site
│   │       └── components/RightPanels.tsx    # Routes, WSN/MQTT Inspector, Alerts, and Site Config/Team tabs
│   └── collector-pwa/                              # @binpulse/collector-pwa (:4522 Installable Mobile Driver App)
│       ├── public/manifest.webmanifest       # Standalone portrait PWA manifest
│       ├── public/sw.js                      # Offline shell Service Worker
│       └── src/App.tsx                       # Driver login, full-screen route map, tap-bin sheet, offline queue & GPS
└── scripts/
    ├── up.sh / down.sh / logs.sh             # Docker Compose convenience wrappers
    ├── tailscale-https.sh                    # Exposes HTTPS via Tailscale Serve so mobile iOS/Android allows real GPS
    └── verify-e2e.mjs                        # Automated live stack integration test suite
```

---

## 5. How to Test Feeding Sensor Data via MQTT (For Hardware / Testing)

Even without physical LoRaWAN hardware attached, any script, Node-RED flow, or ESP32 bridge can publish a **real 10-byte BinPulse LoRaWAN payload** into Mosquitto (`127.0.0.1:4523`) and watch the Dashboard + TimescaleDB update in real time!

Example using Node.js from the repo root (updates `BU-IT-01` / `DevEUI: AC1F09FFFE01000A` to `88%` full):

```bash
node -e '
import("mqtt").then(async ({ default: mqtt }) => {
  const { encodeBinPayloadBytes, bytesToHex, bytesToBase64, fillPctToDistanceMm } = await import("./packages/shared/dist/index.js");
  const bytes = encodeBinPayloadBytes({
    msgType: 0,
    flags: { lowBattery: false, unstableEcho: false, highTemp: false, rapidDrop: false },
    fillPct: 88,
    distanceMm: fillPctToDistanceMm(88, 980),
    tempC: 33.4,
    vbatMv: 3580,
    echoSpreadMm: 8,
  });
  const client = mqtt.connect("mqtt://127.0.0.1:4523");
  client.on("connect", () => {
    client.publish("application/bu-rangsit/device/AC1F09FFFE01000A/event/up", JSON.stringify({
      deduplicationId: "test-" + Date.now(),
      time: new Date().toISOString(),
      deviceInfo: { siteId: "bu-rangsit", devEui: "AC1F09FFFE01000A", deviceName: "BU-IT-01" },
      fPort: 10,
      fCnt: 101,
      dataHex: bytesToHex(bytes),
      dataBase64: bytesToBase64(bytes),
      txInfo: { frequency: 923200000, spreadingFactor: 7, bandwidth: 125000 },
      rxInfo: [{ gatewayId: "AC1F09FFFE900101", gatewayName: "GW-BU-01", rssi: -89, snr: 9.5 }]
    }), () => client.end());
  });
});
'
```

---

## 6. Local Development Workflow & Running Tests

```bash
# Install all workspace dependencies
npm install

# Run unit tests (Route.md T1-T10, 10-byte LoRaWAN binary codec, RF link math, forecasting)
npm test

# Typecheck & build all packages (shared -> backend -> dashboard-web -> collector-pwa)
npm run build

# Rebuild & redeploy containers after code edits
docker compose up -d --build

# Run live end-to-end API, RBAC, CRUD & WebSocket tests against running containers
node scripts/verify-e2e.mjs
```

> **Database Reset Tip:**  
> Container data persists in the Docker volume `binpulse_pgdata`. If you ever want to wipe local changes and re-seed fresh from `packages/backend/src/seed.ts`, run:
> ```bash
> docker compose down -v && docker compose up -d --build
> ```

---

## 7. Suggested Next Tasks for Groupmates

1. **Complete BOM Pricing (`docs/02-WSN-HARDWARE-AND-BOM.md` Section 6):** Fill in local THB supplier unit prices (Cytron Thailand / ThaiEasyElec / Mouser / RAKwireless) in the blank `____` columns for the final CE452 report.
2. **Manual Fill-% Adjuster or Hardware Bridge (Optional):** Add an optional "Set Test Fill %" input in `SITE_ADMIN` Bin Inspector (or a simple Node-RED / Python MQTT publisher script) if you want to trigger custom fill levels during live presentation demos.
3. **Analytics & Report Export:** Add CSV/PDF export for completed `route_history` shifts and weekly campus waste-volume charts from the `sensor_telemetry` TimescaleDB hypertable.
4. **Collector Photo Proof / QR Scan:** Allow collectors on `:4522` to attach an optional photo or scan a bin's QR code when tapping `Collected ✓`.
5. **GitHub Actions CI:** Add `.github/workflows/ci.yml` to run `npm ci && npm test && npm run build` automatically on every Pull Request.
