# 01 — System Architecture, Product Strategy & Cloud Blueprint

> **Product Name:** **BinPulse** — Scalable LoRaWAN Smart Waste Sensing & Predictive Collection Cloud  
> **Course:** CE452 — Cloud and Sensor Network (Final Project)  
> **Companion Specs:**  
> - [02-WSN-HARDWARE-AND-BOM.md](./02-WSN-HARDWARE-AND-BOM.md) — Edge Node Hardware, NBTC AS923 LoRaWAN, Link/Power Budgets & Editable BOM  
> - [03-CLOUD-ANALYTICS-ROUTING-AND-SIMULATOR.md](./03-CLOUD-ANALYTICS-ROUTING-AND-SIMULATOR.md) — Time-to-Full Forecasting, OSRM + 2-opt/CVRP Routing, ROI & WSN Simulator  
> - [04-MULTI-TENANT-RBAC-AND-MOBILE-PWA.md](./04-MULTI-TENANT-RBAC-AND-MOBILE-PWA.md) — 4-Tier SaaS RBAC, Portal Split (`:4520` vs `:4522` Mobile PWA) & Live Truck GPS  
> - [Route.md](../Route.md) — Baseline Daily Route & Collection Specification

---

## 1. Real-World Problem, Business Value & CE452 Alignment

### 1.1 The Real Pain Points in Campus & Municipal Waste Collection
Today, universities, housing estates (*หมู่บ้านจัดสรร*), and Thai municipalities (*อบต. / เทศบาล*) collect trash on **blind fixed schedules**:
1. **Wasted Fuel, Time & Labor (`40–60%` inefficient stops):** Collection crews drive to every bin every day—even lecture-hall or park bins sitting at `15–30%` full.
2. **Mid-Day Overflows at Hotspots:** High-velocity bins (university canteens, fresh markets) sit at `65%` during the 08:00 AM pickup, get skipped or fill back up by 12:30 PM, and overflow—causing odor, stray animal messes, and expensive **unscheduled 2nd trips**.
3. **Hidden Bin Fires & Missing Accountability:** Smoldering cigarette butts melt plastic bins or spark fires unnoticed, and managers have zero visibility into actual collection routes, skipped bins, or network uptime.
4. **Why Cellular Smart Bins Fail Commercially in Thailand:** Putting a `30–50 THB/month` cellular SIM in `1,000` municipal bins creates a permanent `360,000–600,000 THB/year` telco bill and 1–2 year battery swaps.

### 1.2 Why Customers Buy **BinPulse** (Commercial Proposition)
- **Start Small in 1 Afternoon:** Install **1 rooftop LoRaWAN gateway** + **25 lid-mounted `IP67` pods** across a university campus (`0 THB/month` SIM cost, `5+ year` battery life).
- **Scale to an Entire City:** Add gateways horizontally and onboard new districts/trucks/bins directly on the map—all managed in one multi-site Cloud dashboard.
- **Predictive Shift Routing (Not Just Alarms):** Predicts *when* each bin will fill up and builds turn-by-turn street routes for **full-now + soon-to-overflow** bins within the driver's shift, cutting collection time and fuel by **`30–50%`**.

### 1.3 Mapping to CE452 ("Cloud and Sensor Network") Grading Criteria

| CE452 Pillar | How BinPulse Demonstrates Mastery |
|---|---|
| **1. Sensor Node Engineering** | Waterproof `A02YYUW` ultrasonic (`5-burst` median filter) + `RAK3172` (`STM32WLE5`) + `TPS22918` power gating + `ER26500` `Li-SOCl2` proven `5+ year` power budget |
| **2. Wireless Sensor Network (WSN)** | LoRaWAN `AS923-1` (`NBTC TS 1033-2560`), `10-byte` binary payload, ADR (`SF7–SF12`), Log-Distance Path Loss coverage rings, multi-gateway `rxInfo` deduplication & dead-zone detection |
| **3. Cloud Ingestion & Messaging** | Authentic **ChirpStack-format MQTT** pub/sub pipeline through **Eclipse Mosquitto** into an event-driven TypeScript ingestion worker + live **WebSockets** |
| **4. Cloud Storage & Analytics** | **TimescaleDB (PostgreSQL 16)** time-series hypertables powering **Diurnal + EWMA Time-to-Full Forecasting** and historical ROI analytics |
| **5. Cloud Application & Operations** | Multi-site map command center, **OSRM + Nearest Neighbor + 2-opt + CVRP** route optimization, mobile driver mode, critical fire/overflow webhook alerting, and 1-command **Docker** deployment |

---

## 2. End-to-End System Architecture

