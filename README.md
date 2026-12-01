# BinPulse — LoRaWAN Smart Waste Sensing & Predictive Collection Cloud

> **CE452 — Cloud and Sensor Network (Final Project)**  
> Multi-tenant Wireless Sensor Network (`AS923` LoRaWAN) + Time-Series Cloud Forecasting (`TimescaleDB`) + Dynamic Street Route Optimization (`OSRM` + Nearest Neighbor + `2-opt` + Multi-Trip `CVRP`) + Dedicated Collector Mobile PWA with Dual-Synced Live Truck GPS.

---

## Quick Start (Docker-First One-Command Deployment)

```bash
# Start all 6 containers (Mosquitto MQTT, TimescaleDB, Cloud API, WSN Simulator, Web Portal & Mobile PWA)
docker compose up -d --build

# Or use the convenience helper scripts:
./scripts/up.sh
./scripts/logs.sh
./scripts/down.sh
```

### Live Endpoints on `nnnnsv`

| Application | LAN URL | Tailscale VPN URL | Target Users |
|---|---|---|---|
| **1. SaaS Management Web Portal** | `http://192.168.20.2:4520` | `http://100.93.155.32:4520` | `SUPER_ADMIN`, `SITE_ADMIN`, `SITE_OPERATOR` |
| **2. Collector Mobile PWA** | `http://192.168.20.2:4522` | `http://100.93.155.32:4522` | `COLLECTOR` *(Installable iOS/Android App)* |
| **3. Eclipse Mosquitto MQTT** | `127.0.0.1:4523` (`:1883` internal) | — | LoRaWAN ChirpStack uplink ingestion |

> **Tip for Outdoor Phone GPS on Presentation Day:**  
> Mobile Safari/Chrome require `HTTPS` for real phone GPS (`navigator.geolocation`)—run `./scripts/tailscale-https.sh` to expose trusted `https://<hostname>.ts.net` URLs via Tailscale Serve, or toggle **`Demo Drive`** right inside the Collector PWA when presenting indoors!

---

## Seeded Multi-Tenant Accounts (Default Password: `password123`)

Both login screens include a **1-click Presentation Quick-Fill** helper:

| Role | Email | Tenant Scope | App |
|---|---|---|---|
| **`SUPER_ADMIN`** | `admin@binpulse.io` | **All Sites** + Factory Stock + **Simulator God-Mode** | Web Portal (`:4520`) |
| **`SITE_ADMIN`** | `admin@bu.ac.th` | Bangkok University — Rangsit Campus (`25 bins, 1 GW`) | Web Portal (`:4520`) |
| **`SITE_OPERATOR`** | `operator@bu.ac.th` | BU Control Room *(Operate & Dispatch Only — No Config)* | Web Portal (`:4520`) |
| **`COLLECTOR`** | `driver1@bu.ac.th` | BU Campus (`BU EV Utility Cart #1`) | Mobile PWA (`:4522`) |
| **`SITE_ADMIN`** | `admin@rangsit-city.go.th` | Rangsit — Khlong Luang Municipality (`100 bins, 4 GWs`) | Web Portal (`:4520`) |
| **`SITE_OPERATOR`** | `dispatch@rangsit-city.go.th` | Rangsit Fleet Dispatcher *(Multi-Trip CVRP)* | Web Portal (`:4520`) |
| **`COLLECTOR`** | `driver1@rangsit-city.go.th` | Rangsit Municipality (`Compactor #1`) | Mobile PWA (`:4522`) |

---

## Architecture, Hardware & BOM Documentation

| Document | Description |
|---|---|
| [`docs/01-SYSTEM-ARCHITECTURE.md`](./docs/01-SYSTEM-ARCHITECTURE.md) | Master product strategy, CE452 rubric mapping, end-to-end LoRaWAN → MQTT → TimescaleDB → WebSocket architecture, multi-site data schema, and Docker blueprint |
| [`docs/02-WSN-HARDWARE-AND-BOM.md`](./docs/02-WSN-HARDWARE-AND-BOM.md) | Commercial sensor pod design (`RAK3172 STM32WLE5CC` + `DFRobot A02YYUW IP67` + `ER26500 Li-SOCl2`), Thailand NBTC `TS 1033-2560` (`AS923`) compliance, `10-byte` binary payload codec, RF link budget (`SF7–SF12`), `5+ year` battery proof, and itemized **BOM tables** |
| [`docs/03-CLOUD-ANALYTICS-ROUTING-AND-SIMULATOR.md`](./docs/03-CLOUD-ANALYTICS-ROUTING-AND-SIMULATOR.md) | Hybrid Diurnal + EWMA Time-to-Full forecasting, shift-window stop selection, OSRM + 2-opt/CVRP routing engine, executive ROI metrics (`km`, `time`, `THB`, `CO₂`), and multi-site LoRaWAN simulator |
| [`docs/04-MULTI-TENANT-RBAC-AND-MOBILE-PWA.md`](./docs/04-MULTI-TENANT-RBAC-AND-MOBILE-PWA.md) | 4-tier SaaS RBAC, separated Web Portal (`:4520`) vs. Installable Collector Mobile PWA (`:4522`), real-world LoRaWAN OTAA `DevEUI` / Factory Inventory onboarding, and live dual-synced Truck GPS tracking |
| [`Route.md`](./Route.md) | Baseline Thai-language daily waste collection route & state-machine specification (`เส้นทางการเก็บประจำวัน`) |

---

## Local Development & Unit Tests

```bash
npm install
npm test          # Runs Route.md (T1-T10), 10-byte LoRaWAN binary codec, RF link & forecast tests
npm run build     # Builds shared, backend, simulator, dashboard-web, and collector-pwa
```
