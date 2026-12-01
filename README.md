# BinPulse — LoRaWAN Smart Waste Sensing & Predictive Collection Cloud

> **CE452 — Cloud and Sensor Network (Final Project)**  
> Multi-tenant Wireless Sensor Network (`AS923` LoRaWAN) + Time-Series Cloud Forecasting (`TimescaleDB`) + Dynamic Street Route Optimization (`OSRM` + Nearest Neighbor + `2-opt` + Multi-Trip `CVRP`) + Dedicated Collector Mobile PWA with Dual-Synced Live Truck GPS.

---

## Quick Start (Docker-First One-Command Deployment)

```bash
# Start all containers (Mosquitto MQTT, TimescaleDB, Cloud API, Web Portal, Mobile PWA & Tunnels)
docker compose up -d --build

# Or use the convenience helper scripts:
./scripts/up.sh
./scripts/public-urls.sh
./scripts/logs.sh
./scripts/down.sh
```

> New to the repo? Follow **[`SETUP.md`](./SETUP.md)** for full Windows, macOS, and Linux setup & development instructions!

### Live Endpoints

| Application | Local URL | LAN / Tailscale Example | Target Users |
|---|---|---|---|
| **1. SaaS Management Web Portal** | `http://localhost:4520` | `http://<server-ip>:4520` | `SUPER_ADMIN`, `SITE_ADMIN`, `SITE_OPERATOR` |
| **2. Collector Mobile PWA** | `http://localhost:4522` | `http://<server-ip>:4522` | `COLLECTOR` *(Installable iOS/Android App)* |
| **3. Eclipse Mosquitto MQTT** | `127.0.0.1:4523` (`:1883` internal) | — | LoRaWAN ChirpStack uplink ingestion |

> **Public HTTPS Sharing & Mobile Phone GPS:**  
> Run `./scripts/public-urls.sh` to view (or `start`/`stop`) the public `https://*.trycloudflare.com` tunnel URLs—which also provide trusted `HTTPS` so mobile Safari/Chrome allow real smartphone GPS (`navigator.geolocation`)!

---

## Seeded Multi-Tenant Accounts (Default Password: `password123`)

Both login screens include a **1-click Presentation Quick-Fill** helper:

| Role | Email | Tenant Scope | App |
|---|---|---|---|
| **`SUPER_ADMIN`** | `admin@binpulse.io` | **All Sites** *(Create Tenants & Assign Site Admins)* | Web Portal (`:4520`) |
| **`SITE_ADMIN`** | `admin@bu.ac.th` | Bangkok University — Rangsit Campus (`17 bins, 1 GW`) | Web Portal (`:4520`) |
| **`SITE_OPERATOR`** | `operator@bu.ac.th` | BU Control Room *(Operate & Dispatch Only — No Config)* | Web Portal (`:4520`) |
| **`COLLECTOR`** | `driver1@bu.ac.th` | BU Campus (`BU EV Utility Cart #1`) | Mobile PWA (`:4522`) |
| **`COLLECTOR`** | `driver2@bu.ac.th` | BU Campus (`BU Mini Rear-Loader #2`) | Mobile PWA (`:4522`) |

---

## Architecture, Handoff & BOM Documentation

| Document | Description |
|---|---|
| **[`SETUP.md`](./SETUP.md)** | **Step-by-Step Setup Guide (Windows / macOS / Linux):** Prerequisites, Docker run, phone `HTTPS` tunnel, rebuilding, DB reset & troubleshooting |
| **[`HANDOFF.md`](./HANDOFF.md)** | **Architecture & Agent Handoff:** Codebase file map, product guardrails, MQTT test uplink snippet, and suggested next tasks |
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