```mermaid
flowchart TB
    subgraph WSN["Layer 1: Wireless Sensor Network (Field / Simulated Fleet)"]
        N1["Smart Bin Pod #1..N<br/>RAK3172 + A02YYUW<br/>10-Byte Binary Frame"]
        GW1["LoRaWAN Gateway 1..K<br/>RAK7289V2 (AS923, 8-Ch)<br/>RSSI / SNR / SF7–SF12"]
        SIM["WSN Fleet Simulator Service<br/>(Node.js TypeScript)<br/>Diurnal Fill + Path-Loss RF + Faults"]
        N1 -.->|"LoRa RF 923 MHz"| GW1
        SIM -->|"Emulates ChirpStack v4<br/>Gateway Uplinks"| MQTT
        GW1 -.->|"Packet Forwarder / ChirpStack"| MQTT
    end

    subgraph Cloud["Layer 2: Containerized Cloud Platform (Docker Compose)"]
        MQTT["Eclipse Mosquitto<br/>MQTT Broker (:1883)"]
        API["BinPulse Cloud API & Worker<br/>(Node.js + Fastify + TypeScript)<br/>• Binary Codec & MQTT Ingest<br/>• Time-to-Full Forecaster<br/>• 2-opt / CVRP + OSRM Router<br/>• Alert & Webhook Engine"]
        DB[("TimescaleDB / PostgreSQL 16<br/>• Relational Asset Tables<br/>• sensor_telemetry Hypertable")]
        MQTT -->|"Sub: application/+/device/+/event/up"| API
        API <--> DB
    end

    subgraph Ext["External Services"]
        OSRM["OSRM Street Routing API<br/>(/table & /route + Haversine Fallback)"]
        HOOK["Outbound Alert Webhook<br/>(Discord / Slack / HTTP)"]
        API --> OSRM
        API --> HOOK
    end

    subgraph Clients["Layer 3: Bilingual (EN/TH) Web & Mobile Clients"]
        ADMIN["Dispatcher Command Center<br/>(React + TypeScript + Tailwind + Leaflet)<br/>• Live Map + Gateway RF Coverage Rings<br/>• Modular Site / Bin / GW / Truck Builder<br/>• Route Planner + ROI Dashboard<br/>• Live MQTT Inspector & Sim Controls"]
        DRIVER["Collector / Driver Mobile View<br/>• Turn-by-Turn Stop Cards<br/>• 'Collected ✓' / 'Skip' Actions<br/>• End-of-Shift Route Summary"]
        API <-->|"REST + Live WebSocket"| ADMIN
        API <-->|"REST + Live WebSocket"| DRIVER
    end
```

---

## 3. Modular Multi-Site Data Model (`PostgreSQL 16 + TimescaleDB`)

Designed as a **multi-site SaaS** so onboarding a new campus, village, mall, or city district requires **zero code changes**:

```mermaid
erDiagram
    SITES ||--o{ GATEWAYS : "has RF infrastructure"
    SITES ||--o{ TRUCKS : "operates fleet"
    SITES ||--o{ BINS : "monitors trash cans"
    SITES ||--o{ ROUTES : "plans & logs shifts"
    SITES ||--o{ ALERTS : "raises incidents"
    BINS ||--o{ SENSOR_TELEMETRY : "streams time-series"
    ROUTES ||--o{ ROUTE_TRIPS : "splits by truck capacity"
    ROUTE_TRIPS ||--o{ ROUTE_STOPS : "orders collection stops"
    BINS ||--o{ ROUTE_STOPS : "targeted by"
    TRUCKS ||--o{ ROUTE_TRIPS : "assigned to"
```

### Core Tables Overview
1. **`sites`** — `id`, `slug`, `name_en`, `name_th`, `center_lat`, `center_lng`, `depot_lat`, `depot_lng`, `depot_name`, `full_threshold_pct` (`80`), `overflow_guard_pct` (`85`), `path_loss_profile` (`open | campus | urban`), `webhook_url`, `created_at`.
2. **`gateways`** — `id`, `site_id`, `gateway_eui`, `name`, `lat`, `lng`, `antenna_height_m`, `tx_gain_dbi` (`5.8`), `env_profile` (`open | campus | urban`), `is_online`, `last_seen_at` *(renders dynamic `SF7–SF8` / `SF9–SF10` / `SF11–SF12` coverage circles on map)*.
3. **`trucks`** — `id`, `site_id`, `name`, `license_plate`, `capacity_liters`, `cost_per_km_thb`, `co2_kg_per_km`, `avg_speed_kmh`, `service_min_per_stop`, `is_active`.
4. **`bins`** — `id`, `site_id`, `dev_eui`, `code` (e.g., `BU-CAN-01`), `name_en`, `name_th`, `lat`, `lng`, `zone_type` (`canteen | academic | dorm | market | residential | park`), `capacity_liters` (`120 | 240 | 660 | 1100`), `bin_height_mm` (`950`), `fill_pct`, `distance_mm`, `temp_c`, `vbat_mv`, `last_rssi`, `last_snr`, `last_sf`, `receiving_gw_count`, `network_status` (`online | marginal | dead_zone`), `fill_rate_pct_hr`, `est_full_at`, `est_overflow_at`, `last_collected_at`, `is_active`.
5. **`sensor_telemetry` *(TimescaleDB Hypertable partitioned by `recorded_at`)*** — `recorded_at`, `bin_id`, `site_id`, `msg_type`, `fill_pct`, `distance_mm`, `temp_c`, `vbat_mv`, `echo_spread_mm`, `rssi`, `snr`, `sf`, `gateway_ids[]`, `raw_payload_hex`.
6. **`routes` & `route_trips` & `route_stops`** — Implements and extends [Route.md](../Route.md):
   - `routes`: `id`, `site_id`, `status` (`active | finished | cancelled`), `shift_window_hours`, `routing_source` (`osrm | haversine_fallback`), `planned_distance_km`, `actual_distance_km`, `fixed_baseline_km`, `time_saved_min`, `fuel_saved_thb`, `co2_saved_kg`, `started_at`, `finished_at`.
   - `route_trips`: `id`, `route_id`, `trip_number`, `truck_id`, `planned_load_liters`, `planned_distance_km`, `polyline_geojson`.
   - `route_stops`: `id`, `route_id`, `trip_id`, `bin_id`, `stop_order`, `selection_reason` (`FULL_NOW | PREDICTED_OVERFLOW`), `fill_at_start`, `predicted_fill_at_window`, `est_liters`, `status` (`pending | collected | skipped`), `collected_at`.
7. **`alerts`** — `id`, `site_id`, `bin_id`, `gateway_id`, `severity` (`critical | warning | info`), `alert_type` (`FIRE_RISK | OVERFLOW | LOW_BATTERY | DEAD_ZONE`), `title_en`, `title_th`, `detail`, `status` (`open | acknowledged | resolved`), `webhook_sent`, `created_at`, `resolved_at`.

---

## 4. User Interface Modules & Modular Site Onboarding

All screens support instant **`EN / TH` language switching** in the top navigation bar:

1. **Dispatcher Map & WSN Command Center (`/`)**
   - **Site Switcher + "+ New Site" Wizard:** Jump between **Bangkok University — Rangsit Campus** (`25 bins, 1 GW`), **Rangsit / Khlong Luang Municipality** (`100 bins, 4 GWs`), or create a brand-new site anywhere on the map.
   - **Interactive Map Overlays:**
     - Smart Bin markers color-coded by fill & forecast urgency (`Green <50%`, `Amber 50–79%`, `Orange Predicted Soon`, `Red ≥80% Full`, `Flashing Crimson Fire Alert`, `Grey Dead-Zone/Unreachable`).
     - **LoRaWAN Gateway Coverage Layer:** Toggleable `SF7–SF8` (inner green), `SF9–SF10` (mid yellow), and `SF11–SF12` (outer edge) RF coverage rings + live link lines showing which gateways heard a selected bin's last packet!
   - **Click-on-Map Asset Builder ("Edit Site Mode"):**
     - `+ Add Trash Can` (click map → choose size `120L–1100L`, zone profile, auto-generate `DevEUI` → simulator immediately picks it up!).
     - `+ Add LoRaWAN Gateway` (click map → set antenna height & environment → immediately lights up RF rings and heals nearby dead-zone bins!).
     - `+ Add / Edit Trucks & Move Depot` (configure fleet capacity & fuel/EV cost).
2. **Route Planner & ROI Analytics Panel**
   - Configure **Shift Horizon** (`Now Only`, `Next 6h`, `Next 12h`, `Next 24h`) and **Truck Capacity Mode** (`Single Pass` vs `Multi-Trip CVRP`).
   - Displays street-following OSRM polylines per trip, numbered stop markers, and the **Executive ROI Card** (*Distance Saved, Minutes Saved, THB Fuel Saved, kg CO₂ Avoided* vs. fixed all-bin collection) + historical collection log.
3. **Mobile-Friendly Collector / Driver View (`/driver`)**
   - Designed to open on a smartphone (or side-by-side in demo): highlights **Next Recommended Stop**, distance, fill %, and big idempotent **`Collected ✓ (เก็บแล้ว)`** / **`Skip (ข้าม)`** buttons (supporting out-of-order collection exactly per [Route.md](../Route.md#46-กด-เก็บแล้ว--ข้าม)), synced in real time via WebSocket with the Dispatcher Map, ending with the **Route Summary Modal**.
4. **WSN Live Packet Inspector & Alert Center**
   - Live scrolling stream of incoming MQTT LoRaWAN frames (`DevEUI`, raw `10-byte` hex, decoded `mm / % / °C / mV`, `SF`, `RSSI`, `SNR`, gateway deduplication count) — proving authentic sensor-network behavior during CE452 Q&A.
   - Incident management feed (`Acknowledge` / `Resolve`) + **Test Webhook** button for Discord/Slack notifications.
5. **Simulator "God-Mode" Drawer**
   - Clock speed (`Paused / 1× / 60× / 360×`), instant time-jumps (`+1h / +4h / +12h`), and 1-click fault injectors (`Canteen Lunch Rush`, `Bin Fire >68°C`, `Low Battery`, `Gateway Outage`).

---

## 5. Containerized Deployment Plan (Docker-First)

Following the workspace's **Docker-First** architecture and avoiding all occupied ports on `nnnnsv` (`80, 443, 1880, 3000, 3001, 5432, 6379, 7575, 8080, 8090, 8765, 25565`), the entire stack runs via a single `docker compose up -d`:

| Container Service | Base Image | Internal Port | Host Exposed Port | Role |
|---|---|---|---|---|
| `binpulse-mosquitto` | `eclipse-mosquitto:2-openssl` | `1883` | `127.0.0.1:4523` | Real MQTT v3.1.1/v5 Broker for LoRaWAN uplinks |
| `binpulse-db` | `timescale/timescaledb:latest-pg16` | `5432` | *(internal network)* | Relational + Time-Series Hypertable storage |
| `binpulse-api` | Multi-stage `node:22-alpine` (`Dockerfile`) | `4000` | *(proxied via web/pwa)* | Fastify REST API + JWT/RBAC + WS Hub + MQTT Ingest + Forecaster + Router |
| `binpulse-simulator` | Multi-stage `node:22-alpine` (`Dockerfile`) | — | *(MQTT + DB sync)* | Virtual `RAK3172` Fleet + Path-Loss RF Engine (`SUPER_ADMIN` controlled) |
| `binpulse-dashboard` | Multi-stage `node:22-alpine` → `nginx:alpine` | `80` | **`0.0.0.0:4520`** | SaaS Management Portal (`SUPER_ADMIN`, `SITE_ADMIN`, `SITE_OPERATOR`) |
| `binpulse-collector` | Multi-stage `node:22-alpine` → `nginx:alpine` | `80` | **`0.0.0.0:4522`** | Installable Collector Mobile PWA (`COLLECTOR` full-screen map + live GPS) |

- **SaaS Dashboard Portal (LAN / Tailscale):** `http://192.168.20.2:4520` / `http://100.93.155.32:4520`
- **Collector Mobile PWA (LAN / Tailscale):** `http://192.168.20.2:4522` / `http://100.93.155.32:4522` *(plus `tailscale serve` HTTPS support for mobile Safari/Chrome real GPS)*

### Repository Structure to Build Upon Approval
```text
CE452-final-project/
├── Route.md                                           # Original Thai routing algorithm spec
├── docs/
│   ├── 01-SYSTEM-ARCHITECTURE.md                      # Master cloud, DB, UI & business spec
│   ├── 02-WSN-HARDWARE-AND-BOM.md                     # Hardware circuit, AS923 RF, power & BOM
│   ├── 03-CLOUD-ANALYTICS-ROUTING-AND-SIMULATOR.md    # Forecasting, OSRM+CVRP & simulator math
│   └── 04-MULTI-TENANT-RBAC-AND-MOBILE-PWA.md         # 4-tier RBAC, Portal split & Collector PWA
├── packages/
│   ├── shared/         # Shared TypeScript types, 10-byte LoRa binary codec & RF path-loss math
│   ├── backend/        # Fastify API, JWT RBAC, TimescaleDB, Forecasting, 2-opt/CVRP + OSRM + WS
│   ├── simulator/      # Virtual LoRaWAN node fleet publishing ChirpStack MQTT frames
│   ├── dashboard-web/  # Bilingual (EN/TH) SaaS Portal (:4520) for Super/Site Admins & Operators
│   └── collector-pwa/  # Mobile-Only Installable PWA (:4522) with full-screen map & live Truck GPS
├── mosquitto/          # Eclipse Mosquitto broker config
├── scripts/            # Convenience start/stop/logs/test helper scripts
├── Dockerfile          # Production multi-stage build
├── docker-compose.yml  # One-command deployment (`docker compose up -d`)
└── .dockerignore
```
